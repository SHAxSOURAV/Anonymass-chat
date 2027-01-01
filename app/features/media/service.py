"""Media upload service coordinating validation, storage, rollback, and WS broadcast."""

from typing import Any

from app.features.chat.schemas import MediaPayload, MessagePublic
from app.features.chat.service import ChatService
from app.features.media.storage import MediaStorage
from app.features.media.validator import validate_image_bytes


class MediaService:
    def __init__(
        self,
        storage: MediaStorage,
        chat_service: ChatService,
        *,
        max_upload_bytes: int,
    ) -> None:
        self.storage = storage
        self.chat_service = chat_service
        self.max_upload_bytes = max_upload_bytes

    async def upload_photo(
        self,
        *,
        room_doc: dict[str, Any],
        sender_doc: dict[str, Any],
        client_id: str,
        raw_bytes: bytes,
    ) -> MessagePublic:
        validated = await validate_image_bytes(raw_bytes, max_bytes=self.max_upload_bytes)
        room_code = str(room_doc["room_code"])
        stored = await self.storage.save(room_code, validated)
        media_payload = MediaPayload(
            url=stored.url,
            storage_key=stored.storage_key,
            width=stored.width,
            height=stored.height,
            mime_type=stored.mime_type,
            size_bytes=stored.size_bytes,
        )
        try:
            message, inserted = await self.chat_service.create_image_message(
                room_doc=room_doc,
                sender_doc=sender_doc,
                client_id=client_id,
                media=media_payload,
            )
        except Exception:
            await self.storage.delete(stored.storage_key)
            raise
        if not inserted:
            await self.storage.delete(stored.storage_key)
        return message
