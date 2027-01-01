"""MongoDB repository for the rooms collection."""

from datetime import UTC, datetime
from typing import Any

from pymongo import ASCENDING, ReturnDocument
from pymongo.asynchronous.collection import AsyncCollection

from app.core.database import MongoDatabaseType

ROOMS_COLLECTION = "rooms"


def utcnow() -> datetime:
    return datetime.now(UTC)


class RoomRepository:
    def __init__(self, database: MongoDatabaseType) -> None:
        self.collection: AsyncCollection[dict[str, Any]] = database[ROOMS_COLLECTION]

    async def ensure_indexes(self) -> None:
        await self.collection.create_index(
            [("room_code", ASCENDING)],
            name="uniq_room_code",
            unique=True,
        )
        await self.collection.create_index(
            [("participants.token_hash", ASCENDING)],
            name="idx_participant_token_hash",
            sparse=True,
        )
        await self.collection.create_index(
            [("room_code", ASCENDING), ("participants.participant_id", ASCENDING)],
            name="idx_room_participant",
        )
        await self.collection.create_index(
            [("participants.device_id", ASCENDING)],
            name="idx_participant_device_id",
            sparse=True,
        )

    async def create_room(self, room_doc: dict[str, Any]) -> dict[str, Any]:
        result = await self.collection.insert_one(room_doc)
        room_doc["_id"] = result.inserted_id
        return room_doc

    async def find_by_code(self, room_code: str) -> dict[str, Any] | None:
        return await self.collection.find_one({"room_code": room_code})

    async def find_by_codes(self, room_codes: list[str]) -> list[dict[str, Any]]:
        if not room_codes:
            return []
        cursor = self.collection.find(
            {"room_code": {"$in": room_codes}},
            {
                "_id": 0,
                "room_code": 1,
                "participants.participant_id": 1,
                "participants.token_hash": 1,
                "participants.history_visible_from": 1,
            },
        )
        return await cursor.to_list(length=len(room_codes))

    async def atomic_add_participant(
        self,
        room_code: str,
        participant_doc: dict[str, Any],
    ) -> dict[str, Any] | None:
        """Atomically append a participant only if fewer than 2 currently exist."""
        now = utcnow()
        return await self.collection.find_one_and_update(
            {
                "room_code": room_code,
                "$expr": {"$lt": [{"$size": "$participants"}, 2]},
            },
            {
                "$push": {"participants": participant_doc},
                "$set": {"updated_at": now},
            },
            return_document=ReturnDocument.AFTER,
        )

    async def find_rooms_by_device_id(self, device_id: str) -> list[dict[str, Any]]:
        cursor = self.collection.find(
            {"participants.device_id": device_id},
            {"_id": 1, "room_code": 1},
        )
        return await cursor.to_list(length=500)

    async def delete_room_by_id(self, room_id: Any) -> int:
        result = await self.collection.delete_one({"_id": room_id})
        return int(result.deleted_count)

    async def update_participant_presence(
        self,
        room_code: str,
        participant_id: str,
        *,
        is_online: bool | None = None,
        is_visible: bool | None = None,
        last_seen: datetime | None = None,
    ) -> dict[str, Any] | None:
        updates: dict[str, Any] = {"updated_at": last_seen or utcnow()}
        if is_online is not None:
            updates["participants.$.is_online"] = is_online
        if is_visible is not None:
            updates["participants.$.is_visible"] = is_visible
        if last_seen is not None:
            updates["participants.$.last_seen"] = last_seen
        return await self.collection.find_one_and_update(
            {
                "room_code": room_code,
                "participants.participant_id": participant_id,
            },
            {"$set": updates},
            return_document=ReturnDocument.AFTER,
        )

    async def clear_participant_lock(
        self, room_code: str, participant_id: str
    ) -> dict[str, Any] | None:
        return await self.collection.find_one_and_update(
            {
                "room_code": room_code,
                "participants.participant_id": participant_id,
            },
            {
                "$unset": {"participants.$.lock_hash": ""},
                "$set": {"updated_at": utcnow()},
            },
            return_document=ReturnDocument.AFTER,
        )

    async def set_reinvite(
        self,
        room_code: str,
        reinvite_doc: dict[str, Any],
        active_tokens: list[dict[str, Any]] | None = None,
    ) -> None:
        update_fields: dict[str, Any] = {"reinvite": reinvite_doc, "updated_at": utcnow()}
        if active_tokens is not None:
            update_fields["reinvite_tokens"] = active_tokens
        await self.collection.update_one(
            {"room_code": room_code},
            {"$set": update_fields},
        )

    async def clear_reinvite(self, room_code: str) -> None:
        await self.collection.update_one(
            {"room_code": room_code},
            {"$unset": {"reinvite": "", "reinvite_tokens": ""}, "$set": {"updated_at": utcnow()}},
        )

    async def replace_participants_atomic(
        self,
        room_code: str,
        *,
        expected_token_hash: str,
        participants: list[dict[str, Any]],
    ) -> dict[str, Any] | None:
        """Consume single-use reinvite token(s) atomically and persist updated participants."""
        return await self.collection.find_one_and_update(
            {
                "room_code": room_code,
                "$or": [
                    {"reinvite.token_hash": expected_token_hash},
                    {"reinvite_tokens.token_hash": expected_token_hash},
                ],
            },
            {
                "$set": {"participants": participants, "updated_at": utcnow()},
                "$unset": {"reinvite": "", "reinvite_tokens": ""},
            },
            return_document=ReturnDocument.AFTER,
        )

    async def save_participant_passkeys(
        self,
        room_code: str,
        participant_id: str,
        passkeys: list[dict[str, Any]],
    ) -> None:
        await self.collection.update_one(
            {"room_code": room_code, "participants.participant_id": participant_id},
            {"$set": {"participants.$.passkeys": passkeys, "updated_at": utcnow()}},
        )

    async def clear_participant_passkeys(
        self,
        room_code: str,
        participant_id: str,
    ) -> None:
        await self.collection.update_one(
            {"room_code": room_code, "participants.participant_id": participant_id},
            {"$unset": {"participants.$.passkeys": ""}, "$set": {"updated_at": utcnow()}},
        )
