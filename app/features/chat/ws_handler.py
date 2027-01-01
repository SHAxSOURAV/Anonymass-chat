"""Incoming WebSocket frame dispatcher for text, typing, visibility, and heartbeat."""

import logging
from typing import Any

from fastapi import WebSocket

from app.core.errors import ProblemException
from app.features.calls.signaling import CALL_SIGNAL_EVENTS, handle_call_signal
from app.features.chat.service import ChatService
from app.features.presence.service import PresenceService

logger = logging.getLogger(__name__)


async def handle_ws_event(
    *,
    websocket: WebSocket,
    payload: dict[str, Any],
    room_doc: dict[str, Any],
    participant_doc: dict[str, Any],
    chat_service: ChatService,
    presence_service: PresenceService,
) -> None:
    room_code = str(room_doc["room_code"])
    participant_id = str(participant_doc["participant_id"])
    display_name = str(participant_doc["display_name"])
    event_type = str(payload.get("type", "")).strip()

    if event_type == "ping":
        raw_ts = payload.get("ts")
        ts_val = raw_ts if isinstance(raw_ts, (int, float)) else None
        await presence_service.handle_heartbeat(room_code, participant_id, websocket, ts_val)
        return

    if event_type == "presence.visibility":
        is_visible = bool(payload.get("is_visible", True))
        await presence_service.handle_visibility(room_code, participant_id, is_visible=is_visible)
        return

    if event_type == "message.seen":
        await chat_service.mark_seen(room_doc=room_doc, reader_id=participant_id)
        return

    if event_type == "typing.update":
        is_typing = bool(payload.get("is_typing", False))
        await presence_service.set_typing_cache(room_code, participant_id, is_typing=is_typing)
        await presence_service.manager.broadcast_room(
            room_code,
            {
                "type": "typing.update",
                "participant_id": participant_id,
                "display_name": display_name,
                "is_typing": is_typing,
            },
            exclude_participant_id=participant_id,
        )
        return

    if event_type == "telemetry.update":
        raw_telemetry = payload.get("telemetry")
        if isinstance(raw_telemetry, dict):
            await presence_service.update_telemetry(room_code, participant_id, raw_telemetry)
        return

    if event_type == "message.reaction":
        message_id = str(payload.get("message_id", "")).strip()
        raw_reaction = payload.get("reaction")
        reaction = str(raw_reaction) if raw_reaction is not None else None
        if message_id:
            await chat_service.toggle_reaction(
                room_doc=room_doc,
                participant_id=participant_id,
                message_id=message_id,
                reaction=reaction,
            )
        return

    if event_type in CALL_SIGNAL_EVENTS:
        await handle_call_signal(
            event_type=event_type,
            payload=payload,
            room_doc=room_doc,
            participant_doc=participant_doc,
            chat_service=chat_service,
            presence_service=presence_service,
        )
        return

    if event_type in {"e2ee.pubkey", "e2ee.key_share"}:
        await presence_service.manager.broadcast_room(
            room_code,
            {**payload, "type": event_type, "sender_id": participant_id},
            exclude_participant_id=participant_id,
        )
        return

    if event_type == "message.send":
        client_id = str(payload.get("client_id", ""))
        raw_text = str(payload.get("text", ""))
        encrypted = bool(payload.get("encrypted", False))
        raw_iv = payload.get("enc_iv")
        enc_iv = str(raw_iv)[:64] if isinstance(raw_iv, str) and raw_iv else None
        raw_epoch = payload.get("key_epoch", 0)
        key_epoch = int(raw_epoch) if isinstance(raw_epoch, int) and raw_epoch >= 0 else 0
        raw_reply = payload.get("reply_to")
        reply_to = raw_reply if isinstance(raw_reply, dict) else None
        try:
            message, _ = await chat_service.send_text_message(
                room_doc=room_doc,
                sender_doc=participant_doc,
                client_id=client_id,
                raw_text=raw_text,
                encrypted=encrypted,
                enc_iv=enc_iv,
                key_epoch=key_epoch,
                reply_to=reply_to,
            )
        except ProblemException as exc:
            await presence_service.manager.send_to_socket(
                websocket,
                {
                    "type": "error",
                    "code": exc.error_code,
                    "detail": exc.detail,
                    "client_id": client_id,
                },
            )
            return
        await presence_service.manager.send_to_socket(
            websocket,
            {
                "type": "message.ack",
                "client_id": message.client_id,
                "message_id": message.message_id,
                "created_at": message.created_at.isoformat(),
                "delivered_at": message.delivered_at.isoformat() if message.delivered_at else None,
            },
        )
        return

    logger.debug("ws_unknown_event room=%s type=%s", room_code, event_type)
    await presence_service.manager.send_to_socket(
        websocket,
        {
            "type": "error",
            "code": "UNKNOWN_EVENT",
            "detail": f"Unsupported event type '{event_type}'.",
        },
    )
