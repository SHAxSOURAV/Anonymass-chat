"""WebSocket cookie auth, Origin check, messaging, idempotency, typing, and history tests."""

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.core.security import room_cookie_name
from tests.conftest import FakeDatabase, FakeMediaStorage


def test_ws_chat_ack_dedup_typing_and_pagination(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env
    res_a = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    code = res_a.json()["room_code"]
    cookie_a = res_a.cookies[room_cookie_name(code)]

    res_b = client.post(f"/api/v1/rooms/{code}/join", json={"display_name": "Maya"})
    cookie_b = res_b.cookies[room_cookie_name(code)]
    cname = room_cookie_name(code)

    with (
        client.websocket_connect(f"/ws/{code}", headers={"Cookie": f"{cname}={cookie_a}"}) as ws_a,
        client.websocket_connect(f"/ws/{code}", headers={"Cookie": f"{cname}={cookie_b}"}) as ws_b,
    ):
        snap_a = ws_a.receive_json()
        assert snap_a["type"] == "room.snapshot"
        snap_b = ws_b.receive_json()
        assert snap_b["type"] == "room.snapshot"
        assert snap_b["partner"]["is_online"] is True

        pres_a = ws_a.receive_json()
        assert pres_a["type"] == "presence.update"

        ws_a.send_json({"type": "typing.update", "is_typing": True})
        typing_ev = ws_b.receive_json()
        assert typing_ev["type"] == "typing.update"
        assert typing_ev["is_typing"] is True

        ws_a.send_json({"type": "message.send", "client_id": "cli-1", "text": "Hey Maya"})
        msg_a = ws_a.receive_json()
        ev_b1 = ws_b.receive_json()
        ev_b2 = ws_b.receive_json()
        assert msg_a["type"] == "message.new"
        assert msg_a["message"]["delivered_at"] is not None
        assert msg_a["message"]["seen_at"] is None
        assert {ev_b1["type"], ev_b2["type"]} == {"message.new", "typing.update"}
        ack_a = ws_a.receive_json()
        assert ack_a["type"] == "message.ack"
        assert ack_a["client_id"] == "cli-1"
        assert ack_a["delivered_at"] is not None

        # Partner marks message as seen -> sender receives message.receipt.
        ws_b.send_json({"type": "message.seen"})
        receipt_a = ws_a.receive_json()
        assert receipt_a["type"] == "message.receipt"
        assert receipt_a["status"] == "seen"
        assert receipt_a["timestamp"]

        ws_a.send_json({"type": "message.send", "client_id": "cli-1", "text": "Hey Maya"})
        dup_ack = ws_a.receive_json()
        assert dup_ack["type"] == "message.ack"
        assert dup_ack["client_id"] == "cli-1"

    hist = client.get(f"/api/v1/rooms/{code}/messages", cookies={cname: cookie_a})
    assert hist.status_code == 200
    saved = hist.json()["messages"][0]
    assert saved["text"] == "Hey Maya"
    assert saved["delivered_at"] is not None
    assert saved["seen_at"] is not None


def test_ws_rejects_evil_origin(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env
    res_a = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    code = res_a.json()["room_code"]
    cookie_a = res_a.cookies[room_cookie_name(code)]
    cname = room_cookie_name(code)

    try:
        with client.websocket_connect(
            f"/ws/{code}",
            headers={"Origin": "https://evil.example", "Cookie": f"{cname}={cookie_a}"},
        ) as ws:
            ws.receive_json()
    except WebSocketDisconnect as exc:
        assert exc.code == 1008
    else:
        raise AssertionError("Expected WebSocketDisconnect(1008) for forbidden origin")
