"""phase6 multiuser

Revision ID: 9d08d4b55012
Revises: 52fc24d6df2e
Create Date: 2026-07-20 00:00:00.000000

Creates the 3 Phase 6 tables (workspace_members, invitations, audit_logs) and then
BACKFILLS an `owner` membership for every existing workspace. The backfill is not
optional: the auth path stops calling `get_by_owner` and starts requiring a
`workspace_members` row, so without it every existing user is locked out the moment
the new auth code ships (faza6 §In-depth D). `workspaces.owner_id` is kept as the
creator marker (erd.md §9) — it is not dropped.

`create_table` order is free here (all three reference existing workspaces/users).
`workspace_members` uses the composite natural PK `(workspace_id, user_id)` with no
surrogate id; `audit_logs.metadata` is JSONB and `ip_address` is INET (new for this
schema); the `(workspace_id, created_at DESC)` index serves the newest-first listing.
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


# revision identifiers, used by Alembic.
revision: str = "9d08d4b55012"
down_revision: Union[str, Sequence[str], None] = "52fc24d6df2e"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "workspace_members",
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("role", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        # A deleted workspace drops its memberships.
        sa.ForeignKeyConstraint(
            ["workspace_id"], ["workspaces.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        # Composite natural PK — the uniqueness IS the key (no surrogate id).
        sa.PrimaryKeyConstraint("workspace_id", "user_id"),
    )
    # user_id is the second PK column, so it needs its own index (list_for_user + FK).
    op.create_index(
        op.f("ix_workspace_members_user_id"),
        "workspace_members",
        ["user_id"],
        unique=False,
    )

    op.create_table(
        "invitations",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("email", sa.String(), nullable=False),
        sa.Column("role", sa.String(), nullable=False),
        sa.Column("token_hash", sa.String(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id"], ["workspaces.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_invitations_workspace_id"),
        "invitations",
        ["workspace_id"],
        unique=False,
    )
    # token_hash is the sole uniqueness on invitations (erd.md §5).
    op.create_index(
        op.f("ix_invitations_token_hash"),
        "invitations",
        ["token_hash"],
        unique=True,
    )

    op.create_table(
        "audit_logs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("actor_user_id", sa.Uuid(), nullable=False),
        sa.Column("action", sa.String(), nullable=False),
        sa.Column("resource_type", sa.String(), nullable=False),
        sa.Column("resource_id", sa.Uuid(), nullable=True),
        sa.Column("metadata", postgresql.JSONB(), nullable=False),
        sa.Column("ip_address", postgresql.INET(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"]),
        sa.ForeignKeyConstraint(["actor_user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    # Serves the workspace-scoped, newest-first audit listing; its leading column
    # also covers workspace_id-prefix / FK lookups.
    op.create_index(
        "ix_audit_logs_workspace_created",
        "audit_logs",
        ["workspace_id", sa.text("created_at DESC")],
        unique=False,
    )

    # --- Owner -> member backfill (faza6 §In-depth D) -----------------------
    # Every existing workspace gets an `owner` membership for its creator, so no
    # user is locked out when the membership-verified auth path ships.
    # ON CONFLICT DO NOTHING keeps the backfill idempotent: a replay against a DB that
    # already holds these memberships (a re-stamp, a partial-then-retried deploy, or a
    # pre-seeded environment) is a no-op instead of aborting on the composite PK.
    op.execute(
        """
        INSERT INTO workspace_members (workspace_id, user_id, role, created_at)
        SELECT id, owner_id, 'owner', now() FROM workspaces
        ON CONFLICT (workspace_id, user_id) DO NOTHING
        """
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("ix_audit_logs_workspace_created", table_name="audit_logs")
    op.drop_table("audit_logs")

    op.drop_index(op.f("ix_invitations_token_hash"), table_name="invitations")
    op.drop_index(op.f("ix_invitations_workspace_id"), table_name="invitations")
    op.drop_table("invitations")

    op.drop_index(op.f("ix_workspace_members_user_id"), table_name="workspace_members")
    op.drop_table("workspace_members")
