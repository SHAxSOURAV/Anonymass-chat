"""Tests for replies, reactions, E2EE metadata, audio multipart, and R2 storage endpoint."""

from fastapi.testclient import TestClient

from app.core.security import room_cookie_name
from app.features.media.multipart_schemas import MediaMultipartInitRequest
from app.features.media.s3_multipart import resolve_extension
from tests.conftest import FakeDatabase, FakeMediaStorage


def test_reply_reaction_and_e2ee_fields_over_ws(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env
    create_res = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    creator = create_res.json()
    code = creator["room_code"]
    cookie_a = create_res.cookies[room_cookie_name(code)]

    join_res = client.post(f"/api/v1/rooms/{code}/join", json={"display_name": "Maya"})
    guest = join_res.json()
    cookie_b = join_res.cookies[room_cookie_name(code)]

    ck_a = {room_cookie_name(code): cookie_a}
    with client.websocket_connect(f"/ws/{code}", cookies=ck_a) as ws_a:
        _ = ws_a.receive_json()  # snapshot
        ws_a.send_json(
            {
                "type": "message.send",
                "client_id": "e2e-1",
                "text": "Y2lwaGVydGV4dA==",
                "encrypted": True,
                "enc_iv": "aXZfMTJfYnl0ZXM=",
            }
        )
        msg_event = ws_a.receive_json()
        assert msg_event["type"] == "message.new"
        msg = msg_event["message"]
        assert msg["encrypted"] is True
        assert msg["enc_iv"] == "aXZfMTJfYnl0ZXM="
        _ = ws_a.receive_json()  # ack

        # Send reply referencing e2e-1.
        ws_a.send_json(
            {
                "type": "message.send",
                "client_id": "e2e-2",
                "text": "reply!",
                "reply_to": {
                    "message_id": msg["message_id"],
                    "sender_id": creator["participant_id"],
                    "sender_name": "Alex",
                    "type": "text",
                    "preview": "prev",
                },
            }
        )
        reply_event = ws_a.receive_json()
        assert reply_event["message"]["reply_to"]["message_id"] == msg["message_id"]
        _ = ws_a.receive_json()  # ack

    ck_b = {room_cookie_name(code): cookie_b}
    with client.websocket_connect(f"/ws/{code}", cookies=ck_b) as ws_b:
        _ = ws_b.receive_json()  # snapshot
        ws_b.send_json(
            {
                "type": "message.reaction",
                "message_id": msg["message_id"],
                "reaction": "love",
            }
        )
        react_ev = ws_b.receive_json()
        assert react_ev == {
            "type": "message.reaction",
            "message_id": msg["message_id"],
            "participant_id": guest["participant_id"],
            "reaction": "love",
        }
        # Toggle off reaction.
        ws_b.send_json(
            {
                "type": "message.reaction",
                "message_id": msg["message_id"],
                "reaction": None,
            }
        )
        unset_ev = ws_b.receive_json()
        assert unset_ev["reaction"] is None

    hist = client.get(
        f"/api/v1/rooms/{code}/messages",
        cookies={room_cookie_name(code): cookie_a},
    ).json()
    target = next(m for m in hist["messages"] if m["client_id"] == "e2e-1")
    assert target["reactions"] == {}


def test_audio_mime_and_storage_endpoint(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    assert resolve_extension("audio", "audio/webm; codecs=opus") == ("audio/webm", "webm")
    assert resolve_extension("audio", "audio/mp4") == ("audio/mp4", "m4a")
    init = MediaMultipartInitRequest(
        client_id="aud-1",
        media_type="audio",
        mime_type="audio/webm",
        size_bytes=2048,
        duration_seconds=12.5,
    )
    assert init.media_type == "audio"

    client, _, _ = test_env
    room_res = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    code = room_res.json()["room_code"]
    cookie = room_res.cookies[room_cookie_name(code)]

    # Unauthenticated request denied.
    client.cookies.clear()
    assert client.get(f"/api/v1/rooms/{code}/storage").status_code == 401

    res = client.get(
        f"/api/v1/rooms/{code}/storage",
        cookies={room_cookie_name(code): cookie},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["room_bytes"] == 0
    assert body["room_media_count"] == 0
    assert body["free_limit_bytes"] == 10 * 1024 * 1024 * 1024
