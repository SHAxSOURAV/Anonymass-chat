"""In-memory per-room device & network telemetry store (never persisted to MongoDB)."""

from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel, Field


class ParticipantTelemetry(BaseModel):
    device_label: str | None = Field(default=None, max_length=64)
    platform: str | None = Field(default=None, max_length=32)
    browser: str | None = Field(default=None, max_length=32)
    screen: str | None = Field(default=None, max_length=24)
    ping_ms: int | None = Field(default=None, ge=0, le=60000)
    battery_level: int | None = Field(default=None, ge=0, le=100)
    battery_charging: bool | None = None
    network_type: str | None = Field(default=None, max_length=24)
    downlink_mbps: float | None = Field(default=None, ge=0, le=10000)
    save_data: bool | None = None
    timezone: str | None = Field(default=None, max_length=64)
    language: str | None = Field(default=None, max_length=16)
    cpu_cores: int | None = Field(default=None, ge=1, le=256)
    memory_gb: float | None = Field(default=None, ge=0.25, le=1024)
    updated_at: str = Field(default_factory=lambda: datetime.now(UTC).isoformat())


class RoomTelemetryStore:
    def __init__(self) -> None:
        self._rooms: dict[str, dict[str, dict[str, Any]]] = {}

    def set(
        self, room_code: str, participant_id: str, raw_payload: dict[str, Any]
    ) -> dict[str, Any] | None:
        try:
            validated = ParticipantTelemetry.model_validate(raw_payload)
        except Exception:
            return None
        data = validated.model_dump(mode="json")
        data["updated_at"] = datetime.now(UTC).isoformat()
        room = self._rooms.setdefault(room_code, {})
        room[participant_id] = data
        return data

    def get_room(self, room_code: str) -> dict[str, dict[str, Any]]:
        room = self._rooms.get(room_code)
        return dict(room) if room else {}

    def clear_room(self, room_code: str) -> None:
        self._rooms.pop(room_code, None)
