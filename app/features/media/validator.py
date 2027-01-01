"""Magic-byte image validator using Pillow (runs off event loop via asyncio.to_thread)."""

import asyncio
from io import BytesIO

from fastapi import status
from PIL import Image, UnidentifiedImageError

from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.features.media.schemas import ValidatedImage

_ALLOWED_FORMATS: dict[str, tuple[str, str]] = {
    "JPEG": ("image/jpeg", "jpg"),
    "PNG": ("image/png", "png"),
    "WEBP": ("image/webp", "webp"),
}
MAX_IMAGE_PIXELS = 40_000_000


def _inspect_image_sync(data: bytes) -> ValidatedImage:
    Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
    try:
        with Image.open(BytesIO(data)) as img:
            fmt = (img.format or "").upper()
            width, height = img.size
            img.verify()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.UNSUPPORTED_IMAGE_TYPE,
            detail="Uploaded file is not a valid JPEG, PNG, or WebP image.",
        ) from exc

    mapped = _ALLOWED_FORMATS.get(fmt)
    if mapped is None:
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.UNSUPPORTED_IMAGE_TYPE,
            detail="Only JPEG, PNG, and WebP images are supported.",
        )
    content_type, ext = mapped
    return ValidatedImage(
        data=data,
        content_type=content_type,
        extension=ext,
        width=width,
        height=height,
        size_bytes=len(data),
    )


async def validate_image_bytes(data: bytes, *, max_bytes: int) -> ValidatedImage:
    if not data:
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.EMPTY_FILE,
            detail="Uploaded file is empty.",
        )
    if len(data) > max_bytes:
        raise ProblemException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            error_code=ErrorCode.FILE_TOO_LARGE,
            detail=f"Image exceeds the maximum allowed size of {max_bytes // (1024 * 1024)} MB.",
        )
    return await asyncio.to_thread(_inspect_image_sync, data)
