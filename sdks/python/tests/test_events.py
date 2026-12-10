"""events.send: result shape, duplicate flag, idempotency-key body wiring."""

import json

import httpx
import respx

from hookforge import Hookforge

SEND = "http://localhost:8000/api/v1/events/send"


@respx.mock
def test_send_returns_result():
    respx.post(SEND).mock(
        return_value=httpx.Response(
            202,
            json={"message_id": "m1", "delivery_ids": ["d1", "d2"], "duplicate": False},
        )
    )
    result = Hookforge(api_key="k").events.send("order.created", {"a": 1})
    assert result.message_id == "m1"
    assert result.delivery_ids == ["d1", "d2"]
    assert result.duplicate is False


@respx.mock
def test_send_surfaces_duplicate_on_200():
    respx.post(SEND).mock(
        return_value=httpx.Response(
            200, json={"message_id": "m1", "delivery_ids": ["d1"], "duplicate": True}
        )
    )
    result = Hookforge(api_key="k").events.send(
        "order.created", {"a": 1}, idempotency_key="k1"
    )
    assert result.duplicate is True


@respx.mock
def test_idempotency_key_included_in_body():
    route = respx.post(SEND).mock(
        return_value=httpx.Response(
            202, json={"message_id": "m", "delivery_ids": [], "duplicate": False}
        )
    )
    Hookforge(api_key="k").events.send("t", {"x": 1}, idempotency_key="key-1")
    body = json.loads(route.calls.last.request.content)
    assert body == {"event_type": "t", "payload": {"x": 1}, "idempotency_key": "key-1"}


@respx.mock
def test_no_idempotency_key_omitted_from_body():
    route = respx.post(SEND).mock(
        return_value=httpx.Response(
            202, json={"message_id": "m", "delivery_ids": [], "duplicate": False}
        )
    )
    Hookforge(api_key="k").events.send("t", {"x": 1})
    body = json.loads(route.calls.last.request.content)
    assert "idempotency_key" not in body
