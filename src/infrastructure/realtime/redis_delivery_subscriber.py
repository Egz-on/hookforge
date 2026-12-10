"""API-side Redis subscriber helper for the WebSocket live stream.

A connection in SUBSCRIBE mode can't run other commands, so this opens its OWN
pubsub object (separate from the request-scoped client used for rate limits /
refresh tokens). It subscribes to exactly one workspace's channel and yields the
decoded event JSON strings for the WS route to forward. `decode_responses=True` on
the shared client means messages arrive as `str` — no bytes juggling.

Lifecycle: `subscribe()` on connect, iterate `events()`, `close()` on disconnect.
Usable as an async context manager.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from types import TracebackType
from uuid import UUID

import redis.asyncio as redis

from infrastructure.realtime.channels import delivery_channel

# Poll cadence for the non-blocking read (see events()). Short enough that a client
# disconnect is noticed promptly; not tied to any Redis timeout.
_POLL_INTERVAL_SECONDS = 1.0


class RedisDeliverySubscriber:
    def __init__(self, client: redis.Redis, workspace_id: UUID) -> None:
        self._workspace_id = workspace_id
        self._pubsub = client.pubsub()

    async def subscribe(self) -> None:
        await self._pubsub.subscribe(delivery_channel(self._workspace_id))

    async def events(self) -> AsyncIterator[str]:
        """Yield each published event payload (a JSON string) as it arrives.

        Polls with `get_message` rather than blocking on `listen()`: the shared client
        is configured with a `socket_timeout`, and a blocking pubsub read inherits it —
        an idle channel would raise TimeoutError and tear the WebSocket down every few
        seconds. `get_message` uses a non-blocking readable-check, so an idle channel
        just yields nothing and loops; the socket stays up until the client leaves.
        """
        while True:
            message = await self._pubsub.get_message(
                ignore_subscribe_messages=True, timeout=_POLL_INTERVAL_SECONDS
            )
            # None = nothing readable this interval (idle) or a filtered control frame.
            if message is not None and message.get("type") == "message":
                yield message["data"]

    async def close(self) -> None:
        # Unsubscribe + release the dedicated pubsub connection back to the pool.
        await self._pubsub.aclose()

    async def __aenter__(self) -> RedisDeliverySubscriber:
        await self.subscribe()
        return self

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        await self.close()
