"""Health endpoint and X-Request-ID middleware tests."""

from fastapi.testclient import TestClient

from tests.conftest import FakeDatabase, FakeMediaStorage


def test_health_endpoint(test_env: tuple[TestClient, FakeDatabase, FakeMediaStorage]) -> None:
    client, _, _ = test_env
    res = client.get("/api/v1/health")
    assert res.status_code == 200
    assert res.headers.get("X-Request-ID")
    body = res.json()
    assert body["status"] == "ok"
    assert body["database"] == "Chatapp"
    assert body["storage"] == "s3"
