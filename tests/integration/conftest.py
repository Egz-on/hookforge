"""Integration fixtures — real Postgres + Redis.

Database: the suite owns its own database (`<DB_NAME>_test`), recreated and
migrated to head once per session, with `Settings` repointed at it for the whole
session. It never builds a schema in the dev database — see `test_database` for
what that used to cost.

Isolation: each test runs inside one outer transaction on a single connection
that is rolled back at teardown. The app's per-request sessions join that
transaction via savepoints (`join_transaction_mode="create_savepoint"`), so even
though the request boundary commits, nothing is persisted past the test.

Requires the services to be up (see docker/docker-compose.yml). Deselect with
`-m 'not integration'`.
"""

from __future__ import annotations

import asyncio
import os
from collections.abc import AsyncGenerator, Callable, Generator
from pathlib import Path

import asyncpg
import pytest
import pytest_asyncio
import redis.asyncio as aioredis
from alembic import command
from alembic.config import Config
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import (
    AsyncConnection,
    AsyncEngine,
    AsyncSession,
    create_async_engine,
)

from application.ports.host_resolver import HostResolver
from application.services.webhook_url_guard import WebhookUrlGuard
from infrastructure.config.settings import get_settings
from presentation.api.main import app
from presentation.dependencies.db import get_db_session
from presentation.dependencies.providers import get_webhook_url_guard
from presentation.dependencies.redis import get_redis

_settings = get_settings()
_TEST_REDIS_DB = 15  # separate logical DB so tests never touch app data
# The suite owns `<dev>_test` outright. The dev database is only ever connected to as
# the admin entry point for the CREATE/DROP below — never migrated, never written.
_DEV_DB_NAME = _settings.database.name
_TEST_DB_NAME = f"{_DEV_DB_NAME}_test"
_ALEMBIC_INI = Path(__file__).resolve().parents[2] / "alembic.ini"


class _NoDnsResolver(HostResolver):
    async def resolve(self, host: str) -> list[str]:
        return []


def _permissive_url_guard() -> WebhookUrlGuard:
    """A SSRF guard that allows everything (allow_private_targets=True) — no real DNS."""
    return WebhookUrlGuard(_NoDnsResolver(), allow_private_targets=True)


async def _recreate_test_database() -> None:
    db = _settings.database
    admin = await asyncpg.connect(
        host=db.host,
        port=db.port,
        user=db.user,
        password=db.password,
        database=_DEV_DB_NAME,
    )
    try:
        # Always from scratch — a database left behind by an older revision would
        # otherwise be tested against silently. FORCE (PG 13+) evicts connections a
        # crashed previous run left open, which would block the DROP.
        await admin.execute(f'DROP DATABASE IF EXISTS "{_TEST_DB_NAME}" WITH (FORCE)')
        await admin.execute(f'CREATE DATABASE "{_TEST_DB_NAME}"')  # outside a txn
    finally:
        await admin.close()


@pytest.fixture(scope="session", autouse=True)
def test_database() -> Generator[str]:
    """Point the whole integration session at its own migrated database.

    Why a database of its own: the fixtures used to build the schema with
    `Base.metadata.create_all` against the dev database. That bypasses Alembic, so
    `alembic_version` was never written — a later `alembic upgrade head` restarted
    from base and died on `relation "users" already exists`. The same failure hits
    the `migrate` service in docker/docker-compose.yml, which blocks app/worker/beat
    through `service_completed_successfully`.

    Why it repoints Settings and not just `db_engine`: not every test reaches the
    database through a fixture. The WebSocket tests drive `TestClient(app)`, whose
    real lifespan builds a `Database()` straight from Settings (main.py), and the
    Celery tasks do the same via `session_scope`. Repointing `Settings` is what keeps
    those paths off the dev database — without it they silently read and write it.

    Why autouse: those same tests never request `db_engine`, so a lazily-triggered
    fixture would leave whichever test ran first pointed at the dev database.

    Why `alembic upgrade head` rather than `create_all`: the suite then runs against
    the schema a deploy actually produces, so model/migration drift fails here
    instead of on deploy.

    Why this fixture is sync while everything around it is async: a session-scoped
    async fixture would run in a session-scoped event loop while each test gets its
    own, and an asyncpg connection cannot cross loops. Staying synchronous confines
    every connection to the `asyncio.run` that opened it, and lets `command.upgrade`
    be called directly — there is no running loop for its internal `asyncio.run` to
    nest inside, which is why test_migration.py needs `asyncio.to_thread` and this
    does not.

    The database is left in place at teardown: the next session recreates it anyway,
    and keeping it makes a failed run inspectable.
    """
    asyncio.run(_recreate_test_database())

    db = _settings.database
    original_name, original_url = db.name, db.database_url
    db.name = _TEST_DB_NAME
    # A `DATABASE_URL` in the environment wins over `name` in `db.url`, which would
    # send the whole suite back to the dev database without a word.
    db.database_url = None
    url = db.url

    # Explicit rather than leaning on the repointing above: if that ever moves or
    # breaks, the migration must not quietly land on the dev database instead.
    os.environ["ALEMBIC_DATABASE_URL"] = url
    try:
        command.upgrade(Config(str(_ALEMBIC_INI)), "head")
    finally:
        os.environ.pop("ALEMBIC_DATABASE_URL", None)

    yield url

    db.name, db.database_url = original_name, original_url


@pytest_asyncio.fixture
async def db_engine(test_database: str) -> AsyncGenerator[AsyncEngine]:
    engine = create_async_engine(test_database)
    yield engine
    await engine.dispose()


@pytest_asyncio.fixture
async def db_connection(db_engine: AsyncEngine) -> AsyncGenerator[AsyncConnection]:
    async with db_engine.connect() as conn:
        transaction = await conn.begin()
        try:
            yield conn
        finally:
            await transaction.rollback()  # undo everything the test wrote


@pytest_asyncio.fixture
async def db_session(db_connection: AsyncConnection) -> AsyncGenerator[AsyncSession]:
    session = AsyncSession(
        bind=db_connection,
        expire_on_commit=False,
        join_transaction_mode="create_savepoint",
    )
    try:
        yield session
    finally:
        await session.close()


@pytest_asyncio.fixture
async def redis_client() -> AsyncGenerator[aioredis.Redis]:
    client = aioredis.Redis(
        host=_settings.redis.host,
        port=_settings.redis.port,
        db=_TEST_REDIS_DB,
        decode_responses=True,
    )
    await client.flushdb()
    try:
        yield client
    finally:
        await client.flushdb()
        await client.aclose()


@pytest_asyncio.fixture
async def client(
    db_connection: AsyncConnection, redis_client: aioredis.Redis
) -> AsyncGenerator[AsyncClient]:
    async def _override_db_session() -> AsyncGenerator[AsyncSession]:
        session = AsyncSession(
            bind=db_connection,
            expire_on_commit=False,
            join_transaction_mode="create_savepoint",
        )
        try:
            yield session
            await session.commit()  # savepoint release; outer txn still rolls back
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()

    def _override_redis() -> aioredis.Redis:
        return redis_client

    app.dependency_overrides[get_db_session] = _override_db_session
    app.dependency_overrides[get_redis] = _override_redis
    # Disable the SSRF guard for the general suite so endpoint registrations use no real
    # DNS (some fixtures use non-resolvable test hosts). SSRF-specific tests re-override
    # with a strict guard (see test_phase6_security).
    app.dependency_overrides[get_webhook_url_guard] = _permissive_url_guard
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as http_client:
        yield http_client
    app.dependency_overrides.clear()


@pytest.fixture
def set_login_rate_limit() -> Generator[Callable[[int], None]]:
    """Pin the login/register rate limit for a test (restored afterwards).

    Avoids coupling the rate-limit tests to the ambient `.env` value.

    Pins *both* keys the throttle checks. The per-account limit is the one a
    caller is asking for; the per-IP volume cap is raised alongside it so it can
    never be the constraint a test trips by accident — every request in the suite
    comes from the same ASGI client address, so a cap left at its production
    value would be a shared budget across everything one test does.
    """
    settings = get_settings()
    original = settings.ratelimit.login_max
    original_ip = settings.ratelimit.login_ip_max

    def _apply(value: int) -> None:
        settings.ratelimit.login_max = value
        # Comfortably clear of the account limit, so a test that expects a 429
        # gets it from the key it is actually exercising.
        settings.ratelimit.login_ip_max = max(value * 100, 10_000)

    yield _apply
    settings.ratelimit.login_max = original
    settings.ratelimit.login_ip_max = original_ip
