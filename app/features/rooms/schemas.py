"""Pydantic v2 schemas for rooms and participants."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


def normalize_display_name(raw: str) -> str:
    cleaned = " ".join(raw.strip().split())
    if not cleaned:
        raise ValueError("Display name cannot be empty.")
    if len(cleaned) > 24:
        raise ValueError("Display name must be 24 characters or fewer.")
    return cleaned


def normalize_room_code(raw: str) -> str:
    return raw.strip().upper()


class RoomParticipantPublic(BaseModel):
    model_config = ConfigDict(validate_by_name=True, validate_by_alias=True)

    participant_id: str
    display_name: str
    role: Literal["creator", "guest"]
    is_online: bool = False
    is_visible: bool = False
    has_lock: bool = False
    last_seen: datetime


class CreateRoomRequest(BaseModel):
    display_name: str = Field(min_length=1, max_length=24, examples=["Alex"])
    save_history: bool = False
    password: str | None = Field(default=None, max_length=64)

    @field_validator("display_name")
    @classmethod
    def check_name(cls, value: str) -> str:
        return normalize_display_name(value)


class JoinRoomRequest(BaseModel):
    display_name: str = Field(min_length=1, max_length=24, examples=["Maya"])
    save_history: bool = False
    password: str | None = Field(default=None, max_length=64)

    @field_validator("display_name")
    @classmethod
    def check_name(cls, value: str) -> str:
        return normalize_display_name(value)


class RoomUnlockRequest(BaseModel):
    password: str = Field(min_length=1, max_length=64)


class RoomUnlockResponse(BaseModel):
    unlocked: bool


class RoomResetResponse(BaseModel):
    deleted: bool
    deleted_messages: int


class RoomUnreadResponse(BaseModel):
    total_unread: int
    counts: dict[str, int]


class ReinviteCreateResponse(BaseModel):
    room_code: str
    token: str
    expires_at: datetime


class ReinviteAcceptRequest(BaseModel):
    token: str = Field(min_length=16, max_length=256)
    display_name: str = Field(min_length=1, max_length=24, examples=["Maya"])
    save_history: bool = False
    password: str | None = Field(default=None, max_length=64)

    @field_validator("display_name")
    @classmethod
    def check_name(cls, value: str) -> str:
        return normalize_display_name(value)


class RoomInfoResponse(BaseModel):
    """Minimal public metadata (never exposes participant names to outsiders)."""

    room_code: str
    participant_count: int
    is_full: bool
    created_at: datetime


class RoomSessionResponse(BaseModel):
    """Authenticated room session snapshot (JWT lives strictly in an HttpOnly cookie)."""

    room_code: str
    participant_id: str
    display_name: str
    role: Literal["creator", "guest"]
    is_full: bool
    has_lock: bool = False
    partner: RoomParticipantPublic | None = None


class ReinviteAcceptResponse(RoomSessionResponse):
    matched_previous: bool = False
    history_restored: bool = False
