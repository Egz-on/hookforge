"""phase3 engine

Revision ID: 4c14ba5395ff
Revises: f868eb41a423
Create Date: 2026-07-17 02:03:55.843996

Creates the 5 Phase 3 webhook-engine tables. `create_table` order respects the
FKs: endpoints -> endpoint_subscriptions; webhook_messages + endpoints ->
message_deliveries -> delivery_attempts.
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB


# revision identifiers, used by Alembic.
revision: str = "4c14ba5395ff"
down_revision: Union[str, Sequence[str], None] = "f868eb41a423"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "endpoints",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("url", sa.String(), nullable=False),
        sa.Column("secret", sa.String(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("failure_count", sa.Integer(), nullable=False),
        sa.Column("max_failure_count", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_endpoints_workspace_id"), "endpoints", ["workspace_id"], unique=False
    )

    op.create_table(
        "endpoint_subscriptions",
        sa.Column("endpoint_id", sa.Uuid(), nullable=False),
        sa.Column("event_type", sa.String(), nullable=False),
        sa.ForeignKeyConstraint(["endpoint_id"], ["endpoints.id"], ondelete="CASCADE"),
        # Composite PK doubles as the UK (endpoint_id, event_type).
        sa.PrimaryKeyConstraint("endpoint_id", "event_type"),
    )
    op.create_index(
        op.f("ix_endpoint_subscriptions_event_type"),
        "endpoint_subscriptions",
        ["event_type"],
        unique=False,
    )

    op.create_table(
        "webhook_messages",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("event_type", sa.String(), nullable=False),
        sa.Column("payload", JSONB(), nullable=False),
        sa.Column("idempotency_key", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_webhook_messages_workspace_id"),
        "webhook_messages",
        ["workspace_id"],
        unique=False,
    )
    # Idempotency backstop: partial unique index — NULL keys are exempt.
    op.create_index(
        "ix_webhook_messages_workspace_idempotency",
        "webhook_messages",
        ["workspace_id", "idempotency_key"],
        unique=True,
        postgresql_where=sa.text("idempotency_key IS NOT NULL"),
    )

    op.create_table(
        "message_deliveries",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("webhook_message_id", sa.Uuid(), nullable=False),
        sa.Column("endpoint_id", sa.Uuid(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("attempt_count", sa.Integer(), nullable=False),
        sa.Column("next_retry_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_http_status", sa.Integer(), nullable=True),
        sa.Column("last_latency_ms", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(["webhook_message_id"], ["webhook_messages.id"]),
        sa.ForeignKeyConstraint(["endpoint_id"], ["endpoints.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "webhook_message_id",
            "endpoint_id",
            name="uq_message_deliveries_message_endpoint",
        ),
    )
    # The retry scanner's whole world: covers exactly the rows
    # `get_pending_retries` selects (status='pending' AND next_retry_at <= now).
    op.create_index(
        "ix_message_deliveries_pending_retry",
        "message_deliveries",
        ["status", "next_retry_at"],
        unique=False,
        postgresql_where=sa.text("status = 'pending'"),
    )

    op.create_table(
        "delivery_attempts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("message_delivery_id", sa.Uuid(), nullable=False),
        sa.Column("attempt_number", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("http_status_code", sa.Integer(), nullable=True),
        sa.Column("response_body", sa.Text(), nullable=True),
        sa.Column("latency_ms", sa.Integer(), nullable=True),
        sa.Column("attempted_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["message_delivery_id"], ["message_deliveries.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_delivery_attempts_delivery_attempt",
        "delivery_attempts",
        ["message_delivery_id", "attempt_number"],
        unique=False,
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(
        "ix_delivery_attempts_delivery_attempt", table_name="delivery_attempts"
    )
    op.drop_table("delivery_attempts")
    op.drop_index(
        "ix_message_deliveries_pending_retry", table_name="message_deliveries"
    )
    op.drop_table("message_deliveries")
    op.drop_index(
        "ix_webhook_messages_workspace_idempotency", table_name="webhook_messages"
    )
    op.drop_index(
        op.f("ix_webhook_messages_workspace_id"), table_name="webhook_messages"
    )
    op.drop_table("webhook_messages")
    op.drop_index(
        op.f("ix_endpoint_subscriptions_event_type"),
        table_name="endpoint_subscriptions",
    )
    op.drop_table("endpoint_subscriptions")
    op.drop_index(op.f("ix_endpoints_workspace_id"), table_name="endpoints")
    op.drop_table("endpoints")
