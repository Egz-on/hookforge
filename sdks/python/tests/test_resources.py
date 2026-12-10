"""Resource round-trips: secret-on-create, JWT-only replay guard, 204s, model parse."""

import httpx
import pytest
import respx

from hookforge import AuthenticationRequiredError, Hookforge

BASE = "http://localhost:8000/api/v1"


@respx.mock
def test_endpoint_create_returns_secret_and_parses_timestamp():
    respx.post(f"{BASE}/endpoints").mock(
        return_value=httpx.Response(
            201,
            json={
                "id": "e1",
                "url": "https://x.test/hook",
                "event_types": ["order.created"],
                "is_active": True,
                "failure_count": 0,
                "created_at": "2026-07-19T12:00:00+00:00",
                "secret": "whsec_abc",
            },
        )
    )
    endpoint = Hookforge(api_key="k").endpoints.create(
        "https://x.test/hook", ["order.created"]
    )
    assert endpoint.secret == "whsec_abc"
    assert endpoint.id == "e1"
    assert endpoint.created_at.year == 2026
    assert endpoint.created_at.tzinfo is not None


def test_replay_on_api_key_client_raises_before_network():
    # No respx routes registered: proving no request is attempted.
    with pytest.raises(AuthenticationRequiredError):
        Hookforge(api_key="k").deliveries.replay("d1")


@respx.mock
def test_replay_on_jwt_client_hits_network():
    route = respx.post(f"{BASE}/deliveries/d1/replay").mock(
        return_value=httpx.Response(
            202, json={"new_delivery_id": "nd", "replay_job_id": "rj"}
        )
    )
    result = Hookforge(access_token="jwt").deliveries.replay("d1")
    assert result.new_delivery_id == "nd"
    assert result.replay_job_id == "rj"
    assert route.called


@respx.mock
def test_delete_204_no_body():
    route = respx.delete(f"{BASE}/api-keys/ak1").mock(return_value=httpx.Response(204))
    Hookforge(api_key="k").api_keys.delete("ak1")
    assert route.called


@respx.mock
def test_login_parses_token_pair():
    respx.post(f"{BASE}/auth/login").mock(
        return_value=httpx.Response(
            200,
            json={
                "access_token": "a",
                "refresh_token": "r",
                "token_type": "bearer",
                "expires_in": 900,
            },
        )
    )
    tokens = Hookforge(api_key="k").auth.login("e@example.com", "pw")
    assert tokens.access_token == "a"
    assert tokens.expires_in == 900


@respx.mock
def test_analytics_overview_parses_optional_latency():
    respx.get(f"{BASE}/analytics/overview").mock(
        return_value=httpx.Response(
            200,
            json={
                "total_events": 10,
                "success_rate": 0.9,
                "p50_latency_ms": None,
                "p95_latency_ms": 120,
                "failed_last_24h": 1,
                "endpoints_active": 2,
                "endpoints_disabled": 0,
            },
        )
    )
    overview = Hookforge(api_key="k").analytics.overview()
    assert overview.total_events == 10
    assert overview.p50_latency_ms is None
    assert overview.p95_latency_ms == 120
