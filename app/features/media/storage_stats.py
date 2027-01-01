"""Room & DuoChat R2 storage monitor endpoint (60s Redis-cached prefix sum)."""

import asyncio
import json
import logging

from fastapi import APIRouter, Request
from pydantic import BaseModel

from app.core.config import get_settings
from app.core.redis import redis_key
from app.core.security import room_cookie_name
from app.features.chat.repository import MessageRepository
from app.features.media.storage import STORAGE_PREFIX, S3R2MediaStorage
from app.features.rooms.repository import RoomRepository
from app.features.rooms.service import RoomService

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/rooms", tags=["media"])

R2_FREE_TIER_BYTES = 10 * 1024 * 1024 * 1024  # 10 GB
R2_CACHE_TTL_SECONDS = 60
R2_CACHE_KEY = redis_key("r2", "usage")


class RoomStorageResponse(BaseModel):
    room_bytes: int
    room_media_count: int
    app_bytes: int
    app_object_count: int
    free_limit_bytes: int = R2_FREE_TIER_BYTES


def _sum_r2_prefix_sync(storage: S3R2MediaStorage, prefix: str) -> tuple[int, int]:
    total_bytes = 0
    total_count = 0
    paginator = storage.client.get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=storage.bucket, Prefix=prefix):
        for obj in page.get("Contents", []):
            total_bytes += int(obj.get("Size", 0))
            total_count += 1
    return total_bytes, total_count


async def _get_app_r2_usage(request: Request) -> tuple[int, int]:
    redis_client = getattr(request.app.state, "redis", None)
    if redis_client is not None:
        try:
            raw = await redis_client.get(R2_CACHE_KEY)
            if raw:
                parsed = json.loads(raw)
                return int(parsed["bytes"]), int(parsed["count"])
        except Exception as exc:
            logger.debug("r2_usage_cache_read_failed error=%s", exc)

    storage = request.app.state.media_storage
    if not isinstance(storage, S3R2MediaStorage):
        return 0, 0
    try:
        app_bytes, app_count = await asyncio.to_thread(
            _sum_r2_prefix_sync, storage, f"{STORAGE_PREFIX}/"
        )
    except Exception as exc:
        logger.warning("r2_usage_scan_failed error=%s", exc)
        return 0, 0

    if redis_client is not None:
        try:
            await redis_client.set(
                R2_CACHE_KEY,
                json.dumps({"bytes": app_bytes, "count": app_count}),
                ex=R2_CACHE_TTL_SECONDS,
            )
        except Exception as exc:
            logger.debug("r2_usage_cache_write_failed error=%s", exc)
    return app_bytes, app_count


@router.get("/{room_code}/storage", response_model=RoomStorageResponse)
async def get_room_storage(room_code: str, request: Request) -> RoomStorageResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    db = request.app.state.database
    token = request.cookies.get(room_cookie_name(room_code))
    room_service = RoomService(RoomRepository(db), settings)
    room_doc, _ = await room_service.verify_session(room_code, token)

    room_bytes, room_count = await MessageRepository(db).sum_media_bytes_for_room(room_doc["_id"])
    app_bytes, app_count = await _get_app_r2_usage(request)
    return RoomStorageResponse(
        room_bytes=room_bytes,
        room_media_count=room_count,
        app_bytes=app_bytes,
        app_object_count=app_count,
    )
