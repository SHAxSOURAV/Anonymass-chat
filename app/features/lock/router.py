"""REST endpoints for first-visit password setup, unlock check, and wipe-on-reset."""

from fastapi import APIRouter, Request, Response, status

from app.core.config import get_settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.core.redis import check_rate_limit
from app.core.security import (
    DEVICE_COOKIE_NAME,
    delete_room_cookie,
    room_cookie_name,
    set_device_cookie,
)
from app.features.chat.repository import MessageRepository
from app.features.lock.repository import DeviceRepository
from app.features.lock.reset_service import reset_device_and_wipe_chats
from app.features.lock.schemas import (
    LockResetRequest,
    LockResetResponse,
    LockSetupRequest,
    LockStatusResponse,
    LockVerifyRequest,
    LockVerifyResponse,
)
from app.features.lock.service import LockService
from app.features.rooms.repository import RoomRepository

router = APIRouter(prefix="/api/v1/lock", tags=["lock"])


def _lock_service(request: Request) -> LockService:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    return LockService(DeviceRepository(request.app.state.database), settings)


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


@router.get("/status", response_model=LockStatusResponse)
async def get_lock_status(request: Request) -> LockStatusResponse:
    token = request.cookies.get(DEVICE_COOKIE_NAME)
    device = await _lock_service(request).resolve_device(token)
    return LockStatusResponse(has_password=device is not None)


@router.post("/setup", response_model=LockStatusResponse, status_code=status.HTTP_201_CREATED)
async def setup_lock(
    payload: LockSetupRequest,
    request: Request,
    response: Response,
) -> LockStatusResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    existing_token = request.cookies.get(DEVICE_COOKIE_NAME)
    token = await _lock_service(request).setup_password(payload.password, existing_token)
    set_device_cookie(response, token=token, settings=settings)
    return LockStatusResponse(has_password=True)


@router.post("/verify", response_model=LockVerifyResponse)
async def verify_lock(
    payload: LockVerifyRequest,
    request: Request,
) -> LockVerifyResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    token = request.cookies.get(DEVICE_COOKIE_NAME)
    allowed = await check_rate_limit(
        request.app.state.redis,
        "lock_verify",
        _client_ip(request),
        limit=settings.rate_limit_lock_per_min,
    )
    if not allowed:
        raise ProblemException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            error_code=ErrorCode.RATE_LIMITED,
            detail="Too many attempts. Wait a minute.",
        )
    await _lock_service(request).verify_password(token, payload.password)
    return LockVerifyResponse(unlocked=True)


@router.post("/reset", response_model=LockResetResponse)
async def reset_lock(
    payload: LockResetRequest,
    request: Request,
    response: Response,
) -> LockResetResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    allowed = await check_rate_limit(
        request.app.state.redis,
        "lock_reset",
        _client_ip(request),
        limit=settings.rate_limit_lock_per_min,
    )
    if not allowed:
        raise ProblemException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            error_code=ErrorCode.RATE_LIMITED,
            detail="Too many reset attempts. Wait a minute.",
        )

    db = request.app.state.database
    new_token, wiped_codes, deleted_rooms, deleted_messages = await reset_device_and_wipe_chats(
        new_password=payload.password,
        device_token=request.cookies.get(DEVICE_COOKIE_NAME),
        cookies=dict(request.cookies),
        device_repo=DeviceRepository(db),
        room_repo=RoomRepository(db),
        message_repo=MessageRepository(db),
        presence_manager=request.app.state.presence_manager,
        redis_client=request.app.state.redis,
        media_storage=request.app.state.media_storage,
        settings=settings,
    )
    cookies_to_clear = {
        name
        for name in request.cookies
        if name.startswith("duochat_") and name != DEVICE_COOKIE_NAME
    }
    cookies_to_clear.update(room_cookie_name(code) for code in wiped_codes)
    for cname in cookies_to_clear:
        delete_room_cookie(response, cookie_name=cname, settings=settings)

    set_device_cookie(response, token=new_token, settings=settings)
    return LockResetResponse(
        has_password=True,
        deleted_rooms=deleted_rooms,
        deleted_messages=deleted_messages,
    )
