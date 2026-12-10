"""Shared helpers for the analytics SQL repositories.

Failure/latency analytics read `delivery_attempts` (the append-only try log), NOT
`message_deliveries.status`: a delivery only ever persists as pending/success/
dead_letter (a failed-but-retryable delivery goes back to pending), so failed
*attempts* — not delivery status — are the real signal for counts, percentiles,
and alerting. `percentile_cont` runs in Postgres; its double-precision result is
rounded to an int here.
"""

from __future__ import annotations

from sqlalchemy import case
from sqlalchemy.sql.elements import ColumnElement

from domain.entities.message_delivery import DeliveryStatus
from infrastructure.database.models import DeliveryAttemptModel


def to_int(value: float | None) -> int | None:
    """Round a Postgres double (e.g. percentile_cont) to an int, preserving None."""
    return int(round(value)) if value is not None else None


def success_latency() -> ColumnElement[int | None]:
    """`latency_ms` for successful attempts, NULL otherwise.

    Latency percentiles must describe healthy responses only. Failed attempts also
    record a latency (a timeout up to the deadline, a transport error at time-of-error),
    so feeding them into `percentile_cont` drags the reported response time toward the
    timeout ceiling. `percentile_cont` ignores NULLs, so wrapping the column in this
    case() restricts the percentile population to successes without a separate filter.
    Shared so the live 24h read and the sealed daily rollup stay consistent.
    """
    return case(
        (
            DeliveryAttemptModel.status == DeliveryStatus.SUCCESS.value,
            DeliveryAttemptModel.latency_ms,
        ),
        else_=None,
    )
