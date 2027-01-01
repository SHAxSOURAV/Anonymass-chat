"""Mapping and parsing helpers for chat message documents."""

from datetime import UTC, datetime
from typing import Any, Literal, cast

from fastapi import status

from app.core.error_codes import ErrorCode
from app.core.errors import ProblemException
from app.features.chat.schemas import CallMeta, MediaPayload, MessagePublic, ReplyRef
from app.features.rooms.repository import utcnow


def ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def parse_iso_timestamp(raw: str) -> datetime:
    normalized = raw.strip().replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(normalized)
    except ValueError as exc:
        raise ProblemException(
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code=ErrorCode.INVALID_CURSOR,
            detail="Invalid timestamp cursor format.",
        ) from exc
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def parse_reply_ref(raw: dict[str, Any] | None) -> ReplyRef | None:
    if not isinstance(raw, dict):
        return None
    try:
        return ReplyRef.model_validate(raw)
    except Exception:
        return None


def to_public_message(doc: dict[str, Any]) -> MessagePublic:
    msg_type = cast(Literal["text", "image", "video", "audio", "call"], str(doc["type"]))
    raw_media = doc.get("media")
    media = MediaPayload(**raw_media) if isinstance(raw_media, dict) else None
    raw_call = doc.get("call_meta")
    call_meta = CallMeta(**raw_call) if isinstance(raw_call, dict) else None
    raw_reply = doc.get("reply_to")
    reply_to = ReplyRef(**raw_reply) if isinstance(raw_reply, dict) else None
    raw_reactions = doc.get("reactions")
    reactions = (
        {str(k): str(v) for k, v in raw_reactions.items()}
        if isinstance(raw_reactions, dict)
        else {}
    )
    return MessagePublic(
        message_id=str(doc["message_id"]),
        client_id=str(doc["client_id"]),
        room_code=str(doc["room_code"]),
        sender_id=str(doc["sender_id"]),
        sender_name=str(doc["sender_name"]),
        type=msg_type,
        text=str(doc["text"]) if doc.get("text") is not None else None,
        encrypted=bool(doc.get("encrypted", False)),
        enc_iv=str(doc["enc_iv"]) if doc.get("enc_iv") else None,
        key_epoch=int(doc.get("key_epoch", 0)),
        reply_to=reply_to,
        reactions=reactions,
        media=media,
        call_meta=call_meta,
        created_at=ensure_utc(doc["created_at"]) or utcnow(),
        delivered_at=ensure_utc(doc.get("delivered_at")),
        seen_at=ensure_utc(doc.get("seen_at")),
    )
