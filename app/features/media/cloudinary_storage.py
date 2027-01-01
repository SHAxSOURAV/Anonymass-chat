"""Cloudinary media storage adapter (extracted to keep storage.py concise)."""

import asyncio
import logging
from io import BytesIO
from uuid import uuid4

import cloudinary
import cloudinary.uploader
from fastapi import status

from app.core.config import Settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.features.media.schemas import StoredMedia, ValidatedImage

logger = logging.getLogger(__name__)
CLOUDINARY_PREFIX = "chatapp/rooms"


class CloudinaryMediaStorage:
    provider_name = "cloudinary"

    def __init__(self, settings: Settings) -> None:
        cloudinary.config(
            cloud_name=settings.cloudinary_cloud_name,
            api_key=settings.cloudinary_api_key,
            api_secret=settings.cloudinary_api_secret,
            secure=True,
        )

    def _upload_sync(self, room_code: str, image: ValidatedImage) -> tuple[str, str]:
        result = cloudinary.uploader.upload(
            BytesIO(image.data),
            folder=f"{CLOUDINARY_PREFIX}/{room_code}",
            public_id=uuid4().hex,
            resource_type="image",
        )
        return str(result["secure_url"]), str(result["public_id"])

    def _delete_sync(self, public_id: str) -> None:
        cloudinary.uploader.destroy(public_id, resource_type="image", invalidate=True)

    async def save(self, room_code: str, image: ValidatedImage) -> StoredMedia:
        try:
            secure_url, public_id = await asyncio.to_thread(self._upload_sync, room_code, image)
        except Exception as exc:
            logger.exception("cloudinary_upload_failed room=%s error=%s", room_code, exc)
            raise ProblemException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                error_code=ErrorCode.STORAGE_ERROR,
                detail="Failed to upload photo to Cloudinary.",
            ) from exc
        return StoredMedia(
            url=secure_url,
            storage_key=public_id,
            width=image.width,
            height=image.height,
            mime_type=image.content_type,
            size_bytes=image.size_bytes,
        )

    async def sign_url(self, storage_key: str, fallback_url: str) -> str:
        _ = storage_key
        return fallback_url

    async def sign_download_url(
        self, storage_key: str, fallback_url: str, filename: str
    ) -> str:
        _ = (storage_key, filename)
        return fallback_url

    async def delete(self, storage_key: str) -> None:
        try:
            await asyncio.to_thread(self._delete_sync, storage_key)
        except Exception as exc:
            logger.warning("cloudinary_delete_failed key=%s error=%s", storage_key, exc)
