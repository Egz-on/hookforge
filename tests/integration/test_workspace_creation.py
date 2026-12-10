"""Workspace creation through the real API, database and authentication layer."""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from infrastructure.database.models import WorkspaceModel
from infrastructure.database.repositories.sqlalchemy_user_repository import (
    SqlAlchemyUserRepository,
)
from presentation.dependencies.providers import get_record_audit
from presentation.api.main import app

pytestmark = pytest.mark.integration


@pytest.fixture
async def owner(client, set_login_rate_limit):
    set_login_rate_limit(1000)
    email = f"workspaces-{uuid4().hex}@example.com"
    password = "workspace-test-password"
    registered = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": password,
            "workspace_name": "Original",
        },
    )
    assert registered.status_code == 201
    login = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": password}
    )
    assert login.status_code == 200
    return registered.json(), login.json()


def auth(owner):
    return {"Authorization": f"Bearer {owner[1]['access_token']}"}


async def test_creates_owner_membership_and_audit_without_a_workspace_header(
    client, owner
):
    response = await client.post(
        "/api/v1/workspaces", json={"name": "  Production  "}, headers=auth(owner)
    )
    assert response.status_code == 201, response.text
    created = response.json()
    assert created["name"] == "Production"
    assert created["role"] == "owner"
    assert created["workspace_id"] != owner[0]["workspace_id"]

    identity = await client.get("/api/v1/auth/me", headers=auth(owner))
    assert [w["name"] for w in identity.json()["workspaces"]] == [
        "Original",
        "Production",
    ]
    members = await client.get(
        f"/api/v1/workspaces/{created['workspace_id']}/members", headers=auth(owner)
    )
    assert members.status_code == 200
    assert len(members.json()) == 1
    assert members.json()[0]["user_id"] == owner[0]["user_id"]
    assert members.json()[0]["role"] == "owner"
    audit = await client.get(
        f"/api/v1/workspaces/{created['workspace_id']}/audit-logs", headers=auth(owner)
    )
    assert audit.status_code == 200, audit.text
    assert audit.json()[0]["action"] == "workspace.created"

    # The same user can add another workspace with several existing memberships.
    another = await client.post(
        "/api/v1/workspaces", json={"name": "Staging"}, headers=auth(owner)
    )
    assert another.status_code == 201, another.text


async def test_new_workspace_has_no_old_endpoints_and_cannot_be_read_by_other_users(
    client, owner
):
    headers = {**auth(owner), "X-Workspace-Id": owner[0]["workspace_id"]}
    endpoint = await client.post(
        "/api/v1/endpoints",
        headers=headers,
        json={
            "url": "https://example.com/webhook",
            "event_types": ["order.created"],
        },
    )
    assert endpoint.status_code == 201, endpoint.text
    created = await client.post(
        "/api/v1/workspaces", json={"name": "Separate"}, headers=auth(owner)
    )
    new_id = created.json()["workspace_id"]
    fresh_headers = {**auth(owner), "X-Workspace-Id": new_id}
    listing = await client.get("/api/v1/endpoints", headers=fresh_headers)
    assert listing.status_code == 200
    assert listing.json() == []
    foreign_endpoint = await client.get(
        f"/api/v1/endpoints/{endpoint.json()['id']}", headers=fresh_headers
    )
    assert foreign_endpoint.status_code == 404
    assert len((await client.get("/api/v1/endpoints", headers=headers)).json()) == 1

    email = f"other-{uuid4().hex}@example.com"
    await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "other-password", "workspace_name": "Other"},
    )
    login = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": "other-password"}
    )
    other_headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    denied = await client.get(
        f"/api/v1/workspaces/{new_id}/members", headers=other_headers
    )
    assert denied.status_code == 404


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": ""},
        {"name": "   "},
        {"name": "x" * 256},
        {"name": "New", "owner_id": str(uuid4())},
    ],
)
async def test_rejects_invalid_names_and_caller_supplied_ownership(client, owner, body):
    response = await client.post("/api/v1/workspaces", json=body, headers=auth(owner))
    assert response.status_code == 422
    identity = await client.get("/api/v1/auth/me", headers=auth(owner))
    assert len(identity.json()["workspaces"]) == 1


async def test_requires_a_user_access_token(client, owner):
    for headers, status in [
        ({}, 401),
        ({"Authorization": "ApiKey hf_example"}, 403),
        ({"Authorization": f"Bearer {owner[1]['refresh_token']}"}, 401),
    ]:
        response = await client.post(
            "/api/v1/workspaces", json={"name": "New"}, headers=headers
        )
        assert response.status_code == status


async def test_inactive_user_cannot_create_a_workspace(client, owner, db_session):
    users = SqlAlchemyUserRepository(db_session)
    user = await users.get_by_id(UUID(owner[0]["user_id"]))
    user.deactivate()
    await users.save(user)
    await db_session.commit()

    response = await client.post(
        "/api/v1/workspaces", json={"name": "New"}, headers=auth(owner)
    )
    assert response.status_code == 403


async def test_rolls_back_creation_if_audit_cannot_be_saved(client, owner, db_session):
    class FailedAudit:
        async def record(self, *args, **kwargs):
            raise RuntimeError("audit unavailable")

    before = await db_session.scalar(select(func.count()).select_from(WorkspaceModel))
    app.dependency_overrides[get_record_audit] = FailedAudit
    try:
        with pytest.raises(RuntimeError, match="audit unavailable"):
            await client.post(
                "/api/v1/workspaces", json={"name": "Rolled back"}, headers=auth(owner)
            )
    finally:
        app.dependency_overrides.pop(get_record_audit, None)
    after = await db_session.scalar(select(func.count()).select_from(WorkspaceModel))
    assert after == before
