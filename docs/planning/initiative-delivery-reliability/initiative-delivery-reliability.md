---
tracker_id: ""
id: 1
type: initiative
title: "Webhook delivery stays reliable through receiver outages"
sources: ["docs/system_design.md", "openspec/specs/webhook-delivery/spec.md"]
companions: []
after: []
risk: medium
---

# Webhook delivery stays reliable through receiver outages

## Description

Receivers go down for deploys and incidents. Today a short outage can disable an endpoint and
dead-letter its whole backlog, and recovering receivers are hit by synchronized retry bursts
(found in the Stage A audit, 2026-11-16; current behaviour in `openspec/specs/webhook-delivery`).
This initiative makes the delivery engine absorb ordinary outages without manual replay.

## Outcome

Integrators keep receiving every event after a short outage without operator action, measured by
no endpoint deactivations or dead-letters caused by outages shorter than the retry window.

## Requirements

Requirements live in OpenSpec (AGENTS.md §2); these lines only point at them.

- R1 (openspec `rework-endpoint-circuit-breaker`): every scenario of the change passes.
- R2 (openspec `add-delivery-retry-jitter`): every scenario of the change passes.

## Constraints

- At-least-once semantics, signing, tenancy and SSRF behaviour unchanged (`openspec/specs/*`).
- Any schema change follows `hookforge-migration` and Gate G-MIG.

## Done when

- Both OpenSpec changes are approved (Gate S), implemented, merged (Gate M) and archived.
- `task validate:all` green on `main` after the merges.
- Retrospective accepted by the Product Owner.

## Boundaries

- Not: per-endpoint retry configuration, health probes, alerting changes.
- Touch point: delivery engine (`src/domain`, `src/application/use_cases/process_delivery.py`, endpoint repository) — owner: epic-delivery-resilience

## References

- spec — openspec/specs/webhook-delivery/spec.md, Requirements "Durable retry schedule" and "Endpoint circuit breaker"
