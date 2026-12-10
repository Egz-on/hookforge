"""Port for resolving a hostname to its IP addresses — the SSRF guard's I/O boundary.

The address *policy* (is an IP a legal webhook target?) is pure domain logic
(`domain.services.ssrf_policy`); DNS resolution is I/O, so it sits behind this port and
is implemented in infrastructure. Unit tests inject a fake resolver and never touch DNS.
"""

from __future__ import annotations

from abc import ABC, abstractmethod


class HostResolver(ABC):
    @abstractmethod
    async def resolve(self, host: str) -> list[str]:
        """Resolve `host` to its IP address strings; return [] if it cannot be resolved."""
        ...
