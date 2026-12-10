from __future__ import annotations
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime
from uuid import UUID

from domain.entities.message_delivery import DeliveryStatus, MessageDelivery


@dataclass(frozen=True)
class LiveDeliveryStats:
    """Aggregated delivery numbers over a bounded live window (e.g. the last 24h).

    A read model, not an entity: computed on the fly from message_deliveries /
    delivery_attempts for "today", to complement the sealed daily rollups. p50/p95
    are None when the window has no measured latencies. `failure_reasons` buckets
    the window's failures (HTTP status class + transport error) and is only populated
    for endpoint-scoped reads.
    """

    success_count: int
    failure_count: int
    p50_latency_ms: int | None
    p95_latency_ms: int | None
    failure_reasons: dict[str, int] = field(default_factory=dict)


class MessageDeliveryRepository(ABC):
    @abstractmethod
    async def save(self, message_delivery: MessageDelivery) -> None: ...

    @abstractmethod
    async def get_by_id(self, message_delivery_id: UUID) -> MessageDelivery | None: ...

    @abstractmethod
    async def get_for_update(
        self, message_delivery_id: UUID
    ) -> MessageDelivery | None: ...

    # Row-locked read (SELECT ... FOR UPDATE). The worker uses this so two
    # duplicate/at-least-once tasks for the same delivery serialize: the second
    # blocks until the first commits, then sees a non-pending status and no-ops.

    @abstractmethod
    async def get_by_message_id(
        self, webhook_message_id: UUID
    ) -> list[MessageDelivery]: ...

    @abstractmethod
    async def get_pending_retries(
        self, due_before: datetime, limit: int
    ) -> list[MessageDelivery]: ...

    # `limit` bounds one scan: after an outage millions of rows may be due, and an
    # unbounded SELECT ... FOR UPDATE would lock them all at once. Beat re-runs
    # until the backlog drains.

    # --- Phase 4 read paths (workspace-scoped via the delivery's webhook_message) ---

    @abstractmethod
    async def count_failures_since(
        self, workspace_id: UUID, endpoint_id: UUID | None, since: datetime
    ) -> int: ...

    # The alerting window count: failed/dead_letter deliveries since `since`, scoped
    # to the workspace and (when the rule targets one) a single endpoint. A bounded
    # scan, kept cheap by the support index — never a full-history scan.

    @abstractmethod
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
    ) -> list[MessageDelivery]: ...

    # Backs GET /deliveries: workspace-scoped listing with optional endpoint/status/
    # date filters and pagination, newest first.

    @abstractmethod
    async def live_stats(
        self, workspace_id: UUID, endpoint_id: UUID | None, since: datetime
    ) -> LiveDeliveryStats: ...

    # The live last-24h aggregate (counts + p50/p95, plus per-reason buckets when an
    # endpoint is given). Bounded by `since`; the sealed days come from the rollups.

    @abstractmethod
    async def last_failure_at(
        self, workspace_id: UUID, endpoint_id: UUID
    ) -> datetime | None: ...

    # Most-recent-ever failure for an endpoint, served as an O(log n) indexed probe
    # (MAX over the failed/dead_letter support index) — not a history scan. None if
    # the endpoint has never failed.
