from collections.abc import Iterator
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from backend.app.db.mongo import DatabaseHealth, get_database_health
from backend.app.main import app


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        try:
            yield test_client
        finally:
            app.dependency_overrides.clear()


def test_health_reports_database_available(client: TestClient) -> None:
    app.dependency_overrides[get_database_health] = lambda: DatabaseHealth(
        status="ok",
        detail="MongoDB connection is available",
    )

    response = client.get("/api/v1/health")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["database"]["status"] == "ok"
    assert body["service"] == "driveguard-api"
    checked_at = datetime.fromisoformat(body["checked_at"].replace("Z", "+00:00"))
    assert checked_at.utcoffset() == timezone.utc.utcoffset(checked_at)


def test_health_reports_database_unavailable_as_degraded(client: TestClient) -> None:
    app.dependency_overrides[get_database_health] = lambda: DatabaseHealth(
        status="unavailable",
        detail="MongoDB ping failed",
    )

    response = client.get("/api/v1/health")

    assert response.status_code == 503
    assert response.json()["status"] == "degraded"
    assert response.json()["database"]["status"] == "unavailable"
