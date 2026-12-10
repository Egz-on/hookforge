# Phase 1 — Foundation (Weeks 1-3)

> **Goal:** The project runs locally with a clean architecture.

---

## What we're building

The project's foundation — domain logic, folder structure, tooling, and CI/CD. Nothing connects to a database or deploys yet. This phase lays the foundation on which everything else is built.

---

## Checklist

- [x] Set up GitHub repo (MIT license, README)
- [x] Clean Architecture — folder structure
- [x] Domain entities: Endpoint, WebhookMessage, DeliveryAttempt, ApiKey, Workspace
- [x] Value objects: EndpointURL, EventType, DeliveryStatus
- [x] Domain exceptions: HookforgeError + subclasses
- [x] pre-commit hooks (Ruff + Mypy)
- [x] Repository interfaces (abstract)
- [x] Docker + Docker Compose (FastAPI + PostgreSQL + Redis)
- [x] Health check endpoint
- [x] Basic CI/CD with GitHub Actions (lint + test)

---

## Domain Entities

### `Endpoint` — Where is the webhook sent?
| Field | Type | Purpose |
|---|---|---|
| `id` | `UUID` | Unique identifier |
| `workspace_id` | `UUID` | Who it belongs to |
| `url` | `EndpointURL` | Where the webhook is sent |
| `secret` | `str` | For HMAC-SHA256 signing |
| `event_types` | `list[EventType]` | Which events it accepts |
| `is_active` | `bool` | Active/inactive |
| `failure_count` | `int` | How many times it has failed |
| `max_failure_count` | `int` | Limit before deactivation (default: 5) |
| `created_at` | `datetime` | Timestamp |

**Methods:** `accepts_event`, `record_failure`, `record_success`, `deactivate`, `activate`, `ensure_active`

### `WebhookMessage` — What is sent?
| Field | Type | Purpose |
|---|---|---|
| `id` | `UUID` | Unique identifier |
| `workspace_id` | `UUID` | Who it belongs to |
| `event_type` | `EventType` | e.g. `order.created` |
| `payload` | `dict[str, Any]` | The event data |
| `created_at` | `datetime` | Timestamp |

### `DeliveryAttempt` — How did the delivery go?
| Field | Type | Purpose |
|---|---|---|
| `id` | `UUID` | Unique identifier |
| `webhook_message_id` | `UUID` | Which message it belongs to |
| `endpoint_id` | `UUID` | Which endpoint it was sent to |
| `status` | `DeliveryStatus` | `pending / success / failed` |
| `http_status_code` | `int \| None` | 200, 500, timeout... |
| `response_body` | `str \| None` | What the server returned |
| `attempt_number` | `int` | 1, 2, 3... |
| `next_retry_at` | `datetime \| None` | When it will be retried |
| `delivered_at` | `datetime \| None` | When it was delivered successfully |

**Methods:** `mark_success`, `mark_failed`, `can_retry`, `schedule_retry`

**Retry delays:** `[60, 300, 1800, 7200]` — 1min → 5min → 30min → 2h

### `ApiKey` — Who is making the request?
| Field | Type | Purpose |
|---|---|---|
| `id` | `UUID` | Unique identifier |
| `workspace_id` | `UUID` | Who it belongs to |
| `key_hash` | `str` | SHA-256 — never plain text |
| `name` | `str` | e.g. "Production Key" |
| `is_active` | `bool` | Active/inactive |
| `last_used_at` | `datetime \| None` | Last time it was used |
| `expires_at` | `datetime \| None` | When it expires (optional) |
| `created_at` | `datetime` | Timestamp |

**Methods:** `validate`, `record_usage`, `revoke`

### `Workspace` — Who does everything belong to?
| Field | Type | Purpose |
|---|---|---|
| `id` | `UUID` | Unique identifier |
| `name` | `str` | The workspace name |
| `owner_id` | `UUID` | UUID of the owner user |
| `created_at` | `datetime` | Timestamp |

---

## Known gaps (status)

The Phase 1 model was intentionally minimal. [erd.md](erd.md) (§4) recorded these gaps; **the domain-level part was fixed on July 2, 2026** (brought forward from Phase 3) — only the persistence part (tables + migrations) remains for Phase 3. The entity tables above reflect the original Phase 1 shape; the current shape lives in the code and in erd.md §4.

| Gap | Where | Status |
|---|---|---|
| `get_active_by_event_id(event_id)` | `EndpointRepository` | ✔ Renamed to `get_active_by_event_type(event_type)` |
| `event_types` as an embedded list | `Endpoint` | ⏳ The list remains as the aggregate's view; normalization into the `endpoint_subscriptions` table happens with persistence — Phase 3 |
| No aggregate row for deliveries | Only `DeliveryAttempt` | ✔ Created the `MessageDelivery` entity (status + retry state) + `MessageDeliveryRepository`; `DeliveryAttempt` became an append-only log with FK `message_delivery_id`. DB tables — Phase 3 |
| No idempotency | `WebhookMessage` | ✔ Added the `idempotency_key` field + `get_by_idempotency_key` on the repo; column + UK in the DB — Phase 3 |
| `DeliveryStatus` lacks `dead_letter` | `delivery_attempt.py` | ✔ Added the `dead_letter` value; the enum and `RETRY_DELAYS_SECONDS` were moved to `message_delivery.py`. The semantics of `can_retry` were also clarified (1 attempt + 4 retries — all delays are used) |
| Secret rotation | `Endpoint.secret` (single column) | ⏳ `endpoint_secret_versions` — optional in Phase 3, a single column suffices for the MVP |

---

## Exceptions

```
HookforgeError                  # base exception
├── InvalidEndpointURLError     # URL doesn't start with http/https
├── InvalidEventTypeError       # format is not "resource.action"
├── MaxFailuresReachedError     # endpoint is deactivated after X failures
├── EndpointInactiveError       # operation on an inactive endpoint
├── ApiKeyExpiredError          # API key has expired
└── ApiKeyInactiveError         # API key is inactive
```

---

## Folder Structure

```
src/
├── domain/
│   ├── common/
│   │   └── constants.py                  # centralized constants
│   ├── entities/
│   │   ├── endpoint.py                   # + EndpointURL, EventType (VO inline)
│   │   ├── webhook_message.py            # + idempotency_key (added later)
│   │   ├── message_delivery.py           # ★ aggregate + DeliveryStatus, RETRY_DELAYS_SECONDS (added later)
│   │   ├── delivery_attempt.py           # append-only log (refactored later)
│   │   ├── api_key.py
│   │   └── workspace.py
│   ├── repositories/
│   │   ├── endpoint_repository.py
│   │   ├── webhook_message_repository.py
│   │   ├── message_delivery_repository.py  # ★ added later
│   │   └── delivery_attempt_repository.py
│   └── exceptions/
│       └── domain_exceptions.py
├── application/
├── infrastructure/
└── presentation/
    └── api/
        └── main.py                       # the /health endpoint
```

---

## What we learn

- Clean Architecture: a clean domain with no framework imports (dataclasses, zero I/O)
- Value objects with validation in `__post_init__` (`EndpointURL`, `EventType`)
- Entities with behavior, not anemic: `record_failure`, `schedule_retry`, `validate`
- Repository pattern as an abstract interface (ABC) — persistence comes in the subsequent phases
- Domain exception hierarchy: `HookforgeError` + specific subclasses
- Professional tooling: Ruff + Mypy + pre-commit + GitHub Actions CI
- Docker Compose for the local environment (FastAPI + PostgreSQL + Redis)
