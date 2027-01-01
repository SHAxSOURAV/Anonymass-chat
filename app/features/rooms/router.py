"""HTTP endpoints for creating, inspecting, joining, unlocking, and wiping 1-on-1 rooms."""

import logging
from typing import Annotated

from fastapi import APIRouter, Query, Request, Response, status

from app.core.config import get_settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.core.redis import check_rate_limit, redis_key
from app.core.security import (
    DEVICE_COOKIE_NAME,
    delete_room_cookie,
    ensure_anon_id_hash,
    room_cookie_name,
    set_room_cookie,
)
from app.core.tasks import fire_and_forget
from app.features.chat.repository import MessageRepository
from app.features.lock.repository import DeviceRepository
from app.features.lock.service import LockService
from app.features.media.storage import MediaStorage
from app.features.presence.service import PresenceService
from app.features.rooms.repository import RoomRepository
from app.features.rooms.schemas import (
    CreateRoomRequest,
    JoinRoomRequest,
    RoomInfoResponse,
    RoomResetResponse,
    RoomSessionResponse,
    RoomUnlockRequest,
    RoomUnlockResponse,
    RoomUnreadResponse,
)
from app.features.rooms.service import RoomService
from app.features.rooms.unread import compute_unread_summary

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/rooms", tags=["rooms"])


def _room_service(request: Request) -> RoomService:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    return RoomService(RoomRepository(request.app.state.database), settings)


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


async def _resolve_device_id(request: Request) -> str | None:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    token = request.cookies.get(DEVICE_COOKIE_NAME)
    if not token:
        return None
    lock_service = LockService(DeviceRepository(request.app.state.database), settings)
    device = await lock_service.resolve_device(token)
    return str(device["device_id"]) if device is not None else None


async def _delete_media_bg(storage: MediaStorage | None, keys: list[str]) -> None:
    if storage is None or not keys:
        return
    for key in keys:
        try:
            await storage.delete(key)
        except Exception as exc:
            logger.warning("room_reset_media_delete_failed key=%s error=%s", key, exc)


@router.post("", response_model=RoomSessionResponse, status_code=status.HTTP_201_CREATED)
async def create_room(
    payload: CreateRoomRequest,
    request: Request,
    response: Response,
) -> RoomSessionResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    allowed = await check_rate_limit(
        request.app.state.redis,
        "room_create",
        _client_ip(request),
        limit=settings.rate_limit_rooms_per_min,
    )
    if not allowed:
        raise ProblemException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            error_code=ErrorCode.RATE_LIMITED,
            detail="Rate limited.",
        )
    device_id = await _resolve_device_id(request)
    anon_id_hash = ensure_anon_id_hash(request, response, settings=settings)
    resp, token = await _room_service(request).create_room(
        payload.display_name,
        save_history=payload.save_history,
        password=payload.password,
        device_id=device_id,
        anon_id_hash=anon_id_hash,
    )
    set_room_cookie(response, room_code=resp.room_code, token=token, settings=settings)
    return resp


@router.get("/unread", response_model=RoomUnreadResponse)
async def get_unread_counts(
    request: Request,
    codes: Annotated[str | None, Query(max_length=2000)] = None,
) -> RoomUnreadResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    db = request.app.state.database
    filter_codes = [c for c in codes.split(",") if c.strip()] if codes is not None else None
    return await compute_unread_summary(
        cookies=request.cookies,
        room_repo=RoomRepository(db),
        msg_repo=MessageRepository(db),
        settings=settings,
        filter_codes=filter_codes,
    )


@router.get("/{room_code}", response_model=RoomInfoResponse)
async def get_room_info(room_code: str, request: Request) -> RoomInfoResponse:
    return await _room_service(request).get_room_info(room_code)


@router.post("/{room_code}/join", response_model=RoomSessionResponse)
async def join_room(
    room_code: str,
    payload: JoinRoomRequest,
    request: Request,
    response: Response,
) -> RoomSessionResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    allowed = await check_rate_limit(
        request.app.state.redis,
        "room_join",
        _client_ip(request),
        limit=settings.rate_limit_joins_per_min,
    )
    if not allowed:
        raise ProblemException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            error_code=ErrorCode.RATE_LIMITED,
            detail="Rate limited.",
        )
    device_id = await _resolve_device_id(request)
    anon_id_hash = ensure_anon_id_hash(request, response, settings=settings)
    resp, joined_public, token = await _room_service(request).join_room(
        room_code,
        payload.display_name,
        save_history=payload.save_history,
        password=payload.password,
        device_id=device_id,
        anon_id_hash=anon_id_hash,
    )
    set_room_cookie(response, room_code=resp.room_code, token=token, settings=settings)
    presence: PresenceService = request.app.state.presence_service
    await presence.notify_partner_joined(resp.room_code, joined_public)
    return resp


@router.get("/{room_code}/session", response_model=RoomSessionResponse)
async def get_session(room_code: str, request: Request) -> RoomSessionResponse:
    token = request.cookies.get(room_cookie_name(room_code))
    return await _room_service(request).get_session_snapshot(room_code, token)


@router.post("/{room_code}/unlock", response_model=RoomUnlockResponse)
async def unlock_room(
    room_code: str,
    payload: RoomUnlockRequest,
    request: Request,
) -> RoomUnlockResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    allowed = await check_rate_limit(
        request.app.state.redis,
        "room_unlock",
        _client_ip(request),
        limit=settings.rate_limit_lock_per_min,
    )
    if not allowed:
        raise ProblemException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            error_code=ErrorCode.RATE_LIMITED,
            detail="Rate limited.",
        )
    token = request.cookies.get(room_cookie_name(room_code))
    await _room_service(request).verify_room_password(room_code, token, payload.password)
    return RoomUnlockResponse(unlocked=True)


@router.post("/{room_code}/reset", response_model=RoomResetResponse)
async def reset_room(
    room_code: str,
    request: Request,
    response: Response,
) -> RoomResetResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    allowed = await check_rate_limit(
        request.app.state.redis,
        "room_reset",
        _client_ip(request),
        limit=settings.rate_limit_lock_per_min,
    )
    if not allowed:
        raise ProblemException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            error_code=ErrorCode.RATE_LIMITED,
            detail="Rate limited.",
        )
    db = request.app.state.database
    token = request.cookies.get(room_cookie_name(room_code))
    room_doc, _ = await _room_service(request).verify_session(room_code, token)
    norm_code = str(room_doc["room_code"])
    room_id = room_doc["_id"]

    msg_repo = MessageRepository(db)
    room_repo = RoomRepository(db)
    media_keys = await msg_repo.list_media_keys_for_room(room_id)
    deleted_messages = await msg_repo.delete_messages_for_room(room_id)
    await room_repo.delete_room_by_id(room_id)
    await request.app.state.presence_manager.close_room_sockets(
        norm_code, code=4401, reason="Room wiped"
    )
    request.app.state.presence_service.telemetry.clear_room(norm_code)
    if request.app.state.redis is not None:
        try:
            await request.app.state.redis.unlink(redis_key("presence", "room", norm_code))
        except Exception as exc:
            logger.warning("room_reset_redis_failed error=%s", exc)
    if media_keys:
        fire_and_forget(
            _delete_media_bg(request.app.state.media_storage, media_keys),
            label="room_reset_media",
        )
    delete_room_cookie(response, cookie_name=room_cookie_name(norm_code), settings=settings)
    return RoomResetResponse(deleted=True, deleted_messages=deleted_messages)
