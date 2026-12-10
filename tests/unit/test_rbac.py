"""Unit tests for the require_role RBAC dependency (called directly with AuthContexts)."""

from __future__ import annotations

from uuid import uuid4

import pytest

from application.dtos.auth_dtos import AuthContext
from domain.entities.workspace_member import Role
from domain.exceptions.domain_exceptions import InsufficientRoleError
from presentation.dependencies.rbac import require_role

# Role gating is a security control — run under `-m security`.
pytestmark = pytest.mark.security


def _jwt(role: Role) -> AuthContext:
    return AuthContext(workspace_id=uuid4(), user_id=uuid4(), method="jwt", role=role)


def _api_key() -> AuthContext:
    return AuthContext(workspace_id=uuid4(), user_id=None, method="api_key", role=None)


class TestRequireRole:
    async def test_allows_the_exact_min_role(self) -> None:
        ctx = _jwt(Role.ADMIN)
        assert await require_role(Role.ADMIN)(ctx) is ctx

    async def test_allows_a_higher_role(self) -> None:
        ctx = _jwt(Role.OWNER)
        assert await require_role(Role.ADMIN)(ctx) is ctx

    async def test_rejects_a_lower_role(self) -> None:
        with pytest.raises(InsufficientRoleError):
            await require_role(Role.ADMIN)(_jwt(Role.MEMBER))

    async def test_viewer_is_rejected_on_a_member_write(self) -> None:
        with pytest.raises(InsufficientRoleError):
            await require_role(Role.MEMBER)(_jwt(Role.VIEWER))

    async def test_api_key_is_allowed_on_the_data_plane(self) -> None:
        # jwt_only=False (default): keys keep their existing capability.
        ctx = _api_key()
        assert await require_role(Role.MEMBER)(ctx) is ctx

    async def test_api_key_is_rejected_on_a_management_route(self) -> None:
        # jwt_only=True: the management surface is JWT-only.
        with pytest.raises(InsufficientRoleError):
            await require_role(Role.ADMIN, jwt_only=True)(_api_key())

    async def test_jwt_is_still_role_gated_on_a_management_route(self) -> None:
        with pytest.raises(InsufficientRoleError):
            await require_role(Role.ADMIN, jwt_only=True)(_jwt(Role.MEMBER))
        admin = _jwt(Role.ADMIN)
        assert await require_role(Role.ADMIN, jwt_only=True)(admin) is admin
