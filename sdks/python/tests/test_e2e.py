"""End-to-end tests: the Python SDK against a live Hookforge API (opt-in).

Skipped unless ``HOOKFORGE_E2E_BASE_URL`` points at a running stack. Run:

    docker compose -f docker/docker-compose.yml up -d
    HOOKFORGE_E2E_BASE_URL=http://localhost:8000 \
        HOOKFORGE_E2E_WEBHOOK_URL=https://your-controlled-receiver.example/hooks \
        uv run --directory sdks/python pytest -m e2e

The receiver must be controlled by the tester and reachable under the server's
normal SSRF policy. An unresolvable ``.invalid`` fixture is intentionally rejected
by the real API; never disable the URL guard to run these tests.

The webhook *signature* round-trip is covered deterministically by the cross-SDK vectors
(``test_signature_vectors.py``), so this file focuses on the SDK↔API flow and the
API-key-vs-JWT capability split.
"""

import os
import time
import uuid

import httpx
import pytest

from hookforge import AuthenticationRequiredError, ConflictError, Hookforge

_BASE_URL = os.environ.get("HOOKFORGE_E2E_BASE_URL")
_WEBHOOK_URL = os.environ.get("HOOKFORGE_E2E_WEBHOOK_URL")

pytestmark = [
    pytest.mark.e2e,
    pytest.mark.skipif(
        not _BASE_URL, reason="set HOOKFORGE_E2E_BASE_URL to run the e2e suite"
    ),
]


@pytest.fixture
def webhook_url() -> str:
    assert _WEBHOOK_URL, (
        "Set HOOKFORGE_E2E_WEBHOOK_URL to a controlled reachable receiver"
    )
    return _WEBHOOK_URL


@pytest.fixture
def credentials() -> tuple[str, str]:
    """Register a fresh workspace; return (api_key, access_token)."""
    email = f"qa-sdk-e2e-{uuid.uuid4().hex}@example.com"
    password = "a-strong-e2e-password"
    # A credential-less client is fine for the public auth routes.
    public = Hookforge(base_url=_BASE_URL)
    public.auth.register(email, password, "e2e-workspace")
    tokens = public.auth.login(email, password)
    jwt_client = Hookforge(access_token=tokens.access_token, base_url=_BASE_URL)
    api_key = jwt_client.api_keys.create("e2e").raw_key
    return api_key, tokens.access_token


def test_full_flow(credentials: tuple[str, str], webhook_url: str) -> None:
    api_key, access_token = credentials
    hf = Hookforge(api_key=api_key, base_url=_BASE_URL)

    endpoint = hf.endpoints.create(webhook_url, event_types=["order.created"])
    assert endpoint.secret  # the signing secret, returned exactly once

    result = hf.events.send(
        "order.created", {"order_id": 1}, idempotency_key=uuid.uuid4().hex
    )
    assert result.message_id
    assert result.duplicate is False

    # Dispatch is async — poll for the delivery to appear.
    delivery_id = None
    for _ in range(40):
        deliveries = list(hf.deliveries.list(endpoint_id=endpoint.id))
        if deliveries:
            delivery_id = deliveries[0].id
            break
        time.sleep(0.25)
    assert delivery_id is not None, "delivery did not appear"

    # Replay is JWT-only. The SDK fails fast, client-side (no network)...
    with pytest.raises(AuthenticationRequiredError):
        hf.deliveries.replay(delivery_id)
    # ...and the SERVER also rejects an API-key replay with 403 (bypass the SDK guard
    # with a raw request to prove the server contract, per faza5 § Testing plan).
    forced = httpx.post(
        f"{_BASE_URL}/api/v1/deliveries/{delivery_id}/replay",
        headers={"Authorization": f"ApiKey {api_key}"},
    )
    assert forced.status_code == 403

    # The JWT client is allowed to attempt it. A still-pending delivery isn't yet
    # replayable (409); either outcome proves the server honored the request.
    jwt_client = Hookforge(access_token=access_token, base_url=_BASE_URL)
    try:
        replay = jwt_client.deliveries.replay(delivery_id)
        assert replay.new_delivery_id
    except ConflictError:
        pass


def test_idempotent_send_is_deduped(
    credentials: tuple[str, str], webhook_url: str
) -> None:
    api_key, _ = credentials
    hf = Hookforge(api_key=api_key, base_url=_BASE_URL)
    hf.endpoints.create(webhook_url, event_types=["dedupe.test"])

    key = uuid.uuid4().hex
    first = hf.events.send("dedupe.test", {"n": 1}, idempotency_key=key)
    second = hf.events.send("dedupe.test", {"n": 1}, idempotency_key=key)
    assert second.message_id == first.message_id
    assert second.duplicate is True
