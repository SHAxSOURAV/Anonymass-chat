"""Room creation, HttpOnly JWT cookie auth, cross-room isolation, and 2-user cap tests."""

from fastapi.testclient import TestClient

from app.core.security import room_cookie_name
from tests.conftest import FakeDatabase, FakeMediaStorage


def test_create_join_cookie_isolation_and_third_user_blocked(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env

    create_res = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    assert create_res.status_code == 201
    creator = create_res.json()
    code = creator["room_code"]
    assert len(code) == 16
    assert code.isalnum()
    assert "session_token" not in creator
    assert creator["is_full"] is False
    assert creator["partner"] is None
    cookie_a = create_res.cookies.get(room_cookie_name(code))
    assert cookie_a is not None
    assert "httponly" in create_res.headers.get("set-cookie", "").lower()

    info_res = client.get(f"/api/v1/rooms/{code}")
    assert info_res.status_code == 200
    assert info_res.json()["participant_count"] == 1
    assert "participant_names" not in info_res.json()

    join_res = client.post(f"/api/v1/rooms/{code}/join", json={"display_name": "Maya"})
    assert join_res.status_code == 200
    guest = join_res.json()
    assert "session_token" not in guest
    assert guest["is_full"] is True
    assert guest["partner"]["display_name"] == "Alex"
    cookie_b = join_res.cookies.get(room_cookie_name(code))
    assert cookie_b is not None

    third_res = client.post(f"/api/v1/rooms/{code}/join", json={"display_name": "Intruder"})
    assert third_res.status_code == 409
    assert third_res.json()["error_code"] == "ROOM_FULL"

    # Session check works with A's HttpOnly cookie.
    client.cookies.clear()
    session_res = client.get(
        f"/api/v1/rooms/{code}/session",
        cookies={room_cookie_name(code): cookie_a},
    )
    assert session_res.status_code == 200
    assert session_res.json()["partner"]["display_name"] == "Maya"

    # Invalid/tampered cookie is rejected.
    bad_res = client.get(
        f"/api/v1/rooms/{code}/session",
        cookies={room_cookie_name(code): "tampered.jwt.value"},
    )
    assert bad_res.status_code == 401
    assert bad_res.json()["error_code"] == "INVALID_SESSION"

    # Cross-room replay: Room A's cookie cannot access Room B's messages.
    room2_res = client.post("/api/v1/rooms", json={"display_name": "Sam"})
    code2 = room2_res.json()["room_code"]
    client.cookies.clear()
    cross_res = client.get(
        f"/api/v1/rooms/{code2}/messages",
        cookies={room_cookie_name(code2): cookie_a},
    )
    assert cross_res.status_code == 401
    assert cross_res.json()["error_code"] == "INVALID_SESSION"


def test_unknown_room_returns_404(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env
    res = client.get("/api/v1/rooms/NOPE9999NOPE9999")
    assert res.status_code == 404
    assert res.json()["error_code"] == "ROOM_NOT_FOUND"


def test_per_room_password_unlock_and_wipe_reset(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env
    res = client.post(
        "/api/v1/rooms",
        json={"display_name": "Alex", "save_history": True, "password": "secret"},
    )
    assert res.status_code == 201
    room = res.json()
    code = room["room_code"]
    assert room["has_lock"] is True
    assert "lock_hash" not in room

    # Guest joins without saving history -> no lock required for guest.
    join_res = client.post(
        f"/api/v1/rooms/{code}/join",
        json={"display_name": "Maya", "save_history": False},
    )
    assert join_res.status_code == 200
    assert join_res.json()["has_lock"] is False

    # Creator unlocks with password; wrong password fails with 401.
    cookie_a = res.cookies[room_cookie_name(code)]
    client.cookies.clear()
    client.cookies.set(room_cookie_name(code), cookie_a)
    assert client.post(f"/api/v1/rooms/{code}/unlock", json={"password": "nope"}).status_code == 401
    assert (
        client.post(f"/api/v1/rooms/{code}/unlock", json={"password": "secret"}).status_code == 200
    )

    # Forgot password -> reset permanently wipes the room & blocks old cookie.
    wipe_res = client.post(f"/api/v1/rooms/{code}/reset")
    assert wipe_res.status_code == 200
    assert wipe_res.json()["deleted"] is True
    assert client.get(f"/api/v1/rooms/{code}").status_code == 404


def test_unread_counts_scoped_to_valid_cookies(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    import asyncio
    from datetime import UTC, datetime

    client, db, _ = test_env
    create_res = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    creator = create_res.json()
    code = creator["room_code"]
    cookie_a = create_res.cookies[room_cookie_name(code)]

    join_res = client.post(f"/api/v1/rooms/{code}/join", json={"display_name": "Maya"})
    guest = join_res.json()
    cookie_b = join_res.cookies[room_cookie_name(code)]

    now = datetime.now(UTC)
    for idx in range(2):
        asyncio.run(
            db["messages"].insert_one(
                {
                    "message_id": f"m{idx}",
                    "client_id": f"c{idx}",
                    "room_id": code,
                    "room_code": code,
                    "sender_id": creator["participant_id"],
                    "sender_name": "Alex",
                    "type": "text",
                    "text": f"hi {idx}",
                    "media": None,
                    "created_at": now,
                    "delivered_at": None,
                    "seen_at": None,
                }
            )
        )

    # Creator sees 0 unread for their own messages.
    client.cookies.clear()
    res_a = client.get(
        f"/api/v1/rooms/unread?codes={code}",
        cookies={room_cookie_name(code): cookie_a},
    )
    assert res_a.status_code == 200
    assert res_a.json() == {"total_unread": 0, "counts": {code: 0}}

    # Guest sees 2 unread messages.
    res_b = client.get(
        f"/api/v1/rooms/unread?codes={code}",
        cookies={room_cookie_name(code): cookie_b},
    )
    assert res_b.status_code == 200
    assert res_b.json() == {"total_unread": 2, "counts": {code: 2}}

    # Tampered cookie returns 0 with zero leakage.
    res_bad = client.get(
        f"/api/v1/rooms/unread?codes={code}",
        cookies={room_cookie_name(code): "invalid.jwt.token"},
    )
    assert res_bad.status_code == 200
    assert res_bad.json() == {"total_unread": 0, "counts": {}}

    # Once marked seen, guest unread drops to 0.
    asyncio.run(
        db["messages"].update_many(
            {"room_code": code, "sender_id": {"$ne": guest["participant_id"]}},
            {"$set": {"seen_at": now}},
        )
    )
    res_after = client.get(
        f"/api/v1/rooms/unread?codes={code}",
        cookies={room_cookie_name(code): cookie_b},
    )
    assert res_after.status_code == 200
    assert res_after.json() == {"total_unread": 0, "counts": {code: 0}}
