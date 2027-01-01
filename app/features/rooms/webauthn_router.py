"""HTTP endpoints for WebAuthn biometric (fingerprint/Face ID) room unlock."""

from typing import Any

from fastapi import APIRouter, Request, status
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.core.redis import check_rate_limit
from app.core.security import room_cookie_name
from app.features.rooms.repository import RoomRepository
from app.features.rooms.service import RoomService
from app.features.rooms.webauthn_service import (
    build_registration_options,
    build_unlock_options,
    confirm_registration,
    confirm_unlock,
    resolve_rp_id_and_origin,
)

router = APIRouter(prefix="/api/v1/rooms", tags=["rooms"])


class WebAuthnCredentialPayload(BaseModel):
    credential: dict[str, Any] = Field(...)


class WebAuthnUnlockOptionsResponse(BaseModel):
    has_passkey: bool
    options: dict[str, Any] | None = None


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


async def _rate_limit(request: Request, bucket: str) -> None:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    allowed = await check_rate_limit(
        request.app.state.redis,
        bucket,
        _client_ip(request),
        limit=settings.rate_limit_lock_per_min,
    )
    if not allowed:
        raise ProblemException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            error_code=ErrorCode.RATE_LIMITED,
            detail="Rate limited.",
        )


@router.post("/{room_code}/webauthn/register/options")
async def webauthn_register_options(room_code: str, request: Request) -> dict[str, Any]:
    await _rate_limit(request, "webauthn_reg")
    settings = getattr(request.app.state, "settings", None) or get_settings()
    repo = RoomRepository(request.app.state.database)
    token = request.cookies.get(room_cookie_name(room_code))
    room_doc, self_doc = await RoomService(repo, settings).verify_session(room_code, token)
    rp_id, _ = resolve_rp_id_and_origin(
        request.headers.get("origin"), request.headers.get("host"), settings
    )
    options = await build_registration_options(
        room_doc=room_doc,
        participant_doc=self_doc,
        rp_id=rp_id,
        settings=settings,
        redis_client=request.app.state.redis,
    )
    return {"options": options}


@router.post("/{room_code}/webauthn/register/verify")
async def webauthn_register_verify(
    room_code: str,
    payload: WebAuthnCredentialPayload,
    request: Request,
) -> dict[str, bool]:
    await _rate_limit(request, "webauthn_reg")
    settings = getattr(request.app.state, "settings", None) or get_settings()
    repo = RoomRepository(request.app.state.database)
    token = request.cookies.get(room_cookie_name(room_code))
    room_doc, self_doc = await RoomService(repo, settings).verify_session(room_code, token)
    rp_id, origin = resolve_rp_id_and_origin(
        request.headers.get("origin"), request.headers.get("host"), settings
    )
    await confirm_registration(
        room_doc=room_doc,
        participant_doc=self_doc,
        credential=payload.credential,
        rp_id=rp_id,
        origin=origin,
        room_repo=repo,
        redis_client=request.app.state.redis,
    )
    return {"enabled": True}


@router.post(
    "/{room_code}/webauthn/unlock/options",
    response_model=WebAuthnUnlockOptionsResponse,
)
async def webauthn_unlock_options(
    room_code: str, request: Request
) -> WebAuthnUnlockOptionsResponse:
    await _rate_limit(request, "webauthn_unlock")
    settings = getattr(request.app.state, "settings", None) or get_settings()
    repo = RoomRepository(request.app.state.database)
    token = request.cookies.get(room_cookie_name(room_code))
    room_doc, self_doc = await RoomService(repo, settings).verify_session(room_code, token)
    rp_id, _ = resolve_rp_id_and_origin(
        request.headers.get("origin"), request.headers.get("host"), settings
    )
    has_passkey, options = await build_unlock_options(
        room_doc=room_doc,
        participant_doc=self_doc,
        rp_id=rp_id,
        redis_client=request.app.state.redis,
    )
    return WebAuthnUnlockOptionsResponse(has_passkey=has_passkey, options=options)


@router.post("/{room_code}/webauthn/unlock/verify")
async def webauthn_unlock_verify(
    room_code: str,
    payload: WebAuthnCredentialPayload,
    request: Request,
) -> dict[str, bool]:
    await _rate_limit(request, "webauthn_unlock")
    settings = getattr(request.app.state, "settings", None) or get_settings()
    repo = RoomRepository(request.app.state.database)
    token = request.cookies.get(room_cookie_name(room_code))
    room_doc, self_doc = await RoomService(repo, settings).verify_session(room_code, token)
    rp_id, origin = resolve_rp_id_and_origin(
        request.headers.get("origin"), request.headers.get("host"), settings
    )
    await confirm_unlock(
        room_doc=room_doc,
        participant_doc=self_doc,
        credential=payload.credential,
        rp_id=rp_id,
        origin=origin,
        room_repo=repo,
        redis_client=request.app.state.redis,
    )
    return {"unlocked": True}


@router.delete("/{room_code}/webauthn")
async def webauthn_remove(room_code: str, request: Request) -> dict[str, bool]:
    await _rate_limit(request, "webauthn_reg")
    settings = getattr(request.app.state, "settings", None) or get_settings()
    repo = RoomRepository(request.app.state.database)
    token = request.cookies.get(room_cookie_name(room_code))
    room_doc, self_doc = await RoomService(repo, settings).verify_session(room_code, token)
    await repo.clear_participant_passkeys(
        str(room_doc["room_code"]), str(self_doc["participant_id"])
    )
    return {"removed": True}
