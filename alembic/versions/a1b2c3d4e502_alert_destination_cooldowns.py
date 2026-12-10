"""Keep recipient cooldowns independent of alert rule identity.

Revision ID: a1b2c3d4e502
Revises: a1b2c3d4e501
"""

from alembic import op
import sqlalchemy as sa

revision = "a1b2c3d4e502"
down_revision = "a1b2c3d4e501"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "alert_destination_cooldowns",
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("channel", sa.String(), nullable=False),
        sa.Column("destination", sa.String(), nullable=False),
        sa.Column("last_sent_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id"], ["workspaces.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("workspace_id", "channel", "destination"),
    )
    # Preserve the best available historical successful-send boundary on upgrade.
    op.execute("""
        INSERT INTO alert_destination_cooldowns (workspace_id, channel, destination, last_sent_at)
        SELECT r.workspace_id, r.channel, lower(r.destination), max(n.sent_at)
        FROM alert_rules r JOIN alert_notifications n ON n.alert_rule_id = r.id
        WHERE n.status = 'sent'
        GROUP BY r.workspace_id, r.channel, lower(r.destination)
    """)


def downgrade() -> None:
    op.drop_table("alert_destination_cooldowns")
