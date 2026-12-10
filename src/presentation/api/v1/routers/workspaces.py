"""User-scoped workspace creation, independent of the current workspace."""

from uuid import UUID

from fastapi import APIRouter, Depends, Request, status

from application.dtos.audit_dtos import AuditContext
from application.use_cases.workspace_use_cases import WorkspaceUseCases
from presentation.api.v1.schemas.auth_schemas import WorkspaceMembershipItem
from presentation.api.v1.schemas.workspace_schemas import WorkspaceCreate
from presentation.dependencies.providers import get_workspace_use_cases
from presentation.dependencies.rbac import get_current_user_id

router = APIRouter(prefix="/workspaces", tags=["workspaces"])


@router.post(
    "", status_code=status.HTTP_201_CREATED, response_model=WorkspaceMembershipItem
)
async def create_workspace(
    body: WorkspaceCreate,
    request: Request,
    user_id: UUID = Depends(get_current_user_id),
    workspaces: WorkspaceUseCases = Depends(get_workspace_use_cases),
) -> WorkspaceMembershipItem:
    created = await workspaces.create(
        body.name,
        AuditContext(
            actor_user_id=user_id,
            ip_address=request.client.host if request.client else None,
        ),
    )
    return WorkspaceMembershipItem(
        workspace_id=created.workspace_id,
        name=created.name,
        role=created.role,
        joined_at=created.joined_at,
    )
