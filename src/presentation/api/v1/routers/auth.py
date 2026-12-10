"""Auth router — register, login, refresh, logout, me."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, status

from application.dtos.auth_dtos import MeView, TokenPair
from application.use_cases.auth_use_cases import AuthUseCases
from presentation.api.v1.schemas.auth_schemas import (
    LoginRequest,
    MeResponse,
    RefreshRequest,
    RegisterRequest,
    RegisterResponse,
    TokenResponse,
    WorkspaceMembershipItem,
)
from presentation.dependencies.providers import get_auth_use_cases
from presentation.dependencies.rate_limit import rate_limit
from presentation.dependencies.rbac import get_current_user_id

router = APIRouter(prefix="/auth", tags=["auth"])


def _token_response(pair: TokenPair) -> TokenResponse:
    return TokenResponse(
        access_token=pair.access_token,
        refresh_token=pair.refresh_token,
        token_type=pair.token_type,
        expires_in=pair.expires_in,
    )


def _me_response(view: MeView) -> MeResponse:
    return MeResponse(
        user_id=view.user_id,
        email=view.email,
        is_active=view.is_active,
        created_at=view.created_at,
        last_login_at=view.last_login_at,
        workspaces=[
            WorkspaceMembershipItem(
                workspace_id=w.workspace_id,
                name=w.name,
                role=w.role,
                joined_at=w.joined_at,
            )
            for w in view.workspaces
        ],
    )


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
    response_model=RegisterResponse,
    dependencies=[Depends(rate_limit("register"))],
)
async def register(
    body: RegisterRequest,
    auth: AuthUseCases = Depends(get_auth_use_cases),
) -> RegisterResponse:
    result = await auth.register(body.email, body.password, body.workspace_name)
    return RegisterResponse(user_id=result.user_id, workspace_id=result.workspace_id)


@router.post(
    "/login",
    response_model=TokenResponse,
    dependencies=[Depends(rate_limit("login"))],
)
async def login(
    body: LoginRequest,
    auth: AuthUseCases = Depends(get_auth_use_cases),
) -> TokenResponse:
    return _token_response(await auth.authenticate(body.email, body.password))


@router.post("/refresh", response_model=TokenResponse)
async def refresh(
    body: RefreshRequest,
    auth: AuthUseCases = Depends(get_auth_use_cases),
) -> TokenResponse:
    return _token_response(await auth.refresh(body.refresh_token))


@router.get("/me", response_model=MeResponse)
async def get_current_user(
    # `get_current_user_id`, NOT `get_current_workspace`: the latter 400s a caller who
    # belongs to several workspaces and sent no X-Workspace-Id — the exact caller this
    # route exists to tell which workspaces they have.
    user_id: UUID = Depends(get_current_user_id),
    auth: AuthUseCases = Depends(get_auth_use_cases),
) -> MeResponse:
    return _me_response(await auth.me(user_id))


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    body: RefreshRequest,
    auth: AuthUseCases = Depends(get_auth_use_cases),
) -> None:
    await auth.logout(body.refresh_token)
