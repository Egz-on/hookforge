"""Integration test: the Phase 6 migration builds the 3 tables AND backfills owners.

Steps through Alembic against a throwaway database: upgrade to the pre-Phase-6 head,
seed a user + workspace, then upgrade to head and assert the owner->member backfill
ran (faza6 §In-depth D) and the new constraints/indexes exist. The backfill is the
step that keeps every existing user from being locked out when the membership-verified
auth path ships, so it gets a dedicated test.
"""

from __future__ import annotations

import asyncio
import os
from datetime import UTC, datetime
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
_PRE_PHASE6_HEAD = "52fc24d6df2e"


async def _admin_connect(db) -> asyncpg.Connection:
    return await asyncpg.connect(
        host=db.host, port=db.port, user=db.user, password=db.password, database=db.name
    )


def _alembic(scratch_url: str, action, target: str) -> None:
    """Run one Alembic command (command.upgrade / command.downgrade) at `target`."""
    os.environ["ALEMBIC_DATABASE_URL"] = scratch_url
    try:
        action(Config(str(_ALEMBIC_INI)), target)
    finally:
        os.environ.pop("ALEMBIC_DATABASE_URL", None)


async def test_migration_creates_tables_indexes_and_backfills_owner_members() -> None:
    db = get_settings().database
    scratch = f"hf_phase6_migration_{uuid4().hex[:8]}"

    admin = await _admin_connect(db)
    await admin.execute(f'CREATE DATABASE "{scratch}"')
    await admin.close()

    scratch_url = (
        f"postgresql+asyncpg://{db.user}:{db.password}@{db.host}:{db.port}/{scratch}"
    )
    raw_url = f"postgresql://{db.user}:{db.password}@{db.host}:{db.port}/{scratch}"
    user_id, workspace_id = uuid4(), uuid4()
    try:
        # 1. Migrate to the pre-Phase-6 head, then seed a user + workspace so there is
        #    something for the backfill to act on.
        await asyncio.to_thread(
            _alembic, scratch_url, command.upgrade, _PRE_PHASE6_HEAD
        )

        seed = await asyncpg.connect(dsn=raw_url)
        try:
            now = datetime.now(UTC)
            await seed.execute(
                "INSERT INTO users (id, email, password_hash, is_active, created_at) "
                "VALUES ($1, $2, $3, true, $4)",
                user_id,
                "owner@example.com",
                "hash",
                now,
            )
            await seed.execute(
                "INSERT INTO workspaces (id, name, owner_id, created_at) "
                "VALUES ($1, $2, $3, $4)",
                workspace_id,
                "Acme",
                user_id,
                now,
            )
        finally:
            await seed.close()

        # 2. Apply Phase 6 — creates the 3 tables and runs the backfill.
        await asyncio.to_thread(_alembic, scratch_url, command.upgrade, "head")

        # 3a. The backfill inserted exactly one owner membership for the workspace.
        check = await asyncpg.connect(dsn=raw_url)
        try:
            rows = await check.fetch(
                "SELECT workspace_id, user_id, role FROM workspace_members"
            )
            assert len(rows) == 1
            assert rows[0]["workspace_id"] == workspace_id
            assert rows[0]["user_id"] == user_id
            assert rows[0]["role"] == "owner"
        finally:
            await check.close()

        # 3b. The schema: tables, the composite PK, and the key constraints/indexes.
        engine = create_async_engine(scratch_url)
        try:
            async with engine.connect() as conn:
                tables = await conn.run_sync(
                    lambda c: set(inspect(c).get_table_names())
                )
                assert {"workspace_members", "invitations", "audit_logs"} <= tables

                member_pk = await conn.run_sync(
                    lambda c: inspect(c).get_pk_constraint("workspace_members")
                )
                assert set(member_pk["constrained_columns"]) == {
                    "workspace_id",
                    "user_id",
                }

                member_indexes = await conn.run_sync(
                    lambda c: {
                        ix["name"] for ix in inspect(c).get_indexes("workspace_members")
                    }
                )
                assert "ix_workspace_members_user_id" in member_indexes

                # invitations.token_hash is the sole uniqueness (erd.md §5).
                inv_indexes = await conn.run_sync(
                    lambda c: {
                        ix["name"]: ix for ix in inspect(c).get_indexes("invitations")
                    }
                )
                assert inv_indexes["ix_invitations_token_hash"]["unique"]

                audit_indexes = await conn.run_sync(
                    lambda c: {
                        ix["name"] for ix in inspect(c).get_indexes("audit_logs")
                    }
                )
                assert "ix_audit_logs_workspace_created" in audit_indexes
        finally:
            await engine.dispose()

        # 4. Downgrade drops the three tables cleanly (runs the migration's downgrade()).
        await asyncio.to_thread(
            _alembic, scratch_url, command.downgrade, _PRE_PHASE6_HEAD
        )
        engine = create_async_engine(scratch_url)
        try:
            async with engine.connect() as conn:
                tables = await conn.run_sync(
                    lambda c: set(inspect(c).get_table_names())
                )
                assert not ({"workspace_members", "invitations", "audit_logs"} & tables)
        finally:
            await engine.dispose()
    finally:
        admin = await _admin_connect(db)
        await admin.execute(f'DROP DATABASE IF EXISTS "{scratch}" WITH (FORCE)')
        await admin.close()
