"""Async in-memory MongoDB and storage test doubles for DuoChat backend tests."""

from __future__ import annotations

import copy
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pymongo.errors import DuplicateKeyError

from app.core.config import Settings
from app.core.errors import register_exception_handlers
from app.core.middleware import RequestIDMiddleware
from app.features.calls.router import router as calls_router
from app.features.chat.router import router as chat_router
from app.features.lock.router import router as lock_router
from app.features.media.multipart_router import router as media_multipart_router
from app.features.media.router import router as media_router
from app.features.media.schemas import StoredMedia, ValidatedImage
from app.features.media.storage_stats import router as storage_stats_router
from app.features.presence.manager import PresenceManager
from app.features.presence.service import PresenceService
from app.features.rooms.reinvite_router import router as reinvite_router
from app.features.rooms.repository import RoomRepository
from app.features.rooms.router import router as rooms_router
from app.features.rooms.webauthn_router import router as webauthn_router


@dataclass
class _InsertResult:
    inserted_id: str


@dataclass
class _DeleteResult:
    deleted_count: int


@dataclass
class _UpdateResult:
    modified_count: int
    matched_count: int = 0


class FakeCursor:
    def __init__(self, docs: list[dict[str, Any]]) -> None:
        self._docs = docs

    def sort(self, keys: list[tuple[str, int]]) -> FakeCursor:
        docs = list(self._docs)
        for field, direction in reversed(keys):
            docs.sort(key=lambda d: d.get(field), reverse=(direction < 0))
        self._docs = docs
        return self

    def limit(self, count: int) -> FakeCursor:
        self._docs = self._docs[:count]
        return self

    async def to_list(self, length: int | None = None) -> list[dict[str, Any]]:
        rows = self._docs[:length] if length is not None else self._docs
        return [copy.deepcopy(row) for row in rows]

    async def __aenter__(self) -> FakeCursor:
        return self

    async def __aexit__(self, *_: Any) -> None:
        return None


def _matches(doc: dict[str, Any], filt: dict[str, Any]) -> bool:
    for key, expected in filt.items():
        if key == "$or":
            if not any(_matches(doc, branch) for branch in expected):
                return False
            continue
        if key == "$expr":
            lt_pair = expected.get("$lt")
            if lt_pair:
                size_field = lt_pair[0]["$size"].lstrip("$")
                limit_val = int(lt_pair[1])
                if len(doc.get(size_field, [])) >= limit_val:
                    return False
            continue
        if key == "participants.participant_id":
            if not any(p.get("participant_id") == expected for p in doc.get("participants", [])):
                return False
            continue
        if key == "participants.device_id":
            if not any(p.get("device_id") == expected for p in doc.get("participants", [])):
                return False
            continue
        if key == "reinvite.token_hash":
            reinvite = doc.get("reinvite")
            if not isinstance(reinvite, dict) or reinvite.get("token_hash") != expected:
                return False
            continue
        if key == "reinvite_tokens.token_hash":
            tokens = doc.get("reinvite_tokens")
            if not isinstance(tokens, list) or not any(
                isinstance(t, dict) and t.get("token_hash") == expected for t in tokens
            ):
                return False
            continue
        val = doc.get(key)
        if isinstance(expected, dict):
            if "$lt" in expected and not (val is not None and val < expected["$lt"]):
                return False
            if "$gt" in expected and not (val is not None and val > expected["$gt"]):
                return False
            if "$gte" in expected and not (val is not None and val >= expected["$gte"]):
                return False
            if "$ne" in expected and val == expected["$ne"]:
                return False
            if "$in" in expected and val not in expected["$in"]:
                return False
        elif val != expected:
            return False
    return True


class FakeCollection:
    def __init__(self, name: str) -> None:
        self.name = name
        self._docs: list[dict[str, Any]] = []
        self._unique_keys: list[tuple[str, ...]] = []

    async def create_index(self, keys: list[tuple[str, int]], **kwargs: Any) -> str:
        if kwargs.get("unique"):
            self._unique_keys.append(tuple(k for k, _ in keys))
        return str(kwargs.get("name", "idx"))

    async def insert_one(self, doc: dict[str, Any]) -> _InsertResult:
        for uniq in self._unique_keys:
            sig = tuple(doc.get(k) for k in uniq)
            for existing in self._docs:
                if tuple(existing.get(k) for k in uniq) == sig:
                    raise DuplicateKeyError(f"Duplicate key on {uniq}")
        stored = copy.deepcopy(doc)
        if "_id" not in stored:
            stored["_id"] = uuid4().hex
        self._docs.append(stored)
        return _InsertResult(inserted_id=str(stored["_id"]))

    async def find_one(self, filt: dict[str, Any]) -> dict[str, Any] | None:
        for doc in self._docs:
            if _matches(doc, filt):
                return copy.deepcopy(doc)
        return None

    async def find_one_and_update(
        self, filt: dict[str, Any], update: dict[str, Any], **_: Any
    ) -> dict[str, Any] | None:
        for doc in self._docs:
            if not _matches(doc, filt):
                continue
            if "$push" in update:
                for field, value in update["$push"].items():
                    doc.setdefault(field, []).append(copy.deepcopy(value))
            if "$set" in update:
                target_pid = filt.get("participants.participant_id")
                for field, value in update["$set"].items():
                    if field.startswith("participants.$.") and target_pid:
                        sub = field.split("participants.$.", 1)[1]
                        for participant in doc.get("participants", []):
                            if participant.get("participant_id") == target_pid:
                                participant[sub] = value
                    else:
                        doc[field] = value
            if "$unset" in update:
                target_pid = filt.get("participants.participant_id")
                for field in update["$unset"]:
                    if field.startswith("participants.$.") and target_pid:
                        sub = field.split("participants.$.", 1)[1]
                        for participant in doc.get("participants", []):
                            if participant.get("participant_id") == target_pid:
                                participant.pop(sub, None)
                    elif "." in field:
                        parent, child = field.split(".", 1)
                        if isinstance(doc.get(parent), dict) and child in doc[parent]:
                            del doc[parent][child]
                    elif field in doc:
                        del doc[field]
            return copy.deepcopy(doc)
        return None

    async def delete_one(self, filt: dict[str, Any]) -> Any:
        for idx, doc in enumerate(self._docs):
            if _matches(doc, filt):
                self._docs.pop(idx)
                return _DeleteResult(deleted_count=1)
        return _DeleteResult(deleted_count=0)

    async def delete_many(self, filt: dict[str, Any]) -> Any:
        before = len(self._docs)
        self._docs = [doc for doc in self._docs if not _matches(doc, filt)]
        return _DeleteResult(deleted_count=before - len(self._docs))

    async def update_one(self, filt: dict[str, Any], update: dict[str, Any]) -> _UpdateResult:
        for doc in self._docs:
            if not _matches(doc, filt):
                continue
            modified = 0
            if "$set" in update:
                for field, value in update["$set"].items():
                    if "." in field:
                        parent, child = field.split(".", 1)
                        doc.setdefault(parent, {})[child] = value
                    else:
                        doc[field] = value
                    modified = 1
            if "$unset" in update:
                for field in update["$unset"]:
                    if "." in field:
                        parent, child = field.split(".", 1)
                        if isinstance(doc.get(parent), dict) and child in doc[parent]:
                            del doc[parent][child]
                            modified = 1
                    elif field in doc:
                        del doc[field]
                        modified = 1
            return _UpdateResult(modified_count=modified, matched_count=1)
        return _UpdateResult(modified_count=0, matched_count=0)

    async def update_many(self, filt: dict[str, Any], update: dict[str, Any]) -> Any:
        modified = 0
        for doc in self._docs:
            if not _matches(doc, filt):
                continue
            changed = False
            if "$set" in update:
                for field, value in update["$set"].items():
                    if doc.get(field) != value:
                        doc[field] = value
                        changed = True
            if changed:
                modified += 1
        return _UpdateResult(modified_count=modified)

    def find(self, filt: dict[str, Any], projection: dict[str, Any] | None = None) -> FakeCursor:
        _ = projection
        matched = [copy.deepcopy(d) for d in self._docs if _matches(d, filt)]
        return FakeCursor(matched)

    async def aggregate(self, pipeline: list[dict[str, Any]]) -> FakeCursor:
        docs = [copy.deepcopy(d) for d in self._docs]
        for stage in pipeline:
            if "$match" in stage:
                filt = stage["$match"]
                docs = [d for d in docs if _matches(d, filt)]
            elif "$group" in stage:
                spec = stage["$group"]
                if spec["_id"] is None:
                    total_bytes = 0
                    for doc in docs:
                        media = doc.get("media")
                        if isinstance(media, dict):
                            total_bytes += int(media.get("size_bytes", 0))
                    docs = (
                        [{"_id": None, "total_bytes": total_bytes, "count": len(docs)}]
                        if docs
                        else []
                    )
                else:
                    group_key = spec["_id"].lstrip("$")
                    counts: dict[Any, int] = {}
                    for doc in docs:
                        k = doc.get(group_key)
                        counts[k] = counts.get(k, 0) + 1
                    docs = [{"_id": k, "count": v} for k, v in counts.items()]
        return FakeCursor(docs)


class FakeDatabase:
    def __init__(self) -> None:
        self._collections: dict[str, FakeCollection] = {}

    def __getitem__(self, name: str) -> FakeCollection:
        if name not in self._collections:
            self._collections[name] = FakeCollection(name)
        return self._collections[name]

    async def command(self, name: str) -> dict[str, Any]:
        return {"ok": 1} if name == "ping" else {"ok": 0}


class FakeMediaStorage:
    provider_name = "s3"

    def __init__(self) -> None:
        self.saved: dict[str, ValidatedImage] = {}
        self.deleted: list[str] = []

    async def save(self, room_code: str, image: ValidatedImage) -> StoredMedia:
        key = f"chatapp/rooms/{room_code}/{uuid4().hex}.{image.extension}"
        self.saved[key] = image
        return StoredMedia(
            url=f"https://cdn.example.test/{key}",
            storage_key=key,
            width=image.width,
            height=image.height,
            mime_type=image.content_type,
            size_bytes=image.size_bytes,
        )

    async def sign_url(self, storage_key: str, fallback_url: str) -> str:
        _ = fallback_url
        return f"https://cdn.example.test/{storage_key}?X-Amz-Signature=test"

    async def sign_download_url(
        self, storage_key: str, fallback_url: str, filename: str
    ) -> str:
        _ = (fallback_url, filename)
        return f"https://cdn.example.test/{storage_key}?download=1"

    async def delete(self, storage_key: str) -> None:
        self.deleted.append(storage_key)
        self.saved.pop(storage_key, None)


def make_test_settings() -> Settings:
    return Settings(
        node_env="development",
        mongo_url="mongodb://localhost:27017",
        db_name="Chatapp",
        jwt_secret="test-jwt-secret-key-at-least-32-bytes-long-12345",
        cors_origins="http://testserver,http://localhost:5173",
        storage_provider="s3",
    )


def build_test_app() -> tuple[FastAPI, FakeDatabase, FakeMediaStorage]:
    app = FastAPI(title="DuoChat Test API")
    register_exception_handlers(app)
    app.add_middleware(RequestIDMiddleware)
    settings = make_test_settings()
    db = FakeDatabase()
    storage = FakeMediaStorage()
    manager = PresenceManager()
    room_repo = RoomRepository(db)  # type: ignore[arg-type]
    presence_service = PresenceService(manager, room_repo, redis_client=None)

    app.state.settings = settings
    app.state.database = db
    app.state.redis = None
    app.state.media_storage = storage
    app.state.presence_manager = manager
    app.state.presence_service = presence_service

    app.include_router(lock_router)
    app.include_router(rooms_router)
    app.include_router(reinvite_router)
    app.include_router(webauthn_router)
    app.include_router(calls_router)
    app.include_router(chat_router)
    app.include_router(media_router)
    app.include_router(media_multipart_router)
    app.include_router(storage_stats_router)

    @app.get("/api/v1/health")
    async def health() -> dict[str, str]:
        return {
            "status": "ok",
            "database": "Chatapp",
            "redis": "unconfigured",
            "storage": storage.provider_name,
        }

    return app, db, storage


@pytest.fixture
def test_env() -> Iterator[tuple[TestClient, FakeDatabase, FakeMediaStorage]]:
    app, db, storage = build_test_app()
    # Pre-register unique indexes used by rooms and messages repositories.
    import asyncio

    asyncio.run(db["rooms"].create_index([("room_code", 1)], unique=True, name="uniq_room_code"))
    asyncio.run(
        db["messages"].create_index(
            [("room_code", 1), ("client_id", 1)],
            unique=True,
            name="uniq_messages_room_client",
        )
    )
    with TestClient(app) as client:
        yield client, db, storage
