"""Tests for WebAuthn biometric room unlock endpoints."""

from fastapi.testclient import TestClient

from app.core.security import room_cookie_name
from tests.conftest import FakeDatabase, FakeMediaStorage


def test_webauthn_register_requires_saved_password_room(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env
    res = client.post("/api/v1/rooms", json={"display_name": "Alex", "save_history": False})
    code = res.json()["room_code"]
    cookie = res.cookies[room_cookie_name(code)]

    resp = client.post(
        f"/api/v1/rooms/{code}/webauthn/register/options",
        cookies={room_cookie_name(code): cookie},
        headers={"Origin": "https://chat.example.com"},
    )
    assert resp.status_code == 400


def test_webauthn_register_and_unlock_options_for_saved_room(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env
    res = client.post(
        "/api/v1/rooms",
        json={"display_name": "Alex", "save_history": True, "password": "secret"},
    )
    code = res.json()["room_code"]
    cookie = res.cookies[room_cookie_name(code)]
    ck = {room_cookie_name(code): cookie}

    # No passkey enrolled yet.
    unlock_opts = client.post(
        f"/api/v1/rooms/{code}/webauthn/unlock/options",
        cookies=ck,
        headers={"Origin": "https://chat.example.com"},
    )
    assert unlock_opts.status_code == 200
    assert unlock_opts.json() == {"has_passkey": False, "options": None}

    # Registration options return valid WebAuthn platform criteria.
    reg_opts = client.post(
        f"/api/v1/rooms/{code}/webauthn/register/options",
        cookies=ck,
        headers={"Origin": "https://chat.example.com"},
    )
    assert reg_opts.status_code == 200
    opts = reg_opts.json()["options"]
    assert opts["rp"]["id"] == "chat.example.com"
    assert opts["authenticatorSelection"]["authenticatorAttachment"] == "platform"
    assert opts["authenticatorSelection"]["userVerification"] == "required"

    # Remove endpoint clears cleanly.
    rem = client.delete(f"/api/v1/rooms/{code}/webauthn", cookies=ck)
    assert rem.status_code == 200
    assert rem.json() == {"removed": True}
