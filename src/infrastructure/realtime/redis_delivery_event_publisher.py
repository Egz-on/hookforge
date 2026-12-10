"""Redis pub/sub adapter for `DeliveryEventPublisher` (the live-stream producer).

Publishes each delivery outcome as a JSON string to ``ws:deliveries:{workspace_id}``;
the API side subscribes and forwards it to that workspace's WebSocket clients. A
plain ``PUBLISH`` needs no dedicated connection (unlike ``SUBSCRIBE``), so this
reuses the shared client.

Best-effort by contract: a Redis error degrades the *stream*, never the *delivery*
— so every transport error is swallowed (the port promises `publish` never raises).
"""

from __future__ import annotations

import json
import logging
from uuid import UUID

import redis.asyncio as redis
from redis.exceptions import RedisError

from application.dtos.analytics_dtos import DeliveryStatusEvent
from application.ports.delivery_event_publisher import DeliveryEventPublisher

_logger = logging.getLogger(__name__)

_CHANNEL_PREFIX = "ws:deliveries:"


class RedisDeliveryEventPublisher(DeliveryEventPublisher):
    def __init__(self, client: redis.Redis) -> None:
        self._client = client

    async def publish(self, workspace_id: UUID, event: DeliveryStatusEvent) -> None:
        channel = f"{_CHANNEL_PREFIX}{workspace_id}"
        payload = json.dumps(
            {
                "delivery_id": str(event.delivery_id),
                "endpoint_id": str(event.endpoint_id),
                "status": event.status,
                "latency_ms": event.latency_ms,
                "error": event.error,
            }
        )
        try:
            await self._client.publish(channel, payload)
        except RedisError:
            # At-most-once: a subscriber that is offline now simply misses this
            # event, and a Redis hiccup here must not fail the (already-committed)
            # delivery — REST history/analytics reconstruct anything the tail drops.
            _logger.warning("live-stream publish to %s failed", channel, exc_info=True)
