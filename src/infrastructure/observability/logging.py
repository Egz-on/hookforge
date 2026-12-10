"""Structured logging bootstrap — structlog -> JSON on stdout, one line per event.

`configure_logging` is called once at startup (composition root). Every line carries the
current request-id (read from `request_id_ctx`, which the RequestIdMiddleware sets), so a
request's logs correlate. Twelve-factor: logs go to stdout; the container runtime ships
them onward. The contextvar lives here (infrastructure) so both the middleware
(presentation) and this processor can read it without an upward dependency.
"""

from __future__ import annotations

import logging
import sys
from collections.abc import MutableMapping
from contextvars import ContextVar
from typing import Any

import structlog

from infrastructure.config.settings import LoggingSettings

# Correlation id for the current request — set by the RequestIdMiddleware, read by the
# processor below. Empty outside a request.
request_id_ctx: ContextVar[str] = ContextVar("request_id", default="")

# Celery message-header name that carries the request-id from the API enqueue to the
# worker task, so a delivery's worker logs correlate with the HTTP request that
# dispatched it (faza6 §E). Lives here, beside the contextvar, so both the enqueue side
# (the task-queue adapter) and the consume side (the worker) share one definition without
# the API having to import the worker module.
REQUEST_ID_HEADER = "request_id"


def _add_request_id(
    _logger: Any, _method: str, event_dict: MutableMapping[str, Any]
) -> MutableMapping[str, Any]:
    request_id = request_id_ctx.get()
    if request_id:
        event_dict["request_id"] = request_id
    return event_dict


def configure_logging(settings: LoggingSettings) -> None:
    """Bootstrap structlog: JSON to stdout (prod) or a console renderer (dev), with the
    request-id merged into every line. Idempotent — safe to call once per process."""
    renderer: Any = (
        structlog.processors.JSONRenderer()
        if settings.json_logs
        else structlog.dev.ConsoleRenderer()
    )
    level = logging.getLevelNamesMapping().get(settings.level.upper(), logging.INFO)

    # Shared chain: applied to structlog events AND to plain stdlib records alike, so a
    # line gets the same shape (and the request-id) no matter which logger emitted it.
    shared_processors: list[Any] = [
        structlog.contextvars.merge_contextvars,
        _add_request_id,
        structlog.processors.add_log_level,
        structlog.processors.TimeStamper(fmt="iso"),
        structlog.processors.StackInfoRenderer(),
        structlog.processors.format_exc_info,
    ]

    structlog.configure(
        processors=[
            *shared_processors,
            structlog.stdlib.ProcessorFormatter.wrap_for_formatter,
        ],
        wrapper_class=structlog.make_filtering_bound_logger(level),
        logger_factory=structlog.stdlib.LoggerFactory(),
        cache_logger_on_first_use=True,
    )

    # The app logs through the STDLIB (`logging.getLogger("hookforge")` in the exception
    # handlers, plus uvicorn/celery), so structlog must be wired into stdlib rather than
    # printing on its own. Without this bridge nothing here takes effect: records fall
    # through to `logging.lastResort` as bare text on stderr, with no JSON and no
    # request-id, and `json_logs`/`level` silently do nothing.
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(
        structlog.stdlib.ProcessorFormatter(
            foreign_pre_chain=shared_processors,
            processors=[
                structlog.stdlib.ProcessorFormatter.remove_processors_meta,
                renderer,
            ],
        )
    )
    root = logging.getLogger()
    # Idempotent: re-running the bootstrap replaces our handler instead of stacking a
    # second one (which would double every line).
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(level)


def get_logger(name: str = "hookforge") -> Any:
    return structlog.get_logger(name)
