"""Invitation use cases — create, list, accept, revoke.

create emails a capability link. accept locks and consumes that capability, and
requires the current password before attaching an existing account. Membership
creation remains idempotent; the invitation itself is single-use.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

from application.dtos.audit_dtos import AuditContext
from application.dtos.invitation_dtos import (
    InvitationAcceptResult,
    InvitationCreatedResult,
    InvitationInput,
    InvitationView,
)
from application.ports.email_sender import EmailSender
from application.ports.password_hasher import PasswordHasher
from application.services.record_audit import RecordAudit
from domain.common.constants import InvitationDefaults
from domain.entities.invitation import Invitation
from domain.entities.user import Email, Password, User
from domain.entities.workspace_member import Role, WorkspaceMember
from domain.exceptions.domain_exceptions import (
    CannotRemoveOwnerError,
    DuplicateWorkspaceMemberError,
    InvitationNotFoundError,
    InvalidCredentialsError,
    WeakPasswordError,
)
from domain.repositories.invitation_repository import InvitationRepository
from domain.repositories.user_repository import UserRepository
from domain.repositories.workspace_member_repository import WorkspaceMemberRepository
from domain.services.invitation_token_generator import InvitationTokenGenerator


class InvitationUseCases:
    def __init__(
        self,
        invitations: InvitationRepository,
        members: WorkspaceMemberRepository,
        users: UserRepository,
        token_generator: InvitationTokenGenerator,
        email_sender: EmailSender,
        password_hasher: PasswordHasher,
        record_audit: RecordAudit,
        public_base_url: str,
    ) -> None:
        self._invitations = invitations
        self._members = members
        self._users = users
        self._token_generator = token_generator
        self._email = email_sender
        self._password_hasher = password_hasher
        self._record_audit = record_audit
        self._public_base_url = public_base_url

    async def create(
        self, context: AuditContext, data: InvitationInput
    ) -> InvitationCreatedResult:
        email = Email(data.email)  # raises InvalidEmailError (422)
        role = Role.parse(data.role)  # unknown value -> InvalidRoleError (422)
        if role is Role.OWNER:
            # A workspace has exactly one owner (its creator); inviting a second one
            # would break the single-owner invariant on accept.
            raise CannotRemoveOwnerError(
                "Members cannot be invited as the workspace owner"
            )

        raw_token, token_hash = self._token_generator.generate()
        expires_at = datetime.now(UTC) + timedelta(
            hours=InvitationDefaults.EXPIRY_HOURS
        )
        invitation = Invitation(
            workspace_id=data.workspace_id,
            email=email,
            role=role,
            token_hash=token_hash,
            expires_at=expires_at,
        )
        await self._invitations.save(invitation)
        await self._record_audit.record(
            context,
            workspace_id=data.workspace_id,
            action="invitation.created",
            resource_type="invitation",
            resource_id=invitation.id,
            metadata={"email": email.value, "role": role.value},
        )

        # Email LAST: it is the only non-transactional, irreversible effect, so every
        # DB write is staged before it. NOTE a residual hazard remains — if the sole
        # boundary commit fails AFTER this send, the invitation row rolls back while
        # the email is already out (a dead link). The durable fix is a transactional
        # outbox / post-commit dispatch; deferred (infrastructure, out of scope here).
        accept_url = f"{self._public_base_url.rstrip('/')}/invite/{raw_token}"
        await self._email.send(
            to=email.value,
            subject="You've been invited to a Hookforge workspace",
            body=(
                f"You've been invited to join a Hookforge workspace as {role.value}.\n\n"
                f"Accept your invitation:\n{accept_url}\n\n"
                f"This link expires at {expires_at.isoformat()}."
            ),
        )
        return InvitationCreatedResult(
            invitation_id=invitation.id,
            email=email.value,
            role=role.value,
            expires_at=expires_at,
            raw_token=raw_token,  # shown once — never exposed by presentation
            accept_url=accept_url,
        )

    async def list(self, workspace_id: UUID) -> list[InvitationView]:
        invitations = await self._invitations.list_by_workspace(workspace_id)
        return [
            InvitationView(
                id=inv.id,
                workspace_id=inv.workspace_id,
                email=inv.email.value,
                role=inv.role.value,
                expires_at=inv.expires_at,
                created_at=inv.created_at,
            )
            for inv in invitations
        ]

    async def accept(
        self,
        raw_token: str,
        *,
        password: str | None = None,
        ip_address: str | None = None,
    ) -> InvitationAcceptResult:
        token_hash = self._token_generator.hash_key(raw_token)
        invitation = await self._invitations.get_by_token_hash(token_hash)
        if invitation is None:
            raise InvitationNotFoundError()
        invitation.ensure_valid(
            datetime.now(UTC)
        )  # raises InvitationExpiredError (410)

        user = await self._users.get_by_email(invitation.email)
        if user is None:
            # A brand-new invitee: create the account from the invite's email plus a
            # supplied password. Existing accounts require proof below.
            if password is None:
                raise WeakPasswordError("A password is required to create your account")
            Password(password)  # validates length -> WeakPasswordError (422)
            user = User(
                email=invitation.email,
                password_hash=await self._password_hasher.hash(password),
            )
            await self._users.save(user)

        elif password is None or not await self._password_hasher.verify(
            password, user.password_hash
        ):
            # Email ownership (the invitation) and account ownership are separate
            # proofs: registration itself does not verify the mailbox. Never attach
            # an address-squatted account merely because its owner knows the email.
            raise InvalidCredentialsError()
        user.ensure_active()

        # Idempotent membership insert: the member UK, not a status flag, is what
        # prevents double-redemption.
        existing = await self._members.get(invitation.workspace_id, user.id)
        if existing is not None:
            # Already a member — no-op; keep their CURRENT role (an accept must never
            # silently downgrade an existing membership to the invite's role).
            role_value = existing.role.value
        else:
            member = WorkspaceMember(
                workspace_id=invitation.workspace_id,
                user_id=user.id,
                role=invitation.role,
            )
            try:
                await self._members.save(member)
            except DuplicateWorkspaceMemberError:
                # A concurrent accept won the race (the member UK rejected this
                # insert) — the same idempotent no-op, and NO second audit row.
                winner = await self._members.get(invitation.workspace_id, user.id)
                role_value = (
                    winner.role.value if winner is not None else invitation.role.value
                )
            else:
                await self._record_audit.record(
                    AuditContext(actor_user_id=user.id, ip_address=ip_address),
                    workspace_id=invitation.workspace_id,
                    action="invitation.accepted",
                    resource_type="workspace_member",
                    resource_id=user.id,
                    metadata={
                        "invitation_id": str(invitation.id),
                        "role": invitation.role.value,
                    },
                )
                role_value = invitation.role.value

        # Delete while still holding the token row lock. Concurrent redemption and
        # member removal serialize against this transaction.
        await self._invitations.delete(invitation.id)
        return InvitationAcceptResult(
            workspace_id=invitation.workspace_id,
            user_id=user.id,
            role=role_value,
        )

    async def revoke(
        self, context: AuditContext, workspace_id: UUID, invitation_id: UUID
    ) -> None:
        invitation = await self._invitations.get_by_id(invitation_id)
        # Same anti-enumeration shape as the resource use cases: "missing" and
        # "not yours" are indistinguishable to the caller.
        if invitation is None or invitation.workspace_id != workspace_id:
            raise InvitationNotFoundError()
        await self._invitations.delete(invitation_id)
        await self._record_audit.record(
            context,
            workspace_id=workspace_id,
            action="invitation.revoked",
            resource_type="invitation",
            resource_id=invitation_id,
            metadata={"email": invitation.email.value},
        )
