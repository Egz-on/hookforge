"""Unit tests for the Celery worker wiring (no broker, no DB, no network).

The tasks themselves are thin asyncio.run bridges over already-tested use cases;
what is untested elsewhere is the WIRING — task registration, the queue adapter's
send_task contract, and that importing the worker modules does not require
unrelated config (AUTH_SECRET_KEY).
"""

from __future__ import annotations

from uuid import uuid4

from infrastructure.workers import tasks  # registers the @task-decorated functions
from infrastructure.workers.celery_app import celery_app
from infrastructure.workers.celery_task_queue import CeleryTaskQueue


def test_tasks_are_registered_under_their_documented_names() -> None:
    # Importing the tasks module runs the decorators; the worker does the same via
    # the celery_app `imports=` config. The names here are what CeleryTaskQueue and
    # the Beat schedule send_task to — they must match.
    assert tasks.process_delivery_task.name == "hookforge.process_delivery"
    assert tasks.scan_pending_retries_task.name == "hookforge.scan_pending_retries"
    assert "hookforge.process_delivery" in celery_app.tasks
    assert "hookforge.scan_pending_retries" in celery_app.tasks
    # The Beat/queue names must be registered tasks (no silent name typo).
    assert "infrastructure.workers.tasks" in celery_app.conf.imports


def test_beat_schedules_the_retry_scan() -> None:
    schedule = celery_app.conf.beat_schedule["scan-pending-retries"]
    assert schedule["task"] == "hookforge.scan_pending_retries"


def test_broker_uses_a_dedicated_db_not_the_app_data_db() -> None:
    # db 0 holds refresh tokens + rate-limit state; the broker must not share it.
    assert not celery_app.conf.broker_url.endswith("/0")


def test_broker_has_a_publish_timeout() -> None:
    # A half-open broker must not block enqueue forever.
    opts = celery_app.conf.broker_transport_options
    assert opts["socket_timeout"] > 0
    assert opts["socket_connect_timeout"] > 0


async def test_celery_task_queue_enqueues_by_task_name(monkeypatch) -> None:
    # The adapter must send_task by NAME (not import the task module — cycle) and
    # pass the delivery id as a string arg. Patch send_task to capture the call.
    sent: dict = {}

    def fake_send_task(name, args=None, **kwargs) -> None:
        sent["name"] = name
        sent["args"] = args

    monkeypatch.setattr(celery_app, "send_task", fake_send_task)
    delivery_id = uuid4()

    await CeleryTaskQueue().enqueue_delivery(delivery_id)

    assert sent["name"] == "hookforge.process_delivery"
    assert sent["args"] == [str(delivery_id)]
