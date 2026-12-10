"""Celery application — broker wiring and the Beat schedule.

Run from the repo root (PYTHONPATH=src, matching the codebase's bare imports):

    celery -A infrastructure.workers.celery_app:celery_app worker --loglevel=info
    celery -A infrastructure.workers.celery_app:celery_app beat   --loglevel=info

Retry state lives in Postgres, not the broker (docs/faza3.md, decision #2):
Beat only triggers the periodic `scan_pending_retries`, which re-enqueues
whatever the DB says is due — so a flushed broker loses nothing durable.

Only the Redis/Celery sub-settings are read here (NOT get_settings()): the full
Settings requires AUTH_SECRET_KEY, which the worker's broker wiring does not
need — importing this module must not demand an unrelated secret.
"""

from __future__ import annotations

from celery import Celery
from celery.schedules import crontab

from infrastructure.config.settings import CelerySettings, RedisSettings

_celery_settings = CelerySettings()
_redis_settings = RedisSettings()


def _broker_url() -> str:
    if _celery_settings.broker_url:
        return _celery_settings.broker_url
    r = _redis_settings
    if r.redis_url:
        # Managed Redis (e.g. Redis Cloud) often exposes a single logical DB, so a
        # separate broker DB isn't available; set CELERY_BROKER_URL to isolate it.
        return r.redis_url
    # Dedicated broker DB (default 1) — never db 0, which holds refresh tokens
    # and rate-limit state that must survive a broker flush.
    auth = f":{r.password}@" if r.password else ""
    return f"redis://{auth}{r.host}:{r.port}/{_celery_settings.broker_db}"


celery_app = Celery("hookforge", broker=_broker_url())

celery_app.conf.update(
    # Task outcomes live in Postgres (message_deliveries / delivery_attempts);
    # a result backend would duplicate state into the broker.
    task_ignore_result=True,
    timezone="UTC",
    enable_utc=True,
    # Bound a stalled publish/consume so enqueue can't block a caller forever on a
    # half-open broker (kombu's socket timeouts default to None otherwise).
    broker_transport_options={
        "socket_timeout": _celery_settings.publish_timeout_seconds,
        "socket_connect_timeout": _celery_settings.publish_timeout_seconds,
    },
    broker_connection_retry_on_startup=True,
    # Register the task module without importing it here (no import cycle).
    imports=("infrastructure.workers.tasks",),
    beat_schedule={
        "scan-pending-retries": {
            "task": "hookforge.scan_pending_retries",
            "schedule": _celery_settings.scan_interval_seconds,
        },
        # Off the delivery hot path: evaluate alert rules on a fixed interval so a
        # slow SMTP send can never stall a delivery.
        "evaluate-alert-rules": {
            "task": "hookforge.evaluate_alert_rules",
            "schedule": _celery_settings.alert_eval_interval_seconds,
        },
        # Daily rollup: seal the previous day just after midnight UTC (never
        # overwrite a sealed row with a partial one — the day must be complete).
        "aggregate-delivery-stats": {
            "task": "hookforge.aggregate_delivery_stats",
            "schedule": crontab(hour=_celery_settings.stats_rollup_hour_utc, minute=0),
        },
        # Refresh the active_endpoints_count gauge (an observability read model; the
        # delivery hot path never touches it) on a fixed interval.
        "refresh-active-endpoints": {
            "task": "hookforge.refresh_active_endpoints_gauge",
            "schedule": _celery_settings.active_endpoints_refresh_seconds,
        },
    },
)
