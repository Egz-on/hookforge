"""Security-regression tests (§G) — security response headers + the SSRF guard end-to-end.

Real app + DB + Redis. These assert transport-level security controls, so they carry the
`security` marker (run the focused suite with `-m security`).
"""

from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient

from application.ports.host_resolver import HostResolver
from application.services.webhook_url_guard import WebhookUrlGuard
from presentation.api.main import app
from presentation.dependencies.providers import get_webhook_url_guard

pytestmark = [pytest.mark.integration, pytest.mark.security]

_PW = "supersecret123"


class _StrictNoDns(HostResolver):
    """Strict guard resolver — returns nothing (IP-literal tests need no DNS)."""

    async def resolve(self, host: str) -> list[str]:
        return []


async def _register_and_token(client: AsyncClient) -> str:
    email = f"sec-{uuid.uuid4().hex[:12]}@example.com"
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": _PW, "workspace_name": "sec"},
    )
    assert r.status_code == 201, r.text
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": _PW})
    assert r.status_code == 200, r.text
    return r.json()["access_token"]


class TestSecurityHeaders:
    async def test_api_response_carries_the_hardening_headers(
        self, client: AsyncClient
    ) -> None:
        r = await client.get("/health")
        assert r.status_code == 200
        assert r.headers["x-content-type-options"] == "nosniff"
        assert r.headers["referrer-policy"] == "no-referrer"
        assert r.headers["x-frame-options"] == "DENY"
        assert "max-age=" in r.headers["strict-transport-security"]
        assert "default-src 'none'" in r.headers["content-security-policy"]

    async def test_docs_page_is_exempt_from_csp_but_keeps_nosniff(
        self, client: AsyncClient
    ) -> None:
        # A `default-src 'none'` CSP would break Swagger UI, so /docs is exempt — but the
        # other headers still apply.
        r = await client.get("/docs")
        assert r.status_code == 200
        assert "content-security-policy" not in r.headers
        assert r.headers["x-content-type-options"] == "nosniff"


class TestSsrfGuardEndToEnd:
    async def test_registering_a_metadata_target_is_rejected(
        self, client: AsyncClient
    ) -> None:
        # Swap the (permissive) test guard for a STRICT one; the client fixture clears all
        # overrides on teardown, so no manual restore is needed.
        app.dependency_overrides[get_webhook_url_guard] = lambda: WebhookUrlGuard(
            _StrictNoDns()
        )
        token = await _register_and_token(client)
        r = await client.post(
            "/api/v1/endpoints",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "url": "http://169.254.169.254/latest/meta-data/",
                "event_types": ["user.created"],
            },
        )
        assert r.status_code == 422, r.text
        # Uniform error envelope; the message must not echo the blocked address.
        body = r.json()
        assert body["code"]
        assert "169.254.169.254" not in body["detail"]

    async def test_registering_a_public_target_succeeds(
        self, client: AsyncClient
    ) -> None:
        # The general client fixture keeps the guard permissive (no real DNS), so a normal
        # endpoint still registers — the guard blocks only unsafe targets, not everything.
        token = await _register_and_token(client)
        r = await client.post(
            "/api/v1/endpoints",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "url": "https://receiver.example.com/hooks",
                "event_types": ["user.created"],
            },
        )
        assert r.status_code == 201, r.text
