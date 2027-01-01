"""Pydantic v2 schemas for chat messages and history pagination."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ReplyRef(BaseModel):
    model_config = ConfigDict(validate_by_name=True, validate_by_alias=True)

    message_id: str = Field(min_length=1, max_length=80)
    sender_id: str = Field(min_length=1, max_length=80)
    sender_name: str = Field(min_length=1, max_length=40)
    type: Literal["text", "image", "video", "audio"]
    preview: str = Field(default="", max_length=512)


class MediaPayload(BaseModel):
    model_config = ConfigDict(validate_by_name=True, validate_by_alias=True)

    url: str
    storage_key: str
    width: int
    height: int
    mime_type: str
    size_bytes: int
    duration_seconds: float | None = None
    waveform: list[int] | None = None
    download_url: str | None = None


class CallMeta(BaseModel):
    model_config = ConfigDict(validate_by_name=True, validate_by_alias=True)

    mode: Literal["audio", "video"] = "video"
    status: Literal["missed", "declined", "ended"] = "ended"
    duration_seconds: int = Field(default=0, ge=0, le=86400)


class MessagePublic(BaseModel):
    model_config = ConfigDict(validate_by_name=True, validate_by_alias=True)

    message_id: str
    client_id: str
    room_code: str
    sender_id: str
    sender_name: str
    type: Literal["text", "image", "video", "audio", "call"]
    text: str | None = None
    encrypted: bool = False
    enc_iv: str | None = None
    key_epoch: int = 0
    reply_to: ReplyRef | None = None
    reactions: dict[str, str] = Field(default_factory=dict)
    media: MediaPayload | None = None
    call_meta: CallMeta | None = None
    created_at: datetime
    delivered_at: datetime | None = None
    seen_at: datetime | None = None


class MessageHistoryResponse(BaseModel):
    messages: list[MessagePublic] = Field(default_factory=list)
    has_more: bool = False
    next_cursor: str | None = None
