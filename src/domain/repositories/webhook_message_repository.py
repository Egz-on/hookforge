from __future__ import annotations
from abc import ABC, abstractmethod
from uuid import UUID
from domain.entities.webhook_message import WebhookMessage


class WebhookMessageRepository(ABC):
    @abstractmethod
    async def save(self, webhook_message: WebhookMessage) -> None: ...

    @abstractmethod
    async def get_by_id(self, webhook_message_id: UUID) -> WebhookMessage | None: ...

    @abstractmethod
    async def get_by_idempotency_key(
        self, workspace_id: UUID, idempotency_key: str
    ) -> WebhookMessage | None: ...
