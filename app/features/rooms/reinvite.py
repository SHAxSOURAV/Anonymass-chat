"""Single-use, 15-min revocable partner re-invite with constant-time identity check."""

import secrets
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, cast
from uuid import uuid4

from fastapi import status

from app.core.config import Settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.core.security import generate_jti, hash_jti, issue_room_jwt
from app.features.rooms.crypto import optional_lock_hash
from app.features.rooms.repository import RoomRepository, utcnow
from app.features.rooms.schemas import (
    ReinviteAcceptResponse,
    ReinviteCreateResponse,
    RoomParticipantPublic,
    normalize_room_code,
)
from app.features.rooms.service import find_partner, to_public_participant

REINVITE_TTL_MINUTES = 15
MAX_ACTIVE_REINVITES = 5


def _ensure_utc(dt: Any) -> datetime | None:
    if not isinstance(dt, datetime):
        return None
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def _collect_pending_reinvites(room_doc: dict[str, Any]) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    seen: set[str] = set()
    raw_list = room_doc.get("reinvite_tokens")
    candidates: list[Any] = list(raw_list) if isinstance(raw_list, list) else []
    legacy = room_doc.get("reinvite")
    if isinstance(legacy, dict):
        candidates.append(legacy)
    for item in candidates:
        if not isinstance(item, dict):
            continue
        tok_hash = str(item.get("token_hash", ""))
        if tok_hash and tok_hash not in seen:
            seen.add(tok_hash)
            items.append(item)
    return items


async def create_reinvite(
    *,
    room_doc: dict[str, Any],
    inviter_doc: dict[str, Any],
    room_repo: RoomRepository,
) -> ReinviteCreateResponse:
    room_code = str(room_doc["room_code"])
    inviter_id = str(inviter_doc["participant_id"])
    partner_doc = next(
        (p for p in room_doc.get("participants", []) if str(p["participant_id"]) != inviter_id),
        None,
    )
    now = utcnow()
    raw_token = secrets.token_urlsafe(32)
    expires_at = now + timedelta(minutes=REINVITE_TTL_MINUTES)
    reinvite_doc: dict[str, Any] = {
        "token_hash": hash_jti(raw_token),
        "created_by": inviter_id,
        "target_participant_id": str(partner_doc["participant_id"]) if partner_doc else None,
        "expires_at": expires_at,
    }
    unexpired = [
        item
        for item in _collect_pending_reinvites(room_doc)
        if (_ensure_utc(item.get("expires_at")) or now) > now
    ]
    unexpired.append(reinvite_doc)
    await room_repo.set_reinvite(
        room_code, reinvite_doc, active_tokens=unexpired[-MAX_ACTIVE_REINVITES:]
    )
    return ReinviteCreateResponse(room_code=room_code, token=raw_token, expires_at=expires_at)


async def accept_reinvite(
    *,
    raw_code: str,
    raw_token: str,
    display_name: str,
    save_history: bool,
    password: str | None,
    device_id: str | None,
    anon_id_hash: str,
    room_repo: RoomRepository,
    settings: Settings,
) -> tuple[ReinviteAcceptResponse, RoomParticipantPublic, str, str | None]:
    """Return (response, public_partner, jwt_token, replaced_old_participant_id)."""
    code = normalize_room_code(raw_code)
    room_doc = await room_repo.find_by_code(code)
    if room_doc is None:
        raise ProblemException(
            status_code=status.HTTP_404_NOT_FOUND,
            error_code=ErrorCode.ROOM_NOT_FOUND,
            detail="Room not found.",
        )

    pending = _collect_pending_reinvites(room_doc)
    if not pending:
        raise ProblemException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            error_code=ErrorCode.INVALID_SESSION,
            detail="Invite expired or used.",
        )

    provided_hash = hash_jti(raw_token.strip())
    reinvite = next(
        (
            item
            for item in pending
            if secrets.compare_digest(str(item.get("token_hash", "")), provided_hash)
        ),
        None,
    )
    if reinvite is None:
        raise ProblemException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            error_code=ErrorCode.INVALID_SESSION,
            detail="Invalid invite link.",
        )
    expected_hash = str(reinvite.get("token_hash", ""))

    expires_at = _ensure_utc(reinvite.get("expires_at"))
    now = utcnow()
    if expires_at is None or expires_at <= now:
        await room_repo.clear_reinvite(code)
        raise ProblemException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            error_code=ErrorCode.INVALID_SESSION,
            detail="Invite expired.",
        )

    inviter_id = str(reinvite.get("created_by", ""))
    participants: list[dict[str, Any]] = list(room_doc.get("participants", []))
    inviter_doc = next(
        (p for p in participants if str(p.get("participant_id")) == inviter_id),
        participants[0] if participants else None,
    )
    if inviter_doc is None:
        raise ProblemException(
            status_code=status.HTTP_404_NOT_FOUND,
            error_code=ErrorCode.ROOM_NOT_FOUND,
            detail="Room not found.",
        )

    inviter_anon_hash = str(inviter_doc.get("anon_id_hash", ""))
    if (
        inviter_anon_hash
        and anon_id_hash
        and secrets.compare_digest(inviter_anon_hash, anon_id_hash)
    ):
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.VALIDATION_ERROR,
            detail="Open on partner device.",
        )

    inviter_pid = str(inviter_doc["participant_id"])
    old_partner = next(
        (p for p in participants if str(p.get("participant_id")) != inviter_pid),
        None,
    )
    old_anon_hash = str(old_partner.get("anon_id_hash", "")) if old_partner else ""
    matched = bool(
        old_partner
        and old_anon_hash
        and anon_id_hash
        and secrets.compare_digest(old_anon_hash, anon_id_hash)
    )

    lock_hash = await optional_lock_hash(save_history, password)
    jti = generate_jti()
    replaced_old_pid: str | None = None

    if matched and old_partner is not None:
        pid = str(old_partner["participant_id"])
        role_val = cast(Literal["creator", "guest"], str(old_partner.get("role", "guest")))
        next_partner: dict[str, Any] = {
            **old_partner,
            "token_hash": hash_jti(jti),
            "last_seen": now,
            "is_online": False,
            "is_visible": False,
            "history_visible_from": None,
            "anon_id_hash": anon_id_hash,
        }
        if lock_hash is not None:
            next_partner["lock_hash"] = lock_hash
        if device_id:
            next_partner["device_id"] = device_id
    else:
        if old_partner is not None:
            replaced_old_pid = str(old_partner["participant_id"])
        pid = uuid4().hex
        role_val = "guest"
        next_partner = {
            "participant_id": pid,
            "display_name": display_name,
            "token_hash": hash_jti(jti),
            "role": "guest",
            "joined_at": now,
            "last_seen": now,
            "is_online": False,
            "is_visible": False,
            "history_visible_from": now,
            "anon_id_hash": anon_id_hash,
        }
        if lock_hash is not None:
            next_partner["lock_hash"] = lock_hash
        if device_id:
            next_partner["device_id"] = device_id

    updated = await room_repo.replace_participants_atomic(
        code,
        expected_token_hash=expected_hash,
        participants=[inviter_doc, next_partner],
    )
    if updated is None:
        raise ProblemException(
            status_code=status.HTTP_409_CONFLICT,
            error_code=ErrorCode.INVALID_SESSION,
            detail="Invite already used.",
        )

    jwt_token = issue_room_jwt(
        participant_id=pid,
        room_code=code,
        role=role_val,
        jti=jti,
        settings=settings,
    )
    public_self = to_public_participant(next_partner)
    resp = ReinviteAcceptResponse(
        room_code=code,
        participant_id=pid,
        display_name=str(next_partner["display_name"]),
        role=role_val,
        is_full=True,
        has_lock=bool(next_partner.get("lock_hash")),
        partner=find_partner(updated, pid),
        matched_previous=matched,
        history_restored=matched,
    )
    return resp, public_self, jwt_token, replaced_old_pid
