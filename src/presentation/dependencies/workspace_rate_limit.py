"""Bound workspace write volume for both JWT and API-key integrations."""

from fastapi import Depends, Request

from application.dtos.auth_dtos import AuthContext
from application.ports.rate_limiter import RateLimiter
from infrastructure.config.settings import Settings, get_settings
from presentation.dependencies.auth import get_current_workspace
from presentation.dependencies.providers import get_rate_limiter
from presentation.dependencies.rate_limit import _enforce


async def workspace_write_rate_limit(
    request: Request,
    context: AuthContext = Depends(get_current_workspace),
    limiter: RateLimiter = Depends(get_rate_limiter),
    settings: Settings = Depends(get_settings),
) -> None:
    if request.method in {"GET", "HEAD", "OPTIONS"}:
        return
    await _enforce(
        limiter,
        key=f"api:workspace:{context.workspace_id}",
        limit=settings.ratelimit.api_max,
        window_seconds=settings.ratelimit.api_window,
    )
