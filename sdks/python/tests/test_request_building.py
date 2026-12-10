"""Request-building guards added in the SDK hardening pass:

- path params are URL-encoded so a crafted id can't rewrite the request target;
- datetime params/body fields must be timezone-aware (naive is rejected, not guessed);
- an injected ``http_client`` is respected — not closed, and the SDK-built client
  follows redirects so a 3xx isn't handed back as a bogus success.
"""

from datetime import datetime, timezone

import httpx
import pytest
import respx

from hookforge import AsyncHookforge, Hookforge

_DELIVERY = {
    "id": "d1",
    "webhook_message_id": "m1",
    "endpoint_id": "e1",
    "status": "success",
    "attempt_count": 1,
}


@respx.mock
def test_path_param_is_url_encoded():
    # A crafted id must be percent-encoded into a single segment, not a literal
    # "/deliveries/a/../b" that httpx would normalize into a different route.
    route = respx.get(url__regex=r".*/deliveries/.+").mock(
        return_value=httpx.Response(200, json=_DELIVERY)
    )
    with Hookforge(api_key="k") as hf:
        hf.deliveries.get("a/../b")
    url = str(route.calls.last.request.url)
    assert "a%2F..%2Fb" in url
    assert "/deliveries/a/../b" not in url


def test_deliveries_page_rejects_naive_datetime():
    with Hookforge(api_key="k") as hf:
        with pytest.raises(ValueError, match="timezone-aware"):
            hf.deliveries.page(since=datetime(2026, 1, 1, 12, 0))


@respx.mock
def test_deliveries_page_serializes_aware_datetime_with_offset():
    route = respx.get("http://localhost:8000/api/v1/deliveries").mock(
        return_value=httpx.Response(200, json=[])
    )
    since = datetime(2026, 1, 1, 12, 0, tzinfo=timezone.utc)
    with Hookforge(api_key="k") as hf:
        hf.deliveries.page(since=since)
    assert route.calls.last.request.url.params["since"] == "2026-01-01T12:00:00+00:00"


def test_api_key_create_rejects_naive_expires_at():
    # Same aware-only rule for a datetime BODY field, not just query params.
    with Hookforge(api_key="k") as hf:
        with pytest.raises(ValueError, match="timezone-aware"):
            hf.api_keys.create("ci", expires_at=datetime(2026, 7, 1, 12, 0))


def test_built_client_follows_redirects():
    with Hookforge(api_key="k") as hf:
        assert hf._transport._client.follow_redirects is True


def test_owned_client_is_closed_on_exit():
    hf = Hookforge(api_key="k")
    client = hf._transport._client
    hf.close()
    assert client.is_closed


def test_injected_client_is_not_closed_on_exit():
    injected = httpx.Client()
    with Hookforge(api_key="k", http_client=injected):
        pass
    assert not injected.is_closed
    injected.close()


async def test_injected_async_client_is_not_closed_on_exit():
    injected = httpx.AsyncClient()
    async with AsyncHookforge(api_key="k", http_client=injected):
        pass
    assert not injected.is_closed
    await injected.aclose()


@respx.mock
def test_jwt_workspace_selection_is_sent_on_http_requests():
    route = respx.get("http://localhost:8000/api/v1/endpoints").mock(
        return_value=httpx.Response(200, json=[])
    )
    with Hookforge(access_token="jwt", workspace_id="workspace-a") as hf:
        hf.endpoints.list()
    assert route.calls.last.request.headers["x-workspace-id"] == "workspace-a"
    assert route.calls.last.request.headers["authorization"] == "Bearer jwt"


@respx.mock
async def test_async_jwt_workspace_selection_is_sent_on_http_requests():
    route = respx.get("http://localhost:8000/api/v1/endpoints").mock(
        return_value=httpx.Response(200, json=[])
    )
    async with AsyncHookforge(access_token="jwt", workspace_id="workspace-b") as hf:
        await hf.endpoints.list()
    assert route.calls.last.request.headers["x-workspace-id"] == "workspace-b"


def test_websocket_workspace_selection_is_encoded():
    from urllib.parse import parse_qs, urlsplit
    from hookforge.realtime import _ws_url

    url = urlsplit(_ws_url("https://hooks.example.test/", "jwt&token", "w?x"))
    assert url.scheme == "wss"
    assert url.path == "/ws/deliveries"
    assert parse_qs(url.query) == {"token": ["jwt&token"], "workspace_id": ["w?x"]}
    assert "workspace_id" not in _ws_url("http://localhost:8000", "jwt")
