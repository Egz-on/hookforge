"""Database and Redis connection holders.

These are plain resource holders — they create NO connections at import time.
The composition root (FastAPI `lifespan`) instantiates them at startup, stores
them on `app.state`, and disposes them on shutdown. Request-scoped access goes
through the presentation dependencies, not module-level globals.
"""

from __future__ import annotations

from collections.abc import AsyncGenerator, AsyncIterator
from contextlib import asynccontextmanager

import redis.asyncio as redis
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from infrastructure.config.settings import get_settings


class Database:
    """Async engine + session factory holder (one instance per process)."""

    def __init__(self, database_url: str | None = None) -> None:
        settings = get_settings()
        self._database_url = database_url or settings.database.url
        self._engine = create_async_engine(
            self._database_url,
            echo=settings.debug,
            future=True,
            pool_pre_ping=True,  # validate connections before use (avoids stale conns)
            # Explicit pool sizing so N pods x pool can't silently exhaust Postgres
            # max_connections; tune per replica count / PgBouncer (faza6 §I).
            pool_size=settings.database.pool_size,
            max_overflow=settings.database.max_overflow,
            pool_timeout=settings.database.pool_timeout,
            pool_recycle=settings.database.pool_recycle,
        )
        self._session_factory = async_sessionmaker(
            bind=self._engine,
            class_=AsyncSession,
            expire_on_commit=False,  # required for async: avoids implicit lazy reload
        )

    async def get_session(self) -> AsyncGenerator[AsyncSession]:
        """Yield a session, committing on success and rolling back on error.

        This is the single transaction boundary: repositories never commit.
        """
        async with self.session_scope() as session:
            yield session

    @asynccontextmanager
    async def session_scope(self) -> AsyncIterator[AsyncSession]:
        """Same commit/rollback semantics as `get_session`, usable outside the
        FastAPI DI machinery — Celery tasks own their transaction boundary the
        same way HTTP requests do."""
        async with self._session_factory() as session:
            try:
                yield session
                await session.commit()
            except Exception:
                await session.rollback()
                raise

    async def close(self) -> None:
        """Dispose the engine's connection pool (call on app shutdown)."""
        await self._engine.dispose()


class RedisConnection:
    """Lazy async Redis client holder (one instance per process)."""

    def __init__(self, redis_url: str | None = None) -> None:
        settings = get_settings()
        self._redis_url = redis_url or settings.redis.url
        self._socket_timeout = settings.redis.socket_timeout_seconds
        self._redis_client: redis.Redis | None = None
        self._subscriber_client: redis.Redis | None = None

    def get_client(self) -> redis.Redis:
        """Return the shared Redis client, creating it on first use."""
        if self._redis_client is None:
            self._redis_client = redis.from_url(
                self._redis_url,
                encoding="utf-8",
                decode_responses=True,  # return str, not bytes (consistent comparisons)
                # Bound every command (read + connect): a stalled Redis — e.g. a
                # worker's live-stream PUBLISH on a half-open connection — can't pin
                # its caller indefinitely. Safe for the fast ops on this client
                # (rate limits, refresh tokens, PUBLISH). The WS subscriber must NOT
                # let this read timeout tear down an idle stream, so it polls with a
                # short non-blocking read instead of a blocking listen() — see
                # RedisDeliverySubscriber.
                socket_timeout=self._socket_timeout,
                socket_connect_timeout=self._socket_timeout,
                max_connections=100,
            )
        return self._redis_client

    def get_subscriber_client(self) -> redis.Redis:
        """Dedicated pool: held subscriptions cannot drain authentication resources."""
        if self._subscriber_client is None:
            self._subscriber_client = redis.from_url(
                self._redis_url,
                encoding="utf-8",
                decode_responses=True,
                socket_timeout=self._socket_timeout,
                socket_connect_timeout=self._socket_timeout,
                max_connections=64,
            )
        return self._subscriber_client

    async def close(self) -> None:
        """Close the Redis connection (call on app shutdown)."""
        if self._redis_client is not None:
            await self._redis_client.aclose()
        if self._subscriber_client is not None:
            await self._subscriber_client.aclose()
