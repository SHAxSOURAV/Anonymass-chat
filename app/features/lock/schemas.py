"""Pydantic v2 schemas for device-scoped lock password setup and unlock."""

from pydantic import BaseModel, Field


class LockSetupRequest(BaseModel):
    password: str = Field(min_length=4, max_length=64, examples=["1234"])


class LockVerifyRequest(BaseModel):
    password: str = Field(min_length=1, max_length=64, examples=["1234"])


class LockStatusResponse(BaseModel):
    has_password: bool


class LockVerifyResponse(BaseModel):
    unlocked: bool


class LockResetRequest(BaseModel):
    password: str = Field(min_length=4, max_length=64, examples=["5678"])


class LockResetResponse(BaseModel):
    has_password: bool
    deleted_rooms: int
    deleted_messages: int
