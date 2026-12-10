# Tasks

## 0. Decision

- [x] 0.1 Product Owner chose option A (2026-11-17); change updated and re-validated (`task spec:validate`)
- [x] 0.2 Independent Codex review (2026-11-17): changes requested; findings verified and addressed in two revisions; the third (confirmation) review's outcome is recorded in the PR
- [ ] 0.3 Product Owner chooses the failure window (24 h specified; see design "Window and retry span"), confirms no resumption of old dead-letters, and records Gate S

## 1. Tests first

- [ ] 1.1 Domain streak/window rules with a fake clock (inclusive boundary, legacy NULL, evaluated only on failure) — `tests/unit/test_entities.py`
- [ ] 1.2 Paused path: no attempt, metric or live event; success clears without a snapshot — `tests/unit/test_process_delivery.py`, `tests/unit/test_observability.py`
- [ ] 1.3 Integration: concurrent success/failure, deactivation vs concurrent outcome, deactivation committed before vs after the authorization read (two sessions with a controlled interleaving), PATCH vs breaker, workspace-scoped updates (cross-workspace no-op), scan locks delivery rows only, > 500 paused rows + re-activation, re-activation with unexpired leases and future deadlines, lost/duplicate tasks, resumed delivery keeps its ids, replay to an inactive endpoint stays paused, existing-row compatibility — `tests/integration/test_webhook_repositories.py`, `tests/integration/test_phase4_api.py`
- [ ] 1.4 RBAC: member/viewer 403, foreign 404 on re-activation — `tests/integration/test_phase6_security.py`

## 2. Schema (hookforge-migration, Gate G-MIG)

- [ ] 2.1 Model + mapper: `endpoints.failing_since` — `src/infrastructure/database/models.py`, `repositories/mappers.py`
- [ ] 2.2 Alembic revision on the current head with reversible `downgrade()`; upgrade/downgrade/upgrade in `task validate:integration`

## 3. Implementation

- [ ] 3.1 `CircuitBreaker.FAILURE_WINDOW`; streak rules — `src/domain/common/constants.py`, `src/domain/entities/endpoint.py`
- [ ] 3.2 Atomic failure/success/deactivate/re-activate UPDATEs; PATCH no longer merges breaker columns — `sqlalchemy_endpoint_repository.py`, `endpoint_use_cases.py`
- [ ] 3.3 Paused path in `ProcessDelivery`; retire `INACTIVE_ENDPOINT_ERROR` special case — `process_delivery.py`, `observability/worker.py`
- [ ] 3.4 Scan excludes inactive endpoints, `FOR UPDATE OF message_deliveries SKIP LOCKED`; record the query plan in the PR — `sqlalchemy_message_delivery_repository.py`
- [ ] 3.5 Dashboard — acceptance: the endpoint list no longer says an endpoint is disabled after N failures; a pending delivery of an inactive endpoint shows "paused — endpoint inactive" and no retry countdown; Vitest covers both — `frontend/features/endpoints/components/endpoint-list.tsx`, `frontend/features/deliveries/components/delivery-detail.tsx` (`task validate:frontend`)
- [ ] 3.6 Docs and release note — upgrade order (migrate, stop all old API/workers/Beat, start new) and rollback note in `docs/self-hosting.md` and `docs/deployment-ubuntu.md`; production tooling itself is unchanged (Gate G-PROD)

## 4. Validation and handoff

- [ ] 4.1 `task validate:all` (hookforge-validate)
- [ ] 4.2 Scenario → test map; independent Codex review (hookforge-review); G-MIG + Gate M requested from the PO
