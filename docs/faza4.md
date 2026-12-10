# Phase 4 — Dashboard & Analytics (Weeks 13-17)

> **Goal:** Developers see what is happening — live status, statistics, replay.

---

## What we're building

The observability layer. Phase 3 made webhooks *fly*; Phase 4 makes them *visible*. Developers need to know whether webhooks are being delivered, how fast, and which ones are failing — and, when one fails, to replay it and get told about it. Without this the platform is a black box.

By the end of this phase the platform must:

1. stream every delivery outcome live over a **WebSocket** (`success` / `failed` / `dead_letter`), fanned out per workspace via Redis pub/sub — no table involved,
2. expose **analytics** — success rate, latency percentiles (p50/p95), volume — read from pre-aggregated daily rollups plus a live last-24h window,
3. **replay** a failed (or dead-lettered) delivery on demand, recording every replay in `replay_jobs` (`actor_user_id`, `original_delivery_id`, `new_delivery_id`),
4. list and **filter delivery history** (by endpoint, status, date) — the `GET /deliveries` deferred at the end of Phase 3 lands here,
5. evaluate **configurable alert rules** (N failures within X minutes → notify a `channel`/`destination`, email first), logging every alert in `alert_notifications`,
6. ship **complete OpenAPI documentation** for the new surface.

---

## Before you start — current state

**Phase 3 is fully closed** — the engine (dispatch, HMAC signing, Celery worker, DB-driven retries, dead-letter, append-only attempts) is implemented and tested, on Alembic head `4c14ba5395ff_phase3_engine`. Unlike Phase 3 — whose domain was pulled forward and pre-closed during Phase 2 — **Phase 4 is greenfield from the domain up**: the `AlertRule` and `ReplayJob` entities do not exist yet, so checklist A (Domain) is real work, not a reference. Everything else builds on Phase 2/3 infrastructure that already exists.

| State | Status | What remains for Phase 4 |
|---|---|---|
| `AlertRule` domain entity (+ `AlertChannel` / `AlertDestination` VOs, `should_fire`) | ✗ Not started | Create the entity, VOs, and `AlertRuleRepository` interface |
| `ReplayJob` domain entity (audit record) | ✗ Not started | Create the thin entity + `ReplayJobRepository` interface |
| `delivery_stats_daily` as a read model (not an aggregate) | ✗ Not started | No rich entity — a `DeliveryStatsView` DTO + ORM model + rollup query |
| Live-stream contract (`endpoint_id`, `status`, `latency_ms`, `error`) | ✗ Not started | A `DeliveryStatusEvent` DTO + a `DeliveryEventPublisher` port |
| `GET /deliveries` (deferred at the end of Phase 3) | ⏳ `DeliveryView` DTO exists; endpoint not built | The workspace-scoped listing/filtering query + route lands here (Phase 3 D-layer note) |

### Infrastructure that already exists (from Phase 2/3 — don't recreate it)

Most of what Phase 4 needs is already wired — extend it, don't rebuild it.

| Asset | Where | What remains for Phase 4 |
|---|---|---|
| SQLAlchemy models in a single file | `infrastructure/database/models.py` (5 Phase-3 models) | **Add 4 models** (`AlertRuleModel`, `AlertNotificationModel`, `ReplayJobModel`, `DeliveryStatsDailyModel`) — same file |
| Alembic configured (async), head `4c14ba5395ff_phase3_engine` | `alembic/`, `alembic/versions/` | **One new revision** for the 4 Phase-4 tables (on top of the current head) |
| Async Redis client holder | `infrastructure/database/connection.py` (`RedisConnection`, `decode_responses=True`) | **Reuse for pub/sub** — the subscriber needs its **own** pubsub connection (a subscribed connection can't run other commands) |
| Celery app + Beat + `ScanPendingRetries` | `infrastructure/workers/` (`celery_app.py`, `tasks.py`) | **Add two Beat tasks** — `aggregate_delivery_stats`, `evaluate_alert_rules` — + schedule entries |
| `ProcessDelivery` worker use case | `application/use_cases/process_delivery.py` | **Inject a `DeliveryEventPublisher`** and publish each attempt's outcome to the live stream (best-effort) |
| Settings composed per concern (`DB_`, `REDIS_`, `AUTH_`, `CELERY_`, `HTTP_`…) | `infrastructure/config/settings.py` | **Add `SmtpSettings` (`SMTP_`)** + alert cooldown / analytics-window fields |
| Central exception → HTTP map | `presentation/exception_handlers.py` (`_STATUS_BY_EXCEPTION`) | **Add the new exceptions** (alert / replay 404/409/422) |
| `DeliveryView` DTO | `application/dtos/dispatch_dtos.py` | **Consume it** for `GET /deliveries` |
| `fastapi`, `redis`, `celery`, `sqlalchemy`, `asyncpg` | `[project.dependencies]` in `pyproject.toml` | Wiring only — **no `uv add`** (WebSocket = Starlette; pub/sub = redis; percentiles = Postgres; email = stdlib `smtplib`) |

---

## Architecture decisions

The load-bearing decisions for this phase. As in faza3, the reasoning is the point.

| # | Decision | Choice | Reasoning |
|---|---|---|---|
| 1 | Analytics storage | Pre-aggregated `delivery_stats_daily` rollups **+** a live last-24h window computed from `message_deliveries` | The dashboard must not scan the full delivery history on every request; sealed days are rollups, "today" is live (erd.md §9, Open Q2) |
| 2 | Rollup cadence | A daily Beat job seals the **previous** day into one row per `(workspace, endpoint, stat_date)`; the current day is always live-computed | A day's numbers are only final once the day is over — never overwrite a sealed row with a partial one |
| 3 | Where percentiles are computed | In Postgres via `percentile_cont` — not pulled into Python | Push aggregation to the DB; p50/p95 over a day of latencies is a set operation, not a loop |
| 4 | Live stream transport | Redis pub/sub on `ws:deliveries:{workspace_id}` — **no table** | Ephemeral fan-out; the producer (worker) and consumers (API sockets) are different processes; the DB stays the source of truth (erd.md §5 "not in database") |
| 5 | Live-stream producer boundary | The worker publishes through a `DeliveryEventPublisher` **port**; the API is a pure subscriber-forwarder | Keeps `application/` free of Redis/Starlette; the port hides the transport exactly like `WebhookSender`/`TaskQueue` |
| 6 | Where alerts are evaluated | A periodic **Beat** task (`evaluate_alert_rules`), **not** inline in `ProcessDelivery` | Off the delivery hot path; enables windowing + cooldown; one slow SMTP send can't stall a delivery |
| 7 | Alert dedup / cooldown | `alert_notifications` is the dedup ledger — a rule won't re-fire while a prior notification is inside its window/cooldown | The append-only log *is* the "have we already told them?" state; no extra flag needed — **but only if the SENT row is durable before the next tick** (see #13 / § *In-depth* I) |
| 8 | Replay model | Replay **clones** the `webhook_message` and creates **one** new `MessageDelivery` for the target endpoint — it does not mutate history or re-fan-out | The UK `(webhook_message_id, endpoint_id)` forbids a second delivery for the same pair, and `delivery_attempts` is append-only; a clone is the only way that respects both (see § *In-depth* B) |
| 9 | Replay audit | Every replay writes a `replay_jobs` row (`actor_user_id`, `original_delivery_id`, `new_delivery_id`) | Who replayed what, when — non-negotiable audit trail (erd.md §5) |
| 10 | Notification channel | Behind a `NotificationSender` port; **email only** for the MVP, but `channel`/`destination` columns keep Slack/webhook open | A port + two columns means a new channel is a new adapter, not a schema migration |
| 11 | Email transport | stdlib `smtplib` wrapped in `asyncio.to_thread` | Zero new dependency; same "sync client off the event loop" pattern as `CeleryTaskQueue` |
| 12 | WebSocket authentication | A short-lived token via query param / subprotocol, validated **before** `accept()` | Browsers can't set an `Authorization` header on the WS handshake; reuse the existing workspace resolver, then accept (see § *In-depth* D) |
| 13 | Cooldown ledger durability | The SENT `alert_notifications` row commits in its **own per-rule transaction**, immediately after each send — the Beat pass does **not** wrap every rule in one transaction like `scan_pending_retries` does | The email is irreversible; if a single pass-wide commit fails *after* a successful send (deadlock, connection reset, statement timeout), the rollback erases the SENT row, `last_sent_for_rule` returns stale/`None`, and the next tick re-sends every alert fired that pass. A per-rule boundary makes the cooldown durable before the next tick and caps the blast radius at the one rule whose own commit failed (see § *In-depth* I) |

---

## Expanded checklist

Organized by layer (like faza3). Phase 4 is greenfield, so **A. Domain is real work** — nothing here is pre-closed.

### A. Domain

- [x] `AlertRule` entity (`entities/alert_rule.py`): `workspace_id`, `endpoint_id: UUID | None` (null = workspace-wide), `failure_threshold`, `window_minutes`, `channel: AlertChannel`, `destination: AlertDestination`, `is_active`, `created_at`; behaviors `should_fire(failure_count) -> bool`, `activate()/deactivate()`
- [x] VO `AlertChannel` (`StrEnum`, `EMAIL` for now) + VO `AlertDestination` (`frozen`, validates format per channel — email address for `EMAIL`), same-file as `AlertRule`
- [x] `ReplayJob` entity (`entities/replay_job.py`): `workspace_id`, `actor_user_id`, `original_delivery_id`, `new_delivery_id`, `id`, `created_at` — a thin audit record
- [x] Repository interfaces (ABC, all `async`): `AlertRuleRepository`, `AlertNotificationRepository`, `ReplayJobRepository`, `DeliveryStatsRepository` (plus a thin `AlertNotification` entity + `DeliveryStatsRollup` read-model carrier so the repos are typed dependency-cleanly)
- [x] New exceptions under `HookforgeError`: `AlertRuleNotFoundError` (404, anti-enumeration), `InvalidAlertChannelError` / `InvalidAlertDestinationError` (422), `ReplayJobNotFoundError` (404), `DeliveryNotReplayableError` (409)
- [x] Constants: `AlertDefaults` (default window, cooldown), analytics window (`LIVE_WINDOW_HOURS = 24`) in `domain/common/constants.py`

### B. Application

- [x] `AlertRuleUseCases` — grouped CRUD (`create/list/get/update/delete`), scoped by `workspace_id` (same shape as `EndpointUseCases`)
- [x] `EvaluateAlertRules` — worker-side (Beat): for each active rule count failures in its window (`AlertNotificationRepository`/`MessageDeliveryRepository`), if `should_fire` **and** cooldown elapsed → `NotificationSender.send` + append `alert_notifications`
- [x] `ReplayDelivery` — load the original delivery (workspace-scoped, must be `failed`/`dead_letter`) → clone the `WebhookMessage` → create one `MessageDelivery(pending)` → enqueue → record `ReplayJob` → return the new delivery id
- [x] `AnalyticsUseCases` — `overview(workspace_id)` and `endpoint(workspace_id, endpoint_id)`: merge sealed rollups + live-24h
- [x] `AggregateDeliveryStats` — worker-side (Beat): compute per `(workspace, endpoint)` counts + p50/p95 for a `stat_date` and upsert `delivery_stats_daily`
- [x] `ListDeliveries` — workspace-scoped listing with filters (endpoint, status, date range) for `GET /deliveries` (uses the ready `DeliveryView` DTO)
- [x] Port `NotificationSender` (`application/ports`) — `async send(channel, destination, subject, body) -> None`; contract: never used as an open relay, validated destination
- [x] Port `DeliveryEventPublisher` (`application/ports`) — `async publish(workspace_id, event: DeliveryStatusEvent) -> None`; contract: **never raises** (best-effort, at-most-once)
- [x] DTOs: `alert_dtos.py` (`AlertRuleInput/View`, `AlertNotificationView`), `analytics_dtos.py` (`AnalyticsOverview`, `EndpointAnalytics`, `DeliveryStatsView`, `DeliveryStatusEvent`), `replay_dtos.py` (`ReplayResult`, `ReplayJobView`)

> **Repo-interface extensions (needed by B, implemented in C):** `MessageDeliveryRepository` gained `count_failures_since`, `list_filtered`, `live_stats`, `last_failure_at` (+ `LiveDeliveryStats` read model); `DeliveryStatsRepository` gained `aggregate_for_date`; `AlertRuleRepository` gained `get_all_active` (cross-workspace sweep for the Beat job). The 4 `MessageDeliveryRepository` query methods have section-C `NotImplementedError` stubs in `SqlAlchemyMessageDeliveryRepository` until their SQL + integration tests land.

### C. Infrastructure

- [x] 4 SQLAlchemy models **added to the single `models.py`**: `AlertRuleModel`, `AlertNotificationModel`, `ReplayJobModel`, `DeliveryStatsDailyModel`
- [x] A new Alembic migration for the 4 tables + constraints/indexes (on head `4c14ba5395ff` → `52fc24d6df2e`; validated on a scratch DB — all 3 revisions apply, UK + every index present)
- [x] Domain ↔ ORM mappers (`mappers.py`): `AlertChannel`/`AlertDestination` VO ↔ string; `delivery_stats_daily` row ↔ `DeliveryStatsRollup` (the domain read-model carrier — see the section-B note; the ORM row is not mapped to the app `DeliveryStatsView`)
- [x] SQLAlchemy repos: `SqlAlchemyAlertRuleRepository`, `SqlAlchemyAlertNotificationRepository`, `SqlAlchemyReplayJobRepository`, `SqlAlchemyDeliveryStatsRepository` (rollup upsert + `aggregate_for_date` + overview/endpoint reads with `percentile_cont`) — **plus the 4 previously-stubbed `SqlAlchemyMessageDeliveryRepository` methods** (`count_failures_since`, `list_filtered`, `live_stats`, `last_failure_at`), now real SQL
- [x] Adapter `SmtpNotificationSender` (implements `NotificationSender`): stdlib `smtplib` over `asyncio.to_thread`, STARTTLS, `SecretStr` credentials, never leaks payload/secret in the body
- [x] Adapter `RedisDeliveryEventPublisher` (implements `DeliveryEventPublisher`): `PUBLISH ws:deliveries:{workspace_id}`, best-effort (swallows Redis errors)
- [x] `RedisDeliverySubscriber` helper (API side): own pubsub connection, `SUBSCRIBE`, async iterator of events for the WS route
- [x] Celery: `aggregate_delivery_stats` (one pass-wide tx) + `evaluate_alert_rules` (**per-rule** `session_scope` — durable cooldown, Decision #13, § *In-depth* I) tasks (+ Beat schedule); reuse the Phase-3 dedicated broker db. Producer wired: `ProcessDelivery` **returns** each attempt's `DeliveryStatusEvent` (it publishes nothing inline) and the Celery `process_delivery` wrapper publishes it **after the commit**, outside the row-locked transaction (best-effort; a stalled `PUBLISH` can't pin the DB connection/lock)
- [x] Config: `SmtpSettings` (`SMTP_`: host, port, username, `SecretStr` password, from_addr, use_tls) + `alert_cooldown_seconds` / `analytics_live_window_hours` on root settings, `alert_eval_interval_seconds` / `stats_rollup_hour_utc` on `CelerySettings`

> **Analytics are attempt-based (design note):** failure/latency numbers read `delivery_attempts` (the append-only try log), NOT `message_deliveries.status` — a failed-but-retryable delivery goes back to `pending`, so only failed *attempts* (and `dead_letter` deliveries) are durable failure signal. `count_failures_since`, `live_stats`, `last_failure_at`, and `aggregate_for_date` all count attempts; the support index `ix_delivery_attempts_status_attempted` bounds those window scans.

### D. Presentation

- [x] Router `analytics`: `GET /api/v1/analytics/overview`, `GET /api/v1/analytics/endpoints/{id}` — workspace-scoped
- [x] Router `alerts`: `POST/GET/GET{id}/PATCH{id}/DELETE{id} /api/v1/alert-rules` + `GET /api/v1/alert-notifications` (added `AlertNotificationRepository.list_by_workspace` + `AlertRuleUseCases.list_notifications` to back the log listing)
- [x] Router `deliveries`: `GET /api/v1/deliveries` (filter by endpoint/status/date), `GET /api/v1/deliveries/{id}`, `GET /api/v1/deliveries/{id}/attempts`, `POST /api/v1/deliveries/{id}/replay` (added `ListDeliveries.get`/`.attempts` + `DeliveryAttemptView`; replay requires **user/JWT auth** — API keys have no `actor_user_id`, so they get 403)
- [x] WebSocket route `GET /ws/deliveries` — auth **before** `accept()` (short-lived access token via `?token=`, closes `4401` on failure), subscribe to `ws:deliveries:{workspace_id}`, forward events (two-task forward/drain loop detects client disconnect)
- [x] Pydantic schemas (`api/v1/schemas/`): `alert_schemas.py`, `analytics_schemas.py`, `delivery_schemas.py`
- [x] `include_router` in `main.py` for all new routers; WS router mounted without the `/api/v1` prefix; the pubsub subscriber built per-connection inside the WS route (workspace derived from the validated token)
- [x] Exception → HTTP: `AlertRuleNotFoundError`/`ReplayJobNotFoundError` → 404, `InvalidAlertChannelError`/`InvalidAlertDestinationError` → 422, `DeliveryNotReplayableError` → 409
- [x] OpenAPI: `response_model`, `tags`, `summary`/`description` on every route (verified — all 12 HTTP operations carry a description); `AlertRuleCreate` example; `responses={...}` error maps (404/409/422/403 with the shared `ErrorResponse`) on the routes that raise them; the WS contract documented in the route docstring (WS isn't in the OpenAPI schema)

### E. Tests

- [x] Unit: `AlertRule.should_fire` boundaries, VO validation; `EvaluateAlertRules` fires once + cooldown suppresses re-fire (+ below-threshold, failed-send audit, inactive skip); `ReplayDelivery` clones + enqueues + records (+ non-replayable → 409, foreign → 404); `AnalyticsUseCases` merges rollups + live-24h; `AggregateDeliveryStats` orchestration; `SmtpNotificationSender` via a fake transport (STARTTLS/login/body-passthrough); plus `ListDeliveries.get`/`.attempts` ownership, `AlertRuleUseCases.list_notifications`, and `RedisDeliveryEventPublisher` **never-raises** contract
- [x] Integration (real DB + Redis): migration applies (Phase-4 tables + UK + indexes verified); rollup query correctness (counts + p50/p95 via real `percentile_cont`); the attempt-window queries (`count_failures_since`, `live_stats` + failure-reason buckets, `last_failure_at`, `list_filtered` scope/order/date/pagination); alert fire + cooldown against seeded failures; replay creates message+delivery+`replay_job` and leaves the original untouched; **WS pub/sub round-trip** (publish → subscribed client receives; cross-workspace client does **not**)
- [x] Integration (HTTP, `ASGITransport`): analytics overview/endpoint workspace-scoped + 404 anti-enumeration; alert-rule CRUD lifecycle + 422s; `GET /deliveries` (+ detail/attempts); `POST /deliveries/{id}/replay` → 202 + `replay_job` (+ non-replayable → 409); auth required → 401; **WS route** auth-before-`accept()` (bad/missing token rejected at the handshake)

> **Suite: 290 tests green** (unit + integration vs real Postgres+Redis), ruff / ruff-format / mypy clean. Run integration with `DB_PORT=5435 REDIS_PORT=6380 AUTH_SECRET_KEY=<any>` (dev services are on those host ports; there is no `.env`).

---

## Detailed flows

### Live status — WebSocket

```
Developer (browser/SDK)          Hookforge API                 Redis            Celery Worker
────────────────────────         ─────────────                 ─────            ─────────────
WS /ws/deliveries?token=…   →    validate token
                                 accept()                  SUBSCRIBE
                                 subscribe ws:deliveries:{ws} ───▶
                                                                                (delivery attempt)
                                                             ◀── PUBLISH ─── DeliveryEventPublisher
                            ◀──  {"endpoint_id":"…","status":"success","latency_ms":120}
                            ◀──  {"endpoint_id":"…","status":"failed","error":"timeout"}
                            ◀──  …real-time stream
```

The stream carries all four transient outcomes — `pending`, `success`, `failed`, `dead_letter`. The worker, after every attempt, publishes the outcome to `ws:deliveries:{workspace_id}`; the API subscribes and forwards to every socket of that workspace. **Nothing is stored** for this stream.

> **`failed` is a live-only status.** This stream is the *one* place `failed` is observable, precisely because it is published in-memory at the moment of the failed attempt, before the worker rewrites the persisted row to `pending` (retry scheduled) or `dead_letter` (retries exhausted). The **durable** query surfaces — `GET /deliveries?status=…`, the `last_failure` probe, alert failure counts — must therefore *not* treat `failed` as a stored status (see § *Analytics* and § *Application layer*); only the live stream does.

```
Celery Worker ──PUBLISH──▶ Redis (ws:deliveries:{workspace_id}) ──SUBSCRIBE──▶ FastAPI ──▶ WS clients
```

```mermaid
sequenceDiagram
    participant C as WS client (browser)
    participant A as FastAPI (/ws/deliveries)
    participant R as Redis pub/sub
    participant W as Celery worker (ProcessDelivery)
    C->>A: WS handshake (?token=…)
    A->>A: validate token → workspace_id (before accept)
    A-->>C: accept()
    A->>R: SUBSCRIBE ws:deliveries:{workspace_id}
    W->>W: POST endpoint → success/failed
    W->>R: PUBLISH ws:deliveries:{workspace_id} {event}
    R-->>A: message
    A-->>C: forward {endpoint_id, status, latency_ms, error?}
    C->>A: close
    A->>R: UNSUBSCRIBE / close pubsub
```

### Alerting — Celery Beat

Alerts are evaluated periodically, off the delivery hot path. The `alert_notifications` log is both the audit trail and the cooldown ledger. Each rule runs in its **own transaction** so a SENT row is committed — and the cooldown is durable — before the next rule (and the next tick) is reached; the pass is *not* one transaction (Decision #13, § *In-depth* I).

```
Celery Beat (every ~N minutes)
        │
        ▼
  list active alert_rule ids            (one short read-only tx)
        │
        ▼
  For each active alert_rule:
    ┌── open a per-rule transaction (session_scope) ─────────────────────┐
    │ ├── count failures in the last `window_minutes`                    │
    │ │     (scoped to workspace_id, and endpoint_id if the rule targets)│
    │ ├── should_fire(count)?  (count >= failure_threshold)              │
    │ │     ├── No  → skip                                               │
    │ │     └── Yes → notified within cooldown? (last_sent_for_rule)     │
    │ │                 ├── Yes → skip (dedup)                           │
    │ │                 └── No  → NotificationSender.send(channel, …)    │
    │ │                          └── append alert_notifications(SENT)    │
    │ └── COMMIT this rule ───────────────────────────────────────────── ┘   ← durable before the next rule/tick
        (a later rule's failure rolls back only that rule; it can't erase
         an already-sent rule's cooldown row → no duplicate re-send)
```

### Replay — `POST /deliveries/{id}/replay`

```
POST /deliveries/{id}/replay        (auth: workspace)
        │
        ▼
  Load the original MessageDelivery (workspace-scoped via its webhook_message)
    ├── not found / other workspace → 404 (anti-enumeration)
    └── status != dead_letter → 409 DeliveryNotReplayableError   (failed is never persisted; pending self-retries)
        │
        ▼
  Clone the WebhookMessage  (new id, same event_type + payload, idempotency_key = NULL)
        │
        ▼
  Create MessageDelivery(pending) for the SAME endpoint  → new_delivery_id
        │
        ▼
  TaskQueue.enqueue_delivery(new_delivery_id)      → ProcessDelivery runs as normal
        │
        ▼
  Record replay_jobs(actor_user_id, original_delivery_id, new_delivery_id)
        │
        ▼
  202 Accepted  { new_delivery_id, replay_job_id }
```

### Analytics read — `GET /analytics/overview`

```
GET /analytics/overview            (auth: workspace)
        │
        ├── historical: SELECT ... FROM delivery_stats_daily WHERE workspace_id = ?   (sealed days)
        └── live 24h : aggregate message_deliveries (+ delivery_attempts) since now-24h
        │
        ▼
  merge → { total_events, success_rate, p50/p95_latency_ms, failed_last_24h, endpoints_active/disabled }
```

### Rollup aggregation — Celery Beat (daily)

```
Celery Beat (daily, just after midnight UTC)
        │
        ▼
  AggregateDeliveryStats(stat_date = yesterday)
        │
        ▼
  For each (workspace_id, endpoint_id) with activity on stat_date:
    ├── success_count / failure_count  (COUNT ... GROUP BY)
    ├── p50/p95 latency               (percentile_cont over delivery_attempts.latency_ms)
    └── UPSERT delivery_stats_daily    (ON CONFLICT (workspace_id, endpoint_id, stat_date))
```

### Alert-rule lifecycle

```mermaid
stateDiagram-v2
    [*] --> active: create (is_active=true)
    active --> firing: failures in window >= threshold
    firing --> cooldown: notification sent + logged (committed per rule)
    cooldown --> active: cooldown window elapses
    active --> inactive: deactivate()
    inactive --> active: activate()
    inactive --> [*]: delete
```

---

## Analytics API

```
GET /analytics/overview
{
  "total_events": 15420,
  "success_rate": 97.3,
  "p50_latency_ms": 210,
  "p95_latency_ms": 480,
  "failed_last_24h": 41,
  "endpoints_active": 12,
  "endpoints_disabled": 1
}

GET /analytics/endpoints/{id}
{
  "success_rate": 94.1,
  "p50_latency_ms": 310,
  "p95_latency_ms": 720,
  "total_deliveries": 3200,
  "last_failure": "2026-06-15T14:32:00Z",   // most-recent-ever; indexed probe, not a scan
  "failure_reasons": {                      // last 24h only (rollup has no reason columns)
    "timeout": 45,
    "5xx": 12,
    "connection_refused": 3
  }
}
```

**Where the data comes from** — every field maps to a source in the erd.md §5 data model, and none of them scans the full history:

- `success_rate`, `p50/p95_latency_ms`, `total_deliveries`, `total_events` — **sealed days** from `delivery_stats_daily` (one row per `workspace_id` + `endpoint_id` + `stat_date`) **+** the **live last-24h** window computed from `message_deliveries` (erd.md §12 Q2: "Rollups from Phase 4; live for last 24h only").
- `failed_last_24h`, `failure_reasons` — **live-24h only.** `delivery_stats_daily` (erd.md §5) stores only aggregate `success_count`/`failure_count` — **no per-reason columns** — so a reason breakdown older than 24h is structurally unavailable by design. `failure_reasons` are bucketed from `delivery_attempts` (HTTP status class + transport error) within the live window; the field is explicitly the last-24h slice, not an all-time distribution.
- `last_failure` — **most-recent failed attempt** for the endpoint, an **indexed single-row `MAX` probe**, not a history scan: `MAX(attempted_at)` over `delivery_attempts` (`status = 'failed'`, joined through to the endpoint) — the same append-only attempt log the alert counts and the 24h slice read, keeping analytics attempt-based throughout (§ *In-depth* H). It is deliberately **not** keyed on `message_deliveries.status` (which never persists `failed`); it reports the last time *any* attempt to this endpoint failed — **including** a transient failure a later retry recovered — and is `null` only for an endpoint that has never recorded a failed attempt. `last_failure` is **not** a `delivery_stats_daily` column and no such column is added — the ERD rollup schema (erd.md §5, lines 463-472) stays exactly as defined.

---

## Domain layer

New for Phase 4 (contrast: faza3's domain was a reference — these are to be built).

### Entities

- **`AlertRule`** (`entities/alert_rule.py`) — `workspace_id`, `endpoint_id: UUID | None` (null = every endpoint in the workspace), `failure_threshold: int`, `window_minutes: int`, `channel: AlertChannel`, `destination: AlertDestination`, `is_active: bool`, `created_at`. Behaviors: `should_fire(failure_count) -> bool` (`failure_count >= failure_threshold`), `activate()`, `deactivate()`. VOs in the same file: `AlertChannel` (`StrEnum`: `EMAIL`), `AlertDestination` (`frozen`, `__post_init__` validates the address for the channel → raises `InvalidAlertDestinationError`).
- **`ReplayJob`** (`entities/replay_job.py`) — `workspace_id`, `actor_user_id`, `original_delivery_id`, `new_delivery_id`, `id`, `created_at`. A thin, behavior-free audit record.
- **`delivery_stats_daily`** — deliberately **not** a rich entity. It is a read model (a rollup), surfaced as the `DeliveryStatsView` application DTO and mapped straight from the ORM row. There is no domain behavior to justify an aggregate.

### Repository interfaces (ABC, `async`)

| Repo | Key methods |
|---|---|
| `AlertRuleRepository` | `save`, `get_by_id`, `get_by_workspace_id`, `get_active_for_endpoint(workspace_id, endpoint_id)`, `delete` |
| `AlertNotificationRepository` | `save`, `list_by_rule(rule_id)`, `last_sent_for_rule(rule_id) -> datetime \| None` (cooldown probe) |
| `ReplayJobRepository` | `save`, `get_by_id`, `list_by_workspace(workspace_id)` |
| `DeliveryStatsRepository` | `upsert_daily(rows)`, `overview(workspace_id)`, `by_endpoint(workspace_id, endpoint_id)` |

> The failure-window count for alerting and the live-24h analytics both read `message_deliveries` / `delivery_attempts`. Add the query methods to the **existing** `MessageDeliveryRepository` (e.g. `count_failures_since(workspace_id, endpoint_id, since)`, `list_filtered(...)` for `GET /deliveries`) rather than inventing a parallel repo — the aggregate already owns that table.

---

## Application layer

### Use cases

| Use case | Input → steps → output |
|---|---|
| `AlertRuleUseCases.create/list/get/update/delete` | CRUD, scoped by `workspace_id`; VO validation on `channel`/`destination` → `AlertRuleView` |
| `EvaluateAlertRules` | per rule (`evaluate_rule(rule_id)`, called inside a per-rule tx): `count_failures_since(window)` → `should_fire?` → cooldown check (`last_sent_for_rule`) → `NotificationSender.send` + append SENT `alert_notifications`; the boundary commits **before the next rule** (Decision #13, § *In-depth* I) |
| `ReplayDelivery` | `(workspace_id, actor_user_id, delivery_id)` → load original (must be `failed`/`dead_letter`) → clone message → new `MessageDelivery(pending)` → `enqueue_delivery` → save `ReplayJob` → `ReplayResult(new_delivery_id, replay_job_id)` |
| `AnalyticsUseCases.overview/endpoint` | `(workspace_id[, endpoint_id])` → read rollups + live-24h → merge → `AnalyticsOverview` / `EndpointAnalytics` |
| `AggregateDeliveryStats` | `(stat_date)` → aggregate per `(workspace, endpoint)` → `upsert_daily` → count |
| `ListDeliveries` | `(workspace_id, filters)` → `MessageDeliveryRepository.list_filtered` → `list[DeliveryView]`; `status` filter constrained to durable `{pending, success, dead_letter}` (invalid values → 422 at the schema edge) |

> **`EvaluateAlertRules` is the one use case exposed per-rule, not per-pass.** Because it emits an irreversible email mid-pass, its cooldown ledger row must commit before the next rule runs — so its transaction boundary is per rule, owned by the Beat task (Decision #13, § *In-depth* I). Every other use case here keeps the standard rule: no `commit()` inside; the boundary lives at the composition root.

### Ports (interfaces in `application/ports/`, impls in `infrastructure/`)

| Port | Contract | Impl (infra) |
|---|---|---|
| `NotificationSender` | `async send(channel: AlertChannel, destination: str, subject: str, body: str) -> None` | `SmtpNotificationSender` |
| `DeliveryEventPublisher` | `async publish(workspace_id: UUID, event: DeliveryStatusEvent) -> None` — **never raises** | `RedisDeliveryEventPublisher` |

> Both ports hide I/O and a framework/transport, exactly like Phase 3's `WebhookSender`/`TaskQueue`. `NotificationSender` is a port (I/O to a mail server); the alert *decision* (windowing, cooldown) stays in the `EvaluateAlertRules` use case and the `AlertRule` entity.

### DTOs (`application/dtos/`, `@dataclass(frozen=True, slots=True)` — not Pydantic)

`AlertRuleInput/AlertRuleView`, `AlertNotificationView`, `AnalyticsOverview`, `EndpointAnalytics`, `DeliveryStatsView`, `DeliveryStatusEvent` (the live-stream envelope), `ReplayResult`, `ReplayJobView`. Pydantic stays in presentation.

---

## Infrastructure layer

### 1. SQLAlchemy models (added to the single `models.py`)

| Model | Table | Column notes |
|---|---|---|
| `AlertRuleModel` | `alert_rules` | `workspace_id` FK+index, `endpoint_id` FK (nullable), `failure_threshold`, `window_minutes`, `channel`, `destination`, `is_active`, `created_at` |
| `AlertNotificationModel` | `alert_notifications` | `alert_rule_id` FK, `message_delivery_id` FK (nullable — see note), `status`, `sent_at`; index `(alert_rule_id, sent_at)` for the cooldown probe |
| `ReplayJobModel` | `replay_jobs` | `workspace_id` FK+index, `actor_user_id` FK, `original_delivery_id` FK, `new_delivery_id` FK, `created_at` |
| `DeliveryStatsDailyModel` | `delivery_stats_daily` | `workspace_id` FK+index, `endpoint_id` FK, `stat_date` (Date), `success_count`, `failure_count`, `p50_latency_ms`, `p95_latency_ms`; UK `(workspace_id, endpoint_id, stat_date)` |

Conventions carry over from Phase 3: app-generated UUIDs, `DateTime(timezone=True)`, explicit `nullable=`, **no `relationship()`** (repos map manually), inline indexes with a reasoning comment.

> **On `alert_notifications.message_delivery_id`:** the ERD models `message_deliveries ||--o{ alert_notifications : may_trigger` with a **nullable** FK (erd.md §5) — deliberately optional. Phase-4 alerting is *windowed* (a count over `window_minutes`, not a single delivery), so a threshold notification is **not** tied to one delivery and this FK is left **NULL**. The nullable column is kept exactly as the ERD declares it, reserved for a possible future *per-delivery* alert. We do **not** force-populate it with, say, the last failing delivery — that would invent semantics the ERD's optional edge does not call for.

### 2. Alembic migration

One new revision **on top of** `4c14ba5395ff_phase3_engine` (the current head). It creates the 4 tables + all constraints/indexes. `create_table` order respects the FKs (`alert_rules` → `alert_notifications`; `replay_jobs` and `delivery_stats_daily` reference existing Phase-3 tables). Also add a supporting index for the live-24h window scan (see § *Constraints & indexes*).

### 3. Mappers (domain ↔ ORM)

- **`AlertChannel` / `AlertDestination` ↔ string** — StrEnum + VO `.value` unwrap.
- **`delivery_stats_daily` row → `DeliveryStatsView`** — a plain read mapping (no domain entity).
- **`AlertRule` ↔ `AlertRuleModel`**, **`ReplayJob` ↔ `ReplayJobModel`** — free functions in `mappers.py`.

### 4. The SQLAlchemy repos

- `SqlAlchemyDeliveryStatsRepository.upsert_daily` → `INSERT ... ON CONFLICT (workspace_id, endpoint_id, stat_date) DO UPDATE`; `overview`/`by_endpoint` read rollups and (for the live window) run `percentile_cont(0.5|0.95) WITHIN GROUP (ORDER BY latency_ms)`.
- `SqlAlchemyAlertNotificationRepository.last_sent_for_rule` → single-row `MAX(sent_at)` for the cooldown check.
- `MessageDeliveryRepository` (extended) → `count_failures_since` (window scan, workspace/endpoint scoped) and `list_filtered` (endpoint/status/date + pagination) for `GET /deliveries`.
  > **Failure counting must not key on `message_deliveries.status = 'failed'`** — that status is never persisted (Phase 3 rewrites it to `pending`/`dead_letter` before save), so such a predicate matches zero rows and the alert would never fire. Count the durable failure record instead: failed `delivery_attempts` rows (`status='failed'`) in the window — the same append-only source `failed_last_24h`/`failure_reasons` **and** `last_failure` all read (`last_failure` is the most-recent such attempt; see § *Analytics*). `list_filtered`'s `status` filter is restricted to the durable set `{pending, success, dead_letter}` (the schema 422s on `failed`), so it does not hit the phantom-status trap.

### 5. Adapters

- **`SmtpNotificationSender`** — stdlib `smtplib.SMTP` (STARTTLS) run via `asyncio.to_thread`; credentials from `SmtpSettings` (`SecretStr`); the body carries ids + counts only, **never** the raw payload or the endpoint secret.
- **`RedisDeliveryEventPublisher`** — `await client.publish("ws:deliveries:{workspace_id}", json)`; wrapped so a Redis outage degrades the *stream*, never the *delivery* (port contract: never raises).
- **`RedisDeliverySubscriber`** — opens its **own** pubsub (a subscribed connection can't issue other commands), `SUBSCRIBE`s, and yields decoded events for the WS route; closed on socket disconnect.

### 6. Celery (additions)

Two periodic tasks in `tasks.py` + Beat schedule entries in `celery_app.py`: `hookforge.aggregate_delivery_stats` (daily) and `hookforge.evaluate_alert_rules` (every N minutes). The dedicated broker db from Phase 3 is reused.

- `aggregate_delivery_stats` owns **one** `Database.session_scope()` for the whole pass, exactly like `scan_pending_retries` — it performs no irreversible side-effect, so a pass-wide rollback simply re-runs cleanly next tick (the upsert is idempotent).
- `evaluate_alert_rules` **must not** use one pass-wide transaction. It lists the active rule ids first (a short read tx), then opens a **fresh `session_scope()` per rule**, so each rule's SENT `alert_notifications` row commits before the next rule is processed. This makes the cooldown ledger durable at per-send granularity: a flush/commit failure on a later rule can no longer roll back an already-sent rule's ledger row and re-send it on the next tick.

> **Transaction-boundary note (deliberate):** this is the one place the "boundary owns the transaction; use cases never commit" invariant is scoped to **per rule** rather than per task run. The repositories still never call `commit()` — the boundary just moves inside the loop. Preferred shape: the **task** owns the per-rule `session_scope` and calls a per-rule method (e.g. `EvaluateAlertRules.evaluate_rule(rule_id)`), keeping the invariant intact. The alternative — injecting a `session_scope`/unit-of-work factory into the use case so the evaluator opens+commits each rule's boundary itself — is acceptable but widens the use case's responsibility; pick the task-owned form unless the evaluator genuinely needs to interleave sends and boundaries. See § *In-depth* I for the residual window and the optional SENDING-marker upgrade.

### 7. Config (additions to `Settings`)

- `SmtpSettings` (`SMTP_`): `host`, `port`, `username`, `password: SecretStr`, `from_addr`, `use_tls: bool`.
- Root: `alert_cooldown_seconds` (default e.g. 3600), `analytics_live_window_hours` (default 24), `stats_rollup_hour_utc` (when the daily seal runs).

---

## Constraints & indexes

The ERD (erd.md §5) is authoritative for **keys**; the performance indexes below are Phase-4 implementation choices consistent with — but not mandated by — the ERD. The two blocks keep that provenance honest.

**Mandated by erd.md §5**

| Type | Table | Rule |
|---|---|---|
| UK | `delivery_stats_daily` | `(workspace_id, endpoint_id, stat_date)` (erd.md §5) |
| Index | every workspace-scoped table | `(workspace_id)` (erd.md §5) — applies to `alert_rules`, `replay_jobs`, `delivery_stats_daily` (not `alert_notifications`, which is scoped via `alert_rule_id`) |

**Phase-4 implementation indexes (beyond the ERD, justified)**

| Type | Table | Rule | Why |
|---|---|---|---|
| Index | `alert_rules` | `(endpoint_id)` | endpoint-targeted rule lookup during evaluation |
| Index | `alert_notifications` | `(alert_rule_id, sent_at)` | the cooldown probe (`last_sent_for_rule`) |
| Index | `replay_jobs` | `(original_delivery_id)` | "was this delivery replayed?" lookup |
| Index | `delivery_stats_daily` | `(workspace_id, stat_date)` | the overview read across endpoints |
| Index (support) | `message_deliveries` | `(endpoint_id, status, completed_at)` (or a partial `WHERE status = 'dead_letter'`) | bounds the durable `message_deliveries` scans by endpoint + status — no seq-scan of history. (`last_failure` itself is served by the attempt-log index `ix_delivery_attempts_status_attempted`, since analytics are attempt-based — § *Analytics*.) The partial predicate is `dead_letter` only, not `failed` — `failed` is never persisted (§ *Analytics*), so a `failed` partial would index nothing |
| Index (support) | `webhook_messages` | `(workspace_id, created_at)` | bounds the live-24h analytics/alert window |

> These indexes touch Phase-3 tables (`message_deliveries`, `webhook_messages`) and are **not** in erd.md §5's key list — they are additive, non-unique performance indexes, so they extend the ERD without contradicting it. The live-24h window is the one new hot query path Phase 4 adds over Phase-3 data; rollups cover everything older, and the support indexes keep "today" and `last_failure` cheap (see § *In-depth* A). If they should become canonical, back-port them into erd.md §5 in a later pass.

---

## Presentation layer

### Routes

| Method | Route | Use case | Auth |
|---|---|---|---|
| GET | `/api/v1/analytics/overview` | `AnalyticsUseCases.overview` | workspace |
| GET | `/api/v1/analytics/endpoints/{id}` | `AnalyticsUseCases.endpoint` | workspace |
| POST | `/api/v1/alert-rules` | `AlertRuleUseCases.create` | workspace |
| GET | `/api/v1/alert-rules` | `AlertRuleUseCases.list` | workspace |
| GET | `/api/v1/alert-rules/{id}` | `AlertRuleUseCases.get` | workspace |
| PATCH | `/api/v1/alert-rules/{id}` | `AlertRuleUseCases.update` | workspace |
| DELETE | `/api/v1/alert-rules/{id}` | `AlertRuleUseCases.delete` | workspace |
| GET | `/api/v1/alert-notifications` | notification log listing | workspace |
| GET | `/api/v1/deliveries` | `ListDeliveries` (filter endpoint/status/date) | workspace |
| GET | `/api/v1/deliveries/{id}` | delivery detail | workspace |
| GET | `/api/v1/deliveries/{id}/attempts` | attempt log | workspace |
| POST | `/api/v1/deliveries/{id}/replay` | `ReplayDelivery` | workspace |
| WS | `/ws/deliveries` | live stream (subscribe) | workspace (pre-`accept`) |

### Schemas (Pydantic)

`AlertRuleCreate/AlertRuleUpdate/AlertRuleResponse`, `AlertNotificationResponse`, `AnalyticsOverviewResponse`, `EndpointAnalyticsResponse`, `DeliveryResponse`/`DeliveryAttemptResponse`, `ReplayResponse`. Never expose the endpoint `secret`. The WS envelope (`DeliveryStatusEvent`) is documented but sent as raw JSON, not through a response model.

> The `GET /deliveries` `status` query param is typed to a **durable-only** enum `{pending, success, dead_letter}` — deliberately *not* the full `DeliveryStatus`, which includes the transient `failed`. FastAPI/Pydantic then rejects `?status=failed` with a 422 at the edge, before the use case runs (see § *In-depth* H). Do not reuse the domain `DeliveryStatus` enum verbatim for this filter.

### Wiring & exceptions

- `include_router` in `main.py` for `analytics`, `alerts`, `deliveries` (`prefix="/api/v1"`) and the `ws` router (its own prefix). Providers in `providers.py` for the new use cases + `NotificationSender` / `DeliveryEventPublisher` / pubsub subscriber.
- Add to `_STATUS_BY_EXCEPTION`: `AlertRuleNotFoundError`/`ReplayJobNotFoundError` → 404, `InvalidAlertChannelError`/`InvalidAlertDestinationError` → 422, `DeliveryNotReplayableError` → 409.

---

## OpenAPI documentation

The Phase 4 checklist calls for **complete OpenAPI docs** — the dashboard/SDK (Phase 5) read this surface, so it must be self-describing.

- Every route gets a `response_model`, a `tags=[...]` group (`analytics`, `alerts`, `deliveries`), a `summary`, and a `description`.
- Request/response **examples** on the non-trivial bodies (alert rule create, delivery filter, replay).
- Error responses documented via the shared `{detail, code}` `ErrorResponse` and the `responses={...}` map (404/409/422).
- The **WebSocket is not part of the OpenAPI schema** (OpenAPI 3.0 has no WS) — document `/ws/deliveries` (auth, channel, event shape) in the route docstring and the README/API guide.

---

## In-depth clarifications — design decisions

### A) Why rollups + a live-24h window (not all-live, not all-rollup)

All-live means every dashboard load scans the full `message_deliveries` / `delivery_attempts` history — O(total events), unacceptable as the platform grows. All-rollup means "today" is always stale until the daily seal runs. The split gives both: **sealed days** are single-row lookups in `delivery_stats_daily`; **today** is a bounded scan of the last 24h, kept cheap by the support index. A day is only written to `delivery_stats_daily` once it is complete, so a rollup row is never a partial-day value that a later run has to correct.

### B) The replay UK conflict — why clone the message

`message_deliveries` has a UK `(webhook_message_id, endpoint_id)` (Phase 3, erd.md §5) and `delivery_attempts` is append-only. A naive "replay = deliver this message to this endpoint again" would try to insert a **second** `message_deliveries` row for the same pair → UK violation; mutating the existing row back to `pending` would erase the terminal state and corrupt the audit trail. The resolution: **clone the `webhook_message`** (new id, same `event_type` + `payload`, `idempotency_key = NULL` so it doesn't collide on the idempotency UK) and create **one** fresh delivery to the target endpoint. This respects the UK (new message id → new legal pair), keeps history append-only, and `replay_jobs` links `original_delivery_id ↔ new_delivery_id` so the lineage is explicit. Replay targets one `(message, endpoint)` pair — it does **not** re-fan-out to all endpoints.

### C) Alert storms and the cooldown ledger

An endpoint that hard-fails produces a burst of failures; without dedup a rule would email on every Beat tick. `alert_notifications` doubles as the cooldown ledger: before sending, `EvaluateAlertRules` checks `last_sent_for_rule(rule_id)` and skips if the previous notification is inside the rule's window/cooldown. No extra "last_fired" flag on the rule — the append-only log is the state, and it's also the audit trail the checklist requires. The ledger only suppresses re-sends if the SENT row is *durable* by the next tick — see § H for why that forces a per-rule transaction boundary.

### D) WebSocket auth without headers + per-workspace isolation

A browser `WebSocket` can't set an `Authorization` header on the handshake, so the token rides a query param (`?token=…`) or the `Sec-WebSocket-Protocol` subprotocol. It is validated with the **same** workspace resolver as HTTP **before** `websocket.accept()`; a bad token closes with `4401` and never subscribes. Isolation is structural: a connection only ever subscribes to `ws:deliveries:{its own workspace_id}`, derived server-side from the validated token — a client can't ask for another workspace's channel. Query-param tokens can leak into logs, so they must be short-lived access tokens (not refresh tokens); the subprotocol form is preferred where the client supports it.

### E) Pub/sub delivery guarantees — the stream is a convenience, not the truth

Redis pub/sub is fire-and-forget: a client that is disconnected when an event is published **misses it** (at-most-once). That is acceptable because the DB is the source of truth — `GET /deliveries` and the analytics endpoints reconstruct any state the live stream dropped. The publisher is best-effort by contract (`DeliveryEventPublisher.publish` never raises), so a Redis hiccup degrades the live view but never fails or slows a delivery. Clients treat the stream as a live tail and reconcile via the REST history on reconnect.

### F) Percentiles: computed in the DB, sealed once

p50/p95 come from `percentile_cont(0.5|0.95) WITHIN GROUP (ORDER BY latency_ms)` over the day's attempts — a set operation Postgres does far better than pulling every latency into Python. The daily rollup stores the sealed percentile; the live-24h window computes it on the fly over a bounded set. (Exact percentiles for a full day are fine at this scale; approximate/streaming percentiles are a Phase-6 concern if volume demands it.)

### G) `decode_responses=True` and a dedicated pubsub connection

The shared Redis client is configured `decode_responses=True`, so pub/sub payloads come back as `str` (we publish JSON strings) — no bytes juggling. But a connection in `SUBSCRIBE` mode can't run other commands, so the subscriber must use its **own** pubsub object / connection, separate from the request-scoped client used for rate limits and refresh tokens. The publisher (worker side) uses an ordinary `PUBLISH` and needs no dedicated connection.

### H) `failed` is a live-only status — durable surfaces never query it

Phase 3's `MessageDelivery` state machine has four `DeliveryStatus` values, but only **three are ever persisted**: `pending`, `success`, `dead_letter`. `mark_failed()` sets `status = FAILED` **in memory only** — `ProcessDelivery` then immediately calls `schedule_retry()` (→ `pending`, retries left) or `mark_dead_letter()` (→ `dead_letter`, retries exhausted) *before* the single `save()`. No code path persists a row with `status = 'failed'`. `failed` is therefore a transient, in-flight marker, not a queryable state.

Every Phase-4 surface that reads from the DB is built on that fact:

- **`GET /deliveries?status=…`** accepts only `{pending, success, dead_letter}`. `?status=failed` returns **422** at the schema edge — a clear, correct error — instead of a query that filters `status == 'failed'`, matches zero rows, and hands back a misleading empty list that hides the very failures the caller asked for. "Permanently failed" is `dead_letter`; a delivery that is failing-but-still-retrying is `pending` (with `attempt_count > 0` and `next_retry_at` set) and appears under that filter.
- **`ReplayDelivery`** guards with a replayable set of `{failed, dead_letter}`, but because `failed` never loads from the DB, only `dead_letter` deliveries are ever actually replayed; a still-retrying `pending` delivery re-enqueues itself on schedule (replaying it by hand would double-deliver), so anything not `failed`/`dead_letter` → 409.
- **`last_failure`**, **alert failure counts**, and the 24h analytics slice all read failed `delivery_attempts` rows (the append-only log, which *does* durably record each failed try) — `last_failure` is the most-recent such attempt for the endpoint. None keys on `message_deliveries.status = 'failed'`.

The **one** place `failed` legitimately appears is the live WebSocket stream (§ *Live stream*), which publishes the in-memory outcome of each attempt and stores nothing. Live view sees `failed`; durable queries never do. (This was flagged by the Phase-4 ultra review as a latent trap in the `GET /deliveries` / replay design; recording the resolution here so the implementation lands correct rather than re-deriving it.)

### I) Cooldown durability — commit the ledger per send, not per pass

The alert email is an **irreversible side-effect** performed in the middle of a Beat pass, and the *only* thing that stops the next tick from re-sending it is the SENT `alert_notifications` row (Decision #7, § C). So the ledger write must be durable *before* the next tick — and that is a transaction-boundary problem, not a query problem.

**The failure mode if the whole pass is one transaction.** The natural first cut mirrors `scan_pending_retries`: the task opens one `Database.session_scope()`, loops over every rule, sends + appends inside it, and the boundary commits once at the end. But `session_scope` rolls back on *any* error. If the flush/commit fails *after* one or more successful sends — a deadlock, a dropped connection, a statement timeout — every SENT row from that pass is rolled back. `last_sent_for_rule` then returns `None`/stale, the cooldown never engages, and the next tick **re-sends every alert that fired in the failed pass**. One late failure fans out into a duplicate-email storm across all rules that fired.

**The fix — a per-rule boundary (Decision #13).** List the active rule ids in a short read-only tx, then process each rule in its **own** `session_scope`: count → `should_fire` → cooldown check → send → append SENT → **commit that rule**. Now a failure while processing rule *k* rolls back only rule *k*; rules `1..k-1` already committed their cooldown rows, so they are never re-sent. The blast radius drops from "every alert in the pass" to "at most the one rule whose own commit failed." The repositories still never `commit()` — the boundary just moves from per-task to per-rule (preferred shape: the task owns the per-rule `session_scope` and calls `evaluate_rule(rule_id)`; see § *Infrastructure* 6).

**The residual window, and the optional upgrade.** Even per-rule, one irreducible gap remains: *send succeeds → the immediate commit of that rule's SENT row fails*. That single rule re-sends next tick. This is a genuine **dual-write** problem (mail server + DB), so a duplicate is possible whenever the two can disagree — we choose **at-least-once** (a rare duplicate alert) over at-most-once (a silently dropped alert), because a duplicate "your endpoint is failing" email is annoying but a *missing* one is a real incident gone unnoticed. To shrink even that window, the upgrade is a **claim-before-send marker**: commit a `SENDING` row (or an idempotency key) *before* the send, then flip it to `SENT` after — a crash between the two commits leaves a durable in-flight record the next tick treats as "inside cooldown," making the behaviour at-most-once with a reconcilable in-flight state. The `alert_notifications.status` column already exists to carry `SENDING`/`SENT`/`FAILED`, so this is a forward-compatible hardening, not a schema change — deferred unless duplicate alerts prove to matter in practice.

---

## Security — notes

- **WebSocket auth before `accept()`** — validate the token and derive `workspace_id` server-side; never trust a client-supplied workspace. Short-lived access tokens only (query-param leakage); prefer the subprotocol form.
- **Channel isolation** — a socket subscribes solely to `ws:deliveries:{its workspace}`; no cross-tenant subscription is expressible.
- **SMTP credentials** — `SecretStr`, STARTTLS to the mail server; never log them.
- **Notification content** — ids + counts only; never the raw webhook payload or the endpoint secret in an alert email.
- **Alert destination validation** — validate the address format (email VO); if a webhook/Slack channel is added later, apply the **same SSRF rules as endpoints** (erd/faza3 §E) — the notifier must not become an SSRF vector.
- **Replay authorization** — workspace-scoped lookup (404 anti-enumeration); only members of the owning workspace can replay; `actor_user_id` recorded.
- **Analytics scoping** — every analytics/deliveries query filters `workspace_id`; no global aggregates.
- **Payload/size** — WS connections are cheap but not free: cap concurrent sockets per workspace; analytics endpoints lean on rollups to stay bounded.

---

## Folder structure (Phase 4 additions)

```
src/
  domain/
    entities/          ★ alert_rule.py (+ AlertChannel, AlertDestination VOs), replay_job.py
    repositories/      ★ alert_rule_repository.py, alert_notification_repository.py,
                         replay_job_repository.py, delivery_stats_repository.py
    exceptions/        domain_exceptions.py (+ alert/replay exceptions)
    common/            constants.py (+ AlertDefaults, analytics window)
  application/
    dtos/              ★ alert_dtos.py, analytics_dtos.py, replay_dtos.py
    ports/             ★ notification_sender.py, delivery_event_publisher.py
    use_cases/         ★ alert_rule_use_cases.py, evaluate_alert_rules.py, replay_delivery.py,
                         analytics_use_cases.py, aggregate_delivery_stats.py, list_deliveries.py
  infrastructure/
    database/
      models.py        (+ 4 new models — same file)
      repositories/    ★ sqlalchemy_alert_rule_repository.py,
                         sqlalchemy_alert_notification_repository.py,
                         sqlalchemy_replay_job_repository.py,
                         sqlalchemy_delivery_stats_repository.py,
                         mappers.py (+ new mappings)
    notifications/     ★ smtp_notification_sender.py
    realtime/          ★ redis_delivery_event_publisher.py, redis_delivery_subscriber.py
    workers/           tasks.py (+ aggregate/evaluate tasks), celery_app.py (+ beat schedule)
  presentation/
    api/v1/routers/    ★ analytics.py, alerts.py, deliveries.py, ws.py
    api/v1/schemas/    ★ alert_schemas.py, analytics_schemas.py, delivery_schemas.py
    dependencies/      providers.py (+ new use-case / port providers)
alembic/versions/      ★ <new_rev>_phase4_dashboard.py
```

---

## Testing plan

### Unit (no DB — fake repos/ports)

- `AlertRule`: `should_fire` at the threshold boundary (count == threshold-1 vs threshold); `AlertDestination` rejects a malformed address; `AlertChannel` round-trips.
- `EvaluateAlertRules`: below threshold → no send; at/over threshold with no prior notification → one send + one `alert_notifications`; a second run inside the cooldown → **no** send (dedup). Fake `NotificationSender` records calls. **Durability regression:** with two fireable rules, make the second rule's commit raise (fake repo/uow throws on flush) → the first rule's SENT row survives and the next pass does **not** re-send it (the per-rule boundary isolated the failure — § *In-depth* I). Assert the pass-wide-transaction variant would have re-sent, so the test actually pins the boundary.
- `ReplayDelivery`: a `dead_letter` delivery → clones the message, creates exactly one pending delivery, enqueues it, writes a `ReplayJob`; a `pending`/`success` delivery → `DeliveryNotReplayableError` (the replayable set is `{failed, dead_letter}`, but `failed` never persists, so only the `dead_letter` case is exercised); a foreign/missing delivery → `MessageDeliveryNotFoundError`.
- `AnalyticsUseCases`: merges a fake rollup set + a fake live-24h set into the expected overview/endpoint numbers.
- `AggregateDeliveryStats`: given fake attempt rows, produces the right success/failure counts (percentile math is validated in integration where real `percentile_cont` runs).
- `SmtpNotificationSender`: via an injected fake SMTP transport — builds the message, uses STARTTLS, never includes the payload/secret.

### Integration (real DB + Redis, `httpx.AsyncClient`)

- The migration applies cleanly; the UK `(workspace_id, endpoint_id, stat_date)` and every index exist.
- Rollup correctness: seed `message_deliveries` + `delivery_attempts`, run `AggregateDeliveryStats`, assert counts and p50/p95 (real `percentile_cont`).
- Alerting: seed N failures inside a window → `EvaluateAlertRules` writes one `alert_notifications`; a second run inside cooldown writes none. **Durability:** with the pass split into per-rule transactions, a forced failure on one rule (e.g. inject an error after its send) leaves earlier rules' SENT rows committed in the real DB, and a re-run does not re-notify them.
- Replay: `POST /deliveries/{id}/replay` creates a new `webhook_message` + `message_deliveries` row + `replay_jobs` row, leaves the original delivery untouched, and enqueues the new delivery (fake `TaskQueue` override).
- **WebSocket round-trip**: subscribe a test client to `ws:deliveries:{ws}`, publish via `RedisDeliveryEventPublisher`, assert receipt; a client of another workspace receives **nothing** (channel isolation).
- Analytics HTTP (`ASGITransport`): overview/endpoint return workspace-scoped numbers; another workspace's endpoint id → 404.

---

## Dependencies

| Package | Status | Action |
|---|---|---|
| `fastapi` / `starlette` | ✔ in `[project.dependencies]` | WebSocket support is built in — wiring only |
| `redis` | ✔ | Reused for pub/sub (own pubsub connection for the subscriber) |
| `sqlalchemy`, `asyncpg` | ✔ | New models/repos + `percentile_cont` (Postgres) |
| `alembic` | ✔ | One new revision on head `4c14ba5395ff` |
| `celery` | ✔ | Two new Beat tasks — configuration only |
| `smtplib`, `ssl`, `email`, `json` | stdlib | No installation (email over `asyncio.to_thread`) |
| `aiosmtplib` | ✗ (optional) | **Deferred** — stdlib `smtplib` off the event loop suffices for the MVP |

> Like Phase 3, Phase 4 typically **adds no new runtime dependencies** — it wires WebSockets, pub/sub, and rollups from what is already installed.

---

## Out of scope (don't add these now)

- **Slack / generic-webhook alert channels** — the `channel`/`destination` columns keep them open, but only `email` ships now (a new channel = a new `NotificationSender` adapter later).
- **`aiosmtplib` / a queued mail service** — stdlib `smtplib` over a thread is enough for the MVP.
- **Approximate/streaming percentiles (t-digest, HLL)** — exact `percentile_cont` is fine at this scale → Phase 6 if volume demands.
- **Per-endpoint or per-user real-time metrics push (Prometheus `/metrics`, Grafana)** → Phase 6 (observability).
- **`workspace_members` / role-gated dashboard access, audit_logs** → Phase 6 (the replay audit here is a single `replay_jobs` table, not the general audit log).
- **Bulk replay / scheduled replay** — single-delivery manual replay only for now.
- **Retention / archival of `message_deliveries` history** → Phase 6.
- **SDK/dashboard front-end** — Phase 4 ships the API + WS surface; the UI and SDKs are Phase 5.

---

## Recommended implementation order

1. **Domain** — `AlertRule` (+ VOs), `ReplayJob`, the repository interfaces, the new exceptions, the constants (unit-tested as written).
2. **Models + migration** — the 4 tables in `models.py`, an Alembic revision on head `4c14ba5395ff`, apply it, verify constraints/indexes.
3. **Mappers + repos** — `alert_rule`, `alert_notification`, `replay_job`, `delivery_stats`; extend `MessageDeliveryRepository` (`count_failures_since`, `list_filtered`).
4. **Ports + adapters** — `NotificationSender`/`SmtpNotificationSender`, then `DeliveryEventPublisher`/`RedisDeliveryEventPublisher` + the subscriber helper.
5. **Use cases** — `AlertRuleUseCases` → `AggregateDeliveryStats` → `AnalyticsUseCases` → `EvaluateAlertRules` → `ReplayDelivery` → `ListDeliveries`.
6. **Worker wiring** — inject the publisher into `ProcessDelivery`; add the `aggregate_delivery_stats` + `evaluate_alert_rules` tasks and Beat schedule.
7. **Presentation** — analytics / alerts / deliveries routers + the WebSocket route + schemas + wiring in `main.py` + exception mapping + OpenAPI polish.
8. **Tests** — unit alongside every step; integration at the end (rollups, alerts, replay, WS round-trip).

---

## What we learn

- WebSocket connections with FastAPI/Starlette — auth **before** `accept()`, connection lifecycle, per-tenant channel isolation
- Real-time event streaming with Redis pub/sub (worker produces, API subscribes; fan-out without a table; at-most-once semantics)
- Time-series aggregation: pre-aggregation (daily rollups) vs live queries, and `percentile_cont` in Postgres
- Read model vs aggregate — `delivery_stats_daily` is a rollup, not a rich entity
- Replay as **clone-not-mutate** — preserving append-only history and unique keys under a "do it again" feature
- Email notification systems behind a port, with cooldown/dedup driven by an append-only ledger
- Durable side-effects and transaction-boundary granularity — committing an irreversible action's ledger row *per send* (not per batch) so a later rollback can't erase the record and duplicate the action; the dual-write problem and the at-least-once vs at-most-once trade-off (§ *In-depth* I)
- OpenAPI documentation best practices (and what falls outside it — WebSockets)
