"""End-to-end HTTP integration tests for the Phase 4 routers (analytics/alerts/deliveries).

Real app + DB + Redis (via the shared `client` fixture). Users/workspaces/deliveries
are seeded on the same connection the app reads (so the API sees them), and access
tokens are minted directly. The Celery queue is faked so replay never touches a broker.
"""

from __future__ import annotations

from collections.abc import Generator
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from application.ports.task_queue import TaskQueue
from domain.entities.alert_notification import (
    AlertNotification,
    AlertNotificationStatus,
)
from domain.entities.endpoint import Endpoint, EndpointURL, EventType
from domain.entities.message_delivery import DeliveryStatus, MessageDelivery
from domain.entities.user import Email, User
from domain.entities.webhook_message import WebhookMessage
from domain.entities.workspace import Workspace
from domain.entities.workspace_member import Role, WorkspaceMember
from infrastructure.config.settings import get_settings
from infrastructure.database.models import ReplayJobModel
from infrastructure.database.repositories import (
    SqlAlchemyAlertNotificationRepository,
    SqlAlchemyEndpointRepository,
    SqlAlchemyMessageDeliveryRepository,
    SqlAlchemyUserRepository,
    SqlAlchemyWebhookMessageRepository,
    SqlAlchemyWorkspaceMemberRepository,
    SqlAlchemyWorkspaceRepository,
)
from infrastructure.security.jwt_token_service import JwtTokenService
from presentation.api.main import app
from presentation.dependencies.providers import get_task_queue

pytestmark = pytest.mark.integration

EVENT = EventType("order.created")

# The production default for SMTP_APPROVED_ALERT_RECIPIENTS is empty (deny every
# alert destination). The alert-rule API tests need one operator-approved mailbox,
# so they opt in explicitly via a scoped settings override instead of relying on
# whatever happens to be in a developer's environment.
_APPROVED_ALERT_RECIPIENTS = ("ops@example.com",)


class _FakeTaskQueue(TaskQueue):
    def __init__(self) -> None:
        self.enqueued: list[UUID] = []

    async def enqueue_delivery(self, message_delivery_id: UUID) -> None:
        self.enqueued.append(message_delivery_id)


def _token_service() -> JwtTokenService:
    auth = get_settings().auth
    return JwtTokenService(
        secret=auth.secret_key.get_secret_value(),
        algorithm=auth.algorithm,
        access_ttl=auth.access_token_ttl,
        refresh_ttl=auth.refresh_token_ttl,
    )


async def _seed_authed(session: AsyncSession) -> tuple[dict[str, str], UUID]:
    """Seed a user + workspace, return (Bearer headers, workspace_id)."""
    user = User(email=Email(f"p4-{uuid4().hex[:10]}@example.com"), password_hash="h")
    workspace = Workspace(name="Acme", owner_id=user.id)
    await SqlAlchemyUserRepository(session).save(user)
    await SqlAlchemyWorkspaceRepository(session).save(workspace)
    # The membership-verified auth path (Phase 6) requires an owner membership — the
    # row `register` creates; seed it here since these tests bypass register.
    await SqlAlchemyWorkspaceMemberRepository(session).save(
        WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role=Role.OWNER)
    )
    # Flush so the app's separate request session (same connection/transaction) sees
    # the seeded rows — the auth lookup runs on that other session.
    await session.flush()
    token = _token_service().create_access(user.id)
    return {"Authorization": f"Bearer {token}"}, workspace.id


async def _seed_endpoint(session: AsyncSession, workspace_id: UUID) -> UUID:
    endpoint = Endpoint(
        workspace_id=workspace_id,
        url=EndpointURL("https://receiver.example.com/hooks"),
        secret="whsec_x",
        event_types=[EVENT],
    )
    await SqlAlchemyEndpointRepository(session).save(endpoint)
    return endpoint.id


async def _seed_delivery(
    session: AsyncSession,
    workspace_id: UUID,
    endpoint_id: UUID,
    *,
    status: DeliveryStatus,
) -> UUID:
    message = WebhookMessage(
        workspace_id=workspace_id, event_type=EVENT, payload={"x": 1}
    )
    message.created_at = datetime.now(UTC)
    await SqlAlchemyWebhookMessageRepository(session).save(message)
    delivery = MessageDelivery(
        webhook_message_id=message.id, endpoint_id=endpoint_id, status=status
    )
    await SqlAlchemyMessageDeliveryRepository(session).save(delivery)
    return delivery.id


class TestAnalyticsApi:
    async def test_overview_is_zeros_for_a_fresh_workspace(
        self, client: AsyncClient, db_session: AsyncSession
    ) -> None:
        headers, _ = await _seed_authed(db_session)
        r = await client.get("/api/v1/analytics/overview", headers=headers)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["total_events"] == 0
        assert body["success_rate"] == 0.0
        assert body["p50_latency_ms"] is None
        assert body["endpoints_active"] == 0

    async def test_foreign_endpoint_is_404(
        self, client: AsyncClient, db_session: AsyncSession
    ) -> None:
        headers, _ = await _seed_authed(db_session)
        r = await client.get(f"/api/v1/analytics/endpoints/{uuid4()}", headers=headers)
        assert r.status_code == 404, r.text

    async def test_requires_auth(self, client: AsyncClient) -> None:
        r = await client.get("/api/v1/analytics/overview")
        assert r.status_code == 401


class TestAlertRuleApi:
    @pytest.fixture(autouse=True)
    def _approved_alert_recipients(self) -> Generator[None]:
        """Approve exactly one mailbox for this class, through the real wiring.

        Overrides `get_settings` (which `get_alert_rule_use_cases` depends on) with a
        copy that differs only in the SMTP allowlist; everything else stays the
        process settings. `unapproved@example.com` is deliberately absent.
        """
        settings = get_settings()
        approved = settings.model_copy(
            update={
                "smtp": settings.smtp.model_copy(
                    update={"approved_alert_recipients": _APPROVED_ALERT_RECIPIENTS}
                )
            }
        )
        app.dependency_overrides[get_settings] = lambda: approved
        yield
        app.dependency_overrides.pop(get_settings, None)

    @pytest.mark.security
    async def test_unapproved_mailbox_is_rejected_on_create_and_update(
        self, client: AsyncClient, db_session: AsyncSession
    ) -> None:
        headers, _ = await _seed_authed(db_session)
        body = {
            "failure_threshold": 5,
            "window_minutes": 10,
            "channel": "email",
            "destination": "unapproved@example.com",
        }
        denied = await client.post("/api/v1/alert-rules", json=body, headers=headers)
        assert denied.status_code == 422, denied.text
        assert denied.json()["code"] == "UnapprovedAlertDestinationError"
        body["destination"] = "ops@example.com"
        created = await client.post("/api/v1/alert-rules", json=body, headers=headers)
        assert created.status_code == 201, created.text
        rule_id = created.json()["id"]
        denied = await client.patch(
            f"/api/v1/alert-rules/{rule_id}",
            json={"destination": "unapproved@example.com"},
            headers=headers,
        )
        assert denied.status_code == 422, denied.text
        unchanged = await client.get(f"/api/v1/alert-rules/{rule_id}", headers=headers)
        assert unchanged.json()["destination"] == "ops@example.com"

    async def test_rule_with_notification_history_can_be_disabled_but_not_deleted(
        self, client: AsyncClient, db_session: AsyncSession
    ) -> None:
        headers, _ = await _seed_authed(db_session)
        created = await client.post(
            "/api/v1/alert-rules",
            json={
                "failure_threshold": 5,
                "window_minutes": 10,
                "channel": "email",
                "destination": "ops@example.com",
            },
            headers=headers,
        )
        assert created.status_code == 201, created.text
        rule_id = created.json()["id"]
        notification = AlertNotification(
            UUID(rule_id), status=AlertNotificationStatus.SENT
        )
        await SqlAlchemyAlertNotificationRepository(db_session).save(notification)
        refused = await client.delete(f"/api/v1/alert-rules/{rule_id}", headers=headers)
        assert refused.status_code == 409, refused.text
        assert refused.json()["code"] == "AlertRuleInUseError"
        disabled = await client.patch(
            f"/api/v1/alert-rules/{rule_id}",
            json={"is_active": False},
            headers=headers,
        )
        assert disabled.status_code == 200, disabled.text
        assert not disabled.json()["is_active"]
        history = await client.get("/api/v1/alert-notifications", headers=headers)
        assert [entry["id"] for entry in history.json()] == [str(notification.id)]

    async def test_full_lifecycle(
        self, client: AsyncClient, db_session: AsyncSession
    ) -> None:
        headers, _ = await _seed_authed(db_session)

        r = await client.post(
            "/api/v1/alert-rules",
            json={
                "failure_threshold": 5,
                "window_minutes": 10,
                "channel": "email",
                "destination": "ops@example.com",
            },
            headers=headers,
        )
        assert r.status_code == 201, r.text
        rule = r.json()
        rule_id = rule["id"]
        assert rule["is_active"] is True
        assert rule["endpoint_id"] is None

        r = await client.get(f"/api/v1/alert-rules/{rule_id}", headers=headers)
        assert r.status_code == 200

        r = await client.get("/api/v1/alert-rules", headers=headers)
        assert [x["id"] for x in r.json()] == [rule_id]

        r = await client.patch(
            f"/api/v1/alert-rules/{rule_id}",
            json={"is_active": False, "failure_threshold": 9},
            headers=headers,
        )
        assert r.status_code == 200
        assert r.json()["is_active"] is False
        assert r.json()["failure_threshold"] == 9

        r = await client.delete(f"/api/v1/alert-rules/{rule_id}", headers=headers)
        assert r.status_code == 204
        r = await client.get(f"/api/v1/alert-rules/{rule_id}", headers=headers)
        assert r.status_code == 404

    async def test_invalid_channel_is_422(
        self, client: AsyncClient, db_session: AsyncSession
    ) -> None:
        headers, _ = await _seed_authed(db_session)
        r = await client.post(
            "/api/v1/alert-rules",
            json={
                "failure_threshold": 5,
                "window_minutes": 10,
                "channel": "carrier-pigeon",
                "destination": "ops@example.com",
            },
            headers=headers,
        )
        assert r.status_code == 422, r.text

    async def test_invalid_destination_is_422(
        self, client: AsyncClient, db_session: AsyncSession
    ) -> None:
        headers, _ = await _seed_authed(db_session)
        r = await client.post(
            "/api/v1/alert-rules",
            json={
                "failure_threshold": 5,
                "window_minutes": 10,
                "channel": "email",
                "destination": "not-an-email",
            },
            headers=headers,
        )
        assert r.status_code == 422, r.text

    async def test_notifications_empty_for_fresh_workspace(
        self, client: AsyncClient, db_session: AsyncSession
    ) -> None:
        headers, _ = await _seed_authed(db_session)
        r = await client.get("/api/v1/alert-notifications", headers=headers)
        assert r.status_code == 200
        assert r.json() == []


class TestDeliveriesApi:
    @pytest.fixture
    def _fake_queue(self, client: AsyncClient) -> Generator[_FakeTaskQueue]:
        queue = _FakeTaskQueue()
        app.dependency_overrides[get_task_queue] = lambda: queue
        yield queue
        app.dependency_overrides.pop(get_task_queue, None)

    async def test_list_detail_attempts(
        self, client: AsyncClient, db_session: AsyncSession
    ) -> None:
        headers, workspace_id = await _seed_authed(db_session)
        endpoint_id = await _seed_endpoint(db_session, workspace_id)
        delivery_id = await _seed_delivery(
            db_session, workspace_id, endpoint_id, status=DeliveryStatus.SUCCESS
        )

        r = await client.get("/api/v1/deliveries", headers=headers)
        assert r.status_code == 200, r.text
        assert [d["id"] for d in r.json()] == [str(delivery_id)]

        r = await client.get(f"/api/v1/deliveries/{delivery_id}", headers=headers)
        assert r.status_code == 200
        assert r.json()["endpoint_id"] == str(endpoint_id)

        r = await client.get(
            f"/api/v1/deliveries/{delivery_id}/attempts", headers=headers
        )
        assert r.status_code == 200
        assert r.json() == []  # no attempts seeded

    async def test_list_status_filter_is_durable_only(
        self, client: AsyncClient, db_session: AsyncSession
    ) -> None:
        # `failed` is never persisted (Phase 3 rewrites it to pending/dead_letter before
        # save), so the durable-only filter must reject it at the schema edge (422)
        # rather than run a query that matches nothing and hand back a misleading empty
        # list. `dead_letter` is the durable "permanently failed" status and is valid.
        headers, workspace_id = await _seed_authed(db_session)
        endpoint_id = await _seed_endpoint(db_session, workspace_id)
        dead_id = await _seed_delivery(
            db_session, workspace_id, endpoint_id, status=DeliveryStatus.DEAD_LETTER
        )

        # ?status=failed -> 422 (transient, never a stored status)
        r = await client.get(
            "/api/v1/deliveries", headers=headers, params={"status": "failed"}
        )
        assert r.status_code == 422, r.text

        # ?status=dead_letter -> 200, returns the terminal delivery
        r = await client.get(
            "/api/v1/deliveries", headers=headers, params={"status": "dead_letter"}
        )
        assert r.status_code == 200, r.text
        assert [d["id"] for d in r.json()] == [str(dead_id)]

        # a valid durable status with no matching rows -> 200 + [] (empty is correct
        # here, and distinct from the 422 that ?status=failed returns).
        r = await client.get(
            "/api/v1/deliveries", headers=headers, params={"status": "success"}
        )
        assert r.status_code == 200, r.text
        assert r.json() == []

    async def test_foreign_delivery_is_404(
        self, client: AsyncClient, db_session: AsyncSession
    ) -> None:
        headers, _ = await _seed_authed(db_session)
        r = await client.get(f"/api/v1/deliveries/{uuid4()}", headers=headers)
        assert r.status_code == 404

    async def test_replay_dead_letter_returns_202_and_records_job(
        self,
        client: AsyncClient,
        db_session: AsyncSession,
        _fake_queue: _FakeTaskQueue,
    ) -> None:
        headers, workspace_id = await _seed_authed(db_session)
        endpoint_id = await _seed_endpoint(db_session, workspace_id)
        delivery_id = await _seed_delivery(
            db_session, workspace_id, endpoint_id, status=DeliveryStatus.DEAD_LETTER
        )

        r = await client.post(
            f"/api/v1/deliveries/{delivery_id}/replay", headers=headers
        )
        assert r.status_code == 202, r.text
        body = r.json()
        assert UUID(body["new_delivery_id"]) != delivery_id
        assert UUID(body["new_delivery_id"]) in _fake_queue.enqueued

        job_count = await db_session.scalar(
            select(func.count()).select_from(ReplayJobModel)
        )
        assert job_count == 1

    async def test_replay_non_replayable_is_409(
        self,
        client: AsyncClient,
        db_session: AsyncSession,
        _fake_queue: _FakeTaskQueue,
    ) -> None:
        headers, workspace_id = await _seed_authed(db_session)
        endpoint_id = await _seed_endpoint(db_session, workspace_id)
        delivery_id = await _seed_delivery(
            db_session, workspace_id, endpoint_id, status=DeliveryStatus.PENDING
        )
        r = await client.post(
            f"/api/v1/deliveries/{delivery_id}/replay", headers=headers
        )
        assert r.status_code == 409, r.text
