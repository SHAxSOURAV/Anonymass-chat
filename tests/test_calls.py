"""Tests for Cloudflare TURN ICE endpoint, WS signaling relay, and call log messages."""

from fastapi.testclient import TestClient

from app.core.security import room_cookie_name
from tests.conftest import FakeDatabase, FakeMediaStorage


def test_call_ice_requires_auth_and_returns_stun_fallback(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env
    res_a = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    code = res_a.json()["room_code"]
    cookie_a = res_a.cookies[room_cookie_name(code)]

    # Unauthenticated denied.
    client.cookies.clear()
    assert client.post(f"/api/v1/rooms/{code}/call/ice").status_code == 401

    # Authenticated returns ICE config (STUN fallback when keys absent in test settings).
    res = client.post(
        f"/api/v1/rooms/{code}/call/ice",
        cookies={room_cookie_name(code): cookie_a},
    )
    assert res.status_code == 200
    body = res.json()
    assert len(body["ice_servers"]) >= 1
    assert "stun:stun.cloudflare.com:3478" in body["ice_servers"][0]["urls"]


def test_call_delivery_false_when_partner_offline(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env
    res_a = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    code = res_a.json()["room_code"]
    cookie_a = res_a.cookies[room_cookie_name(code)]

    with client.websocket_connect(
        f"/ws/{code}", cookies={room_cookie_name(code): cookie_a}
    ) as ws_a:
        _ = ws_a.receive_json()  # snapshot
        ws_a.send_json({"type": "call.invite", "call_id": "call-solo", "mode": "audio"})
        deliv = ws_a.receive_json()
        assert deliv == {"type": "call.delivery", "call_id": "call-solo", "delivered": False}


def test_call_ws_signaling_and_call_summary_log(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env
    res_a = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    code = res_a.json()["room_code"]
    cookie_a = res_a.cookies[room_cookie_name(code)]

    client.cookies.clear()
    res_b = client.post(f"/api/v1/rooms/{code}/join", json={"display_name": "Maya"})
    cookie_b = res_b.cookies[room_cookie_name(code)]

    ck_a = {room_cookie_name(code): cookie_a}
    ck_b = {room_cookie_name(code): cookie_b}
    with (
        client.websocket_connect(f"/ws/{code}", cookies=ck_a) as ws_a,
        client.websocket_connect(f"/ws/{code}", cookies=ck_b) as ws_b,
    ):
        _ = ws_a.receive_json()  # snapshot
        _ = ws_b.receive_json()  # snapshot
        _ = ws_a.receive_json()  # partner presence

        ws_a.send_json({"type": "call.invite", "call_id": "call-1", "mode": "video"})
        inv = ws_b.receive_json()
        assert inv["type"] == "call.invite"
        assert inv["call_id"] == "call-1"
        assert inv["mode"] == "video"

        deliv = ws_a.receive_json()
        assert deliv == {"type": "call.delivery", "call_id": "call-1", "delivered": True}

        ws_b.send_json({"type": "call.ringing", "call_id": "call-1"})
        ring = ws_a.receive_json()
        assert ring["type"] == "call.ringing"
        assert ring["call_id"] == "call-1"

        ws_b.send_json({"type": "call.accept", "call_id": "call-1"})
        acc = ws_a.receive_json()
        assert acc["type"] == "call.accept"

        ws_a.send_json(
            {
                "type": "call.end",
                "call_id": "call-1",
                "mode": "video",
                "log_status": "ended",
                "duration_seconds": 42,
                "caller_id": res_a.json()["participant_id"],
                "caller_name": "Alex",
            }
        )
        end_b = ws_b.receive_json()
        assert end_b["type"] == "call.end"
        log_b = ws_b.receive_json()
        assert log_b["type"] == "message.new"
        assert log_b["message"]["type"] == "call"
        assert log_b["message"]["call_meta"] == {
            "mode": "video",
            "status": "ended",
            "duration_seconds": 42,
        }
