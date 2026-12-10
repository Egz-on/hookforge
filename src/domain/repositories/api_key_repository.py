from __future__ import annotations
from abc import ABC, abstractmethod
from domain.entities.api_key import ApiKey
from uuid import UUID
from datetime import datetime


class ApiKeyRepository(ABC):
    "Api key repo"

    @abstractmethod
    async def save(self, api_key: ApiKey) -> None: ...

    @abstractmethod
    async def get_by_hash(self, key_hash: str) -> ApiKey | None: ...

    @abstractmethod
    async def get_by_id(self, api_key_id: UUID) -> ApiKey | None: ...

    @abstractmethod
    async def get_by_workspace_id(self, workspace_id: UUID) -> list[ApiKey]: ...

    @abstractmethod
    async def record_usage(self, api_key_id: UUID, used_at: datetime) -> None:
        """Update only last_used_at; never overwrite revocation state."""
        ...
