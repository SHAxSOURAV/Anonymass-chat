"""Direct-to-R2/S3 single and multipart upload helpers (0 bytes through API RAM)."""

import asyncio
import logging
import math
from typing import Any, Literal
from uuid import uuid4

from fastapi import status

from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.features.media.multipart_schemas import (
    MAX_MEDIA_BYTES,
    MULTIPART_PART_SIZE_BYTES,
    MULTIPART_THRESHOLD_BYTES,
    CompletedPartInput,
    MediaMultipartInitResponse,
    PartUrlItem,
)
from app.features.media.storage import STORAGE_PREFIX, S3R2MediaStorage

logger = logging.getLogger(__name__)
UPLOAD_URL_TTL_SECONDS = 3600 * 4  # 4 hours for slow 3 GB mobile uploads

ALLOWED_IMAGE_MIME: dict[str, str] = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/pjpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/heic": "heic",
    "image/heif": "heif",
    "image/heic-sequence": "heic",
    "image/heif-sequence": "heif",
    "image/avif": "avif",
    "image/bmp": "bmp",
}

ALLOWED_VIDEO_MIME: dict[str, str] = {
    "video/mp4": "mp4",
    "video/x-m4v": "m4v",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "video/x-matroska": "mkv",
    "video/matroska": "mkv",
    "video/3gpp": "3gp",
    "video/3gpp2": "3g2",
    "video/x-msvideo": "avi",
    "video/avi": "avi",
    "video/mpeg": "mpeg",
    "video/mp2t": "ts",
    "video/ogg": "ogv",
    "video/x-flv": "flv",
    "video/x-ms-wmv": "wmv",
}


ALLOWED_AUDIO_MIME: dict[str, str] = {
    "audio/webm": "webm",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/aac": "aac",
    "audio/ogg": "ogg",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
}


def resolve_extension(
    media_type: Literal["image", "video", "audio"], raw_mime: str
) -> tuple[str, str]:
    mime = raw_mime.split(";", 1)[0].strip().lower()
    if media_type == "image":
        table = ALLOWED_IMAGE_MIME
    elif media_type == "video":
        table = ALLOWED_VIDEO_MIME
    else:
        table = ALLOWED_AUDIO_MIME
    ext = table.get(mime)
    if ext is None:
        logger.warning("unsupported_media_mime media_type=%s raw_mime=%s", media_type, raw_mime)
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported {media_type} format.",
        )
    normalized = "image/jpeg" if mime in {"image/jpg", "image/pjpeg"} else mime
    return normalized, ext


def assert_room_storage_key(room_code: str, storage_key: str) -> None:
    expected_prefix = f"{STORAGE_PREFIX}/{room_code}/"
    if not storage_key.startswith(expected_prefix) or ".." in storage_key:
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.STORAGE_ERROR,
            detail="Invalid storage key.",
        )


def _init_sync(
    storage: S3R2MediaStorage,
    room_code: str,
    mime_type: str,
    ext: str,
    size_bytes: int,
) -> MediaMultipartInitResponse:
    key = f"{STORAGE_PREFIX}/{room_code}/{uuid4().hex}.{ext}"
    if size_bytes <= MULTIPART_THRESHOLD_BYTES:
        url: str = storage.client.generate_presigned_url(
            "put_object",
            Params={
                "Bucket": storage.bucket,
                "Key": key,
                "ContentType": mime_type,
            },
            ExpiresIn=UPLOAD_URL_TTL_SECONDS,
        )
        return MediaMultipartInitResponse(
            mode="single",
            storage_key=key,
            upload_id=None,
            part_size=size_bytes,
            total_parts=1,
            upload_url=url,
            part_urls=[],
        )

    part_size = MULTIPART_PART_SIZE_BYTES
    total_parts = math.ceil(size_bytes / part_size)
    created: dict[str, Any] = storage.client.create_multipart_upload(
        Bucket=storage.bucket,
        Key=key,
        ContentType=mime_type,
        CacheControl="private, max-age=3600",
    )
    upload_id = str(created["UploadId"])
    part_urls = [
        PartUrlItem(
            part_number=num,
            url=str(
                storage.client.generate_presigned_url(
                    "upload_part",
                    Params={
                        "Bucket": storage.bucket,
                        "Key": key,
                        "UploadId": upload_id,
                        "PartNumber": num,
                    },
                    ExpiresIn=UPLOAD_URL_TTL_SECONDS,
                )
            ),
        )
        for num in range(1, total_parts + 1)
    ]
    return MediaMultipartInitResponse(
        mode="multipart",
        storage_key=key,
        upload_id=upload_id,
        part_size=part_size,
        total_parts=total_parts,
        upload_url=None,
        part_urls=part_urls,
    )


async def init_s3_upload(
    storage: S3R2MediaStorage,
    *,
    room_code: str,
    mime_type: str,
    ext: str,
    size_bytes: int,
) -> MediaMultipartInitResponse:
    try:
        return await asyncio.to_thread(_init_sync, storage, room_code, mime_type, ext, size_bytes)
    except Exception as exc:
        logger.exception("s3_multipart_init_failed room=%s error=%s", room_code, exc)
        raise ProblemException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            error_code=ErrorCode.STORAGE_ERROR,
            detail="Upload init failed.",
        ) from exc


def _complete_and_verify_sync(
    storage: S3R2MediaStorage,
    key: str,
    upload_id: str | None,
    parts: list[CompletedPartInput],
) -> int:
    if upload_id:
        sorted_parts = sorted(parts, key=lambda p: p.part_number)
        if not sorted_parts:
            raise ProblemException(
                status_code=status.HTTP_400_BAD_REQUEST,
                error_code=ErrorCode.STORAGE_ERROR,
                detail="Missing uploaded parts.",
            )
        storage.client.complete_multipart_upload(
            Bucket=storage.bucket,
            Key=key,
            UploadId=upload_id,
            MultipartUpload={
                "Parts": [
                    {"PartNumber": p.part_number, "ETag": p.etag} for p in sorted_parts
                ]
            },
        )
    head: dict[str, Any] = storage.client.head_object(Bucket=storage.bucket, Key=key)
    actual_size = int(head.get("ContentLength", 0))
    if actual_size <= 0 or actual_size > MAX_MEDIA_BYTES:
        storage.client.delete_object(Bucket=storage.bucket, Key=key)
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.FILE_TOO_LARGE,
            detail="Uploaded file size invalid.",
        )
    return actual_size


async def complete_s3_upload(
    storage: S3R2MediaStorage,
    *,
    key: str,
    upload_id: str | None,
    parts: list[CompletedPartInput],
) -> int:
    try:
        return await asyncio.to_thread(_complete_and_verify_sync, storage, key, upload_id, parts)
    except ProblemException:
        raise
    except Exception as exc:
        logger.exception("s3_multipart_complete_failed key=%s error=%s", key, exc)
        raise ProblemException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            error_code=ErrorCode.STORAGE_ERROR,
            detail="Upload finalize failed.",
        ) from exc


async def abort_s3_upload(storage: S3R2MediaStorage, *, key: str, upload_id: str) -> None:
    try:
        await asyncio.to_thread(
            storage.client.abort_multipart_upload,
            Bucket=storage.bucket,
            Key=key,
            UploadId=upload_id,
        )
    except Exception as exc:
        logger.warning("s3_multipart_abort_failed key=%s error=%s", key, exc)
