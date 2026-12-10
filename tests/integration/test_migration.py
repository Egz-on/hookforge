"""Integration test: `alembic upgrade head` builds the full auth schema.

Runs the real migration against a throwaway database (not create_all), then
inspects it — this is the only test that exercises the Alembic migration itself.
"""

from __future__ import annotations

import asyncio
import os
from pathlib import Path
from uuid import uuid4

import asyncpg
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import inspect
from sqlalchemy.ext.asyncio import create_async_engine

from infrastructure.config.settings import get_settings

pytestmark = pytest.mark.integration

_ALEMBIC_INI = Path(__file__).resolve().parents[2] / "alembic.ini"


async def _admin_connect(db) -> asyncpg.Connection:
    return await asyncpg.connect(
        host=db.host,
        port=db.port,
        user=db.user,
        password=db.password,
        database=db.name,
    )


async def test_migration_creates_tables_and_indexes() -> None:
    db = get_settings().database
    scratch = f"hf_migration_test_{uuid4().hex[:8]}"

    admin = await _admin_connect(db)
    await admin.execute(f'CREATE DATABASE "{scratch}"')  # outside a transaction
    await admin.close()

    scratch_url = (
        f"postgresql+asyncpg://{db.user}:{db.password}@{db.host}:{db.port}/{scratch}"
    )
    try:
        # env.py calls asyncio.run(), which cannot nest in the test's running loop,
        # so drive alembic in a worker thread. ALEMBIC_DATABASE_URL points it at
        # the scratch DB without mutating Settings.
        os.environ["ALEMBIC_DATABASE_URL"] = scratch_url
        try:
            await asyncio.to_thread(command.upgrade, Config(str(_ALEMBIC_INI)), "head")
        finally:
            os.environ.pop("ALEMBIC_DATABASE_URL", None)

        engine = create_async_engine(scratch_url)
        try:
            async with engine.connect() as conn:
                tables = await conn.run_sync(
                    lambda c: set(inspect(c).get_table_names())
                )
                assert {"users", "workspaces", "api_keys"} <= tables
                # Phase 3 — the webhook-engine tables
                assert {
                    "endpoints",
                    "endpoint_subscriptions",
                    "webhook_messages",
                    "message_deliveries",
                    "delivery_attempts",
                } <= tables
                # Phase 4 — the dashboard/analytics tables
                assert {
                    "alert_rules",
                    "alert_notifications",
                    "replay_jobs",
                    "delivery_stats_daily",
                } <= tables

                # The rollup upsert conflict target must exist AND be unique.
                stats_indexes = await conn.run_sync(
                    lambda c: {
                        ix["name"]: ix
                        for ix in inspect(c).get_indexes("delivery_stats_daily")
                    }
                )
                uniques = await conn.run_sync(
                    lambda c: {
                        uc["name"]
                        for uc in inspect(c).get_unique_constraints(
                            "delivery_stats_daily"
                        )
                    }
                )
                assert (
                    "uq_delivery_stats_daily_ws_endpoint_date" in uniques
                    or stats_indexes.get(
                        "uq_delivery_stats_daily_ws_endpoint_date", {}
                    ).get("unique")
                )
                assert "ix_delivery_stats_daily_workspace_date" in stats_indexes

                notif_indexes = await conn.run_sync(
                    lambda c: {
                        ix["name"]
                        for ix in inspect(c).get_indexes("alert_notifications")
                    }
                )
                assert "ix_alert_notifications_rule_sent" in notif_indexes

                # Support indexes on the Phase-3 tables the live window scans.
                attempt_support = await conn.run_sync(
                    lambda c: {
                        ix["name"] for ix in inspect(c).get_indexes("delivery_attempts")
                    }
                )
                assert "ix_delivery_attempts_status_attempted" in attempt_support

                user_indexes = await conn.run_sync(
                    lambda c: {ix["name"] for ix in inspect(c).get_indexes("users")}
                )
                assert "ix_users_email" in user_indexes

                key_indexes = await conn.run_sync(
                    lambda c: {ix["name"] for ix in inspect(c).get_indexes("api_keys")}
                )
                assert {
                    "ix_api_keys_key_hash",
                    "ix_api_keys_workspace_id",
                } <= key_indexes

                message_indexes = await conn.run_sync(
                    lambda c: {
                        ix["name"]: ix
                        for ix in inspect(c).get_indexes("webhook_messages")
                    }
                )
                # The idempotency backstop must exist AND be unique.
                assert message_indexes["ix_webhook_messages_workspace_idempotency"][
                    "unique"
                ]

                delivery_indexes = await conn.run_sync(
                    lambda c: {
                        ix["name"]
                        for ix in inspect(c).get_indexes("message_deliveries")
                    }
                )
                assert "ix_message_deliveries_pending_retry" in delivery_indexes

                attempt_indexes = await conn.run_sync(
                    lambda c: {
                        ix["name"] for ix in inspect(c).get_indexes("delivery_attempts")
                    }
                )
                assert "ix_delivery_attempts_delivery_attempt" in attempt_indexes
        finally:
            await engine.dispose()
    finally:
        admin = await _admin_connect(db)
        await admin.execute(f'DROP DATABASE IF EXISTS "{scratch}" WITH (FORCE)')
        await admin.close()
