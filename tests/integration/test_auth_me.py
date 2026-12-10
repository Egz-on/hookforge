"""Integration tests for `GET /api/v1/auth/me` (real app + DB + Redis).

The headline regression: a caller who belongs to TWO workspaces gets 200 and both
memberships with NO X-Workspace-Id header. Every other authenticated route resolves a
workspace first and answers that caller with 400 ("set the X-Workspace-Id header") —
which is precisely why /me authenticates with `get_current_user_id` instead of
`get_current_workspace`.
"""

from __future__ import annotations

import uuid
from datetime import datetime

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.workspace_member import Role, WorkspaceMember
from infrastructure.database.repositories.sqlalchemy_workspace_member_repository import (
    SqlAlchemyWorkspaceMemberRepository,
)

pytestmark = pytest.mark.integration

_PW = "supersecret123"


def _email() -> str:
    return f"me-{uuid.uuid4().hex[:12]}@example.com"


async def _register(client: AsyncClient, name: str) -> tuple[str, str, dict]:
    """Register + log in a fresh user, return (email, access_token, register_json)."""
    email = _email()
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": _PW, "workspace_name": name},
    )
    assert r.status_code == 201, r.text
    reg = r.json()
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": _PW})
    assert r.status_code == 200, r.text
    return email, r.json()["access_token"], reg


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


async def test_returns_the_callers_real_identity_and_workspace(
    client: AsyncClient, set_login_rate_limit
) -> None:
    set_login_rate_limit(1000)
    email, access, reg = await _register(client, "Acme")

    r = await client.get("/api/v1/auth/me", headers=_auth(access))

    assert r.status_code == 200, r.text
    body = r.json()
    # The email and workspace are exactly what the access token does NOT carry —
    # the whole reason this endpoint exists.
    assert body["user_id"] == reg["user_id"]
    assert body["email"] == email
    assert body["is_active"] is True
    assert body["last_login_at"] is not None  # the login above stamped it
    assert len(body["workspaces"]) == 1
    ws = body["workspaces"][0]
    assert ws["workspace_id"] == reg["workspace_id"]
    assert ws["name"] == "Acme"
    assert ws["role"] == "owner"  # a plain string, not the Role enum
    # Value is the server clock, so only the shape is asserted — but it must be
    # present and parseable, since clients sort/display on it.
    assert datetime.fromisoformat(ws["joined_at"]).tzinfo is not None


async def test_two_memberships_resolve_without_a_workspace_header(
    client: AsyncClient, db_session: AsyncSession, set_login_rate_limit
) -> None:
    """REGRESSION: the multi-workspace caller /me exists to serve.

    The second membership is seeded directly rather than through invite+accept: the
    invitation flow has its own tests, and what this test needs is the resulting
    two-membership state, not the path that produced it.
    """
    set_login_rate_limit(1000)
    _email_a, access_a, reg_a = await _register(client, "Acme")
    _email_b, _access_b, reg_b = await _register(client, "Bravo")

    members = SqlAlchemyWorkspaceMemberRepository(db_session)
    await members.save(
        WorkspaceMember(
            workspace_id=uuid.UUID(reg_b["workspace_id"]),
            user_id=uuid.UUID(reg_a["user_id"]),
            role=Role.MEMBER,
        )
    )
    await db_session.commit()

    # Any workspace-scoped route is unusable for this caller without a header...
    r = await client.get("/api/v1/api-keys", headers=_auth(access_a))
    assert r.status_code == 400, r.text
    assert "X-Workspace-Id" in r.json()["detail"]

    # ...but /me answers, and tells them which ids they may choose from.
    r = await client.get("/api/v1/auth/me", headers=_auth(access_a))
    assert r.status_code == 200, r.text
    workspaces = r.json()["workspaces"]
    # Ordered by joined_at: the owner membership predates the seeded one.
    assert [w["name"] for w in workspaces] == ["Acme", "Bravo"]
    assert [w["role"] for w in workspaces] == ["owner", "member"]
    assert [w["workspace_id"] for w in workspaces] == [
        reg_a["workspace_id"],
        reg_b["workspace_id"],
    ]


async def test_api_key_is_rejected(client: AsyncClient, set_login_rate_limit) -> None:
    # /me answers "who am I" — an API key has no user behind it, so there is no
    # honest answer to give (the same JWT-only rule as the management surface).
    set_login_rate_limit(1000)
    _email_a, access, _reg = await _register(client, "Acme")
    r = await client.post(
        "/api/v1/api-keys", json={"name": "ci"}, headers=_auth(access)
    )
    assert r.status_code == 201, r.text
    raw_key = r.json()["raw_key"]

    r = await client.get(
        "/api/v1/auth/me", headers={"Authorization": f"ApiKey {raw_key}"}
    )
    assert r.status_code == 403, r.text
    assert r.json()["code"] == "InsufficientRoleError"


async def test_no_authorization_header_is_401(client: AsyncClient) -> None:
    r = await client.get("/api/v1/auth/me")
    assert r.status_code == 401, r.text
    assert r.headers["WWW-Authenticate"] == "Bearer"


async def test_refresh_token_as_bearer_is_401(
    client: AsyncClient, set_login_rate_limit
) -> None:
    # A refresh token is a validly-signed JWT for the same user; only the `type`
    # claim stops it being used as a session credential here.
    set_login_rate_limit(1000)
    email = _email()
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": _PW, "workspace_name": "Acme"},
    )
    assert r.status_code == 201, r.text
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": _PW})
    assert r.status_code == 200, r.text
    refresh = r.json()["refresh_token"]

    r = await client.get("/api/v1/auth/me", headers=_auth(refresh))
    assert r.status_code == 401, r.text
    assert r.json()["code"] == "InvalidTokenError"
