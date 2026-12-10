"""Integration tests for the Phase 6 ops surface — health/readiness + request-id.

`/readyz` touches Postgres + Redis, so it needs the real lifespan (TestClient runs it);
`/health` and the request-id middleware need neither and go through the async client.
"""

from __future__ import annotations

import pytest
from httpx import AsyncClient
from starlette.testclient import TestClient

from presentation.api.main import app

pytestmark = pytest.mark.integration


def test_health_is_static_liveness() -> None:
    with TestClient(app) as tc:
        r = tc.get("/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}


def test_readyz_is_ready_when_db_and_redis_are_up() -> None:
    # TestClient runs the real lifespan -> app.state.db / redis point at the live services.
    with TestClient(app) as tc:
        r = tc.get("/readyz")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "ready"
    assert body["checks"] == {"database": "ok", "redis": "ok"}


async def test_request_id_is_minted_and_echoed(client: AsyncClient) -> None:
    r = await client.get("/health")
    assert r.status_code == 200
    assert r.headers.get("x-request-id")  # a fresh id was assigned


async def test_inbound_request_id_is_honoured(client: AsyncClient) -> None:
    r = await client.get("/health", headers={"X-Request-Id": "trace-abc-123"})
    assert r.headers.get("x-request-id") == "trace-abc-123"


def test_readyz_is_503_when_a_dependency_is_down(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with TestClient(app) as tc:

        class _BrokenRedis:
            async def ping(self) -> None:
                raise ConnectionError("redis down")

        # lifespan (run by TestClient) set app.state.redis — break its client.
        monkeypatch.setattr(app.state.redis, "get_client", lambda: _BrokenRedis())
        r = tc.get("/readyz")

    assert r.status_code == 503, r.text
    body = r.json()
    assert body["status"] == "unavailable"
    assert body["checks"]["redis"] == "unavailable"
    assert body["checks"]["database"] == "ok"  # DB still reachable


async def test_all_six_metric_series_are_exposed(client: AsyncClient) -> None:
    # All six Phase-6 series share one registry, so the API's /metrics lists every one
    # (with its HELP/TYPE header) even before a worker has recorded a sample — the
    # worker-origin series are declared alongside the API's own.
    r = await client.get("/metrics")
    assert r.status_code == 200
    body = r.text
    for name in (
        "api_requests_total",
        "webhook_deliveries_total",
        "webhook_delivery_duration_seconds",
        "webhook_retries_total",
        "webhook_dead_letter_total",
        "active_endpoints_count",
    ):
        assert name in body, name
    # Never a workspace_id label anywhere in the exposition (§K).
    assert "workspace_id" not in body


def test_metrics_labels_use_route_templates_not_concrete_ids() -> None:
    concrete = "3fa85f64-5717-4562-b3fc-2c963f66afa6"
    with TestClient(app) as tc:
        # A workspace-scoped route (401 without auth, but still ROUTED -> templated
        # path label). This is the case the §K no-tenant-label property is about.
        tc.get(f"/api/v1/workspaces/{concrete}/members")
        r = tc.get("/metrics")

    assert r.status_code == 200
    text = r.text
    # A real labelled sample exists (not just the HELP/TYPE header lines).
    assert "api_requests_total{" in text
    # The `path` label is the ROUTE TEMPLATE (contains the `{workspace_id}` placeholder)
    # and the concrete workspace UUID is NEVER emitted as a label value — a cardinality
    # bomb + cross-tenant leak (§K). Both halves matter: a regression that labelled by
    # the concrete path would drop the `{workspace_id}` marker AND surface the UUID.
    assert "{workspace_id}" in text
    assert concrete not in text
