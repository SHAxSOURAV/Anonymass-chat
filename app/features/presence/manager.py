"""In-memory WebSocket connection registry with per-participant asyncio locks."""

import asyncio
import contextlib
import logging
from typing import Any

from fastapi import WebSocket

logger = logging.getLogger(__name__)


class PresenceManager:
    def __init__(self) -> None:
        self._rooms: dict[str, dict[str, set[WebSocket]]] = {}
        self._locks: dict[str, asyncio.Lock] = {}

    def participant_lock(self, room_code: str, participant_id: str) -> asyncio.Lock:
        key = f"{room_code}:{participant_id}"
        lock = self._locks.get(key)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[key] = lock
        return lock

    def add_socket(self, room_code: str, participant_id: str, websocket: WebSocket) -> int:
        room = self._rooms.setdefault(room_code, {})
        sockets = room.setdefault(participant_id, set())
        sockets.add(websocket)
        return len(sockets)

    def remove_socket(self, room_code: str, participant_id: str, websocket: WebSocket) -> int:
        room = self._rooms.get(room_code)
        if room is None:
            return 0
        sockets = room.get(participant_id)
        if sockets is None:
            return 0
        sockets.discard(websocket)
        remaining = len(sockets)
        if remaining == 0:
            room.pop(participant_id, None)
        if not room:
            self._rooms.pop(room_code, None)
            self._locks.pop(f"{room_code}:{participant_id}", None)
        return remaining

    def has_active_sockets(self, room_code: str, participant_id: str) -> bool:
        return bool(self._rooms.get(room_code, {}).get(participant_id))

    def has_other_active_participant(self, room_code: str, exclude_participant_id: str) -> bool:
        room = self._rooms.get(room_code)
        if not room:
            return False
        return any(pid != exclude_participant_id and bool(socks) for pid, socks in room.items())

    async def send_to_socket(self, websocket: WebSocket, payload: dict[str, Any]) -> bool:
        try:
            await websocket.send_json(payload)
            return True
        except Exception as exc:
            logger.debug("ws_send_failed error=%s", exc)
            return False

    async def send_to_participant(
        self, room_code: str, participant_id: str, payload: dict[str, Any]
    ) -> None:
        sockets = list(self._rooms.get(room_code, {}).get(participant_id, ()))
        for ws in sockets:
            await self.send_to_socket(ws, payload)

    async def broadcast_room(
        self,
        room_code: str,
        payload: dict[str, Any],
        *,
        exclude_participant_id: str | None = None,
    ) -> int:
        room = self._rooms.get(room_code)
        if not room:
            return 0
        targets: list[WebSocket] = []
        for pid, sockets in list(room.items()):
            if exclude_participant_id and pid == exclude_participant_id:
                continue
            targets.extend(list(sockets))
        if not targets:
            return 0
        results = await asyncio.gather(
            *(self.send_to_socket(ws, payload) for ws in targets),
            return_exceptions=True,
        )
        delivered = 0
        for ws, res in zip(targets, results, strict=False):
            if res is True:
                delivered += 1
            else:
                with contextlib.suppress(Exception):
                    await ws.close()
        return delivered

    async def close_participant_sockets(
        self,
        room_code: str,
        participant_id: str,
        *,
        code: int = 4401,
        reason: str = "Session replaced",
    ) -> None:
        room = self._rooms.get(room_code)
        if not room:
            return
        sockets = list(room.pop(participant_id, set()))
        if not room:
            self._rooms.pop(room_code, None)
            self._locks.pop(f"{room_code}:{participant_id}", None)
        for ws in sockets:
            with contextlib.suppress(Exception):
                await ws.close(code=code, reason=reason)

    async def close_room_sockets(
        self, room_code: str, *, code: int = 4401, reason: str = "Room reset"
    ) -> None:
        room = self._rooms.pop(room_code, None)
        if not room:
            return
        targets: list[WebSocket] = []
        for pid, sockets in room.items():
            targets.extend(list(sockets))
            self._locks.pop(f"{room_code}:{pid}", None)
        for ws in targets:
            with contextlib.suppress(Exception):
                await ws.close(code=code, reason=reason)
