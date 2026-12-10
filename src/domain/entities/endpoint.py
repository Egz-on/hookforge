"""Endpoint entity representing a webhook endpoint with its associated properties and behaviors."""

from dataclasses import dataclass, field
from datetime import datetime, UTC
from uuid import UUID, uuid4
from domain.exceptions.domain_exceptions import (
    InvalidEndpointURLError,
    InvalidEventTypeError,
    MaxFailuresReachedError,
    EndpointInactiveError,
)


@dataclass(frozen=True)
class EndpointURL:
    value: str

    def __post_init__(self) -> None:
        if not self.value.startswith(("https://", "http://")):
            raise InvalidEndpointURLError(f"Invalid URL: {self.value}")


@dataclass(frozen=True)
class EventType:
    value: str

    def __post_init__(self) -> None:
        if "." not in self.value or len(self.value.split(".")) != 2:
            raise InvalidEventTypeError(
                f"Event type must be 'resource.action' format: {self.value}"
            )


@dataclass
class Endpoint:
    workspace_id: UUID
    url: EndpointURL
    secret: str
    event_types: list[EventType]
    id: UUID = field(default_factory=uuid4)
    is_active: bool = True
    failure_count: int = 0
    max_failure_count: int = 5
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))

    def accepts_event(self, event_type: EventType) -> bool:
        return event_type in self.event_types

    def record_failure(self) -> None:
        self.failure_count += 1
        if self.failure_count >= self.max_failure_count:
            self.deactivate()
            raise MaxFailuresReachedError(
                f"Endpoint {self.id} disabled after {self.failure_count} failures"
            )

    def record_success(self) -> None:
        self.failure_count = 0

    def deactivate(self) -> None:
        self.is_active = False

    def activate(self) -> None:
        self.is_active = True
        self.failure_count = 0

    def ensure_active(self) -> None:
        if not self.is_active:
            raise EndpointInactiveError(f"Endpoint {self.id} is not active")
