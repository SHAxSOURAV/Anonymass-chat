"""HTTP endpoints for creating, revoking, and accepting single-use partner re-invites."""

from fastapi import APIRouter, Request, Response, status

from app.core.config import get_settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.core.redis import check_rate_limit
from app.core.security import (
    DEVICE_COOKIE_NAME,
    delete_room_cookie,
    ensure_anon_id_hash,
    room_cookie_name,
    set_room_cookie,
)
from app.features.lock.repository import DeviceRepository
from app.features.lock.service import LockService
from app.features.rooms.reinvite import accept_reinvite, create_reinvite
from app.features.rooms.repository import RoomRepository
from app.features.rooms.schemas import (
    ReinviteAcceptRequest,
    ReinviteAcceptResponse,
    ReinviteCreateResponse,
)
from app.features.rooms.service import RoomService, to_public_participant

router = APIRouter(prefix="/api/v1/rooms", tags=["rooms"])


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


async def _resolve_device_id(request: Request) -> str | None:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    token = request.cookies.get(DEVICE_COOKIE_NAME)
    if not token:
        return None
    lock_svc = LockService(DeviceRepository(request.app.state.database), settings)
    device = await lock_svc.resolve_device(token)
    return str(device["device_id"]) if device is not None else None


@router.post("/{room_code}/reinvite", response_model=ReinviteCreateResponse)
async def create_room_reinvite(room_code: str, request: Request) -> ReinviteCreateResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    allowed = await check_rate_limit(
        request.app.state.redis,
        "room_reinvite",
        _client_ip(request),
        limit=settings.rate_limit_joins_per_min,
    )
    if not allowed:
        raise ProblemException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            error_code=ErrorCode.RATE_LIMITED,
            detail="Rate limited.",
        )
    repo = RoomRepository(request.app.state.database)
    token = request.cookies.get(room_cookie_name(room_code))
    room_doc, inviter_doc = await RoomService(repo, settings).verify_session(room_code, token)
    return await create_reinvite(room_doc=room_doc, inviter_doc=inviter_doc, room_repo=repo)


@router.delete("/{room_code}/reinvite")
async def revoke_room_reinvite(room_code: str, request: Request) -> dict[str, bool]:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    repo = RoomRepository(request.app.state.database)
    token = request.cookies.get(room_cookie_name(room_code))
    room_doc, _ = await RoomService(repo, settings).verify_session(room_code, token)
    await repo.clear_reinvite(str(room_doc["room_code"]))
    return {"revoked": True}


@router.post("/{room_code}/reinvite/accept", response_model=ReinviteAcceptResponse)
async def accept_room_reinvite(
    room_code: str,
    payload: ReinviteAcceptRequest,
    request: Request,
    response: Response,
) -> ReinviteAcceptResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    allowed = await check_rate_limit(
        request.app.state.redis,
        "room_reinvite_accept",
        _client_ip(request),
        limit=settings.rate_limit_joins_per_min,
    )
    if not allowed:
        raise ProblemException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            error_code=ErrorCode.RATE_LIMITED,
            detail="Rate limited.",
        )
    anon_id_hash = ensure_anon_id_hash(request, response, settings=settings)
    device_id = await _resolve_device_id(request)
    repo = RoomRepository(request.app.state.database)
    resp, public_partner, jwt_token, replaced_old_pid = await accept_reinvite(
        raw_code=room_code,
        raw_token=payload.token,
        display_name=payload.display_name,
        save_history=payload.save_history,
        password=payload.password,
        device_id=device_id,
        anon_id_hash=anon_id_hash,
        room_repo=repo,
        settings=settings,
    )
    set_room_cookie(response, room_code=resp.room_code, token=jwt_token, settings=settings)
    manager = request.app.state.presence_manager
    if replaced_old_pid:
        await manager.close_participant_sockets(
            resp.room_code, replaced_old_pid, code=4401, reason="Replaced by reinvite"
        )
    await manager.broadcast_room(
        resp.room_code,
        {
            "type": "reinvite.accepted",
            "matched": resp.matched_previous,
            "partner": public_partner.model_dump(mode="json"),
        },
        exclude_participant_id=public_partner.participant_id,
    )
    return resp


@router.post("/{room_code}/leave-history")
async def leave_room_history(
    room_code: str,
    request: Request,
    response: Response,
) -> dict[str, bool]:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    repo = RoomRepository(request.app.state.database)
    token = request.cookies.get(room_cookie_name(room_code))
    room_doc, self_doc = await RoomService(repo, settings).verify_session(room_code, token)
    norm_code = str(room_doc["room_code"])
    pid = str(self_doc["participant_id"])

    updated = await repo.clear_participant_lock(norm_code, pid)
    manager = request.app.state.presence_manager
    await manager.close_participant_sockets(norm_code, pid, code=4401, reason="Left history")
    if updated is not None:
        fresh = next(
            (p for p in updated.get("participants", []) if str(p.get("participant_id")) == pid),
            None,
        )
        if fresh is not None:
            public_self = to_public_participant(fresh)
            await manager.broadcast_room(
                norm_code,
                {"type": "presence.update", "participant": public_self.model_dump(mode="json")},
                exclude_participant_id=pid,
            )
    delete_room_cookie(response, cookie_name=room_cookie_name(norm_code), settings=settings)
    return {"left": True}
