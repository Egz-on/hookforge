"""API-keys router — create, list, delete (all workspace-scoped, protected)."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, status

from application.dtos.auth_dtos import AuthContext
from application.use_cases.api_key_use_cases import ApiKeyUseCases
from domain.entities.workspace_member import Role
from presentation.api.v1.schemas.api_key_schemas import (
    ApiKeyListItem,
    ApiKeyResponse,
    CreateApiKeyRequest,
)
from presentation.dependencies.auth import get_current_workspace
from presentation.dependencies.providers import get_api_key_use_cases
from presentation.dependencies.rbac import require_role

router = APIRouter(prefix="/api-keys", tags=["api-keys"])

# Managing keys is admin+ for human callers; API keys keep their capability (§F).
_require_manage = require_role(Role.ADMIN)


@router.post("", status_code=status.HTTP_201_CREATED, response_model=ApiKeyResponse)
async def create_api_key(
    body: CreateApiKeyRequest,
    context: AuthContext = Depends(_require_manage),
    api_keys: ApiKeyUseCases = Depends(get_api_key_use_cases),
) -> ApiKeyResponse:
    result = await api_keys.create(
        context.workspace_id, body.name, body.expires_at, context=context
    )
    return ApiKeyResponse(
        id=result.id,
        name=result.name,
        raw_key=result.raw_key,  # returned exactly once
        created_at=result.created_at,
    )


@router.get("", response_model=list[ApiKeyListItem])
async def list_api_keys(
    context: AuthContext = Depends(get_current_workspace),
    api_keys: ApiKeyUseCases = Depends(get_api_key_use_cases),
) -> list[ApiKeyListItem]:
    views = await api_keys.list(context.workspace_id)
    return [
        ApiKeyListItem(
            id=v.id,
            name=v.name,
            is_active=v.is_active,
            created_at=v.created_at,
            last_used_at=v.last_used_at,
            expires_at=v.expires_at,
        )
        for v in views
    ]


@router.delete("/{api_key_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_api_key(
    api_key_id: UUID,
    context: AuthContext = Depends(_require_manage),
    api_keys: ApiKeyUseCases = Depends(get_api_key_use_cases),
) -> None:
    await api_keys.revoke(context.workspace_id, api_key_id)
