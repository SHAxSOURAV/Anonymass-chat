"""Batch unread message counter authenticated strictly via HttpOnly room cookies."""

import secrets
from collections.abc import Mapping

from app.core.config import Settings
from app.core.errors import ProblemException
from app.core.security import (
    ANON_COOKIE_NAME,
    DEVICE_COOKIE_NAME,
    decode_room_jwt,
    hash_jti,
)
from app.features.chat.repository import MessageRepository
from app.features.rooms.repository import RoomRepository
from app.features.rooms.schemas import RoomUnreadResponse, normalize_room_code

ROOM_COOKIE_PREFIX = "duochat_"
MAX_UNREAD_ROOMS = 100


def _extract_candidate_claims(
    cookies: Mapping[str, str],
    settings: Settings,
    allowed_codes: set[str] | None,
) -> dict[str, tuple[str, str]]:
    """Return {room_code: (participant_id, expected_jti_hash)} for valid JWT cookies."""
    candidates: dict[str, tuple[str, str]] = {}
    for name, token in cookies.items():
        if not name.startswith(ROOM_COOKIE_PREFIX) or name in {
            DEVICE_COOKIE_NAME,
            ANON_COOKIE_NAME,
        }:
            continue
        code = normalize_room_code(name.removeprefix(ROOM_COOKIE_PREFIX))
        if not code or (allowed_codes is not None and code not in allowed_codes):
            continue
        try:
            claims = decode_room_jwt(token, expected_room_code=code, settings=settings)
        except ProblemException:
            continue
        candidates[code] = (str(claims["sub"]), hash_jti(str(claims["jti"])))
        if len(candidates) >= MAX_UNREAD_ROOMS:
            break
    return candidates


async def compute_unread_summary(
    *,
    cookies: Mapping[str, str],
    room_repo: RoomRepository,
    msg_repo: MessageRepository,
    settings: Settings,
    filter_codes: list[str] | None = None,
) -> RoomUnreadResponse:
    allowed = (
        {normalize_room_code(c) for c in filter_codes if c.strip()}
        if filter_codes is not None
        else None
    )
    if allowed is not None and not allowed:
        return RoomUnreadResponse(total_unread=0, counts={})

    candidates = _extract_candidate_claims(cookies, settings, allowed)
    if not candidates:
        return RoomUnreadResponse(total_unread=0, counts={})

    rooms = await room_repo.find_by_codes(list(candidates.keys()))
    verified: dict[str, tuple[str, object | None]] = {}
    for room_doc in rooms:
        code = str(room_doc.get("room_code", ""))
        cand = candidates.get(code)
        if cand is None:
            continue
        expected_sub, expected_hash = cand
        for participant in room_doc.get("participants", []):
            if str(participant.get("participant_id")) != expected_sub:
                continue
            if secrets.compare_digest(str(participant.get("token_hash", "")), expected_hash):
                verified[code] = (expected_sub, participant.get("history_visible_from"))
            break

    if not verified:
        return RoomUnreadResponse(total_unread=0, counts={})

    counts = await msg_repo.count_unread_by_rooms(verified)
    return RoomUnreadResponse(total_unread=sum(counts.values()), counts=counts)
