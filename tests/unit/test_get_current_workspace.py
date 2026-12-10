"""Unit tests for get_current_workspace — the Phase-6 membership trust boundary.

Uses the real JwtTokenService (pure) + the in-memory member/api-key fakes; calls the
dependency function directly (FastAPI's Depends defaults are bypassed when we pass args).
"""

from __future__ import annotations

from uuid import uuid4

import pytest
from fastapi import BackgroundTasks, HTTPException, Request

from domain.entities.api_key import ApiKey
from domain.entities.workspace_member import Role, WorkspaceMember
from domain.exceptions.domain_exceptions import NotAMemberError
from domain.services.api_key_generator import ApiKeyGenerator
from presentation.dependencies.auth import (
    get_current_workspace,
    resolve_active_membership,
)

# The membership trust boundary is THE isolation control — run under `-m security`.
pytestmark = pytest.mark.security


async def _resolve(
    token_service, members, api_keys, *, authorization, x_workspace_id=None
):
    return await get_current_workspace(
        request=Request({"type": "http", "app": object()}),
        background_tasks=BackgroundTasks(),
        authorization=authorization,
        x_workspace_id=x_workspace_id,
        tokens=token_service,
        members=members,
        api_keys=api_keys,
        generator=ApiKeyGenerator(),
    )


class TestJwtMembershipResolution:
    async def test_single_membership_auto_resolves_with_role(
        self, token_service, workspace_member_repo, api_key_repo
    ) -> None:
        user_id, ws_id = uuid4(), uuid4()
        await workspace_member_repo.save(WorkspaceMember(ws_id, user_id, Role.OWNER))
        access = token_service.create_access(user_id)

        ctx = await _resolve(
            token_service,
            workspace_member_repo,
            api_key_repo,
            authorization=f"Bearer {access}",
        )

        assert ctx.method == "jwt"
        assert ctx.workspace_id == ws_id
        assert ctx.user_id == user_id
        assert ctx.role is Role.OWNER

    async def test_foreign_workspace_header_is_not_a_member_404(
        self, token_service, workspace_member_repo, api_key_repo
    ) -> None:
        # THE security regression: a valid token + a workspace the caller isn't a
        # member of must be rejected as NotAMember (404), never resolved.
        user_id, my_ws, foreign_ws = uuid4(), uuid4(), uuid4()
        await workspace_member_repo.save(WorkspaceMember(my_ws, user_id, Role.OWNER))
        access = token_service.create_access(user_id)

        with pytest.raises(NotAMemberError):
            await _resolve(
                token_service,
                workspace_member_repo,
                api_key_repo,
                authorization=f"Bearer {access}",
                x_workspace_id=str(foreign_ws),
            )

    async def test_header_selects_the_named_workspace_when_a_member(
        self, token_service, workspace_member_repo, api_key_repo
    ) -> None:
        user_id, ws_a, ws_b = uuid4(), uuid4(), uuid4()
        await workspace_member_repo.save(WorkspaceMember(ws_a, user_id, Role.OWNER))
        await workspace_member_repo.save(WorkspaceMember(ws_b, user_id, Role.VIEWER))
        access = token_service.create_access(user_id)

        ctx = await _resolve(
            token_service,
            workspace_member_repo,
            api_key_repo,
            authorization=f"Bearer {access}",
            x_workspace_id=str(ws_b),
        )
        assert ctx.workspace_id == ws_b and ctx.role is Role.VIEWER

    async def test_multiple_memberships_without_a_header_is_400(
        self, token_service, workspace_member_repo, api_key_repo
    ) -> None:
        user_id = uuid4()
        await workspace_member_repo.save(WorkspaceMember(uuid4(), user_id, Role.OWNER))
        await workspace_member_repo.save(WorkspaceMember(uuid4(), user_id, Role.MEMBER))
        access = token_service.create_access(user_id)

        with pytest.raises(HTTPException) as exc:
            await _resolve(
                token_service,
                workspace_member_repo,
                api_key_repo,
                authorization=f"Bearer {access}",
            )
        assert exc.value.status_code == 400

    async def test_no_membership_is_404(
        self, token_service, workspace_member_repo, api_key_repo
    ) -> None:
        access = token_service.create_access(uuid4())
        with pytest.raises(NotAMemberError):
            await _resolve(
                token_service,
                workspace_member_repo,
                api_key_repo,
                authorization=f"Bearer {access}",
            )

    async def test_malformed_workspace_header_is_404(
        self, token_service, workspace_member_repo, api_key_repo
    ) -> None:
        user_id = uuid4()
        await workspace_member_repo.save(WorkspaceMember(uuid4(), user_id, Role.OWNER))
        access = token_service.create_access(user_id)
        with pytest.raises(NotAMemberError):
            await _resolve(
                token_service,
                workspace_member_repo,
                api_key_repo,
                authorization=f"Bearer {access}",
                x_workspace_id="not-a-uuid",
            )


class TestApiKeyPath:
    async def test_api_key_resolves_without_membership_and_no_role(
        self, token_service, workspace_member_repo, api_key_repo
    ) -> None:
        gen = ApiKeyGenerator()
        raw, key_hash = gen.generate()
        ws_id = uuid4()
        await api_key_repo.save(
            ApiKey(workspace_id=ws_id, key_hash=key_hash, name="ci")
        )

        ctx = await get_current_workspace(
            request=Request({"type": "http", "app": object()}),
            background_tasks=BackgroundTasks(),
            authorization=f"ApiKey {raw}",
            x_workspace_id=None,
            tokens=token_service,
            members=workspace_member_repo,
            api_keys=api_key_repo,
            generator=gen,
        )
        assert ctx.method == "api_key"
        assert ctx.workspace_id == ws_id
        assert ctx.user_id is None
        assert ctx.role is None

    async def test_api_key_ignores_the_x_workspace_id_header(
        self, token_service, workspace_member_repo, api_key_repo
    ) -> None:
        # A key is pre-scoped to its own workspace; a foreign X-Workspace-Id must NOT
        # redirect it (the api-key path never honours the header).
        gen = ApiKeyGenerator()
        raw, key_hash = gen.generate()
        key_ws, foreign_ws = uuid4(), uuid4()
        await api_key_repo.save(
            ApiKey(workspace_id=key_ws, key_hash=key_hash, name="ci")
        )

        ctx = await get_current_workspace(
            request=Request({"type": "http", "app": object()}),
            background_tasks=BackgroundTasks(),
            authorization=f"ApiKey {raw}",
            x_workspace_id=str(foreign_ws),  # ignored
            tokens=token_service,
            members=workspace_member_repo,
            api_keys=api_key_repo,
            generator=gen,
        )
        assert ctx.workspace_id == key_ws  # the key's own workspace, not the header's


class TestResolveActiveMembership:
    """The shared resolve+verify primitive both the HTTP dependency and the WebSocket
    route use — testing it here pins the security check for BOTH transports."""

    async def test_single_membership_no_header_resolves(
        self, workspace_member_repo
    ) -> None:
        user_id, ws = uuid4(), uuid4()
        await workspace_member_repo.save(WorkspaceMember(ws, user_id, Role.ADMIN))
        member = await resolve_active_membership(workspace_member_repo, user_id, None)
        assert member is not None
        assert member.workspace_id == ws and member.role is Role.ADMIN

    async def test_header_selects_a_workspace_the_caller_is_a_member_of(
        self, workspace_member_repo
    ) -> None:
        user_id, ws_a, ws_b = uuid4(), uuid4(), uuid4()
        await workspace_member_repo.save(WorkspaceMember(ws_a, user_id, Role.OWNER))
        await workspace_member_repo.save(WorkspaceMember(ws_b, user_id, Role.VIEWER))
        member = await resolve_active_membership(
            workspace_member_repo, user_id, str(ws_b)
        )
        assert member is not None and member.workspace_id == ws_b

    async def test_foreign_workspace_is_none(self, workspace_member_repo) -> None:
        # The isolation check the WS route (and HTTP 404) rely on.
        user_id, my_ws, foreign = uuid4(), uuid4(), uuid4()
        await workspace_member_repo.save(WorkspaceMember(my_ws, user_id, Role.OWNER))
        assert (
            await resolve_active_membership(
                workspace_member_repo, user_id, str(foreign)
            )
            is None
        )

    async def test_malformed_header_is_none(self, workspace_member_repo) -> None:
        user_id = uuid4()
        await workspace_member_repo.save(WorkspaceMember(uuid4(), user_id, Role.OWNER))
        assert (
            await resolve_active_membership(
                workspace_member_repo, user_id, "not-a-uuid"
            )
            is None
        )

    async def test_no_membership_is_none(self, workspace_member_repo) -> None:
        assert (
            await resolve_active_membership(workspace_member_repo, uuid4(), None)
            is None
        )

    async def test_ambiguous_multiple_memberships_no_header_is_none(
        self, workspace_member_repo
    ) -> None:
        user_id = uuid4()
        await workspace_member_repo.save(WorkspaceMember(uuid4(), user_id, Role.OWNER))
        await workspace_member_repo.save(WorkspaceMember(uuid4(), user_id, Role.MEMBER))
        assert (
            await resolve_active_membership(workspace_member_repo, user_id, None)
            is None
        )
