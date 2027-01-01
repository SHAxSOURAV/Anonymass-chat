"""MongoDB repository for the devices collection storing Argon2 lock password hashes."""

from datetime import UTC, datetime
from typing import Any

from pymongo import ASCENDING
from pymongo.asynchronous.collection import AsyncCollection

from app.core.database import MongoDatabaseType

DEVICES_COLLECTION = "devices"


def _utcnow() -> datetime:
    return datetime.now(UTC)


class DeviceRepository:
    def __init__(self, database: MongoDatabaseType) -> None:
        self.collection: AsyncCollection[dict[str, Any]] = database[DEVICES_COLLECTION]

    async def ensure_indexes(self) -> None:
        await self.collection.create_index(
            [("device_id", ASCENDING)],
            name="uniq_device_id",
            unique=True,
        )

    async def create_device(
        self,
        *,
        device_id: str,
        password_hash: str,
        token_hash: str,
    ) -> dict[str, Any]:
        now = _utcnow()
        doc: dict[str, Any] = {
            "device_id": device_id,
            "password_hash": password_hash,
            "token_hash": token_hash,
            "created_at": now,
            "updated_at": now,
        }
        result = await self.collection.insert_one(doc)
        doc["_id"] = result.inserted_id
        return doc

    async def find_by_device_id(self, device_id: str) -> dict[str, Any] | None:
        return await self.collection.find_one({"device_id": device_id})

    async def delete_by_device_id(self, device_id: str) -> int:
        result = await self.collection.delete_one({"device_id": device_id})
        return int(result.deleted_count)
