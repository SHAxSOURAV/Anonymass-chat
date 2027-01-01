"""Authenticated multipart photo upload and private local media download endpoints."""

import mimetypes
import re
from typing import Annotated

from fastapi import APIRouter, File, Form, Request, Response, UploadFile, status

from app.core.config import get_settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.core.redis import check_rate_limit
from app.core.security import room_cookie_name
from app.features.chat.repository import MessageRepository
from app.features.chat.schemas import MessagePublic
from app.features.chat.service import ChatService
from app.features.media.service import MediaService
from app.features.media.storage import LocalMediaStorage
from app.features.presence.service import PresenceService
from app.features.rooms.repository import RoomRepository
from app.features.rooms.service import RoomService

router = APIRouter(prefix="/api/v1/rooms", tags=["media"])
_SAFE_FILENAME = re.compile(r"^[a-f0-9]{32}\.(jpg|png|webp)$")


@router.post(
    "/{room_code}/media",
    response_model=MessagePublic,
    status_code=status.HTTP_201_CREATED,
)
async def upload_room_photo(
    room_code: str,
    request: Request,
    file: Annotated[UploadFile, File()],
    client_id: Annotated[str, Form()],
) -> MessagePublic:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    db = request.app.state.database
    token = request.cookies.get(room_cookie_name(room_code))
    room_service = RoomService(RoomRepository(db), settings)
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
            detail="Too many uploads. Please wait a moment.",
        )

    raw_bytes = await file.read(settings.max_upload_bytes + 1)
    presence: PresenceService = request.app.state.presence_service
    storage = request.app.state.media_storage
    chat_service = ChatService(MessageRepository(db), presence, media_storage=storage)
    media_service = MediaService(
        storage,
        chat_service,
        max_upload_bytes=settings.max_upload_bytes,
    )
    return await media_service.upload_photo(
        room_doc=room_doc,
        sender_doc=participant_doc,
        client_id=client_id,
        raw_bytes=raw_bytes,
    )


@router.get("/{room_code}/media/file/{filename}")
async def get_local_room_photo(
    room_code: str,
    filename: str,
    request: Request,
) -> Response:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    if not _SAFE_FILENAME.match(filename):
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.STORAGE_ERROR,
            detail="Invalid media filename.",
        )
    token = request.cookies.get(room_cookie_name(room_code))
    room_service = RoomService(RoomRepository(request.app.state.database), settings)
    room_doc, _ = await room_service.verify_session(room_code, token)
    storage = request.app.state.media_storage
    if not isinstance(storage, LocalMediaStorage):
        raise ProblemException(
            status_code=status.HTTP_404_NOT_FOUND,
            error_code=ErrorCode.STORAGE_ERROR,
            detail="Local media serving is disabled for the active storage provider.",
        )
    data = await storage.read_bytes(str(room_doc["room_code"]), filename)
    media_type = mimetypes.guess_type(filename)[0] or "application/octet-stream"
    return Response(
        content=data,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=3600"},
    )
