"""Unit tests for the Phase 6 §E worker observability wiring.

No broker, no DB, no network: the Celery signal handlers and the metrics recorder are
plain functions, so they are exercised directly. Metric assertions read deltas (the
instruments are process-wide singletons that accumulate across tests).
"""

from __future__ import annotations

import os
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

from pydantic import SecretStr

from application.dtos.analytics_dtos import DeliveryStatusEvent
from domain.entities.message_delivery import DeliveryStatus
from infrastructure.config.settings import SentrySettings
from infrastructure.observability import metrics, sentry, worker
from infrastructure.observability.logging import REQUEST_ID_HEADER, request_id_ctx
from infrastructure.workers.celery_task_queue import CeleryTaskQueue


def _counter(c: Any, **labels: str) -> float:
    child = c.labels(**labels) if labels else c
    return child._value.get()


def _hist_count(h: Any) -> float:
    for metric in h.collect():
        for sample in metric.samples:
            if sample.name.endswith("_count"):
                return sample.value
    return 0.0


class TestRecordDeliveryMetrics:
    def test_success_counts_delivery_and_observes_duration(self) -> None:
        before = _counter(metrics.webhook_deliveries_total, status="success")
        dur_before = _hist_count(metrics.webhook_delivery_duration_seconds)
        worker.record_delivery_metrics(
            DeliveryStatusEvent(
                delivery_id=uuid4(),
                endpoint_id=uuid4(),
                status=DeliveryStatus.SUCCESS.value,
                latency_ms=42,
                error=None,
            )
        )
        assert (
            _counter(metrics.webhook_deliveries_total, status="success") == before + 1
        )
        assert _hist_count(metrics.webhook_delivery_duration_seconds) == dur_before + 1

    def test_failed_increments_retries(self) -> None:
        retries_before = _counter(metrics.webhook_retries_total)
        deliveries_before = _counter(metrics.webhook_deliveries_total, status="failed")
        worker.record_delivery_metrics(
            DeliveryStatusEvent(
                delivery_id=uuid4(),
                endpoint_id=uuid4(),
                status=DeliveryStatus.FAILED.value,
                latency_ms=120,
                error="http_500",
            )
        )
        assert _counter(metrics.webhook_retries_total) == retries_before + 1
        assert (
            _counter(metrics.webhook_deliveries_total, status="failed")
            == deliveries_before + 1
        )

    def test_dead_letter_after_attempt_counts_and_observes(self) -> None:
        dead_before = _counter(metrics.webhook_dead_letter_total)
        dur_before = _hist_count(metrics.webhook_delivery_duration_seconds)
        worker.record_delivery_metrics(
            DeliveryStatusEvent(
                delivery_id=uuid4(),
                endpoint_id=uuid4(),
                status=DeliveryStatus.DEAD_LETTER.value,
                latency_ms=90,
                error="http_500",
            )
        )
        assert _counter(metrics.webhook_dead_letter_total) == dead_before + 1
        # A dead-letter after a real POST DOES observe its latency.
        assert _hist_count(metrics.webhook_delivery_duration_seconds) == dur_before + 1

    def test_inactive_dead_letter_records_no_duration(self) -> None:
        # The inactive-endpoint path POSTs nothing (latency 0): it must count as a
        # dead-letter but NOT skew the latency histogram.
        dead_before = _counter(metrics.webhook_dead_letter_total)
        dur_before = _hist_count(metrics.webhook_delivery_duration_seconds)
        worker.record_delivery_metrics(
            DeliveryStatusEvent(
                delivery_id=uuid4(),
                endpoint_id=uuid4(),
                status=DeliveryStatus.DEAD_LETTER.value,
                latency_ms=0,
                error="endpoint_inactive",
            )
        )
        assert _counter(metrics.webhook_dead_letter_total) == dead_before + 1
        assert _hist_count(metrics.webhook_delivery_duration_seconds) == dur_before

    def test_none_event_records_nothing(self) -> None:
        # A duplicate/stale no-op: process() returned None — nothing happened.
        dur_before = _hist_count(metrics.webhook_delivery_duration_seconds)
        worker.record_delivery_metrics(None)
        assert _hist_count(metrics.webhook_delivery_duration_seconds) == dur_before


class TestRequestIdPropagation:
    def test_reads_request_id_off_request_attribute(self) -> None:
        task = SimpleNamespace(request=SimpleNamespace(request_id="req-attr"))
        assert worker._resolve_request_id(task) == "req-attr"

    def test_falls_back_to_headers_dict(self) -> None:
        task = SimpleNamespace(
            request=SimpleNamespace(headers={REQUEST_ID_HEADER: "req-hdr"})
        )
        # `request_id` attribute is absent; the headers dict carries it.
        assert worker._resolve_request_id(task) == "req-hdr"

    def test_mints_a_fresh_id_when_absent(self) -> None:
        task = SimpleNamespace(request=SimpleNamespace())
        rid = worker._resolve_request_id(task)
        assert rid and len(rid) == 32  # uuid4().hex

    def test_prerun_binds_and_postrun_clears(self) -> None:
        assert request_id_ctx.get() == ""
        task = SimpleNamespace(request=SimpleNamespace(request_id="bound-id"))
        worker._on_task_prerun(task_id="t-1", task=task)
        assert request_id_ctx.get() == "bound-id"
        worker._on_task_postrun(task_id="t-1")
        assert request_id_ctx.get() == ""


class TestExpositionRegistry:
    def test_uses_in_process_registry_without_multiproc_dir(
        self, monkeypatch: Any
    ) -> None:
        monkeypatch.delenv("PROMETHEUS_MULTIPROC_DIR", raising=False)
        assert metrics.build_exposition_registry() is metrics.registry

    def test_uses_multiprocess_collector_when_dir_set(
        self, monkeypatch: Any, tmp_path: Any
    ) -> None:
        monkeypatch.setenv("PROMETHEUS_MULTIPROC_DIR", str(tmp_path))
        expo = metrics.build_exposition_registry()
        # A distinct registry backed by the MultiProcessCollector, not the in-process one.
        assert expo is not metrics.registry
        assert os.environ["PROMETHEUS_MULTIPROC_DIR"] == str(tmp_path)


class TestSentryGuards:
    def test_api_sentry_is_noop_without_dsn(self, monkeypatch: Any) -> None:
        called: dict[str, Any] = {}
        monkeypatch.setattr(sentry.sentry_sdk, "init", lambda **kw: called.update(kw))
        sentry.init_sentry(SentrySettings(dsn=SecretStr("")))
        assert called == {}

    def test_celery_sentry_is_noop_without_dsn(self, monkeypatch: Any) -> None:
        called: dict[str, Any] = {}
        monkeypatch.setattr(sentry.sentry_sdk, "init", lambda **kw: called.update(kw))
        sentry.init_celery_sentry(SentrySettings(dsn=SecretStr("")))
        assert called == {}

    def test_celery_sentry_scrubs_pii_when_enabled(self, monkeypatch: Any) -> None:
        called: dict[str, Any] = {}
        monkeypatch.setattr(sentry.sentry_sdk, "init", lambda **kw: called.update(kw))
        sentry.init_celery_sentry(
            SentrySettings(dsn=SecretStr("https://k@example.com/1"))
        )
        assert called["send_default_pii"] is False
        assert called["max_request_body_size"] == "never"
        assert called["include_local_variables"] is False


class TestProcessBootstrap:
    def test_worker_and_beat_both_bootstrap_logging_and_sentry(
        self, monkeypatch: Any
    ) -> None:
        # celeryd_init fires only in the worker program and beat_init only in the beat
        # program (separate services), so BOTH handlers must bootstrap logging + Sentry
        # or the beat process would run uninstrumented.
        calls: list[str] = []
        monkeypatch.setattr(
            worker, "get_settings", lambda: SimpleNamespace(sentry=object())
        )
        monkeypatch.setattr(
            worker, "configure_logging_safely", lambda _s: calls.append("log")
        )
        monkeypatch.setattr(
            worker, "init_celery_sentry", lambda _s: calls.append("sentry")
        )
        worker._on_celeryd_init()
        worker._on_beat_init()
        assert calls == ["log", "sentry", "log", "sentry"]

    def test_beat_init_signal_has_a_connected_receiver(self) -> None:
        # Guard against the decorator being dropped: the standalone beat process relies
        # on beat_init to bootstrap observability.
        from celery.signals import beat_init

        assert beat_init.has_listeners()


class TestEnqueuePropagatesRequestId:
    async def test_header_attached_when_request_id_present(
        self, monkeypatch: Any
    ) -> None:
        sent: dict[str, Any] = {}
        monkeypatch.setattr(
            "infrastructure.workers.celery_task_queue.celery_app.send_task",
            lambda name, args=None, headers=None: sent.update(
                name=name, args=args, headers=headers
            ),
        )
        token = request_id_ctx.set("req-xyz")
        try:
            await CeleryTaskQueue().enqueue_delivery(uuid4())
        finally:
            request_id_ctx.reset(token)
        assert sent["headers"] == {REQUEST_ID_HEADER: "req-xyz"}

    async def test_no_header_when_no_request_id(self, monkeypatch: Any) -> None:
        sent: dict[str, Any] = {}
        monkeypatch.setattr(
            "infrastructure.workers.celery_task_queue.celery_app.send_task",
            lambda name, args=None, headers=None: sent.update(
                name=name, args=args, headers=headers
            ),
        )
        # Default contextvar is "" outside a request.
        await CeleryTaskQueue().enqueue_delivery(uuid4())
        assert sent["headers"] is None
