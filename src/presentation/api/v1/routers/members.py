"""Members router — list / get / change-role / remove a workspace's members.

Workspace-management surface: admin-only, JWT-only (API keys rejected 403), scoped to
the `{workspace_id}` in the path via `require_workspace_role`. Role changes and removals
are audited; the owner cannot be removed or demoted (enforced in the use case).
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request, status

from application.dtos.auth_dtos import AuthContext
from application.dtos.member_dtos import MemberView, RoleChangeInput
from application.use_cases.workspace_member_use_cases import WorkspaceMemberUseCases
from domain.entities.workspace_member import Role
from presentation.api.v1.schemas.member_schemas import (
    MemberResponse,
    RoleChangeRequest,
)
from presentation.dependencies.providers import get_workspace_member_use_cases
from presentation.dependencies.rbac import audit_context, require_workspace_role

router = APIRouter(prefix="/workspaces/{workspace_id}/members", tags=["members"])

_require_admin = require_workspace_role(Role.ADMIN)


def _to_response(view: MemberView) -> MemberResponse:
    return MemberResponse(
        workspace_id=view.workspace_id,
        user_id=view.user_id,
        role=view.role,
        created_at=view.created_at,
    )


@router.get("", response_model=list[MemberResponse])
async def list_members(
    workspace_id: UUID,
    context: AuthContext = Depends(_require_admin),
    members: WorkspaceMemberUseCases = Depends(get_workspace_member_use_cases),
) -> list[MemberResponse]:
    return [_to_response(v) for v in await members.list(workspace_id)]


@router.get("/{user_id}", response_model=MemberResponse)
async def get_member(
    workspace_id: UUID,
    user_id: UUID,
    context: AuthContext = Depends(_require_admin),
    members: WorkspaceMemberUseCases = Depends(get_workspace_member_use_cases),
) -> MemberResponse:
    return _to_response(await members.get(workspace_id, user_id))


@router.patch("/{user_id}", response_model=MemberResponse)
async def change_member_role(
    workspace_id: UUID,
    user_id: UUID,
    body: RoleChangeRequest,
    request: Request,
    context: AuthContext = Depends(_require_admin),
    members: WorkspaceMemberUseCases = Depends(get_workspace_member_use_cases),
) -> MemberResponse:
    view = await members.change_role(
        audit_context(request, context),
        workspace_id,
        user_id,
        RoleChangeInput(role=body.role.value),
    )
    return _to_response(view)


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_member(
    workspace_id: UUID,
    user_id: UUID,
    request: Request,
    context: AuthContext = Depends(_require_admin),
    members: WorkspaceMemberUseCases = Depends(get_workspace_member_use_cases),
) -> None:
    await members.remove(audit_context(request, context), workspace_id, user_id)
