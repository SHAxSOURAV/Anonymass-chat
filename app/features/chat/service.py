"""Chat domain service for messages, receipts, reactions, replies, and history."""

from typing import Any, Literal
from uuid import uuid4

from fastapi import status

from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.features.chat.mappers import (
    parse_iso_timestamp,
    parse_reply_ref,
    to_public_message,
)
from app.features.chat.receipts import mark_and_broadcast_delivered, mark_and_broadcast_seen
from app.features.chat.repository import MessageRepository
from app.features.chat.schemas import (
    MediaPayload,
    MessageHistoryResponse,
    MessagePublic,
    ReplyRef,
)
from app.features.media.storage import MediaStorage
from app.features.presence.service import PresenceService
from app.features.rooms.repository import utcnow

MAX_TEXT_LENGTH = 4000
ALLOWED_REACTIONS = {"like", "love", "laugh", "ok"}


class ChatService:
    def __init__(
        self,
        repo: MessageRepository,
        presence: PresenceService,
        media_storage: MediaStorage | None = None,
    ) -> None:
        self.repo = repo
        self.presence = presence
        self.media_storage = media_storage

    async def _hydrate_media_url(self, message: MessagePublic) -> MessagePublic:
        if message.media is None or self.media_storage is None:
            return message
        signed_url = await self.media_storage.sign_url(
            message.media.storage_key, message.media.url
        )
        key = message.media.storage_key
        ext = key.rsplit(".", 1)[-1] if "." in key else "bin"
        dl_url = await self.media_storage.sign_download_url(
            key, signed_url, f"duochat-{message.message_id}.{ext}"
        )
        return message.model_copy(
            update={
                "media": message.media.model_copy(
                    update={"url": signed_url, "download_url": dl_url}
                )
            }
        )

    async def send_text_message(
        self,
        *,
        room_doc: dict[str, Any],
        sender_doc: dict[str, Any],
        client_id: str,
        raw_text: str,
        encrypted: bool = False,
        enc_iv: str | None = None,
        key_epoch: int = 0,
        reply_to: dict[str, Any] | None = None,
    ) -> tuple[MessagePublic, bool]:
        cleaned_id = client_id.strip()
        text = raw_text.strip()
        if not cleaned_id or len(cleaned_id) > 80:
            raise ProblemException(
                status_code=status.HTTP_400_BAD_REQUEST,
                error_code=ErrorCode.INVALID_MESSAGE,
                detail="Invalid client message identifier.",
            )
        if not text or len(text) > MAX_TEXT_LENGTH:
            raise ProblemException(
                status_code=status.HTTP_400_BAD_REQUEST,
                error_code=ErrorCode.INVALID_MESSAGE,
                detail="Invalid message text.",
            )
        now = utcnow()
        room_code = str(room_doc["room_code"])
        sender_id = str(sender_doc["participant_id"])
        partner_online = self.presence.manager.has_other_active_participant(room_code, sender_id)
        parsed_reply = parse_reply_ref(reply_to)
        doc: dict[str, Any] = {
            "message_id": uuid4().hex,
            "client_id": cleaned_id,
            "room_id": room_doc["_id"],
            "room_code": room_code,
            "sender_id": sender_id,
            "sender_name": str(sender_doc["display_name"]),
            "type": "text",
            "text": text,
            "encrypted": bool(encrypted and enc_iv),
            "enc_iv": enc_iv if encrypted else None,
            "key_epoch": max(0, int(key_epoch)),
            "reply_to": parsed_reply.model_dump() if parsed_reply else None,
            "reactions": {},
            "media": None,
            "created_at": now,
            "delivered_at": now if partner_online else None,
            "seen_at": None,
        }
        stored, inserted = await self.repo.insert_idempotent(doc)
        message = to_public_message(stored)
        await self.presence.set_typing_cache(room_code, sender_id, is_typing=False)
        if inserted:
            await self.presence.manager.broadcast_room(
                room_code, {"type": "message.new", "message": message.model_dump(mode="json")}
            )
            await self.presence.manager.broadcast_room(
                room_code,
                {
                    "type": "typing.update",
                    "participant_id": sender_id,
                    "display_name": message.sender_name,
                    "is_typing": False,
                },
                exclude_participant_id=sender_id,
            )
        return message, inserted

    async def create_media_message(
        self,
        *,
        room_doc: dict[str, Any],
        sender_doc: dict[str, Any],
        client_id: str,
        media: MediaPayload,
        media_type: Literal["image", "video", "audio"] = "image",
        reply_to: ReplyRef | None = None,
    ) -> tuple[MessagePublic, bool]:
        now = utcnow()
        room_code = str(room_doc["room_code"])
        sender_id = str(sender_doc["participant_id"])
        partner_online = self.presence.manager.has_other_active_participant(room_code, sender_id)
        doc: dict[str, Any] = {
            "message_id": uuid4().hex,
            "client_id": client_id.strip(),
            "room_id": room_doc["_id"],
            "room_code": room_code,
            "sender_id": sender_id,
            "sender_name": str(sender_doc["display_name"]),
            "type": media_type,
            "text": None,
            "encrypted": False,
            "enc_iv": None,
            "reply_to": reply_to.model_dump() if reply_to else None,
            "reactions": {},
            "media": media.model_dump(exclude={"download_url"}),
            "created_at": now,
            "delivered_at": now if partner_online else None,
            "seen_at": None,
        }
        stored, inserted = await self.repo.insert_idempotent(doc)
        message = await self._hydrate_media_url(to_public_message(stored))
        if inserted:
            await self.presence.manager.broadcast_room(
                room_code, {"type": "message.new", "message": message.model_dump(mode="json")}
            )
        return message, inserted

    async def create_image_message(
        self,
        *,
        room_doc: dict[str, Any],
        sender_doc: dict[str, Any],
        client_id: str,
        media: MediaPayload,
    ) -> tuple[MessagePublic, bool]:
        return await self.create_media_message(
            room_doc=room_doc, sender_doc=sender_doc, client_id=client_id, media=media
        )

    async def toggle_reaction(
        self,
        *,
        room_doc: dict[str, Any],
        participant_id: str,
        message_id: str,
        reaction: str | None,
    ) -> bool:
        clean_reaction = reaction.strip().lower() if reaction else None
        if clean_reaction is not None and clean_reaction not in ALLOWED_REACTIONS:
            return False
        ok = await self.repo.set_reaction(
            room_id=room_doc["_id"],
            message_id=message_id,
            participant_id=participant_id,
            reaction=clean_reaction,
        )
        if ok:
            await self.presence.manager.broadcast_room(
                str(room_doc["room_code"]),
                {
                    "type": "message.reaction",
                    "message_id": message_id,
                    "participant_id": participant_id,
                    "reaction": clean_reaction,
                },
            )
        return ok

    async def mark_delivered(self, *, room_doc: dict[str, Any], receiver_id: str) -> int:
        return await mark_and_broadcast_delivered(
            repo=self.repo, presence=self.presence, room_doc=room_doc, receiver_id=receiver_id
        )

    async def mark_seen(self, *, room_doc: dict[str, Any], reader_id: str) -> int:
        return await mark_and_broadcast_seen(
            repo=self.repo, presence=self.presence, room_doc=room_doc, reader_id=reader_id
        )

    async def get_history(
        self,
        *,
        room_doc: dict[str, Any],
        before: str | None = None,
        after: str | None = None,
        min_created_at: Any | None = None,
        limit: int = 30,
    ) -> MessageHistoryResponse:
        if after:
            rows = await self.repo.fetch_after(
                str(room_doc["room_code"]),
                after=parse_iso_timestamp(after),
                min_created_at=min_created_at,
                limit=min(max(limit, 1), 100),
            )
            return MessageHistoryResponse(
                messages=[await self._hydrate_media_url(to_public_message(r)) for r in rows],
                has_more=False,
                next_cursor=None,
            )
        before_dt = parse_iso_timestamp(before) if before else None
        rows, has_more = await self.repo.fetch_before(
            room_doc["_id"],
            before=before_dt,
            min_created_at=min_created_at,
            limit=min(max(limit, 1), 50),
        )
        messages = [await self._hydrate_media_url(to_public_message(r)) for r in rows]
        return MessageHistoryResponse(
            messages=messages,
            has_more=has_more,
            next_cursor=messages[0].created_at.isoformat() if has_more and messages else None,
        )
