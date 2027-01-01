"""Pluggable private media storage: Cloudflare R2 (presigned s3v4), local disk, Cloudinary."""

import asyncio
import logging
from pathlib import Path
from typing import Protocol
from uuid import uuid4

import aiofiles
import boto3
from botocore.config import Config
from fastapi import status

from app.core.config import Settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.features.media.cloudinary_storage import CloudinaryMediaStorage
from app.features.media.schemas import StoredMedia, ValidatedImage

logger = logging.getLogger(__name__)
STORAGE_PREFIX = "chatapp/rooms"


class MediaStorage(Protocol):
    provider_name: str

    async def save(self, room_code: str, image: ValidatedImage) -> StoredMedia: ...

    async def delete(self, storage_key: str) -> None: ...

    async def sign_url(self, storage_key: str, fallback_url: str) -> str: ...

    async def sign_download_url(
        self, storage_key: str, fallback_url: str, filename: str
    ) -> str: ...


class LocalMediaStorage:
    provider_name = "local"

    def __init__(self, base_dir: Path) -> None:
        self.base_dir = base_dir.resolve()
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def _safe_path(self, relative_key: str) -> Path:
        target = (self.base_dir / relative_key).resolve()
        if not target.is_relative_to(self.base_dir):
            raise ProblemException(
                status_code=status.HTTP_400_BAD_REQUEST,
                error_code=ErrorCode.STORAGE_ERROR,
                detail="Invalid storage path.",
            )
        return target

    async def save(self, room_code: str, image: ValidatedImage) -> StoredMedia:
        filename = f"{uuid4().hex}.{image.extension}"
        rel_key = f"rooms/{room_code}/{filename}"
        target = self._safe_path(rel_key)
        target.parent.mkdir(parents=True, exist_ok=True)
        async with aiofiles.open(target, "wb") as handle:
            await handle.write(image.data)
        return StoredMedia(
            url=f"/api/v1/rooms/{room_code}/media/file/{filename}",
            storage_key=rel_key,
            width=image.width,
            height=image.height,
            mime_type=image.content_type,
            size_bytes=image.size_bytes,
        )

    async def read_bytes(self, room_code: str, filename: str) -> bytes:
        target = self._safe_path(f"rooms/{room_code}/{filename}")
        if not target.is_file():
            raise ProblemException(
                status_code=status.HTTP_404_NOT_FOUND,
                error_code=ErrorCode.STORAGE_ERROR,
                detail="Media file not found.",
            )
        async with aiofiles.open(target, "rb") as handle:
            return bytes(await handle.read())

    async def delete(self, storage_key: str) -> None:
        target = self._safe_path(storage_key)
        if target.exists():
            await asyncio.to_thread(target.unlink, True)

    async def sign_url(self, storage_key: str, fallback_url: str) -> str:
        _ = storage_key
        return fallback_url

    async def sign_download_url(
        self, storage_key: str, fallback_url: str, filename: str
    ) -> str:
        _ = (storage_key, filename)
        return fallback_url


class S3R2MediaStorage:
    provider_name = "s3"

    def __init__(self, settings: Settings) -> None:
        if not settings.aws_s3_bucket_name:
            raise ValueError("AWS_S3_BUCKET_NAME is required when STORAGE_PROVIDER=s3.")
        self.bucket = settings.aws_s3_bucket_name
        self.presigned_ttl_seconds = settings.presigned_url_ttl_seconds
        self.client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint_url or None,
            region_name=settings.aws_region or "auto",
            aws_access_key_id=settings.aws_access_key_id or None,
            aws_secret_access_key=settings.aws_secret_access_key or None,
            config=Config(signature_version="s3v4"),
        )

    def _put_sync(self, key: str, image: ValidatedImage) -> None:
        self.client.put_object(
            Bucket=self.bucket,
            Key=key,
            Body=image.data,
            ContentType=image.content_type,
            CacheControl="private, max-age=3600",
        )

    def _presign_sync(self, key: str) -> str:
        url: str = self.client.generate_presigned_url(
            "get_object",
            Params={"Bucket": self.bucket, "Key": key},
            ExpiresIn=self.presigned_ttl_seconds,
        )
        return url

    def _presign_download_sync(self, key: str, filename: str) -> str:
        safe_name = filename.replace('"', "").replace("/", "_").replace("\\", "_")
        url: str = self.client.generate_presigned_url(
            "get_object",
            Params={
                "Bucket": self.bucket,
                "Key": key,
                "ResponseContentDisposition": f'attachment; filename="{safe_name}"',
            },
            ExpiresIn=self.presigned_ttl_seconds,
        )
        return url

    def _delete_sync(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=key)

    async def save(self, room_code: str, image: ValidatedImage) -> StoredMedia:
        key = f"{STORAGE_PREFIX}/{room_code}/{uuid4().hex}.{image.extension}"
        try:
            await asyncio.to_thread(self._put_sync, key, image)
            signed_url = await asyncio.to_thread(self._presign_sync, key)
        except Exception as exc:
            logger.exception("s3_upload_failed key=%s error=%s", key, exc)
            raise ProblemException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                error_code=ErrorCode.STORAGE_ERROR,
                detail="Failed to store uploaded photo.",
            ) from exc
        return StoredMedia(
            url=signed_url,
            storage_key=key,
            width=image.width,
            height=image.height,
            mime_type=image.content_type,
            size_bytes=image.size_bytes,
        )

    async def sign_url(self, storage_key: str, fallback_url: str) -> str:
        if not storage_key:
            return fallback_url
        try:
            return await asyncio.to_thread(self._presign_sync, storage_key)
        except Exception as exc:
            logger.warning("s3_presign_failed key=%s error=%s", storage_key, exc)
            raise ProblemException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                error_code=ErrorCode.STORAGE_ERROR,
                detail="Failed to generate private photo URL.",
            ) from exc

    async def sign_download_url(
        self, storage_key: str, fallback_url: str, filename: str
    ) -> str:
        if not storage_key:
            return fallback_url
        try:
            return await asyncio.to_thread(self._presign_download_sync, storage_key, filename)
        except Exception as exc:
            logger.warning("s3_download_presign_failed key=%s error=%s", storage_key, exc)
            return fallback_url

    async def delete(self, storage_key: str) -> None:
        try:
            await asyncio.to_thread(self._delete_sync, storage_key)
        except Exception as exc:
            logger.warning("s3_delete_failed key=%s error=%s", storage_key, exc)


def build_media_storage(settings: Settings) -> MediaStorage:
    provider = settings.storage_provider
    if provider == "s3":
        return S3R2MediaStorage(settings)
    if provider == "cloudinary":
        return CloudinaryMediaStorage(settings)
    return LocalMediaStorage(settings.upload_path)
