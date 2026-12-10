"""Unit tests for RedisDeliveryEventPublisher — JSON envelope + best-effort contract.

No real Redis: the client is a stub, so these stay in the unit suite. The pub/sub
round-trip against a real Redis lands in the Phase 4 integration tests.
"""

from __future__ import annotations

import json
from uuid import uuid4

from redis.exceptions import ConnectionError as RedisConnectionError

from application.dtos.analytics_dtos import DeliveryStatusEvent
from infrastructure.realtime.redis_delivery_event_publisher import (
    RedisDeliveryEventPublisher,
)


class _RecordingClient:
    def __init__(self) -> None:
        self.published: list[tuple[str, str]] = []

    async def publish(self, channel: str, message: str) -> int:
        self.published.append((channel, message))
        return 1


class _BrokenClient:
    async def publish(self, channel: str, message: str) -> int:
        raise RedisConnectionError("redis down")


def _event() -> DeliveryStatusEvent:
    return DeliveryStatusEvent(
        delivery_id=uuid4(),
        endpoint_id=uuid4(),
        status="success",
        latency_ms=12,
        error=None,
    )


class TestRedisDeliveryEventPublisher:
    async def test_publishes_json_to_the_workspace_channel(self) -> None:
        client = _RecordingClient()
        publisher = RedisDeliveryEventPublisher(client)  # type: ignore[arg-type]
        workspace_id = uuid4()
        event = _event()

        await publisher.publish(workspace_id, event)

        (channel, payload) = client.published[0]
        assert channel == f"ws:deliveries:{workspace_id}"
        assert json.loads(payload) == {
            "delivery_id": str(event.delivery_id),
            "endpoint_id": str(event.endpoint_id),
            "status": "success",
            "latency_ms": 12,
            "error": None,
        }

    async def test_swallows_redis_errors(self) -> None:
        # Port contract: publish() NEVER raises — a Redis outage degrades the live
        # stream, never the (already-committed) delivery.
        publisher = RedisDeliveryEventPublisher(_BrokenClient())  # type: ignore[arg-type]

        await publisher.publish(uuid4(), _event())  # must not raise
