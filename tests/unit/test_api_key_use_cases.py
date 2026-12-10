"""Unit tests for ApiKeyUseCases orchestration (fake repo + real generator)."""

from __future__ import annotations

import hashlib
from dataclasses import fields
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from application.dtos.auth_dtos import ApiKeyView, AuthContext, CreateApiKeyResult
from domain.exceptions.domain_exceptions import (
    ApiKeyNotFoundError,
    ApiKeyInactiveError,
    InsufficientRoleError,
    NotAMemberError,
)
from domain.entities.workspace import Workspace
from domain.entities.workspace_member import Role, WorkspaceMember


@pytest.fixture
def create_key(api_key_use_cases, workspace_repo, workspace_member_repo):
    async def create(workspace_id, name, expires_at=None):
        workspace = await workspace_repo.get_by_id(workspace_id)
        if workspace is None:
            workspace = Workspace(name="test", owner_id=uuid4(), id=workspace_id)
            await workspace_repo.save(workspace)
            await workspace_member_repo.save(
                WorkspaceMember(workspace_id, workspace.owner_id, Role.OWNER)
            )
        context = AuthContext(workspace_id, workspace.owner_id, "jwt", Role.OWNER)
        return await api_key_use_cases.create(
            workspace_id, name, expires_at, context=context
        )

    return create


class TestCreate:
    async def test_returns_raw_once_and_persists_only_hash(
        self, api_key_use_cases, create_key, api_key_repo
    ) -> None:
        workspace_id = uuid4()
        result = await create_key(workspace_id, "ci")
        assert isinstance(result, CreateApiKeyResult)
        assert result.raw_key.startswith("hf_live_")
        stored = await api_key_repo.get_by_id(result.id)
        assert stored is not None
        assert stored.key_hash == hashlib.sha256(result.raw_key.encode()).hexdigest()
        assert stored.key_hash != result.raw_key  # raw is never stored

    async def test_passes_expires_at_to_entity(
        self, api_key_use_cases, create_key, api_key_repo
    ) -> None:
        expires_at = datetime.now(UTC) + timedelta(days=30)
        result = await create_key(uuid4(), "ci", expires_at=expires_at)
        stored = await api_key_repo.get_by_id(result.id)
        assert stored is not None and stored.expires_at == expires_at


class TestRevoke:
    async def test_revokes_own_key(
        self, api_key_use_cases, create_key, api_key_repo
    ) -> None:
        workspace_id = uuid4()
        result = await create_key(workspace_id, "ci")
        await api_key_use_cases.revoke(workspace_id, result.id)
        stored = await api_key_repo.get_by_id(result.id)
        assert stored is not None and stored.is_active is False

    async def test_other_workspace_raises_not_found_and_leaves_key(
        self, api_key_use_cases, create_key, api_key_repo
    ) -> None:
        owner_ws, other_ws = uuid4(), uuid4()
        result = await create_key(owner_ws, "ci")
        with pytest.raises(ApiKeyNotFoundError):
            await api_key_use_cases.revoke(other_ws, result.id)
        stored = await api_key_repo.get_by_id(result.id)
        assert stored is not None and stored.is_active is True

    async def test_missing_key_raises_not_found(
        self, api_key_use_cases, create_key
    ) -> None:
        with pytest.raises(ApiKeyNotFoundError):
            await api_key_use_cases.revoke(uuid4(), uuid4())


class TestList:
    async def test_returns_views_without_hash(
        self, api_key_use_cases, create_key
    ) -> None:
        workspace_id = uuid4()
        await create_key(workspace_id, "a")
        await create_key(workspace_id, "b")
        views = await api_key_use_cases.list(workspace_id)
        assert len(views) == 2
        assert all(isinstance(v, ApiKeyView) for v in views)
        # ApiKeyView is a fixed read model with no hash/raw field.
        assert {v.name for v in views} == {"a", "b"}
        assert "key_hash" not in {f.name for f in fields(views[0])}

    async def test_is_scoped_to_workspace(self, api_key_use_cases, create_key) -> None:
        ws_a, ws_b = uuid4(), uuid4()
        await create_key(ws_a, "a")
        assert await api_key_use_cases.list(ws_b) == []


class TestCreateReauthorization:
    async def test_removed_member_cannot_use_stale_context(
        self,
        create_key,
        api_key_use_cases,
        workspace_repo,
        workspace_member_repo,
        api_key_repo,
    ):
        ws = uuid4()
        await create_key(ws, "existing")
        owner = (await workspace_repo.get_by_id(ws)).owner_id
        context = AuthContext(ws, owner, "jwt", Role.OWNER)
        await workspace_member_repo.delete(ws, owner)
        with pytest.raises(NotAMemberError):
            await api_key_use_cases.create(ws, "forbidden", context=context)
        assert len(api_key_repo.saved) == 1

    async def test_demoted_member_cannot_use_stale_admin_role(
        self,
        create_key,
        api_key_use_cases,
        workspace_repo,
        workspace_member_repo,
        api_key_repo,
    ):
        ws = uuid4()
        await create_key(ws, "existing")
        owner = (await workspace_repo.get_by_id(ws)).owner_id
        context = AuthContext(ws, owner, "jwt", Role.ADMIN)
        await workspace_member_repo.save(WorkspaceMember(ws, owner, Role.VIEWER))
        with pytest.raises(InsufficientRoleError):
            await api_key_use_cases.create(ws, "forbidden", context=context)
        assert len(api_key_repo.saved) == 1

    async def test_revoked_key_cannot_mint_replacement(
        self, create_key, api_key_use_cases, api_key_repo
    ):
        ws = uuid4()
        existing = await create_key(ws, "existing")
        key = await api_key_repo.get_by_id(existing.id)
        context = AuthContext(ws, None, "api_key", api_key_id=key.id)
        key.revoke()
        await api_key_repo.save(key)
        with pytest.raises(ApiKeyInactiveError):
            await api_key_use_cases.create(ws, "forbidden", context=context)
        assert len(api_key_repo.saved) == 1

    async def test_active_key_can_still_mint_replacement(
        self, create_key, api_key_use_cases, api_key_repo
    ):
        ws = uuid4()
        existing = await create_key(ws, "existing")
        context = AuthContext(ws, None, "api_key", api_key_id=existing.id)
        result = await api_key_use_cases.create(ws, "replacement", context=context)
        assert result.id != existing.id
        assert len(api_key_repo.saved) == 2
