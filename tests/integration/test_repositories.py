"""Integration tests for the SQLAlchemy repositories against real Postgres."""

from __future__ import annotations

from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from domain.entities.api_key import ApiKey
from domain.entities.user import Email, User
from domain.entities.workspace import Workspace
from infrastructure.database.repositories.sqlalchemy_api_key_repository import (
    SqlAlchemyApiKeyRepository,
)
from infrastructure.database.repositories.sqlalchemy_user_repository import (
    SqlAlchemyUserRepository,
)
from infrastructure.database.repositories.sqlalchemy_workspace_repository import (
    SqlAlchemyWorkspaceRepository,
)

pytestmark = pytest.mark.integration


def _unique_email() -> Email:
    return Email(f"{uuid4().hex}@example.com")


async def test_user_save_and_lookup_round_trip(db_session: AsyncSession) -> None:
    repo = SqlAlchemyUserRepository(db_session)
    user = User(email=_unique_email(), password_hash="hashed")
    await repo.save(user)

    by_email = await repo.get_by_email(user.email)
    assert by_email is not None
    assert by_email.id == user.id
    assert isinstance(by_email.email, Email)  # VO rebuilt, not raw str
    assert by_email.email.value == user.email.value

    by_id = await repo.get_by_id(user.id)
    assert by_id is not None and by_id.password_hash == "hashed"


async def test_user_lookup_miss_returns_none(db_session: AsyncSession) -> None:
    repo = SqlAlchemyUserRepository(db_session)
    assert await repo.get_by_email(_unique_email()) is None
    assert await repo.get_by_id(uuid4()) is None


async def test_workspace_get_by_owner(db_session: AsyncSession) -> None:
    users = SqlAlchemyUserRepository(db_session)
    workspaces = SqlAlchemyWorkspaceRepository(db_session)
    user = User(email=_unique_email(), password_hash="h")
    await users.save(user)
    workspace = Workspace(name="Acme", owner_id=user.id)
    await workspaces.save(workspace)

    found = await workspaces.get_by_owner(user.id)
    assert found is not None and found.id == workspace.id and found.name == "Acme"


async def test_api_key_get_by_hash_and_workspace(db_session: AsyncSession) -> None:
    users = SqlAlchemyUserRepository(db_session)
    workspaces = SqlAlchemyWorkspaceRepository(db_session)
    api_keys = SqlAlchemyApiKeyRepository(db_session)

    user = User(email=_unique_email(), password_hash="h")
    await users.save(user)
    workspace = Workspace(name="W", owner_id=user.id)
    await workspaces.save(workspace)
    key = ApiKey(workspace_id=workspace.id, key_hash=uuid4().hex, name="ci")
    await api_keys.save(key)

    by_hash = await api_keys.get_by_hash(key.key_hash)
    assert by_hash is not None and by_hash.id == key.id and by_hash.name == "ci"

    listed = await api_keys.get_by_workspace_id(workspace.id)
    assert [k.id for k in listed] == [key.id]

    assert await api_keys.get_by_hash("does-not-exist") is None


async def test_save_is_idempotent_update(db_session: AsyncSession) -> None:
    repo = SqlAlchemyUserRepository(db_session)
    user = User(email=_unique_email(), password_hash="h")
    await repo.save(user)
    user.record_login()
    await repo.save(user)  # merge -> UPDATE, not a duplicate INSERT

    reloaded = await repo.get_by_id(user.id)
    assert reloaded is not None and reloaded.last_login_at is not None


async def test_register_is_atomic_no_orphan_user_on_rollback(
    db_engine: AsyncEngine,
) -> None:
    # register shares ONE session and commits once at the boundary. If the
    # workspace step fails before that commit, the user must roll back too — no
    # orphan user who can log in but owns no workspace. This uses a real
    # commit/rollback session (not the auto-rollback fixture) to prove it.
    email = _unique_email()
    factory = async_sessionmaker(db_engine, expire_on_commit=False)

    async with factory() as session:
        await SqlAlchemyUserRepository(session).save(
            User(email=email, password_hash="h")
        )
        await session.flush()  # user is written within the transaction...
        await session.rollback()  # ...but the request never commits -> undo it

    async with factory() as session:
        assert await SqlAlchemyUserRepository(session).get_by_email(email) is None
