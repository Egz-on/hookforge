"""API key use cases — create, revoke, list.

One grouped use-case class for the API-key resource: every operation the
application exposes for API keys lives here as a method. `create` mints a key via
the `ApiKeyGenerator` domain service and returns the raw value exactly once;
`revoke` and `list` go purely through the repository. Every operation is scoped to
a workspace so a caller can never reach another workspace's keys.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from application.dtos.auth_dtos import ApiKeyView, AuthContext, CreateApiKeyResult
from domain.entities.api_key import ApiKey
from domain.entities.workspace_member import Role
from domain.exceptions.domain_exceptions import (
    ApiKeyNotFoundError,
    InsufficientRoleError,
    NotAMemberError,
)
from domain.repositories.api_key_repository import ApiKeyRepository
from domain.repositories.workspace_member_repository import WorkspaceMemberRepository
from domain.repositories.workspace_repository import WorkspaceRepository
from domain.services.api_key_generator import ApiKeyGenerator


class ApiKeyUseCases:
    def __init__(
        self,
        api_keys: ApiKeyRepository,
        generator: ApiKeyGenerator,
        workspaces: WorkspaceRepository,
        members: WorkspaceMemberRepository,
    ) -> None:
        self._api_keys = api_keys
        self._generator = generator
        self._workspaces = workspaces
        self._members = members

    async def create(
        self,
        workspace_id: UUID,
        name: str,
        expires_at: datetime | None = None,
        *,
        context: AuthContext,
    ) -> CreateApiKeyResult:
        if context.workspace_id != workspace_id:
            raise NotAMemberError()
        if await self._workspaces.get_for_update(workspace_id) is None:
            raise NotAMemberError()
        # The request dependency may have authorized before another transaction
        # removed/demoted the actor. Do not mint a new capability from stale auth.
        if context.method == "jwt":
            if context.user_id is None:
                raise NotAMemberError()
            member = await self._members.get(workspace_id, context.user_id)
            if member is None:
                raise NotAMemberError()
            if not member.role.can_act_as(Role.ADMIN):
                raise InsufficientRoleError()
        else:
            key = (
                await self._api_keys.get_by_id(context.api_key_id)
                if context.api_key_id is not None
                else None
            )
            if key is None or key.workspace_id != workspace_id:
                raise ApiKeyNotFoundError()
            key.validate()
        raw_key, key_hash = self._generator.generate()
        api_key = ApiKey(
            workspace_id=workspace_id,
            key_hash=key_hash,
            name=name,
            expires_at=expires_at,
        )
        await self._api_keys.save(api_key)
        return CreateApiKeyResult(
            id=api_key.id,
            name=api_key.name,
            raw_key=raw_key,  # shown once here, never stored or returned again
            created_at=api_key.created_at,
        )

    async def revoke(self, workspace_id: UUID, api_key_id: UUID) -> None:
        api_key = await self._api_keys.get_by_id(api_key_id)
        # Same error for "missing" and "wrong workspace" -> no cross-workspace probing.
        if api_key is None or api_key.workspace_id != workspace_id:
            raise ApiKeyNotFoundError()
        api_key.revoke()
        await self._api_keys.save(api_key)

    async def list(self, workspace_id: UUID) -> list[ApiKeyView]:
        api_keys = await self._api_keys.get_by_workspace_id(workspace_id)
        return [
            ApiKeyView(
                id=key.id,
                name=key.name,
                is_active=key.is_active,
                created_at=key.created_at,
                last_used_at=key.last_used_at,
                expires_at=key.expires_at,
            )
            for key in api_keys
        ]
