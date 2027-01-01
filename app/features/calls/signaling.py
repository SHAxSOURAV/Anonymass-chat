"""WebRTC signaling relay and minimal MongoDB call-summary log persistence."""

from typing import Any, Literal, cast
from uuid import uuid4

from app.features.chat.mappers import to_public_message
from app.features.chat.schemas import CallMeta
from app.features.chat.service import ChatService
from app.features.presence.service import PresenceService
from app.features.rooms.repository import utcnow

CALL_SIGNAL_EVENTS = frozenset(
    {
        "call.invite",
        "call.ringing",
        "call.accept",
        "call.reject",
        "call.offer",
        "call.answer",
        "call.ice",
        "call.end",
    }
)


async def handle_call_signal(
    *,
    event_type: str,
    payload: dict[str, Any],
    room_doc: dict[str, Any],
    participant_doc: dict[str, Any],
    chat_service: ChatService,
    presence_service: PresenceService,
) -> None:
    room_code = str(room_doc["room_code"])
    sender_id = str(participant_doc["participant_id"])
    sender_name = str(participant_doc["display_name"])

    delivered_count = await presence_service.manager.broadcast_room(
        room_code,
        {
            **payload,
            "type": event_type,
            "sender_id": sender_id,
            "sender_name": sender_name,
        },
        exclude_participant_id=sender_id,
    )

    if event_type == "call.invite":
        await presence_service.manager.send_to_participant(
            room_code,
            sender_id,
            {
                "type": "call.delivery",
                "call_id": str(payload.get("call_id", "")),
                "delivered": delivered_count > 0,
            },
        )

    if event_type in {"call.reject", "call.end"} and payload.get("log_status"):
        raw_status = str(payload.get("log_status"))
        if raw_status not in {"missed", "declined", "ended"}:
            return
        raw_mode = str(payload.get("mode", "video"))
        clean_mode = raw_mode if raw_mode in {"audio", "video"} else "video"
        mode_val = cast(Literal["audio", "video"], clean_mode)
        status_val = cast(Literal["missed", "declined", "ended"], raw_status)
        raw_dur = payload.get("duration_seconds", 0)
        duration = int(raw_dur) if isinstance(raw_dur, (int, float)) and raw_dur >= 0 else 0
        call_id = str(payload.get("call_id", "")).strip() or uuid4().hex
        doc: dict[str, Any] = {
            "message_id": uuid4().hex,
            "client_id": f"call-{call_id}",
            "room_id": room_doc["_id"],
            "room_code": room_code,
            "sender_id": str(payload.get("caller_id") or sender_id),
            "sender_name": str(payload.get("caller_name") or sender_name),
            "type": "call",
            "text": None,
            "encrypted": False,
            "enc_iv": None,
            "key_epoch": 0,
            "reply_to": None,
            "reactions": {},
            "media": None,
            "call_meta": CallMeta(
                mode=mode_val,
                status=status_val,
                duration_seconds=min(duration, 86400),
            ).model_dump(),
            "created_at": utcnow(),
            "delivered_at": None,
            "seen_at": None,
        }
        stored, inserted = await chat_service.repo.insert_idempotent(doc)
        if inserted:
            message = to_public_message(stored)
            await presence_service.manager.broadcast_room(
                room_code,
                {"type": "message.new", "message": message.model_dump(mode="json")},
            )
