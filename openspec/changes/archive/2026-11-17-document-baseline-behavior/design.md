# Design

## Context

Brownfield adoption of OpenSpec. The behaviour below was read from `origin/main` (023dd9f) during the Stage A audit and M7 setup; each requirement names its implementing module. No implementation changes.

## Goals / Non-Goals

**Goals:** make the three most safety-critical capabilities specifiable as deltas; give reviewers a contract to check changes against.

**Non-Goals:** analytics, alerting, audit logs, dashboard, SDK APIs (later baselines); behaviour of the unmerged Stage A remediation (its PR adds its own delta).

## Decisions

- Record current behaviour faithfully, including behaviour we intend to change (the circuit breaker, the jitter-free retry schedule), so the Delivery Resilience changes are explicit MODIFIED deltas.
- One capability per safety domain (delivery, tenancy/authz, egress) rather than per module.

## Security

Specs restate existing protections (SSRF policy, pinning, tenancy 404s, JWT-only actions) so a future change cannot weaken them silently: reviewers flag any delta that removes or loosens these scenarios.

## Data and migrations

None.

## Rollout and rollback

Documentation only; rollback is reverting the `openspec/specs/` files.

## Test plan

Existing tests already cover these scenarios (e.g. `tests/unit/test_process_delivery.py`, `tests/unit/test_ssrf_policy.py`, `tests/unit/test_webhook_url_guard.py`, `tests/unit/test_httpx_webhook_sender.py`, `tests/integration/test_phase6_security.py`); a scenario-to-test map is a follow-up task for the retrospective of the first epic.
