"""Device lock password setup, Argon2 verify, and full wipe-on-reset security tests."""

from io import BytesIO

from fastapi.testclient import TestClient
from PIL import Image

from app.core.security import DEVICE_COOKIE_NAME, room_cookie_name
from tests.conftest import FakeDatabase, FakeMediaStorage


def _png_bytes() -> bytes:
    buf = BytesIO()
    Image.new("RGB", (8, 8), color=(99, 102, 241)).save(buf, format="PNG")
    return buf.getvalue()


def test_lock_setup_verify_and_wrong_password(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env

    status_before = client.get("/api/v1/lock/status")
    assert status_before.status_code == 200
    assert status_before.json()["has_password"] is False

    setup_res = client.post("/api/v1/lock/setup", json={"password": "my-secret-pin"})
    assert setup_res.status_code == 201
    assert setup_res.json()["has_password"] is True
    assert DEVICE_COOKIE_NAME in setup_res.cookies
    assert "httponly" in setup_res.headers.get("set-cookie", "").lower()

    status_after = client.get("/api/v1/lock/status")
    assert status_after.status_code == 200
    assert status_after.json()["has_password"] is True

    dup_res = client.post("/api/v1/lock/setup", json={"password": "another-pin"})
    assert dup_res.status_code == 409
    assert dup_res.json()["error_code"] == "LOCK_ALREADY_SET"

    ok_res = client.post("/api/v1/lock/verify", json={"password": "my-secret-pin"})
    assert ok_res.status_code == 200
    assert ok_res.json()["unlocked"] is True

    bad_res = client.post("/api/v1/lock/verify", json={"password": "wrong-pin"})
    assert bad_res.status_code == 401
    assert bad_res.json()["error_code"] == "INVALID_PASSWORD"


def test_reset_password_wipes_owned_rooms_messages_and_blocks_old_cookies(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, storage = test_env

    # Device A sets password, creates a room, sends a photo.
    setup_a = client.post("/api/v1/lock/setup", json={"password": "old-password"})
    assert setup_a.status_code == 201
    device_a_cookie = setup_a.cookies[DEVICE_COOKIE_NAME]

    room_a = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    assert room_a.status_code == 201
    code_a = room_a.json()["room_code"]
    room_a_cookie = room_a.cookies[room_cookie_name(code_a)]

    upload_res = client.post(
        f"/api/v1/rooms/{code_a}/media",
        data={"client_id": "img-wipe-1"},
        files={"file": ("p.png", _png_bytes(), "image/png")},
    )
    assert upload_res.status_code == 201
    assert len(storage.saved) == 1

    # Reset even if room cookie were stripped (tracked via device_id!).
    client.cookies.clear()
    client.cookies.set(DEVICE_COOKIE_NAME, device_a_cookie)
    reset_res = client.post("/api/v1/lock/reset", json={"password": "new-password"})
    assert reset_res.status_code == 200
    body = reset_res.json()
    assert body["has_password"] is True
    assert body["deleted_rooms"] == 1
    assert body["deleted_messages"] == 1

    # Old password no longer works; new password works.
    assert client.post("/api/v1/lock/verify", json={"password": "old-password"}).status_code == 401
    assert client.post("/api/v1/lock/verify", json={"password": "new-password"}).status_code == 200

    # Old room cookie and invite link are permanently dead (404).
    client.cookies.clear()
    client.cookies.set(room_cookie_name(code_a), room_a_cookie)
    assert client.get(f"/api/v1/rooms/{code_a}").status_code == 404
    assert client.get(f"/api/v1/rooms/{code_a}/messages").status_code == 404
