"""End-to-end HTTP integration tests for the Phase 3 endpoints + events routes.

Real app + DB + Redis (via the shared `client` fixture). The Celery task queue is
overridden with an in-memory fake so dispatch never touches a real broker — the
worker's delivery behaviour is covered by the use-case/repository suites.
"""

from __future__ import annotations

import uuid
from collections.abc import Generator
from uuid import UUID

import pytest
from httpx import AsyncClient

from application.ports.task_queue import TaskQueue
from presentation.api.main import app
from presentation.dependencies.providers import get_task_queue

pytestmark = pytest.mark.integration

_PW = "supersecret123"


class _FakeTaskQueue(TaskQueue):
    def __init__(self) -> None:
        self.enqueued: list[UUID] = []

    async def enqueue_delivery(self, message_delivery_id: UUID) -> None:
        self.enqueued.append(message_delivery_id)


@pytest.fixture
def enqueued(client: AsyncClient) -> Generator[list[UUID]]:
    """Override the broker adapter; expose the captured enqueue ids to the test."""
    queue = _FakeTaskQueue()
    app.dependency_overrides[get_task_queue] = lambda: queue
    yield queue.enqueued
    app.dependency_overrides.pop(get_task_queue, None)


async def _auth(client: AsyncClient) -> dict[str, str]:
    """Register a fresh workspace and return an Authorization header for it."""
    email = f"wh-{uuid.uuid4().hex[:12]}@example.com"
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": _PW, "workspace_name": "Acme"},
    )
    assert r.status_code == 201, r.text
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": _PW})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


class TestEndpointCrud:
    async def test_full_lifecycle(self, client: AsyncClient) -> None:
        headers = await _auth(client)

        # create -> 201, secret shown once
        r = await client.post(
            "/api/v1/endpoints",
            json={
                "url": "https://receiver.example.com/hooks",
                "event_types": ["order.created", "invoice.paid"],
            },
            headers=headers,
        )
        assert r.status_code == 201, r.text
        created = r.json()
        endpoint_id = created["id"]
        assert created["secret"].startswith("whsec_")
        assert created["is_active"] is True
        assert sorted(created["event_types"]) == ["invoice.paid", "order.created"]

        # get -> 200, secret never re-exposed (the read model has no secret field)
        r = await client.get(f"/api/v1/endpoints/{endpoint_id}", headers=headers)
        assert r.status_code == 200
        assert "secret" not in r.json()

        # list -> 200, no secrets
        r = await client.get("/api/v1/endpoints", headers=headers)
        assert r.status_code == 200
        listed = r.json()
        assert [e["id"] for e in listed] == [endpoint_id]
        assert all("secret" not in e for e in listed)

        # patch -> 200
        r = await client.patch(
            f"/api/v1/endpoints/{endpoint_id}",
            json={"event_types": ["user.deleted"], "is_active": False},
            headers=headers,
        )
        assert r.status_code == 200
        assert r.json()["event_types"] == ["user.deleted"]
        assert r.json()["is_active"] is False

        # delete (no history yet) -> 204, then gone
        r = await client.delete(f"/api/v1/endpoints/{endpoint_id}", headers=headers)
        assert r.status_code == 204
        assert (
            await client.get(f"/api/v1/endpoints/{endpoint_id}", headers=headers)
        ).status_code == 404

    async def test_requires_auth(self, client: AsyncClient) -> None:
        # A schema-valid body, so the 401 is unambiguously the auth gate (not
        # accidental body-validation ordering).
        valid = {
            "url": "https://receiver.example.com/hooks",
            "event_types": ["order.created"],
        }
        assert (await client.get("/api/v1/endpoints")).status_code == 401
        assert (await client.post("/api/v1/endpoints", json=valid)).status_code == 401

    async def test_validation_errors(self, client: AsyncClient) -> None:
        headers = await _auth(client)

        bad_url = await client.post(
            "/api/v1/endpoints",
            json={"url": "ftp://nope", "event_types": ["order.created"]},
            headers=headers,
        )
        assert bad_url.status_code == 422
        assert bad_url.json()["code"] == "InvalidEndpointURLError"

        bad_type = await client.post(
            "/api/v1/endpoints",
            json={"url": "https://x.example.com/h", "event_types": ["nodot"]},
            headers=headers,
        )
        assert bad_type.status_code == 422
        assert bad_type.json()["code"] == "InvalidEventTypeError"

        # empty list -> the DOMAIN owns this rule now (single consistent code),
        # not a divergent Pydantic ValidationError.
        empty = await client.post(
            "/api/v1/endpoints",
            json={"url": "https://x.example.com/h", "event_types": []},
            headers=headers,
        )
        assert empty.status_code == 422
        assert empty.json()["code"] == "InvalidEventTypeError"

    async def test_input_bounds(self, client: AsyncClient) -> None:
        headers = await _auth(client)
        base = {"url": "https://x.example.com/h", "event_types": ["order.created"]}

        # A weak/empty caller secret must be rejected (it's the HMAC signing key).
        weak = await client.post(
            "/api/v1/endpoints", json={**base, "secret": ""}, headers=headers
        )
        assert weak.status_code == 422

        # An oversized event type must 422 at the edge, not overflow the index (500).
        huge_type = await client.post(
            "/api/v1/endpoints",
            json={**base, "event_types": ["a." + "x" * 3000]},
            headers=headers,
        )
        assert huge_type.status_code == 422

        # Unknown body key is rejected (extra="forbid") — catches PATCH typos too.
        typo = await client.post(
            "/api/v1/endpoints", json={**base, "activ": True}, headers=headers
        )
        assert typo.status_code == 422

    async def test_partial_update_preserves_untouched_fields(
        self, client: AsyncClient
    ) -> None:
        headers = await _auth(client)
        created = await client.post(
            "/api/v1/endpoints",
            json={
                "url": "https://receiver.example.com/hooks",
                "event_types": ["order.created", "invoice.paid"],
            },
            headers=headers,
        )
        endpoint_id = created.json()["id"]

        # PATCH only is_active -> url and event_types must be untouched.
        r = await client.patch(
            f"/api/v1/endpoints/{endpoint_id}",
            json={"is_active": False},
            headers=headers,
        )
        assert r.status_code == 200
        body = r.json()
        assert body["is_active"] is False
        assert body["url"] == "https://receiver.example.com/hooks"  # not wiped
        assert sorted(body["event_types"]) == ["invoice.paid", "order.created"]

        # An empty PATCH body is a harmless no-op.
        r = await client.patch(
            f"/api/v1/endpoints/{endpoint_id}", json={}, headers=headers
        )
        assert r.status_code == 200
        assert r.json()["is_active"] is False  # unchanged

        # Explicit null means "leave unchanged", not "clear".
        r = await client.patch(
            f"/api/v1/endpoints/{endpoint_id}",
            json={"event_types": None},
            headers=headers,
        )
        assert r.status_code == 200
        assert sorted(r.json()["event_types"]) == ["invoice.paid", "order.created"]

        # But an explicit empty list is rejected by the domain.
        r = await client.patch(
            f"/api/v1/endpoints/{endpoint_id}",
            json={"event_types": []},
            headers=headers,
        )
        assert r.status_code == 422
        assert r.json()["code"] == "InvalidEventTypeError"

    async def test_scoped_to_workspace(self, client: AsyncClient) -> None:
        owner = await _auth(client)
        other = await _auth(client)
        r = await client.post(
            "/api/v1/endpoints",
            json={
                "url": "https://receiver.example.com/hooks",
                "event_types": ["order.created"],
            },
            headers=owner,
        )
        endpoint_id = r.json()["id"]

        # another workspace cannot see, patch, or delete it -> 404 (anti-enumeration)
        assert (
            await client.get(f"/api/v1/endpoints/{endpoint_id}", headers=other)
        ).status_code == 404
        assert (
            await client.patch(
                f"/api/v1/endpoints/{endpoint_id}",
                json={"is_active": False},
                headers=other,
            )
        ).status_code == 404
        assert (
            await client.delete(f"/api/v1/endpoints/{endpoint_id}", headers=other)
        ).status_code == 404


class TestEventDispatch:
    async def test_fan_out_returns_202_and_enqueues(
        self, client: AsyncClient, enqueued: list[UUID]
    ) -> None:
        headers = await _auth(client)
        await client.post(
            "/api/v1/endpoints",
            json={
                "url": "https://receiver.example.com/hooks",
                "event_types": ["order.created"],
            },
            headers=headers,
        )

        r = await client.post(
            "/api/v1/events/send",
            json={"event_type": "order.created", "payload": {"order_id": 42}},
            headers=headers,
        )

        assert r.status_code == 202, r.text
        body = r.json()
        assert body["duplicate"] is False
        assert len(body["delivery_ids"]) == 1
        assert [str(i) for i in enqueued] == body["delivery_ids"]

    async def test_idempotency_hit_returns_200_without_reenqueue(
        self, client: AsyncClient, enqueued: list[UUID]
    ) -> None:
        headers = await _auth(client)
        await client.post(
            "/api/v1/endpoints",
            json={
                "url": "https://receiver.example.com/hooks",
                "event_types": ["order.created"],
            },
            headers=headers,
        )
        payload = {
            "event_type": "order.created",
            "payload": {"order_id": 1},
            "idempotency_key": "key-1",
        }

        first = await client.post("/api/v1/events/send", json=payload, headers=headers)
        assert first.status_code == 202
        assert first.json()["duplicate"] is False

        second = await client.post("/api/v1/events/send", json=payload, headers=headers)
        assert second.status_code == 200  # idempotency hit
        assert second.json()["duplicate"] is True
        assert second.json()["message_id"] == first.json()["message_id"]
        assert len(enqueued) == 1  # no second enqueue

    async def test_no_matching_endpoint_still_accepts(
        self, client: AsyncClient, enqueued: list[UUID]
    ) -> None:
        headers = await _auth(client)
        r = await client.post(
            "/api/v1/events/send",
            json={"event_type": "order.created", "payload": {}},
            headers=headers,
        )
        assert r.status_code == 202
        assert r.json()["delivery_ids"] == []
        assert enqueued == []

    async def test_invalid_event_type_is_422(
        self, client: AsyncClient, enqueued: list[UUID]
    ) -> None:
        headers = await _auth(client)
        r = await client.post(
            "/api/v1/events/send",
            json={"event_type": "not-dotted", "payload": {}},
            headers=headers,
        )
        assert r.status_code == 422
        assert r.json()["code"] == "InvalidEventTypeError"

    async def test_requires_auth(self, client: AsyncClient) -> None:
        assert (
            await client.post(
                "/api/v1/events/send",
                json={"event_type": "order.created", "payload": {}},
            )
        ).status_code == 401

    async def test_oversized_body_is_rejected(
        self, client: AsyncClient, enqueued: list[UUID]
    ) -> None:
        headers = await _auth(client)
        # A payload past the 1 MiB request-body limit is rejected before parsing.
        big = {"event_type": "order.created", "payload": {"blob": "x" * 2_000_000}}
        r = await client.post("/api/v1/events/send", json=big, headers=headers)
        assert r.status_code == 413
        assert enqueued == []

    async def test_delete_endpoint_with_delivery_history_is_409(
        self, client: AsyncClient, enqueued: list[UUID]
    ) -> None:
        headers = await _auth(client)
        created = await client.post(
            "/api/v1/endpoints",
            json={
                "url": "https://receiver.example.com/hooks",
                "event_types": ["order.created"],
            },
            headers=headers,
        )
        endpoint_id = created.json()["id"]
        # A dispatch creates a message_deliveries row -> RESTRICT blocks the delete.
        await client.post(
            "/api/v1/events/send",
            json={"event_type": "order.created", "payload": {}},
            headers=headers,
        )

        r = await client.delete(f"/api/v1/endpoints/{endpoint_id}", headers=headers)
        assert r.status_code == 409
        assert r.json()["code"] == "EndpointInUseError"
