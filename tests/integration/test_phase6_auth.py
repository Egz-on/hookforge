"""Integration tests for the Phase 6 auth cutover (real app + DB + Redis).

The security regression: a valid token plus a foreign X-Workspace-Id must be a 404
(anti-enumeration), never cross-tenant access. Also proves register creates the owner
membership and that single-workspace users keep working with no header (back-compat).
"""

from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.workspace_member import Role
from infrastructure.database.repositories.sqlalchemy_workspace_member_repository import (
    SqlAlchemyWorkspaceMemberRepository,
)

pytestmark = pytest.mark.integration

_PW = "supersecret123"


def _email() -> str:
    return f"phase6-{uuid.uuid4().hex[:12]}@example.com"


async def _register(client: AsyncClient, name: str) -> tuple[str, dict]:
    """Register a fresh user, return (access_token, register_json)."""
    email = _email()
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": _PW, "workspace_name": name},
    )
    assert r.status_code == 201, r.text
    reg = r.json()
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": _PW})
    assert r.status_code == 200, r.text
    return r.json()["access_token"], reg


async def test_register_creates_an_owner_membership(
    client: AsyncClient, db_session: AsyncSession, set_login_rate_limit
) -> None:
    set_login_rate_limit(1000)
    _, reg = await _register(client, "Acme")

    # The register unit of work persisted an owner membership for the creator.
    members = SqlAlchemyWorkspaceMemberRepository(db_session)
    member = await members.get(
        uuid.UUID(reg["workspace_id"]), uuid.UUID(reg["user_id"])
    )
    assert member is not None
    assert member.role is Role.OWNER


async def test_single_membership_auto_resolves_without_a_header(
    client: AsyncClient, set_login_rate_limit
) -> None:
    set_login_rate_limit(1000)
    access, reg = await _register(client, "Acme")

    # No X-Workspace-Id: the single membership is resolved and verified.
    r = await client.get(
        "/api/v1/api-keys", headers={"Authorization": f"Bearer {access}"}
    )
    assert r.status_code == 200, r.text

    # The explicit own-workspace header also works.
    r = await client.get(
        "/api/v1/api-keys",
        headers={
            "Authorization": f"Bearer {access}",
            "X-Workspace-Id": reg["workspace_id"],
        },
    )
    assert r.status_code == 200, r.text


async def test_cross_tenant_foreign_workspace_is_404(
    client: AsyncClient, set_login_rate_limit
) -> None:
    """SECURITY REGRESSION: a valid token + another tenant's workspace id -> 404."""
    set_login_rate_limit(1000)
    access_a, _ = await _register(client, "A")
    _, reg_b = await _register(client, "B")

    r = await client.get(
        "/api/v1/api-keys",
        headers={
            "Authorization": f"Bearer {access_a}",
            "X-Workspace-Id": reg_b["workspace_id"],  # A is NOT a member of B
        },
    )
    assert r.status_code == 404, r.text
    assert r.json()["code"] == "NotAMemberError"


async def test_malformed_workspace_header_is_404(
    client: AsyncClient, set_login_rate_limit
) -> None:
    set_login_rate_limit(1000)
    access, _ = await _register(client, "Acme")
    r = await client.get(
        "/api/v1/api-keys",
        headers={"Authorization": f"Bearer {access}", "X-Workspace-Id": "not-a-uuid"},
    )
    assert r.status_code == 404, r.text
    assert r.json()["code"] == "NotAMemberError"


async def test_api_key_data_plane_still_works_after_the_cutover(
    client: AsyncClient, set_login_rate_limit
) -> None:
    # Back-compat: an API key keeps its data-plane capability (no membership check).
    set_login_rate_limit(1000)
    access, _ = await _register(client, "Acme")
    r = await client.post(
        "/api/v1/api-keys",
        json={"name": "ci"},
        headers={"Authorization": f"Bearer {access}"},
    )
    assert r.status_code == 201, r.text
    raw_key = r.json()["raw_key"]

    r = await client.get(
        "/api/v1/api-keys", headers={"Authorization": f"ApiKey {raw_key}"}
    )
    assert r.status_code == 200, r.text
