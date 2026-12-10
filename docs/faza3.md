# Phase 3 — Core Webhook Engine (Weeks 7-12)

> **Goal:** The core functionality — send webhooks, retry automatically, log everything.

---

## What we're building

The heart of Hookforge. The developer sends an event, Hookforge passes it to all the endpoints that accept it, signs the payload, retries if it fails, and logs every attempt.

By the end of this phase a call to `POST /api/v1/events/send` must:

1. be deduplicated via `idempotency_key` (the same event is not dispatched twice),
2. be stored as `webhook_messages`,
3. fan out to every active endpoint that accepts that `event_type`,
4. be signed with HMAC-SHA256 and sent asynchronously by a Celery worker,
5. be retried with exponential backoff when it fails,
6. end up in `dead_letter` after 5 attempts,
7. be fully logged as `delivery_attempts` (append-only).

---

## Before you start — current state

The domain gaps that erd.md (§4, §9) assigned to this phase **were closed at the domain level on July 2, 2026** (brought forward during Phase 2 — see faza1.md, *Known gaps*). What remains for this phase is **the persistence part**: the SQLAlchemy models, the migrations, the concrete repos, the adapters (httpx, Celery, HMAC), and the presentation wiring.

| State | Status | What remains for Phase 3 |
|---|---|---|
| `get_active_by_event_id` → `get_active_by_event_type(event_type)` | ✔ Renamed (`EndpointRepository` interface) | The real implementation in the SQLAlchemy repo (JOIN with `endpoint_subscriptions`) |
| `event_types` as an embedded list on `Endpoint` | ⏳ The list remains as the aggregate's view | The `endpoint_subscriptions` table + the list ↔ rows mapping in the repo |
| The `MessageDelivery` entity (aggregate for the message + endpoint pair) | ✔ Created — status (`pending/success/failed/dead_letter`), `attempt_count`, retry state, `begin_attempt/mark_*/can_retry/schedule_retry`; + `MessageDeliveryRepository` (with `get_pending_retries(due_before)`) | The `message_deliveries` table + repo impl |
| `DeliveryAttempt` as an append-only log | ✔ Refactored — FK `message_delivery_id`, `latency_ms`, `attempted_at`; no retry state | Table + repo impl |
| Idempotency on `WebhookMessage` | ✔ The `idempotency_key` field + `WebhookMessageRepository.get_by_idempotency_key` | The column + UK `(workspace_id, idempotency_key)` in the DB; the check at dispatch entry |
| `DeliveryStatus` with `dead_letter` | ✔ Added (the enum lives in `message_delivery.py`) | The worker logic that sets it after the last retry |

### Infrastructure that already exists (from Phase 2 — don't recreate it)

Several things the old checklist made sound like "to be built" are **already there** — Phase 3 only has to extend them:

| Asset | Where | What remains for Phase 3 |
|---|---|---|
| `docker/docker-compose.yml` | The `db` (postgres:16) + `redis` (redis:7) + `app` services | **Add the `worker` service (Celery)** and optionally `beat`; reuse `db`/`redis` |
| Alembic configured (async) | `alembic.ini`, `alembic/env.py`, `alembic/versions/f868eb41a423_auth_tables.py` | **One new revision** for the 5 Phase 3 tables (on top of the current head) |
| `celery`, `redis`, `alembic`, `asyncpg`, `sqlalchemy` | Already in `[project.dependencies]` in `pyproject.toml` | Configuration/wiring only — no `uv add` |
| `httpx` | Already there, but only in `[dependency-groups].dev` (used by the tests) | **Promote it to a runtime dependency** — the worker uses it for HTTP POST |
| `src/application/services/signature_service.py` | Empty file (placeholder) | The place where `SignatureService` is implemented (HMAC-SHA256, stdlib) |
| `src/presentation/api/v1/routers/endpoints.py`, `webhooks.py` | Empty files (0 lines), **no** `include_router` in `main.py` | Implement the routes + register them in `main.py` |
| `src/infrastructure/workers/` | Only `__init__.py` | Celery app + the tasks go here |

---

## Architecture decisions

The key decisions for this phase (some are already materialized in the domain; the others belong to persistence). These are the phase's true "learnings" — the reason everything is the way it is.

| # | Decision | Choice | Reasoning |
|---|---|---|---|
| 1 | The delivery model | `message_deliveries` aggregate (mutable) + `delivery_attempts` log (append-only) | Queryable current state **plus** a full audit trail of every HTTP attempt; erd.md §5/§9 |
| 2 | The retry mechanism | **DB-driven**: `next_retry_at` + Celery **Beat** scanning `get_pending_retries(now)` | Durable across worker restarts / broker loss; queryable; the `(status, next_retry_at) WHERE status='pending'` index exists precisely for this scan |
| 3 | Where the HMAC signing lives | `SignatureService` in `application/services/` (stdlib `hmac`/`hashlib`) | No I/O, no external dependencies → a pure service; the `signature_service.py` placeholder confirms its home |
| 4 | The idempotency check | Two layers: a check in the use case **before** saving + the UK `(workspace_id, idempotency_key)` as the DB backstop | The app check covers the normal case; the UK protects against the race of two parallel requests |
| 5 | Subscriptions normalization | The `endpoint_subscriptions` table; the `Endpoint.event_types` list remains as the aggregate's view | An efficient `get_active_by_event_type` query (JOIN + index), without scanning JSON |
| 6 | Task granularity | One Celery task = one `(message, endpoint)` delivery | Retry/failure are isolated per endpoint; one slow endpoint doesn't block the others |
| 7 | Delivery guarantee | **At-least-once** (not exactly-once) | The consumer deduplicates via message id / `idempotency_key`; exactly-once would require 2PC — out of scope |
| 8 | Abstracting Celery | The use case doesn't know about Celery; enqueueing goes behind a `TaskQueue` port | Domain/application stay framework-free & testable with fakes |
| 9 | The HTTP client | `httpx.AsyncClient` behind the `WebhookSender` port, with explicit timeouts | Testability (fake sender in unit tests) + protection against slow endpoints |
| 10 | Secret storage | A single `secret` column for the MVP; `endpoint_secret_versions` **deferred** (erd.md §12) | Rotation isn't critical for the MVP; it can be added later without a destructive migration |

---

## Expanded checklist

Reorganized by layer (like faza2.md). The domain is closed; the real Phase 3 work is B→E.

### A. Domain (✔ closed in Phase 2)

- [x] `MessageDelivery` — one row per `(message, endpoint)`: `status`, `attempt_count`, `next_retry_at`, `completed_at`, `last_http_status`, `last_latency_ms` + `begin_attempt/mark_success/mark_failed/mark_dead_letter/can_retry/schedule_retry`
- [x] `DeliveryAttempt` — append-only, FK `message_delivery_id`, `latency_ms`, `attempted_at`
- [x] `WebhookMessage.idempotency_key` + `WebhookMessageRepository.get_by_idempotency_key`
- [x] `DeliveryStatus` with `dead_letter`
- [x] Rename `EndpointRepository.get_active_by_event_id` → `get_active_by_event_type`
- [x] `MessageDeliveryRepository.get_pending_retries(due_before)`

### B. Application (✔ done)

- [x] Use case `DispatchEvent` — orchestrates: idempotency → save `WebhookMessage` → find endpoints → create `MessageDelivery` (pending) → enqueue tasks (`use_cases/dispatch_event.py`)
- [x] The CRUD use cases for endpoints: grouped as `EndpointUseCases.register/get/update/delete/list` (`use_cases/endpoint_use_cases.py`, same shape as `AuthUseCases`)
- [x] The worker's delivery logic (`ProcessDelivery`): `begin_attempt` → sign → POST (port) → log `DeliveryAttempt` → `mark_success`/`mark_failed` → `schedule_retry` or `mark_dead_letter` (`use_cases/process_delivery.py`)
- [x] Use case `ScanPendingRetries` — fetches `get_pending_retries(now)` and re-enqueues (called by Beat; lives in `process_delivery.py` with the other worker-side use case)
- [x] `SignatureService` (application/services, stdlib) — `sign(body, secret, timestamp) -> header`
- [x] Port `WebhookSender` (application/ports) — the HTTP POST contract (httpx impl in infra); returns `SendResult(status_code | None, latency_ms, body_snippet)`, never raises on delivery failure
- [x] Port `TaskQueue` (application/ports) — the enqueue contract (Celery impl in infra)
- [x] The DTOs: `DispatchEventInput/Output`, `EndpointInput/Output`, `DeliveryView`

> **Amendments while implementing B:** `EndpointRepository.get_active_by_event_type` gained a `workspace_id` parameter — without it the fan-out would cross tenants (every workspace-scoped query must filter by `workspace_id`). Added exceptions: `EndpointNotFoundError` / `MessageDeliveryNotFoundError` (404, anti-enumeration shape like `ApiKeyNotFoundError`), `DuplicateIdempotencyKeyError` (raised by the message repo on the UK backstop; `DispatchEvent` catches it and returns the race winner), `InvalidEventPayloadError` (non-JSON payload → 422 at dispatch, instead of crashing the worker at serialization time).
>
> **Hardening from the max-effort review:** (1) dispatch seeds `next_retry_at = now + 60s` on every new delivery so a lost broker task (enqueue-vs-commit race, rollback ghost, Redis flush) is rescued by `ScanPendingRetries` — the durable fix (enqueue-on-commit / outbox) belongs to C-layer wiring; (2) `ProcessDelivery` is idempotent: a duplicate/stale task against a non-`pending` delivery is a no-op (terminal states are never resurrected); (3) `ProcessDelivery` honors `endpoint.is_active` (inactive → dead-letter without POST) and drives the `Endpoint` circuit breaker (`record_failure`/`record_success`); (4) `ScanPendingRetries` claims each row it enqueues by pushing `next_retry_at` +60s, so overlapping Beat ticks can't double-enqueue; (5) `TaskQueue.enqueue_delivery` is `async`; (6) endpoint `event_types` are validated non-empty and deduplicated at the use-case edge.

### C. Infrastructure (✔ done)

- [x] SQLAlchemy models in **a single `models.py`** (feedback: one file): `EndpointModel`, `EndpointSubscriptionModel`, `WebhookMessageModel`, `MessageDeliveryModel`, `DeliveryAttemptModel`
- [x] A new Alembic migration for the 5 tables + constraints/indexes (`4c14ba5395ff_phase3_engine.py`, on head `f868eb41a423`)
- [x] Domain ↔ ORM mappers: the `event_types` list ↔ `endpoint_subscriptions` rows; the `DeliveryStatus` enum ↔ string
- [x] The SQLAlchemy repos: `SqlAlchemyEndpointRepository` (workspace-scoped JOIN for `get_active_by_event_type`), `SqlAlchemyWebhookMessageRepository` (`get_by_idempotency_key` + `IntegrityError` → `DuplicateIdempotencyKeyError` inside a SAVEPOINT so the session survives the race), `SqlAlchemyMessageDeliveryRepository` (`get_pending_retries` with `FOR UPDATE SKIP LOCKED`), `SqlAlchemyDeliveryAttemptRepository` (append-only INSERT)
- [x] Adapter `HttpxWebhookSender` (implements `WebhookSender`): connect/total timeouts, `verify=True`, captures status/latency/body (truncated); transport failures → `SendResult(status_code=None)`, never an exception
- [x] Celery app in `infrastructure/workers/` (broker=Redis) + the tasks (`hookforge.process_delivery`, `hookforge.scan_pending_retries`) + Beat schedule for the retry scan
- [x] Adapter `CeleryTaskQueue` (implements `TaskQueue`; `send_task` by name — no task-module import cycle, publish off the event loop via `asyncio.to_thread`)
- [x] Docker Compose: added the `worker` and `beat` services (shared env anchor); reuse `db`/`redis`
- [x] Config: `CelerySettings` (`CELERY_`), `HttpSettings` (`HTTP_`), `SIGNATURE_TOLERANCE_SECONDS`, `MAX_RESPONSE_BODY_BYTES`; `httpx` promoted to a runtime dependency

> **C-layer notes:** subscriptions ride `ON DELETE CASCADE` (pure aggregate parts); `message_deliveries`/`delivery_attempts` keep RESTRICT — delivery history is audit data, so deleting an endpoint with history fails loudly rather than erasing it. `SqlAlchemyMessageDeliveryRepository.save` flushes eagerly: without `relationship()` declarations the unit of work does not FK-order cross-table INSERTs, and the flush pins the delivery-before-attempt ordering. Enqueue-on-commit/outbox (the durable fix for the enqueue-vs-commit race) remains open for D-layer wiring — the rescue seed covers it meanwhile.
>
> **Review-hardening (max-effort round 2):** (1) `docker-compose.yml` build paths now resolve from the repo root (`context: ..`) and a one-shot `migrate` service applies `alembic upgrade head` before app/worker/beat start; (2) endpoint-delete on an endpoint with history is translated `IntegrityError → EndpointInUseError` (409, inside a SAVEPOINT), not a raw 500; (3) the worker no longer `save()`s the whole endpoint aggregate — it uses **atomic** `record_delivery_failure`/`reset_failure_count` UPDATEs, so a delivery in flight can't revert a concurrent user deactivate/subscription edit or lose a failure increment; (4) `ProcessDelivery` reads the delivery `FOR UPDATE`, so duplicate tasks serialize instead of double-POSTing; (5) `HttpxWebhookSender` streams with a byte cap + total deadline and **never raises** (catches `httpx.InvalidURL`, which is not an `HTTPError` — else a malformed stored URL was an immortal crash loop); (6) the Celery broker uses a dedicated Redis db (never db 0, which holds refresh tokens / rate limits) with socket-timeout publish bounds; the worker imports without requiring `AUTH_SECRET_KEY`; (7) `get_pending_retries` is `LIMIT`-bounded; NaN/Infinity payloads are rejected at dispatch (`allow_nan=False`). A real two-connection `SKIP LOCKED` test and a worker-wiring test were added.
>
> **Deferred (worker execution model — needs a focused hardening pass):** `process_delivery` holds one DB transaction + the delivery row lock across the outbound POST and builds a fresh engine/httpx client per invocation. The durable fix is a two-phase claim→commit→deliver→record design plus worker-lifetime pooled resources (`worker_process_init`). Also deferred: the same-endpoint concurrent-PATCH subscription-replace race (needs a row lock in `EndpointUseCases.update`).

### D. Presentation (✔ done)

- [x] Router `endpoints`: `POST/GET/GET{id}/PATCH{id}/DELETE{id}` — protected with `get_current_workspace`, scoped by `workspace_id`
- [x] Router `webhooks`: `POST /events/send` (dispatch) — `GET /deliveries` left as the optional item (see note)
- [x] Pydantic schemas: `EndpointCreate`/`EndpointUpdate`/`EndpointResponse`, `EventSendRequest`/`EventSendResponse` (`api/v1/schemas/`)
- [x] `include_router` in `main.py` for both routers (`prefix="/api/v1"`)
- [x] Exception → HTTP: invalid event type / URL → 422, non-existent endpoint → 404, idempotency hit → 200 (new dispatch → 202), endpoint-with-history delete → 409

> **D-layer notes:** the endpoints `secret` is returned **only** in the create response (`EndpointResponse.secret`), `None` on every read/list/update. Dispatch returns **202 Accepted** for a new event (delivery is asynchronous) and **200 OK** on an idempotency hit (`duplicate=True`, no re-enqueue). The task-queue provider (`get_task_queue → CeleryTaskQueue`) is overridden with an in-memory fake in the HTTP integration tests so dispatch never needs a live broker. **Optional `GET /deliveries` was not built** — it needs a new workspace-scoped `MessageDeliveryRepository` query (a JOIN to `webhook_messages` for `workspace_id`) that isn't in the B/C checklist; the `DeliveryView` DTO is ready for it when that endpoint lands (Phase 4 dashboard territory).

### E. Tests

- [x] Unit: the retry math (`can_retry` at the boundaries), signature determinism (+ receiver-side HMAC verification), `DispatchEvent` fan-out with fake repos, the transition to `dead_letter`, `HttpxWebhookSender` via `httpx.MockTransport` (2xx/5xx/timeout/truncation)
- [x] Integration: the migrations apply (scratch DB, indexes verified), the idempotency UK race (session survives via SAVEPOINT), `get_active_by_event_type` (workspace-scoped JOIN), `get_pending_retries` (partial-index query + real two-connection SKIP LOCKED), retry scheduling; the worker's POST is covered by the MockTransport suite (the sender is the only HTTP-touching piece)
- [x] Integration (HTTP, `ASGITransport`): endpoint CRUD lifecycle, workspace scoping (404 anti-enumeration), validation → 422, dispatch fan-out → 202 + enqueue, idempotency hit → 200, endpoint-with-history delete → 409, auth required → 401

---

## Detailed flows

### Dispatch — `POST /events/send`

```
POST /events/send
  { "event_type": "order.created", "payload": {...}, "idempotency_key": "..." }
        │
        ▼
  Does the idempotency_key exist for this workspace?
    ├── Yes → return the existing message (no re-dispatch)  → 200
    └── No → save WebhookMessage
        │
        ▼
  Finds active endpoints that accept "order.created"
  (get_active_by_event_type → JOIN endpoint_subscriptions)
        │
        ▼
  For each endpoint:
    ├── Creates MessageDelivery(status=pending)
    ├── Signs the payload with HMAC-SHA256 (endpoint.secret)
    ├── Creates a Celery task
    └── Queue → Redis
              │
              ▼
        Celery Worker (ProcessDelivery)
          ├── begin_attempt()  (attempt_count += 1)
          ├── HTTP POST → endpoint.url  (httpx, with timeout)
          ├── Logs DeliveryAttempt (append-only: status, http code, latency)
          ├── Success (2xx) → MessageDelivery.mark_success(...)
          └── Failure → MessageDelivery.mark_failed(...)
                  │
                  ▼
            can_retry()?  (on MessageDelivery)
              ├── Yes → schedule_retry (exponential backoff → next_retry_at)
              └── No → mark_dead_letter()
```

### Retry poller — Celery Beat

The retries do **not** depend on Celery's `countdown`/`eta`; they live in the DB and are picked back up by a periodic scan. This makes the retries survive worker restarts and broker loss.

```
Celery Beat (every ~30s)
        │
        ▼
  ScanPendingRetries
        │
        ▼
  get_pending_retries(due_before = now)
    → SELECT ... WHERE status='pending' AND next_retry_at <= now
      FOR UPDATE SKIP LOCKED           (two workers don't grab the same row)
        │
        ▼
  For each MessageDelivery found → enqueue ProcessDelivery task
```

> **Why `FOR UPDATE SKIP LOCKED`:** with multiple workers or overlapping beat ticks, two processes may scan at the same time. `SKIP LOCKED` makes each one grab different rows without blocking — no duplicates, no lock contention.

### Delivery state machine

```mermaid
stateDiagram-v2
    [*] --> pending: DispatchEvent creates the delivery
    pending --> success: POST 2xx (mark_success)
    pending --> failed: POST non-2xx / timeout (mark_failed)
    failed --> pending: can_retry() → schedule_retry (next_retry_at)
    failed --> dead_letter: !can_retry() → mark_dead_letter
    success --> [*]
    dead_letter --> [*]
```

---

## Retry Strategy

| Retry after attempt | Delay | Total time |
|---|---|---|
| 1 | 1 minute | 1 min |
| 2 | 5 minutes | 6 min |
| 3 | 30 minutes | 36 min |
| 4 | 2 hours | 2h 36min |
| Final failure | `message_deliveries.status = dead_letter` | — |

> Dead-letter is not a separate queue — it is a status value on `message_deliveries` (erd.md §5). The existing `DeliveryStatus` enum (`pending / success / failed`) gets the `dead_letter` value added.

> **Semantics (clarified):** `MessageDelivery.can_retry()` returns `attempt_count <= len(RETRY_DELAYS_SECONDS)` — i.e. 1 initial attempt + 4 retries (5 attempts total), all the delays are used, and after the 5th failure `mark_dead_letter()`. (The old bug in `DeliveryAttempt.can_retry` that left the 7200s delay unreachable was fixed by the move to `MessageDelivery`.)

`RETRY_DELAYS_SECONDS = [60, 300, 1800, 7200]` lives in `message_delivery.py`. `schedule_retry` uses `RETRY_DELAYS_SECONDS[attempt_count - 1]`, so the last index `[3]=7200` is reached after the 4th attempt.

---

## Domain layer (existing contracts — reference)

These are already implemented; they are listed as a reference for the layers above them.

### Entities

- **`Endpoint`** (`entities/endpoint.py`) — VO `EndpointURL` (validates the http/https scheme), VO `EventType` (format `resource.action`), the `event_types` list, `failure_count`/`max_failure_count`, the behaviors `accepts_event/record_failure/record_success/activate/deactivate/ensure_active`.
- **`WebhookMessage`** (`entities/webhook_message.py`) — `workspace_id`, `event_type: EventType`, `payload: dict`, `idempotency_key: str | None`.
- **`MessageDelivery`** (`entities/message_delivery.py`) — the aggregate; see § *Retry Strategy* for the semantics.
- **`DeliveryAttempt`** (`entities/delivery_attempt.py`) — immutable log: `attempt_number`, `status`, `http_status_code`, `response_body`, `latency_ms`, `attempted_at`.

### Repository interfaces (ABC, `async`)

| Repo | Key methods |
|---|---|
| `EndpointRepository` | `save`, `get_by_id`, `get_by_workspace_id`, `get_active_by_event_type(workspace_id, event_type)`, `delete` |
| `WebhookMessageRepository` | `save`, `get_by_id`, `get_by_idempotency_key(workspace_id, key)` |
| `MessageDeliveryRepository` | `save`, `get_by_id`, `get_by_message_id`, `get_pending_retries(due_before)` |
| `DeliveryAttemptRepository` | `save`, `get_by_message_delivery_id` |

---

## Application layer

### Use cases

| Use case | Input → steps → output |
|---|---|
| `DispatchEvent` | `(workspace_id, event_type, payload, idempotency_key?)` → check idempotency → save message → `get_active_by_event_type` → for each endpoint create `MessageDelivery(pending)` + enqueue → return `DispatchEventOutput(message_id, delivery_ids)` |
| `RegisterEndpoint` | `(workspace_id, url, event_types, secret?)` → VO validation → save endpoint + subscriptions → `EndpointOutput` |
| `ListEndpoints` / `GetEndpoint` / `UpdateEndpoint` / `DeleteEndpoint` | Simple CRUD, scoped by `workspace_id` |
| `ProcessDelivery` | `(message_delivery_id)` → load delivery+message+endpoint → `begin_attempt` → sign → `WebhookSender.post(...)` → save `DeliveryAttempt` → `mark_success`/`mark_failed` → `schedule_retry`/`mark_dead_letter` → save |
| `ScanPendingRetries` | `()` → `get_pending_retries(now)` → for each one `TaskQueue.enqueue(delivery_id)` |

### Ports (interfaces in `application/ports/`, impls in `infrastructure/`)

| Port | Contract | Impl (infra) |
|---|---|---|
| `WebhookSender` | `async post(url, body: bytes, headers) -> SendResult(status_code, latency_ms, body_snippet)` | `HttpxWebhookSender` |
| `TaskQueue` | `async enqueue_delivery(message_delivery_id) -> None` (the adapter wraps Celery's sync `.delay()` — e.g. `asyncio.to_thread` — so a slow broker can't stall the API event loop) | `CeleryTaskQueue` |
| `SignatureService` *(a service, not I/O)* | `sign(body: bytes, secret: str, timestamp: int) -> str` (header value) | in `application/services/signature_service.py` (stdlib) |

> `SignatureService` can live as an **application service** (no I/O, stdlib) — just like `ApiKeyGenerator` in the domain. `WebhookSender`/`TaskQueue` are ports because they hide I/O and framework.

### DTOs (`application/dtos/`, dataclasses — not Pydantic)

`DispatchEventInput/Output`, `EndpointInput/Output`, `DeliveryView`. Pydantic stays in presentation (schemas).

---

## Infrastructure layer

### 1. SQLAlchemy models (in a single `models.py`)

Five new models, all in the same `models.py` (feedback: one file, not one-per-model), sharing `Base.metadata`:

| Model | Table | Column notes |
|---|---|---|
| `EndpointModel` | `endpoints` | `workspace_id` FK+index, `url`, `secret`, `is_active`, `failure_count`, `max_failure_count`, `created_at` — **no** `event_types` (it gets normalized) |
| `EndpointSubscriptionModel` | `endpoint_subscriptions` | `endpoint_id` FK, `event_type`; UK `(endpoint_id, event_type)` |
| `WebhookMessageModel` | `webhook_messages` | `workspace_id` FK+index, `event_type`, `payload` (JSONB), `idempotency_key`, `created_at`; partial UK `(workspace_id, idempotency_key)` |
| `MessageDeliveryModel` | `message_deliveries` | `webhook_message_id` FK, `endpoint_id` FK, `status`, `attempt_count`, `next_retry_at`, `completed_at`, `last_http_status`, `last_latency_ms`; UK `(webhook_message_id, endpoint_id)`; partial index `(status, next_retry_at)` |
| `DeliveryAttemptModel` | `delivery_attempts` | `message_delivery_id` FK, `attempt_number`, `status`, `http_status_code`, `response_body` (text), `latency_ms`, `attempted_at`; index `(message_delivery_id, attempt_number)` |

### 2. Alembic migration

One new revision **on top of** `f868eb41a423_auth_tables` (the current head). It creates the 5 tables + all the constraints/indexes below. The `create_table` ordering must respect the FKs (endpoints → endpoint_subscriptions; webhook_messages + endpoints → message_deliveries → delivery_attempts).

### 3. Mappers (domain ↔ ORM)

- **`event_types` ↔ `endpoint_subscriptions`**: during `save`, explode the list into rows; during reads, collect the rows into a list of `EventType`.
- **`DeliveryStatus` ↔ string**: StrEnum enum → string column (or the Postgres `Enum` type).
- **VO ↔ primitive**: `EndpointURL.value`, `EventType.value` ↔ string.

### 4. The SQLAlchemy repos

- `SqlAlchemyEndpointRepository.get_active_by_event_type` → `JOIN endpoint_subscriptions` where `event_type = ?` **and** `endpoints.workspace_id = ?` **and** `endpoints.is_active = true` (the workspace filter is what keeps the fan-out tenant-scoped).
- `SqlAlchemyWebhookMessageRepository.save` → catch the `IntegrityError` on the idempotency UK and return the existing message (backstop against the race).
- `SqlAlchemyMessageDeliveryRepository.get_pending_retries` → a query over the partial index, with `FOR UPDATE SKIP LOCKED`.

### 5. Adapters

- **`HttpxWebhookSender`** — `httpx.AsyncClient` with an explicit `timeout` (e.g. connect 5s / total 10s), `verify=True`, captures `status_code`, measures `latency_ms`, truncates the response body before logging.
- **Celery app** (`infrastructure/workers/`) — broker=Redis (`CELERY_BROKER_URL`), the `process_delivery` and `scan_pending_retries` tasks, a Beat schedule for the latter.
- **`CeleryTaskQueue`** — implements the `TaskQueue` port, `.delay(...)` on the task.

### 6. Docker Compose (additions)

Add the `worker` service (`celery -A ... worker`) and optionally `beat` (`celery -A ... beat`), both with `depends_on: [db (healthy), redis (healthy)]` and the same env as `app`. Postgres/Redis are reused.

### 7. Config (additions to `Settings`)

`CELERY_BROKER_URL`, `HTTP_CONNECT_TIMEOUT`, `HTTP_TOTAL_TIMEOUT`, `SIGNATURE_TOLERANCE_SECONDS`, `MAX_RESPONSE_BODY_BYTES`.

---

## Constraints & indexes (from erd.md §5)

| Type | Table | Rule |
|---|---|---|
| UK | `webhook_messages` | `(workspace_id, idempotency_key)` WHERE idempotency_key IS NOT NULL |
| UK | `message_deliveries` | `(webhook_message_id, endpoint_id)` |
| UK | `endpoint_subscriptions` | `(endpoint_id, event_type)` |
| Index | `message_deliveries` | `(status, next_retry_at)` WHERE status = 'pending' — the retries worker scans this |
| Index | `delivery_attempts` | `(message_delivery_id, attempt_number)` |
| Index | every workspace-scoped table | `(workspace_id)` |

---

## Presentation layer

### Routes

| Method | Route | Use case | Auth |
|---|---|---|---|
| POST | `/api/v1/endpoints` | `RegisterEndpoint` | workspace |
| GET | `/api/v1/endpoints` | `ListEndpoints` | workspace |
| GET | `/api/v1/endpoints/{id}` | `GetEndpoint` | workspace |
| PATCH | `/api/v1/endpoints/{id}` | `UpdateEndpoint` | workspace |
| DELETE | `/api/v1/endpoints/{id}` | `DeleteEndpoint` | workspace |
| POST | `/api/v1/events/send` | `DispatchEvent` | workspace |
| GET | `/api/v1/deliveries` *(optional)* | delivery listing | workspace |

### Schemas (Pydantic)

`EndpointCreate/EndpointResponse`, `EventSendRequest/EventSendResponse`, `DeliveryResponse`. Do not expose `secret` in responses after the initial creation.

### Wiring & exceptions

- Register `endpoints_router` and `webhooks_router` in `main.py` (`include_router` is currently **missing** for both).
- Error mapping (through the existing central handlers): `InvalidEventTypeError`/`InvalidEndpointURLError` → 422, non-existent endpoint → 404, idempotency hit → 200 with the existing message, inactive endpoint → 409/422 as appropriate.

---

## Signature scheme (HMAC-SHA256)

A scheme similar to Stripe/Svix, which also protects against replay via the timestamp.

**Header:**

```
X-Hookforge-Signature: t=<unix_ts>,v1=<hex_hmac_sha256>
```

**The signed content:** `f"{t}.{raw_body}"` — i.e. the timestamp, a dot, then the raw body (bytes), not the re-serialized dict. This binds the signature to the time and prevents replaying an old body.

**Verification (by the receiver):**

1. Extract `t` and `v1` from the header.
2. Recompute HMAC-SHA256 over `f"{t}.{body}"` with the shared secret.
3. Compare with `hmac.compare_digest` (constant-time).
4. Reject if `|now - t| > SIGNATURE_TOLERANCE_SECONDS` (e.g. 5 min) — replay protection.

---

## In-depth clarifications — design decisions

### A) Why an aggregate + log, not a single table

`delivery_attempts` stays **append-only** so you have full forensics (every HTTP status, latency, truncated body) without overwriting history. The queryable current state (status, how many retries remain, when the next retry is) lives in `message_deliveries`. This is the classic *event log vs read model* split at a small scale.

### B) Why the retry is DB-driven, not Celery-native

Celery's `countdown`/`eta` keeps the retry state **inside the broker** — it is lost if Redis gets flushed or the worker dies while waiting. By keeping `next_retry_at` in Postgres and re-enqueueing from a periodic scan, the retries are **durable, queryable, and observable** (you can ask "how many deliveries are in retry right now?"). The partial index `(status, next_retry_at) WHERE status='pending'` makes the scan cheap.

### C) At-least-once, not exactly-once

If the worker POSTs successfully but dies before committing `mark_success`, the delivery stays `pending` and will be retried → the receiver gets the same event twice. This is acceptable and industry standard; our contract with the consumer is **at-least-once**, and the consumer deduplicates via `webhook_message.id` (or via `idempotency_key`). Exactly-once would require a coordinated commit between HTTP and the DB — out of scope.

### D) The idempotency race

Two parallel requests with the same `idempotency_key`: both pass the app check (neither sees the other yet), both try to insert. The UK `(workspace_id, idempotency_key)` makes the second one get an `IntegrityError` → the repo catches it and returns the existing message. App check + UK = two layers: the first for the normal case, the second for correctness under concurrency.

### E) SSRF at endpoint registration

`Endpoint.url` goes into an outbound HTTP POST from our server. A malicious URL (`http://169.254.169.254/...`, `http://localhost`, private IPs) can be used for SSRF. In `RegisterEndpoint`/`UpdateEndpoint` block loopback, link-local, and private ranges (and re-resolve DNS at send time to avoid rebinding). The `EndpointURL` VO today validates only the scheme — this is the layer where the protection gets added.

### F) Truncating the response body

`delivery_attempts.response_body` can grow unchecked and hold sensitive data. Truncate it to `MAX_RESPONSE_BODY_BYTES` before logging.

---

## Security — notes

- **HMAC-SHA256** with `hmac.compare_digest` (constant-time), signed timestamp + replay tolerance (§ *Signature scheme*).
- **SSRF**: blocking private/loopback/link-local IPs at registration + DNS re-resolution at send time (§ E).
- **TLS**: `verify=True` always in httpx; do not disable it for "convenience".
- **The secret**: the `secret` column — consider at-rest encryption; never return it in GET responses.
- **Payload size**: set an inbound limit for `payload` on `POST /events/send`.
- **Truncation** of the response body before logging (§ F).

---

## Folder structure (Phase 3 additions)

```
src/
  application/
    dtos/               dispatch_dtos.py, endpoint_dtos.py
    ports/              webhook_sender.py, task_queue.py
    services/           signature_service.py            (placeholder → impl)
    use_cases/          dispatch_event.py, endpoint_use_cases.py, process_delivery.py
  infrastructure/
    database/
      models.py         (+ 5 new models — same file)
      repositories/     sqlalchemy_endpoint_repository.py,
                        sqlalchemy_webhook_message_repository.py,
                        sqlalchemy_message_delivery_repository.py,
                        sqlalchemy_delivery_attempt_repository.py,
                        mappers.py (+ new mappings)
    http/               httpx_webhook_sender.py
    workers/            celery_app.py, tasks.py, celery_task_queue.py
  presentation/
    api/v1/routers/     endpoints.py (impl), webhooks.py (impl)
    api/v1/schemas/     endpoint_schemas.py, webhook_schemas.py
alembic/versions/       <new_rev>_phase3_engine.py
docker/                 docker-compose.yml (+ worker/beat services)
```

---

## Testing plan

### Unit (no DB — fake repos/ports)

- `MessageDelivery`: `can_retry` at the boundaries (attempt_count 4 vs 5), `schedule_retry` uses the correct index, `mark_dead_letter` after the 5th attempt.
- `SignatureService`: determinism (same input → same header), changing the body changes the signature.
- `DispatchEvent`: the fan-out creates N deliveries for N endpoints; an idempotency hit creates no new deliveries.
- `ProcessDelivery`: success → `success` + `DeliveryAttempt`; failure → `failed` + `schedule_retry`; final failure → `dead_letter`.

### Integration (real DB + Redis, `httpx.AsyncClient`)

- The migrations apply cleanly; the constraints/indexes exist.
- The idempotency UK race (two parallel inserts → one message).
- `get_active_by_event_type` returns only active endpoints that accept the event (JOIN).
- `get_pending_retries` respects `next_retry_at <= now` and `SKIP LOCKED`.
- Worker POST against a local test server: 2xx → success; 5xx → failed + a scheduled retry.

---

## Dependencies

| Package | Status | Action |
|---|---|---|
| `celery` | ✔ in `[project.dependencies]` | Configuration/wiring only |
| `redis` | ✔ | Reused as the broker |
| `alembic`, `asyncpg`, `sqlalchemy` | ✔ | New migration + models/repos |
| `httpx` | ⚠ only in `dev` | **Promote it to a runtime dependency** (the worker uses it) |
| `hmac`, `hashlib`, `ipaddress` | stdlib | No installation |

> So Phase 3 typically **adds no new dependencies** — it only promotes `httpx` to runtime and configures what is already there.

---

## Out of scope (don't add these now)

- `endpoint_secret_versions` / secret rotation (erd.md §12 — the single `secret` column suffices for the MVP).
- `alert_rules`, `alert_notifications`, `replay_jobs`, `delivery_stats_daily` → **Phase 4**.
- WebSocket live stream / Redis pub/sub → **Phase 4**.
- Exactly-once delivery / coordinated commit → it stays at-least-once.
- Prometheus `/metrics`, `workspace_members`, audit logs → Phase 6.

---

## Recommended implementation order

1. **Models + migration** — the 5 tables in `models.py`, an Alembic revision, apply it.
2. **Mappers + SQLAlchemy repos** — start with `Endpoint` (+ subscriptions) and `WebhookMessage` (idempotency).
3. **`SignatureService`** — stdlib, testable in isolation.
4. **Ports + adapters** — `WebhookSender`/`HttpxWebhookSender`, then `TaskQueue`/Celery.
5. **The use cases** — `RegisterEndpoint` → `DispatchEvent` → `ProcessDelivery` → `ScanPendingRetries`.
6. **Celery app + Beat** — the tasks and the scan scheduling.
7. **Presentation** — routers + schemas + wiring in `main.py`.
8. **Docker Compose** — the `worker`/`beat` service.
9. **Tests** — unit in parallel with every step; integration at the end.

---

## What we learn

- Alembic migrations (a revision on top of an existing head, FK ordering)
- Background job processing (Celery + Redis)
- HMAC-SHA256 cryptographic signing (+ replay protection with a timestamp)
- Exponential backoff patterns (DB-driven vs broker-driven retry)
- Dead-letter pattern (as a status in `message_deliveries`, not a separate queue)
- Async HTTP client (httpx) with timeout & TLS verify
- Docker Compose orchestration (adding a worker)
- Idempotency keys — event deduplication (app check + UK backstop)
- Aggregate vs log modeling: `message_deliveries` + `delivery_attempts`
- At-least-once semantics & `FOR UPDATE SKIP LOCKED`
- Hexagonal ports (`WebhookSender`, `TaskQueue`) to keep the application framework-free
- SSRF as a risk of outbound webhooks and how to defend against it
