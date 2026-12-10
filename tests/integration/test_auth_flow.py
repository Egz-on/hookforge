"""End-to-end HTTP integration test against the real app + DB + Redis."""

from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient

pytestmark = pytest.mark.integration

_PW = "supersecret123"


def _email() -> str:
    return f"flow-{uuid.uuid4().hex[:12]}@example.com"


async def test_full_auth_and_api_key_lifecycle(
    client: AsyncClient, set_login_rate_limit
) -> None:
    set_login_rate_limit(1000)  # keep the flow (register x2 + login) clear of the limit
    email = _email()

    # register
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": _PW, "workspace_name": "Acme"},
    )
    assert r.status_code == 201, r.text
    assert r.json()["user_id"] and r.json()["workspace_id"]

    # duplicate registration
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": _PW, "workspace_name": "Acme"},
    )
    assert r.status_code == 409
    assert r.json()["code"] == "UserAlreadyExistsError"

    # login
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": _PW})
    assert r.status_code == 200, r.text
    tokens = r.json()
    access, refresh = tokens["access_token"], tokens["refresh_token"]
    assert tokens["token_type"] == "bearer" and tokens["expires_in"] > 0

    # create api key with Bearer
    r = await client.post(
        "/api/v1/api-keys",
        json={"name": "ci"},
        headers={"Authorization": f"Bearer {access}"},
    )
    assert r.status_code == 201, r.text
    raw_key, key_id = r.json()["raw_key"], r.json()["id"]
    assert raw_key.startswith("hf_live_")

    # list with ApiKey auth, no secrets leaked
    r = await client.get(
        "/api/v1/api-keys", headers={"Authorization": f"ApiKey {raw_key}"}
    )
    assert r.status_code == 200
    items = r.json()
    assert any(k["id"] == key_id for k in items)
    assert all("raw_key" not in k and "key_hash" not in k for k in items)

    # protected route without auth
    assert (await client.get("/api/v1/api-keys")).status_code == 401

    # refresh rotation + reuse detection
    r = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh})
    assert r.status_code == 200
    new_refresh = r.json()["refresh_token"]
    reuse = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh})
    assert reuse.status_code == 401 and reuse.json()["code"] == "RevokedTokenError"

    # logout, then the token is dead
    assert (
        await client.post("/api/v1/auth/logout", json={"refresh_token": new_refresh})
    ).status_code == 204
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": new_refresh})
    ).status_code == 401

    # delete the key, then it can no longer authenticate
    r = await client.delete(
        f"/api/v1/api-keys/{key_id}", headers={"Authorization": f"Bearer {access}"}
    )
    assert r.status_code == 204
    r = await client.get(
        "/api/v1/api-keys", headers={"Authorization": f"ApiKey {raw_key}"}
    )
    assert r.status_code == 401


async def test_login_is_rate_limited(client: AsyncClient, set_login_rate_limit) -> None:
    limit = 3
    set_login_rate_limit(limit)  # pin, independent of ambient .env config
    email = _email()
    await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": _PW, "workspace_name": "W"},
    )
    # `limit` wrong-password attempts pass the limiter (-> 401), the next is 429.
    codes = [
        (
            await client.post(
                "/api/v1/auth/login",
                json={"email": email, "password": "wrong-password"},
            )
        ).status_code
        for _ in range(limit + 2)
    ]
    assert codes[:limit] == [401] * limit
    assert codes[limit] == 429

    blocked = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": "x"}
    )
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0
