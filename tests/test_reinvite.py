"""Tests for single-use partner re-invite, same-identity restore, and history cutoff."""

import asyncio
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from app.core.security import ANON_COOKIE_NAME, room_cookie_name
from tests.conftest import FakeDatabase, FakeMediaStorage


def _insert_message(db: FakeDatabase, code: str, sender_id: str, cid: str, dt: datetime) -> None:
    asyncio.run(
        db["messages"].insert_one(
            {
                "message_id": cid,
                "client_id": cid,
                "room_id": code,
                "room_code": code,
                "sender_id": sender_id,
                "sender_name": "Alex",
                "type": "text",
                "text": f"msg-{cid}",
                "encrypted": False,
                "enc_iv": None,
                "key_epoch": 0,
                "reply_to": None,
                "reactions": {},
                "media": None,
                "created_at": dt,
                "delivered_at": None,
                "seen_at": None,
            }
        )
    )


def test_reinvite_same_partner_restores_history_and_different_partner_cut_off(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, db, _ = test_env

    # User A creates room with save_history=True.
    res_a = client.post(
        "/api/v1/rooms",
        json={"display_name": "Alex", "save_history": True, "password": "secret"},
    )
    assert res_a.status_code == 201
    creator = res_a.json()
    code = creator["room_code"]
    cookie_a = res_a.cookies[room_cookie_name(code)]
    assert ANON_COOKIE_NAME in res_a.cookies

    # User B joins with save_history=False.
    client.cookies.clear()
    res_b = client.post(
        f"/api/v1/rooms/{code}/join",
        json={"display_name": "Maya", "save_history": False},
    )
    assert res_b.status_code == 200
    guest_b = res_b.json()
    cookie_b = res_b.cookies[room_cookie_name(code)]
    anon_b = res_b.cookies[ANON_COOKIE_NAME]

    # User A sees partner.has_lock == False and no leaked hashes.
    client.cookies.clear()
    snap_a = client.get(
        f"/api/v1/rooms/{code}/session",
        cookies={room_cookie_name(code): cookie_a},
    ).json()
    assert snap_a["partner"]["has_lock"] is False
    assert "anon_id_hash" not in snap_a["partner"]
    assert "lock_hash" not in snap_a["partner"]

    # Insert an old message (5 min ago) before re-invite.
    room_doc = asyncio.run(db["rooms"].find_one({"room_code": code}))
    assert room_doc is not None
    old_dt = datetime.now(UTC) - timedelta(minutes=5)
    asyncio.run(
        db["messages"].insert_one(
            {
                "message_id": "old-1",
                "client_id": "old-1",
                "room_id": room_doc["_id"],
                "room_code": code,
                "sender_id": creator["participant_id"],
                "sender_name": "Alex",
                "type": "text",
                "text": "old secret",
                "encrypted": False,
                "enc_iv": None,
                "key_epoch": 0,
                "reply_to": None,
                "reactions": {},
                "media": None,
                "created_at": old_dt,
                "delivered_at": None,
                "seen_at": None,
            }
        )
    )

    # 1. Creator creates single-use reinvite -> SAME User B accepts (with anon_b).
    inv1 = client.post(
        f"/api/v1/rooms/{code}/reinvite",
        cookies={room_cookie_name(code): cookie_a},
    )
    assert inv1.status_code == 200
    tok1 = inv1.json()["token"]

    acc_b = client.post(
        f"/api/v1/rooms/{code}/reinvite/accept",
        cookies={ANON_COOKIE_NAME: anon_b},
        json={"token": tok1, "display_name": "Maya"},
    )
    assert acc_b.status_code == 200
    b_body = acc_b.json()
    assert b_body["matched_previous"] is True
    assert b_body["history_restored"] is True
    assert b_body["participant_id"] == guest_b["participant_id"]
    cookie_b2 = acc_b.cookies[room_cookie_name(code)]

    # Token is single-use.
    reuse = client.post(
        f"/api/v1/rooms/{code}/reinvite/accept",
        cookies={ANON_COOKIE_NAME: anon_b},
        json={"token": tok1, "display_name": "Again"},
    )
    assert reuse.status_code == 401

    # Same User B sees previous message.
    hist_b = client.get(
        f"/api/v1/rooms/{code}/messages",
        cookies={room_cookie_name(code): cookie_b2},
    ).json()
    assert len(hist_b["messages"]) == 1
    assert hist_b["messages"][0]["text"] == "old secret"

    # 2. Creator creates another reinvite -> DIFFERENT User C accepts (new anon cookie).
    inv2 = client.post(
        f"/api/v1/rooms/{code}/reinvite",
        cookies={room_cookie_name(code): cookie_a},
    )
    tok2 = inv2.json()["token"]

    client.cookies.clear()
    acc_c = client.post(
        f"/api/v1/rooms/{code}/reinvite/accept",
        json={"token": tok2, "display_name": "Sam"},
    )
    assert acc_c.status_code == 200
    c_body = acc_c.json()
    assert c_body["matched_previous"] is False
    assert c_body["history_restored"] is False
    assert c_body["participant_id"] != guest_b["participant_id"]
    cookie_c = acc_c.cookies[room_cookie_name(code)]

    # Old User B cookie is now revoked.
    old_b_check = client.get(
        f"/api/v1/rooms/{code}/messages",
        cookies={room_cookie_name(code): cookie_b},
    )
    assert old_b_check.status_code == 401

    # Different User C sees ZERO old messages server-side.
    hist_c = client.get(
        f"/api/v1/rooms/{code}/messages",
        cookies={room_cookie_name(code): cookie_c},
    ).json()
    assert hist_c["messages"] == []

    # Revoke test.
    inv3 = client.post(
        f"/api/v1/rooms/{code}/reinvite",
        cookies={room_cookie_name(code): cookie_a},
    )
    tok3 = inv3.json()["token"]
    del_res = client.delete(
        f"/api/v1/rooms/{code}/reinvite",
        cookies={room_cookie_name(code): cookie_a},
    )
    assert del_res.status_code == 200
    revoked_acc = client.post(
        f"/api/v1/rooms/{code}/reinvite/accept",
        json={"token": tok3, "display_name": "Late"},
    )
    assert revoked_acc.status_code == 401


def test_leave_history_flips_has_lock_and_preserves_reinvite_identity(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env
    res_a = client.post(
        "/api/v1/rooms",
        json={"display_name": "Alex", "save_history": True, "password": "secret"},
    )
    code = res_a.json()["room_code"]
    cookie_a = res_a.cookies[room_cookie_name(code)]

    client.cookies.clear()
    res_b = client.post(
        f"/api/v1/rooms/{code}/join",
        json={"display_name": "Maya", "save_history": True, "password": "maya"},
    )
    cookie_b = res_b.cookies[room_cookie_name(code)]
    anon_b = res_b.cookies[ANON_COOKIE_NAME]
    pid_b = res_b.json()["participant_id"]

    # Initially partner has_lock is True.
    snap1 = client.get(
        f"/api/v1/rooms/{code}/session",
        cookies={room_cookie_name(code): cookie_a},
    ).json()
    assert snap1["partner"]["has_lock"] is True

    # User B deletes conversation from history -> lock_hash cleared, anon_id_hash kept.
    leave = client.post(
        f"/api/v1/rooms/{code}/leave-history",
        cookies={room_cookie_name(code): cookie_b},
    )
    assert leave.status_code == 200
    assert leave.json() == {"left": True}

    snap2 = client.get(
        f"/api/v1/rooms/{code}/session",
        cookies={room_cookie_name(code): cookie_a},
    ).json()
    assert snap2["partner"]["has_lock"] is False

    # Re-inviting User B with their preserved anon cookie matches & restores history.
    inv = client.post(
        f"/api/v1/rooms/{code}/reinvite",
        cookies={room_cookie_name(code): cookie_a},
    ).json()
    acc = client.post(
        f"/api/v1/rooms/{code}/reinvite/accept",
        cookies={ANON_COOKIE_NAME: anon_b},
        json={"token": inv["token"], "display_name": "Maya"},
    )
    assert acc.status_code == 200
    assert acc.json()["matched_previous"] is True
    assert acc.json()["history_restored"] is True
    assert acc.json()["participant_id"] == pid_b


def test_multiple_reinvite_links_stay_valid_and_inviter_cannot_self_consume(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env
    res_a = client.post(
        "/api/v1/rooms",
        json={"display_name": "Alex", "save_history": True, "password": "secret"},
    )
    code = res_a.json()["room_code"]
    cookie_a = res_a.cookies[room_cookie_name(code)]
    anon_a = res_a.cookies[ANON_COOKIE_NAME]

    client.cookies.clear()
    res_b = client.post(
        f"/api/v1/rooms/{code}/join",
        json={"display_name": "Maya", "save_history": False},
    )
    anon_b = res_b.cookies[ANON_COOKIE_NAME]

    # Tapping UserPlus twice must NOT invalidate the first link.
    tok1 = client.post(
        f"/api/v1/rooms/{code}/reinvite", cookies={room_cookie_name(code): cookie_a}
    ).json()["token"]
    tok2 = client.post(
        f"/api/v1/rooms/{code}/reinvite", cookies={room_cookie_name(code): cookie_a}
    ).json()["token"]

    # Inviter opening their own link gets 400 and does NOT consume tokens.
    self_acc = client.post(
        f"/api/v1/rooms/{code}/reinvite/accept",
        cookies={ANON_COOKIE_NAME: anon_a},
        json={"token": tok1, "display_name": "Alex"},
    )
    assert self_acc.status_code == 400

    # Earlier link (tok1) still works for partner.
    acc = client.post(
        f"/api/v1/rooms/{code}/reinvite/accept",
        cookies={ANON_COOKIE_NAME: anon_b},
        json={"token": tok1, "display_name": "Maya"},
    )
    assert acc.status_code == 200
    assert acc.json()["matched_previous"] is True

    # Once accepted, ALL pending tokens (including tok2) are consumed.
    reuse2 = client.post(
        f"/api/v1/rooms/{code}/reinvite/accept",
        cookies={ANON_COOKIE_NAME: anon_b},
        json={"token": tok2, "display_name": "Maya"},
    )
    assert reuse2.status_code == 401
