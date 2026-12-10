"""Typed response models — frozen dataclasses that mirror the API's response schemas.

Hand-written on stdlib (``dataclasses``/``datetime``) rather than generated, because
the SDK's sole runtime dependency is ``httpx`` (faza5 § B): the usual OpenAPI
generators emit ``attrs``-based models, which would add a runtime dep the package
deliberately avoids. The committed ``openapi.json`` + the ``contract.yml`` drift gate
keep the server contract honest; these models mirror it and are covered by unit tests.

IDs are surfaced as ``str`` (opaque identifiers); timestamps are parsed to
timezone-aware ``datetime``. Every model has a ``from_wire`` constructor that reads the
snake_case JSON body.
"""

from __future__ import annotations

from dataclasses import dataclass, fields
from datetime import datetime
from typing import Any


def _dt(value: str) -> datetime:
    """Parse an ISO-8601 timestamp (tolerating a trailing ``Z``) to an aware datetime."""
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _opt_dt(value: Any) -> datetime | None:
    return None if value is None else _dt(value)


@dataclass(frozen=True)
class EventSendResult:
    """Result of ``events.send``. ``duplicate`` is True on an idempotency hit (the
    server returned 200 with the existing message instead of dispatching a new one)."""

    message_id: str
    delivery_ids: list[str]
    duplicate: bool

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> EventSendResult:
        return cls(
            message_id=str(data["message_id"]),
            delivery_ids=[str(x) for x in data["delivery_ids"]],
            duplicate=bool(data["duplicate"]),
        )


@dataclass(frozen=True)
class Endpoint:
    """A webhook endpoint (read model — never carries the signing secret)."""

    id: str
    url: str
    event_types: list[str]
    is_active: bool
    failure_count: int
    created_at: datetime

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> Endpoint:
        return cls(
            id=str(data["id"]),
            url=data["url"],
            event_types=[str(x) for x in data["event_types"]],
            is_active=bool(data["is_active"]),
            failure_count=int(data["failure_count"]),
            created_at=_dt(data["created_at"]),
        )


@dataclass(frozen=True)
class EndpointCreated(Endpoint):
    """The create-only response: the signing ``secret`` is shown exactly once here."""

    secret: str

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> EndpointCreated:
        # Reuse the parent parse so the shared fields have a single source of truth;
        # the create-only response just adds ``secret``.
        base = Endpoint.from_wire(data)
        return cls(
            **{f.name: getattr(base, f.name) for f in fields(base)},
            secret=data["secret"],
        )


@dataclass(frozen=True)
class ApiKey:
    """An API key (list/read model — never exposes the hash or the raw key)."""

    id: str
    name: str
    is_active: bool
    created_at: datetime
    last_used_at: datetime | None
    expires_at: datetime | None

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> ApiKey:
        return cls(
            id=str(data["id"]),
            name=data["name"],
            is_active=bool(data["is_active"]),
            created_at=_dt(data["created_at"]),
            last_used_at=_opt_dt(data.get("last_used_at")),
            expires_at=_opt_dt(data.get("expires_at")),
        )


@dataclass(frozen=True)
class ApiKeyCreated:
    """The create-only response: ``raw_key`` is returned exactly once."""

    id: str
    name: str
    raw_key: str
    created_at: datetime

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> ApiKeyCreated:
        return cls(
            id=str(data["id"]),
            name=data["name"],
            raw_key=data["raw_key"],
            created_at=_dt(data["created_at"]),
        )


@dataclass(frozen=True)
class Delivery:
    """One message->endpoint delivery and its current retry state."""

    id: str
    webhook_message_id: str
    endpoint_id: str
    status: str
    attempt_count: int
    next_retry_at: datetime | None
    completed_at: datetime | None
    last_http_status: int | None
    last_latency_ms: int | None

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> Delivery:
        return cls(
            id=str(data["id"]),
            webhook_message_id=str(data["webhook_message_id"]),
            endpoint_id=str(data["endpoint_id"]),
            status=data["status"],
            attempt_count=int(data["attempt_count"]),
            next_retry_at=_opt_dt(data.get("next_retry_at")),
            completed_at=_opt_dt(data.get("completed_at")),
            last_http_status=data.get("last_http_status"),
            last_latency_ms=data.get("last_latency_ms"),
        )


@dataclass(frozen=True)
class DeliveryAttempt:
    """One append-only attempt in a delivery's log."""

    id: str
    message_delivery_id: str
    attempt_number: int
    status: str
    http_status_code: int | None
    response_body: str | None
    latency_ms: int | None
    attempted_at: datetime

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> DeliveryAttempt:
        return cls(
            id=str(data["id"]),
            message_delivery_id=str(data["message_delivery_id"]),
            attempt_number=int(data["attempt_number"]),
            status=data["status"],
            http_status_code=data.get("http_status_code"),
            response_body=data.get("response_body"),
            latency_ms=data.get("latency_ms"),
            attempted_at=_dt(data["attempted_at"]),
        )


@dataclass(frozen=True)
class ReplayResult:
    """The outcome of a replay: replay clones the message, so ``new_delivery_id`` is a
    brand-new delivery (the original history is untouched)."""

    new_delivery_id: str
    replay_job_id: str

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> ReplayResult:
        return cls(
            new_delivery_id=str(data["new_delivery_id"]),
            replay_job_id=str(data["replay_job_id"]),
        )


@dataclass(frozen=True)
class AnalyticsOverview:
    """Workspace-wide delivery rollup."""

    total_events: int
    success_rate: float
    p50_latency_ms: int | None
    p95_latency_ms: int | None
    failed_last_24h: int
    endpoints_active: int
    endpoints_disabled: int

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> AnalyticsOverview:
        return cls(
            total_events=int(data["total_events"]),
            success_rate=float(data["success_rate"]),
            p50_latency_ms=data.get("p50_latency_ms"),
            p95_latency_ms=data.get("p95_latency_ms"),
            failed_last_24h=int(data["failed_last_24h"]),
            endpoints_active=int(data["endpoints_active"]),
            endpoints_disabled=int(data["endpoints_disabled"]),
        )


@dataclass(frozen=True)
class EndpointAnalytics:
    """Per-endpoint rollup. ``failure_reasons`` is the last-24h slice only."""

    success_rate: float
    p50_latency_ms: int | None
    p95_latency_ms: int | None
    total_deliveries: int
    last_failure: datetime | None
    failure_reasons: dict[str, int]

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> EndpointAnalytics:
        return cls(
            success_rate=float(data["success_rate"]),
            p50_latency_ms=data.get("p50_latency_ms"),
            p95_latency_ms=data.get("p95_latency_ms"),
            total_deliveries=int(data["total_deliveries"]),
            last_failure=_opt_dt(data.get("last_failure")),
            failure_reasons=dict(data.get("failure_reasons") or {}),
        )


@dataclass(frozen=True)
class AlertRule:
    """An alert rule. ``endpoint_id`` is None when the rule spans every endpoint."""

    id: str
    endpoint_id: str | None
    failure_threshold: int
    window_minutes: int
    channel: str
    destination: str
    is_active: bool
    created_at: datetime

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> AlertRule:
        endpoint_id = data.get("endpoint_id")
        return cls(
            id=str(data["id"]),
            endpoint_id=None if endpoint_id is None else str(endpoint_id),
            failure_threshold=int(data["failure_threshold"]),
            window_minutes=int(data["window_minutes"]),
            channel=data["channel"],
            destination=data["destination"],
            is_active=bool(data["is_active"]),
            created_at=_dt(data["created_at"]),
        )


@dataclass(frozen=True)
class AlertNotification:
    """One entry in the alert-notification (send/cooldown) ledger."""

    id: str
    alert_rule_id: str
    message_delivery_id: str | None
    status: str
    sent_at: datetime

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> AlertNotification:
        message_delivery_id = data.get("message_delivery_id")
        return cls(
            id=str(data["id"]),
            alert_rule_id=str(data["alert_rule_id"]),
            message_delivery_id=(
                None if message_delivery_id is None else str(message_delivery_id)
            ),
            status=data["status"],
            sent_at=_dt(data["sent_at"]),
        )


@dataclass(frozen=True)
class TokenPair:
    """The tokens returned by login/refresh. ``expires_in`` is seconds until the
    access token expires."""

    access_token: str
    refresh_token: str
    token_type: str
    expires_in: int

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> TokenPair:
        return cls(
            access_token=data["access_token"],
            refresh_token=data["refresh_token"],
            token_type=data.get("token_type", "bearer"),
            expires_in=int(data["expires_in"]),
        )


@dataclass(frozen=True)
class RegisterResult:
    """The ids returned by register (no tokens — call ``auth.login`` next)."""

    user_id: str
    workspace_id: str

    @classmethod
    def from_wire(cls, data: dict[str, Any]) -> RegisterResult:
        return cls(
            user_id=str(data["user_id"]),
            workspace_id=str(data["workspace_id"]),
        )
