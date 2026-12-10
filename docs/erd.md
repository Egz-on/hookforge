# Hookforge — Entity Relationship Model

> Single reference for Hookforge data models: product schema (Phases 2–6), deployment and
> business models (OSS, Hookforge Cloud SaaS, licensed self-hosted), and commercial tracking
> semantics. Synthesizes domain entities in `src/domain/entities/` and planned future tables.
>
> **Read as a map:** Sections 1–3 cover deployment and billing; 4–5 cover the product ERD;
> 6–7 cover optional commercial layers; 8–12 cover rollout, design deltas, and AWS architecture.

---

## Table of contents

1. [Purpose & scope](#1-purpose--scope)
2. [Deployment & business models](#2-deployment--business-models)
3. [Commercial tracking semantics](#3-commercial-tracking-semantics)
4. [Product ERD — current model](#4-product-erd--current-model)
5. [Product ERD — full future state (Phases 2–6)](#5-product-erd--full-future-state-phases-26)
6. [Hookforge Cloud ERD extension (Phase 7+)](#6-hookforge-cloud-erd-extension-phase-7)
7. [Control plane ERD (licensed self-hosted)](#7-control-plane-erd-licensed-self-hosted)
8. [Phased rollout](#8-phased-rollout)
9. [Design recommendations & migration notes](#9-design-recommendations--migration-notes)
10. [Tenancy decision record](#10-tenancy-decision-record)
11. [AWS reference architectures](#11-aws-reference-architectures)
12. [Open questions](#12-open-questions)

---

## 1. Purpose & scope

This document answers three questions:

1. **What tables does Hookforge need?** — product schema for webhook delivery, auth, and observability.
2. **Where does data live?** — depends on deployment model (customer AWS vs your AWS).
3. **How do we track billable / active customers?** — only when you operate SaaS or a license control plane.

The ERD in this repo is **not a central registry** of tenant deployments. It describes the **product schema** that each Hookforge installation runs locally. Commercial tracking requires **additional tables** in **your** account (Hookforge Cloud or control plane).

Related docs: [system_design.md](system_design.md), [overview.md](overview.md).

---

## 2. Deployment & business models

Hookforge is one codebase with **three ways to run it**. Each model uses a different subset of the schemas in this document.

```mermaid
flowchart LR
    subgraph models [DeploymentModels]
        OSS[HookforgeOSSSelfHosted]
        Cloud[HookforgeCloudSaaS]
        License[LicensedSelfHosted]
    end
    OSS -->|customerAWS| CustomerDB[(CustomerDB)]
    Cloud -->|yourAWS| YourDB[(YourMultiTenantDB)]
    License -->|customerAWS| CustomerDB2[(CustomerDB)]
    License -->|yourAWS| ControlPlaneDB[(ControlPlaneDB)]
```

| Model | Who hosts | Who pays infra | Who you bill | Central tracking in your account |
|---|---|---|---|---|
| **OSS self-hosted** | Customer | Customer (AWS/VPS) | Nobody (MIT) | None — ERD is documentation only |
| **Hookforge Cloud SaaS** | You | You | Customer (subscription) | Full — customers, plans, usage, workspaces |
| **Licensed self-hosted** | Customer | Customer (AWS) | Customer (license) | Partial — installs, licenses, heartbeats only |

### OSS self-hosted (primary today)

```
Creator (you)                    Customer (tenant)
─────────────                    ─────────────────
GitHub: code + docs/erd.md  →    Clones repo
No access to their DB       →    Deploys to their AWS
No billing relationship     →    Pays AWS directly
```

| Question | Answer |
|---|---|
| Do we keep tenant data in our AWS? | **No** |
| Do we track billable / active installs? | **No** (unless opt-in telemetry is added later) |
| What is the ERD for? | Schema reference — same structure in every self-hosted database |
| What are "our accounts"? | Only deployments **you** operate (demo, internal dev) — manual, not in product schema |

### Hookforge Cloud SaaS (optional future)

You host **one** shared deployment in **your** AWS. Many customers share a single PostgreSQL database, isolated by `workspace_id` (and optionally Postgres RLS). Customers pay **you** via Stripe, not AWS directly.

See [Section 6](#6-hookforge-cloud-erd-extension-phase-7) for the commercial ERD extension.

### Licensed self-hosted + control plane (optional hybrid)

Customer runs the full product in **their** AWS but pays **you** for an Enterprise license. Webhook payloads stay in their database. Your account runs a small **control plane** for licenses and install heartbeats only.

See [Section 7](#7-control-plane-erd-licensed-self-hosted).

### What you track vs what customers own

| Data | OSS self-hosted | Hookforge Cloud | Licensed self-hosted |
|---|---|---|---|
| Users, workspaces, API keys | Customer DB | Your DB | Customer DB |
| Webhook payloads & delivery logs | Customer DB | Your DB | Customer DB |
| Subscriptions & invoices | — | Your DB (Stripe) | Your control plane DB |
| Install heartbeats | — | — | Your control plane DB |
| ERD in repo (`docs/erd.md`) | Reference doc | Reference doc | Reference doc |

---

## 3. Commercial tracking semantics

These terms apply differently depending on deployment model.

| Term | Product sense (in-app) | Commercial sense (your business) |
|---|---|---|
| **Active user** | `users.is_active = true` | N/A unless SaaS |
| **Active workspace** | Recent API usage or deliveries in last N days | Workspace tied to paying `billing_account` |
| **Billable** | Not applicable in OSS | Stripe subscription `active` / `trialing`, or valid license |
| **Internal / ours** | Tagged workspace or `billing_accounts.is_internal = true` | Demo, dogfood, team sandboxes — **not invoiced** |
| **Churned** | User deactivated | Subscription `canceled` + no usage for 30 days |
| **At risk** | Endpoint disabled after failures | Subscription `past_due` |

### Tracking by deployment model

| Question | OSS | Hookforge Cloud | Licensed self-hosted |
|---|---|---|---|
| Which accounts are ours? | Manual (deployments you operate) | `billing_accounts.is_internal = true` | `customers.is_internal = true` |
| Which are billable? | N/A | `subscriptions.status IN ('active', 'trialing')` | `licenses.status = 'active'` and not expired |
| Which are product-active? | Unknown (no central view) | Recent `usage_records` or `message_deliveries` | `installations.last_seen_at` within 24h |
| Where is this stored? | Nowhere | Your multi-tenant product DB + Stripe | Your control plane DB |

### Hookforge Cloud — query cheat sheet

| Flag / query | Meaning |
|---|---|
| `billing_accounts.is_internal = true` | **Our accounts** — demo, sandboxes; exclude from revenue |
| `subscriptions.status IN ('active', 'trialing')` | **Billable** |
| `subscriptions.status = 'past_due'` | At risk — grace period |
| `usage_records` last 30d > 0 OR recent `message_deliveries` | **Product-active** |
| `billing_accounts.status = 'suspended'` | Blocked (payment failure, abuse) |

**Enforcement (Cloud):** middleware checks subscription + usage limits before `POST /events/send`; workspace creation capped by plan.

### Licensed self-hosted — query cheat sheet

| Flag / query | Meaning |
|---|---|
| `licenses.status = 'active'` AND `expires_at > now()` | **Billable** |
| `installations.last_seen_at` within 24h | **Active install** |
| `customers.is_internal = true` | **Our accounts** |

**Heartbeat flow:** customer deployment sends `POST /v1/heartbeat` to your control plane (`install_id`, `version`, optional anonymized event count). No webhook payloads are transmitted.

---

## 4. Product ERD — current model

As implemented in domain entities today (`src/domain/entities/`). No persistence layer or SQLAlchemy models exist yet. **Update (2026-07-02):** the Phase-3 domain-level refactors (the `MessageDelivery` aggregate, append-only `DeliveryAttempt`, `idempotency_key`, repository rename) were pulled forward and are already implemented; the corresponding tables still arrive with Phase 3. **Update (2026-08-07):** the full persistence layer now exists through Phase 6 — 15 tables in `src/infrastructure/database/models.py`, four Alembic revisions ending `9d08d4b55012_phase6_multiuser` (auth tables → phase3 engine → phase4 dashboard → phase6 multiuser). The "no persistence layer" framing above is historical; §5 describes the shipped schema.

### Entity summary

| Entity | Key fields | Relationships |
|---|---|---|
| `users` | id, email, password_hash, is_active, last_login_at, created_at | 1 → N workspaces via owner_id (repo implies 1:1 today) |
| `workspaces` | id, name, owner_id, created_at | Isolation root; 1 → N api_keys, endpoints, webhook_messages |
| `api_keys` | id, workspace_id, key_hash, name, is_active, last_used_at, expires_at, created_at | Scoped to workspace |
| `endpoints` | id, workspace_id, url, secret, event_types (list), is_active, failure_count, max_failure_count, created_at | Scoped to workspace |
| `webhook_messages` | id, workspace_id, event_type, payload, idempotency_key, created_at | 1 → N message_deliveries |
| `message_deliveries` | id, webhook_message_id, endpoint_id, status, attempt_count, next_retry_at, completed_at, last_http_status, last_latency_ms | Aggregate: one row per (message, endpoint); 1 → N delivery_attempts |
| `delivery_attempts` | id, message_delivery_id, attempt_number, status, http_status_code, response_body, latency_ms, attempted_at | Append-only log per HTTP try |

**Out of database (by design):** refresh tokens (Redis), rate-limit counters (Redis), Celery queue (Redis).

### Current ERD diagram

```mermaid
erDiagram
    users ||--o{ workspaces : owns
    workspaces ||--o{ api_keys : has
    workspaces ||--o{ endpoints : has
    workspaces ||--o{ webhook_messages : has
    webhook_messages ||--o{ message_deliveries : fans_out
    endpoints ||--o{ message_deliveries : targets
    message_deliveries ||--o{ delivery_attempts : logs

    users {
        uuid id PK
        string email UK
        string password_hash
        bool is_active
        timestamptz last_login_at
        timestamptz created_at
    }

    workspaces {
        uuid id PK
        string name
        uuid owner_id FK
        timestamptz created_at
    }

    api_keys {
        uuid id PK
        uuid workspace_id FK
        string key_hash UK
        string name
        bool is_active
        timestamptz last_used_at
        timestamptz expires_at
        timestamptz created_at
    }

    endpoints {
        uuid id PK
        uuid workspace_id FK
        string url
        string secret
        jsonb event_types
        bool is_active
        int failure_count
        int max_failure_count
        timestamptz created_at
    }

    webhook_messages {
        uuid id PK
        uuid workspace_id FK
        string event_type
        jsonb payload
        string idempotency_key
        timestamptz created_at
    }

    message_deliveries {
        uuid id PK
        uuid webhook_message_id FK
        uuid endpoint_id FK
        string status
        int attempt_count
        timestamptz next_retry_at
        timestamptz completed_at
        int last_http_status
        int last_latency_ms
    }

    delivery_attempts {
        uuid id PK
        uuid message_delivery_id FK
        int attempt_number
        string status
        int http_status_code
        text response_body
        int latency_ms
        timestamptz attempted_at
    }
```

### Known gaps in current domain code

| Gap | Location | Status (2026-07-02) |
|---|---|---|
| `get_active_by_event_id` | `EndpointRepository` | ✔ Fixed — renamed to `get_active_by_event_type(event_type)` |
| 1 user : 1 workspace | `WorkspaceRepository.get_by_owner` | ✔ Fixed (2026-08-07) — `workspace_members` shipped in Phase 6 (composite PK, owner backfill) |
| `event_types` as embedded list | `Endpoint` entity | ✔ Fixed (2026-08-07) — normalized to `endpoint_subscriptions` at the persistence layer in Phase 3; the list stays as the aggregate's view |
| No aggregate delivery row | `DeliveryAttempt` only | ✔ Fixed — `MessageDelivery` entity + repository added; `DeliveryAttempt` is now an append-only log with `message_delivery_id` FK. DB tables still Phase 3 |
| No idempotency | `WebhookMessage` | ✔ Fixed at entity level — `idempotency_key` field + `get_by_idempotency_key` on the repository; DB column + UK in Phase 3 |
| No commercial tables | — | By design until Hookforge Cloud (Phase 7+) |

---

## 5. Product ERD — full future state (Phases 2–6)

Target product schema after all planned product phases. Commercial tables (Section 6–7) are separate.

### Tables by phase

#### Phase 2 — Auth

| Table | Purpose |
|---|---|
| `users` | Human identity |
| `workspaces` | Isolation root |
| `api_keys` | Machine auth, scoped to workspace |

#### Phase 3 — Webhook Engine

| Table | Purpose |
|---|---|
| `endpoints` | Webhook destination URLs |
| `endpoint_subscriptions` | Normalized `event_type` per endpoint (replaces JSON array) |
| `endpoint_secret_versions` | Optional secret rotation |
| `webhook_messages` | Inbound events; includes `idempotency_key` |
| `message_deliveries` | One row per (message, endpoint): status, retry state |
| `delivery_attempts` | Append-only log per HTTP try |

#### Phase 4 — Dashboard & Observability

| Table | Purpose |
|---|---|
| `alert_rules` | Failure thresholds, notification channel |
| `alert_notifications` | Sent alert log |
| `replay_jobs` | Manual replay audit trail |
| `delivery_stats_daily` | Pre-aggregated analytics rollups |

**Not in database:** WebSocket live stream uses Redis pub/sub; no table needed.

#### Phase 5 — SDK

No schema changes. SDKs consume the existing REST API.

#### Phase 6 — Multi-user & Production

| Table | Purpose |
|---|---|
| `workspace_members` | M:N user ↔ workspace with role |
| `audit_logs` | Immutable action audit |
| `invitations` | Email invites before user exists |

### Full product ERD diagram

```mermaid
erDiagram
    users ||--o{ workspace_members : belongs_to
    workspaces ||--o{ workspace_members : has
    workspaces ||--o{ api_keys : has
    workspaces ||--o{ endpoints : has
    workspaces ||--o{ webhook_messages : has
    workspaces ||--o{ alert_rules : configures
    workspaces ||--o{ audit_logs : scopes
    workspaces ||--o{ delivery_stats_daily : aggregates
    workspaces ||--o{ invitations : sends

    endpoints ||--o{ endpoint_subscriptions : subscribes
    endpoints ||--o{ endpoint_secret_versions : rotates
    endpoints ||--o{ alert_rules : may_target

    webhook_messages ||--o{ message_deliveries : fans_out
    endpoints ||--o{ message_deliveries : targets
    message_deliveries ||--o{ delivery_attempts : logs
    message_deliveries ||--o{ alert_notifications : may_trigger
    message_deliveries ||--o{ replay_jobs : may_reference

    alert_rules ||--o{ alert_notifications : fires

    users {
        uuid id PK
        string email UK
        string password_hash
        bool is_active
        timestamptz last_login_at
        timestamptz created_at
    }

    workspaces {
        uuid id PK
        string name
        uuid owner_id FK
        timestamptz created_at
    }

    workspace_members {
        uuid workspace_id PK_FK
        uuid user_id PK_FK
        string role
        timestamptz created_at
    }

    api_keys {
        uuid id PK
        uuid workspace_id FK
        string key_hash UK
        string name
        bool is_active
        timestamptz last_used_at
        timestamptz expires_at
        timestamptz created_at
    }

    endpoints {
        uuid id PK
        uuid workspace_id FK
        string url
        string secret
        bool is_active
        int failure_count
        int max_failure_count
        timestamptz created_at
    }

    endpoint_subscriptions {
        uuid id PK
        uuid endpoint_id FK
        string event_type
    }

    endpoint_secret_versions {
        uuid id PK
        uuid endpoint_id FK
        int version
        string secret_hash
        bool is_active
        timestamptz created_at
    }

    webhook_messages {
        uuid id PK
        uuid workspace_id FK
        string event_type
        jsonb payload
        string idempotency_key
        timestamptz created_at
    }

    message_deliveries {
        uuid id PK
        uuid webhook_message_id FK
        uuid endpoint_id FK
        string status
        int attempt_count
        timestamptz next_retry_at
        timestamptz completed_at
        int last_http_status
        int last_latency_ms
    }

    delivery_attempts {
        uuid id PK
        uuid message_delivery_id FK
        int attempt_number
        string status
        int http_status_code
        text response_body
        int latency_ms
        timestamptz attempted_at
    }

    alert_rules {
        uuid id PK
        uuid workspace_id FK
        uuid endpoint_id FK
        int failure_threshold
        int window_minutes
        string channel
        string destination
        bool is_active
        timestamptz created_at
    }

    alert_notifications {
        uuid id PK
        uuid alert_rule_id FK
        uuid message_delivery_id FK
        string status
        timestamptz sent_at
    }

    replay_jobs {
        uuid id PK
        uuid workspace_id FK
        uuid actor_user_id FK
        uuid original_delivery_id FK
        uuid new_delivery_id FK
        timestamptz created_at
    }

    delivery_stats_daily {
        uuid id PK
        uuid workspace_id FK
        uuid endpoint_id FK
        date stat_date
        int success_count
        int failure_count
        int p50_latency_ms
        int p95_latency_ms
    }

    audit_logs {
        uuid id PK
        uuid workspace_id FK
        uuid actor_user_id FK
        string action
        string resource_type
        uuid resource_id
        jsonb metadata
        inet ip_address
        timestamptz created_at
    }

    invitations {
        uuid id PK
        uuid workspace_id FK
        string email
        string role
        string token_hash UK
        timestamptz expires_at
        timestamptz created_at
    }
```

### `message_deliveries.status` values

| Status | Meaning |
|---|---|
| `pending` | Queued or awaiting retry |
| `success` | Delivered (2xx response) |
| `failed` | Last attempt failed, retries remain |
| `dead_letter` | All retries exhausted |

Retry delays live on the `MessageDelivery` domain entity: `[60, 300, 1800, 7200]` seconds (1 min, 5 min, 30 min, 2 h). `can_retry()` uses `attempt_count <= len(RETRY_DELAYS_SECONDS)`, so every delay is used: 1 initial try + 4 retries (5 attempts total).

### `workspace_members.role` values

| Role | Permissions (summary) |
|---|---|
| `owner` | Full access, billing (Cloud), delete workspace |
| `admin` | Manage endpoints, API keys, members |
| `member` | Send events, view deliveries |
| `viewer` | Read-only dashboard |

### Key constraints and indexes

| Constraint | Table | Rule |
|---|---|---|
| UK | `users.email` | Global per deployment |
| UK | `api_keys.key_hash` | Global per deployment |
| UK | `webhook_messages` | `(workspace_id, idempotency_key)` WHERE idempotency_key IS NOT NULL |
| UK | `message_deliveries` | `(webhook_message_id, endpoint_id)` |
| UK | `endpoint_subscriptions` | `(endpoint_id, event_type)` |
| UK | `workspace_members` | `(workspace_id, user_id)` |
| UK | `delivery_stats_daily` | `(workspace_id, endpoint_id, stat_date)` |
| Index | All workspace-scoped tables | `(workspace_id)` |
| Index | `delivery_attempts` | `(message_delivery_id, attempt_number)` |
| Index | `message_deliveries` | `(status, next_retry_at)` WHERE status = `pending` |
| Index | `audit_logs` | `(workspace_id, created_at DESC)` |

### Redis and external stores (not in ERD)

| Key pattern | Phase | Purpose |
|---|---|---|
| `refresh:{jti}` | 2 | Refresh token store |
| `user_refresh:{user_id}` | 2 | Revoke all sessions for user |
| `rate:login:{ip}` | 2 | Brute-force protection |
| `rate:api:{workspace_id}` | 2 | API rate limit |
| Celery broker | 3 | Background job queue |
| `ws:deliveries:{workspace_id}` | 4 | Pub/sub for live WebSocket |
| Prometheus `/metrics` | 6 | Time-series metrics (not Postgres) |

### Domain entity mapping

| Table | Domain entity | Phase to add/update |
|---|---|---|
| `users` | `User` (+ `Email`, `Password` VO) | 2 — exists |
| `workspaces` | `Workspace` | 2 — exists |
| `api_keys` | `ApiKey` | 2 — exists |
| `endpoints` | `Endpoint` (+ `EndpointURL`, `EventType` VO) | 3 — exists; embedded `event_types` list stays as the aggregate view, normalized at persistence |
| `endpoint_subscriptions` | Derived from `Endpoint.event_types` | 3 |
| `webhook_messages` | `WebhookMessage` (incl. `idempotency_key`) | 3 — exists ✔ |
| `message_deliveries` | `MessageDelivery` | 3 — entity exists ✔; table pending |
| `delivery_attempts` | `DeliveryAttempt` | 3 — exists ✔; FK is already `message_delivery_id` |
| `alert_rules` | **New** `AlertRule` | 4 |
| `replay_jobs` | **New** `ReplayJob` | 4 |
| `workspace_members` | **New** `WorkspaceMember` | 6 |
| `audit_logs` | **New** `AuditLog` | 6 |

---

## 6. Hookforge Cloud ERD extension (Phase 7+)

Optional commercial layer for **Hookforge Cloud SaaS**. Not in scope for Phases 1–6. Referenced in [overview.md](overview.md) (Svix / Supabase pattern).

### Architecture

```mermaid
flowchart TB
    subgraph yourAws [YourAWSAccount_HookforgeCloud]
        CloudAPI[HookforgeCloudAPI]
        CloudWorker[CeleryWorkers]
        CloudDB[(RDS_SingleMultiTenantDB)]
        CloudRedis[(ElastiCache)]
        Stripe[StripeBilling]
        CloudAPI --> CloudDB
        CloudAPI --> CloudRedis
        CloudWorker --> CloudDB
        CloudAPI --> Stripe
    end
    CustomerA[CustomerAApp] -->|APIkey| CloudAPI
    CustomerB[CustomerBApp] -->|APIkey| CloudAPI
    CloudAPI -->|HTTPwebhooks| EndpointA[CustomerAEndpoint]
    CloudAPI -->|HTTPwebhooks| EndpointB[CustomerBEndpoint]
```

### How SaaS differs from self-hosted

| Aspect | Self-hosted | Hookforge Cloud |
|---|---|---|
| Deployments | One per customer | One shared deployment |
| Database | One per customer | One shared database |
| Isolation unit | Deployment boundary | `workspace_id` + optional Postgres RLS |
| Billing | Customer pays AWS | Customer pays you (Stripe) |
| Tracking billable/active | Not in your DB | `billing_accounts` + `subscriptions` + usage |
| Webhook payloads | Customer RDS | Your RDS (data processor — privacy/TOS implications) |

### Commercial tables

| Table | Purpose |
|---|---|
| `billing_accounts` | Commercial customer: company name, Stripe customer id, `is_internal`, `status` |
| `subscriptions` | Plan, status, billing period, Stripe subscription id |
| `plans` | Catalog: limits and pricing |
| `usage_records` | Metered billing per period |
| `usage_limits` | Enforced quotas per plan |
| `invoices` | Optional mirror of Stripe invoice ids |

### Hookforge Cloud ERD diagram

```mermaid
erDiagram
    billing_accounts ||--o{ workspaces : owns
    billing_accounts ||--o| subscriptions : has
    subscriptions }o--|| plans : on_plan
    billing_accounts ||--o{ usage_records : meters

    billing_accounts {
        uuid id PK
        string company_name
        string stripe_customer_id UK
        bool is_internal
        string status
        timestamptz created_at
    }

    subscriptions {
        uuid id PK
        uuid billing_account_id FK
        uuid plan_id FK
        string stripe_subscription_id UK
        string status
        timestamptz current_period_end
        timestamptz canceled_at
    }

    plans {
        uuid id PK
        string name
        int max_endpoints
        int max_events_per_month
        int price_cents
        string billing_interval
    }

    usage_records {
        uuid id PK
        uuid billing_account_id FK
        string metric
        bigint quantity
        date period_start
        date period_end
    }

    workspaces {
        uuid id PK
        uuid billing_account_id FK
        string name
        string slug UK
    }
```

### Product table changes for Cloud

| Change | Why |
|---|---|
| `workspaces.billing_account_id` FK (nullable) | Links product tenant to commercial account; null for OSS self-hosted |
| `workspaces.slug` unique globally | Subdomain routing: `acme.hookforge.cloud` |
| Postgres RLS on `workspace_id` | Defense-in-depth for shared database |

### `subscriptions.status` values

| Status | Billable? | Action |
|---|---|---|
| `trialing` | Yes | Full access during trial |
| `active` | Yes | Normal operation |
| `past_due` | At risk | Grace period; warn user |
| `canceled` | No | Read-only or blocked after period end |
| `unpaid` | No | Block API access |

---

## 7. Control plane ERD (licensed self-hosted)

For customers who self-host in **their** AWS but pay **you** for an Enterprise license. This schema runs in **your** account only — separate from the product database.

### Two-database model

| Database | Location | Contains |
|---|---|---|
| **Product DB** | Customer AWS | Full product ERD (Sections 4–5) — you have no access |
| **Control plane DB** | Your AWS | Customers, licenses, installations — no webhook payloads |

### Control plane tables

| Table | Purpose |
|---|---|
| `customers` | Company name, contact email, `is_internal` |
| `licenses` | License key hash, plan, expiry, quotas, status |
| `installations` | Install id, version, last heartbeat, environment |
| `license_events` | Audit: activated, expired, quota exceeded |

### Control plane ERD diagram

```mermaid
erDiagram
    customers ||--o{ licenses : has
    customers ||--o{ installations : runs
    licenses ||--o{ license_events : logs

    customers {
        uuid id PK
        string company_name
        string contact_email
        bool is_internal
        timestamptz created_at
    }

    licenses {
        uuid id PK
        uuid customer_id FK
        string license_key_hash UK
        string plan
        string status
        timestamptz expires_at
        int max_events_per_month
        timestamptz created_at
    }

    installations {
        uuid id PK
        uuid customer_id FK
        string install_id UK
        string version
        timestamptz last_seen_at
        string status
        string environment
        timestamptz created_at
    }

    license_events {
        uuid id PK
        uuid license_id FK
        string event_type
        jsonb metadata
        timestamptz created_at
    }
```

### Heartbeat flow

```
Customer Hookforge (their AWS)
        │
        │  POST /v1/heartbeat
        │  { install_id, version, events_count_optional }
        ▼
Your Control Plane API (your AWS)
        │
        ▼
UPDATE installations SET last_seen_at = now(), version = ...
```

- **Active install:** `last_seen_at` within 24 hours
- **Billable:** `licenses.status = 'active'` AND `expires_at > now()`
- **No webhook payloads** are sent to the control plane

---

## 8. Phased rollout

| Phase | Product tables | Commercial / ops |
|---|---|---|
| **2** | users, workspaces, api_keys | — |
| **3** | endpoints, endpoint_subscriptions, webhook_messages, message_deliveries, delivery_attempts | — |
| **4** | alert_rules, alert_notifications, replay_jobs, delivery_stats_daily | — |
| **5** | — | Python + JS SDKs |
| **6** | workspace_members, audit_logs, invitations | Helm/Terraform for self-hosted AWS |
| **7+** | `workspaces.billing_account_id`, `workspaces.slug` (nullable until Cloud) | Hookforge Cloud tables OR control plane |

---

## 9. Design recommendations & migration notes

### Current vs recommended

| Area | Current | Recommended | When |
|---|---|---|---|
| Delivery model | `MessageDelivery` + `DeliveryAttempt` entities ✔ (tables pending) | `message_deliveries` + `delivery_attempts` | Phase 3 — do not defer |
| Event subscriptions | JSON array on endpoint | `endpoint_subscriptions` table | Phase 3 |
| User ↔ workspace | `owner_id` only | `workspace_members` + keep `owner_id` as creator | Phase 6 |
| Idempotency | `idempotency_key` on entity ✔ (DB column pending) | `idempotency_key` on messages | Phase 3 |
| Dead-letter queue | `dead_letter` status on entity ✔ | `status = dead_letter` on `message_deliveries` | Phase 3 |
| Analytics | Not in schema | `delivery_stats_daily` rollups | Phase 4 |
| Alerts | README only | `alert_rules` + `alert_notifications` | Phase 4 |
| Replay audit | API only | `replay_jobs` table | Phase 4 |
| Secret rotation | Single `secret` column | `endpoint_secret_versions` | Phase 3 optional |
| AWS account in DB | N/A | **Never** — deployment-level isolation | Always |
| Commercial tracking | None | Separate ERD layer — never mix into OSS installs | Phase 7+ |
| `workspaces` | `owner_id` only | Add nullable `billing_account_id` when Cloud launches | Phase 7+ |

### Migration: split `delivery_attempts` (Phase 3)

> **Update (2026-07-02):** the split already happened at the domain level (`MessageDelivery`
> entity + append-only `DeliveryAttempt`), and no persistence layer exists yet — so there is
> **no data migration**. Phase 3 creates both tables directly in the target shape below.

1. Create `message_deliveries` with one row per (message, endpoint) pair.
2. `delivery_attempts` carries a `message_delivery_id` FK.
3. Retry state (`next_retry_at`, aggregate status) lives on `message_deliveries`.
4. `delivery_attempts` is an append-only HTTP attempt log.

### Migration: normalize event subscriptions (Phase 3)

1. Create `endpoint_subscriptions` from `endpoints.event_types` JSON array.
2. Stop writing to `event_types`; optionally keep as denormalized cache or drop column.

---

## 10. Tenancy decision record

Three isolation layers — do not confuse them.

| Layer | Mechanism | Applies to |
|---|---|---|
| **Deployment** | Separate install + database per customer | OSS, licensed self-hosted |
| **Workspace** | `workspace_id` on all product rows | All models |
| **Commercial** | `billing_account_id` → subscription or license | Hookforge Cloud, control plane only |

### Decisions

| # | Decision | Choice | Rationale |
|---|---|---|---|
| 1 | Primary deployment model | OSS self-hosted per customer AWS | Matches open-source positioning; customer owns data |
| 2 | In-app isolation unit | `workspace` | Staging/prod split, API key scoping, team boundaries |
| 3 | `aws_account_id` in product schema | **No** | Deployment boundary, not a row-level concern |
| 4 | Central tenant registry | **No** for OSS | ERD is documentation; each install is independent |
| 5 | Hookforge Cloud | Optional Phase 7+ | Same product schema + commercial extension in your AWS |
| 6 | Licensed self-hosted | Optional hybrid | Product DB in customer AWS; control plane in your AWS |
| 7 | Postgres RLS | Optional, Cloud only | Defense-in-depth for shared multi-tenant database |
| 8 | Separate DB per workspace | **No** | Overkill for self-hosted; use `workspace_id` filtering |

### Can tenants deploy on their own AWS?

**Yes** — primary OSS model. No changes to product schema required.

| Question | OSS | Hookforge Cloud | Licensed self-hosted |
|---|---|---|---|
| Customer's own AWS? | Yes | No (you host) | Yes (app); control plane in your AWS |
| ERD in your account tracks them? | No | Yes (full data) | Partial (install metadata only) |
| Billable tracking | N/A | `subscriptions` + Stripe | `licenses` in control plane |

---

## 11. AWS reference architectures

### Self-hosted — tenant AWS account

Each customer deploys independently. You have no visibility into their infrastructure.

```mermaid
flowchart TB
    subgraph tenantAws [TenantAWSAccount]
        ALB[ALB]
        API[FastAPI_ECS_EKS]
        Worker[CeleryWorkers]
        RDS[(RDS_PostgreSQL)]
        Redis[(ElastiCache_Redis)]
        SM[SecretsManager]
        ALB --> API
        API --> RDS
        API --> Redis
        Worker --> RDS
        Worker --> Redis
        API --> SM
    end
    DevApp[DeveloperApp] -->|POST_events| ALB
    API -->|HTTP_POST_webhooks| EndpointUrl[CustomerEndpointURL]
```

**Components:** ALB, ECS Fargate or EKS, RDS PostgreSQL 16+, ElastiCache Redis 7+, Secrets Manager, optional S3 for log archive.

**IaC (Phase 6):** Helm chart or Terraform module in repo.

### Hookforge Cloud — your AWS account

Single multi-tenant deployment. All customer data in your RDS.

```mermaid
flowchart TB
    subgraph cloudAws [YourAWS_HookforgeCloud]
        ALB[ALB]
        API[MultiTenantAPI]
        Worker[CeleryWorkers]
        RDS[(SharedRDS)]
        Redis[(SharedElastiCache)]
        Stripe[Stripe]
        ALB --> API
        API --> RDS
        API --> Redis
        Worker --> RDS
        Worker --> Redis
        API --> Stripe
    end
    CustomerA[CustomerA] -->|APIkey| ALB
    CustomerB[CustomerB] -->|APIkey| ALB
```

### Licensed self-hosted — split across accounts

```mermaid
flowchart TB
    subgraph customerAws [CustomerAWSAccount]
        CustAPI[HookforgeApp]
        CustRDS[(ProductDB)]
        CustAPI --> CustRDS
    end
    subgraph yourAws [YourAWS_ControlPlane]
        CPAPI[ControlPlaneAPI]
        CPDb[(ControlPlaneDB)]
        CPAPI --> CPDb
    end
    CustAPI -->|heartbeat_only| CPAPI
```

---

## 12. Open questions

| # | Question | Options | Recommendation |
|---|---|---|---|
| 1 | When to add `billing_account_id` to workspaces? | Phase 3 nullable column vs Phase 7 migration | Add nullable FK in Phase 7 only — avoid unused columns in OSS |
| 2 | Analytics: rollups vs live queries? | `delivery_stats_daily` vs query `message_deliveries` | Rollups from Phase 4; live for last 24h only |
| 3 | Opt-in OSS telemetry? | Anonymous version/heartbeat to creator | Defer; privacy-sensitive; document as optional |
| 4 | SaaS data residency | Single region vs multi-region RDS | Single region MVP; EU region as second deployment |
| 5 | `endpoint_secret_versions` in Phase 3? | Ship with engine vs defer to Phase 6 | Optional in Phase 3; single `secret` column is sufficient for MVP |
| 6 | Invitations vs magic-link only? | `invitations` table vs ephemeral tokens | `invitations` table in Phase 6 for auditability |

---

*Last updated from domain entities in `src/` and roadmap in `docs/faza2–6.md`. The source of truth for implementation status remains the code — update this document when schema decisions change.*
