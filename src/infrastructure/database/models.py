"""SQLAlchemy models — auth tables (Phase 2) and webhook-engine tables (Phase 3).

All ORM models live in this single module and share `Base.metadata`.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    text,
)
from sqlalchemy.dialects.postgresql import INET, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from infrastructure.database.base import Base


class UserModel(Base):
    __tablename__ = "users"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    email: Mapped[str] = mapped_column(String, unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    last_login_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )


class WorkspaceModel(Base):
    __tablename__ = "workspaces"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    name: Mapped[str] = mapped_column(String, nullable=False)
    owner_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )


class ApiKeyModel(Base):
    __tablename__ = "api_keys"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    # Postgres does not auto-index FKs; `get_by_workspace_id` needs this index.
    workspace_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("workspaces.id"), index=True, nullable=False
    )
    # Critical auth path: every API-key request looks up by hash.
    key_hash: Mapped[str] = mapped_column(
        String, unique=True, index=True, nullable=False
    )
    name: Mapped[str] = mapped_column(String, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    last_used_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )


class EndpointModel(Base):
    __tablename__ = "endpoints"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    # Postgres does not auto-index FKs; `get_by_workspace_id` needs this index.
    workspace_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("workspaces.id"), index=True, nullable=False
    )
    url: Mapped[str] = mapped_column(String, nullable=False)
    secret: Mapped[str] = mapped_column(String, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    failure_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    max_failure_count: Mapped[int] = mapped_column(Integer, default=5, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    # NOTE: no event_types column — subscriptions are normalized into
    # endpoint_subscriptions so `get_active_by_event_type` is an indexed JOIN,
    # not a JSON scan. The aggregate's list view is rebuilt by the repository.


class EndpointSubscriptionModel(Base):
    __tablename__ = "endpoint_subscriptions"

    # Pure association rows: the composite PK IS the UK (endpoint_id, event_type).
    # CASCADE: subscriptions are aggregate parts with no audit value of their own.
    endpoint_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("endpoints.id", ondelete="CASCADE"), primary_key=True
    )
    # `get_active_by_event_type` JOINs on this column; it needs the index.
    event_type: Mapped[str] = mapped_column(String, primary_key=True, index=True)


class WebhookMessageModel(Base):
    __tablename__ = "webhook_messages"
    __table_args__ = (
        # Idempotency backstop: partial UK — NULL keys are exempt (a UK over
        # nullable columns would otherwise allow only limited NULL semantics).
        Index(
            "ix_webhook_messages_workspace_idempotency",
            "workspace_id",
            "idempotency_key",
            unique=True,
            postgresql_where=text("idempotency_key IS NOT NULL"),
        ),
        # Phase 4 support index: bounds the live-24h analytics window and the
        # date-filtered GET /deliveries listing (both scope by workspace + time).
        Index(
            "ix_webhook_messages_workspace_created",
            "workspace_id",
            "created_at",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    workspace_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("workspaces.id"), index=True, nullable=False
    )
    event_type: Mapped[str] = mapped_column(String, nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    idempotency_key: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )


class MessageDeliveryModel(Base):
    __tablename__ = "message_deliveries"
    __table_args__ = (
        UniqueConstraint(
            "webhook_message_id",
            "endpoint_id",
            name="uq_message_deliveries_message_endpoint",
        ),
        # The retry scanner's whole world: partial index over exactly the rows
        # `get_pending_retries` selects (status='pending' AND next_retry_at <= now).
        Index(
            "ix_message_deliveries_pending_retry",
            "status",
            "next_retry_at",
            postgresql_where=text("status = 'pending'"),
        ),
        # Phase 4 support index: endpoint/status-filtered delivery listing.
        Index(
            "ix_message_deliveries_endpoint_status_completed",
            "endpoint_id",
            "status",
            "completed_at",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    webhook_message_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("webhook_messages.id"), nullable=False
    )
    endpoint_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("endpoints.id"), nullable=False
    )
    # DeliveryStatus StrEnum stored as plain string — no Postgres ENUM type, so
    # adding a status never needs a migration.
    status: Mapped[str] = mapped_column(String, nullable=False)
    attempt_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    next_retry_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    claimed_until: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_http_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)


class DeliveryAttemptModel(Base):
    __tablename__ = "delivery_attempts"
    __table_args__ = (
        # `get_by_message_delivery_id` returns the attempt history in order.
        Index(
            "ix_delivery_attempts_delivery_attempt",
            "message_delivery_id",
            "attempt_number",
        ),
        # Phase 4 support index: attempts are the source of truth for failure/latency
        # analytics (a delivery only ever persists as pending/success/dead_letter, so
        # failed *attempts* — not delivery status — are what alerting and rollups
        # count). Bounds the window scans by status + time.
        Index(
            "ix_delivery_attempts_status_attempted",
            "status",
            "attempted_at",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    message_delivery_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("message_deliveries.id"), nullable=False
    )
    attempt_number: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String, nullable=False)
    http_status_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    response_body: Mapped[str | None] = mapped_column(Text, nullable=True)
    latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    attempted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )


class AlertRuleModel(Base):
    __tablename__ = "alert_rules"
    __table_args__ = (
        # Endpoint-targeted rule lookup during evaluation.
        Index("ix_alert_rules_endpoint_id", "endpoint_id"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    # Postgres does not auto-index FKs; workspace-scoped reads need this index.
    workspace_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("workspaces.id"), index=True, nullable=False
    )
    # NULL = the rule watches every endpoint in the workspace.
    endpoint_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("endpoints.id"), nullable=True
    )
    failure_threshold: Mapped[int] = mapped_column(Integer, nullable=False)
    window_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    # AlertChannel StrEnum + AlertDestination VO stored as plain strings — a new
    # channel is a new adapter, not a migration.
    channel: Mapped[str] = mapped_column(String, nullable=False)
    destination: Mapped[str] = mapped_column(String, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )


class AlertDestinationCooldownModel(Base):
    __tablename__ = "alert_destination_cooldowns"

    workspace_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True
    )
    channel: Mapped[str] = mapped_column(String, primary_key=True)
    destination: Mapped[str] = mapped_column(String, primary_key=True)
    last_sent_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )


class AlertNotificationModel(Base):
    __tablename__ = "alert_notifications"
    __table_args__ = (
        # The cooldown probe: last successful send per rule (last_sent_for_rule).
        Index(
            "ix_alert_notifications_rule_sent",
            "alert_rule_id",
            "sent_at",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    alert_rule_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("alert_rules.id"), nullable=False
    )
    # Nullable by design (erd.md §5): windowed alerts are a count over a window, not
    # tied to one delivery, so this stays NULL — reserved for a future per-delivery alert.
    message_delivery_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("message_deliveries.id"), nullable=True
    )
    status: Mapped[str] = mapped_column(String, nullable=False)
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class ReplayJobModel(Base):
    __tablename__ = "replay_jobs"
    __table_args__ = (
        # "Was this delivery replayed?" lookup.
        Index("ix_replay_jobs_original_delivery", "original_delivery_id"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    workspace_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("workspaces.id"), index=True, nullable=False
    )
    actor_user_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("users.id"), nullable=False
    )
    original_delivery_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("message_deliveries.id"), nullable=False
    )
    new_delivery_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("message_deliveries.id"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )


class DeliveryStatsDailyModel(Base):
    __tablename__ = "delivery_stats_daily"
    __table_args__ = (
        # One sealed row per (workspace, endpoint, day) — the upsert conflict target.
        UniqueConstraint(
            "workspace_id",
            "endpoint_id",
            "stat_date",
            name="uq_delivery_stats_daily_ws_endpoint_date",
        ),
        # The overview read across a workspace's endpoints for a date range.
        Index(
            "ix_delivery_stats_daily_workspace_date",
            "workspace_id",
            "stat_date",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    workspace_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("workspaces.id"), index=True, nullable=False
    )
    endpoint_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("endpoints.id"), nullable=False
    )
    stat_date: Mapped[date] = mapped_column(Date, nullable=False)
    success_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    failure_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # Nullable: a day with no measured latencies has no percentile.
    p50_latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    p95_latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)


# --- Phase 6: membership, invitations, audit ---


class WorkspaceMemberModel(Base):
    __tablename__ = "workspace_members"

    # Composite natural PK (workspace_id, user_id) — no surrogate id (mirrors
    # EndpointSubscriptionModel). Its btree index leads with workspace_id, so
    # workspace-scoped reads (list_by_workspace) and the workspaces FK need no extra
    # index. CASCADE: a deleted workspace drops its memberships (they have no value
    # of their own).
    workspace_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True
    )
    # user_id is the SECOND PK column, so the PK index does not serve lookups by it —
    # its own index backs list_for_user and the users FK.
    user_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("users.id"), primary_key=True, index=True
    )
    # Role StrEnum stored as a plain string — a new role is never a migration.
    role: Mapped[str] = mapped_column(String, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )


class InvitationModel(Base):
    __tablename__ = "invitations"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    # CASCADE: pending invites to a deleted workspace are worthless.
    workspace_id: Mapped[UUID] = mapped_column(
        Uuid,
        ForeignKey("workspaces.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    email: Mapped[str] = mapped_column(String, nullable=False)
    role: Mapped[str] = mapped_column(String, nullable=False)
    # The accept-flow lookup key AND the sole uniqueness on invitations (erd.md §5):
    # there is no (workspace_id, email) UK — idempotency comes from the member UK.
    token_hash: Mapped[str] = mapped_column(
        String, unique=True, index=True, nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )


class AuditLogModel(Base):
    __tablename__ = "audit_logs"
    __table_args__ = (
        # Serves the workspace-scoped, newest-first listing; its leading column also
        # covers workspace_id-prefix / FK lookups, so no separate workspace_id index.
        Index(
            "ix_audit_logs_workspace_created",
            "workspace_id",
            text("created_at DESC"),
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    workspace_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("workspaces.id"), nullable=False
    )
    actor_user_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("users.id"), nullable=False
    )
    action: Mapped[str] = mapped_column(String, nullable=False)
    resource_type: Mapped[str] = mapped_column(String, nullable=False)
    resource_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    # `metadata` is reserved on the Declarative Base, so map the attribute to a
    # non-reserved name while keeping the column named `metadata` (erd.md §5).
    metadata_: Mapped[dict[str, Any]] = mapped_column("metadata", JSONB, nullable=False)
    # New column type for this repo: a plain-str INET (asyncpg would otherwise hand
    # back ipaddress objects the mappers would juggle). Nullable: a non-HTTP actor
    # has no IP.
    ip_address: Mapped[str | None] = mapped_column(INET, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
