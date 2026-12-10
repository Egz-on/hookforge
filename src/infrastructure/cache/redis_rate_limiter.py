"""Redis adapter for the `RateLimiter` port — fixed-window counter.

The caller builds `key` (e.g. `login:{ip}`, `api:{workspace_id}`); this adapter
namespaces it under `rate:` -> final key `rate:{key}`.
"""

from __future__ import annotations

import redis.asyncio as redis

from application.dtos.auth_dtos import RateLimitResult
from application.ports.rate_limiter import RateLimiter


class RedisRateLimiter(RateLimiter):
    def __init__(self, client: redis.Redis) -> None:
        self._client = client

    async def check(self, key: str, limit: int, window_seconds: int) -> RateLimitResult:
        rk = f"rate:{key}"
        count = await self._client.incr(rk)
        ttl = await self._client.ttl(rk)  # -1 = no expiry, -2 = no key
        if ttl < 0:
            # Fresh key (count == 1) or a TTL lost to an INCR/EXPIRE crash:
            # (re)arm the window so a counter can never linger without expiry and
            # lock the key out forever. Still not atomic — a Lua script would be.
            await self._client.expire(rk, window_seconds)
            ttl = window_seconds
        return RateLimitResult(
            allowed=count <= limit,
            remaining=max(0, limit - count),
            retry_after=ttl,  # always >= 1, so a denied caller never gets 0
        )
