"""Async client parity: send, async pagination, retry, JWT-only replay guard."""

import httpx
import pytest
import respx

from hookforge import AsyncHookforge, AuthenticationRequiredError

BASE = "http://localhost:8000/api/v1"


def _delivery(i):
    return {
        "id": str(i),
        "webhook_message_id": "m",
        "endpoint_id": "e",
        "status": "pending",
        "attempt_count": 0,
        "next_retry_at": None,
        "completed_at": None,
        "last_http_status": None,
        "last_latency_ms": None,
    }


@respx.mock
async def test_async_send():
    respx.post(f"{BASE}/events/send").mock(
        return_value=httpx.Response(
            202, json={"message_id": "m", "delivery_ids": ["d"], "duplicate": False}
        )
    )
    async with AsyncHookforge(api_key="k") as hf:
        result = await hf.events.send("t", {"a": 1})
    assert result.message_id == "m"


@respx.mock
async def test_async_pagination():
    respx.get(f"{BASE}/deliveries").mock(
        side_effect=[
            httpx.Response(200, json=[_delivery(1), _delivery(2)]),
            httpx.Response(200, json=[_delivery(3)]),
        ]
    )
    async with AsyncHookforge(api_key="k") as hf:
        got = [d.id async for d in hf.deliveries.list(limit=2)]
    assert got == ["1", "2", "3"]


@respx.mock
async def test_async_5xx_retry(_fast_sleep):
    route = respx.get(f"{BASE}/endpoints").mock(
        side_effect=[
            httpx.Response(500, json={"detail": "x", "code": "internal_error"}),
            httpx.Response(200, json=[]),
        ]
    )
    async with AsyncHookforge(api_key="k") as hf:
        await hf.endpoints.list()
    assert route.call_count == 2
    assert len(_fast_sleep) == 1


async def test_async_replay_requires_jwt():
    async with AsyncHookforge(api_key="k") as hf:
        with pytest.raises(AuthenticationRequiredError):
            await hf.deliveries.replay("d1")
