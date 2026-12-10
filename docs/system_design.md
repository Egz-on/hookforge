# Hookforge — System Design

> A single document summarizing the complete Hookforge architecture: the principles, the layers,
> the domain model, authentication, the webhook engine, persistence, and the cross-cutting
> concerns. A synthesis of `overview.md`, `tech_stack.md`, `faza1–6.md` and the real state
> of the code in `src/`.
>
> **Read it as a map:** sections 1–4 give the macro picture; 5–9 go deep into each sub-system;
> 10–13 give the flows, the roadmap, the current status, and the decision register.

---

## Table of contents

1. [Overview](#1-overview)
2. [Architectural principles](#2-architectural-principles)
3. [System layers](#3-system-layers)
4. [Tech stack](#4-tech-stack)
5. [Domain model](#5-domain-model)
6. [Authentication & Authorization (Phase 2)](#6-authentication--authorization-phase-2)
7. [Webhook Engine (Phase 3)](#7-webhook-engine-phase-3)
8. [Persistence & data](#8-persistence--data)
9. [Cross-cutting concerns](#9-cross-cutting-concerns)
10. [End-to-end flow](#10-end-to-end-flow)
11. [Roadmap (6 phases)](#11-roadmap-6-phases)
12. [Current implementation status](#12-current-implementation-status)
13. [Key decision register](#13-key-decision-register)

---

## 1. Overview

**Hookforge** is an **open-source, self-hosted** platform for delivering webhooks —
a free alternative to Svix / Hookdeck / Convoy. The developer registers endpoints, sends
events, and Hookforge takes care of delivery: HMAC signing, retry with backoff, dead-letter
for exhausted deliveries, and a complete log.

### The problem it solves

Existing webhook platforms are SaaS: you pay per message, you trust someone else's
infrastructure, and you lose control over your data. Hookforge returns control to the developer —
deploy on your own infrastructure, your data never leaves your servers, zero usage fees.

### Business model — two separate actors

```
Creator (you)                      Developer (the user)
─────────────                      ────────────────────
Writes & maintains the code   →    Clones the repo
Publishes on GitHub (MIT)     →    Deploys it on their own VPS
Accepts contributions              Manages their own DB + infra
                                   Pays only for their own infrastructure
```

Every developer is independent; the creator doesn't pay for their usage. SaaS (a cloud
hosted by the creator) is a future **optional** possibility, outside the current scope.

> **Context:** this is first and foremost a **learning project** — the goal is to
> practice senior patterns (Clean Arch + DDD, security, Celery, observability,
> Kubernetes), which is why every decision is documented with the *why*, not just the *what*.

---

## 2. Architectural principles

### 2.1 Style: Hexagonal (Ports & Adapters) + DDD tactical

Three related but distinct concepts, and where Hookforge stands among them:

| Style | Author | What it provides | Do we use it? |
|---|---|---|---|
| **Hexagonal** | Cockburn | The macro shape: core isolated from I/O; ports → adapters | ✅ the skeleton |
| **DDD tactical** | Evans | The internal modeling: entities, VO, aggregates, repos, services | ✅ the flesh |
| **Clean Architecture** | Martin | Dependency Rule + the Use Case layer (one Interactor per action) | ~ a cousin |

**What we are, concretely:** Hexagonal + DDD tactical. We borrow the *Dependency Rule* from Clean
Arch and keep the **Use Case** layer as the entry point for every business action — but
grouped **per resource** (one class with multiple methods: `AuthUseCases`, `ApiKeyUseCases`), not
one Interactor per action.

### 2.2 Dependency Rule — the rule above everything

```
        ┌──────────────────────────────────┐
        │         Presentation             │  FastAPI routers, Pydantic schemas, DI
        │  ┌────────────────────────────┐  │
        │  │        Application         │  │  Use Cases, Ports, DTOs, app exceptions
        │  │  ┌──────────────────────┐  │  │
        │  │  │       Domain         │  │  │  Entities, Value Objects, Domain
        │  │  │      (core)          │  │  │  Services, repo interfaces, biz errors
        │  │  │  Pure Python — zero  │  │  │
        │  │  │  framework imports   │  │  │
        │  │  └──────────────────────┘  │  │
        │  └────────────────────────────┘  │
        └──────────────────────────────────┘
                         ▲
                         │ implements ports
        ┌──────────────────────────────────┐
        │         Infrastructure           │  SQLAlchemy, Redis, Celery, PyJWT, bcrypt, httpx
        └──────────────────────────────────┘

Dependency arrows ALWAYS point from outside → inside.
The domain knows nothing about FastAPI, SQLAlchemy, Redis, or PyJWT.
Infrastructure depends on the abstractions (ports) of application/domain — not the other way around.
```

**Practical consequence:** you can swap PostgreSQL→another DB, Redis→another store, or
PyJWT→another library without touching a single line in `domain/`. The adapters get replaced;
the core remains.

### 2.3 Evolutionary architecture

Don't dive into complexity prematurely. Start with a **clean monolith**, add layer after
layer: background jobs, caching, WebSockets, multi-tenancy, Kubernetes — each when it's
needed, not earlier. This is how senior developers build.

---

## 3. System layers

### 3.1 Responsibilities of each layer

| Layer | Folder | Contains | Allowed to import | FORBIDDEN |
|---|---|---|---|---|
| **Domain** | `src/domain/` | Entities, Value Objects, Domain Services, repo interfaces (ABC), business exceptions | stdlib only | any framework (FastAPI, SQLAlchemy, Redis, PyJWT) |
| **Application** | `src/application/` | Use Cases, Ports (ABC), DTOs, mechanism exceptions | domain + stdlib | concrete frameworks; Pydantic |
| **Infrastructure** | `src/infrastructure/` | Adapters: SQLAlchemy repos, Redis, JWT, bcrypt, HTTP client, Celery workers | everything | doesn't let external libraries "leak" upward |
| **Presentation** | `src/presentation/` | FastAPI routers, Pydantic schemas, DI / dependencies, exception handlers | everything | business logic (only HTTP↔DTO translation) |

### 3.2 The taxonomy of "services" (don't confuse them)

This is one of the points where projects get confused the most. Four different things:

| Type | Folder | Job | Current example |
|---|---|---|---|
| **Use Case** | `application/use_cases/` | Orchestrates **one business action**: load → call domain → save. Zero business logic. | `AuthUseCases`, `ApiKeyUseCases` |
| **Application Service** | `application/services/` | Orchestration **shared between ≥2 use cases** | `SignatureService`, `WebhookUrlGuard`, `RecordAudit` — the folder was intentionally empty through Phase 2 and filled from Phase 3 on |
| **Domain Service** | `domain/services/` | Domain logic across entities, **no I/O** (stdlib OK) | `ApiKeyGenerator` |
| **Port** *(≠ service)* | `application/ports/` | Interface for a **technical tool** (impl in infra) | `PasswordHasher`, `TokenService`, `RateLimiter`, `RefreshTokenStore` |

### 3.3 The decision tree — "where does this piece of logic go?"

```
Does it belong to ONE entity/VO?
   └─ Yes → method on that entity/VO        (user.ensure_active(), api_key.revoke())
   └─ No ↓
PURE domain logic, no I/O, outside a single entity?
   └─ Yes → domain/services/                (ApiKeyGenerator)
   └─ No ↓
Orchestration touching ports/repos, ONE action?
   └─ Yes → application/use_cases/          (AuthUseCases.register)
   └─ No ↓
Is the same orchestration reused by ≥2 different use cases?
   └─ Yes → application/services/           (Application Service)
   └─ No → private method on the use case   (AuthUseCases._issue_token_pair)
```

**The golden rule:** the use case **conducts, it doesn't decide**. Whenever you see an `if` with a
business rule inside a use case → it has gone to the wrong place; move it to the
entity / VO / Domain Service.

---

## 4. Tech stack

| Layer | Tool | Why |
|---|---|---|
| **API Framework** | FastAPI | Async, type-safe, OpenAPI auto-gen |
| **Database** | PostgreSQL + SQLAlchemy 2.0 (async, asyncpg) | Reliable, async native, mature ORM |
| **Migrations** | Alembic (template `-t async`) | The standard for SQLAlchemy |
| **Cache / Queue / Store** | Redis | In-memory, pub/sub, Celery broker, rate-limit + refresh store |
| **Background Workers** | Celery | Battle-tested, retries, scheduling |
| **Auth** | PyJWT (tokens) + bcrypt (passwords) | Modern standard, well-maintained |
| **Testing** | Pytest + pytest-asyncio + httpx | Async testing + API client |
| **Linting / Format** | Ruff | One tool instead of flake8+isort+black, 10–100× faster |
| **Type Checking** | Mypy | Static type analysis |
| **Containers** | Docker + Compose | Portable, reproducible environments |
| **CI/CD** | GitHub Actions | Free, native integration |
| **Monitoring** | Prometheus + Grafana | Industry standard, open-source |
| **Error Tracking** | Sentry | Real-time monitoring |
| **Package Manager** | uv | Lock file, speed, modern |

**Why not the alternatives:** Django REST (overhead, not async-native) · Django ORM (less
flexible) · RabbitMQ (Redis does cache+queue+pubsub with one tool) · pip (uv has lock + speed).

---

## 5. Domain model

> **Complete ERD (current + future + Hookforge Cloud + control plane):** [erd.md](erd.md) —
> includes the deployment models (OSS self-hosted, SaaS, licensed), commercial tracking
> (billable, active, internal), and the AWS architectures.

### 5.1 Entity diagram and relations

```
                         ┌───────────┐
                         │   User    │  the login identity
                         └─────┬─────┘
                               │ owner_id (1)
                               ▼
                         ┌───────────┐
        ┌────────────────│ Workspace │────────────────┐   ← the multi-tenant
        │                └───────────┘                │     isolation unit
        │ workspace_id        │ workspace_id          │ workspace_id
        ▼                     ▼                       ▼
  ┌───────────┐        ┌──────────────┐        ┌───────────┐
  │  ApiKey   │        │WebhookMessage│        │ Endpoint  │──── endpoint_subscriptions
  └───────────┘        └──────┬───────┘        └─────┬─────┘     (event types, Phase 3)
                              │ webhook_message_id   │ endpoint_id
                              └──────────┬───────────┘
                                         ▼
                              ┌───────────────────┐
                              │  MessageDelivery  │  aggregate: one row per
                              └─────────┬─────────┘  (message, endpoint)
                                        │ message_delivery_id
                                        ▼
                              ┌──────────────────┐
                              │  DeliveryAttempt │  append-only log for every HTTP attempt
                              └──────────────────┘
```

**Workspace** is the root aggregate of isolation: every `Endpoint`, `WebhookMessage`, `ApiKey`
belongs to exactly one workspace. **User** is the human identity. The relation was 1:1
through Phase 5 and is **M:N since Phase 6**: `workspace_members` carries the pair plus a
`Role`, keyed on the composite `(workspace_id, user_id)` with no surrogate id, and
`workspaces.owner_id` still names the one member who cannot be removed or demoted.

> **The diagram above is the Phase-2/3 core, not the whole model.** Phase 4 added
> `AlertRule`, `AlertNotification`, `ReplayJob` and the `delivery_stats_daily` rollup;
> Phase 6 added `WorkspaceMember`, `Invitation` and `AuditLog`. All 13 entities and their
> 15 tables are shipped — including `endpoint_subscriptions`, where `Endpoint.event_types`
> is normalized at the persistence layer while the list stays the aggregate's view. For
> the complete picture see [erd.md](erd.md) §4–5, §9; for the inventory, [§12](#12-current-implementation-status).

### 5.2 Entities (the real state of the code)

#### `User` — who registers *(domain/entities/user.py)*
| Field | Type | Note |
|---|---|---|
| `email` | `Email` (VO) | unique login identity |
| `password_hash` | `str` | bcrypt hash — **never** plaintext |
| `id` | `UUID` | default `uuid4` |
| `is_active` | `bool` | default `True` |
| `last_login_at` | `datetime \| None` | UTC aware |
| `created_at` | `datetime` | UTC aware |

Methods: `record_login()`, `activate()`, `deactivate()`, `ensure_active()` → `UserInactiveError`.
**No crypto logic** — `User` doesn't know what bcrypt is; verification is done by the `PasswordHasher` port.

#### `Endpoint` — where the webhook is sent *(domain/entities/endpoint.py)*
| Field | Type | Note |
|---|---|---|
| `workspace_id` | `UUID` | who it belongs to |
| `url` | `EndpointURL` (VO) | http/https |
| `secret` | `str` | for HMAC-SHA256 signing |
| `event_types` | `list[EventType]` (VO) | which events it accepts (Phase 3: normalized into the `endpoint_subscriptions` table) |
| `is_active`, `failure_count`, `max_failure_count` (default 5) | | the health circuit |

Methods: `accepts_event()`, `record_failure()` (deactivates + raises `MaxFailuresReachedError`
when the limit is reached), `record_success()` (resets the counter), `activate/deactivate`, `ensure_active()`.

#### `WebhookMessage` — what gets sent
`workspace_id`, `event_type` (VO), `payload: dict[str, Any]`, `id`, `idempotency_key?`, `created_at`.
`idempotency_key` serves for event deduplication (UK `(workspace_id, idempotency_key)` in the DB — Phase 3).

#### `MessageDelivery` — the delivery aggregate *(domain/entities/message_delivery.py)*
`webhook_message_id`, `endpoint_id`, `id`, `status` (`DeliveryStatus` StrEnum:
`pending/success/failed/dead_letter`), `attempt_count`, `next_retry_at?`, `completed_at?`,
`last_http_status?`, `last_latency_ms?`.
Methods: `begin_attempt()`, `mark_success()`, `mark_failed()`, `mark_dead_letter()`,
`can_retry()`, `schedule_retry()`.
**Retry delays:** `[60, 300, 1800, 7200]` s → 1min · 5min · 30min · 2h;
`can_retry()` = `attempt_count <= len(RETRY_DELAYS_SECONDS)` → 1 attempt + 4 retries
(all the delays are used, 5 attempts in total).

#### `DeliveryAttempt` — append-only log *(domain/entities/delivery_attempt.py)*
`message_delivery_id`, `attempt_number`, `status`, `id`, `http_status_code?`,
`response_body?`, `latency_ms?`, `attempted_at`. One row per HTTP attempt —
recorded once and never changed again; no methods, no retry state.

#### `ApiKey` — who makes the request *(domain/entities/api_key.py)*
`workspace_id`, `key_hash` (SHA-256, never raw), `name`, `is_active`, `last_used_at?`,
`expires_at?`. Methods: `validate()` (raises `ApiKeyInactiveError`/`ApiKeyExpiredError`),
`record_usage()`, `revoke()`.

#### `Workspace` — the isolation container
`name`, `owner_id` (the `User` UUID), `id`, `created_at`.

### 5.3 Value Objects — decision: **inline in the entity**

VOs live in the file of the entity where they are used (like `endpoint.py`), not in `value_objects/*.py`
(the folder remains unused). All are `@dataclass(frozen=True)` with validation in
`__post_init__`:

| VO | In file | Validation |
|---|---|---|
| `Email` | `user.py` | has `@` and `.` → otherwise `InvalidEmailError` |
| `Password` | `user.py` | length `Security.MIN/MAX_PASSWORD_LENGTH` → `WeakPasswordError`. **Transient** — never stored, only the hash goes to `User` |
| `EndpointURL` | `endpoint.py` | starts with `http://`/`https://` → `InvalidEndpointURLError` |
| `EventType` | `endpoint.py` | format `resource.action` → `InvalidEventTypeError` |

### 5.4 The exception hierarchy and the HTTP mapping

```
HookforgeError  (domain — business)
├── InvalidEndpointURLError      → 422
├── InvalidEventTypeError        → 422
├── MaxFailuresReachedError      → (internal)
├── EndpointInactiveError        → 409/403
├── ApiKeyInactiveError          → 401
├── ApiKeyExpiredError           → 401
├── UserAlreadyExistsError       → 409
├── UserInactiveError            → 403
├── InvalidEmailError            → 422
├── InvalidCredentialsError      → 401  (generic — anti enumeration)
├── WeakPasswordError            → 422
└── ApiKeyNotFoundError          → 404  (covers "missing" + "not yours")

ApplicationError  (application — mechanism, application/exceptions.py)
├── InvalidTokenError            → 401
├── ExpiredTokenError            → 401
└── RevokedTokenError            → 401
```

**Why they are separated:** see [§13](#13-key-decision-register) — the heuristic "is there a domain
entity for this thing?". `ApiKey` has an entity → errors in the domain; a token (JWT) has no entity → errors in
application.

---

## 6. Authentication & Authorization (Phase 2)

### 6.1 Two mechanisms that coexist → one `AuthContext`

```
1. JWT  → for HUMANS (dashboard / login session)
   Authorization: Bearer <access_jwt>

2. API key → for MACHINES (programmatic integration)
   Authorization: ApiKey hf_live_xxxxxxxxxxxx

Both resolve to:
   AuthContext(workspace_id, user_id | None, method: "jwt" | "api_key")
```

`AuthContext` is what every protected endpoint receives — the `workspace_id` inside it is
what filters every query (multi-tenant isolation).

### 6.2 Hashing — two different mechanisms on purpose

| | Passwords | API keys |
|---|---|---|
| **Algorithm** | bcrypt (cost 12) | SHA-256 |
| **Why** | low entropy → needs a slow hash + salt, adaptive | random 32B → high entropy; fast + deterministic SHA-256 is enough |
| **Lookup** | none (verify one-by-one) | O(1) with the `key_hash` index — the critical auth path |
| **Comparison** | `bcrypt.checkpw` | `hmac.compare_digest` (anti timing-attack) |

> bcrypt's 72-byte limit is handled **in the hasher** (infra), not in the domain — `BcryptPasswordHasher._encode` truncates identically in `hash` and `verify`.

### 6.3 The main flows

**Register** — atomic (user + workspace in one transaction):
```
POST /api/v1/auth/register {email, password, workspace_name}
  → Email VO valid?  ──no──► 422 InvalidEmailError
  → Password length OK? ──no──► 422 WeakPasswordError
  → Email taken? (UserRepository.get_by_email) ──yes──► 409 UserAlreadyExistsError
  → hash = PasswordHasher.hash(password)
  → User(email, password_hash) + Workspace(owner_id=user.id)
  → save both ATOMICALLY (one session, one commit)
  → 201 {user_id, workspace_id}        (no tokens — login separately)
```

**Login:**
```
POST /api/v1/auth/login {email, password}
  → user = UserRepository.get_by_email(email)
  → user is None OR verify(pw, hash) == False ──► 401 InvalidCredentialsError (generic!)
  → user.ensure_active() ──no──► 403 UserInactiveError
  → user.record_login()
  → _issue_token_pair: access (~15min) + refresh (~7d, has jti)
                       + RefreshTokenStore.store(jti, user_id, exp)   [Redis, TTL=exp]
  → 200 TokenPair {access_token, refresh_token, token_type, expires_in}
```

**Refresh + rotation (reuse detection):**
```
POST /api/v1/auth/refresh {refresh_token}
  → claims = TokenService.decode(token)   (signature + exp; Invalid/Expired → 401)
  → claims.token_type == "refresh"? ──no──► 401 InvalidTokenError
  → RefreshTokenStore.exists(jti)? ──no──► 401 RevokedTokenError
       (unknown jti = possibly stolen → optional revoke_all_for_user)
  → RefreshTokenStore.revoke(jti)         (rotation: burn the old one — single-use)
  → _issue_token_pair (new jti)
  → 200 new TokenPair
```

**API key auth (every request to a protected endpoint):**
```
Authorization: ApiKey hf_live_<raw>
  → key_hash = sha256(raw)
  → ApiKeyRepository.get_by_hash(key_hash) ──None──► 401
  → api_key.validate()      (ApiKeyInactive/Expired → 401)
  → api_key.record_usage()  (last_used_at = now)
  → AuthContext(workspace_id, user_id=None, method="api_key")
```

### 6.4 Refresh token store (Redis)

A mechanism, **not a domain entity** → the `RefreshTokenStore` port lives in `application/ports/`, not
in `domain/repositories/`. It works with primitives (jti, user_id, expires_at), zero imports from
the domain.

The key schema:
- `refresh:{jti}` → `str(user_id)` with TTL = (exp − now)  *(primary)*
- `user_refresh:{user_id}` → set of `{jti…}`  *(secondary, for `revoke_all_for_user`)*

Operations: `store / exists / revoke / revoke_all_for_user`.

### 6.5 Rate limiting (Redis, fixed-window)

`RateLimiter.check(key, limit, window_seconds) -> RateLimitResult{allowed, remaining, retry_after}`.
The caller builds the key: `login:{ip}`, `api:{workspace_id}`. Applied especially to
`/auth/login` + `/auth/register` against brute-force → `429 + Retry-After`.

**Known limitations (future upgrade):** `INCR`→`EXPIRE` race (fix: Lua script or
`SET … NX`); bursts up to 2× the limit at window boundaries (fix: sliding-window-log / token-bucket).

### 6.6 Security checklist

1. Passwords (bcrypt) ≠ API keys (SHA-256) — don't mix them up.
2. Raw secrets **once**: passwords never plaintext; the raw API key is returned only at creation.
3. The `hf_live_…` prefix on API keys → identification + secret-scanning on GitHub.
4. Minimal JWT: claims `sub, jti, type, exp, iat`; validate signature + `exp` + `type`.
5. Refresh rotation + reuse detection (unknown jti = theft signal).
6. **Anti user-enumeration:** login/register return a generic error + similar timing.
7. Timing-safe compares (`hmac.compare_digest`) for API keys.
8. Rate limiting on the auth endpoints.
9. Secrets from env (`pydantic-settings`); `JWT_SECRET` never in git; `.env` in `.gitignore`.
10. HTTPS in prod (out of scope for now).

---

## 7. Webhook Engine (Phase 3)

The heart of Hookforge: the developer sends an event, Hookforge passes it to all the endpoints
that accept it, signs it, retries if it fails, and logs every attempt.

### 7.1 Dispatch flow

```
POST /events/send { event_type: "order.created", payload: {...}, idempotency_key: "..." }
        │
        ▼
  does the idempotency_key exist for this workspace?
    ├── Yes → return the existing message (no re-dispatch)
    └── No  → save the WebhookMessage
        │
        ▼
  Finds the workspace's ACTIVE endpoints that accept "order.created"
  (get_active_by_event_type → JOIN endpoint_subscriptions)
        │
        ▼
  For each endpoint:
    ├── Creates MessageDelivery(status=pending)
    ├── Signs the payload with HMAC-SHA256 (endpoint.secret)
    ├── Creates a Celery task
    └── Queue → Redis
              │
              ▼
        Celery Worker
          ├── HTTP POST → endpoint.url (httpx)
          ├── Logs a DeliveryAttempt (append-only: status, http code, latency)
          ├── Success 2xx → MessageDelivery.status = success + endpoint.record_success()
          └── Failure     → MessageDelivery.status = failed  + endpoint.record_failure()
                  │
                  ▼
            can_retry()?  (on MessageDelivery)
              ├── Yes → schedule_retry (exponential backoff → next_retry_at)
              └── No  → MessageDelivery.status = dead_letter
```

### 7.2 Retry strategy (exponential backoff)

| Attempt | Delay | Total |
|---|---|---|
| 1 | 1 min | 1 min |
| 2 | 5 min | 6 min |
| 3 | 30 min | 36 min |
| 4 | 2 h | 2h 36min |
| final | `message_deliveries.status = dead_letter` | — |

The logic lives in `MessageDelivery` (`RETRY_DELAYS_SECONDS`, `can_retry`, `schedule_retry`) —
pure domain, Celery only executes the plan. Semantics: `can_retry()` =
`attempt_count <= len(RETRY_DELAYS_SECONDS)` → 1 attempt + 4 retries, all the delays are
used; after the 5th failure, `mark_dead_letter()`.

### 7.3 The components

- **HMAC-SHA256 signing:** every payload is signed with `endpoint.secret`; the receiver verifies
  the signature. `application/services/signature_service.py` emits the Stripe/Svix-style
  `t=<unix_ts>,v1=<hex_hmac>` header over `f"{t}."` + the raw body bytes — binding the
  timestamp into the digest is what makes an intercepted (body, header) pair unreplayable
  outside the receiver's tolerance window.
- **`MessageDelivery` (aggregate, new):** one row per (message, endpoint) — `status`
  (`pending / success / failed / dead_letter`), `attempt_count`, `next_retry_at`,
  `completed_at`, `last_http_status`, `last_latency_ms`. UK `(webhook_message_id, endpoint_id)`.
- **Dead-letter:** it is not a separate queue — `status = dead_letter` on `message_deliveries`
  when the retries run out; deliveries remain queryable for manual inspection/replay.
- **Delivery logs:** every `DeliveryAttempt` is an append-only row with FK
  `message_delivery_id` (status, HTTP code, response body, `latency_ms`, `attempted_at`).
- **Event subscriptions:** the `endpoint_subscriptions` table (UK `(endpoint_id, event_type)`)
  replaces the embedded `event_types` list; lookup is done with
  `get_active_by_event_type(event_type)` (renamed from `get_active_by_event_id`).
- **Idempotency:** `idempotency_key` on `webhook_messages` + UK
  `(workspace_id, idempotency_key)` — client-side retries don't create duplicate events.
- **Celery + Redis:** Redis as the broker; horizontally scalable workers (Phase 6).

---

## 8. Persistence & data

> **The complete schema of tables, constraints, indexes, and per-phase rollout:** [erd.md](erd.md).
> Three deployment models: OSS (DB at the client), Hookforge Cloud (multi-tenant on your AWS),
> licensed self-hosted (product DB at the client + control plane at yours).

### 8.1 ORM mapping — **Approach A** (separate models + mappers)

The domain entities are pure dataclasses (zero framework). SQLAlchemy needs
tables. The solution: **two classes per concept** + translation in the repo.

```
domain/entities/user.py   →  User       (pure dataclass + Email/Password VO)
infrastructure/.../models  →  UserModel  (SQLAlchemy 2.0, Mapped/mapped_column)

mappers (in the repo):
  to_domain(m: UserModel) -> User    # Email(m.email), …
  to_model(u: User) -> UserModel     # u.email.value, …
```

The mapper is the natural place where **value objects are flattened into a column and reconstructed**
(`Email(m.email)` ↔ `u.email.value`). Since the project uses VOs anyway, A fits it.

| Pro (A) | Con (A) |
|---|---|
| Domain 100% pure; you change the schema without touching the domain | Boilerplate: 2 classes + 2 mappers/entity |
| Explicit, easy to debug + mypy | Manual synchronization (forget a field → bug) |

> **Approach B** (imperative mapping) is kept "in the back pocket" as the elegant option for large
> scale; **Approach C** (declarative directly on the domain) is rejected — it breaks the purity.

### 8.2 Phase 2 tables

| Table | Key columns | Indexes/Constraints |
|---|---|---|
| `users` | id (PK), email, password_hash, is_active, last_login_at, created_at | `email` unique + index |
| `workspaces` | id (PK), name, owner_id → `users.id`, created_at | FK owner_id |
| `api_keys` | id (PK), workspace_id → `workspaces.id`, key_hash, name, is_active, last_used_at, expires_at, created_at | `key_hash` **unique + index** (the critical auth path) |

The webhook tables (`endpoints`, `endpoint_subscriptions`, `webhook_messages`,
`message_deliveries`, `delivery_attempts`) come in Phase 3 — their constraints/indexes are in
[erd.md](erd.md) §5 and [faza3.md](faza3.md).

**Gotchas:** Postgres-native `Uuid` (not string) · `DateTime(timezone=True)` → `timestamptz`,
the domain uses **aware** `datetime.now(UTC)` (don't mix aware/naive) · the models share the
same `Base.metadata`.

### 8.3 Transactions — Unit of Work at the boundary

**The critical rule:** repos **never** call `commit()`. Only **the request boundary** (DI
`get_db_session`) does `commit`/`rollback` once. The atomicity of `register` comes from **a
single session** shared between `UserRepository` + `WorkspaceRepository` + **one commit** —
if the workspace fails, everything rolls back (no user is left without a workspace).

With Approach A, `save()` uses `session.merge()` (upsert), not `add()`, because a new
*detached* `Model` is built every time. The session: `expire_on_commit=False` (mandatory in async
— otherwise lazy-reload → `MissingGreenlet`).

### 8.4 Alembic (async)

`alembic init -t async` → in `env.py` import `Base` + **all the models** (otherwise
autogenerate produces an empty migration) → `target_metadata = Base.metadata` → URL from `Settings` (keep
`+asyncpg`). Always **review** autogenerate (it misses server defaults / some constraints).

### 8.5 Anti-corruption boundary

Every exception/object from an external library (`jwt.*`, `asyncpg.*`, `redis.*`, `sqlalchemy.*`)
**is caught inside the adapter** and translated into an application exception or a domain entity. Nothing
from `infrastructure/` leaks upward. A concrete example (JWT):

```
infrastructure:  PyJWT raises jwt.ExpiredSignatureError
        │  JwtTokenService TRANSLATES it (anti-corruption)
        ▼
application:     ExpiredTokenError      ← the TokenService port knows it
        ▼
presentation:    exception handler → HTTP 401
```

---

## 9. Cross-cutting concerns

### 9.1 Multi-tenancy
`Workspace` is the unit of isolation. Every query is filtered by `workspace_id`; a workspace
never sees another's data. The API key use cases already enforce this (`revoke`/`list`
are workspace-scoped; the same error for "missing" and "not yours" → no probing allowed).
Deep multi-tenancy (RBAC) shipped in Phase 6: `workspace_members` roles
(`OWNER`/`ADMIN`/`MEMBER`/`VIEWER`) enforced by the `require_role` /
`require_workspace_role` dependencies in `src/presentation/dependencies/rbac.py`.

### 9.2 Observability (Phase 4 + 6)
- **Live status:** WebSocket `/ws/deliveries` → real-time stream of statuses.
- **Analytics:** `GET /analytics/overview` & `/analytics/endpoints/{id}` (success rate, latency, volume).
- **Metrics:** `/metrics` → Prometheus → Grafana (`webhook_deliveries_total`,
  `webhook_delivery_duration_seconds`, `webhook_retries_total`, `webhook_dead_letter_total`, …).
- **Logs:** structured JSON → Sentry / ELK. **Health:** `/health` → Kubernetes liveness/readiness.

### 9.3 API versioning
The public contract is the `/api/v1` prefix; `/health` remains unversioned. Phase 6
shipped the versioning *mechanism*: version-safe `operationId`s in
`src/presentation/api/main.py` (a route under `/api/v2/` gets a `v2_`-prefixed id),
so a future `/v2` mount of the same handlers introduces no collisions — no breaking
change is forced, and the current contract stays `/v1`.

### 9.4 Configuration
`Settings` (pydantic-settings, `src/infrastructure/config/settings.py`) reads from
`.env` via prefixed groups: `DB_*` (host/port/name/user/password — or a full
`DATABASE_URL` override with `+asyncpg`), `REDIS_*`, `AUTH_*` (`AUTH_SECRET_KEY` as
`SecretStr`, token TTLs, `bcrypt_rounds`), `RATELIMIT_*`, plus `CELERY_*`, `HTTP_*`,
`SMTP_*`, `APP_*`, `LOGGING_*`, `SENTRY_*`, and `METRICS_*`. `@lru_cache` over
`get_settings()`.

---

## 10. End-to-end flow

From registration to the delivery of a webhook (the full, cross-phase picture):

```
1. REGISTER   POST /api/v1/auth/register → User + Workspace (atomic)
2. LOGIN      POST /api/v1/auth/login    → TokenPair (access + refresh)
3. API KEY    POST /api/v1/api-keys      → raw key (once: hf_live_…)
4. ENDPOINT   POST /api/v1/endpoints     → Endpoint(url, secret) + endpoint_subscriptions [Phase 3]
5. SEND       POST /api/v1/events/send   → check idempotency_key → WebhookMessage
                  → MessageDelivery(pending) for each endpoint + Celery tasks      [Phase 3]
                  │
                  ▼  Celery worker
6. DELIVER    HMAC sign → HTTP POST → endpoint.url   (every attempt → DeliveryAttempt log)
                  ├── 2xx → MessageDelivery.status = success
                  └── fail → retry (backoff) → … → MessageDelivery.status = dead_letter
7. OBSERVE    WS /ws/deliveries (live) + GET /analytics/* (aggregated)           [Phase 4]
```

Every step after (3) is protected by `get_current_workspace` → `AuthContext`, and every
action is filtered by `workspace_id`.

---

## 11. Roadmap (6 phases)

| Phase | Weeks | Focus | Status |
|---|---|---|---|
| **1. Foundation** | 1–3 | Domain, architecture, tooling, CI/CD | ✅ completed |
| **2. Auth** | 4–6 | JWT, API keys, rate limiting, tests | ✅ completed |
| **3. Webhook Engine** | 7–12 | Dispatch, retries, Celery, Alembic, Docker | ✅ completed |
| **4. Dashboard** | 13–17 | WebSockets, analytics, replay, alerting | ✅ completed |
| **5. SDK** | 18–22 | Python + JS SDK, documentation | ✅ completed |
| **6. Production** | 23–28 | Multi-tenancy, monitoring, Kubernetes, security | ✅ completed |

---

## 12. Current implementation status

> **Verified against the code in `src/` on 2026-10-31** — all six backend phases are
> merged on `main`. This section is an *inventory*, not a checklist: it says what exists
> and what deliberately does not, so the gaps below are the real ones rather than
> not-yet-written ones.
>
> **If you are updating this document, update this section or delete it.** It spent a
> long stretch frozen at mid-Phase-2 — listing `Settings`, the SQLAlchemy repositories,
> `jwt_token_service.py`, the routers and the entire test suite as "missing" while all
> of them were shipped and merged — which made the one section a reader trusts most the
> only one that was wrong. The dated header above is there so the next reader can tell
> at a glance whether to believe it.

### 12.1 What is built

| Layer | Inventory |
|---|---|
| **Domain** | 13 entities · 14 repository interfaces (ABC) · 3 domain services (`ApiKeyGenerator`, `InvitationTokenGenerator`, `ssrf_policy`) · the full business exception hierarchy · 6 constant groups (`Security`, `RateLimitDefaults`, `DatabaseDefaults`, `AlertDefaults`, `MembershipDefaults`, `InvitationDefaults`) |
| **Application** | 14 use-case modules · 10 ports · 3 application services (`SignatureService`, `WebhookUrlGuard`, `RecordAudit`) · 9 DTO modules · `ApplicationError` → `TokenError` → `Invalid/Expired/RevokedTokenError` |
| **Infrastructure** | `Settings` (12 prefixed groups) · `Database`/`RedisConnection` · 15 SQLAlchemy models + mappers · 14 `SqlAlchemy*Repository` · `BcryptPasswordHasher` · `JwtTokenService` · `RedisRateLimiter` · `RedisRefreshTokenStore` · `HttpxWebhookSender` · `DnsHostResolver` · SMTP sender/notifier · Celery app + 5 tasks + Beat schedule · Redis pub/sub publisher + subscriber · logging / metrics / Sentry / worker observability |
| **Presentation** | 11 routers (27 OpenAPI paths + `/health`, `/readyz`, `/metrics`, `/ws/deliveries`) · 11 Pydantic schema modules · 6 dependency modules (auth, RBAC, DB, Redis, rate limit, providers) · central exception handlers · 4 pure-ASGI middlewares (request id, metrics, security headers, body-size limit) |
| **Tests** | 498 collected — 373 unit (no DB/Redis) + 125 integration (real Postgres + Redis), including a `security` marker for the tenant-isolation / RBAC / SSRF / header regressions |

**Migration chain** (one per phase that changed the schema; Phase 5 added none):

```
f868eb41a423  auth_tables      →  users, workspaces, api_keys
4c14ba5395ff  phase3_engine    →  endpoints, endpoint_subscriptions, webhook_messages,
                                  message_deliveries, delivery_attempts
52fc24d6df2e  phase4_dashboard →  alert_rules, alert_notifications, replay_jobs,
                                  delivery_stats_daily
9d08d4b55012  phase6_multiuser →  workspace_members, invitations, audit_logs
```

**Beat schedule:** `scan_pending_retries` (the retry engine), `evaluate_alert_rules`,
`aggregate_delivery_stats` (daily crontab), `refresh_active_endpoints_gauge`.

The web dashboard is a separate deliverable with its own six phases, all merged —
see [frontend/overview.md](frontend/overview.md); this document covers the service.

### 12.2 Known limitations (tracked, not forgotten)

These are deliberate deferrals with a named fix, not oversights. Most carry the same note
at the site in the code (`tasks.py`, `dispatch_event.py`, `webhook_url_guard.py`,
`main.py`), so neither copy can drift alone; the rest are tracked in
[security-audit.md](security-audit.md) § Known gaps.

| # | Limitation | Where | The durable fix |
|---|---|---|---|
| 1 | `process_delivery` holds a DB transaction (and its pooled connection + the delivery row lock) open across the outbound HTTP POST, and builds a fresh engine + httpx client per invocation | `workers/tasks.py` docstring | Two-phase: claim the row and commit, POST outside any transaction, record the result in a second transaction; plus worker-process-lifetime resources via `worker_process_init` |
| 2 | Dispatch enqueues the Celery task *before* the request transaction commits, so a rollback leaves ghost tasks | `use_cases/dispatch_event.py` | Enqueue-on-commit or an outbox table. Mitigated today by the 60 s `next_retry_at` rescue seed, which puts an orphaned row back under `ScanPendingRetries` |
| 3 | Rate limiting is a fixed window with an `INCR`→`EXPIRE` race and up to 2× burst at window boundaries | [§6.5](#65-rate-limiting-redis-fixed-window) | Lua script (or `SET … NX`) for atomicity; sliding-window-log / token-bucket for the burst |
| 4 | Per-workspace API rate limiting is reserved but unwired: `ratelimit.api_max` / `api_window` are defined and read by nothing, and `rate:api:{workspace_id}` appears only in the adapter's docstring. Live limiting is login/register only (per-credential + per-IP) | `config/settings.py`, `cache/redis_rate_limiter.py` | Build the reserved key in an API-scoped rate-limit dependency |
| 5 | The SSRF guard re-resolves before each POST but does not pin the connection to the validated IP, leaving a narrow DNS-rebinding TOCTOU window | `services/webhook_url_guard.py` | Pin the socket to the validated address |
| 6 | No MFA and no SSO — local accounts plus email invitations only | `use_cases/auth_use_cases.py` | Out of scope for the OSS product today |
| 7 | DB and Redis passwords are plain `str` in `Settings` (only ever interpolated into the never-logged connection/broker URL) | `config/settings.py` | `SecretStr`, as defense in depth against accidental logging |
| 8 | Audit-log immutability (INSERT/SELECT grants only) is a deployment recommendation, not enforced by the Helm chart | [security-audit.md](security-audit.md) | A migration or chart-managed grant |
| 9 | The API's `/metrics` shares the API port; it is blocked at the nginx ingress, so operators on other controllers must block it themselves | `api/main.py` | An internal port or scrape auth |
| 10 | `/api/v2` exists as a *mechanism* only (version-safe `operationId`s); the public contract is still `/v1` | [§9.3](#93-api-versioning) | Mount v2 handlers when a breaking change is actually needed |

The commercial layer — Hookforge Cloud, billing, the licensed control plane — is
**not built by design**; it is Phase 7+ and documented in [erd.md](erd.md) §6–7.

---

## 13. Key decision register

| # | Decision | Choice | Why (briefly) |
|---|---|---|---|
| 1 | Architectural style | Hexagonal + DDD tactical (Dependency Rule + Use Cases per resource) | Isolated core; rich modeling; pedagogical |
| 2 | Persistence now | SQLAlchemy + Alembic as of Phase 2 (auth tables only) | Integration tests need a real DB; teaches migrations early |
| 3 | ORM mapping | Approach A (separate models + mappers) | Domain 100% pure; VOs need translation anyway |
| 4 | Refresh tokens | Stored (Redis, TTL) + revocable + rotation | Enables logout/revoke + reuse detection |
| 5 | Hashing | bcrypt (passwords) vs SHA-256 (API keys) | Different entropy → different requirements; O(1) lookup for keys |
| 6 | Token exceptions | `application/exceptions.py` (not domain) | Token = mechanism (JWT), has no domain entity |
| 7 | Orchestration | Use Cases grouped per resource; Application Services only when logic is shared | Less ceremony than one Interactor per action |
| 8 | API key generation | Domain Service (`secrets` + `hashlib`) | Domain policy over `ApiKey`; stdlib is allowed in the domain |
| 9 | Value objects | Inline in the entity | Consistency with `endpoint.py`; the `value_objects/` folder was deleted from `src/domain/` |
| 10 | `RefreshTokenStore` | Port in `application/ports/`, not `domain/repositories/` | Mechanism, not a domain entity (there is no `RefreshToken` entity) |
| 11 | Delivery model (Phase 3) | `message_deliveries` (aggregate: status + retry state) + `delivery_attempts` (append-only log) | erd.md §9: "do not defer"; dead-letter as a status, not a separate queue |
| 12 | Idempotency (Phase 3) | `idempotency_key` on `webhook_messages`, UK `(workspace_id, idempotency_key)` | Client retries don't create duplicate events |

**Guiding heuristics:**
- *Is there a domain entity for this thing?* → yes: errors/repos in the domain; no: in application.
- *Depends on the outside / replaceable?* → **Port**. *Pure stdlib logic over the domain?* →
  **Domain Service**. *Orchestration of one action?* → **Use Case**. *Shared between use cases?* →
  **Application Service**.
- *Does a use case decide a business rule?* → no; move it to an entity/VO/Domain Service.

---

*Document generated from docs/ + the real code. Update it when phases are added or the key
decisions change — the ultimate truth remains in the code.*
