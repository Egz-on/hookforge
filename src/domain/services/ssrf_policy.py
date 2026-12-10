"""SSRF address policy — the pure rule for whether an IP is a legal webhook target.

Stdlib only, no I/O (DNS resolution lives behind the `HostResolver` port). A webhook
target must be a globally-routable public unicast address; everything else is refused so
a registered endpoint can never coerce the delivery worker into calling loopback, an RFC
1918 private range, link-local (incl. the 169.254.169.254 cloud-metadata endpoint), a
reserved/documentation/CGNAT range, multicast, or the unspecified address.

`is_global` alone is NOT sufficient (e.g. multicast 224.0.0.1 reports is_global=True), and
IPv4-mapped IPv6 (``::ffff:127.0.0.1``) must be caught too — so the rule ORs the explicit
category flags with ``not is_global``.
"""

from __future__ import annotations

import ipaddress


def is_blocked_ip(ip: str) -> bool:
    """Return True if `ip` must NOT be used as a webhook target.

    Accepts an IP string; a value that is not a valid IP is treated as blocked (fail
    closed) rather than raising.
    """
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return True
    # An IPv4-mapped IPv6 address (::ffff:a.b.c.d) hides an IPv4 target; classify the
    # embedded IPv4 so a mapped-private/loopback address can't slip through.
    mapped = getattr(addr, "ipv4_mapped", None)
    if mapped is not None:
        addr = mapped
    return (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_reserved
        or addr.is_multicast
        or addr.is_unspecified
        or not addr.is_global
    )
