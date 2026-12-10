"""AlertRule entity with AlertChannel and AlertDestination value objects.

An AlertRule watches a workspace (optionally narrowed to one endpoint) and fires a
notification once the failures inside its window reach the threshold. The firing
decision (`should_fire`) lives here; the windowing/cooldown orchestration lives in
the EvaluateAlertRules use case, and the actual send lives behind the
NotificationSender port.
"""

import re
from dataclasses import dataclass, field
from datetime import datetime, UTC
from enum import StrEnum
from uuid import UUID, uuid4

from domain.exceptions.domain_exceptions import (
    InvalidAlertChannelError,
    InvalidAlertDestinationError,
)

# Pragmatic email check: a non-empty local part, `@`, then a dotted domain of two or
# more non-empty labels. Rejects the malformed cases the presence-only check let
# through — `@.`, `x@y.`, `a@b..c`, `no-dot@localhost`, leading/trailing dots,
# whitespace. Not full RFC 5322 — deliberately (a real send still validates via SMTP).
_EMAIL_RE = re.compile(r"[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+")


class AlertChannel(StrEnum):
    """The transport an alert is delivered over. Only EMAIL ships in the MVP.

    Kept as a StrEnum (not a free string) so the destination VO can validate the
    address format per channel; new channels (Slack, generic webhook) are added
    here plus a matching NotificationSender adapter, not a schema change.
    """

    EMAIL = "email"


@dataclass(frozen=True)
class AlertDestination:
    """Where an alert is sent, validated for the channel it belongs to.

    Carries its `channel` so the VO can never exist in an invalid state: an EMAIL
    destination must be a well-formed address. A channel with no validator yet
    raises InvalidAlertChannelError, keeping the notifier from becoming an open
    relay to an unvalidated target.
    """

    value: str
    channel: AlertChannel

    def __post_init__(self) -> None:
        if self.channel is AlertChannel.EMAIL:
            if not _EMAIL_RE.fullmatch(self.value):
                raise InvalidAlertDestinationError(self.value, str(self.channel))
        else:
            raise InvalidAlertChannelError(str(self.channel))


@dataclass
class AlertRule:
    # Fields without defaults must come first (dataclass rule); `endpoint_id` is
    # nullable (null = every endpoint in the workspace) so it carries a default
    # and follows the required fields, as do the identity/audit fields.
    workspace_id: UUID
    failure_threshold: int
    window_minutes: int
    channel: AlertChannel
    destination: AlertDestination
    endpoint_id: UUID | None = None
    id: UUID = field(default_factory=uuid4)
    is_active: bool = True
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))

    def should_fire(self, failure_count: int) -> bool:
        return failure_count >= self.failure_threshold

    def activate(self) -> None:
        self.is_active = True

    def deactivate(self) -> None:
        self.is_active = False
