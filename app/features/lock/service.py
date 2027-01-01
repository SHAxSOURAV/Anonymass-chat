"""Device lock service using pwdlib Argon2 hashing (off event loop via asyncio.to_thread)."""

import asyncio
import secrets
from typing import Any
from uuid import uuid4

from fastapi import status
from pwdlib import PasswordHash
from pwdlib.exceptions import UnknownHashError

from app.core.config import Settings, get_settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.core.security import decode_device_jwt, generate_jti, hash_jti, issue_device_jwt
from app.features.lock.repository import DeviceRepository

_password_hasher = PasswordHash.recommended()


def _hash_sync(password: str) -> str:
    return _password_hasher.hash(password)


def _verify_sync(password: str, stored_hash: str) -> bool:
    try:
        return _password_hasher.verify(password, stored_hash)
    except UnknownHashError:
        return False


class LockService:
    def __init__(self, repo: DeviceRepository, settings: Settings | None = None) -> None:
        self.repo = repo
        self.settings = settings or get_settings()

    async def resolve_device(self, device_token: str | None) -> dict[str, Any] | None:
        claims = decode_device_jwt(device_token, settings=self.settings)
        if claims is None:
            return None
        device = await self.repo.find_by_device_id(str(claims["sub"]))
        if device is None:
            return None
        expected_hash = hash_jti(str(claims["jti"]))
        if not secrets.compare_digest(str(device.get("token_hash", "")), expected_hash):
            return None
        return device

    async def setup_password(self, password: str, existing_token: str | None = None) -> str:
        existing = await self.resolve_device(existing_token)
        if existing is not None:
            raise ProblemException(
                status_code=status.HTTP_409_CONFLICT,
                error_code=ErrorCode.LOCK_ALREADY_SET,
                detail="A lock password is already set on this device.",
            )
        cleaned = password.strip()
        if len(cleaned) < 4:
            raise ProblemException(
                status_code=status.HTTP_400_BAD_REQUEST,
                error_code=ErrorCode.INVALID_PASSWORD,
                detail="Password must be at least 4 characters.",
            )
        device_id = uuid4().hex
        jti = generate_jti()
        hashed = await asyncio.to_thread(_hash_sync, cleaned)
        await self.repo.create_device(
            device_id=device_id,
            password_hash=hashed,
            token_hash=hash_jti(jti),
        )
        return issue_device_jwt(device_id=device_id, jti=jti, settings=self.settings)

    async def verify_password(self, device_token: str | None, password: str) -> bool:
        device = await self.resolve_device(device_token)
        if device is None:
            raise ProblemException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code=ErrorCode.INVALID_SESSION,
                detail="No lock password is set on this device yet.",
            )
        ok = await asyncio.to_thread(
            _verify_sync, password.strip(), str(device.get("password_hash", ""))
        )
        if not ok:
            raise ProblemException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code=ErrorCode.INVALID_PASSWORD,
                detail="Incorrect password. Please try again.",
            )
        return True
