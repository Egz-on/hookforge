from __future__ import annotations
from abc import ABC, abstractmethod
from uuid import UUID

from domain.entities.user import User, Email


class UserRepository(ABC):
    """User interface repository."""

    @abstractmethod
    async def save(self, user: User) -> None: ...

    @abstractmethod
    async def get_by_id(self, user_id: UUID) -> User | None: ...

    @abstractmethod
    async def get_by_email(self, email: Email) -> User | None: ...
