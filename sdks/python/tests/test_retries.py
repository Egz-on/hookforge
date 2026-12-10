"""Retry policy: idempotent-only, honor Retry-After, bounded, no blind POST retry."""

import httpx
import pytest
import respx

from hookforge import Hookforge, NotFoundError, ServerError

ENDPOINTS = "http://localhost:8000/api/v1/endpoints"
SEND = "http://localhost:8000/api/v1/events/send"

_500 = httpx.Response(500, json={"detail": "boom", "code": "internal_error"})
_OK_LIST = httpx.Response(200, json=[])
_ACCEPTED = httpx.Response(
    202, json={"message_id": "m", "delivery_ids": [], "duplicate": False}
)


@respx.mock
def test_5xx_retried_then_succeeds(_fast_sleep):
    route = respx.get(ENDPOINTS).mock(side_effect=[_500, _OK_LIST])
    assert Hookforge(api_key="k", max_retries=3).endpoints.list() == []
    assert route.call_count == 2
    assert len(_fast_sleep) == 1


@respx.mock
def test_429_honors_retry_after(_fast_sleep):
    throttled = httpx.Response(
        429, headers={"Retry-After": "0"}, json={"detail": "x", "code": "http_429"}
    )
    route = respx.get(ENDPOINTS).mock(side_effect=[throttled, _OK_LIST])
    Hookforge(api_key="k", max_retries=3).endpoints.list()
    assert route.call_count == 2
    assert _fast_sleep[0] == 0.0  # backoff came straight from Retry-After


@respx.mock
def test_transport_error_retried(_fast_sleep):
    state = {"n": 0}

    def effect(request):
        state["n"] += 1
        if state["n"] == 1:
            raise httpx.ConnectError("boom", request=request)
        return _OK_LIST

    route = respx.get(ENDPOINTS).mock(side_effect=effect)
    Hookforge(api_key="k", max_retries=3).endpoints.list()
    assert route.call_count == 2


@respx.mock
def test_4xx_not_retried(_fast_sleep):
    route = respx.get(ENDPOINTS).mock(
        return_value=httpx.Response(
            404, json={"detail": "x", "code": "EndpointNotFoundError"}
        )
    )
    with pytest.raises(NotFoundError):
        Hookforge(api_key="k", max_retries=3).endpoints.list()
    assert route.call_count == 1
    assert _fast_sleep == []


@respx.mock
def test_unkeyed_send_is_not_retried(_fast_sleep):
    route = respx.post(SEND).mock(return_value=_500)
    with pytest.raises(ServerError):
        Hookforge(api_key="k", max_retries=3).events.send("t", {"a": 1})
    assert route.call_count == 1  # POST without idempotency key -> never retried


@respx.mock
def test_keyed_send_is_retried(_fast_sleep):
    route = respx.post(SEND).mock(side_effect=[_500, _ACCEPTED])
    result = Hookforge(api_key="k", max_retries=3).events.send(
        "t", {"a": 1}, idempotency_key="k1"
    )
    assert route.call_count == 2
    assert result.message_id == "m"


@respx.mock
def test_retries_are_bounded(_fast_sleep):
    route = respx.get(ENDPOINTS).mock(return_value=_500)
    with pytest.raises(ServerError):
        Hookforge(api_key="k", max_retries=2).endpoints.list()
    assert route.call_count == 3  # 1 initial + 2 retries
    assert len(_fast_sleep) == 2
