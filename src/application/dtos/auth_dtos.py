from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from uuid import UUID

from domain.entities.workspace_member import Role


@dataclass(frozen=True, slots=True)
class TokenClaims:
    user_id: UUID
    jti: str
    token_type: str  # "access" | "refresh" (JWT claim: "type")
    expires_at: datetime  # JWT claim: "exp"
    issued_at: datetime  # JWT claim: "iat"


@dataclass(frozen=True, slots=True)
class TokenPair:
    access_token: str
    refresh_token: str
    expires_in: int  # seconds until the access token expires
    token_type: str = "bearer"


@dataclass(frozen=True, slots=True)
class AuthContext:
    workspace_id: UUID
    user_id: UUID | None  # None when authenticated via API key
    method: Literal["jwt", "api_key"]
    # The verified member's role, carried into every use case / RBAC gate. None for
    # API keys (they have no role) — see get_current_workspace and require_role.
    role: Role | None = None
    api_key_id: UUID | None = None


@dataclass(frozen=True, slots=True)
class CreateApiKeyResult:
    id: UUID
    name: str
    raw_key: str  # shown only here, never stored or returned again
    created_at: datetime


@dataclass(frozen=True, slots=True)
class RateLimitResult:
    allowed: bool
    remaining: int
    retry_after: int  # seconds until the window refreshes


@dataclass(frozen=True, slots=True)
class RegisterUserResult:
    user_id: UUID
    workspace_id: UUID


@dataclass(frozen=True, slots=True)
class WorkspaceMembershipView:
    """One workspace the caller belongs to, flattened for `/auth/me`.

    `role` crosses the boundary as a plain string (the member_dtos rule) and the
    workspace name is joined in, so a client can render a workspace switcher without
    a second round trip per membership.
    """

    workspace_id: UUID
    name: str
    role: str
    joined_at: datetime  # the membership's created_at, not the workspace's


@dataclass(frozen=True, slots=True)
class MeView:
    """Read model for the caller's own identity.

    Exists because the access token carries only `sub`/`jti`/`type`/`iat`/`exp` — no
    email and no workspace — so this is the only way a signed-in client can learn who
    it is. `workspaces` is a tuple: the view is frozen, and a mutable list would let a
    caller mutate a "value" the use case returned.
    """

    user_id: UUID
    email: str
    is_active: bool
    created_at: datetime
    last_login_at: datetime | None
    workspaces: tuple[WorkspaceMembershipView, ...]


@dataclass(frozen=True, slots=True)
class ApiKeyView:
    """Read model for listing API keys — never exposes the key hash."""

    id: UUID
    name: str
    is_active: bool
    created_at: datetime
    last_used_at: datetime | None
    expires_at: datetime | None
