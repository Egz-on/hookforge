# Proposal: trip the endpoint circuit breaker on sustained failure, and pause instead of dead-lettering

> **Product Owner decision (2026-11-17): Option A** — sustained-failure trip + paused backlog.
> Gate S is still closed until the PO records the approval below.

## Why

Today five consecutive failed attempts — across any of an endpoint's deliveries — deactivate the
endpoint, and every pending delivery for it is then dead-lettered without an attempt
(`openspec/specs/webhook-delivery/spec.md`, "Endpoint circuit breaker"). A receiver that is down
for a one-minute deploy while five events arrive is disabled within seconds, and its whole backlog
skips the 2.5-hour retry schedule and needs manual replay. The breaker defeats the retry policy it
was meant to protect. Story 2 of the Delivery Resilience epic.

## What Changes (option A — chosen by the Product Owner on 2026-11-17)

- The breaker trips only on **sustained** failure, evaluated on a failed attempt: at least
  `max_failure_count` consecutive failed attempts (default 5) in a streak that opened at least the
  failure window ago (default 24 h). A short outage no longer disables the endpoint.
- While an endpoint is inactive — tripped or deactivated by an admin — its pending deliveries are
  **paused** (kept pending, no attempt, retry budget and deadlines untouched) instead of
  dead-lettered; re-activation (admin/owner or API key, as today) resumes them via the scan.
- Breaker state changes become atomic and endpoint edits no longer overwrite breaker state.
- Adds `endpoints.failing_since` (nullable streak start) — a schema change (Gate G-MIG).
- Rollout requires stopping all old workers before new ones start (no mixed versions).
- Deliveries can still exhaust their ~2.6–3.12 h retry span before a 24 h window trips the breaker;
  see design "Window and retry span".

Out of scope: per-endpoint configurable thresholds in the API, notifications on trip (alerting
already exists), automatic re-activation probes, a new delivery status.

## Decisions

| Option | Trip rule | Backlog when tripped | Migration |
|---|---|---|---|
| **A — chosen (PO, 2026-11-17)** | ≥ 5 consecutive failures **and** a failure streak that opened ≥ 24 h ago | paused, resumes on re-activation | yes (1 nullable column) |
| B — not chosen | ≥ 50 consecutive failures | paused | no |
| C — not chosen | keep today's rule | dead-lettered (today) | no |

Specified with the recommended defaults that came with option A; the PO confirms or changes them
when recording Gate S:
- Failure window: **24 hours** (`CircuitBreaker.FAILURE_WINDOW`) — the independent review showed
  this window is longer than a delivery's retry span; a 2 h window would protect more backlog in
  long outages (trade-off in design.md). The PO chooses at Gate S.
- Deliveries already dead-lettered by the old rule are **not** resumed on re-activation; they stay
  replayable manually.

## Capabilities

### New Capabilities
<!-- none -->

### Modified Capabilities
- `webhook-delivery`: "Endpoint circuit breaker" trips on sustained failure and pauses the backlog.

## Impact

Domain `Endpoint` and its repository (atomic updates), `EndpointUseCases` (PATCH path),
`ProcessDelivery` (paused path), worker observability, the retry scan query, model + Alembic
revision, mappers, dashboard copy and delivery detail, docs and tests. Operational: fewer manual
replays after receiver outages; a deploy must not run old and new workers together.

## Approval
- Status: PROPOSED
- Approved-by:
- Date:
