"""Media upload validation, isolated R2 key prefix, presigned URLs, and rollback tests."""

from io import BytesIO

from fastapi.testclient import TestClient
from PIL import Image

from app.core.security import room_cookie_name
from tests.conftest import FakeDatabase, FakeMediaStorage


def _make_png_bytes(width: int = 8, height: int = 8) -> bytes:
    buf = BytesIO()
    img = Image.new("RGB", (width, height), color=(99, 102, 241))
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_upload_valid_image_uses_chatapp_prefix_and_presigns(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, storage = test_env
    room_res = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    code = room_res.json()["room_code"]
    cookie = room_res.cookies[room_cookie_name(code)]

    res = client.post(
        f"/api/v1/rooms/{code}/media",
        cookies={room_cookie_name(code): cookie},
        data={"client_id": "img-1"},
        files={"file": ("photo.png", _make_png_bytes(16, 12), "image/png")},
    )
    assert res.status_code == 201
    msg = res.json()
    assert msg["type"] == "image"
    assert msg["media"]["storage_key"].startswith(f"chatapp/rooms/{code}/")
    assert "X-Amz-Signature=" in msg["media"]["url"]
    assert msg["media"]["width"] == 16
    assert msg["media"]["height"] == 12
    assert len(storage.saved) == 1


def test_reject_spoofed_image_file(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, storage = test_env
    room_res = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    code = room_res.json()["room_code"]
    cookie = room_res.cookies[room_cookie_name(code)]
    res = client.post(
        f"/api/v1/rooms/{code}/media",
        cookies={room_cookie_name(code): cookie},
        data={"client_id": "bad-1"},
        files={"file": ("evil.jpg", b"not-an-image", "image/jpeg")},
    )
    assert res.status_code == 400
    assert res.json()["error_code"] == "UNSUPPORTED_IMAGE_TYPE"
    assert len(storage.saved) == 0


def test_duplicate_client_id_cleans_up_uploaded_object(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, storage = test_env
    room_res = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    code = room_res.json()["room_code"]
    cookie = room_res.cookies[room_cookie_name(code)]
    png = _make_png_bytes()

    first = client.post(
        f"/api/v1/rooms/{code}/media",
        cookies={room_cookie_name(code): cookie},
        data={"client_id": "dup-img"},
        files={"file": ("a.png", png, "image/png")},
    )
    second = client.post(
        f"/api/v1/rooms/{code}/media",
        cookies={room_cookie_name(code): cookie},
        data={"client_id": "dup-img"},
        files={"file": ("b.png", png, "image/png")},
    )
    assert first.status_code == 201
    assert second.status_code == 201
    assert len(storage.deleted) == 1
    assert "download=1" in first.json()["media"]["download_url"]


def test_multipart_schemas_and_video_guards() -> None:
    import pytest
    from pydantic import ValidationError

    from app.core.errors import ProblemException
    from app.features.media.multipart_schemas import (
        MAX_MEDIA_BYTES,
        MAX_VIDEO_DURATION_SECONDS,
        MediaMultipartInitRequest,
    )
    from app.features.media.s3_multipart import assert_room_storage_key, resolve_extension

    # 3 GB / 3 hour video is accepted.
    ok = MediaMultipartInitRequest(
        client_id="vid-1",
        media_type="video",
        mime_type="video/mp4",
        size_bytes=MAX_MEDIA_BYTES,
        width=1920,
        height=1080,
        duration_seconds=MAX_VIDEO_DURATION_SECONDS,
    )
    assert ok.size_bytes == 3 * 1024 * 1024 * 1024

    # Over 3 GB or over 3 hours rejected.
    with pytest.raises(ValidationError):
        MediaMultipartInitRequest(
            client_id="vid-2",
            media_type="video",
            mime_type="video/mp4",
            size_bytes=MAX_MEDIA_BYTES + 1,
        )
    with pytest.raises(ValidationError):
        MediaMultipartInitRequest(
            client_id="vid-3",
            media_type="video",
            mime_type="video/mp4",
            size_bytes=1000,
            duration_seconds=MAX_VIDEO_DURATION_SECONDS + 1,
        )

    assert resolve_extension("video", "video/mp4; codecs=avc1") == ("video/mp4", "mp4")
    assert resolve_extension("image", "image/jpeg") == ("image/jpeg", "jpg")
    with pytest.raises(ProblemException):
        resolve_extension("video", "application/x-msdownload")

    assert_room_storage_key("ROOM1234", "chatapp/rooms/ROOM1234/abc.mp4")
    with pytest.raises(ProblemException):
        assert_room_storage_key("ROOM1234", "chatapp/rooms/OTHER999/abc.mp4")
    with pytest.raises(ProblemException):
        assert_room_storage_key("ROOM1234", "chatapp/rooms/ROOM1234/../secret.mp4")
