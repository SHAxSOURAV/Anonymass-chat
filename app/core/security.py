"""Zero-login session auth using signed HS256 JWTs stored in HttpOnly cookies."""

import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlparse

import jwt
from fastapi import Request, Response, status
from jwt import InvalidTokenError

from app.core.config import Settings
from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException

JWT_ALGORITHM = "HS256"
REQUIRED_CLAIMS = ["sub", "room", "role", "jti", "iat", "exp"]
DEVICE_COOKIE_NAME = "duochat_device"
ANON_COOKIE_NAME = "duochat_anon"
DEVICE_REQUIRED_CLAIMS = ["sub", "scope", "jti", "iat", "exp"]


def ensure_anon_id_hash(request: Request, response: Response, *, settings: Settings) -> str:
    """Return SHA-256 hash of persistent HttpOnly duochat_anon cookie, minting one if missing."""
    existing = request.cookies.get(ANON_COOKIE_NAME, "").strip()
    if len(existing) >= 32:
        return hash_jti(existing)
    token = secrets.token_urlsafe(32)
    response.set_cookie(
        key=ANON_COOKIE_NAME,
        value=token,
        max_age=365 * 86400,
        path="/",
        secure=settings.is_cookie_secure,
        httponly=True,
        samesite="lax",
    )
    return hash_jti(token)


def room_cookie_name(room_code: str) -> str:
    return f"duochat_{room_code.strip().upper()}"


def issue_device_jwt(*, device_id: str, jti: str, settings: Settings) -> str:
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": device_id,
        "scope": "device",
        "jti": jti,
        "iat": now,
        "exp": now + timedelta(days=365),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=JWT_ALGORITHM)


def decode_device_jwt(token: str | None, *, settings: Settings) -> dict[str, Any] | None:
    if not token or not token.strip():
        return None
    try:
        claims = jwt.decode(
            token.strip(),
            settings.jwt_secret,
            algorithms=[JWT_ALGORITHM],
            options={
                "require": DEVICE_REQUIRED_CLAIMS,
                "verify_signature": True,
                "verify_exp": True,
                "verify_iat": True,
                "verify_sub": True,
                "verify_jti": True,
                "enforce_minimum_key_length": True,
            },
        )
    except InvalidTokenError:
        return None
    if claims.get("scope") != "device":
        return None
    return dict(claims)


def set_device_cookie(response: Response, *, token: str, settings: Settings) -> None:
    response.set_cookie(
        key=DEVICE_COOKIE_NAME,
        value=token,
        max_age=365 * 86400,
        path="/",
        secure=settings.is_cookie_secure,
        httponly=True,
        samesite="lax",
    )


def generate_jti() -> str:
    return secrets.token_urlsafe(24)


def hash_jti(jti: str) -> str:
    return hashlib.sha256(jti.encode("utf-8")).hexdigest()


def issue_room_jwt(
    *,
    participant_id: str,
    room_code: str,
    role: str,
    jti: str,
    settings: Settings,
) -> str:
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": participant_id,
        "room": room_code.strip().upper(),
        "role": role,
        "jti": jti,
        "iat": now,
        "exp": now + timedelta(days=settings.jwt_session_days),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=JWT_ALGORITHM)


def decode_room_jwt(
    token: str | None,
    *,
    expected_room_code: str,
    settings: Settings,
) -> dict[str, Any]:
    if not token or not token.strip():
        raise ProblemException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            error_code=ErrorCode.INVALID_SESSION,
            detail="Missing room session cookie.",
        )
    try:
        claims = jwt.decode(
            token.strip(),
            settings.jwt_secret,
            algorithms=[JWT_ALGORITHM],
            options={
                "require": REQUIRED_CLAIMS,
                "verify_signature": True,
                "verify_exp": True,
                "verify_iat": True,
                "verify_sub": True,
                "verify_jti": True,
                "enforce_minimum_key_length": True,
            },
        )
    except InvalidTokenError as exc:
        raise ProblemException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            error_code=ErrorCode.INVALID_SESSION,
            detail="Invalid or expired room session.",
        ) from exc

    if str(claims.get("room", "")).upper() != expected_room_code.strip().upper():
        raise ProblemException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            error_code=ErrorCode.INVALID_SESSION,
            detail="Session does not belong to this room.",
        )
    return dict(claims)


def set_room_cookie(
    response: Response,
    *,
    room_code: str,
    token: str,
    settings: Settings,
) -> None:
    response.set_cookie(
        key=room_cookie_name(room_code),
        value=token,
        max_age=settings.jwt_session_days * 86400,
        path="/",
        secure=settings.is_cookie_secure,
        httponly=True,
        samesite="lax",
    )


def delete_room_cookie(
    response: Response,
    *,
    cookie_name: str,
    settings: Settings,
) -> None:
    response.delete_cookie(
        key=cookie_name,
        path="/",
        secure=settings.is_cookie_secure,
        httponly=True,
        samesite="lax",
    )


def is_allowed_ws_origin(
    origin: str | None,
    host: str | None,
    settings: Settings,
) -> bool:
    """Block cross-site WebSocket hijacking while allowing configured origins and dev LAN host."""
    if not origin:
        return True
    normalized = origin.strip().rstrip("/")
    if normalized in settings.cors_origin_list:
        return True
    if settings.node_env.strip().lower() == "development" and host:
        parsed = urlparse(normalized)
        if parsed.netloc == host.strip():
            return True
    return False
