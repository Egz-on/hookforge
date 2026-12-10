"""Unit tests for WebhookUrlGuard — the SSRF guard composing the resolver + policy."""

from __future__ import annotations

import pytest

from application.ports.host_resolver import HostResolver
from application.services.webhook_url_guard import WebhookUrlGuard
from domain.exceptions.domain_exceptions import UnsafeWebhookURLError

pytestmark = pytest.mark.security


class _FakeResolver(HostResolver):
    def __init__(self, mapping: dict[str, list[str]]) -> None:
        self._mapping = mapping

    async def resolve(self, host: str) -> list[str]:
        return self._mapping.get(host, [])


def _guard(mapping: dict[str, list[str]] | None = None, *, allow: bool = False):
    return WebhookUrlGuard(_FakeResolver(mapping or {}), allow_private_targets=allow)


class TestEnsureSafe:
    async def test_public_hostname_passes(self) -> None:
        await _guard({"api.example.com": ["93.184.216.34"]}).ensure_safe(
            "https://api.example.com/hook"
        )  # no raise

    async def test_hostname_resolving_to_private_is_blocked(self) -> None:
        with pytest.raises(UnsafeWebhookURLError):
            await _guard({"evil.example.com": ["10.0.0.5"]}).ensure_safe(
                "https://evil.example.com/hook"
            )

    async def test_blocked_if_any_resolved_ip_is_private(self) -> None:
        # A host handing back one public and one private A record must be refused.
        with pytest.raises(UnsafeWebhookURLError):
            await _guard(
                {"mixed.example.com": ["93.184.216.34", "127.0.0.1"]}
            ).ensure_safe("https://mixed.example.com/hook")

    async def test_ip_literal_private_is_blocked_without_dns(self) -> None:
        # No mapping entry -> if it tried DNS it would fail; it must classify the literal.
        with pytest.raises(UnsafeWebhookURLError):
            await _guard().ensure_safe("http://169.254.169.254/latest/meta-data/")

    async def test_ip_literal_public_passes(self) -> None:
        await _guard().ensure_safe("https://8.8.8.8/hook")  # no raise

    async def test_ipv6_loopback_literal_is_blocked(self) -> None:
        with pytest.raises(UnsafeWebhookURLError):
            await _guard().ensure_safe("http://[::1]:8080/hook")

    async def test_unresolvable_host_fails_closed(self) -> None:
        with pytest.raises(UnsafeWebhookURLError):
            await _guard().ensure_safe("https://nope.invalid/hook")

    async def test_missing_host_is_blocked(self) -> None:
        with pytest.raises(UnsafeWebhookURLError):
            await _guard().ensure_safe("https:///only-a-path")

    async def test_allow_private_bypasses_everything(self) -> None:
        # Self-hoster opt-out: even a loopback literal is allowed, and no DNS is attempted.
        await _guard(allow=True).ensure_safe("http://127.0.0.1:9000/hook")  # no raise

    async def test_error_never_leaks_the_resolved_ip(self) -> None:
        # Anti-oracle: the message must not echo which internal IP it hit.
        with pytest.raises(UnsafeWebhookURLError) as exc:
            await _guard({"h.example.com": ["10.1.2.3"]}).ensure_safe(
                "https://h.example.com/x"
            )
        assert "10.1.2.3" not in str(exc.value)
