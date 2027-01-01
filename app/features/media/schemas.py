"""Schemas for validated and stored media objects."""

from dataclasses import dataclass


@dataclass(frozen=True)
class ValidatedImage:
    data: bytes
    content_type: str
    extension: str
    width: int
    height: int
    size_bytes: int


@dataclass(frozen=True)
class StoredMedia:
    url: str
    storage_key: str
    width: int
    height: int
    mime_type: str
    size_bytes: int
