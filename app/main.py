"""FastAPI application factory with lifespan, CORS, RequestID, and authenticated routers."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.core.database import close_mongo_client, create_mongo_client, ping_database
from app.core.errors import register_exception_handlers
from app.core.middleware import RequestIDMiddleware
from app.core.redis import close_redis_client, create_redis_client, ping_redis
from app.features.calls.router import router as calls_router
from app.features.chat.repository import MessageRepository
from app.features.chat.router import router as chat_router
from app.features.lock.repository import DeviceRepository
from app.features.lock.router import router as lock_router
from app.features.media.multipart_router import router as media_multipart_router
from app.features.media.router import router as media_router
from app.features.media.storage import build_media_storage
from app.features.media.storage_stats import router as storage_stats_router
from app.features.presence.manager import PresenceManager
from app.features.presence.service import PresenceService
from app.features.rooms.reinvite_router import router as reinvite_router
from app.features.rooms.repository import RoomRepository
from app.features.rooms.router import router as rooms_router
from app.features.rooms.webauthn_router import router as webauthn_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    settings.upload_path.mkdir(parents=True, exist_ok=True)

    mongo_client = create_mongo_client(settings)
    database = mongo_client[settings.db_name]
    await ping_database(database)

    room_repo = RoomRepository(database)
    message_repo = MessageRepository(database)
    device_repo = DeviceRepository(database)
    await room_repo.ensure_indexes()
    await message_repo.ensure_indexes()
    await device_repo.ensure_indexes()

    redis_client = create_redis_client(settings)
    if redis_client is not None:
        redis_ok = await ping_redis(redis_client)
        logger.info("redis_startup status=%s", "ok" if redis_ok else "unreachable")

    presence_manager = PresenceManager()
    presence_service = PresenceService(presence_manager, room_repo, redis_client)
    media_storage = build_media_storage(settings)

    app.state.settings = settings
    app.state.mongo_client = mongo_client
    app.state.database = database
    app.state.redis = redis_client
    app.state.presence_manager = presence_manager
    app.state.presence_service = presence_service
    app.state.media_storage = media_storage

    logger.info(
        "duochat_started db=%s storage=%s cookie_secure=%s port=%d",
        settings.db_name,
        media_storage.provider_name,
        settings.is_cookie_secure,
        settings.port,
    )
    try:
        yield
    finally:
        await close_redis_client(redis_client)
        await close_mongo_client(mongo_client)


def create_app() -> FastAPI:
    settings = get_settings()
    settings.upload_path.mkdir(parents=True, exist_ok=True)

    application = FastAPI(title="DuoChat API", version="0.1.0", lifespan=lifespan)
    register_exception_handlers(application)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "X-Request-ID"],
        expose_headers=["X-Request-ID"],
    )
    application.add_middleware(RequestIDMiddleware)

    application.include_router(lock_router)
    application.include_router(rooms_router)
    application.include_router(reinvite_router)
    application.include_router(webauthn_router)
    application.include_router(calls_router)
    application.include_router(chat_router)
    application.include_router(media_router)
    application.include_router(media_multipart_router)
    application.include_router(storage_stats_router)

    @application.get("/api/v1/health", tags=["health"])
    async def health() -> JSONResponse:
        mongo_ok = True
        try:
            await ping_database(application.state.database)
        except Exception:
            mongo_ok = False
        redis_client = getattr(application.state, "redis", None)
        redis_status = "unconfigured"
        if redis_client is not None:
            redis_status = "ok" if await ping_redis(redis_client) else "unreachable"
        storage = getattr(application.state, "media_storage", None)
        storage_name = storage.provider_name if storage is not None else settings.storage_provider
        return JSONResponse(
            status_code=status.HTTP_200_OK if mongo_ok else status.HTTP_503_SERVICE_UNAVAILABLE,
            content={
                "status": "ok" if mongo_ok else "unhealthy",
                "database": settings.db_name if mongo_ok else "unreachable",
                "redis": redis_status,
                "storage": storage_name,
            },
        )

    return application


app = create_app()
