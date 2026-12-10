"""Unit tests for the Phase 6 domain: Role, WorkspaceMember, Invitation, AuditLog,
and the InvitationTokenGenerator domain service.
"""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from domain.entities.audit_log import AuditLog
from domain.entities.invitation import Invitation
from domain.entities.user import Email
from domain.entities.workspace_member import Role, WorkspaceMember
from domain.exceptions.domain_exceptions import (
    InsufficientRoleError,
    InvalidRoleError,
    InvitationExpiredError,
)
from domain.services.invitation_token_generator import InvitationTokenGenerator

# Membership/role invariants + token hashing are security controls — run under `-m security`.
pytestmark = pytest.mark.security


class TestRole:
    def test_values_round_trip_to_strings(self) -> None:
        assert Role.OWNER == "owner"
        assert Role("viewer") is Role.VIEWER

    def test_unknown_value_is_rejected(self) -> None:
        with pytest.raises(ValueError):
            Role("superuser")

    def test_parse_accepts_a_valid_value(self) -> None:
        assert Role.parse("admin") is Role.ADMIN

    def test_parse_rejects_unknown_with_a_domain_error(self) -> None:
        # Not a bare ValueError — the use case must surface a domain error (422).
        with pytest.raises(InvalidRoleError):
            Role.parse("superuser")

    @pytest.mark.parametrize(
        ("role", "minimum", "expected"),
        [
            (Role.OWNER, Role.ADMIN, True),
            (Role.ADMIN, Role.ADMIN, True),  # equal rank acts as itself
            (Role.MEMBER, Role.ADMIN, False),
            (Role.VIEWER, Role.MEMBER, False),
            (Role.MEMBER, Role.VIEWER, True),
            (Role.OWNER, Role.OWNER, True),
        ],
    )
    def test_can_act_as_respects_the_hierarchy(
        self, role: Role, minimum: Role, expected: bool
    ) -> None:
        assert role.can_act_as(minimum) is expected

    def test_full_ordering_is_viewer_member_admin_owner(self) -> None:
        ranked = [Role.VIEWER, Role.MEMBER, Role.ADMIN, Role.OWNER]
        for lower, higher in zip(ranked, ranked[1:]):
            assert higher.can_act_as(lower) is True
            assert lower.can_act_as(higher) is False


def _member(role: Role = Role.MEMBER) -> WorkspaceMember:
    return WorkspaceMember(workspace_id=uuid4(), user_id=uuid4(), role=role)


class TestWorkspaceMember:
    def test_has_no_surrogate_id(self) -> None:
        # Identity IS the composite (workspace_id, user_id); a stray `id` attribute
        # would defeat the uniqueness invitation-acceptance relies on.
        assert not hasattr(_member(), "id")

    def test_created_at_is_timezone_aware(self) -> None:
        assert _member().created_at.tzinfo is not None

    def test_change_role_mutates_the_role(self) -> None:
        member = _member(Role.MEMBER)
        member.change_role(Role.ADMIN)
        assert member.role is Role.ADMIN

    @pytest.mark.parametrize("role", [Role.OWNER, Role.ADMIN])
    def test_ensure_can_manage_members_passes_for_admin_and_owner(
        self, role: Role
    ) -> None:
        _member(role).ensure_can_manage_members()  # does not raise

    @pytest.mark.parametrize("role", [Role.MEMBER, Role.VIEWER])
    def test_ensure_can_manage_members_raises_below_admin(self, role: Role) -> None:
        with pytest.raises(InsufficientRoleError):
            _member(role).ensure_can_manage_members()


def _invitation(**kw: object) -> Invitation:
    defaults: dict[str, object] = {
        "workspace_id": uuid4(),
        "email": Email("invitee@example.com"),
        "role": Role.MEMBER,
        "token_hash": "deadbeef",
        "expires_at": datetime.now(UTC) + timedelta(hours=72),
    }
    defaults.update(kw)
    return Invitation(**defaults)  # type: ignore[arg-type]


class TestInvitation:
    def test_reuses_the_email_value_object(self) -> None:
        assert _invitation().email.value == "invitee@example.com"

    def test_has_no_status_field(self) -> None:
        # erd.md §5: expiry + the member UK, not a status column, govern the lifecycle.
        assert not hasattr(_invitation(), "status")

    def test_is_expired_false_before_expiry(self) -> None:
        now = datetime.now(UTC)
        inv = _invitation(expires_at=now + timedelta(hours=1))
        assert inv.is_expired(now) is False

    def test_is_expired_true_at_and_after_expiry(self) -> None:
        now = datetime.now(UTC)
        assert _invitation(expires_at=now).is_expired(now) is True
        assert (
            _invitation(expires_at=now - timedelta(seconds=1)).is_expired(now) is True
        )

    def test_ensure_valid_passes_when_not_expired(self) -> None:
        now = datetime.now(UTC)
        _invitation(expires_at=now + timedelta(hours=1)).ensure_valid(now)  # no raise

    def test_ensure_valid_raises_when_expired(self) -> None:
        now = datetime.now(UTC)
        with pytest.raises(InvitationExpiredError):
            _invitation(expires_at=now - timedelta(seconds=1)).ensure_valid(now)


class TestAuditLog:
    def test_is_a_thin_append_only_record(self) -> None:
        workspace_id, actor_id, resource_id = uuid4(), uuid4(), uuid4()
        log = AuditLog(
            workspace_id=workspace_id,
            actor_user_id=actor_id,
            action="endpoint.deleted",
            resource_type="endpoint",
            resource_id=resource_id,
            metadata={"url": "https://example.com/hook"},
            ip_address="203.0.113.7",
        )
        assert log.action == "endpoint.deleted"
        assert log.resource_type == "endpoint"
        assert log.resource_id == resource_id
        assert log.metadata == {"url": "https://example.com/hook"}
        assert log.ip_address == "203.0.113.7"
        assert log.created_at.tzinfo is not None

    def test_nullable_and_defaulted_fields(self) -> None:
        log = AuditLog(
            workspace_id=uuid4(),
            actor_user_id=uuid4(),
            action="workspace.updated",
            resource_type="workspace",
        )
        assert log.resource_id is None
        assert log.ip_address is None
        assert log.metadata == {}

    def test_metadata_defaults_are_not_shared_between_instances(self) -> None:
        a = AuditLog(
            workspace_id=uuid4(), actor_user_id=uuid4(), action="a", resource_type="x"
        )
        b = AuditLog(
            workspace_id=uuid4(), actor_user_id=uuid4(), action="b", resource_type="x"
        )
        a.metadata["k"] = 1
        assert b.metadata == {}  # default_factory, not a shared mutable default


class TestInvitationTokenGenerator:
    def test_generate_returns_prefixed_raw_and_matching_hash(self) -> None:
        raw, token_hash = InvitationTokenGenerator().generate()
        assert raw.startswith("hf_inv_")
        assert token_hash == hashlib.sha256(raw.encode()).hexdigest()
        assert raw != token_hash

    def test_generate_produces_unique_tokens(self) -> None:
        gen = InvitationTokenGenerator()
        raws = {gen.generate()[0] for _ in range(100)}
        assert len(raws) == 100

    def test_hash_key_is_deterministic(self) -> None:
        gen = InvitationTokenGenerator()
        raw, _ = gen.generate()
        assert gen.hash_key(raw) == gen.hash_key(raw)
