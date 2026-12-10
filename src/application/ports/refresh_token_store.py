from __future__ import annotations
from abc import ABC, abstractmethod
from datetime import datetime
from uuid import UUID


class RefreshTokenStore(ABC):
    @abstractmethod
    async def store(self, jti: str, user_id: UUID, expires_at: datetime) -> None: ...

    @abstractmethod
    async def exists(self, jti: str) -> bool: ...

    @abstractmethod
    async def rotate(
        self, old_jti: str, new_jti: str, user_id: UUID, expires_at: datetime
    ) -> bool:
        """Atomically consume the user's old token and index its replacement.

        Return False without creating a replacement when the old token is absent
        or belongs to another user. Must serialize with revoke_all_for_user.
        """
        ...

    @abstractmethod
    async def revoke(self, jti: str) -> bool: ...

    @abstractmethod
    async def revoke_all_for_user(self, user_id: UUID) -> None: ...
