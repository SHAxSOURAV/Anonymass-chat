"""Cookie-authenticated endpoint issuing short-lived Cloudflare Realtime TURN ICE servers."""

from fastapi import APIRouter, Request, status

from app.core.config import get_settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.core.redis import check_rate_limit
from app.core.security import room_cookie_name
from app.features.calls.turn_service import IceConfigResponse, get_ice_config
from app.features.rooms.repository import RoomRepository
from app.features.rooms.service import RoomService

router = APIRouter(prefix="/api/v1/rooms", tags=["calls"])


@router.post("/{room_code}/call/ice", response_model=IceConfigResponse)
async def fetch_call_ice_servers(room_code: str, request: Request) -> IceConfigResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    token = request.cookies.get(room_cookie_name(room_code))
    room_service = RoomService(RoomRepository(request.app.state.database), settings)
    _, participant_doc = await room_service.verify_session(room_code, token)

    pid = str(participant_doc["participant_id"])
    allowed = await check_rate_limit(
        request.app.state.redis,
        "call_ice",
        pid,
        limit=30,
    )
    if not allowed:
        raise ProblemException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            error_code=ErrorCode.RATE_LIMITED,
            detail="Rate limited.",
        )

    return await get_ice_config(
        settings=settings,
        redis_client=getattr(request.app.state, "redis", None),
        participant_id=pid,
    )
