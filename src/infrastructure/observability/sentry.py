"""Sentry error tracking — guarded init for the API and Celery worker processes.

`init_sentry` / `init_celery_sentry` are no-ops when the DSN is unset (dev/CI), so
importing/booting either process never requires Sentry. PII scrubbing is layered,
because `send_default_pii=False` alone only drops cookies/client-IP — it does NOT stop
the request body or frame locals from being captured (faza6 §Security). So both entry
points ALSO set:
  - `max_request_body_size="never"` — never attach a captured request body (passwords on
    /auth, webhook payloads on /events would otherwise ride an error event);
  - `include_local_variables=False` — never attach frame locals (a create-invitation SMTP
    error would otherwise carry the single-use `raw_token` / `accept_url` locals; a
    delivery task error would otherwise carry the signed webhook body).
The worker uses the CeleryIntegration instead of the FastAPI/Starlette ones — same
scrubbing, different framework hooks.
"""

from __future__ import annotations

from typing import Any

import sentry_sdk
from sentry_sdk.integrations.celery import CeleryIntegration
from sentry_sdk.integrations.fastapi import FastApiIntegration
from sentry_sdk.integrations.starlette import StarletteIntegration

from infrastructure.config.settings import SentrySettings

# Options shared by every process so a payload/secret is never captured anywhere.
# Typed `dict[str, Any]` so the `**` unpack matches sentry_sdk.init's typed kwargs.
_SCRUBBING_OPTS: dict[str, Any] = {
    "send_default_pii": False,  # no cookies / client IP
    "max_request_body_size": "never",  # no request bodies (passwords / payloads)
    "include_local_variables": False,  # no frame locals (raw tokens / secrets)
}


def init_sentry(settings: SentrySettings) -> None:
    """Initialise Sentry for the FastAPI (API) process — DSN-guarded, PII-scrubbed."""
    dsn = settings.dsn.get_secret_value()
    if not dsn:
        return
    sentry_sdk.init(
        dsn=dsn,
        environment=settings.environment,
        traces_sample_rate=settings.traces_sample_rate,
        integrations=[StarletteIntegration(), FastApiIntegration()],
        **_SCRUBBING_OPTS,
    )


def init_celery_sentry(settings: SentrySettings) -> None:
    """Initialise Sentry for the Celery worker/beat process — DSN-guarded, PII-scrubbed.

    Called from the worker's `celeryd_init` and the standalone beat's `beat_init` signals
    (each fires only in its own program); the CeleryIntegration is fork-aware, so per-child
    re-init is unnecessary. The same body scrubbing applies — a failing `process_delivery`
    must not ship the signed payload, and a failing invitation send must not ship the raw
    token.
    """
    dsn = settings.dsn.get_secret_value()
    if not dsn:
        return
    sentry_sdk.init(
        dsn=dsn,
        environment=settings.environment,
        traces_sample_rate=settings.traces_sample_rate,
        integrations=[CeleryIntegration()],
        **_SCRUBBING_OPTS,
    )
