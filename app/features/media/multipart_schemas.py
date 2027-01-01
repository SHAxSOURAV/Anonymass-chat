"""Pydantic v2 schemas for direct-to-R2 single and multipart media uploads."""

from typing import Literal

from pydantic import BaseModel, Field

from app.features.chat.schemas import ReplyRef

MAX_MEDIA_BYTES = 3 * 1024 * 1024 * 1024  # 3 GB
MAX_VIDEO_DURATION_SECONDS = 3 * 60 * 60  # 3 hours (10,800s)
MULTIPART_THRESHOLD_BYTES = 16 * 1024 * 1024  # 16 MB
MULTIPART_PART_SIZE_BYTES = 32 * 1024 * 1024  # 32 MB (max 96 parts for 3 GB)


class PartUrlItem(BaseModel):
    part_number: int
    url: str


class CompletedPartInput(BaseModel):
    part_number: int = Field(ge=1, le=10000)
    etag: str = Field(min_length=1, max_length=256)


class MediaMultipartInitRequest(BaseModel):
    client_id: str = Field(min_length=1, max_length=80)
    media_type: Literal["image", "video", "audio"]
    mime_type: str = Field(min_length=3, max_length=100)
    size_bytes: int = Field(ge=1, le=MAX_MEDIA_BYTES)
    width: int = Field(default=0, ge=0, le=20000)
    height: int = Field(default=0, ge=0, le=20000)
    duration_seconds: float | None = Field(default=None, ge=0, le=MAX_VIDEO_DURATION_SECONDS)


class MediaMultipartInitResponse(BaseModel):
    mode: Literal["single", "multipart"]
    storage_key: str
    upload_id: str | None = None
    part_size: int
    total_parts: int
    upload_url: str | None = None
    part_urls: list[PartUrlItem] = Field(default_factory=list)


class MediaMultipartCompleteRequest(BaseModel):
    client_id: str = Field(min_length=1, max_length=80)
    storage_key: str = Field(min_length=1, max_length=300)
    upload_id: str | None = Field(default=None, max_length=512)
    media_type: Literal["image", "video", "audio"]
    mime_type: str = Field(min_length=3, max_length=100)
    size_bytes: int = Field(ge=1, le=MAX_MEDIA_BYTES)
    width: int = Field(default=0, ge=0, le=20000)
    height: int = Field(default=0, ge=0, le=20000)
    duration_seconds: float | None = Field(default=None, ge=0, le=MAX_VIDEO_DURATION_SECONDS)
    waveform: list[int] | None = Field(default=None, max_length=64)
    reply_to: ReplyRef | None = None
    parts: list[CompletedPartInput] = Field(default_factory=list)


class MediaMultipartAbortRequest(BaseModel):
    storage_key: str = Field(min_length=1, max_length=300)
    upload_id: str = Field(min_length=1, max_length=512)
