---
tracker_id: ""
id: 1
type: epic
title: "Retries are spread and short outages lose nothing"
parent: initiative-delivery-reliability
covers: ["R1", "R2"]
sources: ["openspec/changes/add-delivery-retry-jitter/proposal.md", "openspec/changes/rework-endpoint-circuit-breaker/proposal.md"]
companions: ["openspec/changes/add-delivery-retry-jitter/design.md", "openspec/changes/rework-endpoint-circuit-breaker/design.md"]
after: []
refined: true
risk: medium
---

# Retries are spread and short outages lose nothing

## Description

Pilot epic for the Hookforge AI engineering workflow (BMAD → OpenSpec → hookforge-* skills →
independent review → PO gates). Story 1 (retry jitter) is small and migration-free and smoke-tests
the pipeline; story 2 (circuit breaker) needs a Product Owner decision and a migration.

## Outcome

Receivers that recover from an outage get a smooth trickle of retries and their backlog, without
operator replay.

## Requirements

Pointers only — the requirement text is in OpenSpec.

- R1 (parent R1): `openspec/changes/rework-endpoint-circuit-breaker` — all scenarios pass.
- R2 (parent R2): `openspec/changes/add-delivery-retry-jitter` — all scenarios pass.

## Constraints

- Gate S per change before any production code; G-MIG for story 2's migration.
- No change to the delivery envelope, signature, SSRF guard or tenancy.

## Done when

- Story 1 merged and archived; story 2 decided, merged and archived.
- `task validate:all` green; Codex review approved each PR.

## Boundaries

- Must not change: retry count (1 + 4), dead-lettering after retries are exhausted, replay rules.

## References

- parent — docs/planning/initiative-delivery-reliability/initiative-delivery-reliability.md, section Requirements
- spec — openspec/specs/webhook-delivery/spec.md
