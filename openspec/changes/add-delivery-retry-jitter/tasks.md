# Tasks

## 0. Decision

- [x] 0.1 Product Owner chose a 20 % jitter ratio (2026-11-17)
- [x] 0.2 Product Owner confirmed a code constant, not a setting (2026-11-17)
- [x] 0.4 Independent Codex review (2026-11-17): approve; P2 clarification applied
- [ ] 0.3 Product Owner records Gate S in proposal.md

## 1. Tests first

- [ ] 1.1 Add bound tests for each attempt (stubbed random at 0.0 and 1.0) and the spread test — `tests/unit/test_entities.py` — `task validate:backend` fails before 2.x
- [ ] 1.2 Assert `ProcessDelivery` schedules within the window on a failed attempt — `tests/unit/test_process_delivery.py`
- [ ] 1.3 Update the existing exact-delay assertions to the jitter window: `tests/unit/test_entities.py` (`test_schedule_retry_uses_the_delay_for_the_attempt`), `tests/unit/test_process_delivery.py` (the ±5 s retry-time check)
- [ ] 1.4 Stale/duplicate task before the deadline leaves the stored deadline unchanged — `tests/unit/test_process_delivery.py`
- [ ] 1.5 Scan phase and persistence: with a fixed clock, the scan enqueues a delivery only on the first tick at or after its stored deadline; the deadline survives a worker restart (re-read from the database) and a rollback (a stored jittered deadline is honoured by the unchanged `ScanPendingRetries` query, since the schema does not change) — `tests/unit/test_process_delivery.py` (`ScanPendingRetries`), `tests/integration/test_webhook_repositories.py`

## 2. Implementation

- [ ] 2.1 Add `RetryPolicy.JITTER_RATIO` — `src/domain/common/constants.py`
- [ ] 2.2 Apply bounded positive jitter in `MessageDelivery.schedule_retry` with an injectable random source — `src/domain/entities/message_delivery.py`
- [ ] 2.3 Update any user-facing docs that state exact retry times (`docs/`, `frontend/content/docs/`)

## 3. Validation and handoff

- [ ] 3.1 `task validate:backend` and `task validate:integration` pass (hookforge-validate)
- [ ] 3.2 Scenario → test map in the handoff; independent review by Codex (hookforge-review)
