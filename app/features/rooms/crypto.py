"""Argon2 password hashing and cryptographically secure room-code helpers."""

import asyncio
import secrets

from fastapi import status
from pwdlib import PasswordHash
from pwdlib.exceptions import UnknownHashError

from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException

ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
ROOM_CODE_LENGTH = 16
_password_hasher = PasswordHash.recommended()


def _hash_pw(password: str) -> str:
    return _password_hasher.hash(password)


def _verify_pw(password: str, stored_hash: str) -> bool:
    try:
        return _password_hasher.verify(password, stored_hash)
    except UnknownHashError:
        return False


def generate_room_code() -> str:
    return "".join(secrets.choice(ROOM_CODE_ALPHABET) for _ in range(ROOM_CODE_LENGTH))


async def optional_lock_hash(save_history: bool, password: str | None) -> str | None:
    if not save_history:
        return None
    cleaned = (password or "").strip()
    if len(cleaned) < 4:
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.INVALID_PASSWORD,
            detail="Min 4 chars.",
        )
    return await asyncio.to_thread(_hash_pw, cleaned)


async def verify_lock_password(password: str, stored_hash: str) -> bool:
    return await asyncio.to_thread(_verify_pw, password.strip(), stored_hash)
