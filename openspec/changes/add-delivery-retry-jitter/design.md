# Design

## Context

`MessageDelivery.schedule_retry(delays)` sets `next_retry_at = now + delays[attempt_count - 1]`
(`src/domain/entities/message_delivery.py`). `ProcessDelivery` calls it after a failed attempt;
`ScanPendingRetries` re-enqueues rows whose `next_retry_at` is due. The schedule may only be
overridden when `ENVIRONMENT=test` (settings validator).

## Goals / Non-Goals

**Goals:** bounded, positive, testable jitter; no change to attempt count, ordering of states, or storage.
**Non-Goals:** exponential formulas, per-endpoint policies, a production setting.

## Decisions

- Jitter is a domain rule: `RetryPolicy.JITTER_RATIO = 0.2` in `domain/common/constants.py`;
  `schedule_retry` takes an injectable `random: Callable[[], float] = random.random` so tests are
  deterministic. Delay = base + base × ratio × random(). `random` (not `secrets`) is adequate:
  the value is not security-sensitive.
- Positive-only ("never earlier") keeps the published minimum delays true for receivers.
- Alternative rejected: full jitter (0..base) — can retry almost immediately, defeating backoff.
- Jitter spreads the stored deadlines; the 30 s scan tick then quantizes when requests are sent.
  The first retry's 0–12 s jitter can fall inside one tick, so the real spreading comes from the
  300 s+ retries. Ordering across deliveries is not guaranteed (it never was).

## Security

No impact on signing, SSRF or tenancy. Jitter is not used for any security decision.

## Data and migrations

None. `next_retry_at` already stores an arbitrary timestamp.

## Rollout and rollback

Takes effect for retries scheduled after deploy; in-flight `next_retry_at` values are unchanged.
Rollback: revert the commit; already-jittered rows simply run at their stored time.

## Test plan

Unit (`tests/unit/test_entities.py`, `tests/unit/test_process_delivery.py`): min/max bounds per
attempt with a stubbed random source; spread with a seeded source; exhaustion unchanged.
Existing integration tests must stay green (`task validate:integration`).
