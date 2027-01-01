"""Application settings loaded from environment variables via pydantic-settings."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

_ENV_FILE = Path(__file__).resolve().parent.parent.parent / ".env"
_BACKEND_ROOT = Path(__file__).resolve().parent.parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    node_env: str = "development"
    base_url: str = "0.0.0.0"
    port: int = 8001
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    mongo_url: str = Field(..., min_length=1)
    db_name: str = Field(default="Chatapp", min_length=1)
    redis_url: str = ""

    jwt_secret: str = Field(..., min_length=32)
    jwt_session_days: int = Field(default=30, ge=1, le=365)
    cookie_secure: bool | None = None
    presigned_url_ttl_seconds: int = Field(default=3600, ge=60, le=86400)

    storage_provider: Literal["s3", "local", "cloudinary"] = "s3"
    aws_access_key_id: str = ""
    aws_secret_access_key: str = ""
    aws_region: str = "auto"
    aws_s3_bucket_name: str = ""
    s3_endpoint_url: str = ""
    public_cdn_url: str = ""

    cloudinary_cloud_name: str = ""
    cloudinary_api_key: str = ""
    cloudinary_api_secret: str = ""

    cf_turn_key_id: str = ""
    cf_turn_api_token: str = ""
    cf_turn_ttl_seconds: int = Field(default=3600, ge=300, le=86400)

    webauthn_rp_id: str = ""
    webauthn_rp_name: str = "DuoChat"

    upload_dir: str = "uploads"
    max_upload_mb: int = Field(default=10, ge=1, le=25)
    heartbeat_timeout_seconds: int = Field(default=45, ge=15, le=180)
    rate_limit_rooms_per_min: int = Field(default=20, ge=1, le=200)
    rate_limit_joins_per_min: int = Field(default=30, ge=1, le=200)
    rate_limit_uploads_per_min: int = Field(default=30, ge=1, le=200)
    rate_limit_lock_per_min: int = Field(default=10, ge=1, le=100)

    @property
    def cors_origin_list(self) -> list[str]:
        return [
            origin.strip().rstrip("/")
            for origin in self.cors_origins.split(",")
            if origin.strip()
        ]

    @property
    def is_cookie_secure(self) -> bool:
        if self.cookie_secure is not None:
            return self.cookie_secure
        return self.node_env.strip().lower() != "development"

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @property
    def upload_path(self) -> Path:
        raw = Path(self.upload_dir)
        return raw if raw.is_absolute() else _BACKEND_ROOT / raw


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
