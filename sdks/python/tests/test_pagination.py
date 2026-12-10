"""Pagination: walk limit/offset, stop on a short page; client-side status guard."""

import httpx
import pytest
import respx

from hookforge import Hookforge

DELIVERIES = "http://localhost:8000/api/v1/deliveries"


def _delivery(i):
    return {
        "id": str(i),
        "webhook_message_id": "m",
        "endpoint_id": "e",
        "status": "success",
        "attempt_count": 1,
        "next_retry_at": None,
        "completed_at": None,
        "last_http_status": 200,
        "last_latency_ms": 10,
    }


@respx.mock
def test_list_walks_pages_and_stops_on_short_page():
    route = respx.get(DELIVERIES).mock(
        side_effect=[
            httpx.Response(200, json=[_delivery(1), _delivery(2)]),
            httpx.Response(200, json=[_delivery(3)]),  # short -> stop
        ]
    )
    items = list(Hookforge(api_key="k").deliveries.list(limit=2))
    assert [d.id for d in items] == ["1", "2", "3"]
    assert route.call_count == 2


@respx.mock
def test_list_stops_on_empty_first_page():
    route = respx.get(DELIVERIES).mock(return_value=httpx.Response(200, json=[]))
    assert list(Hookforge(api_key="k").deliveries.list(limit=2)) == []
    assert route.call_count == 1


@respx.mock
def test_offsets_advance_across_pages():
    route = respx.get(DELIVERIES).mock(
        side_effect=[
            httpx.Response(200, json=[_delivery(1), _delivery(2)]),
            httpx.Response(200, json=[]),
        ]
    )
    list(Hookforge(api_key="k").deliveries.list(limit=2))
    assert route.calls[0].request.url.params["offset"] == "0"
    assert route.calls[1].request.url.params["offset"] == "2"


def test_invalid_status_is_client_side_error():
    hf = Hookforge(api_key="k")
    with pytest.raises(ValueError):
        list(hf.deliveries.list(status="failed"))
    with pytest.raises(ValueError):
        hf.deliveries.page(status="failed")
