from __future__ import annotations
from abc import ABC, abstractmethod
from uuid import UUID

from domain.entities.delivery_attempt import DeliveryAttempt


class DeliveryAttemptRepository(ABC):
    @abstractmethod
    async def save(self, delivery_attempt: DeliveryAttempt) -> None: ...

    @abstractmethod
    async def get_by_message_delivery_id(
        self, message_delivery_id: UUID
    ) -> list[DeliveryAttempt]: ...
