"""Cloudflare Realtime TURN short-lived ICE server credential generator."""

import asyncio
import json
import logging
import urllib.request
from typing import Any

from pydantic import BaseModel, Field
from redis.asyncio import Redis

from app.core.config import Settings
from app.core.redis import redis_key

logger = logging.getLogger(__name__)
DEFAULT_STUN: dict[str, Any] = {
    "urls": ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:443"]
}
ICE_CACHE_TTL_SECONDS = 1500  # 25 min (< 60 min credential TTL)


class IceConfigResponse(BaseModel):
    ice_servers: list[dict[str, Any]] = Field(default_factory=list)
    turn_enabled: bool = False


def _fetch_cf_turn_sync(
    *, key_id: str, api_token: str, ttl_seconds: int, custom_id: str
) -> list[dict[str, Any]]:
    url = f"https://rtc.live.cloudflare.com/v1/turn/keys/{key_id}/credentials/generate-ice-servers"
    payload = json.dumps(
        {"ttl": ttl_seconds, "customIdentifier": custom_id[:64]}
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={
            "Authorization": f"Bearer {api_token}",
            "Content-Type": "application/json",
            "User-Agent": "DuoChat/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=8) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    raw = data.get("iceServers", [])
    if isinstance(raw, dict):
        return [raw]
    if isinstance(raw, list):
        return [item for item in raw if isinstance(item, dict)]
    return []


async def get_ice_config(
    *,
    settings: Settings,
    redis_client: Redis | None,
    participant_id: str,
) -> IceConfigResponse:
    if not settings.cf_turn_key_id or not settings.cf_turn_api_token:
        return IceConfigResponse(ice_servers=[DEFAULT_STUN], turn_enabled=False)

    cache_key = redis_key("turn", participant_id)
    if redis_client is not None:
        try:
            cached = await redis_client.get(cache_key)
            if cached:
                servers = json.loads(cached)
                if isinstance(servers, list) and servers:
                    return IceConfigResponse(ice_servers=servers, turn_enabled=True)
        except Exception as exc:
            logger.debug("turn_cache_read_failed error=%s", exc)

    try:
        servers = await asyncio.to_thread(
            _fetch_cf_turn_sync,
            key_id=settings.cf_turn_key_id,
            api_token=settings.cf_turn_api_token,
            ttl_seconds=settings.cf_turn_ttl_seconds,
            custom_id=participant_id,
        )
    except Exception as exc:
        logger.warning("cf_turn_fetch_failed error=%s", exc)
        return IceConfigResponse(ice_servers=[DEFAULT_STUN], turn_enabled=False)

    if not servers:
        return IceConfigResponse(ice_servers=[DEFAULT_STUN], turn_enabled=False)

    if redis_client is not None:
        try:
            await redis_client.set(cache_key, json.dumps(servers), ex=ICE_CACHE_TTL_SECONDS)
        except Exception as exc:
            logger.debug("turn_cache_write_failed error=%s", exc)

    return IceConfigResponse(ice_servers=servers, turn_enabled=True)
