"""Unit tests for the pure SSRF address policy (no I/O)."""

from __future__ import annotations

import pytest

from domain.services.ssrf_policy import is_blocked_ip

pytestmark = pytest.mark.security

BLOCKED = [
    "127.0.0.1",  # loopback
    "0.0.0.0",  # unspecified
    "10.0.0.5",  # private A
    "172.16.0.1",  # private B
    "192.168.1.1",  # private C
    "169.254.169.254",  # link-local — the cloud-metadata endpoint
    "100.64.0.1",  # CGNAT (not globally routable)
    "203.0.113.5",  # TEST-NET-3 documentation range
    "224.0.0.1",  # multicast (is_global reports True — flags must still block it)
    "::1",  # IPv6 loopback
    "fd00::1",  # IPv6 unique-local
    "fe80::1",  # IPv6 link-local
    "::ffff:127.0.0.1",  # IPv4-mapped loopback
    "::ffff:10.0.0.1",  # IPv4-mapped private
    "not-an-ip",  # unparseable -> fail closed
]


@pytest.mark.parametrize("ip", BLOCKED)
def test_blocked_addresses(ip: str) -> None:
    assert is_blocked_ip(ip) is True


@pytest.mark.parametrize("ip", ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"])
def test_public_addresses_allowed(ip: str) -> None:
    assert is_blocked_ip(ip) is False
