"""ApiKey entity representing an API key for authenticating requests to the HookForge API."""

from dataclasses import dataclass, field
from datetime import datetime, UTC
from uuid import UUID, uuid4
from domain.exceptions.domain_exceptions import (
    ApiKeyExpiredError,
    ApiKeyInactiveError,
)


@dataclass
class ApiKey:
    workspace_id: UUID
    key_hash: str
    name: str
    id: UUID = field(default_factory=uuid4)
    is_active: bool = True
    last_used_at: datetime | None = None
    expires_at: datetime | None = None
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))

    def validate(self) -> None:
        if not self.is_active:
            raise ApiKeyInactiveError(f"API key '{self.name}' is inactive")
        if self.expires_at and datetime.now(UTC) > self.expires_at:
            raise ApiKeyExpiredError(f"API key '{self.name}' has expired")

    def record_usage(self) -> None:
        self.last_used_at = datetime.now(UTC)

    def revoke(self) -> None:
        self.is_active = False
