from __future__ import annotations
from abc import ABC, abstractmethod


class PasswordHasher(ABC):
    @abstractmethod
    async def hash(self, plain: str) -> str: ...

    @abstractmethod
    async def verify(self, plain: str, hashed: str) -> bool: ...
