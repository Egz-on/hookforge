"""Prometheus instruments — the six Phase-6 series, on a dedicated registry.

A dedicated `CollectorRegistry` (not the process-global default) so re-imports in tests
don't double-register, and so a multiprocess registry can be swapped in for the Celery
worker (which has no HTTP server of its own — faza6 §K). CRITICAL: no metric is labelled
with `workspace_id` — that would be both a cardinality bomb and a cross-tenant info leak.

`api_requests_total` is recorded by the API's MetricsMiddleware. The five webhook series
originate in the delivery worker and are exposed via the worker's own (multiprocess)
exposition; they are declared here so both processes share one definition.
"""

from __future__ import annotations

import os

from prometheus_client import (
    CollectorRegistry,
    Counter,
    Gauge,
    Histogram,
    start_http_server,
)
from prometheus_client.multiprocess import MultiProcessCollector

# When this env var is set, prometheus_client stores every sample in mmap files under
# the directory instead of in-process memory, so the values a Celery PREFORK CHILD
# writes are visible to the exposition server running in the worker's MAIN process. It
# is REQUIRED for a correct prefork exposition (docker-compose/Helm set it); without it
# only same-process samples are seen (fine for the API and for `--pool=solo`).
_MULTIPROC_DIR_ENV = "PROMETHEUS_MULTIPROC_DIR"

registry = CollectorRegistry()

# --- API-origin (recorded by MetricsMiddleware) ---
api_requests_total = Counter(
    "api_requests_total",
    "Total HTTP API requests handled.",
    ["method", "path", "status"],
    registry=registry,
)

# --- Worker-origin (recorded by the delivery worker) ---
webhook_deliveries_total = Counter(
    "webhook_deliveries_total",
    "Total webhook deliveries, by terminal status.",
    ["status"],
    registry=registry,
)
webhook_delivery_duration_seconds = Histogram(
    "webhook_delivery_duration_seconds",
    "Wall-clock duration of a webhook delivery attempt.",
    registry=registry,
)
webhook_retries_total = Counter(
    "webhook_retries_total",
    "Total webhook delivery retries scheduled.",
    registry=registry,
)
webhook_dead_letter_total = Counter(
    "webhook_dead_letter_total",
    "Total deliveries moved to the dead-letter state.",
    registry=registry,
)
active_endpoints_count = Gauge(
    "active_endpoints_count",
    "Currently active endpoints.",
    # A Beat-scheduled task refreshes this in a worker child; in multiprocess mode the
    # most-recent write wins on exposition (a plain per-pid sum would double-count).
    multiprocess_mode="livemostrecent",
    registry=registry,
)


def build_exposition_registry() -> CollectorRegistry:
    """Return the registry the worker's HTTP server serves.

    In multiprocess mode (``PROMETHEUS_MULTIPROC_DIR`` set) a fresh registry with a
    ``MultiProcessCollector`` aggregates every prefork child's mmap files — the only way
    the MAIN-process server sees a child's counters. Otherwise the in-process ``registry``
    is served directly (single-process / ``--pool=solo`` dev).
    """
    if os.environ.get(_MULTIPROC_DIR_ENV):
        exposition = CollectorRegistry()
        MultiProcessCollector(exposition)
        return exposition
    return registry


def start_worker_metrics_server(port: int) -> None:
    """Start the worker's Prometheus exposition server (MAIN process only).

    Called once from the Celery ``worker_init`` signal — never per prefork child, which
    would bind the same port N times. Runs in a daemon thread, so it never blocks the
    worker. The five webhook series originate in tasks executed by the children and are
    surfaced here via the multiprocess registry (faza6 §K).
    """
    start_http_server(port, registry=build_exposition_registry())
