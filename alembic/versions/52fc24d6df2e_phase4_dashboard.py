"""phase4 dashboard

Revision ID: 52fc24d6df2e
Revises: 4c14ba5395ff
Create Date: 2026-07-18 15:27:45.494029

Creates the 4 Phase 4 tables (alert_rules, alert_notifications, replay_jobs,
delivery_stats_daily) and 3 support indexes on the Phase-3 tables that the live-24h
analytics / alerting window scans rely on. `create_table` order respects the FKs:
alert_rules -> alert_notifications; replay_jobs and delivery_stats_daily reference
existing Phase-2/3 tables.
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "52fc24d6df2e"
down_revision: Union[str, Sequence[str], None] = "4c14ba5395ff"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "alert_rules",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("endpoint_id", sa.Uuid(), nullable=True),
        sa.Column("failure_threshold", sa.Integer(), nullable=False),
        sa.Column("window_minutes", sa.Integer(), nullable=False),
        sa.Column("channel", sa.String(), nullable=False),
        sa.Column("destination", sa.String(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"]),
        sa.ForeignKeyConstraint(["endpoint_id"], ["endpoints.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_alert_rules_workspace_id"),
        "alert_rules",
        ["workspace_id"],
        unique=False,
    )
    op.create_index(
        "ix_alert_rules_endpoint_id", "alert_rules", ["endpoint_id"], unique=False
    )

    op.create_table(
        "alert_notifications",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("alert_rule_id", sa.Uuid(), nullable=False),
        sa.Column("message_delivery_id", sa.Uuid(), nullable=True),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["alert_rule_id"], ["alert_rules.id"]),
        sa.ForeignKeyConstraint(["message_delivery_id"], ["message_deliveries.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    # The cooldown probe: last successful send per rule (last_sent_for_rule).
    op.create_index(
        "ix_alert_notifications_rule_sent",
        "alert_notifications",
        ["alert_rule_id", "sent_at"],
        unique=False,
    )

    op.create_table(
        "replay_jobs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("actor_user_id", sa.Uuid(), nullable=False),
        sa.Column("original_delivery_id", sa.Uuid(), nullable=False),
        sa.Column("new_delivery_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"]),
        sa.ForeignKeyConstraint(["actor_user_id"], ["users.id"]),
        sa.ForeignKeyConstraint(["original_delivery_id"], ["message_deliveries.id"]),
        sa.ForeignKeyConstraint(["new_delivery_id"], ["message_deliveries.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_replay_jobs_workspace_id"),
        "replay_jobs",
        ["workspace_id"],
        unique=False,
    )
    op.create_index(
        "ix_replay_jobs_original_delivery",
        "replay_jobs",
        ["original_delivery_id"],
        unique=False,
    )

    op.create_table(
        "delivery_stats_daily",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("endpoint_id", sa.Uuid(), nullable=False),
        sa.Column("stat_date", sa.Date(), nullable=False),
        sa.Column("success_count", sa.Integer(), nullable=False),
        sa.Column("failure_count", sa.Integer(), nullable=False),
        sa.Column("p50_latency_ms", sa.Integer(), nullable=True),
        sa.Column("p95_latency_ms", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"]),
        sa.ForeignKeyConstraint(["endpoint_id"], ["endpoints.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "workspace_id",
            "endpoint_id",
            "stat_date",
            name="uq_delivery_stats_daily_ws_endpoint_date",
        ),
    )
    op.create_index(
        op.f("ix_delivery_stats_daily_workspace_id"),
        "delivery_stats_daily",
        ["workspace_id"],
        unique=False,
    )
    op.create_index(
        "ix_delivery_stats_daily_workspace_date",
        "delivery_stats_daily",
        ["workspace_id", "stat_date"],
        unique=False,
    )

    # Support indexes on the Phase-3 tables the live-24h window / alerting scan use.
    op.create_index(
        "ix_webhook_messages_workspace_created",
        "webhook_messages",
        ["workspace_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_message_deliveries_endpoint_status_completed",
        "message_deliveries",
        ["endpoint_id", "status", "completed_at"],
        unique=False,
    )
    op.create_index(
        "ix_delivery_attempts_status_attempted",
        "delivery_attempts",
        ["status", "attempted_at"],
        unique=False,
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(
        "ix_delivery_attempts_status_attempted", table_name="delivery_attempts"
    )
    op.drop_index(
        "ix_message_deliveries_endpoint_status_completed",
        table_name="message_deliveries",
    )
    op.drop_index(
        "ix_webhook_messages_workspace_created", table_name="webhook_messages"
    )

    op.drop_index(
        "ix_delivery_stats_daily_workspace_date", table_name="delivery_stats_daily"
    )
    op.drop_index(
        op.f("ix_delivery_stats_daily_workspace_id"),
        table_name="delivery_stats_daily",
    )
    op.drop_table("delivery_stats_daily")

    op.drop_index("ix_replay_jobs_original_delivery", table_name="replay_jobs")
    op.drop_index(op.f("ix_replay_jobs_workspace_id"), table_name="replay_jobs")
    op.drop_table("replay_jobs")

    op.drop_index("ix_alert_notifications_rule_sent", table_name="alert_notifications")
    op.drop_table("alert_notifications")

    op.drop_index("ix_alert_rules_endpoint_id", table_name="alert_rules")
    op.drop_index(op.f("ix_alert_rules_workspace_id"), table_name="alert_rules")
    op.drop_table("alert_rules")
