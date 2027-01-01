"""REST history endpoint and HttpOnly-cookie authenticated WebSocket endpoint."""

import logging
from typing import Annotated, Any

from fastapi import APIRouter, Query, Request, WebSocket, WebSocketDisconnect, status

from app.core.config import get_settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.core.security import is_allowed_ws_origin, room_cookie_name
from app.features.chat.repository import MessageRepository
from app.features.chat.schemas import MessageHistoryResponse
from app.features.chat.service import ChatService
from app.features.chat.ws_handler import handle_ws_event
from app.features.presence.service import PresenceService
from app.features.rooms.repository import RoomRepository
from app.features.rooms.service import RoomService

logger = logging.getLogger(__name__)
router = APIRouter(tags=["chat"])


@router.get("/api/v1/rooms/{room_code}/messages", response_model=MessageHistoryResponse)
async def get_room_messages(
    room_code: str,
    request: Request,
    before: Annotated[str | None, Query()] = None,
    after: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
) -> MessageHistoryResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    db = request.app.state.database
    token = request.cookies.get(room_cookie_name(room_code))
    room_service = RoomService(RoomRepository(db), settings)
    room_doc, participant_doc = await room_service.verify_session(room_code, token)
    presence: PresenceService = request.app.state.presence_service
    storage = request.app.state.media_storage
    chat_service = ChatService(MessageRepository(db), presence, media_storage=storage)
    return await chat_service.get_history(
        room_doc=room_doc,
        before=before,
        after=after,
        min_created_at=participant_doc.get("history_visible_from"),
        limit=limit,
    )


@router.websocket("/ws/{room_code}")
async def chat_websocket(websocket: WebSocket, room_code: str) -> None:
    settings = getattr(websocket.app.state, "settings", None) or get_settings()
    origin = websocket.headers.get("origin")
    host = websocket.headers.get("host")
    if not is_allowed_ws_origin(origin, host, settings):
        await websocket.close(
            code=status.WS_1008_POLICY_VIOLATION,
            reason="Forbidden origin.",
        )
        return

    token = websocket.cookies.get(room_cookie_name(room_code))
    db = websocket.app.state.database
    room_service = RoomService(RoomRepository(db), settings)
    try:
        room_doc, participant_doc = await room_service.verify_session(room_code, token)
    except ProblemException as exc:
        close_code = 4404 if exc.error_code == ErrorCode.ROOM_NOT_FOUND else 4401
        await websocket.close(code=close_code, reason=exc.detail)
        return

    norm_code = str(room_doc["room_code"])
    participant_id = str(participant_doc["participant_id"])
    presence: PresenceService = websocket.app.state.presence_service
    storage = websocket.app.state.media_storage
    chat_service = ChatService(MessageRepository(db), presence, media_storage=storage)

    await websocket.accept()
    await presence.handle_connect(norm_code, participant_id, websocket)
    await presence.send_telemetry_snapshot(norm_code, websocket)
    await chat_service.mark_delivered(room_doc=room_doc, receiver_id=participant_id)
    try:
        while True:
            raw_data: Any = await websocket.receive_json()
            if not isinstance(raw_data, dict):
                await presence.manager.send_to_socket(
                    websocket,
                    {
                        "type": "error",
                        "code": "INVALID_FRAME",
                        "detail": "WebSocket payload must be a JSON object.",
                    },
                )
                continue
            await handle_ws_event(
                websocket=websocket,
                payload=raw_data,
                room_doc=room_doc,
                participant_doc=participant_doc,
                chat_service=chat_service,
                presence_service=presence,
            )
    except WebSocketDisconnect:
        logger.debug("ws_disconnected room=%s participant=%s", norm_code, participant_id)
    except Exception as exc:
        logger.warning("ws_error room=%s participant=%s error=%s", norm_code, participant_id, exc)
    finally:
        await presence.handle_disconnect(norm_code, participant_id, websocket)
