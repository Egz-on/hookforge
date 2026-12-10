# Proposal: add positive jitter to the delivery retry schedule

> **Product Owner decisions (2026-11-17): jitter ratio 20 %, as a code constant.**
> Gate S is still closed until the PO records the approval below.

## Why

Retry times are deterministic (failure time + 60 s / 300 s / 1800 s / 7200 s). When a receiver has
an outage, every delivery that failed during it is rescheduled in lock-step, and the 30-second
scan releases them in bursts exactly when the receiver is recovering. Spreading retries is the
standard mitigation for this thundering-herd effect. Story 1 of the Delivery Resilience epic
(`docs/planning/initiative-delivery-reliability/tickets/epic-delivery-resilience/`).

## What Changes

- Each scheduled retry gets a random **positive** jitter of up to 20 % of its base delay
  (60 s → 60–72 s, …, 7200 s → 7200–8640 s). A retry never happens earlier than today.
- The number of attempts (1 + 4 retries) and dead-lettering are unchanged.
- No API, schema or configuration change.

Out of scope: the circuit breaker (separate change `rework-endpoint-circuit-breaker`), per-endpoint
retry policies, configurable schedules in production.

## Decisions

1. **Jitter ratio: 20 %** — chosen by the Product Owner on 2026-11-17 ("Keep 20%"). Keeps the
   documented minimum delays and spreads a 2-hour retry over 24 minutes. (10 % and 50 % not chosen.)
2. **Constant, not a setting** — confirmed by the Product Owner on 2026-11-17 ("fixed at 20% as a
   code constant"). The schedule is already locked outside `ENVIRONMENT=test`.

## Capabilities

### New Capabilities
<!-- none -->

### Modified Capabilities
- `webhook-delivery`: "Durable retry schedule" gains bounded positive jitter.

## Impact

`src/domain/entities/message_delivery.py` (`schedule_retry`), `src/domain/common/constants.py`,
unit tests. Receivers see retries spread over a window instead of synchronized bursts. Docs that
quote exact retry times gain "plus up to 20 %".

## Approval
- Status: PROPOSED
- Approved-by:
- Date:
