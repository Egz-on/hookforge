"""Unit tests for InvitationUseCases (fake repos/ports + real token generator)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from application.dtos.audit_dtos import AuditContext
from application.dtos.invitation_dtos import InvitationInput
from domain.entities.invitation import Invitation
from domain.entities.user import Email, User
from domain.entities.workspace_member import Role, WorkspaceMember
from domain.exceptions.domain_exceptions import (
    CannotRemoveOwnerError,
    InvalidEmailError,
    InvalidCredentialsError,
    InvalidRoleError,
    InvitationExpiredError,
    InvitationNotFoundError,
    WeakPasswordError,
)
from domain.services.invitation_token_generator import InvitationTokenGenerator


def _ctx() -> AuditContext:
    return AuditContext(actor_user_id=uuid4(), ip_address="203.0.113.5")


def _input(
    workspace_id=None, email="new@example.com", role="member"
) -> InvitationInput:
    return InvitationInput(workspace_id=workspace_id or uuid4(), email=email, role=role)


class TestCreate:
    async def test_mints_persists_emails_and_audits(
        self, invitation_use_cases, invitation_repo, email_sender, audit_log_repo
    ) -> None:
        ws = uuid4()
        result = await invitation_use_cases.create(
            _ctx(), _input(ws, "new@example.com")
        )

        stored = await invitation_repo.get_by_id(result.invitation_id)
        assert stored is not None
        assert stored.email.value == "new@example.com"
        assert stored.role == Role.MEMBER
        # Only the hash is stored; the result carries the raw token once.
        assert result.raw_token.startswith("hf_inv_")
        assert stored.token_hash == InvitationTokenGenerator.hash_key(result.raw_token)
        assert stored.token_hash != result.raw_token
        # Emailed to the invitee with the accept link carrying the raw token.
        assert len(email_sender.sent) == 1
        to, _subject, body = email_sender.sent[0]
        assert to == "new@example.com"
        assert result.raw_token in body
        assert result.accept_url in body
        assert f"/invite/{result.raw_token}" in result.accept_url
        assert "?" not in result.accept_url
        # Exactly one audit row, fully pinned.
        assert len(audit_log_repo.saved) == 1
        created_audit = audit_log_repo.saved[0]
        assert created_audit.action == "invitation.created"
        assert created_audit.resource_type == "invitation"
        assert created_audit.resource_id == result.invitation_id
        assert created_audit.metadata == {"email": "new@example.com", "role": "member"}

    async def test_invalid_email_raises_before_any_side_effect(
        self, invitation_use_cases, invitation_repo, email_sender, audit_log_repo
    ) -> None:
        with pytest.raises(InvalidEmailError):
            await invitation_use_cases.create(_ctx(), _input(email="not-an-email"))
        assert invitation_repo.saved == {}
        assert email_sender.sent == []
        assert audit_log_repo.saved == []

    async def test_cannot_invite_as_owner(
        self, invitation_use_cases, invitation_repo, email_sender, audit_log_repo
    ) -> None:
        with pytest.raises(CannotRemoveOwnerError):
            await invitation_use_cases.create(_ctx(), _input(role="owner"))
        assert invitation_repo.saved == {}
        assert email_sender.sent == []
        assert audit_log_repo.saved == []

    async def test_unknown_role_string_raises_invalid_role(
        self, invitation_use_cases, invitation_repo
    ) -> None:
        with pytest.raises(InvalidRoleError):
            await invitation_use_cases.create(_ctx(), _input(role="superuser"))
        assert invitation_repo.saved == {}

    async def test_expiry_is_in_the_future(self, invitation_use_cases) -> None:
        result = await invitation_use_cases.create(_ctx(), _input(role="viewer"))
        assert result.expires_at > datetime.now(UTC)


class TestAccept:
    async def test_creates_user_and_membership_for_new_invitee(
        self, invitation_use_cases, workspace_member_repo, user_repo, audit_log_repo
    ) -> None:
        ws = uuid4()
        created = await invitation_use_cases.create(
            _ctx(), _input(ws, "invitee@example.com", "member")
        )

        result = await invitation_use_cases.accept(
            created.raw_token, password="supersecret123", ip_address="198.51.100.9"
        )

        assert result.workspace_id == ws and result.role == "member"
        user = await user_repo.get_by_email(Email("invitee@example.com"))
        assert user is not None and user.id == result.user_id
        member = await workspace_member_repo.get(ws, user.id)
        assert member is not None and member.role == Role.MEMBER
        # The accept is audited with the invitee as the actor + their IP, and the row
        # is fully pinned (actor, ip, resource, metadata).
        accepts = [a for a in audit_log_repo.saved if a.action == "invitation.accepted"]
        assert len(accepts) == 1
        assert accepts[0].actor_user_id == user.id
        assert accepts[0].ip_address == "198.51.100.9"
        assert accepts[0].resource_type == "workspace_member"
        assert accepts[0].resource_id == user.id
        assert accepts[0].metadata == {
            "invitation_id": str(created.invitation_id),
            "role": "member",
        }

    async def test_attaches_existing_user_with_current_password(
        self, invitation_use_cases, user_repo, workspace_member_repo, password_hasher
    ) -> None:
        existing = User(
            email=Email("existing@example.com"),
            password_hash=await password_hasher.hash("whatever123"),
        )
        await user_repo.save(existing)
        ws = uuid4()
        created = await invitation_use_cases.create(
            _ctx(), _input(ws, "existing@example.com", "admin")
        )

        result = await invitation_use_cases.accept(
            created.raw_token, password="whatever123"
        )

        assert result.user_id == existing.id
        member = await workspace_member_repo.get(ws, existing.id)
        assert member is not None and member.role == Role.ADMIN

    async def test_second_accept_rejects_consumed_token(
        self, invitation_use_cases, workspace_member_repo, audit_log_repo, user_repo
    ) -> None:
        ws = uuid4()
        created = await invitation_use_cases.create(
            _ctx(), _input(ws, "invitee@example.com", "member")
        )
        await invitation_use_cases.accept(created.raw_token, password="supersecret123")
        accepts_after_first = [
            a for a in audit_log_repo.saved if a.action == "invitation.accepted"
        ]

        with pytest.raises(InvitationNotFoundError):
            await invitation_use_cases.accept(
                created.raw_token, password="supersecret123"
            )

        members = await workspace_member_repo.list_by_workspace(ws)
        assert len(members) == 1  # no duplicate member
        accepts_after_second = [
            a for a in audit_log_repo.saved if a.action == "invitation.accepted"
        ]
        assert len(accepts_after_second) == len(accepts_after_first)  # no 2nd audit row

    async def test_existing_membership_role_is_kept_not_downgraded(
        self, invitation_use_cases, user_repo, workspace_member_repo, password_hasher
    ) -> None:
        existing_user = User(
            email=Email("dana@example.com"),
            password_hash=await password_hasher.hash("whatever123"),
        )
        await user_repo.save(existing_user)
        ws = uuid4()
        await workspace_member_repo.save(
            WorkspaceMember(ws, existing_user.id, Role.ADMIN)
        )
        created = await invitation_use_cases.create(
            _ctx(), _input(ws, "dana@example.com", "member")
        )

        result = await invitation_use_cases.accept(
            created.raw_token, password="whatever123"
        )

        # Invite is for MEMBER but the existing membership is ADMIN — accept returns
        # the CURRENT role and must never silently downgrade (pins the else-branch).
        assert result.role == "admin"
        members = await workspace_member_repo.list_by_workspace(ws)
        assert len(members) == 1 and members[0].role == Role.ADMIN

    async def test_concurrent_accept_duplicate_is_a_noop(
        self, invitation_use_cases, workspace_member_repo, audit_log_repo
    ) -> None:
        ws = uuid4()
        created = await invitation_use_cases.create(
            _ctx(), _input(ws, "invitee@example.com", "member")
        )
        workspace_member_repo.raise_duplicate_on_save = True  # a concurrent accept won

        result = await invitation_use_cases.accept(
            created.raw_token, password="supersecret123"
        )

        members = await workspace_member_repo.list_by_workspace(ws)
        assert (
            len(members) == 1 and result.role == "member"
        )  # no duplicate, correct role
        accepts = [a for a in audit_log_repo.saved if a.action == "invitation.accepted"]
        assert accepts == []  # the losing racer writes no duplicate audit row

    async def test_unknown_token_raises(self, invitation_use_cases) -> None:
        with pytest.raises(InvitationNotFoundError):
            await invitation_use_cases.accept(
                "hf_inv_does_not_exist", password="supersecret123"
            )

    async def test_expired_invitation_raises(
        self, invitation_use_cases, invitation_repo
    ) -> None:
        raw = "hf_inv_seeded_raw_token"
        inv = Invitation(
            workspace_id=uuid4(),
            email=Email("late@example.com"),
            role=Role.MEMBER,
            token_hash=InvitationTokenGenerator.hash_key(raw),
            expires_at=datetime.now(UTC) - timedelta(hours=1),
        )
        await invitation_repo.save(inv)
        with pytest.raises(InvitationExpiredError):
            await invitation_use_cases.accept(raw, password="supersecret123")

    async def test_new_invitee_without_password_raises(
        self, invitation_use_cases
    ) -> None:
        created = await invitation_use_cases.create(
            _ctx(), _input(email="nopass@example.com")
        )
        with pytest.raises(WeakPasswordError):
            await invitation_use_cases.accept(
                created.raw_token
            )  # new user, no password


class TestListAndRevoke:
    async def test_list_is_scoped_and_hides_token_hash(
        self, invitation_use_cases
    ) -> None:
        ws_a, ws_b = uuid4(), uuid4()
        await invitation_use_cases.create(_ctx(), _input(ws_a, "a@x.com"))
        await invitation_use_cases.create(_ctx(), _input(ws_b, "b@x.com"))

        views = await invitation_use_cases.list(ws_a)

        assert len(views) == 1 and views[0].workspace_id == ws_a
        assert not hasattr(views[0], "token_hash")

    async def test_revoke_deletes_and_audits(
        self, invitation_use_cases, invitation_repo, audit_log_repo
    ) -> None:
        ws = uuid4()
        created = await invitation_use_cases.create(_ctx(), _input(ws, "a@x.com"))

        await invitation_use_cases.revoke(_ctx(), ws, created.invitation_id)

        assert await invitation_repo.get_by_id(created.invitation_id) is None
        revokes = [a for a in audit_log_repo.saved if a.action == "invitation.revoked"]
        assert len(revokes) == 1
        assert revokes[0].resource_type == "invitation"
        assert revokes[0].resource_id == created.invitation_id

    async def test_revoke_from_a_foreign_workspace_raises(
        self, invitation_use_cases
    ) -> None:
        created = await invitation_use_cases.create(_ctx(), _input(uuid4(), "a@x.com"))
        with pytest.raises(InvitationNotFoundError):
            await invitation_use_cases.revoke(_ctx(), uuid4(), created.invitation_id)


@pytest.mark.parametrize("presented_password", [None, "mailbox-owner-password"])
async def test_squatted_email_cannot_receive_membership_without_account_proof(
    invitation_use_cases,
    user_repo,
    workspace_member_repo,
    invitation_repo,
    password_hasher,
    presented_password,
):
    squatter = User(
        email=Email("victim@example.com"),
        password_hash=await password_hasher.hash("squatter-password"),
    )
    await user_repo.save(squatter)
    created = await invitation_use_cases.create(
        _ctx(), _input(email="victim@example.com")
    )
    with pytest.raises(InvalidCredentialsError):
        await invitation_use_cases.accept(
            created.raw_token, password=presented_password
        )
    assert await workspace_member_repo.list_for_user(squatter.id) == []
    assert await invitation_repo.get_by_id(created.invitation_id) is not None
