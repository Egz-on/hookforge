"""Integration tests for the Phase 6 SQLAlchemy repositories (real Postgres).

Exercises the composite-PK upsert, the token_hash lookup, and — the parts a fake can't
prove — that JSONB `metadata` and the `INET` `ip_address` round-trip through Postgres
(INET comes back as an ipaddress object the mapper must coerce to a str), plus
workspace-scoped isolation and newest-first ordering.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.audit_log import AuditLog
from domain.entities.invitation import Invitation
from domain.entities.user import Email, User
from domain.entities.workspace import Workspace
from domain.entities.workspace_member import Role, WorkspaceMember
from infrastructure.database.repositories.sqlalchemy_audit_log_repository import (
    SqlAlchemyAuditLogRepository,
)
from infrastructure.database.repositories.sqlalchemy_invitation_repository import (
    SqlAlchemyInvitationRepository,
)
from infrastructure.database.repositories.sqlalchemy_user_repository import (
    SqlAlchemyUserRepository,
)
from infrastructure.database.repositories.sqlalchemy_workspace_member_repository import (
    SqlAlchemyWorkspaceMemberRepository,
)
from infrastructure.database.repositories.sqlalchemy_workspace_repository import (
    SqlAlchemyWorkspaceRepository,
)

pytestmark = pytest.mark.integration


async def _seed_user(session: AsyncSession) -> User:
    users = SqlAlchemyUserRepository(session)
    user = User(email=Email(f"{uuid4().hex[:10]}@example.com"), password_hash="h")
    await users.save(user)
    await session.flush()
    return user


async def _seed_workspace(session: AsyncSession, name: str = "Acme") -> Workspace:
    owner = await _seed_user(session)
    workspaces = SqlAlchemyWorkspaceRepository(session)
    workspace = Workspace(name=name, owner_id=owner.id)
    await workspaces.save(workspace)
    await session.flush()
    return workspace


class TestWorkspaceMemberRepository:
    async def test_save_get_round_trip(self, db_session: AsyncSession) -> None:
        repo = SqlAlchemyWorkspaceMemberRepository(db_session)
        ws = await _seed_workspace(db_session)
        user = await _seed_user(db_session)
        await repo.save(WorkspaceMember(ws.id, user.id, Role.MEMBER))

        got = await repo.get(ws.id, user.id)
        assert got is not None
        assert got.role is Role.MEMBER
        assert got.workspace_id == ws.id and got.user_id == user.id

    async def test_save_is_upsert_on_the_composite_key(
        self, db_session: AsyncSession
    ) -> None:
        repo = SqlAlchemyWorkspaceMemberRepository(db_session)
        ws = await _seed_workspace(db_session)
        user = await _seed_user(db_session)
        await repo.save(WorkspaceMember(ws.id, user.id, Role.MEMBER))
        await repo.save(WorkspaceMember(ws.id, user.id, Role.ADMIN))  # same PK

        members = await repo.list_by_workspace(ws.id)
        assert len(members) == 1  # no duplicate row
        assert members[0].role is Role.ADMIN  # role updated in place

    async def test_get_missing_returns_none(self, db_session: AsyncSession) -> None:
        repo = SqlAlchemyWorkspaceMemberRepository(db_session)
        assert await repo.get(uuid4(), uuid4()) is None

    async def test_list_by_workspace_is_scoped(self, db_session: AsyncSession) -> None:
        repo = SqlAlchemyWorkspaceMemberRepository(db_session)
        ws_a = await _seed_workspace(db_session, "A")
        ws_b = await _seed_workspace(db_session, "B")
        u1 = await _seed_user(db_session)
        u2 = await _seed_user(db_session)
        await repo.save(WorkspaceMember(ws_a.id, u1.id, Role.MEMBER))
        await repo.save(WorkspaceMember(ws_b.id, u2.id, Role.MEMBER))

        a_members = await repo.list_by_workspace(ws_a.id)
        assert {m.user_id for m in a_members} == {u1.id}  # B's member not present

    async def test_list_for_user_spans_workspaces(
        self, db_session: AsyncSession
    ) -> None:
        repo = SqlAlchemyWorkspaceMemberRepository(db_session)
        ws_a = await _seed_workspace(db_session, "A")
        ws_b = await _seed_workspace(db_session, "B")
        user = await _seed_user(db_session)
        await repo.save(WorkspaceMember(ws_a.id, user.id, Role.OWNER))
        await repo.save(WorkspaceMember(ws_b.id, user.id, Role.VIEWER))

        memberships = await repo.list_for_user(user.id)
        assert {(m.workspace_id, m.role) for m in memberships} == {
            (ws_a.id, Role.OWNER),
            (ws_b.id, Role.VIEWER),
        }

    async def test_list_for_user_is_scoped_to_that_user(
        self, db_session: AsyncSession
    ) -> None:
        # The no-header single-membership auto-resolve relies on this filter for
        # isolation: another user's membership in the same workspace must not leak in.
        repo = SqlAlchemyWorkspaceMemberRepository(db_session)
        ws = await _seed_workspace(db_session)
        me = await _seed_user(db_session)
        other = await _seed_user(db_session)
        await repo.save(WorkspaceMember(ws.id, me.id, Role.MEMBER))
        await repo.save(WorkspaceMember(ws.id, other.id, Role.ADMIN))

        mine = await repo.list_for_user(me.id)
        assert {m.user_id for m in mine} == {me.id}  # `other` is excluded

    async def test_delete_removes_the_membership(
        self, db_session: AsyncSession
    ) -> None:
        repo = SqlAlchemyWorkspaceMemberRepository(db_session)
        ws = await _seed_workspace(db_session)
        user = await _seed_user(db_session)
        await repo.save(WorkspaceMember(ws.id, user.id, Role.MEMBER))
        await repo.delete(ws.id, user.id)
        assert await repo.get(ws.id, user.id) is None


class TestInvitationRepository:
    async def test_save_and_get_by_token_hash(self, db_session: AsyncSession) -> None:
        repo = SqlAlchemyInvitationRepository(db_session)
        ws = await _seed_workspace(db_session)
        inv = Invitation(
            workspace_id=ws.id,
            email=Email("invitee@example.com"),
            role=Role.MEMBER,
            token_hash="hash-1",
            expires_at=datetime.now(UTC) + timedelta(hours=72),
        )
        await repo.save(inv)

        got = await repo.get_by_token_hash("hash-1")
        assert got is not None and got.id == inv.id
        assert got.email.value == "invitee@example.com"
        assert got.role is Role.MEMBER
        assert got.token_hash == "hash-1"

    async def test_get_by_token_hash_missing_returns_none(
        self, db_session: AsyncSession
    ) -> None:
        repo = SqlAlchemyInvitationRepository(db_session)
        assert await repo.get_by_token_hash("does-not-exist") is None

    async def test_list_by_workspace_newest_first_and_scoped(
        self, db_session: AsyncSession
    ) -> None:
        repo = SqlAlchemyInvitationRepository(db_session)
        ws = await _seed_workspace(db_session)
        other = await _seed_workspace(db_session, "Other")
        now = datetime.now(UTC)
        older = Invitation(
            workspace_id=ws.id,
            email=Email("older@example.com"),
            role=Role.MEMBER,
            token_hash="older",
            expires_at=now + timedelta(hours=72),
        )
        older.created_at = now - timedelta(hours=1)
        newer = Invitation(
            workspace_id=ws.id,
            email=Email("newer@example.com"),
            role=Role.ADMIN,
            token_hash="newer",
            expires_at=now + timedelta(hours=72),
        )
        newer.created_at = now
        foreign = Invitation(
            workspace_id=other.id,
            email=Email("foreign@example.com"),
            role=Role.MEMBER,
            token_hash="foreign",
            expires_at=now + timedelta(hours=72),
        )
        for inv in (older, newer, foreign):
            await repo.save(inv)

        listed = await repo.list_by_workspace(ws.id)
        assert [i.token_hash for i in listed] == [
            "newer",
            "older",
        ]  # scoped + newest 1st

    async def test_delete_removes_the_invitation(
        self, db_session: AsyncSession
    ) -> None:
        repo = SqlAlchemyInvitationRepository(db_session)
        ws = await _seed_workspace(db_session)
        inv = Invitation(
            workspace_id=ws.id,
            email=Email("invitee@example.com"),
            role=Role.MEMBER,
            token_hash="to-delete",
            expires_at=datetime.now(UTC) + timedelta(hours=72),
        )
        await repo.save(inv)
        await repo.delete(inv.id)
        assert await repo.get_by_id(inv.id) is None


class TestAuditLogRepository:
    async def test_metadata_jsonb_and_inet_round_trip(
        self, db_session: AsyncSession
    ) -> None:
        repo = SqlAlchemyAuditLogRepository(db_session)
        ws = await _seed_workspace(db_session)
        actor = await _seed_user(db_session)
        resource = uuid4()
        await repo.save(
            AuditLog(
                workspace_id=ws.id,
                actor_user_id=actor.id,
                action="endpoint.deleted",
                resource_type="endpoint",
                resource_id=resource,
                metadata={"url": "https://example.com/hook", "n": 3},
                ip_address="203.0.113.7",
            )
        )
        # Drop the identity-map cache so the read is a real DB round-trip: this is what
        # exercises asyncpg decoding INET -> an ipaddress object (which the mapper then
        # coerces back to str) and JSONB -> dict. Without this the cached Python str/dict
        # would come straight back and the coercion path would go untested.
        db_session.expire_all()

        [view] = await repo.list_by_workspace(ws.id)
        assert view.metadata == {"url": "https://example.com/hook", "n": 3}  # jsonb
        assert view.ip_address == "203.0.113.7"  # INET coerced back to a plain str
        assert isinstance(view.ip_address, str)
        assert view.resource_id == resource

    async def test_append_only_newest_first_and_scoped(
        self, db_session: AsyncSession
    ) -> None:
        repo = SqlAlchemyAuditLogRepository(db_session)
        ws = await _seed_workspace(db_session)
        other = await _seed_workspace(db_session, "Other")
        actor = await _seed_user(db_session)
        now = datetime.now(UTC)

        def _log(workspace_id, action, created_at, resource_type="x"):
            log = AuditLog(
                workspace_id=workspace_id,
                actor_user_id=actor.id,
                action=action,
                resource_type=resource_type,
            )
            log.created_at = created_at
            return log

        await repo.save(_log(ws.id, "a.old", now - timedelta(hours=2)))
        await repo.save(_log(ws.id, "a.new", now))
        await repo.save(_log(other.id, "b.action", now))

        listed = await repo.list_by_workspace(ws.id)
        assert [v.action for v in listed] == ["a.new", "a.old"]  # scoped + newest first

    async def test_filters_by_action_resource_and_date(
        self, db_session: AsyncSession
    ) -> None:
        repo = SqlAlchemyAuditLogRepository(db_session)
        ws = await _seed_workspace(db_session)
        actor = await _seed_user(db_session)
        now = datetime.now(UTC)

        def _log(action, resource_type, created_at):
            log = AuditLog(
                workspace_id=ws.id,
                actor_user_id=actor.id,
                action=action,
                resource_type=resource_type,
            )
            log.created_at = created_at
            return log

        await repo.save(
            _log("member.removed", "workspace_member", now - timedelta(hours=5))
        )
        await repo.save(_log("invitation.created", "invitation", now))

        by_action = await repo.list_by_workspace(ws.id, action="member.removed")
        assert [v.action for v in by_action] == ["member.removed"]

        by_resource = await repo.list_by_workspace(ws.id, resource_type="invitation")
        assert [v.resource_type for v in by_resource] == ["invitation"]

        since = await repo.list_by_workspace(ws.id, since=now - timedelta(hours=1))
        assert [v.action for v in since] == ["invitation.created"]
