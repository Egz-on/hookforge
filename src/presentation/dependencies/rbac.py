"""RBAC dependency — gate a route on a minimum workspace role.

Reads `AuthContext.role` (loaded by get_current_workspace AFTER membership is verified)
and rejects a member whose role is below `min_role` with 403 (InsufficientRoleError).
API keys carry no role: on the data plane they keep their existing capability
(allowed); on the management surface (`jwt_only=True`) they are rejected, because an
audited, actor-attributed action cannot be performed by a role-less, user-less key
(faza6 Decision #6 / §In-depth F).

`get_current_user_id` also lives here — not because it gates a role, but because it is
the same JWT-only decode (`_jwt_only_user`) with the role check dropped, and splitting
it into its own module would separate the two callers of that one security primitive.

The authorization *decision* stays in the domain (`Role.can_act_as`); this is only the
transport gate. It generalises the ad-hoc `if context.user_id is None: 403` pattern the
replay route still uses inline — the write routes get wired to `require_role` in a later
D slice (with the members/invitations/audit routers).
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from uuid import UUID

from fastapi import Depends, Header, HTTPException, Request, status

from application.dtos.audit_dtos import AuditContext
from application.dtos.auth_dtos import AuthContext
from application.exceptions import InvalidTokenError
from application.ports.token_service import TokenService
from domain.entities.workspace_member import Role
from domain.exceptions.domain_exceptions import InsufficientRoleError, NotAMemberError
from domain.repositories.workspace_member_repository import WorkspaceMemberRepository
from presentation.dependencies.auth import get_current_workspace
from presentation.dependencies.providers import (
    get_token_service,
    get_workspace_member_repository,
)


def require_role(
    min_role: Role, *, jwt_only: bool = False
) -> Callable[..., Awaitable[AuthContext]]:
    async def _dependency(
        context: AuthContext = Depends(get_current_workspace),
    ) -> AuthContext:
        if context.method == "api_key":
            if jwt_only:
                raise InsufficientRoleError(
                    "This action requires a user (JWT); API keys are not permitted"
                )
            return context  # data plane: keys keep their existing capability
        if context.role is None or not context.role.can_act_as(min_role):
            raise InsufficientRoleError(
                f"This action requires the '{min_role}' role or higher"
            )
        return context

    return _dependency


def require_workspace_role(
    min_role: Role,
) -> Callable[..., Awaitable[AuthContext]]:
    """Path-based gate for the workspace-MANAGEMENT surface (members/invitations/audit).

    Here the workspace IS the resource (`/workspaces/{workspace_id}/…`), so membership
    and role are verified against the PATH workspace_id — not the X-Workspace-Id header
    (faza6 Decision #2). These routes are JWT-only: an API key (no user, no role) can't
    be the actor of an audited human action, so it is rejected with 403 (§ In-depth F).
    A non-member is 404 (anti-enumeration); an under-privileged member is 403.
    """

    async def _dependency(
        workspace_id: UUID,
        authorization: str | None = Header(default=None),
        tokens: TokenService = Depends(get_token_service),
        members: WorkspaceMemberRepository = Depends(get_workspace_member_repository),
    ) -> AuthContext:
        user_id = _jwt_only_user(authorization, tokens)
        member = await members.get(workspace_id, user_id)
        if member is None:
            raise NotAMemberError()  # 404, never revealing whether the workspace exists
        if not member.role.can_act_as(min_role):
            raise InsufficientRoleError(
                f"This action requires the '{min_role}' role or higher"
            )
        return AuthContext(
            workspace_id=workspace_id,
            user_id=user_id,
            method="jwt",
            role=member.role,
        )

    return _dependency


async def get_current_user_id(
    authorization: str | None = Header(default=None),
    tokens: TokenService = Depends(get_token_service),
) -> UUID:
    """Identify the caller WITHOUT resolving a workspace — for user-scoped routes.

    The thin FastAPI wrapper over `_jwt_only_user`, so /auth/me can authenticate a
    request without `get_current_workspace`: that dependency 400s a multi-workspace
    caller who sent no X-Workspace-Id header, which is precisely the caller /me exists
    to serve. No membership is verified here because no workspace is touched; any route
    using this must stay within the user's own data.
    """
    return _jwt_only_user(authorization, tokens)


def _jwt_only_user(authorization: str | None, tokens: TokenService) -> UUID:
    """Decode a Bearer access token to its user_id, rejecting API keys (403) and
    bad/missing tokens (401) — management routes are JWT-only."""
    if not authorization:
        raise _unauthorized()
    scheme, _, credentials = authorization.partition(" ")
    scheme = scheme.lower()
    credentials = credentials.strip()
    if not credentials:
        raise _unauthorized()
    if scheme == "apikey":
        raise InsufficientRoleError(
            "This action requires a user (JWT); API keys are not permitted"
        )
    if scheme != "bearer":
        raise _unauthorized()
    claims = tokens.decode(credentials)  # Invalid/Expired -> 401 at edge
    if claims.token_type != "access":
        raise InvalidTokenError("Expected an access token")
    return claims.user_id


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Missing or invalid credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )


def audit_context(request: Request, context: AuthContext) -> AuditContext:
    """Build the AuditContext for a mutating management action from the verified
    AuthContext + the request's peer IP. Management routes are JWT-only, so
    `user_id` is always present; `request.client.host` is the socket peer (trust it
    only behind an ingress running uvicorn with --proxy-headers, faza6 §J)."""
    assert (
        context.user_id is not None
    )  # guaranteed by require_workspace_role (JWT-only)
    return AuditContext(
        actor_user_id=context.user_id,
        ip_address=request.client.host if request.client is not None else None,
    )
