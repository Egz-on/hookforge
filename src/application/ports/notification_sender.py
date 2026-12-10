"""Port for sending an alert notification.

Hides the transport (SMTP in infrastructure) behind a contract the application can
fake. Only the alert *transport* lives here — the alert *decision* (windowing,
threshold, cooldown) stays in EvaluateAlertRules and the AlertRule entity.

Contract:
- The adapter validates `destination` for `channel` and must never act as an open
  relay to an arbitrary target (email address for EMAIL; a webhook/Slack channel,
  if added later, applies the same SSRF rules as endpoints).
- `body` carries ids + counts only — never the raw webhook payload or endpoint secret.
- Unlike DeliveryEventPublisher, `send` MAY raise: `EmailDeliveryError` on a
  transport failure, a domain error for an unsupported channel or unapproved
  destination. The caller (EvaluateAlertRules) records the failed attempt and moves on.
"""

from __future__ import annotations

from abc import ABC, abstractmethod

from domain.entities.alert_rule import AlertChannel


class NotificationSender(ABC):
    @abstractmethod
    async def send(
        self, channel: AlertChannel, destination: str, subject: str, body: str
    ) -> None: ...
