"""Separate queue claims from receiver retry backoff.

Revision ID: a1b2c3d4e501
Revises: 9d08d4b55012
"""

from alembic import op
import sqlalchemy as sa

revision = "a1b2c3d4e501"
down_revision = "9d08d4b55012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "message_deliveries",
        sa.Column("claimed_until", sa.DateTime(timezone=True), nullable=True),
    )
    # Existing first-attempt rescue timestamps are leases, not retry backoffs.
    # Failed attempts retain their schedule untouched.
    op.execute(
        "UPDATE message_deliveries SET claimed_until = next_retry_at, next_retry_at = CURRENT_TIMESTAMP WHERE status = 'pending' AND attempt_count = 0 AND next_retry_at IS NOT NULL"
    )


def downgrade() -> None:
    op.drop_column("message_deliveries", "claimed_until")
