"""Port for sending a plain transactional email (e.g. an invitation link).

Distinct from NotificationSender, which is AlertChannel-coupled and scoped to
alerting — it cannot carry a plain recipient + link (faza6 Decision #8). Contract:
- The adapter validates `to` and must never act as an open relay to an arbitrary
  address.
- `body` carries only what the caller put in it; the single-use invite token appears
  solely inside the link the caller built, and is never logged.
- `send` raises `EmailDeliveryError` on any transport failure (unconfigured or
  unreachable server, TLS, auth, rejection) and nothing transport-specific; the
  caller decides how to handle it. A malformed header (CR/LF in `to`/`subject`) is a
  caller bug and stays a `ValueError`.
"""

from __future__ import annotations

from abc import ABC, abstractmethod


class EmailSender(ABC):
    @abstractmethod
    async def send(self, to: str, subject: str, body: str) -> None: ...
