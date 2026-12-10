"""SQLAlchemy implementation of `MessageDeliveryRepository`."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.message_delivery import DeliveryStatus, MessageDelivery
from domain.repositories.message_delivery_repository import (
    LiveDeliveryStats,
    MessageDeliveryRepository,
)
from infrastructure.database.models import (
    DeliveryAttemptModel,
    MessageDeliveryModel,
    WebhookMessageModel,
)
from infrastructure.database.repositories._analytics_sql import (
    success_latency,
    to_int,
)
from infrastructure.database.repositories.mappers import (
    message_delivery_to_domain,
    message_delivery_to_model,
)


class SqlAlchemyMessageDeliveryRepository(MessageDeliveryRepository):
    """Persists `MessageDelivery` aggregates. Never commits — the boundary does."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def save(self, message_delivery: MessageDelivery) -> None:
        await self._session.merge(message_delivery_to_model(message_delivery))
        # Flush eagerly: without relationship() declarations (this codebase maps
        # manually), the unit of work does NOT order cross-table INSERTs by FK,
        # so a delivery_attempts row added later in the same session could hit
        # the DB before this parent row. The flush pins the ordering.
        await self._session.flush()

    async def get_by_id(self, message_delivery_id: UUID) -> MessageDelivery | None:
        model = await self._session.get(MessageDeliveryModel, message_delivery_id)
        return message_delivery_to_domain(model) if model is not None else None

    async def get_for_update(self, message_delivery_id: UUID) -> MessageDelivery | None:
        # Row lock held for the task's transaction: a duplicate task for the same
        # delivery blocks here until the first commits, then reads a non-pending
        # status and no-ops — so no concurrent double-POST.
        model = await self._session.get(
            MessageDeliveryModel, message_delivery_id, with_for_update=True
        )
        return message_delivery_to_domain(model) if model is not None else None

    async def get_by_message_id(
        self, webhook_message_id: UUID
    ) -> list[MessageDelivery]:
        stmt = select(MessageDeliveryModel).where(
            MessageDeliveryModel.webhook_message_id == webhook_message_id
        )
        models = (await self._session.scalars(stmt)).all()
        return [message_delivery_to_domain(m) for m in models]

    async def get_pending_retries(
        self, due_before: datetime, limit: int
    ) -> list[MessageDelivery]:
        # Round-robin due rows across workspaces, oldest first within each tenant.
        # One older tenant backlog must not consume the entire scan batch.
        due = (
            MessageDeliveryModel.status == DeliveryStatus.PENDING.value,
            MessageDeliveryModel.next_retry_at.is_not(None),
            MessageDeliveryModel.next_retry_at <= due_before,
            or_(
                MessageDeliveryModel.claimed_until.is_(None),
                MessageDeliveryModel.claimed_until <= due_before,
            ),
        )
        ranked = (
            select(
                MessageDeliveryModel.id.label("delivery_id"),
                func.row_number()
                .over(
                    partition_by=WebhookMessageModel.workspace_id,
                    order_by=(
                        MessageDeliveryModel.next_retry_at,
                        MessageDeliveryModel.id,
                    ),
                )
                .label("tenant_rank"),
            )
            .join(
                WebhookMessageModel,
                MessageDeliveryModel.webhook_message_id == WebhookMessageModel.id,
            )
            .where(*due)
            .subquery()
        )
        stmt = (
            select(MessageDeliveryModel)
            .join(ranked, ranked.c.delivery_id == MessageDeliveryModel.id)
            .where(*due)
            .order_by(
                ranked.c.tenant_rank,
                MessageDeliveryModel.next_retry_at,
                MessageDeliveryModel.id,
            )
            .limit(limit)
            .with_for_update(of=MessageDeliveryModel, skip_locked=True)
        )
        models = (await self._session.scalars(stmt)).all()
        return [message_delivery_to_domain(m) for m in models]

    # --- Phase 4 read paths ---
    # These join message_deliveries -> webhook_messages (workspace scope) and
    # -> delivery_attempts (latency percentiles / failure reasons), and use
    # percentile_cont in Postgres. Failure/latency numbers come from the append-only
    # delivery_attempts log, NOT message_deliveries.status — a failed-but-retryable
    # delivery goes back to 'pending', so failed *attempts* are the real signal.

    async def count_failures_since(
        self, workspace_id: UUID, endpoint_id: UUID | None, since: datetime
    ) -> int:
        # COUNT DISTINCT delivery, not raw attempts: one failing message produces many
        # failed attempt rows (initial + retries), and an alert threshold is meant to
        # count distinct failing deliveries — otherwise a single down endpoint's retries
        # trip a multi-failure rule on their own.
        stmt = (
            select(func.count(func.distinct(DeliveryAttemptModel.message_delivery_id)))
            .select_from(DeliveryAttemptModel)
            .join(
                MessageDeliveryModel,
                DeliveryAttemptModel.message_delivery_id == MessageDeliveryModel.id,
            )
            .join(
                WebhookMessageModel,
                MessageDeliveryModel.webhook_message_id == WebhookMessageModel.id,
            )
            .where(
                WebhookMessageModel.workspace_id == workspace_id,
                DeliveryAttemptModel.status == DeliveryStatus.FAILED.value,
                DeliveryAttemptModel.attempted_at >= since,
            )
        )
        if endpoint_id is not None:
            stmt = stmt.where(MessageDeliveryModel.endpoint_id == endpoint_id)
        return await self._session.scalar(stmt) or 0

    async def list_filtered(
        self,
        workspace_id: UUID,
        *,
        endpoint_id: UUID | None = None,
        status: DeliveryStatus | None = None,
        since: datetime | None = None,
        until: datetime | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[MessageDelivery]:
        # Workspace scope + the date filter ride the webhook_messages join
        # (deliveries carry no created_at); newest first by the event's created_at.
        stmt = (
            select(MessageDeliveryModel)
            .join(
                WebhookMessageModel,
                MessageDeliveryModel.webhook_message_id == WebhookMessageModel.id,
            )
            .where(WebhookMessageModel.workspace_id == workspace_id)
        )
        if endpoint_id is not None:
            stmt = stmt.where(MessageDeliveryModel.endpoint_id == endpoint_id)
        if status is not None:
            stmt = stmt.where(MessageDeliveryModel.status == status.value)
        # `created_at` is timestamptz; asyncpg encodes a NAIVE bound as the host's LOCAL
        # time, which would silently shift the filter by the deployment's UTC offset. The
        # whole app is UTC, so read a naive bound as UTC (same rule as the audit repo).
        if since is not None:
            if since.tzinfo is None:
                since = since.replace(tzinfo=UTC)
            stmt = stmt.where(WebhookMessageModel.created_at >= since)
        if until is not None:
            if until.tzinfo is None:
                until = until.replace(tzinfo=UTC)
            stmt = stmt.where(WebhookMessageModel.created_at < until)
        stmt = (
            # id is the tiebreaker: one message fans out to many deliveries that all
            # share the parent's created_at, so created_at alone is a non-total order
            # and OFFSET/LIMIT pages could duplicate or skip rows without it.
            stmt.order_by(
                WebhookMessageModel.created_at.desc(), MessageDeliveryModel.id
            )
            .limit(limit)
            .offset(offset)
        )
        models = (await self._session.scalars(stmt)).all()
        return [message_delivery_to_domain(m) for m in models]

    async def live_stats(
        self, workspace_id: UUID, endpoint_id: UUID | None, since: datetime
    ) -> LiveDeliveryStats:
        stmt = (
            select(
                func.count().filter(
                    DeliveryAttemptModel.status == DeliveryStatus.SUCCESS.value
                ),
                func.count().filter(
                    DeliveryAttemptModel.status == DeliveryStatus.FAILED.value
                ),
                # Percentiles over SUCCESS latencies only. Failed attempts also carry a
                # latency_ms (a timeout records up to the deadline; a transport error
                # records time-to-error), so including them would drag the reported
                # "response time" toward the timeout ceiling. NULLs are ignored by
                # percentile_cont, so the case() cleanly excludes non-success rows.
                func.percentile_cont(0.5).within_group(success_latency()),
                func.percentile_cont(0.95).within_group(success_latency()),
            )
            .select_from(DeliveryAttemptModel)
            .join(
                MessageDeliveryModel,
                DeliveryAttemptModel.message_delivery_id == MessageDeliveryModel.id,
            )
            .join(
                WebhookMessageModel,
                MessageDeliveryModel.webhook_message_id == WebhookMessageModel.id,
            )
            .where(
                WebhookMessageModel.workspace_id == workspace_id,
                DeliveryAttemptModel.attempted_at >= since,
            )
        )
        if endpoint_id is not None:
            stmt = stmt.where(MessageDeliveryModel.endpoint_id == endpoint_id)
        success, failure, p50, p95 = (await self._session.execute(stmt)).one()

        # Per-reason buckets are only meaningful (and only needed) per endpoint.
        reasons: dict[str, int] = {}
        if endpoint_id is not None:
            reasons = await self._failure_reasons(workspace_id, endpoint_id, since)

        return LiveDeliveryStats(
            success_count=success or 0,
            failure_count=failure or 0,
            p50_latency_ms=to_int(p50),
            p95_latency_ms=to_int(p95),
            failure_reasons=reasons,
        )

    async def _failure_reasons(
        self, workspace_id: UUID, endpoint_id: UUID, since: datetime
    ) -> dict[str, int]:
        reason = case(
            (DeliveryAttemptModel.http_status_code.is_(None), "transport_error"),
            (DeliveryAttemptModel.http_status_code.between(500, 599), "5xx"),
            (DeliveryAttemptModel.http_status_code.between(400, 499), "4xx"),
            else_="other",
        ).label("reason")
        stmt = (
            select(reason, func.count())
            .select_from(DeliveryAttemptModel)
            .join(
                MessageDeliveryModel,
                DeliveryAttemptModel.message_delivery_id == MessageDeliveryModel.id,
            )
            .join(
                WebhookMessageModel,
                MessageDeliveryModel.webhook_message_id == WebhookMessageModel.id,
            )
            .where(
                WebhookMessageModel.workspace_id == workspace_id,
                MessageDeliveryModel.endpoint_id == endpoint_id,
                DeliveryAttemptModel.status == DeliveryStatus.FAILED.value,
                DeliveryAttemptModel.attempted_at >= since,
            )
            .group_by(reason)
        )
        result = await self._session.execute(stmt)
        return {row.reason: row[1] for row in result}

    async def last_failure_at(
        self, workspace_id: UUID, endpoint_id: UUID
    ) -> datetime | None:
        # Most-recent-ever failed attempt for the endpoint (indexed MAX probe). Kept
        # attempt-based to match the rest of the analytics surface (counts/percentiles
        # all read delivery_attempts): a delivery that failed then recovered leaves no
        # durable `failed`/`dead_letter` row, but its failed *attempt* is the real
        # signal that this endpoint had trouble. (Note: docs/faza4.md §Analytics still
        # describes this as a dead_letter MAX(completed_at) probe — the doc is stale
        # relative to the attempt-based design; reconcile the doc, not this query.)
        stmt = (
            select(func.max(DeliveryAttemptModel.attempted_at))
            .select_from(DeliveryAttemptModel)
            .join(
                MessageDeliveryModel,
                DeliveryAttemptModel.message_delivery_id == MessageDeliveryModel.id,
            )
            .join(
                WebhookMessageModel,
                MessageDeliveryModel.webhook_message_id == WebhookMessageModel.id,
            )
            .where(
                WebhookMessageModel.workspace_id == workspace_id,
                MessageDeliveryModel.endpoint_id == endpoint_id,
                DeliveryAttemptModel.status == DeliveryStatus.FAILED.value,
            )
        )
        return await self._session.scalar(stmt)
