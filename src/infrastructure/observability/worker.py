"""Celery worker/beat observability wiring — logging, Sentry, metrics, request-id.

The Celery processes have no FastAPI ``lifespan`` to bootstrap observability, so this
module hangs the equivalent off Celery's lifecycle signals. Importing it (the worker
does, via ``tasks.py``) only CONNECTS the handlers — nothing runs until Celery fires the
signals, so the API importing the task-queue adapter never starts a server or reads
`AUTH_SECRET_KEY`. Signal firing per process type:

    celeryd_init            (MAIN, worker ONLY)  -> configure logging + init Sentry
    beat_init               (MAIN, beat ONLY)    -> configure logging + init Sentry
    worker_init             (MAIN, worker only)  -> start the metrics HTTP server
    worker_process_init     (each prefork CHILD) -> re-configure logging (fork safety)
    task_prerun/postrun     (CHILD, per task)    -> bind/clear the request-id
    worker_process_shutdown (each CHILD exit)    -> mark the pid dead (multiprocess)

`celeryd_init` fires ONLY in the worker program and `beat_init` ONLY in the standalone
beat program (docker-compose runs `celery worker` and `celery beat` as separate
services), so BOTH must bootstrap logging + Sentry or the beat process would run
uninstrumented — no JSON logs, no Sentry capture for a scheduler failure.

The metrics server runs in the MAIN process only (`worker_init`, not
`worker_process_init`) — one bind of the port, never N. Under prefork the counters are
written by the CHILD tasks and must reach that MAIN-process server, which only works in
multiprocess mode (faza6 §K) — hence the mmap `PROMETHEUS_MULTIPROC_DIR`. Beat schedules
tasks but runs none, so it needs no metrics server.
"""

from __future__ import annotations

import os
import sys
from typing import Any
from uuid import uuid4

from celery.signals import (
    beat_init,
    celeryd_init,
    task_postrun,
    task_prerun,
    worker_init,
    worker_process_init,
    worker_process_shutdown,
)

from application.dtos.analytics_dtos import DeliveryStatusEvent
from application.use_cases.process_delivery import INACTIVE_ENDPOINT_ERROR
from domain.entities.message_delivery import DeliveryStatus
from infrastructure.config.settings import get_settings
from infrastructure.observability.logging import REQUEST_ID_HEADER, request_id_ctx
from infrastructure.observability.metrics import (
    start_worker_metrics_server,
    webhook_dead_letter_total,
    webhook_deliveries_total,
    webhook_delivery_duration_seconds,
    webhook_retries_total,
)
from infrastructure.observability.sentry import init_celery_sentry

# One contextvar reset token per in-flight task, so prerun/postrun nest correctly even if
# a pool runs tasks back-to-back. Keyed by task_id (unique per run).
_request_id_tokens: dict[str, Any] = {}


def record_delivery_metrics(event: DeliveryStatusEvent | None) -> None:
    """Record the worker-origin delivery metrics from a completed attempt's outcome.

    Called by the Celery task wrapper (infrastructure), NOT the use case — the
    application layer stays free of the Prometheus client (the Dependency Rule), exactly
    as the API records `api_requests_total` in middleware, not in a handler.

    `event is None` means the task was a duplicate/stale no-op (the delivery was already
    terminal): nothing happened, so nothing is recorded.
    """
    if event is None:
        return
    webhook_deliveries_total.labels(status=event.status).inc()
    if event.status == DeliveryStatus.FAILED.value:
        # A `failed` outcome is a retryable failure — the use case scheduled a retry.
        webhook_retries_total.inc()
    elif event.status == DeliveryStatus.DEAD_LETTER.value:
        webhook_dead_letter_total.inc()
    # Duration only for a real HTTP attempt: the inactive-endpoint dead-letter POSTs
    # nothing (latency 0) and must not skew the histogram's low bucket.
    if event.error != INACTIVE_ENDPOINT_ERROR and event.latency_ms is not None:
        webhook_delivery_duration_seconds.observe(event.latency_ms / 1000.0)


def _resolve_request_id(task: Any) -> str:
    """Read the propagated request-id off a running task, else mint a fresh one.

    Custom `headers=` set at enqueue are surfaced on `task.request`; the exact carrier
    varies by Celery version, so read the attribute and fall back to the headers dict. A
    Beat-triggered task (no originating request) gets a fresh id so its own logs still
    correlate.
    """
    request = getattr(task, "request", None)
    if request is not None:
        rid = getattr(request, REQUEST_ID_HEADER, None)
        if not rid:
            headers = getattr(request, "headers", None)
            if isinstance(headers, dict):
                rid = headers.get(REQUEST_ID_HEADER)
        if rid:
            return str(rid)
    return uuid4().hex


def _bootstrap_process_observability() -> None:
    """Configure structured logging + Sentry for a Celery MAIN process (worker or beat)."""
    settings = get_settings()
    configure_logging_safely(settings)
    init_celery_sentry(settings.sentry)


@celeryd_init.connect(weak=False)
def _on_celeryd_init(**_: Any) -> None:
    """MAIN process of the WORKER: bootstrap logging + Sentry once."""
    _bootstrap_process_observability()


@beat_init.connect(weak=False)
def _on_beat_init(**_: Any) -> None:
    """MAIN process of the standalone BEAT: bootstrap logging + Sentry once.

    `celeryd_init` does NOT fire for `celery beat` (it is worker-only), so without this
    the scheduler would emit unstructured logs and report no errors to Sentry.
    """
    _bootstrap_process_observability()


@worker_process_init.connect(weak=False)
def _on_worker_process_init(**_: Any) -> None:
    """Each prefork child: re-apply the logging config (structlog state is not always
    inherited cleanly across the fork; the call is idempotent)."""
    configure_logging_safely(get_settings())


@worker_init.connect(weak=False)
def _on_worker_init(**_: Any) -> None:
    """MAIN process of the worker only: start the single metrics exposition server."""
    settings = get_settings()
    if settings.metrics.enabled:
        start_worker_metrics_server(settings.metrics.worker_port)


@worker_process_shutdown.connect(weak=False)
def _on_worker_process_shutdown(**_: Any) -> None:
    """Each child exit: tell the multiprocess collector this pid is gone so its Gauge
    samples stop being exported (no-op outside multiprocess mode)."""
    if os.environ.get("PROMETHEUS_MULTIPROC_DIR"):
        from prometheus_client.multiprocess import mark_process_dead

        mark_process_dead(os.getpid())


@task_prerun.connect(weak=False)
def _on_task_prerun(task_id: str, task: Any = None, **_: Any) -> None:
    _request_id_tokens[task_id] = request_id_ctx.set(_resolve_request_id(task))


@task_postrun.connect(weak=False)
def _on_task_postrun(task_id: str, **_: Any) -> None:
    token = _request_id_tokens.pop(task_id, None)
    if token is not None:
        request_id_ctx.reset(token)


def configure_logging_safely(settings: Any) -> None:
    """Configure structlog from the worker; guarded so a logging-config failure can never
    take the worker/beat process down on startup (it falls back to stderr and continues,
    rather than aborting the process before it can do any work)."""
    from infrastructure.observability.logging import configure_logging

    # Defensive: a logging-config failure must not abort worker/beat boot.
    try:
        configure_logging(settings.logging)
    except Exception as exc:  # noqa: BLE001  # pragma: no cover
        print(f"logging configuration failed: {exc!r}", file=sys.stderr)
