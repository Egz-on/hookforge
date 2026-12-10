"""Integration tests for the live-stream pub/sub — real Redis.

The producer (RedisDeliveryEventPublisher) and consumer (RedisDeliverySubscriber)
run in different processes in production; here they share a Redis to prove the
round-trip and, critically, the per-workspace channel isolation: a subscriber only
ever receives its own workspace's events.
"""

from __future__ import annotations

import asyncio
import json
from uuid import uuid4

import pytest
import redis.asyncio as aioredis

from application.dtos.analytics_dtos import DeliveryStatusEvent
from infrastructure.realtime.redis_delivery_event_publisher import (
    RedisDeliveryEventPublisher,
)
from infrastructure.realtime.redis_delivery_subscriber import RedisDeliverySubscriber

pytestmark = pytest.mark.integration


async def _first_event(
    subscriber: RedisDeliverySubscriber, timeout: float = 2.0
) -> str:
    """Await the first data message, or fail the test on timeout."""
    return await asyncio.wait_for(anext(subscriber.events()), timeout)


class TestDeliveryStreamRoundTrip:
    async def test_subscriber_receives_published_event(
        self, redis_client: aioredis.Redis
    ) -> None:
        workspace_id = uuid4()
        endpoint_id = uuid4()
        subscriber = RedisDeliverySubscriber(redis_client, workspace_id)
        await subscriber.subscribe()
        # Redis registers the SUBSCRIBE asynchronously; a beat avoids racing PUBLISH.
        await asyncio.sleep(0.1)

        try:
            await RedisDeliveryEventPublisher(redis_client).publish(
                workspace_id,
                DeliveryStatusEvent(
                    delivery_id=uuid4(),
                    endpoint_id=endpoint_id,
                    status="success",
                    latency_ms=120,
                ),
            )
            payload = json.loads(await _first_event(subscriber))
            assert payload["status"] == "success"
            assert payload["endpoint_id"] == str(endpoint_id)
            assert payload["latency_ms"] == 120
        finally:
            await subscriber.close()

    async def test_cross_workspace_subscriber_receives_nothing(
        self, redis_client: aioredis.Redis
    ) -> None:
        ws_a, ws_b = uuid4(), uuid4()
        subscriber_b = RedisDeliverySubscriber(redis_client, ws_b)
        await subscriber_b.subscribe()
        await asyncio.sleep(0.1)

        try:
            # Publish to A only; B is subscribed to a different channel.
            await RedisDeliveryEventPublisher(redis_client).publish(
                ws_a,
                DeliveryStatusEvent(
                    delivery_id=uuid4(),
                    endpoint_id=uuid4(),
                    status="failed",
                    latency_ms=None,
                    error="http_500",
                ),
            )
            with pytest.raises(asyncio.TimeoutError):
                await _first_event(subscriber_b, timeout=0.5)
        finally:
            await subscriber_b.close()
