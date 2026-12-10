"""Integration tests for the Phase 3 repositories — real Postgres.

Covers the plan's integration checklist: the subscriptions JOIN, the idempotency
UK backstop under a simulated race, the pending-retries partial-index query, and
the append-only attempt log.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from domain.entities.delivery_attempt import DeliveryAttempt
from domain.entities.endpoint import Endpoint, EndpointURL, EventType
from domain.entities.message_delivery import DeliveryStatus, MessageDelivery
from domain.entities.user import Email, User
from domain.entities.webhook_message import WebhookMessage
from domain.entities.workspace import Workspace
from domain.exceptions.domain_exceptions import (
    DuplicateIdempotencyKeyError,
    EndpointInUseError,
)
from infrastructure.database.models import (
    EndpointModel,
    EndpointSubscriptionModel,
    MessageDeliveryModel,
    UserModel,
    WebhookMessageModel,
    WorkspaceModel,
)
from infrastructure.database.repositories import (
    SqlAlchemyDeliveryAttemptRepository,
    SqlAlchemyEndpointRepository,
    SqlAlchemyMessageDeliveryRepository,
    SqlAlchemyUserRepository,
    SqlAlchemyWebhookMessageRepository,
    SqlAlchemyWorkspaceRepository,
)

pytestmark = pytest.mark.integration

EVENT = EventType("order.created")


async def _make_workspace(session: AsyncSession) -> UUID:
    """Seed the FK chain: endpoints/messages require a workspace (and its owner)."""
    user = User(email=Email(f"owner-{uuid4().hex[:8]}@example.com"), password_hash="h")
    workspace = Workspace(name="Acme", owner_id=user.id)
    await SqlAlchemyUserRepository(session).save(user)
    await SqlAlchemyWorkspaceRepository(session).save(workspace)
    return workspace.id


def _endpoint(workspace_id: UUID, **kw: object) -> Endpoint:
    defaults: dict = {
        "workspace_id": workspace_id,
        "url": EndpointURL("https://receiver.example.com/hooks"),
        "secret": "whsec_x",
        "event_types": [EVENT],
    }
    defaults.update(kw)
    return Endpoint(**defaults)


class TestEndpointRepository:
    async def test_round_trip_rebuilds_the_event_types_list(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id = await _make_workspace(db_session)
        repo = SqlAlchemyEndpointRepository(db_session)
        endpoint = _endpoint(
            workspace_id, event_types=[EVENT, EventType("invoice.paid")]
        )

        await repo.save(endpoint)
        loaded = await repo.get_by_id(endpoint.id)

        assert loaded is not None
        assert loaded.url.value == "https://receiver.example.com/hooks"
        assert sorted(et.value for et in loaded.event_types) == [
            "invoice.paid",
            "order.created",
        ]
        assert loaded.secret == "whsec_x"

    async def test_save_replaces_subscription_rows(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id = await _make_workspace(db_session)
        repo = SqlAlchemyEndpointRepository(db_session)
        endpoint = _endpoint(workspace_id)
        await repo.save(endpoint)

        endpoint.event_types = [EventType("invoice.paid"), EventType("user.deleted")]
        await repo.save(endpoint)

        loaded = await repo.get_by_id(endpoint.id)
        assert loaded is not None
        assert sorted(et.value for et in loaded.event_types) == [
            "invoice.paid",
            "user.deleted",
        ]

    async def test_get_active_by_event_type_join_semantics(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id = await _make_workspace(db_session)
        other_workspace_id = await _make_workspace(db_session)
        repo = SqlAlchemyEndpointRepository(db_session)

        match = _endpoint(workspace_id, event_types=[EVENT, EventType("invoice.paid")])
        unsubscribed = _endpoint(workspace_id, event_types=[EventType("invoice.paid")])
        inactive = _endpoint(workspace_id)
        inactive.deactivate()
        foreign = _endpoint(other_workspace_id)  # tenant isolation
        for e in (match, unsubscribed, inactive, foreign):
            await repo.save(e)

        result = await repo.get_active_by_event_type(workspace_id, EVENT)

        assert [e.id for e in result] == [match.id]
        # The aggregate view carries the FULL list, not just the matched row.
        assert sorted(et.value for et in result[0].event_types) == [
            "invoice.paid",
            "order.created",
        ]

    async def test_delete_cascades_subscription_rows(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id = await _make_workspace(db_session)
        repo = SqlAlchemyEndpointRepository(db_session)
        endpoint = _endpoint(workspace_id)
        await repo.save(endpoint)

        await repo.delete(endpoint.id)

        assert await repo.get_by_id(endpoint.id) is None
        remaining = await db_session.scalar(
            select(func.count())
            .select_from(EndpointSubscriptionModel)
            .where(EndpointSubscriptionModel.endpoint_id == endpoint.id)
        )
        assert remaining == 0

    async def test_delete_with_delivery_history_raises_domain_error(
        self, db_session: AsyncSession
    ) -> None:
        # message_deliveries.endpoint_id is RESTRICT — history is audit data. The
        # raw IntegrityError must be translated (409), not leak as a 500, and the
        # session must stay usable afterwards (SAVEPOINT).
        workspace_id = await _make_workspace(db_session)
        endpoint = _endpoint(workspace_id)
        message = WebhookMessage(
            workspace_id=workspace_id, event_type=EVENT, payload={}
        )
        await SqlAlchemyEndpointRepository(db_session).save(endpoint)
        await SqlAlchemyWebhookMessageRepository(db_session).save(message)
        await SqlAlchemyMessageDeliveryRepository(db_session).save(
            MessageDelivery(webhook_message_id=message.id, endpoint_id=endpoint.id)
        )

        repo = SqlAlchemyEndpointRepository(db_session)
        with pytest.raises(EndpointInUseError):
            await repo.delete(endpoint.id)

        # Session survived the aborted DELETE — the endpoint is still reachable.
        assert await repo.get_by_id(endpoint.id) is not None

    async def test_atomic_circuit_breaker_updates(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id = await _make_workspace(db_session)
        repo = SqlAlchemyEndpointRepository(db_session)
        endpoint = _endpoint(workspace_id)  # max_failure_count defaults to 5
        await repo.save(endpoint)

        for _ in range(4):
            await repo.record_delivery_failure(endpoint.id, endpoint.max_failure_count)
        after_four = await repo.get_by_id(endpoint.id)
        assert after_four is not None
        assert after_four.failure_count == 4
        assert after_four.is_active is True  # not yet at the max

        await repo.record_delivery_failure(endpoint.id, endpoint.max_failure_count)
        tripped = await repo.get_by_id(endpoint.id)
        assert tripped is not None
        assert tripped.failure_count == 5
        assert tripped.is_active is False  # breaker tripped at the max

        await repo.reset_failure_count(endpoint.id)
        reset = await repo.get_by_id(endpoint.id)
        assert reset is not None
        assert reset.failure_count == 0
        assert reset.is_active is False  # reset never re-activates

    async def test_record_delivery_failure_preserves_concurrent_user_edits(
        self, db_session: AsyncSession
    ) -> None:
        # The whole point of the targeted UPDATE: the worker's failure bump must not
        # revert a user's subscription/url edit (the old full-aggregate save did).
        workspace_id = await _make_workspace(db_session)
        repo = SqlAlchemyEndpointRepository(db_session)
        endpoint = _endpoint(workspace_id, event_types=[EVENT])
        await repo.save(endpoint)

        # User changes the subscriptions; then a worker records a failure.
        endpoint.event_types = [EventType("invoice.paid")]
        await repo.save(endpoint)
        await repo.record_delivery_failure(endpoint.id, endpoint.max_failure_count)

        loaded = await repo.get_by_id(endpoint.id)
        assert loaded is not None
        assert [e.value for e in loaded.event_types] == ["invoice.paid"]  # not reverted
        assert loaded.failure_count == 1


class TestWebhookMessageRepository:
    async def test_idempotency_key_lookup(self, db_session: AsyncSession) -> None:
        workspace_id = await _make_workspace(db_session)
        repo = SqlAlchemyWebhookMessageRepository(db_session)
        message = WebhookMessage(
            workspace_id=workspace_id,
            event_type=EVENT,
            payload={"order_id": 42},
            idempotency_key="key-1",
        )
        await repo.save(message)

        found = await repo.get_by_idempotency_key(workspace_id, "key-1")
        assert found is not None and found.id == message.id
        assert found.payload == {"order_id": 42}  # JSONB round trip
        assert await repo.get_by_idempotency_key(workspace_id, "other") is None

    async def test_uk_race_raises_and_keeps_the_session_usable(
        self, db_session: AsyncSession
    ) -> None:
        # The DB backstop: a second insert with the same (workspace, key) must
        # raise the DOMAIN error, and the savepoint must confine the failure so
        # the caller can still query the winner (DispatchEvent does exactly this).
        workspace_id = await _make_workspace(db_session)
        repo = SqlAlchemyWebhookMessageRepository(db_session)
        winner = WebhookMessage(
            workspace_id=workspace_id,
            event_type=EVENT,
            payload={},
            idempotency_key="key-1",
        )
        await repo.save(winner)

        loser = WebhookMessage(
            workspace_id=workspace_id,
            event_type=EVENT,
            payload={},
            idempotency_key="key-1",
        )
        with pytest.raises(DuplicateIdempotencyKeyError):
            await repo.save(loser)

        # Session survived the failed INSERT — the winner is still reachable.
        found = await repo.get_by_idempotency_key(workspace_id, "key-1")
        assert found is not None and found.id == winner.id

    async def test_same_key_in_another_workspace_is_allowed(
        self, db_session: AsyncSession
    ) -> None:
        ws_a = await _make_workspace(db_session)
        ws_b = await _make_workspace(db_session)
        repo = SqlAlchemyWebhookMessageRepository(db_session)

        for ws in (ws_a, ws_b):  # scoped UK: no cross-tenant clash
            await repo.save(
                WebhookMessage(
                    workspace_id=ws,
                    event_type=EVENT,
                    payload={},
                    idempotency_key="key-1",
                )
            )

    async def test_null_keys_never_clash(self, db_session: AsyncSession) -> None:
        # Partial index: rows without a key are exempt from uniqueness.
        workspace_id = await _make_workspace(db_session)
        repo = SqlAlchemyWebhookMessageRepository(db_session)
        for _ in range(2):
            await repo.save(
                WebhookMessage(workspace_id=workspace_id, event_type=EVENT, payload={})
            )


class TestMessageDeliveryRepository:
    async def test_retry_scan_gives_other_workspace_a_slot_before_draining_backlog(
        self, db_session: AsyncSession
    ) -> None:
        now = datetime.now(UTC)
        repo = SqlAlchemyMessageDeliveryRepository(db_session)
        ids = []
        for count, age in [(5, 60), (1, 5)]:
            workspace = await _make_workspace(db_session)
            endpoint = _endpoint(workspace)
            await SqlAlchemyEndpointRepository(db_session).save(endpoint)
            tenant_ids = []
            for _ in range(count):
                message = WebhookMessage(
                    workspace_id=workspace, event_type=EVENT, payload={}
                )
                await SqlAlchemyWebhookMessageRepository(db_session).save(message)
                delivery = MessageDelivery(
                    webhook_message_id=message.id,
                    endpoint_id=endpoint.id,
                    next_retry_at=now - timedelta(seconds=age),
                )
                await repo.save(delivery)
                tenant_ids.append(delivery.id)
            ids.append(tenant_ids)
        selected = await repo.get_pending_retries(due_before=now, limit=2)
        assert len(selected) == 2
        assert selected[0].id in ids[0]
        assert selected[1].id == ids[1][0]

    async def _seed(self, session: AsyncSession) -> tuple[UUID, UUID]:
        workspace_id = await _make_workspace(session)
        endpoint = _endpoint(workspace_id)
        message = WebhookMessage(
            workspace_id=workspace_id, event_type=EVENT, payload={}
        )
        await SqlAlchemyEndpointRepository(session).save(endpoint)
        await SqlAlchemyWebhookMessageRepository(session).save(message)
        return message.id, endpoint.id

    async def test_round_trip_and_get_by_message_id(
        self, db_session: AsyncSession
    ) -> None:
        message_id, endpoint_id = await self._seed(db_session)
        repo = SqlAlchemyMessageDeliveryRepository(db_session)
        delivery = MessageDelivery(
            webhook_message_id=message_id, endpoint_id=endpoint_id
        )
        await repo.save(delivery)

        loaded = await repo.get_by_id(delivery.id)
        assert loaded is not None
        assert loaded.status is DeliveryStatus.PENDING  # string -> StrEnum
        assert [d.id for d in await repo.get_by_message_id(message_id)] == [delivery.id]

    async def test_get_pending_retries_selects_only_due_pending_rows(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id = await _make_workspace(db_session)
        endpoint_repo = SqlAlchemyEndpointRepository(db_session)
        message = WebhookMessage(
            workspace_id=workspace_id, event_type=EVENT, payload={}
        )
        await SqlAlchemyWebhookMessageRepository(db_session).save(message)
        repo = SqlAlchemyMessageDeliveryRepository(db_session)
        now = datetime.now(UTC)

        async def _delivery(**kw: object) -> MessageDelivery:
            # UK (webhook_message_id, endpoint_id): one fresh endpoint per row.
            endpoint = _endpoint(workspace_id)
            await endpoint_repo.save(endpoint)
            delivery = MessageDelivery(
                webhook_message_id=message.id,
                endpoint_id=endpoint.id,
                **kw,  # type: ignore[arg-type]
            )
            await repo.save(delivery)
            return delivery

        due = await _delivery(next_retry_at=now - timedelta(seconds=5))
        await _delivery(next_retry_at=now + timedelta(hours=1))  # not due yet
        await _delivery()  # never scheduled (next_retry_at IS NULL)
        await _delivery(  # due but not pending
            next_retry_at=now - timedelta(seconds=5),
            status=DeliveryStatus.DEAD_LETTER,
        )

        found = await repo.get_pending_retries(due_before=now, limit=100)

        assert [d.id for d in found] == [due.id]

    async def test_get_pending_retries_respects_limit(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id = await _make_workspace(db_session)
        endpoint_repo = SqlAlchemyEndpointRepository(db_session)
        message = WebhookMessage(
            workspace_id=workspace_id, event_type=EVENT, payload={}
        )
        await SqlAlchemyWebhookMessageRepository(db_session).save(message)
        repo = SqlAlchemyMessageDeliveryRepository(db_session)
        now = datetime.now(UTC)

        for i in range(5):
            endpoint = _endpoint(workspace_id)
            await endpoint_repo.save(endpoint)
            await repo.save(
                MessageDelivery(
                    webhook_message_id=message.id,
                    endpoint_id=endpoint.id,
                    next_retry_at=now
                    - timedelta(seconds=10 - i),  # deterministic order
                )
            )

        first_two = await repo.get_pending_retries(due_before=now, limit=2)
        assert len(first_two) == 2  # bounded, oldest-due first (ORDER BY next_retry_at)

    async def test_get_pending_retries_skips_locked_rows(
        self, db_engine: AsyncEngine
    ) -> None:
        # A REAL concurrency check (not a self-lock smoke): one connection locks the
        # due row, a second scan must SKIP it and return nothing. Uses committed data
        # on independent connections, cleaned up in finally. Without SKIP LOCKED the
        # second scan would block on the lock (hang) or, with no lock at all, return
        # the row — either way this fails.
        user = User(
            email=Email(f"lock-{uuid4().hex[:8]}@example.com"), password_hash="h"
        )
        workspace = Workspace(name="Acme", owner_id=user.id)
        endpoint = _endpoint(workspace.id)
        message = WebhookMessage(
            workspace_id=workspace.id, event_type=EVENT, payload={}
        )
        delivery = MessageDelivery(
            webhook_message_id=message.id,
            endpoint_id=endpoint.id,
            next_retry_at=datetime.now(UTC) - timedelta(seconds=5),
        )
        async with db_engine.connect() as seed_conn:
            async with AsyncSession(bind=seed_conn) as seed:
                await SqlAlchemyUserRepository(seed).save(user)
                await SqlAlchemyWorkspaceRepository(seed).save(workspace)
                await SqlAlchemyEndpointRepository(seed).save(endpoint)
                await SqlAlchemyWebhookMessageRepository(seed).save(message)
                await SqlAlchemyMessageDeliveryRepository(seed).save(delivery)
                await seed.commit()  # visible to the other connections below

        try:
            async with (
                db_engine.connect() as conn_a,
                db_engine.connect() as conn_b,
                AsyncSession(bind=conn_a) as session_a,
                AsyncSession(bind=conn_b) as session_b,
            ):
                now = datetime.now(UTC)
                # A locks the due row and holds its transaction open.
                locked = await SqlAlchemyMessageDeliveryRepository(
                    session_a
                ).get_pending_retries(due_before=now, limit=100)
                assert [d.id for d in locked] == [delivery.id]

                # B scans concurrently: the only due row is locked by A -> skipped.
                also = await SqlAlchemyMessageDeliveryRepository(
                    session_b
                ).get_pending_retries(due_before=now, limit=100)
                assert also == []

                await session_a.rollback()
                await session_b.rollback()
        finally:
            async with db_engine.connect() as cleanup_conn:
                async with AsyncSession(bind=cleanup_conn) as cleanup:
                    # Child -> parent order (endpoint_subscriptions cascade with endpoint).
                    await cleanup.execute(
                        delete(MessageDeliveryModel).where(
                            MessageDeliveryModel.id == delivery.id
                        )
                    )
                    await cleanup.execute(
                        delete(WebhookMessageModel).where(
                            WebhookMessageModel.id == message.id
                        )
                    )
                    await cleanup.execute(
                        delete(EndpointModel).where(EndpointModel.id == endpoint.id)
                    )
                    await cleanup.execute(
                        delete(WorkspaceModel).where(WorkspaceModel.id == workspace.id)
                    )
                    await cleanup.execute(
                        delete(UserModel).where(UserModel.id == user.id)
                    )
                    await cleanup.commit()


class TestDeliveryAttemptRepository:
    async def test_append_only_log_returned_in_attempt_order(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id = await _make_workspace(db_session)
        endpoint = _endpoint(workspace_id)
        message = WebhookMessage(
            workspace_id=workspace_id, event_type=EVENT, payload={}
        )
        delivery = MessageDelivery(
            webhook_message_id=message.id, endpoint_id=endpoint.id
        )
        await SqlAlchemyEndpointRepository(db_session).save(endpoint)
        await SqlAlchemyWebhookMessageRepository(db_session).save(message)
        await SqlAlchemyMessageDeliveryRepository(db_session).save(delivery)

        repo = SqlAlchemyDeliveryAttemptRepository(db_session)
        for number, status in (
            (2, DeliveryStatus.FAILED),
            (1, DeliveryStatus.FAILED),
            (3, DeliveryStatus.SUCCESS),
        ):
            await repo.save(
                DeliveryAttempt(
                    message_delivery_id=delivery.id,
                    attempt_number=number,
                    status=status,
                    http_status_code=500 if status is DeliveryStatus.FAILED else 200,
                    latency_ms=10,
                )
            )

        history = await repo.get_by_message_delivery_id(delivery.id)

        assert [a.attempt_number for a in history] == [1, 2, 3]  # index-ordered
        assert history[-1].status is DeliveryStatus.SUCCESS
