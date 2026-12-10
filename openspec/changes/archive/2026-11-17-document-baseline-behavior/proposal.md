# Proposal: document the current (baseline) behaviour

## Why

Hookforge was built before OpenSpec was adopted, so its behaviour lived only in code and in
historical phase plans (`docs/faza*.md`). OpenSpec becomes the single source of truth for
functional behaviour; before any change can be specified as a delta, the current behaviour of the
most critical capabilities must exist as specs. This change records behaviour **as implemented**
on `origin/main` (023dd9f, 2026-11-13) — it proposes no behaviour change.

## What Changes

- Adds three capability specs describing current, verified behaviour:
  - `webhook-delivery` — dispatch, idempotency, at-least-once delivery, signing, retries,
    dead-lettering, circuit breaker, replay.
  - `tenancy-authz` — authentication methods, workspace isolation, roles, API-key limits,
    rate limiting.
  - `egress-security` — destination validation (SSRF), connection pinning, redirect and
    response-handling limits.
- No code, schema or API change.

Out of scope: behaviour from the unmerged Stage A security remediation (alert recipient
allow-list, workspace quotas, workspace write rate limit). Those land with their own delta when
that PR is merged. Analytics, alerting, audit logs and the dashboard are specified later.

## Capabilities

### New Capabilities
- `webhook-delivery`: how an accepted event becomes signed, retried, dead-lettered or replayed deliveries.
- `tenancy-authz`: who can call what, and how workspaces are isolated.
- `egress-security`: which network destinations deliveries may reach and how responses are handled.

### Modified Capabilities
<!-- none: baseline -->

## Impact

Documentation only (`openspec/specs/`). Future changes to these areas must ship OpenSpec deltas.

## Approval
- Status: PROPOSED
- Approved-by:
- Date:
