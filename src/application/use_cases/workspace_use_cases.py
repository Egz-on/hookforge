"""Create a workspace for an existing, authenticated user."""

from application.dtos.audit_dtos import AuditContext
from application.dtos.auth_dtos import WorkspaceMembershipView
from application.exceptions import InvalidTokenError
from application.services.record_audit import RecordAudit
from domain.entities.workspace import Workspace
from domain.entities.workspace_member import Role, WorkspaceMember
from domain.repositories.user_repository import UserRepository
from domain.repositories.workspace_member_repository import WorkspaceMemberRepository
from domain.repositories.workspace_repository import WorkspaceRepository


class WorkspaceUseCases:
    def __init__(
        self,
        users: UserRepository,
        workspaces: WorkspaceRepository,
        members: WorkspaceMemberRepository,
        audit: RecordAudit,
    ) -> None:
        self._users = users
        self._workspaces = workspaces
        self._members = members
        self._audit = audit

    async def create(self, name: str, context: AuditContext) -> WorkspaceMembershipView:
        user = await self._users.get_by_id(context.actor_user_id)
        if user is None:
            raise InvalidTokenError("Token subject no longer exists")
        user.ensure_active()

        workspace = Workspace(name=name, owner_id=user.id)
        owner = WorkspaceMember(workspace.id, user.id, Role.OWNER)
        # All three writes share the request transaction: no workspace can be
        # committed without its owner membership and audit record.
        await self._workspaces.save(workspace)
        await self._members.save(owner)
        await self._audit.record(
            context,
            workspace_id=workspace.id,
            action="workspace.created",
            resource_type="workspace",
            resource_id=workspace.id,
            metadata={"name": workspace.name},
        )
        return WorkspaceMembershipView(
            workspace_id=workspace.id,
            name=workspace.name,
            role=owner.role.value,
            joined_at=owner.created_at,
        )
