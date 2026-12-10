"""Invitations router — create / list / revoke (admin-only) + a PUBLIC accept.

The workspace-scoped routes are admin-only, JWT-only, scoped to the path workspace.
`POST /invitations/accept` is public: it takes the raw token from the email link,
creates the invitee's account if needed (otherwise verifies its current password),
attaches the membership, and consumes the invitation.
The raw token is NEVER returned by create — it is emailed to the invitee only.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request, status

from application.dtos.auth_dtos import AuthContext
from application.dtos.invitation_dtos import InvitationInput
from application.use_cases.invitation_use_cases import InvitationUseCases
from domain.entities.workspace_member import Role
from presentation.api.v1.schemas.invitation_schemas import (
    AcceptInvitationRequest,
    AcceptInvitationResponse,
    CreateInvitationRequest,
    InvitationListItem,
    InvitationResponse,
)
from presentation.dependencies.providers import get_invitation_use_cases
from presentation.dependencies.rate_limit import rate_limit
from presentation.dependencies.rbac import audit_context, require_workspace_role

router = APIRouter(tags=["invitations"])

_require_admin = require_workspace_role(Role.ADMIN)


@router.post(
    "/workspaces/{workspace_id}/invitations",
    status_code=status.HTTP_201_CREATED,
    response_model=InvitationResponse,
)
async def create_invitation(
    workspace_id: UUID,
    body: CreateInvitationRequest,
    request: Request,
    context: AuthContext = Depends(_require_admin),
    invitations: InvitationUseCases = Depends(get_invitation_use_cases),
) -> InvitationResponse:
    result = await invitations.create(
        audit_context(request, context),
        InvitationInput(
            workspace_id=workspace_id, email=body.email, role=body.role.value
        ),
    )
    # The raw token / accept link are deliberately NOT returned — emailed to the invitee.
    return InvitationResponse(
        invitation_id=result.invitation_id,
        email=result.email,
        role=result.role,
        expires_at=result.expires_at,
    )


@router.get(
    "/workspaces/{workspace_id}/invitations",
    response_model=list[InvitationListItem],
)
async def list_invitations(
    workspace_id: UUID,
    context: AuthContext = Depends(_require_admin),
    invitations: InvitationUseCases = Depends(get_invitation_use_cases),
) -> list[InvitationListItem]:
    return [
        InvitationListItem(
            id=v.id,
            workspace_id=v.workspace_id,
            email=v.email,
            role=v.role,
            expires_at=v.expires_at,
            created_at=v.created_at,
        )
        for v in await invitations.list(workspace_id)
    ]


@router.delete(
    "/workspaces/{workspace_id}/invitations/{invitation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def revoke_invitation(
    workspace_id: UUID,
    invitation_id: UUID,
    request: Request,
    context: AuthContext = Depends(_require_admin),
    invitations: InvitationUseCases = Depends(get_invitation_use_cases),
) -> None:
    await invitations.revoke(
        audit_context(request, context), workspace_id, invitation_id
    )


@router.post(
    "/invitations/accept",
    response_model=AcceptInvitationResponse,
    # Public + unauthenticated + creates an account, exactly like /auth/register and
    # /auth/login — so it carries the same per-IP throttle. Without it this is the one
    # unauthenticated write endpoint an attacker can hammer (token guessing, and
    # account creation on every valid invite).
    dependencies=[Depends(rate_limit("invite_accept"))],
)
async def accept_invitation(
    body: AcceptInvitationRequest,
    request: Request,
    invitations: InvitationUseCases = Depends(get_invitation_use_cases),
) -> AcceptInvitationResponse:
    result = await invitations.accept(
        body.token,
        password=body.password,
        ip_address=request.client.host if request.client is not None else None,
    )
    return AcceptInvitationResponse(
        workspace_id=result.workspace_id, user_id=result.user_id, role=result.role
    )
