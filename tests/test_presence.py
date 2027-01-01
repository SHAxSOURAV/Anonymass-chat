"""Presence lifecycle, multi-socket safety, visibility, and heartbeat tests."""

from fastapi.testclient import TestClient

from app.core.security import room_cookie_name
from tests.conftest import FakeDatabase, FakeMediaStorage


def test_multi_socket_stays_online_and_visibility_updates(
    test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage],
) -> None:
    client, _, _ = test_env
    res_a = client.post("/api/v1/rooms", json={"display_name": "Alex"})
    code = res_a.json()["room_code"]
    cname = room_cookie_name(code)
    cookie_a = res_a.cookies[cname]

    res_b = client.post(f"/api/v1/rooms/{code}/join", json={"display_name": "Maya"})
    cookie_b = res_b.cookies[cname]

    with client.websocket_connect(f"/ws/{code}", headers={"Cookie": f"{cname}={cookie_b}"}) as ws_b:
        ws_b.receive_json()
        with client.websocket_connect(
            f"/ws/{code}", headers={"Cookie": f"{cname}={cookie_a}"}
        ) as ws_a1:
            ws_a1.receive_json()
            ev1 = ws_b.receive_json()
            assert ev1["type"] == "presence.update"
            assert ev1["participant"]["is_online"] is True

            with client.websocket_connect(
                f"/ws/{code}", headers={"Cookie": f"{cname}={cookie_a}"}
            ) as ws_a2:
                ws_a2.receive_json()
                ws_b.receive_json()
                ws_a2.send_json({"type": "ping", "ts": 12345})
                pong = ws_a2.receive_json()
                assert pong["type"] == "pong"
                assert pong["ts"] == 12345

            ws_a1.send_json({"type": "presence.visibility", "is_visible": False})
            vis_ev = ws_b.receive_json()
            assert vis_ev["type"] == "presence.update"
            assert vis_ev["participant"]["is_online"] is True
            assert vis_ev["participant"]["is_visible"] is False

        off_ev = ws_b.receive_json()
        assert off_ev["type"] == "presence.update"
        assert off_ev["participant"]["is_online"] is False
        assert off_ev["participant"]["is_visible"] is False
