"""Async Redis client helper using redis.asyncio with strict chatapp: prefix and TTLs."""

import logging
from typing import Any

from redis.asyncio import Redis
from redis.asyncio.retry import Retry
from redis.backoff import ExponentialBackoff

from app.core.config import Settings

logger = logging.getLogger(__name__)
REDIS_PREFIX = "chatapp"


def create_redis_client(settings: Settings) -> Redis | None:
    if not settings.redis_url.strip():
        return None
    retry = Retry(ExponentialBackoff(), 3)
    return Redis.from_url(
        settings.redis_url.strip(),
        decode_responses=True,
        retry=retry,
        socket_connect_timeout=5.0,
        socket_timeout=5.0,
        health_check_interval=30,
    )


async def ping_redis(client: Redis | None) -> bool:
    if client is None:
        return False
    try:
        return bool(await client.ping())
    except Exception as exc:
        logger.warning("redis_ping_failed error=%s", exc)
        return False


async def close_redis_client(client: Redis | None) -> None:
    if client is None:
        return
    try:
        await client.aclose()
    except Exception as exc:
        logger.warning("redis_close_failed error=%s", exc)


def redis_key(*parts: str) -> str:
    return ":".join((REDIS_PREFIX, *parts))


async def check_rate_limit(
    client: Redis | None,
    scope: str,
    identifier: str,
    *,
    limit: int,
    window_seconds: int = 60,
) -> bool:
    """Return True if request is allowed; fails open if Redis is unavailable."""
    if client is None:
        return True
    key = redis_key("ratelimit", scope, identifier)
    try:
        async with client.pipeline(transaction=False) as pipe:
            pipe.incr(key)
            pipe.expire(key, window_seconds, nx=True)
            results: list[Any] = await pipe.execute()
        count = int(results[0] or 0)
        return count <= limit
    except Exception as exc:
        logger.warning("redis_ratelimit_failed scope=%s error=%s", scope, exc)
        return True
