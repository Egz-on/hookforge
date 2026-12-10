"""WebhookUrlGuard — the SSRF defense for webhook targets.

Composes the pure address policy (`domain.services.ssrf_policy`) with the `HostResolver`
port. Used in two places (defense in depth): at endpoint registration/update (block a bad
target before it is ever stored) and at delivery time (re-resolve right before the POST so
a benign host that later rebinds to a private IP is still refused).

Self-hosters who legitimately deliver to internal receivers opt out via
`HTTP_ALLOW_PRIVATE_TARGETS`, which turns the guard into a no-op.
"""

from __future__ import annotations

import ipaddress
from urllib.parse import urlsplit

from application.ports.host_resolver import HostResolver
from domain.exceptions.domain_exceptions import UnsafeWebhookURLError
from domain.services.ssrf_policy import is_blocked_ip


class WebhookUrlGuard:
    def __init__(
        self, resolver: HostResolver, *, allow_private_targets: bool = False
    ) -> None:
        self._resolver = resolver
        self._allow_private = allow_private_targets

    async def ensure_safe(self, url: str) -> list[str] | None:
        """Return the vetted IPs the caller must pin, or `None` for an explicit opt-out.

        The distinction matters at the call site: `None` means the guard was disabled
        by `HTTP_ALLOW_PRIVATE_TARGETS` and the caller should connect by name as
        before, whereas a returned list means the caller MUST connect to one of those
        addresses. Returning the addresses rather than just raising is what lets the
        sender pin them into the socket, so a second resolution — by a different
        encoder or at a later moment — cannot reach a host the guard never vetted.
        """
        if self._allow_private:
            return None
        try:
            host = urlsplit(url).hostname
        except ValueError:
            # urlsplit rejects a malformed authority (e.g. the unclosed IPv6 literal
            # "http://[::1"). EndpointURL only validates the scheme prefix, so this is
            # reachable from user input — turn it into the 422 the caller expects
            # instead of letting a bare ValueError escape as a 500.
            raise UnsafeWebhookURLError("malformed url") from None
        if not host:
            raise UnsafeWebhookURLError("missing host")
        # An IP literal is classified directly (no DNS); a hostname is resolved and EVERY
        # returned address must be public — a host can hand back several A/AAAA records.
        try:
            ipaddress.ip_address(host)
        except ValueError:
            ips = await self._resolver.resolve(host)
            if not ips:
                raise UnsafeWebhookURLError("could not resolve host")
        else:
            ips = [host]
        if any(is_blocked_ip(ip) for ip in ips):
            raise UnsafeWebhookURLError()
        return ips
