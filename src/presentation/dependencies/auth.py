"""Authentication dependency — resolve a request into an AuthContext.

Two schemes resolve into the same `AuthContext`:
  - `Authorization: Bearer <access_jwt>`   -> JWT path (human / dashboard)
  - `Authorization: ApiKey <hf_live_...>`  -> API-key path (machine)

For the JWT path this is the Phase-6 trust boundary: the access token carries only
`sub=user_id`, so the active workspace is resolved (an `X-Workspace-Id` header, or the
caller's single membership for back-compat) and then membership is VERIFIED before any
downstream query — a valid token plus a foreign workspace is a 404 (anti-enumeration),
never cross-tenant access. The verified role is carried into AuthContext for RBAC.

API keys are already scoped to one workspace, so they skip membership resolution and
carry no role. Domain/application errors raised here are translated to HTTP by the
central exception handlers.
"""

from __future__ import annotations

import hmac
import logging
from datetime import UTC, datetime
from uuid import UUID

from fastapi import BackgroundTasks, Depends, Header, HTTPException, Request, status

from application.dtos.auth_dtos import AuthContext
from application.exceptions import InvalidTokenError
from application.ports.token_service import TokenService
from domain.entities.workspace_member import WorkspaceMember
from domain.exceptions.domain_exceptions import NotAMemberError
from domain.repositories.api_key_repository import ApiKeyRepository
from domain.repositories.workspace_member_repository import WorkspaceMemberRepository
from domain.services.api_key_generator import ApiKeyGenerator
from infrastructure.database.connection import Database
from infrastructure.database.repositories.sqlalchemy_api_key_repository import (
    SqlAlchemyApiKeyRepository,
)
from presentation.dependencies.providers import (
    get_api_key_generator,
    get_api_key_repository,
    get_token_service,
    get_workspace_member_repository,
)

_logger = logging.getLogger(__name__)


async def _record_api_key_usage(
    request: Request, key_id: UUID, used_at: datetime
) -> None:
    """Best-effort telemetry in its own transaction, after the request completes.

    Never carry a loaded key aggregate into a later save: that could resurrect a
    key revoked concurrently. Keeping this write out of the request transaction
    also avoids taking a key lock before credential-management's workspace lock.
    """
    try:
        db: Database = request.app.state.db
        async with db.session_scope() as session:
            await SqlAlchemyApiKeyRepository(session).record_usage(key_id, used_at)
    except Exception:
        # Usage is advisory. Do not expose credentials or turn a completed action
        # into an HTTP failure because the separate telemetry transaction failed.
        _logger.warning("Could not record API key usage")


def _unauthorized() -> HTTPException:
    # Fresh instance per raise: never share a mutable exception across requests.
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Missing or invalid credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )


async def get_current_workspace(
    request: Request,
    background_tasks: BackgroundTasks,
    authorization: str | None = Header(default=None),
    x_workspace_id: str | None = Header(default=None),
    tokens: TokenService = Depends(get_token_service),
    members: WorkspaceMemberRepository = Depends(get_workspace_member_repository),
    api_keys: ApiKeyRepository = Depends(get_api_key_repository),
    generator: ApiKeyGenerator = Depends(get_api_key_generator),
) -> AuthContext:
    if not authorization:
        raise _unauthorized()

    scheme, _, credentials = authorization.partition(" ")
    scheme = scheme.lower()
    credentials = credentials.strip()
    if not credentials:
        raise _unauthorized()

    if scheme == "bearer":
        claims = tokens.decode(credentials)  # Invalid/Expired -> 401 at edge
        if claims.token_type != "access":
            raise InvalidTokenError("Expected an access token")
        member = await _resolve_membership(members, claims.user_id, x_workspace_id)
        return AuthContext(
            workspace_id=member.workspace_id,
            user_id=claims.user_id,
            method="jwt",
            role=member.role,
        )

    if scheme == "apikey":
        key_hash = generator.hash_key(credentials)
        api_key = await api_keys.get_by_hash(key_hash)
        if api_key is None:
            raise _unauthorized()
        # Constant-time confirmation of the indexed lookup (anti timing-attack).
        if not hmac.compare_digest(key_hash, api_key.key_hash):
            raise _unauthorized()
        api_key.validate()  # ApiKeyInactive/Expired -> 401 at edge
        background_tasks.add_task(
            _record_api_key_usage, request, api_key.id, datetime.now(UTC)
        )
        return AuthContext(
            workspace_id=api_key.workspace_id,
            user_id=None,
            method="api_key",
            role=None,  # keys carry no role — see require_role
            api_key_id=api_key.id,
        )

    raise _unauthorized()


async def resolve_active_membership(
    members: WorkspaceMemberRepository,
    user_id: UUID,
    x_workspace_id: str | None,
) -> WorkspaceMember | None:
    """Resolve the active workspace and VERIFY the caller is a member of it.

    THE Phase-6 trust boundary, shared by the HTTP dependency and the WebSocket route
    so the security check lives in exactly one place. Returns the verified membership,
    or None when it can't be resolved to a single verified one — a foreign / unknown /
    malformed workspace, no membership at all, or an ambiguous multi-workspace request
    with no header. Each caller maps None to its transport's rejection (HTTP 404/400,
    WS close 4401); this function itself makes no HTTP decision.
    """
    if x_workspace_id is not None:
        try:
            workspace_id = UUID(x_workspace_id)
        except ValueError:
            return None
        return await members.get(workspace_id, user_id)

    # No header: default to the caller's single membership (back-compat — every user
    # migrating from Phase 5 owns exactly one workspace).
    memberships = await members.list_for_user(user_id)
    return memberships[0] if len(memberships) == 1 else None


async def _resolve_membership(
    members: WorkspaceMemberRepository,
    user_id: UUID,
    x_workspace_id: str | None,
) -> WorkspaceMember:
    """HTTP wrapper over `resolve_active_membership`: map the unresolved (None) case to
    the right status. A foreign / unknown / malformed workspace or no membership is a
    404 NotAMemberError (anti-enumeration — a non-member must not learn the workspace
    exists); a member who belongs to several workspaces but sent no header gets a
    helpful 400. `InsufficientRoleError` (403) is only for a member who lacks the role.
    """
    member = await resolve_active_membership(members, user_id, x_workspace_id)
    if member is not None:
        return member
    # Unresolved: give a multi-workspace caller a helpful 400; everyone else 404. The
    # re-query is only on this cold path (no membership, or ambiguous).
    if x_workspace_id is None and len(await members.list_for_user(user_id)) > 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You belong to multiple workspaces; set the X-Workspace-Id header",
        )
    raise NotAMemberError()
