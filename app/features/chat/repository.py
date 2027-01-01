"""MongoDB repository for the messages collection with idempotency and cursor pagination."""

from datetime import datetime
from typing import Any

from pymongo import ASCENDING, DESCENDING
from pymongo.asynchronous.collection import AsyncCollection
from pymongo.errors import DuplicateKeyError

from app.core.database import MongoDatabaseType

MESSAGES_COLLECTION = "messages"


class MessageRepository:
    def __init__(self, database: MongoDatabaseType) -> None:
        self.collection: AsyncCollection[dict[str, Any]] = database[MESSAGES_COLLECTION]

    async def ensure_indexes(self) -> None:
        await self.collection.create_index(
            [("room_id", ASCENDING), ("created_at", DESCENDING), ("_id", DESCENDING)],
            name="idx_messages_room_history",
        )
        await self.collection.create_index(
            [("room_code", ASCENDING), ("created_at", ASCENDING), ("_id", ASCENDING)],
            name="idx_messages_room_sync",
        )
        await self.collection.create_index(
            [("room_code", ASCENDING), ("client_id", ASCENDING)],
            name="uniq_messages_room_client",
            unique=True,
        )
        await self.collection.create_index(
            [("room_id", ASCENDING), ("type", ASCENDING)],
            name="idx_messages_room_media_size",
            partialFilterExpression={"type": {"$in": ["image", "video", "audio"]}},
        )

    async def insert_idempotent(self, doc: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        """Insert message; if client_id already exists in room, return existing document."""
        try:
            result = await self.collection.insert_one(doc)
            doc["_id"] = result.inserted_id
            return doc, True
        except DuplicateKeyError:
            existing = await self.collection.find_one(
                {"room_code": doc["room_code"], "client_id": doc["client_id"]}
            )
            if existing is not None:
                return existing, False
            raise

    async def fetch_before(
        self,
        room_id: Any,
        *,
        before: datetime | None = None,
        min_created_at: datetime | None = None,
        limit: int = 30,
    ) -> tuple[list[dict[str, Any]], bool]:
        query: dict[str, Any] = {"room_id": room_id}
        created_filter: dict[str, Any] = {}
        if before is not None:
            created_filter["$lt"] = before
        if min_created_at is not None:
            created_filter["$gte"] = min_created_at
        if created_filter:
            query["created_at"] = created_filter
        cursor = self.collection.find(query).sort(
            [("created_at", DESCENDING), ("_id", DESCENDING)]
        ).limit(limit + 1)
        rows = await cursor.to_list(length=limit + 1)
        has_more = len(rows) > limit
        trimmed = rows[:limit]
        trimmed.reverse()
        return trimmed, has_more

    async def fetch_after(
        self,
        room_code: str,
        *,
        after: datetime,
        min_created_at: datetime | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        created_filter: dict[str, Any] = {"$gt": after}
        if min_created_at is not None:
            created_filter["$gte"] = min_created_at
        query: dict[str, Any] = {"room_code": room_code, "created_at": created_filter}
        cursor = self.collection.find(query).sort(
            [("created_at", ASCENDING), ("_id", ASCENDING)]
        ).limit(limit)
        return await cursor.to_list(length=limit)

    async def list_media_keys_for_room(self, room_id: Any) -> list[str]:
        cursor = self.collection.find(
            {"room_id": room_id, "type": {"$in": ["image", "video", "audio"]}},
            {"media.storage_key": 1, "_id": 0},
        )
        rows = await cursor.to_list(length=5000)
        keys: list[str] = []
        for row in rows:
            media = row.get("media")
            if isinstance(media, dict) and media.get("storage_key"):
                keys.append(str(media["storage_key"]))
        return keys

    async def delete_messages_for_room(self, room_id: Any) -> int:
        result = await self.collection.delete_many({"room_id": room_id})
        return int(result.deleted_count)

    async def mark_delivered(
        self, room_id: Any, *, receiver_id: str, timestamp: datetime
    ) -> int:
        result = await self.collection.update_many(
            {
                "room_id": room_id,
                "sender_id": {"$ne": receiver_id},
                "delivered_at": None,
            },
            {"$set": {"delivered_at": timestamp}},
        )
        return int(result.modified_count)

    async def mark_seen(self, room_id: Any, *, reader_id: str, timestamp: datetime) -> int:
        # Ensure delivered_at is set whenever a message transitions straight to seen.
        await self.collection.update_many(
            {
                "room_id": room_id,
                "sender_id": {"$ne": reader_id},
                "delivered_at": None,
            },
            {"$set": {"delivered_at": timestamp}},
        )
        result = await self.collection.update_many(
            {
                "room_id": room_id,
                "sender_id": {"$ne": reader_id},
                "seen_at": None,
            },
            {"$set": {"seen_at": timestamp}},
        )
        return int(result.modified_count)

    async def count_unread_by_rooms(
        self, room_participants: dict[str, tuple[str, Any]]
    ) -> dict[str, int]:
        """Count unseen incoming messages per room respecting history_visible_from cutoff."""
        if not room_participants:
            return {}
        conditions: list[dict[str, Any]] = []
        for code, (pid, min_dt) in room_participants.items():
            cond: dict[str, Any] = {
                "room_code": code,
                "sender_id": {"$ne": pid},
                "seen_at": None,
            }
            if min_dt is not None:
                cond["created_at"] = {"$gte": min_dt}
            conditions.append(cond)
        pipeline: list[dict[str, Any]] = [
            {"$match": {"$or": conditions}},
            {"$group": {"_id": "$room_code", "count": {"$sum": 1}}},
        ]
        async with await self.collection.aggregate(pipeline) as cursor:
            rows = await cursor.to_list(length=len(room_participants))
        counts: dict[str, int] = dict.fromkeys(room_participants, 0)
        for row in rows:
            code = str(row.get("_id", ""))
            if code in counts:
                counts[code] = int(row.get("count", 0))
        return counts

    async def set_reaction(
        self,
        *,
        room_id: Any,
        message_id: str,
        participant_id: str,
        reaction: str | None,
    ) -> bool:
        field = f"reactions.{participant_id}"
        update: dict[str, Any] = (
            {"$set": {field: reaction}} if reaction else {"$unset": {field: ""}}
        )
        result = await self.collection.update_one(
            {"room_id": room_id, "message_id": message_id},
            update,
        )
        return bool(result.matched_count > 0)

    async def sum_media_bytes_for_room(self, room_id: Any) -> tuple[int, int]:
        pipeline: list[dict[str, Any]] = [
            {
                "$match": {
                    "room_id": room_id,
                    "type": {"$in": ["image", "video", "audio"]},
                }
            },
            {
                "$group": {
                    "_id": None,
                    "total_bytes": {"$sum": "$media.size_bytes"},
                    "count": {"$sum": 1},
                }
            },
        ]
        async with await self.collection.aggregate(pipeline) as cursor:
            rows = await cursor.to_list(length=1)
        if not rows:
            return 0, 0
        return int(rows[0].get("total_bytes", 0)), int(rows[0].get("count", 0))
