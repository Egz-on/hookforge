"""Unit tests for WorkspaceMemberUseCases (fake repos + real RecordAudit)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from application.dtos.audit_dtos import AuditContext
from application.dtos.member_dtos import RoleChangeInput
from domain.entities.invitation import Invitation
from domain.entities.user import Email, User
from domain.entities.workspace import Workspace
from domain.entities.workspace_member import Role, WorkspaceMember
from domain.exceptions.domain_exceptions import (
    CannotRemoveOwnerError,
    InvalidRoleError,
    WorkspaceMemberNotFoundError,
)


def _ctx() -> AuditContext:
    return AuditContext(actor_user_id=uuid4(), ip_address="203.0.113.1")


class TestList:
    async def test_lists_members_scoped_to_workspace(
        self, workspace_member_use_cases, workspace_member_repo
    ) -> None:
        ws_a, ws_b = uuid4(), uuid4()
        await workspace_member_repo.save(WorkspaceMember(ws_a, uuid4(), Role.OWNER))
        await workspace_member_repo.save(WorkspaceMember(ws_a, uuid4(), Role.MEMBER))
        await workspace_member_repo.save(WorkspaceMember(ws_b, uuid4(), Role.OWNER))

        views = await workspace_member_use_cases.list(ws_a)

        assert len(views) == 2
        assert all(v.workspace_id == ws_a for v in views)

    async def test_role_is_exposed_as_plain_string(
        self, workspace_member_use_cases, workspace_member_repo
    ) -> None:
        ws = uuid4()
        await workspace_member_repo.save(WorkspaceMember(ws, uuid4(), Role.ADMIN))
        [view] = await workspace_member_use_cases.list(ws)
        assert view.role == "admin"
        # Pin str, not the Role enum: type() is exact (a StrEnum would also == "admin").
        assert type(view.role) is str


class TestGet:
    async def test_returns_the_member(
        self, workspace_member_use_cases, workspace_member_repo
    ) -> None:
        ws, user = uuid4(), uuid4()
        await workspace_member_repo.save(WorkspaceMember(ws, user, Role.MEMBER))
        view = await workspace_member_use_cases.get(ws, user)
        assert view.user_id == user and view.role == "member"

    async def test_missing_raises(self, workspace_member_use_cases) -> None:
        with pytest.raises(WorkspaceMemberNotFoundError):
            await workspace_member_use_cases.get(uuid4(), uuid4())


class TestChangeRole:
    async def test_changes_role_and_writes_one_audit(
        self,
        workspace_member_use_cases,
        workspace_member_repo,
        workspace_repo,
        audit_log_repo,
    ) -> None:
        member_id = uuid4()
        ws = Workspace(name="Acme", owner_id=uuid4())
        await workspace_repo.save(ws)
        await workspace_member_repo.save(WorkspaceMember(ws.id, member_id, Role.MEMBER))

        view = await workspace_member_use_cases.change_role(
            _ctx(), ws.id, member_id, RoleChangeInput(role="admin")
        )

        assert view.role == "admin"
        stored = await workspace_member_repo.get(ws.id, member_id)
        assert stored is not None and stored.role == Role.ADMIN
        assert len(audit_log_repo.saved) == 1
        entry = audit_log_repo.saved[0]
        assert entry.action == "member.role_changed"
        assert entry.resource_type == "workspace_member"
        assert entry.resource_id == member_id
        assert entry.metadata == {"old_role": "member", "new_role": "admin"}

    async def test_cannot_demote_the_owner(
        self,
        workspace_member_use_cases,
        workspace_member_repo,
        workspace_repo,
        audit_log_repo,
    ) -> None:
        owner_id = uuid4()
        ws = Workspace(name="Acme", owner_id=owner_id)
        await workspace_repo.save(ws)
        await workspace_member_repo.save(WorkspaceMember(ws.id, owner_id, Role.OWNER))

        with pytest.raises(CannotRemoveOwnerError):
            await workspace_member_use_cases.change_role(
                _ctx(), ws.id, owner_id, RoleChangeInput(role="admin")
            )
        # Guarded before any write — role unchanged, nothing audited.
        stored = await workspace_member_repo.get(ws.id, owner_id)
        assert stored is not None and stored.role == Role.OWNER
        assert audit_log_repo.saved == []

    async def test_cannot_promote_a_member_to_owner(
        self,
        workspace_member_use_cases,
        workspace_member_repo,
        workspace_repo,
        audit_log_repo,
    ) -> None:
        member_id = uuid4()
        ws = Workspace(name="Acme", owner_id=uuid4())
        await workspace_repo.save(ws)
        await workspace_member_repo.save(WorkspaceMember(ws.id, member_id, Role.MEMBER))

        with pytest.raises(CannotRemoveOwnerError):
            await workspace_member_use_cases.change_role(
                _ctx(), ws.id, member_id, RoleChangeInput(role="owner")
            )
        stored = await workspace_member_repo.get(ws.id, member_id)
        assert stored is not None and stored.role == Role.MEMBER  # unchanged
        assert audit_log_repo.saved == []

    async def test_unknown_role_string_raises_invalid_role(
        self, workspace_member_use_cases, workspace_member_repo, workspace_repo
    ) -> None:
        member_id = uuid4()
        ws = Workspace(name="Acme", owner_id=uuid4())
        await workspace_repo.save(ws)
        await workspace_member_repo.save(WorkspaceMember(ws.id, member_id, Role.MEMBER))
        with pytest.raises(InvalidRoleError):
            await workspace_member_use_cases.change_role(
                _ctx(), ws.id, member_id, RoleChangeInput(role="superuser")
            )

    async def test_missing_member_raises(
        self, workspace_member_use_cases, workspace_repo
    ) -> None:
        ws = Workspace(name="Acme", owner_id=uuid4())
        await workspace_repo.save(ws)
        with pytest.raises(WorkspaceMemberNotFoundError):
            await workspace_member_use_cases.change_role(
                _ctx(), ws.id, uuid4(), RoleChangeInput(role="admin")
            )


class TestRemove:
    async def test_removes_and_writes_one_audit(
        self,
        workspace_member_use_cases,
        workspace_member_repo,
        workspace_repo,
        audit_log_repo,
    ) -> None:
        member_id = uuid4()
        ws = Workspace(name="Acme", owner_id=uuid4())
        await workspace_repo.save(ws)
        await workspace_member_repo.save(WorkspaceMember(ws.id, member_id, Role.MEMBER))

        await workspace_member_use_cases.remove(_ctx(), ws.id, member_id)

        assert await workspace_member_repo.get(ws.id, member_id) is None
        assert len(audit_log_repo.saved) == 1
        entry = audit_log_repo.saved[0]
        assert entry.action == "member.removed"
        assert entry.resource_type == "workspace_member"
        assert entry.resource_id == member_id
        assert entry.metadata == {
            "role": "member"
        }  # the removed member's role snapshot

    async def test_cannot_remove_the_owner(
        self, workspace_member_use_cases, workspace_member_repo, workspace_repo
    ) -> None:
        owner_id = uuid4()
        ws = Workspace(name="Acme", owner_id=owner_id)
        await workspace_repo.save(ws)
        await workspace_member_repo.save(WorkspaceMember(ws.id, owner_id, Role.OWNER))

        with pytest.raises(CannotRemoveOwnerError):
            await workspace_member_use_cases.remove(_ctx(), ws.id, owner_id)
        assert await workspace_member_repo.get(ws.id, owner_id) is not None

    async def test_remove_revokes_the_users_pending_invitations(
        self,
        workspace_member_use_cases,
        workspace_member_repo,
        workspace_repo,
        user_repo,
        invitation_repo,
        audit_log_repo,
    ) -> None:
        # Closes the removed-member-rejoin hole: removing a member also deletes their
        # still-valid invitation(s) for that workspace (faza6 §H decision).
        ws = Workspace(name="Acme", owner_id=uuid4())
        await workspace_repo.save(ws)
        user = User(email=Email("bob@example.com"), password_hash="h")
        await user_repo.save(user)
        await workspace_member_repo.save(WorkspaceMember(ws.id, user.id, Role.MEMBER))
        inv = Invitation(
            workspace_id=ws.id,
            email=Email("BOB@example.com"),  # different case — must still be revoked
            role=Role.MEMBER,
            token_hash="th",
            expires_at=datetime.now(UTC) + timedelta(hours=72),
        )
        await invitation_repo.save(inv)

        await workspace_member_use_cases.remove(_ctx(), ws.id, user.id)

        assert await invitation_repo.get_by_id(inv.id) is None  # revoked
        revokes = [a for a in audit_log_repo.saved if a.action == "invitation.revoked"]
        assert len(revokes) == 1 and revokes[0].resource_id == inv.id

    async def test_owner_role_member_is_protected_even_without_owner_id_match(
        self, workspace_member_use_cases, workspace_member_repo, workspace_repo
    ) -> None:
        # Defense-in-depth (fail closed): a member holding the OWNER role is protected
        # outright, even though this workspace's owner_id points at a different user.
        ws = Workspace(name="Acme", owner_id=uuid4())
        await workspace_repo.save(ws)
        rogue = uuid4()
        await workspace_member_repo.save(WorkspaceMember(ws.id, rogue, Role.OWNER))

        with pytest.raises(CannotRemoveOwnerError):
            await workspace_member_use_cases.remove(_ctx(), ws.id, rogue)
        assert await workspace_member_repo.get(ws.id, rogue) is not None

    async def test_missing_member_raises(
        self, workspace_member_use_cases, workspace_repo
    ) -> None:
        ws = Workspace(name="Acme", owner_id=uuid4())
        await workspace_repo.save(ws)
        with pytest.raises(WorkspaceMemberNotFoundError):
            await workspace_member_use_cases.remove(_ctx(), ws.id, uuid4())
