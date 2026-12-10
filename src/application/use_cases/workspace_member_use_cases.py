"""Workspace member use cases — list, get, change role, remove.

One grouped use-case class for the membership resource. Reads are scoped to the
workspace; the two mutations (role change, removal) are audited and guard the
workspace OWNER — a data-dependent rule (it needs the workspace's owner_id) that a
coarse role gate can't express, so it lives here as a domain guard rather than in
presentation (faza6 Decision #5, §E).
"""

from __future__ import annotations

from uuid import UUID

from application.dtos.audit_dtos import AuditContext
from application.dtos.member_dtos import MemberView, RoleChangeInput
from application.services.record_audit import RecordAudit
from domain.entities.workspace_member import Role, WorkspaceMember
from domain.exceptions.domain_exceptions import (
    CannotRemoveOwnerError,
    WorkspaceMemberNotFoundError,
)
from domain.repositories.invitation_repository import InvitationRepository
from domain.repositories.api_key_repository import ApiKeyRepository
from domain.repositories.user_repository import UserRepository
from domain.repositories.workspace_member_repository import WorkspaceMemberRepository
from domain.repositories.workspace_repository import WorkspaceRepository


class WorkspaceMemberUseCases:
    def __init__(
        self,
        members: WorkspaceMemberRepository,
        workspaces: WorkspaceRepository,
        users: UserRepository,
        invitations: InvitationRepository,
        record_audit: RecordAudit,
        api_keys: ApiKeyRepository,
    ) -> None:
        self._members = members
        self._workspaces = workspaces
        self._users = users
        self._invitations = invitations
        self._record_audit = record_audit
        self._api_keys = api_keys

    async def list(self, workspace_id: UUID) -> list[MemberView]:
        members = await self._members.list_by_workspace(workspace_id)
        return [_to_view(m) for m in members]

    async def get(self, workspace_id: UUID, user_id: UUID) -> MemberView:
        member = await self._members.get(workspace_id, user_id)
        if member is None:
            raise WorkspaceMemberNotFoundError()
        return _to_view(member)

    async def change_role(
        self,
        context: AuditContext,
        workspace_id: UUID,
        user_id: UUID,
        data: RoleChangeInput,
    ) -> MemberView:
        member = await self._members.get(workspace_id, user_id)
        if member is None:
            raise WorkspaceMemberNotFoundError()
        await self._ensure_not_owner(member)

        new_role = Role.parse(data.role)  # unknown value -> InvalidRoleError (422)
        if new_role is Role.OWNER:
            # Promoting to owner would create a second owner-level actor. Ownership
            # transfer is a separate owner-only action, out of scope here.
            raise CannotRemoveOwnerError(
                "The owner role cannot be assigned via a role change"
            )
        old_role = member.role
        member.change_role(new_role)
        await self._members.save(member)
        await self._record_audit.record(
            context,
            workspace_id=workspace_id,
            action="member.role_changed",
            resource_type="workspace_member",
            resource_id=user_id,
            metadata={"old_role": old_role.value, "new_role": new_role.value},
        )
        return _to_view(member)

    async def remove(
        self, context: AuditContext, workspace_id: UUID, user_id: UUID
    ) -> None:
        # Key creation takes the same lock before rechecking its credential.
        # An in-flight departing principal cannot mint a replacement after removal.
        await self._workspaces.get_for_update(workspace_id)
        member = await self._members.get(workspace_id, user_id)
        if member is None:
            raise WorkspaceMemberNotFoundError()
        await self._ensure_not_owner(member)

        # Lock/delete invitations before deleting membership, matching acceptance's
        # invitation -> membership lock order. An in-flight accept must finish first
        # or observe the consumed/revoked token; it cannot recreate a removed row.
        await self._revoke_pending_invitations(context, workspace_id, user_id)
        await self._members.delete(workspace_id, user_id)
        # Keys are workspace capabilities and may have been shared. Without an
        # ownership boundary, revoking only creator-attributed keys is insufficient.
        for key in await self._api_keys.get_by_workspace_id(workspace_id):
            if key.is_active:
                key.revoke()
                await self._api_keys.save(key)
                await self._record_audit.record(
                    context,
                    workspace_id=workspace_id,
                    action="api_key.revoked",
                    resource_type="api_key",
                    resource_id=key.id,
                    metadata={"reason": "member_removed"},
                )
        await self._record_audit.record(
            context,
            workspace_id=workspace_id,
            action="member.removed",
            resource_type="workspace_member",
            resource_id=user_id,
            metadata={"role": member.role.value},
        )

    async def _revoke_pending_invitations(
        self, context: AuditContext, workspace_id: UUID, user_id: UUID
    ) -> None:
        """Delete the removed user's invitation(s) so a still-valid emailed link can't
        let them rejoin within the expiry window (faza6 §H decision). Invitations are
        keyed by email, so resolve the user's email and revoke matching rows."""
        user = await self._users.get_by_id(user_id)
        if user is None:
            return
        # Case-insensitive match: the Email VO doesn't normalize case, so a
        # differently-cased duplicate invite must still be revoked (this is the
        # security path that closes the rejoin hole).
        email = user.email.value.casefold()
        for inv in await self._invitations.list_by_workspace(workspace_id):
            if inv.email.value.casefold() == email:
                await self._invitations.delete(inv.id)
                await self._record_audit.record(
                    context,
                    workspace_id=workspace_id,
                    action="invitation.revoked",
                    resource_type="invitation",
                    resource_id=inv.id,
                    metadata={"email": inv.email.value, "reason": "member_removed"},
                )

    async def _ensure_not_owner(self, member: WorkspaceMember) -> None:
        """The workspace owner can never be removed or demoted.

        Fails CLOSED: a member holding the OWNER role is protected outright, so the
        guard holds even if the workspace row can't be loaded (an owner_id lookup
        that returned None would otherwise fail open). The owner_id comparison is the
        authoritative secondary confirmation.
        """
        if member.role is Role.OWNER:
            raise CannotRemoveOwnerError()
        workspace = await self._workspaces.get_by_id(member.workspace_id)
        if workspace is not None and workspace.owner_id == member.user_id:
            raise CannotRemoveOwnerError()


def _to_view(member: WorkspaceMember) -> MemberView:
    return MemberView(
        workspace_id=member.workspace_id,
        user_id=member.user_id,
        role=member.role.value,
        created_at=member.created_at,
    )
