from collections.abc import Iterator
from importlib.metadata import version

import pytest
from fastapi.testclient import TestClient

from quarry_processing.app import app, get_store
from quarry_processing.store import InMemoryObjectStore


@pytest.fixture
def store() -> InMemoryObjectStore:
    return InMemoryObjectStore()


@pytest.fixture
def client(store: InMemoryObjectStore) -> Iterator[TestClient]:
    # The override is in place before the app starts, so the lifespan
    # dependencies use the in-memory store and never read R2_* env vars.
    app.dependency_overrides[get_store] = lambda: store
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()


def test_health_without_key(client: TestClient) -> None:
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "tail_lib_version": version("tail-lib"),
        "polars_version": version("polars"),
    }


def test_health_with_key_reports_object_size(
    client: TestClient, store: InMemoryObjectStore
) -> None:
    store.put_bytes("raw/eodhd/AAPL.US/2026-12-14.json", b'{"close": 1}')

    response = client.get(
        "/health", params={"key": "raw/eodhd/AAPL.US/2026-12-14.json"}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["object"] == {"key": "raw/eodhd/AAPL.US/2026-12-14.json", "size": 12}


def test_health_with_missing_key_returns_404(client: TestClient) -> None:
    response = client.get("/health", params={"key": "raw/missing.json"})

    assert response.status_code == 404
    assert response.json() == {"error": "object_not_found", "key": "raw/missing.json"}


def test_health_rejects_empty_key(client: TestClient) -> None:
    response = client.get("/health", params={"key": ""})

    assert response.status_code == 422
