# Monitoring (Phase 6 §E)

Structured logs, Sentry, and Prometheus metrics for Hookforge. This directory holds the
Prometheus scrape config and the Grafana dashboard; the exporters live in the app itself.

## The six metrics

| Metric | Type | Origin | Meaning |
|---|---|---|---|
| `api_requests_total{method,path,status}` | counter | API middleware | HTTP requests; `path` is the **route template**, never a concrete id |
| `webhook_deliveries_total{status}` | counter | worker | Deliveries by terminal status (`success`/`failed`/`dead_letter`) |
| `webhook_delivery_duration_seconds` | histogram | worker | Wall-clock of a delivery **attempt** (no observation for a no-POST dead-letter) |
| `webhook_retries_total` | counter | worker | Retries scheduled (a retryable failure) |
| `webhook_dead_letter_total` | counter | worker | Deliveries moved to dead-letter |
| `active_endpoints_count` | gauge | worker (Beat-refreshed) | Currently active endpoints, all workspaces |

**No metric carries a `workspace_id` label** — that would be both a cardinality bomb and
a cross-tenant information leak (faza6 §K).

## Exposition

- **API** — `/metrics` on the app port (`:8000`), gated on `METRICS_ENABLED` and hidden
  from the OpenAPI schema (`include_in_schema=False`).
- **Worker** — Celery has no HTTP server, so each worker starts a tiny exposition server
  on `METRICS_WORKER_PORT` (default `9100`) in its **main** process. Under the prefork
  pool the delivery tasks run in **child** processes, so the worker must run in
  Prometheus **multiprocess mode**: set `PROMETHEUS_MULTIPROC_DIR` to an empty writable
  directory (docker-compose does this) and the children write samples the main-process
  server aggregates. Clear that directory on startup so a dead pid's samples don't linger.

`/metrics` is **internal**: keep it off the public data-plane with a private port, scrape
auth, and/or a Kubernetes NetworkPolicy that only admits Prometheus (faza6 §K).

## Files

- [`prometheus.yml`](prometheus.yml) — scrape config (API + worker jobs).
- [`grafana-dashboard.json`](grafana-dashboard.json) — import into Grafana; pick your
  Prometheus data source when prompted. Panels: delivery success rate, throughput by
  status, p50/p95 latency, retries vs dead-letters, active endpoints, and API RPS/error
  rate.

## Logs & Sentry

- **Logs** — `structlog` emits one JSON line per event to stdout (`LOGGING_JSON_LOGS=true`),
  each carrying the current `request_id`. The API mints/propagates it via the
  `X-Request-Id` header; the id rides the Celery task headers to the worker, so a
  delivery's worker logs correlate with the HTTP request that dispatched it.
- **Sentry** — set `SENTRY_DSN` to capture unhandled errors in the API **and** the
  worker (Celery integration). PII is scrubbed: no request bodies, no cookies/IP, no
  frame locals — so webhook payloads, passwords, and raw invite tokens never leave.
