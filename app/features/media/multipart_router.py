"""Authenticated direct-to-R2 single & multipart media upload endpoints (up to 3 GB)."""

from fastapi import APIRouter, Request, status

from app.core.config import get_settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.core.redis import check_rate_limit
from app.core.security import room_cookie_name
from app.features.chat.repository import MessageRepository
from app.features.chat.schemas import MediaPayload, MessagePublic
from app.features.chat.service import ChatService
from app.features.media.multipart_schemas import (
    MediaMultipartAbortRequest,
    MediaMultipartCompleteRequest,
    MediaMultipartInitRequest,
    MediaMultipartInitResponse,
)
from app.features.media.s3_multipart import (
    abort_s3_upload,
    assert_room_storage_key,
    complete_s3_upload,
    init_s3_upload,
    resolve_extension,
)
from app.features.media.storage import S3R2MediaStorage
from app.features.presence.service import PresenceService
from app.features.rooms.repository import RoomRepository
from app.features.rooms.service import RoomService

router = APIRouter(prefix="/api/v1/rooms", tags=["media"])


def _require_s3_storage(request: Request) -> S3R2MediaStorage:
    storage = request.app.state.media_storage
    if not isinstance(storage, S3R2MediaStorage):
        raise ProblemException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            error_code=ErrorCode.STORAGE_ERROR,
            detail="Multipart upload requires S3/R2 storage.",
        )
    return storage


@router.post("/{room_code}/media/multipart/init", response_model=MediaMultipartInitResponse)
async def init_media_upload(
    room_code: str,
    payload: MediaMultipartInitRequest,
    request: Request,
) -> MediaMultipartInitResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    token = request.cookies.get(room_cookie_name(room_code))
    room_service = RoomService(RoomRepository(request.app.state.database), settings)
    room_doc, participant_doc = await room_service.verify_session(room_code, token)

    allowed = await check_rate_limit(
        request.app.state.redis,
        "media_upload",
        str(participant_doc["participant_id"]),
        limit=settings.rate_limit_uploads_per_min,
    )
    if not allowed:
        raise ProblemException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            error_code=ErrorCode.RATE_LIMITED,
            detail="Rate limited.",
        )

    storage = _require_s3_storage(request)
    mime_type, ext = resolve_extension(payload.media_type, payload.mime_type)
    return await init_s3_upload(
        storage,
        room_code=str(room_doc["room_code"]),
        mime_type=mime_type,
        ext=ext,
        size_bytes=payload.size_bytes,
    )


@router.post(
    "/{room_code}/media/multipart/complete",
    response_model=MessagePublic,
    status_code=status.HTTP_201_CREATED,
)
async def complete_media_upload(
    room_code: str,
    payload: MediaMultipartCompleteRequest,
    request: Request,
) -> MessagePublic:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    db = request.app.state.database
    token = request.cookies.get(room_cookie_name(room_code))
    room_service = RoomService(RoomRepository(db), settings)
    room_doc, participant_doc = await room_service.verify_session(room_code, token)

    norm_code = str(room_doc["room_code"])
    assert_room_storage_key(norm_code, payload.storage_key)
    mime_type, _ = resolve_extension(payload.media_type, payload.mime_type)

    storage = _require_s3_storage(request)
    actual_size = await complete_s3_upload(
        storage,
        key=payload.storage_key,
        upload_id=payload.upload_id,
        parts=payload.parts,
    )

    signed_url = await storage.sign_url(payload.storage_key, "")
    clean_waveform = (
        [max(0, min(100, int(v))) for v in payload.waveform[:64]]
        if payload.waveform
        else None
    )
    media = MediaPayload(
        url=signed_url,
        storage_key=payload.storage_key,
        width=payload.width,
        height=payload.height,
        mime_type=mime_type,
        size_bytes=actual_size,
        duration_seconds=payload.duration_seconds,
        waveform=clean_waveform,
    )
    presence: PresenceService = request.app.state.presence_service
    chat_service = ChatService(MessageRepository(db), presence, media_storage=storage)
    try:
        message, inserted = await chat_service.create_media_message(
            room_doc=room_doc,
            sender_doc=participant_doc,
            client_id=payload.client_id,
            media=media,
            media_type=payload.media_type,
            reply_to=payload.reply_to,
        )
    except Exception:
        await storage.delete(payload.storage_key)
        raise
    if not inserted:
        await storage.delete(payload.storage_key)
    return message


@router.post("/{room_code}/media/multipart/abort")
async def abort_media_upload(
    room_code: str,
    payload: MediaMultipartAbortRequest,
    request: Request,
) -> dict[str, bool]:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    token = request.cookies.get(room_cookie_name(room_code))
    room_service = RoomService(RoomRepository(request.app.state.database), settings)
    room_doc, _ = await room_service.verify_session(room_code, token)

    assert_room_storage_key(str(room_doc["room_code"]), payload.storage_key)
    storage = _require_s3_storage(request)
    await abort_s3_upload(storage, key=payload.storage_key, upload_id=payload.upload_id)
    return {"aborted": True}
