"""WebAuthn (FIDO2 platform authenticator) registration and unlock verification."""

import base64
import json
import time
from typing import Any
from urllib.parse import urlparse

from fastapi import status
from redis.asyncio import Redis
from webauthn import (
    base64url_to_bytes,
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers.structs import (
    AuthenticatorAttachment,
    AuthenticatorSelectionCriteria,
    AuthenticatorTransport,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from app.core.config import Settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.core.redis import redis_key
from app.features.rooms.repository import RoomRepository

CHALLENGE_TTL_SECONDS = 120
MAX_PASSKEYS_PER_PARTICIPANT = 5

# Fallback store only when Redis is unconfigured (e.g., unit tests).
_LOCAL_CHALLENGES: dict[str, tuple[bytes, float]] = {}


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def resolve_rp_id_and_origin(
    origin_header: str | None, host_header: str | None, settings: Settings
) -> tuple[str, str]:
    parsed_origin = urlparse(origin_header) if origin_header else None
    if parsed_origin and parsed_origin.scheme in {"http", "https"} and parsed_origin.hostname:
        origin = f"{parsed_origin.scheme}://{parsed_origin.netloc}"
        rp_id = settings.webauthn_rp_id.strip() or parsed_origin.hostname
        return rp_id, origin
    host = (host_header or "localhost").split(":")[0].strip() or "localhost"
    scheme = "https" if settings.is_cookie_secure else "http"
    rp_id = settings.webauthn_rp_id.strip() or host
    return rp_id, f"{scheme}://{host}"


async def _store_challenge(redis_client: Redis | None, key: str, challenge: bytes) -> None:
    if redis_client is not None:
        await redis_client.set(key, _b64url_encode(challenge), ex=CHALLENGE_TTL_SECONDS)
        return
    _LOCAL_CHALLENGES[key] = (challenge, time.monotonic() + CHALLENGE_TTL_SECONDS)


async def _pop_challenge(redis_client: Redis | None, key: str) -> bytes | None:
    if redis_client is not None:
        val = await redis_client.get(key)
        await redis_client.delete(key)
        if not val:
            return None
        val_str = val.decode("ascii") if isinstance(val, bytes) else val
        return base64url_to_bytes(val_str)
    entry = _LOCAL_CHALLENGES.pop(key, None)
    if entry is None:
        return None
    raw, expires_at = entry
    return raw if expires_at > time.monotonic() else None


def _parse_transports(values: list[str] | None) -> list[AuthenticatorTransport] | None:
    if not values:
        return None
    out: list[AuthenticatorTransport] = []
    for item in values:
        try:
            out.append(AuthenticatorTransport(item))
        except ValueError:
            continue
    return out or None


def _existing_descriptors(participant_doc: dict[str, Any]) -> list[PublicKeyCredentialDescriptor]:
    items = participant_doc.get("passkeys") or []
    result: list[PublicKeyCredentialDescriptor] = []
    for item in items:
        if not isinstance(item, dict) or not item.get("credential_id"):
            continue
        result.append(
            PublicKeyCredentialDescriptor(
                id=base64url_to_bytes(str(item["credential_id"])),
                transports=_parse_transports(item.get("transports")),
            )
        )
    return result


async def build_registration_options(
    *,
    room_doc: dict[str, Any],
    participant_doc: dict[str, Any],
    rp_id: str,
    settings: Settings,
    redis_client: Redis | None,
) -> dict[str, Any]:
    if not participant_doc.get("lock_hash"):
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.VALIDATION_ERROR,
            detail="Save chat with password first.",
        )
    passkeys = participant_doc.get("passkeys") or []
    if len(passkeys) >= MAX_PASSKEYS_PER_PARTICIPANT:
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.VALIDATION_ERROR,
            detail="Device limit reached.",
        )
    room_code = str(room_doc["room_code"])
    pid = str(participant_doc["participant_id"])
    options = generate_registration_options(
        rp_id=rp_id,
        rp_name=settings.webauthn_rp_name,
        user_id=f"{room_code}:{pid}".encode(),
        user_name=str(participant_doc.get("display_name") or "User"),
        authenticator_selection=AuthenticatorSelectionCriteria(
            authenticator_attachment=AuthenticatorAttachment.PLATFORM,
            resident_key=ResidentKeyRequirement.PREFERRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
        exclude_credentials=_existing_descriptors(participant_doc),
        timeout=60000,
    )
    key = redis_key("webauthn", "reg", room_code, pid)
    await _store_challenge(redis_client, key, options.challenge)
    parsed: dict[str, Any] = json.loads(options_to_json(options))
    return parsed


async def confirm_registration(
    *,
    room_doc: dict[str, Any],
    participant_doc: dict[str, Any],
    credential: dict[str, Any],
    rp_id: str,
    origin: str,
    room_repo: RoomRepository,
    redis_client: Redis | None,
) -> None:
    room_code = str(room_doc["room_code"])
    pid = str(participant_doc["participant_id"])
    key = redis_key("webauthn", "reg", room_code, pid)
    challenge = await _pop_challenge(redis_client, key)
    if challenge is None:
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.INVALID_SESSION,
            detail="Challenge expired.",
        )
    try:
        verified = verify_registration_response(
            credential=credential,
            expected_challenge=challenge,
            expected_rp_id=rp_id,
            expected_origin=origin,
            require_user_verification=True,
        )
    except Exception as exc:
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.VALIDATION_ERROR,
            detail="Biometric verification failed.",
        ) from exc

    cred_id = _b64url_encode(verified.credential_id)
    pub_key = _b64url_encode(verified.credential_public_key)
    raw_transports = (credential.get("response") or {}).get("transports")
    transports = (
        [str(t) for t in raw_transports] if isinstance(raw_transports, list) else ["internal"]
    )
    existing = [
        p
        for p in (participant_doc.get("passkeys") or [])
        if isinstance(p, dict) and p.get("credential_id") != cred_id
    ]
    existing.append(
        {
            "credential_id": cred_id,
            "public_key_b64": pub_key,
            "sign_count": int(verified.sign_count),
            "transports": transports,
        }
    )
    await room_repo.save_participant_passkeys(
        room_code, pid, existing[-MAX_PASSKEYS_PER_PARTICIPANT:]
    )


async def build_unlock_options(
    *,
    room_doc: dict[str, Any],
    participant_doc: dict[str, Any],
    rp_id: str,
    redis_client: Redis | None,
) -> tuple[bool, dict[str, Any] | None]:
    descriptors = _existing_descriptors(participant_doc)
    if not descriptors:
        return False, None
    room_code = str(room_doc["room_code"])
    pid = str(participant_doc["participant_id"])
    options = generate_authentication_options(
        rp_id=rp_id,
        allow_credentials=descriptors,
        user_verification=UserVerificationRequirement.REQUIRED,
        timeout=60000,
    )
    key = redis_key("webauthn", "auth", room_code, pid)
    await _store_challenge(redis_client, key, options.challenge)
    parsed: dict[str, Any] = json.loads(options_to_json(options))
    return True, parsed


async def confirm_unlock(
    *,
    room_doc: dict[str, Any],
    participant_doc: dict[str, Any],
    credential: dict[str, Any],
    rp_id: str,
    origin: str,
    room_repo: RoomRepository,
    redis_client: Redis | None,
) -> None:
    room_code = str(room_doc["room_code"])
    pid = str(participant_doc["participant_id"])
    key = redis_key("webauthn", "auth", room_code, pid)
    challenge = await _pop_challenge(redis_client, key)
    if challenge is None:
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.INVALID_SESSION,
            detail="Challenge expired.",
        )
    cred_id = str(credential.get("id") or "")
    passkeys: list[dict[str, Any]] = list(participant_doc.get("passkeys") or [])
    matched = next((p for p in passkeys if p.get("credential_id") == cred_id), None)
    if matched is None:
        raise ProblemException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            error_code=ErrorCode.INVALID_PASSWORD,
            detail="Biometric not found.",
        )
    try:
        verified = verify_authentication_response(
            credential=credential,
            expected_challenge=challenge,
            expected_rp_id=rp_id,
            expected_origin=origin,
            credential_public_key=base64url_to_bytes(str(matched["public_key_b64"])),
            credential_current_sign_count=int(matched.get("sign_count", 0)),
            require_user_verification=True,
        )
    except Exception as exc:
        raise ProblemException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            error_code=ErrorCode.INVALID_PASSWORD,
            detail="Biometric failed.",
        ) from exc

    matched["sign_count"] = int(verified.new_sign_count)
    await room_repo.save_participant_passkeys(room_code, pid, passkeys)
