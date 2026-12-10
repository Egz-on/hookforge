"""DNS-backed `HostResolver` — resolves a hostname via the event loop's getaddrinfo.

Runs the blocking lookup in the loop's default executor (never blocks the event loop),
returns the deduped IP strings, and swallows resolution failures into an empty list so the
guard can fail closed on an unresolvable host.
"""

from __future__ import annotations

import asyncio
import socket

from application.ports.host_resolver import HostResolver


class DnsHostResolver(HostResolver):
    async def resolve(self, host: str) -> list[str]:
        loop = asyncio.get_running_loop()
        try:
            infos = await loop.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
        except (OSError, UnicodeError):
            # socket.gaierror is an OSError subclass. UnicodeError is NOT — getaddrinfo
            # raises it (via IDNA encoding) for a label over 63 chars or a bad ACE label,
            # so without it a crafted hostname escapes as a 500 instead of failing closed.
            return []
        # info[4][0] is the sockaddr IP; dedupe across A/AAAA and duplicate records.
        return list({info[4][0] for info in infos})
