"""Secure password reset wiping all rooms, messages, media, sockets, and old cookies."""

import logging
from typing import Any

from redis.asyncio import Redis

from app.core.config import Settings
from app.core.redis import redis_key
from app.core.tasks import fire_and_forget
from app.features.chat.repository import MessageRepository
from app.features.lock.repository import DeviceRepository
from app.features.lock.service import LockService
from app.features.media.storage import MediaStorage
from app.features.presence.manager import PresenceManager
from app.features.rooms.repository import RoomRepository
from app.features.rooms.service import RoomService

logger = logging.getLogger(__name__)


async def _delete_media_keys(storage: MediaStorage | None, keys: list[str]) -> None:
    if storage is None or not keys:
        return
    for key in keys:
        try:
            await storage.delete(key)
        except Exception as exc:
            logger.warning("reset_media_delete_failed key=%s error=%s", key, exc)


async def reset_device_and_wipe_chats(
    *,
    new_password: str,
    device_token: str | None,
    cookies: dict[str, str],
    device_repo: DeviceRepository,
    room_repo: RoomRepository,
    message_repo: MessageRepository,
    presence_manager: PresenceManager,
    redis_client: Redis | None,
    media_storage: MediaStorage | None,
    settings: Settings,
) -> tuple[str, list[str], int, int]:
    """Delete every owned room/message/media/socket and rotate to a fresh Argon2 device lock."""
    lock_service = LockService(device_repo, settings)
    room_service = RoomService(room_repo, settings)
    existing_device = await lock_service.resolve_device(device_token)

    rooms_to_wipe: dict[str, dict[str, Any]] = {}
    if existing_device is not None:
        old_device_id = str(existing_device["device_id"])
        for room in await room_repo.find_rooms_by_device_id(old_device_id):
            rooms_to_wipe[str(room["room_code"])] = room

    # Also catch legacy rooms opened before device_id tracking, strictly after JWT+DB check.
    for name, value in cookies.items():
        if not name.startswith("duochat_") or name == "duochat_device":
            continue
        candidate_code = name.removeprefix("duochat_").upper()
        if candidate_code in rooms_to_wipe:
            continue
        try:
            room_doc, _ = await room_service.verify_session(candidate_code, value)
        except Exception:
            continue
        rooms_to_wipe[str(room_doc["room_code"])] = room_doc

    deleted_messages = 0
    media_keys: list[str] = []
    redis_keys: list[str] = []
    wiped_codes = list(rooms_to_wipe.keys())

    for code, room_doc in rooms_to_wipe.items():
        room_id = room_doc["_id"]
        media_keys.extend(await message_repo.list_media_keys_for_room(room_id))
        deleted_messages += await message_repo.delete_messages_for_room(room_id)
        await room_repo.delete_room_by_id(room_id)
        await presence_manager.close_room_sockets(code, code=4401, reason="Password reset")
        redis_keys.append(redis_key("presence", "room", code))

    if redis_client is not None and redis_keys:
        try:
            await redis_client.unlink(*redis_keys)
        except Exception as exc:
            logger.warning("reset_redis_unlink_failed error=%s", exc)

    if media_keys:
        fire_and_forget(_delete_media_keys(media_storage, media_keys), label="reset_media_wipe")

    if existing_device is not None:
        await device_repo.delete_by_device_id(str(existing_device["device_id"]))

    new_device_token = await lock_service.setup_password(new_password, existing_token=None)
    return new_device_token, wiped_codes, len(wiped_codes), deleted_messages
