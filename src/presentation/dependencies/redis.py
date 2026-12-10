"""Redis client dependency — the shared app-state client."""

from __future__ import annotations

import redis.asyncio as redis
from fastapi import Request

from infrastructure.database.connection import RedisConnection


def get_redis(request: Request) -> redis.Redis:
    """Return the process-wide Redis client held on app state."""
    connection: RedisConnection = request.app.state.redis
    return connection.get_client()
