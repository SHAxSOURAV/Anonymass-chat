"""Presence tracking service persisting last_seen to MongoDB and mirroring to Redis."""

import json
import logging
import time
from typing import Any

from fastapi import WebSocket
from redis.asyncio import Redis

from app.core.redis import redis_key
from app.features.presence.manager import PresenceManager
from app.features.presence.telemetry import RoomTelemetryStore
from app.features.rooms.repository import RoomRepository, utcnow
from app.features.rooms.schemas import RoomParticipantPublic
from app.features.rooms.service import find_partner, to_public_participant

logger = logging.getLogger(__name__)
PRESENCE_TTL_SECONDS = 75
TYPING_TTL_SECONDS = 4
HEARTBEAT_DB_INTERVAL_SECONDS = 15.0


def _find_self(updated: dict[str, Any], participant_id: str) -> dict[str, Any] | None:
    return next(
        (p for p in updated.get("participants", []) if str(p["participant_id"]) == participant_id),
        None,
    )


class PresenceService:
    def __init__(
        self,
        manager: PresenceManager,
        room_repo: RoomRepository,
        redis_client: Redis | None = None,
    ) -> None:
        self.manager = manager
        self.room_repo = room_repo
        self.redis = redis_client
        self.telemetry = RoomTelemetryStore()
        self._last_hb_write: dict[str, float] = {}

    async def _mirror_presence_redis(
        self, room_code: str, participant: RoomParticipantPublic
    ) -> None:
        if self.redis is None:
            return
        key = redis_key("presence", "room", room_code)
        try:
            raw = await self.redis.get(key)
            snapshot: dict[str, Any] = json.loads(raw) if raw else {}
            snapshot[participant.participant_id] = participant.model_dump(mode="json")
            await self.redis.set(key, json.dumps(snapshot), ex=PRESENCE_TTL_SECONDS)
        except Exception as exc:
            logger.debug("redis_presence_mirror_failed error=%s", exc)

    async def set_typing_cache(
        self, room_code: str, participant_id: str, *, is_typing: bool
    ) -> None:
        if self.redis is None:
            return
        key = redis_key("typing", room_code, participant_id)
        try:
            if is_typing:
                await self.redis.set(key, "1", ex=TYPING_TTL_SECONDS)
            else:
                await self.redis.delete(key)
        except Exception as exc:
            logger.debug("redis_typing_cache_failed error=%s", exc)

    async def handle_connect(
        self, room_code: str, participant_id: str, websocket: WebSocket
    ) -> None:
        lock = self.manager.participant_lock(room_code, participant_id)
        async with lock:
            self.manager.add_socket(room_code, participant_id, websocket)
            now = utcnow()
            updated = await self.room_repo.update_participant_presence(
                room_code,
                participant_id,
                is_online=True,
                is_visible=True,
                last_seen=now,
            )
        if updated is None:
            return
        self_doc = _find_self(updated, participant_id)
        partner = find_partner(updated, participant_id)
        snapshot_payload = {
            "type": "room.snapshot",
            "room_code": room_code,
            "self_participant_id": participant_id,
            "is_full": len(updated.get("participants", [])) >= 2,
            "partner": partner.model_dump(mode="json") if partner else None,
        }
        await self.manager.send_to_socket(websocket, snapshot_payload)
        if self_doc is not None:
            public_self = to_public_participant(self_doc)
            await self._mirror_presence_redis(room_code, public_self)
            await self.manager.broadcast_room(
                room_code,
                {
                    "type": "presence.update",
                    "participant": public_self.model_dump(mode="json"),
                },
                exclude_participant_id=participant_id,
            )

    async def handle_visibility(
        self, room_code: str, participant_id: str, *, is_visible: bool
    ) -> None:
        lock = self.manager.participant_lock(room_code, participant_id)
        async with lock:
            is_online = self.manager.has_active_sockets(room_code, participant_id)
            now = utcnow()
            updated = await self.room_repo.update_participant_presence(
                room_code,
                participant_id,
                is_online=is_online,
                is_visible=is_visible if is_online else False,
                last_seen=now,
            )
        if updated is None:
            return
        self_doc = _find_self(updated, participant_id)
        if self_doc is not None:
            public_self = to_public_participant(self_doc)
            await self._mirror_presence_redis(room_code, public_self)
            await self.manager.broadcast_room(
                room_code,
                {
                    "type": "presence.update",
                    "participant": public_self.model_dump(mode="json"),
                },
                exclude_participant_id=participant_id,
            )

    async def handle_heartbeat(
        self, room_code: str, participant_id: str, websocket: WebSocket, ts: int | float | None
    ) -> None:
        await self.manager.send_to_socket(
            websocket,
            {
                "type": "pong",
                "ts": ts,
                "server_ts": int(time.time() * 1000),
            },
        )
        key = f"{room_code}:{participant_id}"
        now_mono = time.monotonic()
        if now_mono - self._last_hb_write.get(key, 0.0) < HEARTBEAT_DB_INTERVAL_SECONDS:
            return
        self._last_hb_write[key] = now_mono
        await self.room_repo.update_participant_presence(
            room_code,
            participant_id,
            last_seen=utcnow(),
        )

    async def handle_disconnect(
        self, room_code: str, participant_id: str, websocket: WebSocket
    ) -> None:
        lock = self.manager.participant_lock(room_code, participant_id)
        async with lock:
            remaining = self.manager.remove_socket(room_code, participant_id, websocket)
            if remaining > 0:
                return
            self._last_hb_write.pop(f"{room_code}:{participant_id}", None)
            now = utcnow()
            updated = await self.room_repo.update_participant_presence(
                room_code,
                participant_id,
                is_online=False,
                is_visible=False,
                last_seen=now,
            )
        await self.set_typing_cache(room_code, participant_id, is_typing=False)
        if updated is None:
            return
        self_doc = _find_self(updated, participant_id)
        if self_doc is not None:
            public_self = to_public_participant(self_doc)
            await self._mirror_presence_redis(room_code, public_self)
            await self.manager.broadcast_room(
                room_code,
                {
                    "type": "presence.update",
                    "participant": public_self.model_dump(mode="json"),
                },
                exclude_participant_id=participant_id,
            )

    async def notify_partner_joined(
        self, room_code: str, partner: RoomParticipantPublic
    ) -> None:
        await self.manager.broadcast_room(
            room_code,
            {
                "type": "partner.joined",
                "partner": partner.model_dump(mode="json"),
            },
            exclude_participant_id=partner.participant_id,
        )

    async def send_telemetry_snapshot(self, room_code: str, websocket: WebSocket) -> None:
        items = self.telemetry.get_room(room_code)
        if not items:
            return
        await self.manager.send_to_socket(
            websocket,
            {"type": "telemetry.snapshot", "items": items},
        )

    async def update_telemetry(
        self, room_code: str, participant_id: str, raw: dict[str, Any]
    ) -> None:
        clean = self.telemetry.set(room_code, participant_id, raw)
        if clean is None:
            return
        await self.manager.broadcast_room(
            room_code,
            {
                "type": "telemetry.update",
                "participant_id": participant_id,
                "telemetry": clean,
            },
            exclude_participant_id=participant_id,
        )
