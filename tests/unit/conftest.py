"""In-memory fakes and fixtures for unit tests (no DB, no Redis, no framework).

The Phase 3 fakes deep-copy on save AND on read: like a real database, mutating
an entity object does nothing until it is saved, and two loads return distinct
objects. Without this, a use case that forgets `await repo.save(...)` would
still pass every test through shared object identity.
"""

from __future__ import annotations

import copy
from datetime import UTC, date, datetime
from uuid import UUID

import pytest

from application.ports.host_resolver import HostResolver
from application.ports.password_hasher import PasswordHasher
from application.ports.refresh_token_store import RefreshTokenStore
from application.ports.task_queue import TaskQueue
from application.ports.webhook_sender import SendResult, WebhookSender
from application.services.signature_service import SignatureService
from application.services.webhook_url_guard import WebhookUrlGuard
from application.use_cases.api_key_use_cases import ApiKeyUseCases
from application.use_cases.auth_use_cases import AuthUseCases
from application.use_cases.dispatch_event import DispatchEvent
from application.use_cases.endpoint_use_cases import EndpointUseCases
from application.use_cases.process_delivery import ProcessDelivery, ScanPendingRetries
from domain.entities.api_key import ApiKey
from domain.entities.delivery_attempt import DeliveryAttempt
from domain.entities.endpoint import Endpoint, EventType
from domain.entities.message_delivery import DeliveryStatus, MessageDelivery
from domain.entities.user import Email, User
from domain.entities.webhook_message import WebhookMessage
from domain.entities.workspace import Workspace
from domain.exceptions.domain_exceptions import (
    DuplicateIdempotencyKeyError,
    DuplicateWorkspaceMemberError,
)
from domain.repositories.api_key_repository import ApiKeyRepository
from domain.repositories.delivery_attempt_repository import DeliveryAttemptRepository
from domain.repositories.endpoint_repository import EndpointRepository
from domain.repositories.message_delivery_repository import MessageDeliveryRepository
from domain.repositories.user_repository import UserRepository
from domain.repositories.webhook_message_repository import WebhookMessageRepository
from domain.repositories.workspace_repository import WorkspaceRepository
from domain.services.api_key_generator import ApiKeyGenerator
from infrastructure.security.jwt_token_service import JwtTokenService

# --- Phase 4 (alerts / analytics / replay) ---
from application.ports.notification_sender import NotificationSender
from application.use_cases.aggregate_delivery_stats import AggregateDeliveryStats
from application.use_cases.alert_rule_use_cases import AlertRuleUseCases
from application.use_cases.analytics_use_cases import AnalyticsUseCases
from application.use_cases.evaluate_alert_rules import EvaluateAlertRules
from application.use_cases.list_deliveries import ListDeliveries
from application.use_cases.replay_delivery import ReplayDelivery
from domain.entities.alert_notification import (
    AlertNotification,
    AlertNotificationStatus,
)
from domain.entities.alert_rule import AlertChannel, AlertRule
from domain.entities.replay_job import ReplayJob
from domain.repositories.alert_notification_repository import (
    AlertNotificationRepository,
)
from domain.repositories.alert_rule_repository import AlertRuleRepository
from domain.repositories.delivery_stats_repository import (
    DeliveryStatsAggregate,
    DeliveryStatsRepository,
    DeliveryStatsRollup,
)
from domain.repositories.message_delivery_repository import LiveDeliveryStats
from domain.repositories.replay_job_repository import ReplayJobRepository

# --- Phase 6 (membership / invitations / audit) ---
from application.ports.email_sender import EmailSender
from application.services.record_audit import RecordAudit
from application.use_cases.audit_log_use_cases import AuditLogUseCases
from application.use_cases.invitation_use_cases import InvitationUseCases
from application.use_cases.workspace_member_use_cases import WorkspaceMemberUseCases
from domain.entities.audit_log import AuditLog
from domain.entities.invitation import Invitation
from domain.entities.workspace_member import WorkspaceMember
from domain.repositories.audit_log_repository import AuditLogRepository
from domain.repositories.invitation_repository import InvitationRepository
from domain.repositories.workspace_member_repository import WorkspaceMemberRepository
from domain.services.invitation_token_generator import InvitationTokenGenerator


class FakeUserRepository(UserRepository):
    def __init__(self) -> None:
        self.saved: dict[UUID, User] = {}

    async def save(self, user: User) -> None:
        self.saved[user.id] = user

    async def get_by_id(self, user_id: UUID) -> User | None:
        return self.saved.get(user_id)

    async def get_by_email(self, email: Email) -> User | None:
        return next(
            (u for u in self.saved.values() if u.email.value == email.value), None
        )


class FakeWorkspaceRepository(WorkspaceRepository):
    def __init__(self) -> None:
        self.saved: dict[UUID, Workspace] = {}

    async def save(self, workspace: Workspace) -> None:
        self.saved[workspace.id] = workspace

    async def get_by_id(self, workspace_id: UUID) -> Workspace | None:
        return self.saved.get(workspace_id)

    async def get_for_update(self, workspace_id: UUID) -> Workspace | None:
        return self.saved.get(workspace_id)

    async def get_by_owner(self, owner_id: UUID) -> Workspace | None:
        return next((w for w in self.saved.values() if w.owner_id == owner_id), None)


class FakeApiKeyRepository(ApiKeyRepository):
    def __init__(self) -> None:
        self.saved: dict[UUID, ApiKey] = {}

    async def save(self, api_key: ApiKey) -> None:
        self.saved[api_key.id] = api_key

    async def get_by_hash(self, key_hash: str) -> ApiKey | None:
        return next((k for k in self.saved.values() if k.key_hash == key_hash), None)

    async def get_by_id(self, api_key_id: UUID) -> ApiKey | None:
        return self.saved.get(api_key_id)

    async def get_by_workspace_id(self, workspace_id: UUID) -> list[ApiKey]:
        return [k for k in self.saved.values() if k.workspace_id == workspace_id]

    async def record_usage(self, api_key_id: UUID, used_at: datetime) -> None:
        self.saved[api_key_id].last_used_at = used_at


class FakePasswordHasher(PasswordHasher):
    """Deterministic, fast stand-in — NOT a real hash (unit tests only)."""

    _PREFIX = "hashed::"

    async def hash(self, plain: str) -> str:
        return f"{self._PREFIX}{plain}"

    async def verify(self, plain: str, hashed: str) -> bool:
        return hashed == f"{self._PREFIX}{plain}"


class FakeRefreshTokenStore(RefreshTokenStore):
    def __init__(self) -> None:
        self.jtis: dict[str, UUID] = {}

    async def store(self, jti: str, user_id: UUID, expires_at: datetime) -> None:
        # Mirror the real adapter: an already-expired token is a no-op.
        if (expires_at - datetime.now(UTC)).total_seconds() <= 0:
            return
        self.jtis[jti] = user_id

    async def exists(self, jti: str) -> bool:
        return jti in self.jtis

    async def rotate(
        self, old_jti: str, new_jti: str, user_id: UUID, expires_at: datetime
    ) -> bool:
        if self.jtis.get(old_jti) != user_id or expires_at <= datetime.now(UTC):
            return False
        # No await between consumption and publication, as in the Redis script.
        del self.jtis[old_jti]
        self.jtis[new_jti] = user_id
        return True

    async def revoke(self, jti: str) -> bool:
        return self.jtis.pop(jti, None) is not None

    async def revoke_all_for_user(self, user_id: UUID) -> None:
        for jti in [j for j, uid in self.jtis.items() if uid == user_id]:
            self.jtis.pop(jti, None)


class FakeEndpointRepository(EndpointRepository):
    def __init__(self) -> None:
        self.saved: dict[UUID, Endpoint] = {}

    async def save(self, endpoint: Endpoint) -> None:
        self.saved[endpoint.id] = copy.deepcopy(endpoint)

    async def get_by_id(self, endpoint_id: UUID) -> Endpoint | None:
        return copy.deepcopy(self.saved.get(endpoint_id))

    async def get_by_workspace_id(self, workspace_id: UUID) -> list[Endpoint]:
        return [
            copy.deepcopy(e)
            for e in self.saved.values()
            if e.workspace_id == workspace_id
        ]

    async def get_active_by_event_type(
        self, workspace_id: UUID, event_type: EventType
    ) -> list[Endpoint]:
        # Mirrors the real JOIN: same workspace AND active AND subscribed.
        return [
            copy.deepcopy(e)
            for e in self.saved.values()
            if e.workspace_id == workspace_id
            and e.is_active
            and e.accepts_event(event_type)
        ]

    async def delete(self, endpoint_id: UUID) -> None:
        self.saved.pop(endpoint_id, None)

    async def record_delivery_failure(
        self, endpoint_id: UUID, max_failure_count: int
    ) -> None:
        # Targeted mutation of the stored row (mirrors the atomic UPDATE): bump the
        # counter, trip the breaker at the max — never touch other columns.
        endpoint = self.saved.get(endpoint_id)
        if endpoint is None:
            return
        endpoint.failure_count += 1
        if endpoint.failure_count >= max_failure_count:
            endpoint.is_active = False

    async def reset_failure_count(self, endpoint_id: UUID) -> None:
        endpoint = self.saved.get(endpoint_id)
        if endpoint is not None:
            endpoint.failure_count = 0

    async def count_active(self) -> int:
        return sum(1 for e in self.saved.values() if e.is_active)


class FakeWebhookMessageRepository(WebhookMessageRepository):
    def __init__(self) -> None:
        self.saved: dict[UUID, WebhookMessage] = {}

    async def save(self, webhook_message: WebhookMessage) -> None:
        # Mirror the DB unique key (workspace_id, idempotency_key): the backstop
        # for two parallel dispatches racing past the app-level check.
        if webhook_message.idempotency_key is not None:
            clash = next(
                (
                    m
                    for m in self.saved.values()
                    if m.workspace_id == webhook_message.workspace_id
                    and m.idempotency_key == webhook_message.idempotency_key
                    and m.id != webhook_message.id
                ),
                None,
            )
            if clash is not None:
                raise DuplicateIdempotencyKeyError()
        self.saved[webhook_message.id] = copy.deepcopy(webhook_message)

    async def get_by_id(self, webhook_message_id: UUID) -> WebhookMessage | None:
        return copy.deepcopy(self.saved.get(webhook_message_id))

    async def get_by_idempotency_key(
        self, workspace_id: UUID, idempotency_key: str
    ) -> WebhookMessage | None:
        return copy.deepcopy(
            next(
                (
                    m
                    for m in self.saved.values()
                    if m.workspace_id == workspace_id
                    and m.idempotency_key == idempotency_key
                ),
                None,
            )
        )


class FakeMessageDeliveryRepository(MessageDeliveryRepository):
    def __init__(self) -> None:
        self.saved: dict[UUID, MessageDelivery] = {}
        # Phase-4 read paths join message_deliveries -> webhook_messages in SQL to
        # scope by workspace; in-memory that join isn't reconstructed, so these
        # aggregate reads return values the test configures directly (the real
        # windowed/percentile queries are covered by the integration suite).
        self.failure_count_result: int = 0
        self.live_stats_result: LiveDeliveryStats = LiveDeliveryStats(
            success_count=0, failure_count=0, p50_latency_ms=None, p95_latency_ms=None
        )
        # Optional per-call sequence honoring `since`: AnalyticsUseCases.overview()/
        # endpoint() call live_stats twice per read — [merge-window, trailing-24h]. When
        # set, calls return these in order so a test can prove the two windows drive
        # different fields; `since` of each call is recorded for boundary assertions.
        self.live_stats_sequence: list[LiveDeliveryStats] | None = None
        self.live_stats_calls: list[datetime] = []
        self.last_failure_result: datetime | None = None

    async def save(self, message_delivery: MessageDelivery) -> None:
        self.saved[message_delivery.id] = copy.deepcopy(message_delivery)

    async def get_by_id(self, message_delivery_id: UUID) -> MessageDelivery | None:
        return copy.deepcopy(self.saved.get(message_delivery_id))

    async def get_for_update(self, message_delivery_id: UUID) -> MessageDelivery | None:
        # No real locking in-memory (single-threaded tests); same read as get_by_id.
        return copy.deepcopy(self.saved.get(message_delivery_id))

    async def get_by_message_id(
        self, webhook_message_id: UUID
    ) -> list[MessageDelivery]:
        return [
            copy.deepcopy(d)
            for d in self.saved.values()
            if d.webhook_message_id == webhook_message_id
        ]

    async def get_pending_retries(
        self, due_before: datetime, limit: int
    ) -> list[MessageDelivery]:
        # Mirrors: WHERE status='pending' AND next_retry_at <= now (NULL excluded),
        # ORDER BY next_retry_at, LIMIT :limit.
        due = [
            d
            for d in self.saved.values()
            if d.status == DeliveryStatus.PENDING
            and d.next_retry_at is not None
            and d.next_retry_at <= due_before
            and (d.claimed_until is None or d.claimed_until <= due_before)
        ]
        due.sort(key=lambda d: d.next_retry_at)  # type: ignore[arg-type,return-value]
        return [copy.deepcopy(d) for d in due[:limit]]

    async def count_failures_since(
        self, workspace_id: UUID, endpoint_id: UUID | None, since: datetime
    ) -> int:
        # Configured directly — see the note in __init__.
        return self.failure_count_result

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
        # Filters on the fields expressible on the delivery row (endpoint/status);
        # workspace/date scoping is exercised in integration. Newest first by id-order
        # of insertion is not meaningful in-memory, so keep insertion order.
        rows = [
            copy.deepcopy(d)
            for d in self.saved.values()
            if (endpoint_id is None or d.endpoint_id == endpoint_id)
            and (status is None or d.status == status)
        ]
        return rows[offset : offset + limit]

    async def live_stats(
        self, workspace_id: UUID, endpoint_id: UUID | None, since: datetime
    ) -> LiveDeliveryStats:
        self.live_stats_calls.append(since)
        if self.live_stats_sequence is not None:
            idx = min(len(self.live_stats_calls) - 1, len(self.live_stats_sequence) - 1)
            return self.live_stats_sequence[idx]
        return self.live_stats_result

    async def last_failure_at(
        self, workspace_id: UUID, endpoint_id: UUID
    ) -> datetime | None:
        return self.last_failure_result


class FakeDeliveryAttemptRepository(DeliveryAttemptRepository):
    def __init__(self) -> None:
        self.saved: list[DeliveryAttempt] = []  # append-only, like the real table

    async def save(self, delivery_attempt: DeliveryAttempt) -> None:
        self.saved.append(copy.deepcopy(delivery_attempt))

    async def get_by_message_delivery_id(
        self, message_delivery_id: UUID
    ) -> list[DeliveryAttempt]:
        # Mirror the real repo's ORDER BY attempt_number (not insertion order).
        matching = [
            copy.deepcopy(a)
            for a in self.saved
            if a.message_delivery_id == message_delivery_id
        ]
        matching.sort(key=lambda a: a.attempt_number)
        return matching


class FakeWebhookSender(WebhookSender):
    """Strict result queue: each post() consumes one queued SendResult, and an
    unexpected extra POST fails loudly instead of silently repeating the last
    result (which would hide double-send regressions)."""

    def __init__(self) -> None:
        self.results: list[SendResult] = [
            SendResult(status_code=200, latency_ms=12, body_snippet="ok")
        ]
        self.calls: list[tuple[str, bytes, dict[str, str]]] = []

    async def post(self, url: str, body: bytes, headers: dict[str, str]) -> SendResult:
        self.calls.append((url, body, headers))
        if not self.results:
            raise AssertionError(
                "unexpected extra POST — queue more SendResults on the fake"
            )
        return self.results.pop(0)


class FakeTaskQueue(TaskQueue):
    def __init__(self) -> None:
        self.enqueued: list[UUID] = []

    async def enqueue_delivery(self, message_delivery_id: UUID) -> None:
        self.enqueued.append(message_delivery_id)


class FakeAlertRuleRepository(AlertRuleRepository):
    def __init__(self) -> None:
        self.saved: dict[UUID, AlertRule] = {}

    async def save(self, alert_rule: AlertRule) -> None:
        self.saved[alert_rule.id] = copy.deepcopy(alert_rule)

    async def get_by_id(self, alert_rule_id: UUID) -> AlertRule | None:
        return copy.deepcopy(self.saved.get(alert_rule_id))

    async def get_by_workspace_id(self, workspace_id: UUID) -> list[AlertRule]:
        return [
            copy.deepcopy(r)
            for r in self.saved.values()
            if r.workspace_id == workspace_id
        ]

    async def get_all_active(self) -> list[AlertRule]:
        return [copy.deepcopy(r) for r in self.saved.values() if r.is_active]

    async def get_active_for_endpoint(
        self, workspace_id: UUID, endpoint_id: UUID
    ) -> list[AlertRule]:
        # An endpoint is covered by its own rules AND workspace-wide rules (endpoint_id None).
        return [
            copy.deepcopy(r)
            for r in self.saved.values()
            if r.workspace_id == workspace_id
            and r.is_active
            and r.endpoint_id in (None, endpoint_id)
        ]

    async def delete(self, alert_rule_id: UUID) -> None:
        self.saved.pop(alert_rule_id, None)


class FakeAlertNotificationRepository(AlertNotificationRepository):
    def __init__(self) -> None:
        self.saved: list[AlertNotification] = []  # append-only, like the real table
        self.destination_sent: dict[tuple[UUID, str, str], datetime] = {}

    async def last_sent_for_destination(
        self, workspace_id: UUID, channel: str, destination: str
    ) -> datetime | None:
        return self.destination_sent.get(
            (workspace_id, channel, destination.casefold())
        )

    async def record_destination_sent(
        self, workspace_id: UUID, channel: str, destination: str, sent_at: datetime
    ) -> None:
        self.destination_sent[(workspace_id, channel, destination.casefold())] = sent_at

    async def save(self, alert_notification: AlertNotification) -> None:
        self.saved.append(copy.deepcopy(alert_notification))

    async def list_by_rule(self, alert_rule_id: UUID) -> list[AlertNotification]:
        return [
            copy.deepcopy(n) for n in self.saved if n.alert_rule_id == alert_rule_id
        ]

    async def list_by_workspace(
        self, workspace_id: UUID, *, limit: int = 50, offset: int = 0
    ) -> list[AlertNotification]:
        # Notifications carry no workspace_id; the real repo scopes via a join to
        # alert_rules. In-memory that join isn't reconstructed, so return all saved
        # (unit tests use a single workspace) — isolation is integration-tested.
        # Newest-first to mirror the real repo, then page.
        rows = [copy.deepcopy(n) for n in reversed(self.saved)]
        return rows[offset : offset + limit]

    async def last_sent_for_rule(self, alert_rule_id: UUID) -> datetime | None:
        # Cooldown is keyed on the last SUCCESSFUL send: a FAILED attempt is audited
        # but must not suppress the next tick's retry.
        sent = [
            n.sent_at
            for n in self.saved
            if n.alert_rule_id == alert_rule_id
            and n.status == AlertNotificationStatus.SENT
        ]
        return max(sent) if sent else None


class FakeReplayJobRepository(ReplayJobRepository):
    def __init__(self) -> None:
        self.saved: dict[UUID, ReplayJob] = {}

    async def save(self, replay_job: ReplayJob) -> None:
        self.saved[replay_job.id] = copy.deepcopy(replay_job)

    async def get_by_id(self, replay_job_id: UUID) -> ReplayJob | None:
        return copy.deepcopy(self.saved.get(replay_job_id))

    async def list_by_workspace(self, workspace_id: UUID) -> list[ReplayJob]:
        return [
            copy.deepcopy(j)
            for j in self.saved.values()
            if j.workspace_id == workspace_id
        ]


def _fold_rollups(rows: list[DeliveryStatsRollup]) -> DeliveryStatsAggregate:
    """Fold rollup rows the way SqlAlchemyDeliveryStatsRepository does it in SQL.

    Tests still configure the fake with per-day rollups (the readable mental model);
    the fake sums them into the aggregate the real read returns, weighting each
    percentile by (success + failure) and skipping rows with no percentile.
    """

    def _weight(row: DeliveryStatsRollup) -> int:
        return row.success_count + row.failure_count

    return DeliveryStatsAggregate(
        success_count=sum(r.success_count for r in rows),
        failure_count=sum(r.failure_count for r in rows),
        p50_weighted_sum=sum(
            r.p50_latency_ms * _weight(r) for r in rows if r.p50_latency_ms is not None
        ),
        p50_weight=sum(_weight(r) for r in rows if r.p50_latency_ms is not None),
        p95_weighted_sum=sum(
            r.p95_latency_ms * _weight(r) for r in rows if r.p95_latency_ms is not None
        ),
        p95_weight=sum(_weight(r) for r in rows if r.p95_latency_ms is not None),
    )


class FakeDeliveryStatsRepository(DeliveryStatsRepository):
    def __init__(self) -> None:
        self.upserted: list[DeliveryStatsRollup] = []
        # Read results the test configures directly (the real SQL aggregation with
        # percentile_cont is covered by the integration suite).
        self.overview_rows: list[DeliveryStatsRollup] = []
        self.by_endpoint_rows: list[DeliveryStatsRollup] = []
        self.aggregate_rows: list[DeliveryStatsRollup] = []

    async def upsert_daily(self, rows: list[DeliveryStatsRollup]) -> None:
        self.upserted.extend(copy.deepcopy(rows))

    async def aggregate_for_date(self, stat_date: date) -> list[DeliveryStatsRollup]:
        return list(self.aggregate_rows)

    async def overview(self, workspace_id: UUID) -> DeliveryStatsAggregate:
        return _fold_rollups(
            [r for r in self.overview_rows if r.workspace_id == workspace_id]
        )

    async def by_endpoint(
        self, workspace_id: UUID, endpoint_id: UUID
    ) -> DeliveryStatsAggregate:
        return _fold_rollups(
            [
                r
                for r in self.by_endpoint_rows
                if r.workspace_id == workspace_id and r.endpoint_id == endpoint_id
            ]
        )

    async def latest_stat_date(
        self, workspace_id: UUID, endpoint_id: UUID | None = None
    ) -> date | None:
        rows = self.overview_rows if endpoint_id is None else self.by_endpoint_rows
        dates = [
            r.stat_date
            for r in rows
            if r.workspace_id == workspace_id
            and (endpoint_id is None or r.endpoint_id == endpoint_id)
        ]
        return max(dates) if dates else None


class FakeNotificationSender(NotificationSender):
    """Records every send; can be told to fail to exercise the FAILED-audit path."""

    def __init__(self) -> None:
        self.calls: list[tuple[AlertChannel, str, str, str]] = []
        self.fail: bool = False

    async def send(
        self, channel: AlertChannel, destination: str, subject: str, body: str
    ) -> None:
        if self.fail:
            raise RuntimeError("simulated SMTP failure")
        self.calls.append((channel, destination, subject, body))


@pytest.fixture
def user_repo() -> FakeUserRepository:
    return FakeUserRepository()


@pytest.fixture
def workspace_repo() -> FakeWorkspaceRepository:
    return FakeWorkspaceRepository()


@pytest.fixture
def api_key_repo() -> FakeApiKeyRepository:
    return FakeApiKeyRepository()


@pytest.fixture
def password_hasher() -> FakePasswordHasher:
    return FakePasswordHasher()


@pytest.fixture
def refresh_store() -> FakeRefreshTokenStore:
    return FakeRefreshTokenStore()


@pytest.fixture
def token_service() -> JwtTokenService:
    # Real (pure, no I/O) service — exercises the actual JWT round-trip.
    return JwtTokenService(
        secret="unit-test-secret-key-at-least-32-bytes-long",
        algorithm="HS256",
        access_ttl=900,
        refresh_ttl=604800,
    )


@pytest.fixture
def auth_use_cases(
    user_repo: FakeUserRepository,
    workspace_repo: FakeWorkspaceRepository,
    workspace_member_repo: FakeWorkspaceMemberRepository,
    password_hasher: FakePasswordHasher,
    token_service: JwtTokenService,
    refresh_store: FakeRefreshTokenStore,
) -> AuthUseCases:
    return AuthUseCases(
        user_repo,
        workspace_repo,
        workspace_member_repo,
        password_hasher,
        token_service,
        refresh_store,
    )


@pytest.fixture
def api_key_use_cases(
    api_key_repo: FakeApiKeyRepository,
    workspace_repo: FakeWorkspaceRepository,
    workspace_member_repo: FakeWorkspaceMemberRepository,
) -> ApiKeyUseCases:
    return ApiKeyUseCases(
        api_key_repo, ApiKeyGenerator(), workspace_repo, workspace_member_repo
    )


@pytest.fixture
def endpoint_repo() -> FakeEndpointRepository:
    return FakeEndpointRepository()


@pytest.fixture
def message_repo() -> FakeWebhookMessageRepository:
    return FakeWebhookMessageRepository()


@pytest.fixture
def delivery_repo() -> FakeMessageDeliveryRepository:
    return FakeMessageDeliveryRepository()


@pytest.fixture
def attempt_repo() -> FakeDeliveryAttemptRepository:
    return FakeDeliveryAttemptRepository()


@pytest.fixture
def webhook_sender() -> FakeWebhookSender:
    return FakeWebhookSender()


@pytest.fixture
def task_queue() -> FakeTaskQueue:
    return FakeTaskQueue()


class FakeHostResolver(HostResolver):
    """In-memory resolver for SSRF-guard tests — no real DNS."""

    def __init__(self, mapping: dict[str, list[str]] | None = None) -> None:
        self.mapping = mapping or {}

    async def resolve(self, host: str) -> list[str]:
        return self.mapping.get(host, [])


@pytest.fixture
def webhook_url_guard() -> WebhookUrlGuard:
    # Permissive by default so the general endpoint tests never touch DNS; SSRF-specific
    # tests build their own strict guard with a FakeHostResolver.
    return WebhookUrlGuard(FakeHostResolver(), allow_private_targets=True)


@pytest.fixture
def endpoint_use_cases(
    endpoint_repo: FakeEndpointRepository,
    webhook_url_guard: WebhookUrlGuard,
    workspace_repo: FakeWorkspaceRepository,
) -> EndpointUseCases:
    return EndpointUseCases(endpoint_repo, webhook_url_guard, workspace_repo)


@pytest.fixture
def dispatch_event(
    message_repo: FakeWebhookMessageRepository,
    endpoint_repo: FakeEndpointRepository,
    delivery_repo: FakeMessageDeliveryRepository,
    task_queue: FakeTaskQueue,
) -> DispatchEvent:
    return DispatchEvent(message_repo, endpoint_repo, delivery_repo, task_queue)


@pytest.fixture
def process_delivery(
    delivery_repo: FakeMessageDeliveryRepository,
    message_repo: FakeWebhookMessageRepository,
    endpoint_repo: FakeEndpointRepository,
    attempt_repo: FakeDeliveryAttemptRepository,
    webhook_sender: FakeWebhookSender,
) -> ProcessDelivery:
    # Real SignatureService — pure, no I/O (same reasoning as JwtTokenService above).
    return ProcessDelivery(
        delivery_repo,
        message_repo,
        endpoint_repo,
        attempt_repo,
        webhook_sender,
        SignatureService(),
    )


@pytest.fixture
def scan_pending_retries(
    delivery_repo: FakeMessageDeliveryRepository, task_queue: FakeTaskQueue
) -> ScanPendingRetries:
    return ScanPendingRetries(delivery_repo, task_queue)


# --- Phase 4 fixtures (alerts / analytics / replay) ---


@pytest.fixture
def alert_rule_repo() -> FakeAlertRuleRepository:
    return FakeAlertRuleRepository()


@pytest.fixture
def alert_notification_repo() -> FakeAlertNotificationRepository:
    return FakeAlertNotificationRepository()


@pytest.fixture
def replay_job_repo() -> FakeReplayJobRepository:
    return FakeReplayJobRepository()


@pytest.fixture
def stats_repo() -> FakeDeliveryStatsRepository:
    return FakeDeliveryStatsRepository()


@pytest.fixture
def notification_sender() -> FakeNotificationSender:
    return FakeNotificationSender()


@pytest.fixture
def alert_rule_use_cases(
    alert_rule_repo: FakeAlertRuleRepository,
    alert_notification_repo: FakeAlertNotificationRepository,
    endpoint_repo: FakeEndpointRepository,
    workspace_repo: FakeWorkspaceRepository,
) -> AlertRuleUseCases:
    return AlertRuleUseCases(
        alert_rule_repo,
        alert_notification_repo,
        endpoint_repo,
        workspace_repo,
        approved_recipients=("ops@example.com",),
    )


@pytest.fixture
def evaluate_alert_rules(
    alert_rule_repo: FakeAlertRuleRepository,
    alert_notification_repo: FakeAlertNotificationRepository,
    delivery_repo: FakeMessageDeliveryRepository,
    notification_sender: FakeNotificationSender,
    workspace_repo: FakeWorkspaceRepository,
) -> EvaluateAlertRules:
    return EvaluateAlertRules(
        alert_rule_repo,
        alert_notification_repo,
        delivery_repo,
        notification_sender,
        workspace_repo,
    )


@pytest.fixture
def replay_delivery(
    delivery_repo: FakeMessageDeliveryRepository,
    message_repo: FakeWebhookMessageRepository,
    replay_job_repo: FakeReplayJobRepository,
    task_queue: FakeTaskQueue,
) -> ReplayDelivery:
    return ReplayDelivery(delivery_repo, message_repo, replay_job_repo, task_queue)


@pytest.fixture
def analytics_use_cases(
    stats_repo: FakeDeliveryStatsRepository,
    delivery_repo: FakeMessageDeliveryRepository,
    endpoint_repo: FakeEndpointRepository,
) -> AnalyticsUseCases:
    return AnalyticsUseCases(stats_repo, delivery_repo, endpoint_repo)


@pytest.fixture
def aggregate_delivery_stats(
    stats_repo: FakeDeliveryStatsRepository,
) -> AggregateDeliveryStats:
    return AggregateDeliveryStats(stats_repo)


@pytest.fixture
def list_deliveries(
    delivery_repo: FakeMessageDeliveryRepository,
    message_repo: FakeWebhookMessageRepository,
    attempt_repo: FakeDeliveryAttemptRepository,
) -> ListDeliveries:
    return ListDeliveries(delivery_repo, message_repo, attempt_repo)


# --- Phase 6 fakes (membership / invitations / audit) ---


class FakeWorkspaceMemberRepository(WorkspaceMemberRepository):
    def __init__(self) -> None:
        # Keyed on the composite natural key (workspace_id, user_id) — no surrogate id.
        self.saved: dict[tuple[UUID, UUID], WorkspaceMember] = {}
        # When set, save() simulates the composite UK rejecting a concurrent insert:
        # it records a "winner" row (as if another txn committed first) then raises,
        # so the accept-flow's DuplicateWorkspaceMemberError branch can be exercised.
        self.raise_duplicate_on_save: bool = False

    async def save(self, member: WorkspaceMember) -> None:
        if self.raise_duplicate_on_save:
            self.saved.setdefault(
                (member.workspace_id, member.user_id), copy.deepcopy(member)
            )
            raise DuplicateWorkspaceMemberError()
        # Upsert on the composite key (mirrors the real repo's merge): re-saving a
        # member changes only their role.
        self.saved[(member.workspace_id, member.user_id)] = copy.deepcopy(member)

    async def get(self, workspace_id: UUID, user_id: UUID) -> WorkspaceMember | None:
        return copy.deepcopy(self.saved.get((workspace_id, user_id)))

    async def list_by_workspace(self, workspace_id: UUID) -> list[WorkspaceMember]:
        # Mirror the real repo's created_at ASC ordering (oldest-first) so unit tests
        # exercise the same contract the API returns.
        rows = [
            copy.deepcopy(m)
            for (ws_id, _), m in self.saved.items()
            if ws_id == workspace_id
        ]
        rows.sort(key=lambda m: m.created_at)
        return rows

    async def list_for_user(self, user_id: UUID) -> list[WorkspaceMember]:
        return [
            copy.deepcopy(m) for (_, u_id), m in self.saved.items() if u_id == user_id
        ]

    async def delete(self, workspace_id: UUID, user_id: UUID) -> None:
        self.saved.pop((workspace_id, user_id), None)


class FakeInvitationRepository(InvitationRepository):
    def __init__(self) -> None:
        self.saved: dict[UUID, Invitation] = {}

    async def save(self, invitation: Invitation) -> None:
        self.saved[invitation.id] = copy.deepcopy(invitation)

    async def get_by_id(self, invitation_id: UUID) -> Invitation | None:
        return copy.deepcopy(self.saved.get(invitation_id))

    async def get_by_token_hash(self, token_hash: str) -> Invitation | None:
        return copy.deepcopy(
            next((i for i in self.saved.values() if i.token_hash == token_hash), None)
        )

    async def list_by_workspace(self, workspace_id: UUID) -> list[Invitation]:
        # Mirror the real repo's created_at DESC (newest-first) ordering so unit tests
        # exercise the same contract the API returns.
        rows = [
            copy.deepcopy(i)
            for i in self.saved.values()
            if i.workspace_id == workspace_id
        ]
        rows.sort(key=lambda i: i.created_at, reverse=True)
        return rows

    async def delete(self, invitation_id: UUID) -> None:
        self.saved.pop(invitation_id, None)


class FakeAuditLogRepository(AuditLogRepository):
    """Append-only, like the real table — no update/delete surface."""

    def __init__(self) -> None:
        self.saved: list[AuditLog] = []

    async def save(self, audit_log: AuditLog) -> None:
        self.saved.append(copy.deepcopy(audit_log))

    async def list_by_workspace(
        self,
        workspace_id: UUID,
        *,
        action: str | None = None,
        resource_type: str | None = None,
        since: datetime | None = None,
        until: datetime | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[AuditLog]:
        rows = [
            log
            for log in self.saved
            if log.workspace_id == workspace_id
            and (action is None or log.action == action)
            and (resource_type is None or log.resource_type == resource_type)
            and (since is None or log.created_at >= since)
            and (until is None or log.created_at < until)
        ]
        # Mirror the real repo's total order: created_at DESC, then id ASC as the
        # tiebreaker (stable sort — sort by id first, then by created_at desc).
        rows.sort(key=lambda log: log.id)
        rows.sort(key=lambda log: log.created_at, reverse=True)
        return [copy.deepcopy(log) for log in rows[offset : offset + limit]]


class FakeEmailSender(EmailSender):
    """Records every send; can be told to fail to exercise the transport-error path."""

    def __init__(self) -> None:
        self.sent: list[tuple[str, str, str]] = []  # (to, subject, body)
        self.fail: bool = False

    async def send(self, to: str, subject: str, body: str) -> None:
        if self.fail:
            raise RuntimeError("simulated SMTP failure")
        self.sent.append((to, subject, body))


@pytest.fixture
def workspace_member_repo() -> FakeWorkspaceMemberRepository:
    return FakeWorkspaceMemberRepository()


@pytest.fixture
def invitation_repo() -> FakeInvitationRepository:
    return FakeInvitationRepository()


@pytest.fixture
def audit_log_repo() -> FakeAuditLogRepository:
    return FakeAuditLogRepository()


@pytest.fixture
def email_sender() -> FakeEmailSender:
    return FakeEmailSender()


@pytest.fixture
def record_audit(audit_log_repo: FakeAuditLogRepository) -> RecordAudit:
    # Real helper over the fake repo — pure orchestration, exercised for real.
    return RecordAudit(audit_log_repo)


@pytest.fixture
def workspace_member_use_cases(
    workspace_member_repo: FakeWorkspaceMemberRepository,
    workspace_repo: FakeWorkspaceRepository,
    user_repo: FakeUserRepository,
    invitation_repo: FakeInvitationRepository,
    record_audit: RecordAudit,
    api_key_repo: FakeApiKeyRepository,
) -> WorkspaceMemberUseCases:
    return WorkspaceMemberUseCases(
        workspace_member_repo,
        workspace_repo,
        user_repo,
        invitation_repo,
        record_audit,
        api_key_repo,
    )


@pytest.fixture
def invitation_use_cases(
    invitation_repo: FakeInvitationRepository,
    workspace_member_repo: FakeWorkspaceMemberRepository,
    user_repo: FakeUserRepository,
    email_sender: FakeEmailSender,
    password_hasher: FakePasswordHasher,
    record_audit: RecordAudit,
) -> InvitationUseCases:
    return InvitationUseCases(
        invitation_repo,
        workspace_member_repo,
        user_repo,
        InvitationTokenGenerator(),
        email_sender,
        password_hasher,
        record_audit,
        public_base_url="https://hookforge.example",
    )


@pytest.fixture
def audit_log_use_cases(audit_log_repo: FakeAuditLogRepository) -> AuditLogUseCases:
    return AuditLogUseCases(audit_log_repo)
