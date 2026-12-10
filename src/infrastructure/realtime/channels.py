"""The Redis pub/sub channel naming for the live delivery stream.

Isolation is structural: a socket only ever subscribes to its own workspace's
channel, derived server-side from the validated token — a client cannot express a
subscription to another workspace's channel.
"""

from __future__ import annotations

from uuid import UUID


def delivery_channel(workspace_id: UUID) -> str:
    return f"ws:deliveries:{workspace_id}"
