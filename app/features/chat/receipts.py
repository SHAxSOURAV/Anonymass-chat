"""Delivery and seen receipt broadcast helpers for chat messages."""

from typing import Any

from app.features.chat.repository import MessageRepository
from app.features.presence.service import PresenceService
from app.features.rooms.repository import utcnow


async def mark_and_broadcast_delivered(
    *,
    repo: MessageRepository,
    presence: PresenceService,
    room_doc: dict[str, Any],
    receiver_id: str,
) -> int:
    now = utcnow()
    modified = await repo.mark_delivered(
        room_doc["_id"], receiver_id=receiver_id, timestamp=now
    )
    if modified > 0:
        room_code = str(room_doc["room_code"])
        await presence.manager.broadcast_room(
            room_code,
            {
                "type": "message.receipt",
                "room_code": room_code,
                "reader_id": receiver_id,
                "status": "delivered",
                "timestamp": now.isoformat(),
            },
            exclude_participant_id=receiver_id,
        )
    return modified


async def mark_and_broadcast_seen(
    *,
    repo: MessageRepository,
    presence: PresenceService,
    room_doc: dict[str, Any],
    reader_id: str,
) -> int:
    now = utcnow()
    modified = await repo.mark_seen(room_doc["_id"], reader_id=reader_id, timestamp=now)
    if modified > 0:
        room_code = str(room_doc["room_code"])
        await presence.manager.broadcast_room(
            room_code,
            {
                "type": "message.receipt",
                "room_code": room_code,
                "reader_id": reader_id,
                "status": "seen",
                "timestamp": now.isoformat(),
            },
            exclude_participant_id=reader_id,
        )
    return modified
