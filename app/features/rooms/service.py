"""Domain service for room creation, atomic joining, per-room Argon2 lock, and JWT auth."""

import secrets
from typing import Any, Literal, cast
from uuid import uuid4

from fastapi import status
from pymongo.errors import DuplicateKeyError

from app.core.config import Settings, get_settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.core.security import decode_room_jwt, generate_jti, hash_jti, issue_room_jwt
from app.features.rooms.crypto import (
    generate_room_code,
    optional_lock_hash,
    verify_lock_password,
)
from app.features.rooms.repository import RoomRepository, utcnow
from app.features.rooms.schemas import (
    RoomInfoResponse,
    RoomParticipantPublic,
    RoomSessionResponse,
    normalize_room_code,
)

MAX_PARTICIPANTS = 2


def to_public_participant(doc: dict[str, Any]) -> RoomParticipantPublic:
    role_val = cast(Literal["creator", "guest"], str(doc["role"]))
    return RoomParticipantPublic(
        participant_id=str(doc["participant_id"]),
        display_name=str(doc["display_name"]),
        role=role_val,
        is_online=bool(doc.get("is_online", False)),
        is_visible=bool(doc.get("is_visible", False)),
        has_lock=bool(doc.get("lock_hash")),
        last_seen=doc["last_seen"],
    )


def find_partner(
    room_doc: dict[str, Any], self_participant_id: str
) -> RoomParticipantPublic | None:
    for item in room_doc.get("participants", []):
        if str(item["participant_id"]) != self_participant_id:
            return to_public_participant(item)
    return None


class RoomService:
    def __init__(self, repo: RoomRepository, settings: Settings | None = None) -> None:
        self.repo = repo
        self.settings = settings or get_settings()

    async def create_room(
        self,
        display_name: str,
        *,
        save_history: bool = False,
        password: str | None = None,
        device_id: str | None = None,
        anon_id_hash: str | None = None,
    ) -> tuple[RoomSessionResponse, str]:
        lock_hash = await optional_lock_hash(save_history, password)
        now = utcnow()
        participant_id = uuid4().hex
        jti = generate_jti()
        participant_doc: dict[str, Any] = {
            "participant_id": participant_id,
            "display_name": display_name,
            "token_hash": hash_jti(jti),
            "role": "creator",
            "joined_at": now,
            "last_seen": now,
            "is_online": False,
            "is_visible": False,
        }
        if lock_hash is not None:
            participant_doc["lock_hash"] = lock_hash
        if device_id:
            participant_doc["device_id"] = device_id
        if anon_id_hash:
            participant_doc["anon_id_hash"] = anon_id_hash

        for _ in range(5):
            code = generate_room_code()
            room_doc: dict[str, Any] = {
                "room_code": code,
                "created_at": now,
                "updated_at": now,
                "participants": [participant_doc],
            }
            try:
                await self.repo.create_room(room_doc)
                token = issue_room_jwt(
                    participant_id=participant_id,
                    room_code=code,
                    role="creator",
                    jti=jti,
                    settings=self.settings,
                )
                resp = RoomSessionResponse(
                    room_code=code,
                    participant_id=participant_id,
                    display_name=display_name,
                    role="creator",
                    is_full=False,
                    has_lock=lock_hash is not None,
                    partner=None,
                )
                return resp, token
            except DuplicateKeyError:
                continue

        raise ProblemException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            error_code=ErrorCode.INTERNAL_ERROR,
            detail="Could not generate room code.",
        )

    async def get_room_info(self, raw_code: str) -> RoomInfoResponse:
        code = normalize_room_code(raw_code)
        room_doc = await self.repo.find_by_code(code)
        if room_doc is None:
            raise ProblemException(
                status_code=status.HTTP_404_NOT_FOUND,
                error_code=ErrorCode.ROOM_NOT_FOUND,
                detail="Room not found.",
            )
        participants: list[dict[str, Any]] = list(room_doc.get("participants", []))
        return RoomInfoResponse(
            room_code=code,
            participant_count=len(participants),
            is_full=len(participants) >= MAX_PARTICIPANTS,
            created_at=room_doc["created_at"],
        )

    async def join_room(
        self,
        raw_code: str,
        display_name: str,
        *,
        save_history: bool = False,
        password: str | None = None,
        device_id: str | None = None,
        anon_id_hash: str | None = None,
    ) -> tuple[RoomSessionResponse, RoomParticipantPublic, str]:
        code = normalize_room_code(raw_code)
        existing = await self.repo.find_by_code(code)
        if existing is None:
            raise ProblemException(
                status_code=status.HTTP_404_NOT_FOUND,
                error_code=ErrorCode.ROOM_NOT_FOUND,
                detail="Room not found.",
            )
        if len(existing.get("participants", [])) >= MAX_PARTICIPANTS:
            raise ProblemException(
                status_code=status.HTTP_409_CONFLICT,
                error_code=ErrorCode.ROOM_FULL,
                detail="Room is full.",
            )

        lock_hash = await optional_lock_hash(save_history, password)
        now = utcnow()
        participant_id = uuid4().hex
        jti = generate_jti()
        participant_doc: dict[str, Any] = {
            "participant_id": participant_id,
            "display_name": display_name,
            "token_hash": hash_jti(jti),
            "role": "guest",
            "joined_at": now,
            "last_seen": now,
            "is_online": False,
            "is_visible": False,
        }
        if lock_hash is not None:
            participant_doc["lock_hash"] = lock_hash
        if device_id:
            participant_doc["device_id"] = device_id
        if anon_id_hash:
            participant_doc["anon_id_hash"] = anon_id_hash

        updated = await self.repo.atomic_add_participant(code, participant_doc)
        if updated is None:
            raise ProblemException(
                status_code=status.HTTP_409_CONFLICT,
                error_code=ErrorCode.ROOM_FULL,
                detail="Room is full.",
            )
        token = issue_room_jwt(
            participant_id=participant_id,
            room_code=code,
            role="guest",
            jti=jti,
            settings=self.settings,
        )
        partner = find_partner(updated, participant_id)
        joined_public = to_public_participant(participant_doc)
        resp = RoomSessionResponse(
            room_code=code,
            participant_id=participant_id,
            display_name=display_name,
            role="guest",
            is_full=len(updated.get("participants", [])) >= MAX_PARTICIPANTS,
            has_lock=lock_hash is not None,
            partner=partner,
        )
        return resp, joined_public, token

    async def verify_session(
        self, raw_code: str, jwt_token: str | None
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        code = normalize_room_code(raw_code)
        claims = decode_room_jwt(
            jwt_token,
            expected_room_code=code,
            settings=self.settings,
        )
        room_doc = await self.repo.find_by_code(code)
        if room_doc is None:
            raise ProblemException(
                status_code=status.HTTP_404_NOT_FOUND,
                error_code=ErrorCode.ROOM_NOT_FOUND,
                detail="Room not found.",
            )
        expected_sub = str(claims["sub"])
        expected_hash = hash_jti(str(claims["jti"]))
        for participant in room_doc.get("participants", []):
            if str(participant.get("participant_id")) != expected_sub:
                continue
            if secrets.compare_digest(str(participant.get("token_hash", "")), expected_hash):
                return room_doc, participant
        raise ProblemException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            error_code=ErrorCode.INVALID_SESSION,
            detail="Invalid session.",
        )

    async def verify_room_password(
        self, raw_code: str, jwt_token: str | None, password: str
    ) -> bool:
        _, self_doc = await self.verify_session(raw_code, jwt_token)
        stored_hash = self_doc.get("lock_hash")
        if not stored_hash:
            return True
        ok = await verify_lock_password(password, str(stored_hash))
        if not ok:
            raise ProblemException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code=ErrorCode.INVALID_PASSWORD,
                detail="Wrong password.",
            )
        return True

    async def get_session_snapshot(
        self, raw_code: str, jwt_token: str | None
    ) -> RoomSessionResponse:
        room_doc, self_doc = await self.verify_session(raw_code, jwt_token)
        self_id = str(self_doc["participant_id"])
        role_val = cast(Literal["creator", "guest"], str(self_doc["role"]))
        return RoomSessionResponse(
            room_code=str(room_doc["room_code"]),
            participant_id=self_id,
            display_name=str(self_doc["display_name"]),
            role=role_val,
            is_full=len(room_doc.get("participants", [])) >= MAX_PARTICIPANTS,
            has_lock=bool(self_doc.get("lock_hash")),
            partner=find_partner(room_doc, self_id),
        )
