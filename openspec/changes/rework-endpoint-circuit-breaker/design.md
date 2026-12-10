# Design

## Context

- `Endpoint.failure_count` / `max_failure_count` (default 5): `domain/entities/endpoint.py`.
  `activate()` resets the count; `deactivate()` does not.
- `SqlAlchemyEndpointRepository.record_delivery_failure` increments and trips in one UPDATE keyed
  by endpoint id; `reset_failure_count` clears it, but `ProcessDelivery` calls it only when its
  snapshot showed a non-zero count (`process_delivery.py:177`), and `save()` merges the whole
  aggregate (repository `:36`), so a user PATCH can write a stale count back.
- `ProcessDelivery` dead-letters deliveries of an inactive endpoint (`INACTIVE_ENDPOINT_ERROR`),
  which `observability/worker.py` uses to skip latency samples.
- `get_pending_retries` uses `FOR UPDATE SKIP LOCKED` with no `OF` clause (repository `:87`).
- Endpoint updates require `admin` for humans; API keys keep their data-plane capability
  (`routers/endpoints.py:32`). Deleting an endpoint with delivery history is refused (409).
- Each delivery's retries span about 2.6 h of base delays (≤ 3.12 h with jitter).

## Goals / Non-Goals

**Goals:** short outages never disable an endpoint; a disabled endpoint never loses its backlog;
race-free state; safe rollout and rollback.
**Non-Goals:** health probes, API-configurable thresholds, a new delivery status, alert changes.

## Decisions

1. **Schema:** `endpoints.failing_since TIMESTAMPTZ NULL` (UTC, database clock `now()`).
2. **Atomic statements** (all keyed by endpoint id from the delivery row or by the owned endpoint):
   - failure: `failure_count += 1`, `failing_since = COALESCE(failing_since, now())`,
     `is_active = false` only when `failure_count + 1 >= max AND failing_since <= now() - window`;
   - success: unconditional `UPDATE … SET failure_count = 0, failing_since = NULL
     WHERE failure_count <> 0 OR failing_since IS NOT NULL` (no snapshot check);
   - deactivate / re-activate: targeted UPDATEs; re-activation also clears the streak;
   - other PATCH fields: written with a targeted UPDATE that never touches breaker columns
     (replaces the aggregate merge for this path).
   Every statement is scoped by endpoint id **and** `workspace_id` (AGENTS.md §4): the worker passes
   the workspace of the endpoint it loaded; user-facing paths keep `_get_owned` (404 for foreign ids).
   A success never sets `is_active`; deactivation wins over concurrent outcomes.
   **Authorization point:** an attempt is authorized when the worker reads its endpoint as active
   inside the delivery's `SELECT … FOR UPDATE` transaction. A deactivation committed before that
   read prevents the request (delivery paused); one committed after it lets that single request
   proceed and record its outcome. Deactivation does not abort an in-flight HTTP request.
3. **Paused deliveries** stay `pending` with `next_retry_at`, `attempt_count` and `claimed_until`
   untouched. `ProcessDelivery` on an inactive endpoint returns without an attempt, metric or
   live-stream event (`INACTIVE_ENDPOINT_ERROR` is retired with its metric special case).
4. **Scan:** `get_pending_retries` excludes deliveries whose endpoint is inactive (`EXISTS` on
   `endpoints.is_active`) and locks delivery rows only (`FOR UPDATE OF message_deliveries SKIP
   LOCKED`) so endpoint rows are never locked by the scanner. Re-activation therefore needs no
   per-delivery write: the next scans enqueue due rows in their normal order and batch size.
5. **Window constant:** `CircuitBreaker.FAILURE_WINDOW` in `domain/common/constants.py`.
6. Alternative rejected: a separate `paused` status (enum migration, analytics/API/dashboard churn).

## Window and retry span (product consequence)

The breaker is evaluated only when an attempt fails. Each delivery's retries span about 2.6 h of
scheduled delays (≤ 3.12 h with jitter) plus any execution delay (scan ticks, worker backlog).
When a qualifying failure occurs, the breaker pauses the deliveries **still pending at that moment**;
deliveries that already used their last attempt are dead-lettered as today (replayable). So:
- outages shorter than the retry span are absorbed by retries and never trip a 24 h breaker;
- with a 24 h window, deliveries of an outage longer than their retry span are dead-lettered by
  exhaustion before the breaker can trip, and outages beyond 24 h still lose the earliest ones;
- a shorter window (for example 2 h) pauses more of a long outage's backlog, but it can first
  qualify on a delivery's fifth, terminal attempt, so that delivery is still dead-lettered.
**The PO chooses the window at Gate S.**

## Security

No new API surface or input. RBAC unchanged (re-activation stays `admin`+ / API key). SSRF, signing
and tenancy unchanged; user-facing paths stay workspace-scoped.

## Data and migrations

One Alembic revision on the current head adding the nullable column; no backfill (open streaks start
their window at the next failure). `downgrade()` drops it. `hookforge-migration` + Gate G-MIG.

## Rollout and rollback

Old code dead-letters paused backlogs, cannot clear `failing_since` and merges stale breaker
columns on PATCH, so **no mixed versions**:
1. `alembic upgrade head` (additive; old code ignores the column);
2. stop **all** old API processes, workers and Beat (drain in-flight requests and tasks), then
   start the new API, workers and Beat together;
3. verify with the integration suite's existing-row tests (active, inactive, mid-streak rows).
Rollback: stop all new processes, deploy the previous image, then `downgrade`. Deliveries paused at
rollback time are dead-lettered by the old code on their next run (release note).

## Observability, UI and docs

- Dashboard (acceptance in tasks 3.5; the dashboard is not yet an OpenSpec capability):
  `features/endpoints/components/endpoint-list.tsx` must stop announcing "disabled after N
  failures", and `features/deliveries/components/delivery-detail.tsx` must show "paused — endpoint
  inactive" instead of an upcoming retry for pending deliveries of an inactive endpoint.
- Metrics/alerts: pauses create no attempt, failure metric or terminal event; existing
  attempt-based alerts are not a breaker-trip notification (out of scope, documented).
- Docs: retry/breaker sections in `docs/` and `frontend/content/docs/`.
- No API contract change unless the dashboard needs `failing_since` (then regenerate contracts).

## Test plan

Unit (fake clock): window boundary inclusive, legacy NULL streak, evaluation only on failure,
success clears without a snapshot, paused path emits nothing. Integration (two sessions, real
Postgres): concurrent success/failure, PATCH vs breaker update, scan never locks endpoint rows,
paused-heavy backlog (> 500 rows) with re-activation, lost and duplicate tasks, query plan for the
scan, migration upgrade/downgrade/upgrade, existing-row compatibility. Frontend: copy and paused
state in Vitest.
