# Phase 6 — Production Ready (Weeks 23-28)

> **Goal:** Anyone can run Hookforge in production — real teams (roles, invitations, audit), true multi-tenant isolation, observability, and a Kubernetes deployment.

---

## What we're building

The production layer. Phases 2–4 built the engine and Phase 5 made it adoptable; Phase 6 makes it **operable by a team and deployable at scale**. Two threads run in parallel:

- **Product** — a workspace stops being one person's silo. Multiple users join a workspace with **roles** (`owner`/`admin`/`member`/`viewer`), are brought in by **email invitations**, and every state-changing action is written to an **immutable audit log**. The single-owner assumption baked into the auth path (`get_by_owner`) is replaced by real M:N **membership**, and membership is *verified* on every request so a valid token can never reach a workspace the caller doesn't belong to.
- **Operations** — structured JSON logging + Sentry, Prometheus metrics + Grafana, health/readiness probes, horizontal scaling (many API pods + many Celery workers, one Beat), and first-class **Kubernetes/Helm** self-hosting — plus an OWASP security pass and API-versioning strategy.

By the end of this phase:

1. a user can belong to **many workspaces** and a workspace has **many members** with different roles — via `workspace_members` (M:N, `role`), with `workspaces.owner_id` kept as the creator (erd.md §9);
2. an admin can **invite** someone by email; the invite is a hashed-token row in `invitations`; accepting it creates the user if needed and inserts a `workspace_members` row — **idempotently**;
3. every mutating action writes an **immutable `audit_logs` row** (`actor_user_id`, `action`, `resource_type`, `resource_id`, `metadata` jsonb, `ip_address` inet);
4. **every request is membership-verified and role-gated** — `get_current_workspace` resolves the active workspace, confirms the caller is a member, and carries the role into `AuthContext`; a foreign/unknown workspace is a 404 (anti-enumeration);
5. the app emits **structured JSON logs** (request-id correlated) to stdout/Sentry and **Prometheus metrics** at `/metrics`, with a real **readiness** probe distinct from liveness;
6. the platform **scales horizontally** — stateless API pods, N Celery workers, a **singleton** Beat — deployed by a **Helm chart** (Deployments, a pre-install migration Job, Services/Ingress, ConfigMap/Secret);
7. an **OWASP Top-10 review** is documented, dependency/image scanning runs in CI, and **API versioning** (`/api/v1` + `/api/v2`, `X-API-Version` alt) has a real mechanism and deprecation policy.

---

## Before you start — current state

**Phase 5 is fully closed and merged** (`main` tip `Merge pull request #6 from Egz-on/phase5`; the SDKs, docs site, Postman, and release/contract CI landed). The **product schema is frozen at the Phase-4 state** — Phase 5 added no tables. Phase 6 is therefore the **first schema change since Phase 4** (Alembic head is `52fc24d6df2e_phase4_dashboard`), and it is **greenfield from the domain up** for three concepts (`WorkspaceMember`, `Invitation`, `AuditLog`) plus a large ops surface that does not exist anywhere yet.

The one existing seam that dominates this phase: **the entire multi-tenant model runs through a single-owner lookup.** `get_by_owner(user_id) -> Workspace | None` is called in exactly **two** places — the HTTP auth dependency and the WebSocket route — and there is no role, no membership, and no active-workspace selection. Everything below verified in code.

| State | Status | What remains for Phase 6 |
|---|---|---|
| `workspace_members` (M:N user↔workspace + `role`) | ✗ Not started | Entity (composite-key, no surrogate `id`), `Role` VO, `WorkspaceMemberRepository`, model, migration, use cases, routes |
| Role / RBAC (owner/admin/member/viewer) | ✗ Not started | `Role` `StrEnum`, `AuthContext.role`, a reusable `require_role(...)` dependency, the role×action matrix, new 403 exceptions |
| `invitations` (email invite, `token_hash`, `expires_at`) | ✗ Not started | Entity, `InvitationTokenGenerator` service, `EmailSender` port + adapter, invite/accept flow (idempotent), model, migration |
| `audit_logs` (immutable action record) | ✗ Not started | Entity (generalize `ReplayJob`), `resource_type`+`resource_id`+jsonb+inet, append-only repo, write-path threaded through mutating use cases |
| Multi-tenant isolation | ⏳ Query-layer scoping already enforced everywhere | **Membership *verification* of `AuthContext.workspace_id`** (the new trust boundary) + active-workspace resolution — today the workspace is trusted because it's the caller's *own owned* one |
| Structured logging + Sentry | ✗ Not started | Unconfigured stdlib `logging` (2 unconfigured `getLogger` call sites); no JSON, no request-id, no Sentry SDK/dep |
| Prometheus + Grafana | ✗ Not started | No `/metrics`, no `prometheus-client` dep, no counters; worker/beat have no HTTP server |
| Kubernetes / Helm / Terraform IaC | ✗ Not started | No manifests/charts/modules anywhere; only `docker-compose.yml` as the reference topology |
| API versioning (`/api/v2`) | ⏳ `/api/v1` applied **per-router** (no shared parent) | Versioning **mechanism** (shared handlers under both prefixes, version-safe `operation_id`), `X-API-Version` alt, deprecation policy |
| Horizontal scaling & health probes | ⏳ Stateless per-process in principle | `/health` is **liveness-only** (static `{"status":"ok"}`, no DB/Redis touch); no readiness probe; Beat-singleton is convention-only; DB pool fan-out unbounded |

### Infrastructure that already exists (from Phases 2–5 — don't recreate it)

Most of Phase 6 **extends** existing seams. Every row verified in code.

| Asset | Where | What Phase 6 does with it |
|---|---|---|
| Auth stack (`users`/`workspaces`/`api_keys`, JWT HS256 access 900 s / refresh 7 d, API-key `hf_live_…`) | `dependencies/auth.py`, `infrastructure/security/jwt_token_service.py` | Extend, don't rebuild; JWT claims are `{sub=user_id, jti, type, iat, exp}` — **no `workspace_id`** (the active-workspace gap) |
| The **single-owner seam** `get_by_owner(user_id)` | `dependencies/auth.py:60`, `routers/ws.py:52` (the only two callers) | Replace with membership resolution + verification; both call sites change together |
| `AuthContext` = `{workspace_id, user_id (None for API keys), method}` | `application/dtos/auth_dtos.py` | **Add `role`**; it is the single carrier of tenant identity into every use case |
| **Append-only audit precedent** `ReplayJob` (`workspace_id`, `actor_user_id`, written once, never mutated) | `entities/replay_job.py`, `use_cases/replay_delivery.py`, model `models.py` | **Generalize** into `AuditLog`; the create-and-`save` pattern is the audit write-path template |
| **Actor-gating precedent** — replay is JWT-only (`if context.user_id is None: 403`) | `routers/deliveries.py:159-165` | The model for "actor-required, API-keys-rejected" routes; RBAC generalizes it into `require_role` |
| Hashed-token pattern (`hf_live_` + `token_urlsafe(32)`, store `sha256` only, `hash_key` staticmethod) | `domain/services/api_key_generator.py` | The structural template (copy, don't extend) for `InvitationTokenGenerator` |
| Reusable `Email` VO (`__post_init__` validates, raises `InvalidEmailError`) | `entities/user.py` | Reuse verbatim for `Invitation.email` |
| Single `models.py`, single `Base.metadata` (12 models), no `relationship()`, app-generated UUIDs, `DateTime(timezone=True)`, JSONB precedent (`webhook_messages.payload`) | `infrastructure/database/models.py` | Add 3 models in the same file; **new**: `postgresql.INET` (never used before) |
| Mappers as paired free functions; repos never `commit()`, `merge`/`add`+`flush`, `IntegrityError`→domain-error in a SAVEPOINT | `repositories/mappers.py`, `sqlalchemy_*_repository.py` | Add mapper pairs + 3 repos following the exact split (mutable→`merge`, append-only audit→`add`) |
| Alembic async, head `52fc24d6df2e`, models auto-register in `env.py` | `alembic/`, `alembic/versions/` | One new migration `down_revision='52fc24d6df2e'` **+ the owner→member backfill** |
| Settings as per-concern `BaseSettings` (env prefixes `DB_/REDIS_/AUTH_/RATELIMIT_/CELERY_/HTTP_/SMTP_`), `SecretStr`, `@lru_cache get_settings()` | `infrastructure/config/settings.py` | Add `LoggingSettings`/`SentrySettings`/`MetricsSettings`/`AppSettings` (invite base URL) sub-settings |
| `SmtpNotificationSender` (stdlib `smtplib` over `asyncio.to_thread`, STARTTLS, `SecretStr`) | `infrastructure/notifications/` | The transport pattern for a **new** `SmtpEmailSender` (the existing port is `AlertChannel`-coupled) |
| Central `_STATUS_BY_EXCEPTION` (MRO-resolved, unmapped → 400) + uniform `{detail, code}` | `presentation/exception_handlers.py` | Register the new membership/invitation/permission errors (or they silently fall to 400) |
| `BodySizeLimitMiddleware` (pure-ASGI, 413) — the only middleware | `presentation/middleware.py` | The style for request-id / logging / metrics middleware |
| `docker-compose.yml` (db, redis, one-shot `migrate`, app, worker, beat; shared env anchor) | `docker/` | The reference topology to translate into a **Helm chart** |
| CI: `ci.yml` (ruff+mypy+pytest), `contract.yml` (openapi/vectors/JS-types **anti-drift gate**), `docs.yml`, `release-*`, `sdk-ci.yml` | `.github/workflows/` | Add a deploy/image + security-scan workflow; **regenerate `openapi.json` + JS types** for every new route |
| Phase-5 OpenAPI metadata (`servers`, `openapi_tags`, `generate_unique_id_function=route.name`) | `presentation/api/main.py` | Extend tags for new routers; make `operation_id` **version-safe** so `/api/v2` names don't collide |
| Reserved-but-unwired Redis key `rate:api:{workspace_id}` (erd.md §5) | `dependencies/rate_limit.py` (per-IP only today) | Wire the per-workspace API throttle (multi-tenant abuse control) |

---

## Architecture decisions

The load-bearing decisions for this phase. As in faza3/faza4/faza5, the reasoning is the point — several of these correct a naive first cut that would contradict `erd.md`.

| # | Decision | Choice | Reasoning |
|---|---|---|---|
| 1 | Membership model | A **first-class `WorkspaceMember` entity** keyed on the **composite natural PK `(workspace_id, user_id)`** — **no surrogate `id`** — mirroring `EndpointSubscriptionModel`; keep `workspaces.owner_id` as the creator | erd.md §5 (lines 358-363, 526) defines the PK as `(workspace_id, user_id)` with columns `role`, `created_at` and no `id`. A UUID-keyed table would violate the schema and let the same user be added twice. This is the one entity that deliberately **breaks** the "every entity has `id`" convention (§ *In-depth* A) |
| 2 | Active-workspace resolution | An **`X-Workspace-Id` header** resolved in `get_current_workspace` (default = the caller's membership when they have exactly one — back-compat for today's single-workspace users); workspace-management routes use an explicit `/workspaces/{workspace_id}/…` path | The access JWT carries only `sub=user_id` — with N workspaces per user there is otherwise no way to know which workspace a request targets. A header keeps every existing data-plane path unchanged (no breaking re-prefix); switching workspace needs no token re-issue (§ *In-depth* B) |
| 3 | Membership is a **trust boundary** | `get_current_workspace` **verifies** the caller is a member of the resolved `workspace_id` **before** any downstream query; unknown/foreign → **404** | Today `AuthContext.workspace_id` is trusted because it is the caller's *own owned* workspace. Under M:N a valid JWT + a foreign `workspace_id` would otherwise yield full cross-tenant access, since every repo blindly filters by the `workspace_id` it's handed. This is the single most security-critical change (§ *In-depth* C) |
| 4 | Role model | `Role` `StrEnum` (`owner`/`admin`/`member`/`viewer`) stored as plain `String`; the role lives on `WorkspaceMember` and is carried into `AuthContext.role` | Mirrors `AlertChannel`: adding a role needs no migration. Threading role through `AuthContext` reuses the existing single-carrier-of-tenant-identity pattern (§ *Roles*) |
| 5 | RBAC enforcement point | A **reusable presentation dependency** `require_role(min_role)` reading `AuthContext.role`, plus per-write use-case guards where `viewer` read-only can't be expressed by a coarse gate; new domain errors mapped to **403** in `_STATUS_BY_EXCEPTION` | Replaces the ad-hoc inline `if context.user_id is None: 403`. Keep authorization **decisions** in the domain/use case and the **gate** in presentation; never raise `HTTPException` from a use case (§ *In-depth* E) |
| 6 | API keys under RBAC | API keys **retain their current data-plane capability** (back-compat); actor-required / audited **management** routes (members, invitations, role changes, audit-log read) are **JWT-only** and reject API keys (403), extending the replay precedent. **No `role` column on `api_keys`** (deferred) | Downgrading existing keys to a role would break integrations that create endpoints today. `audit_logs.actor_user_id` is NOT NULL (erd.md §5), so a role-less, user-less key cannot be the actor of an audited human action — so those actions stay human-only (§ *In-depth* F) |
| 7 | Invitations table | A **full `invitations` table** (erd.md §12 Q6), storing **`token_hash` (UK) only — no `status`/`accepted_at`**; acceptance is **idempotent** via the `workspace_members` UK + `expires_at`; the row survives acceptance for auditability | erd.md §5 defines exactly `{id, workspace_id, email, role, token_hash UK, expires_at, created_at}`. With no status column, double-redemption is prevented by the member UK, not a flag; revocation = delete-the-row + an `audit_logs` entry (§ *In-depth* H) |
| 8 | Invitation email | A **new `EmailSender` port** (`send(to, subject, body)`) + `SmtpEmailSender` adapter; the invite link is built from a new `AppSettings.public_base_url` | The existing `NotificationSender` port is **`AlertChannel`-coupled** (`send(channel: AlertChannel, destination, …)`) and scoped to alerts — it can't carry a plain recipient/link, and no base-URL setting exists today (§ *In-depth* H) |
| 9 | Audit logging | **Append-only `AuditLog`** generalizing `ReplayJob`: `action`, **`resource_type` + `resource_id`** (not a single "target"), `metadata` jsonb, `ip_address` inet; written explicitly in each mutating use case; **immutable** (repo has no update/delete; ideally a DB grant lacking UPDATE/DELETE) | erd.md §5 (lines 474-484) splits the target into `resource_type`+`resource_id` and gives it a surrogate `id`. There is no cross-cutting audit mechanism, so `actor_user_id`+`ip_address`+resource are threaded through the input DTO into every audited use case (§ *In-depth* G) |
| 10 | `ip_address` sourcing | Take `request.client.host` in presentation and thread it into the use case via the input DTO; run uvicorn with `--proxy-headers` + a **trusted** `forwarded-allow-ips` behind the ingress; never trust raw `X-Forwarded-For` | `rate_limit.py` already uses the socket peer IP and refuses `X-Forwarded-For` (attacker-controlled). Behind a load balancer that records the LB IP unless proxy headers are trusted; `ip_address` is a transport fact and must not leak into transport-agnostic use-case signatures except as data (§ *In-depth* J) |
| 11 | Structured logging + errors | **`structlog` JSON to stdout** + a **request-id correlation** middleware (pure-ASGI); one logging bootstrap at startup; **Sentry** via `sentry-sdk` initialized in the composition root (FastAPI **and** Celery integrations) | Twelve-factor logs to stdout; the container runtime ships them. Request-id ties a request's logs together; Sentry captures the unhandled tail the `{detail, code}` handler already swallows to `internal_error` |
| 12 | Metrics exposure | `prometheus-client`; **`/metrics` is NOT on the public data-plane** (separate internal port or scrape-only auth + network policy); **never label metrics with `workspace_id`**; worker/beat use **multiprocess** exposition (or a pushgateway) | Unauthenticated `/metrics` on `:8000` leaks tenant cardinality; per-workspace labels are both a cardinality bomb and a cross-tenant info leak. Celery has no HTTP server, so worker-origin counters (`webhook_deliveries_total`, …) need their own exposition (§ *In-depth* K) |
| 13 | Health probes | Split **liveness** (`/health`, static) from **readiness** (`/readyz`, checks DB `SELECT 1` + Redis `PING`) | K8s must not route traffic to a pod whose Postgres/Redis is unreachable; the current static `/health` can't express that (§ *Kubernetes*) |
| 14 | Horizontal scaling | Stateless API pods scale freely; **N Celery workers** scale out; **Beat is a singleton** (`replicas=1`, `Recreate`, or a leader lock); bound DB connection fan-out with **explicit pool sizing** and a pooler (PgBouncer) | The engine is already stateless per-process and retry state is DB-driven (faza3). Two Beats double-fire (duplicate retries **and** duplicate alert emails). N pods × default pool (5+10) can exhaust Postgres `max_connections` (§ *In-depth* I) |
| 15 | IaC | A **Helm chart** (Deployments for app/worker, a singleton beat, a **pre-install migration Job**, Services/Ingress, ConfigMap/Secret); a **Terraform AWS module** is the optional second track (erd.md §8, §11); the **Dockerfile must `COPY alembic/`** so the Job/initContainer can migrate | The compose stack is the topology; Helm is the standard OSS self-host artifact. Today the image copies only `src/` and alembic is bind-mounted by the `migrate` service — a cluster Job has no bind mount (§ *In-depth* — critic missing-area) |
| 16 | API versioning | Deliver the **versioning mechanism + policy**, not a forked app: shared handlers mounted under both `/api/v1` and `/api/v2`, a **version-safe `operation_id`** (else `route.name`-derived ids collide and SDK codegen breaks), `X-API-Version` header alternative, and a documented deprecation/sunset policy. **No breaking change is forced in Phase 6** | erd.md/faza6 call for `/v1`+`/v2`, but standing up a full duplicate surface with identical behavior doubles the SDK surface for no gain; `/v2` ships as the mechanism so the first real breaking change graduates cleanly (§ *API versioning*) |

---

## Expanded checklist

Organized by layer, then the ops surface (E–H). Phase 6 is greenfield for the three product concepts and the entire ops layer, so **everything here is real work** — all boxes start unchecked.

### A. Domain

- [x] `WorkspaceMember` entity (`entities/workspace_member.py`): `workspace_id`, `user_id`, `role: Role`, `created_at` — **no `id`** (composite natural key); behavior `change_role(new_role)`, guard `ensure_can_manage_members()` (admin+, raises `InsufficientRoleError`)
- [x] `Role` VO — `StrEnum` (`OWNER`/`ADMIN`/`MEMBER`/`VIEWER`) with an ordering helper (`can_act_as(min_role)`, reads `MembershipDefaults.ROLE_ORDER`), same-file as `WorkspaceMember`
- [x] `Invitation` entity (`entities/invitation.py`): `workspace_id`, `email: Email`, `role: Role`, `token_hash: str`, `expires_at: datetime`, `id`, `created_at`; behaviors `is_expired(now) -> bool`, `ensure_valid(now)` raising `InvitationExpiredError` — **no status field** (erd.md §5)
- [x] `AuditLog` entity (`entities/audit_log.py`): `workspace_id`, `actor_user_id`, `action: str`, `resource_type: str`, `resource_id: UUID | None`, `metadata: dict`, `ip_address: str | None`, `id`, `created_at` — behavior-free, append-only (generalize `ReplayJob`)
- [x] `InvitationTokenGenerator` domain service (`domain/services/invitation_token_generator.py`): stdlib `secrets.token_urlsafe(32)` + `hf_inv_` prefix → `(raw, sha256_hex)`; `hash_key` staticmethod for lookup (copy `api_key_generator.py`)
- [x] Repository interfaces (ABC, all `async`): `WorkspaceMemberRepository`, `InvitationRepository`, `AuditLogRepository` (append-only, no update/delete). `get_by_owner` kept. **`WorkspaceRepository.list_for_member` deferred to C** — unused by Phase 6 routes, and adding it as an `abstractmethod` before its concrete impl would make `SqlAlchemyWorkspaceRepository` un-instantiable (single-membership resolution is served by `WorkspaceMemberRepository.list_for_user`)
- [x] New exceptions under `HookforgeError`: `NotAMemberError` (404 — anti-enumeration), `InsufficientRoleError` (403), `WorkspaceMemberNotFoundError` (404), `DuplicateWorkspaceMemberError` (409), `CannotRemoveOwnerError` (409), `InvitationNotFoundError` (404), `InvitationExpiredError` (410). `DuplicateInvitationError` **intentionally omitted** — no pending-invite policy added, stays erd-faithful (§ *In-depth* H)
- [x] Constants: `MembershipDefaults.ROLE_ORDER` (role ordering) + `InvitationDefaults.EXPIRY_HOURS` (72h) in `domain/common/constants.py`

### B. Application

- [x] `WorkspaceMemberUseCases` — grouped: `list(workspace_id)`, `get(workspace_id, user_id)`, `change_role(actor, workspace_id, user_id, role)`, `remove(actor, workspace_id, user_id)` — audited, **cannot remove/demote the owner** (`_ensure_not_owner` via `WorkspaceRepository.owner_id`); role-gating itself lands with `require_role` in D
- [x] `InvitationUseCases` — `create(actor, workspace_id, email, role)` → mint token, save `Invitation`, `EmailSender.send` the link, write `AuditLog`; `list(workspace_id)`; `accept(raw_token, *, password, ip_address)` → re-hash → `get_by_token_hash` → `ensure_valid` → find-or-create user → insert `WorkspaceMember` (**idempotent** — get-first, second accept no-ops, no 2nd audit) → write `AuditLog`; `revoke(actor, workspace_id, invitation_id)` → delete + audit
- [x] `AuditLogUseCases.list(workspace_id, *, action/resource_type/since/until/limit/offset)` — workspace-scoped, newest-first; the admin+ gate lands with `require_role` in D
- [x] Extend `AuthUseCases.register` — create the **owner `WorkspaceMember`** row alongside `User`+`Workspace`, in the **same** unit of work — **DEFERRED to C**: only functional/safe once the concrete `WorkspaceMemberRepository` + provider wiring exist and the auth cutover ships; the plan sequences it "after the backfill migration". Landing it now needs an optional-repo seam that is a latent lockout footgun, so it ships atomically in C *(shipped — see §C; `register` saves the owner member in `src/application/use_cases/auth_use_cases.py`)*
- [x] A shared `RecordAudit` helper (`application/services/record_audit.py`) composing `AuditLogRepository` — threaded into the **new** member/invitation use cases now. **Threading into the existing endpoints/api-keys/alert-rules CRUD is DEFERRED to D** (couples to routes sourcing `request.client.host` into `AuditContext`; RecordAudit is the ready seam for that mechanical retrofit)
- [x] Port `EmailSender` (`application/ports/email_sender.py`): `async send(to: str, subject: str, body: str) -> None`; contract: destination validated, never an open relay
- [x] DTOs (`@dataclass(frozen=True, slots=True)`): `member_dtos.py` (`MemberView`, `RoleChangeInput`), `invitation_dtos.py` (`InvitationInput`, `InvitationView`, `InvitationCreatedResult` — raw token/link **once**, `InvitationAcceptResult`), `audit_dtos.py` (`AuditLogView`, `AuditContext` carrying `actor_user_id`+`ip_address`)

### C. Infrastructure

> **Split of C:** the **data plane** (models, migration+backfill, mappers, repos, email adapter) is delivered below. The **ops plane** (observability adapters + their settings + per-workspace throttle) needs 3 new deps (`structlog`, `sentry-sdk`, `prometheus-client`) and is wired in D/§E step 8 — it is deferred to land **with** that wiring. Data-plane integration tests are written but were not executed this session (no Docker/Postgres); validated offline via Postgres-dialect DDL rendering + migration compile + pytest collection.

- [x] 3 SQLAlchemy models **added to the single `models.py`**: `WorkspaceMemberModel` (composite PK `(workspace_id, user_id)`, no `id`, CASCADE on workspace), `InvitationModel` (`token_hash` UK), `AuditLogModel` (`metadata_`→`JSONB` column `metadata`, `ip_address`→**`INET`**, `(workspace_id, created_at DESC)` index) — `INET` import added
- [x] A new Alembic migration `9d08d4b55012` on head `52fc24d6df2e` for the 3 tables + constraints/indexes **+ the owner→member backfill** (`INSERT INTO workspace_members SELECT id, owner_id, 'owner', now() FROM workspaces`); `downgrade()` drops in reverse — § *In-depth* D
- [x] Domain ↔ ORM mappers (`mappers.py`): `Role` `StrEnum` ↔ string, `Email` VO ↔ string, jsonb passthrough, **INET→`str` coercion** (asyncpg returns an `ipaddress` object); `workspace_member_to_*`, `invitation_to_*`, `audit_log_to_*`
- [x] SQLAlchemy repos: `SqlAlchemyWorkspaceMemberRepository` (`merge` on composite PK in a SAVEPOINT; `IntegrityError`→`DuplicateWorkspaceMemberError`), `SqlAlchemyInvitationRepository` (`get_by_token_hash`; plain `merge` — the only UK is the collision-free 256-bit `token_hash`), `SqlAlchemyAuditLogRepository` (**`add`+`flush`, append-only**, `order_by(created_at.desc())` + filters, no update/delete). Registered in `__init__` `__all__`
- [x] Adapter `SmtpEmailSender` (implements `EmailSender`) via a **shared `_smtp.send_email_sync` helper** (stdlib `smtplib` over `asyncio.to_thread`, STARTTLS, `SecretStr`); `SmtpNotificationSender` refactored to reuse it; the token travels only inside the link in `body`
- [x] Config: `AppSettings` (`APP_`, `public_base_url`) composed via `default_factory` — the one config the data plane/invitation flow needs
- [x] **[ops plane → D/§E]** Structured logging (`observability/logging.py`, `structlog` JSON + request-id) — API wired in D; worker wired in §E (`celeryd_init`/`worker_process_init` bootstrap + request-id propagated on the Celery task headers)
- [x] **[ops plane → D/§E]** Sentry init (`observability/sentry.py`, FastAPI + Celery integrations, DSN-guarded) — API `init_sentry` in D; worker `init_celery_sentry` (CeleryIntegration) on `celeryd_init` in §E; shared PII scrubbing
- [x] **[ops plane → D/§E]** Metrics (`observability/metrics.py`, `prometheus-client` multiprocess) — `/metrics` mount in D; §E records the five worker series + `active_endpoints_count` and exposes them via the worker's multiprocess server
- [x] **[ops plane → D/§E]** `LoggingSettings`/`SentrySettings`/`MetricsSettings` + per-workspace `RateLimitSettings` fields — deferred with the modules they configure *(shipped — see `settings.py`: `LOGGING_`/`SENTRY_`/`METRICS_` groups + `RATELIMIT_API_MAX`/`RATELIMIT_API_WINDOW`)*
- [ ] **[ops plane → D]** Wire the per-workspace API rate limit (`rate:api:{workspace_id}`) keyed on `AuthContext.workspace_id` — lives in the auth/rate-limit presentation dependency

### D. Presentation

> **D is complete and validated against a real Postgres/Redis** — 311 unit + 112 integration tests pass, including cross-tenant-isolation 404s, the role gates (viewer/member/API-key 403s), the invite→accept flow, owner protection, revoke-on-remove, and full back-compat. OpenAPI + JS SDK types regenerated. The one remaining sub-item — **audit threading into the existing endpoints/api-keys/alert-rules CRUD** — is a *B*-checklist item (§ Application), not part of this D list; it stays deferred (the security-sensitive audit of members/roles/invitations is fully covered).

- [x] Router `members`: `GET/PATCH/DELETE /api/v1/workspaces/{workspace_id}/members[/{user_id}]` — admin+, JWT-only via `require_workspace_role` (the workspace is the resource: membership+role verified against the PATH id)
- [x] Router `invitations`: `POST/GET /api/v1/workspaces/{workspace_id}/invitations`, `DELETE .../invitations/{id}` (admin+), and a **public** `POST /api/v1/invitations/accept` — the raw token is **never** returned (emailed to the invitee only), token stripped from the create response
- [x] Router `audit`: `GET /api/v1/workspaces/{workspace_id}/audit-logs` (filter by action/resource_type/since/until + pagination) — admin+
- [x] `AuthContext` gains `role`; `get_current_workspace` resolves + **verifies** membership (via the shared `resolve_active_membership` primitive) and loads the role; `routers/ws.py` got the same swap; `register` creates the owner `WorkspaceMember`
- [x] Reusable RBAC deps in `dependencies/rbac.py`: `require_role(min_role, jwt_only=False)` (header/single-membership; data-plane) + `require_workspace_role(min_role)` (path-based, management, JWT-only). **Applied to existing writes** — endpoints/keys/alert-rules manage = admin+, events/send = member+, replay = member+ & JWT-only (replaces the ad-hoc guard); reads open; API keys keep data-plane capability. **Member removal auto-revokes the removed user's pending invitations** (§H decision)
- [x] Pydantic schemas: `member_schemas.py`, `invitation_schemas.py` (create response omits the raw token; lists hide `token_hash`), `audit_schemas.py`
- [x] Middleware: `RequestIdMiddleware` (correlation id in a contextvar + echoed) + `MetricsMiddleware` (Prometheus `api_requests_total`, route-template path label, **no `workspace_id` label**) alongside `BodySizeLimitMiddleware` — all pure-ASGI
- [x] `main.py`: `/health` (liveness) split from `/readyz` (DB `SELECT 1` + Redis `PING` → 200/503); `/metrics` (`include_in_schema=False`, internal); `configure_logging` + `init_sentry` in `lifespan`; new routers + `_OPENAPI_TAGS`; **version-safe `operation_id`** (v2-prefixed) as the `/api/v2` mechanism (no forced breaking change; v1 ids/openapi.json unchanged). Observability adapters: `infrastructure/observability/{logging,sentry,metrics}.py` (structlog JSON + request-id, DSN-guarded Sentry, 6 Prometheus series); config `LoggingSettings`/`SentrySettings`/`MetricsSettings` added
- [x] Exception → HTTP: added the new errors to `_STATUS_BY_EXCEPTION` — `NotAMemberError` 404, `InsufficientRoleError` 403, `WorkspaceMemberNotFoundError` 404, `DuplicateWorkspaceMemberError` 409, `CannotRemoveOwnerError` 409, `InvitationNotFoundError` 404, `InvitationExpiredError` 410, `InvalidRoleError` 422

### E. Observability (logging, Sentry, metrics)

- [x] JSON logs on stdout, request-id on every line, correlated across API and (via task headers) worker — `configure_logging` on `celeryd_init`/`worker_process_init`; the API's request-id rides the Celery task headers (`CeleryTaskQueue` → `task_prerun` binds it into `request_id_ctx`)
- [x] Sentry capturing unhandled errors in API + worker; PII scrubbing (no payloads/secrets/tokens in events) — `init_celery_sentry` (CeleryIntegration) on `celeryd_init`, DSN-guarded; `send_default_pii=False` + `max_request_body_size="never"` + `include_local_variables=False`
- [x] The six metrics wired: `webhook_deliveries_total`, `webhook_delivery_duration_seconds`, `webhook_retries_total`, `webhook_dead_letter_total`, `active_endpoints_count`, `api_requests_total` — **no `workspace_id` label** (worker series recorded in `tasks.py` from the delivery outcome — the use case stays Prometheus-free; the gauge refreshed by a Beat tick)
- [x] A Grafana dashboard JSON (delivery throughput, success rate, p50/p95 latency, dead-letter rate, API RPS/error rate) checked into `deploy/monitoring/`
- [x] `/metrics` reachable by Prometheus but not the public data-plane — API `/metrics` `include_in_schema=False` + `METRICS_ENABLED`-gated; the worker exposes its own server on `METRICS_WORKER_PORT` (multiprocess) on an internal port; scrape config in `deploy/monitoring/prometheus.yml` (the K8s NetworkPolicy lands in §F)

### F. Deployment & IaC (Kubernetes / Helm)

- [x] Dockerfile: `COPY alembic/` + `alembic.ini` so a cluster migration Job can run (previously only `src/` was copied)
- [x] Helm chart (`deploy/helm/hookforge/`): Deployments for **app** (readiness `/readyz`, liveness `/health`) and **worker** (scalable, multiprocess metrics), a **singleton beat** (`replicas=1`, `Recreate`), a **pre-install/pre-upgrade migration Job** hook (weight -5 hook Secret carrying only `ALEMBIC_DATABASE_URL` → weight 0 Job) with an `initContainer` alternative for the dev DB, Services + Ingress (TLS), ConfigMap (non-secret env) + Secret (`AUTH_SECRET_KEY`, DB/Redis creds, `SENTRY_DSN`, SMTP). Validated with `helm lint --strict` + `helm template | kubeconform` across external-DB and in-cluster scenarios
- [x] Explicit DB pool sizing (`DB_POOL_SIZE`/`DB_MAX_OVERFLOW`/`DB_POOL_TIMEOUT`/`DB_POOL_RECYCLE` → `DatabaseSettings`, wired into `create_async_engine`) and PgBouncer guidance; HPA for app/worker (CPU); PodDisruptionBudgets (app/worker; beat is singleton so none); resource requests/limits on every workload
- [x] `values.yaml` documenting external vs in-cluster Postgres/Redis (external is the production default; optional in-cluster `postgres`/`redis` for dev). **Terraform AWS module deferred** — the optional second track (erd.md §11); this phase ships the Helm track
- [x] `docs/self-hosting.md` — replaced the "K8s is Phase 6" admonition with the real Helm chart + monitoring sections (MkDocs `--strict` builds clean)

### G. Security audit (OWASP)

- [x] OWASP Top-10 checklist documented (`docs/security-audit.md`, in the MkDocs nav, `--strict` clean): authz (RBAC + membership verification), injection (SQLAlchemy params), SSRF, secrets (`SecretStr`), rate limiting (per-IP live; per-workspace reserved — documented as a gap), security headers, invite-token hashing, audit immutability — with an honest "known gaps" section
- [x] **SSRF guard implemented** (faza3 §E was planned but never built — the audit found only scheme validation): pure `ssrf_policy` (blocks private/loopback/link-local/reserved/multicast/metadata + IPv4-mapped) + `WebhookUrlGuard` over a `HostResolver` port, enforced at endpoint registration/update **and** re-resolved at delivery (rebinding), with `HTTP_ALLOW_PRIVATE_TARGETS` opt-out and `UnsafeWebhookURLError`→422
- [x] `pip-audit` (Python) + `trivy` image + IaC-config scan in CI (`security.yml`, push/PR + weekly cron; fixed `pydantic-settings`→2.14.2, now clean); a `SecurityHeadersMiddleware` (HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, strict CSP with a `/docs`+`/redoc` exemption)
- [x] Membership-verification, cross-tenant, and role-escalation tests treated as security regressions — a `security` pytest marker tags the isolation/RBAC/SSRF/headers suites (`uv run pytest -m security`, 91 tests)

### H. Tests & CI

- [x] Unit (fakes): `Role` ordering / `require_role` (`test_membership_domain`, `test_rbac`); membership verification rejects a foreign workspace (`test_get_current_workspace`); `InvitationUseCases.accept` idempotent (`test_invitation_use_cases`); token hashing round-trip (`test_membership_domain`); `AuditLog` written per audited action (`test_workspace_member_use_cases`/`test_invitation_use_cases`/`test_audit_log_use_cases`); owner cannot be removed/demoted (`CannotRemoveOwnerError`)
- [x] Integration (real DB+Redis): the migration applies **and backfills** an owner member (`test_phase6_migration::test_migration_creates_tables_indexes_and_backfills_owner_members`); composite-PK + `token_hash` UK + `audit_logs` indexes asserted; cross-tenant isolation (`test_phase6_repositories`/`routers`); invitation accept end-to-end; `/readyz` returns 503 when Redis is down (`test_phase6_ops::test_readyz_is_503_when_a_dependency_is_down`)
- [x] Integration (HTTP, `test_phase6_routers`): member CRUD + role gates (viewer/member 403), invite→accept, audit-log listing scoped + admin-only, API-key rejected on management routes (403), owner-protection, foreign-workspace 404
- [x] **Contract regen**: `openapi.json` + `signature-vectors.json` verified current (`--check` passes); the JS SDK `types.ts` was **stale and regenerated** (`npm run codegen`, deterministic, package-lock clean) so `contract.yml` passes
- [x] CI: `ci.yml` unit+integration jobs run the RBAC/isolation suites (a `security` marker enables `-m security`, 91 tests); `security.yml` adds `pip-audit` + `trivy` image + IaC-config scan (fixed `pydantic-settings`→2.14.2); `deploy.yml` adds `helm lint`/`helm template`+`kubeconform` (both scenarios) and an image build; `docs.yml` keeps `--strict`

---

## Multi-tenancy & RBAC

Up to Phase 5 a user has exactly one workspace they own; the auth path resolves it with `get_by_owner`. Phase 6 turns this into true M:N with roles — and makes **membership a verified fact**, not an assumption.

```
Workspace A                         Workspace B
───────────                         ───────────
owner:   alice                      owner:   dana
members: alice(owner),              members: dana(owner),
         bob(admin),                         alice(viewer)   ← same alice, different role
         carol(member)
Endpoints: 5   API Keys: 2          Endpoints: 12  API Keys: 4

Full isolation — a member of A never sees B unless they are ALSO a member of B.
Every query is filtered by workspace_id, AND every request VERIFIES the caller is
a member of that workspace_id before the query runs.
```

### Roles (`workspace_members.role`)

| Role | Summary | Can send events | Manage endpoints / keys / alert-rules | Replay | Manage members / invites | View audit log | Delete workspace |
|---|---|:---:|:---:|:---:|:---:|:---:|:---:|
| `owner` | Full access; the creator | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `admin` | Manage resources + members | ✓ | ✓ | ✓ | ✓ (not the owner) | ✓ | ✗ |
| `member` | Operate: send + view + replay | ✓ | ✗ | ✓ | ✗ | ✗ | ✗ |
| `viewer` | Read-only dashboard | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |

> **Enforcement.** A coarse gate (`require_role(min_role)`) covers most routes; `viewer` read-only is enforced by requiring **`member`+** on every write route. Member-management and audit routes require **`admin`+** and are **JWT-only** (API keys → 403, extending the replay precedent). `owner`-only actions (delete workspace, change the owner) get an explicit domain guard. Role rank: `viewer < member < admin < owner`.

### The auth-resolution change (the heart of the phase)

```
Request  (Authorization: Bearer <jwt>  |  ApiKey hf_live_…)   [+ X-Workspace-Id: <ws>]
        │
        ▼
  get_current_workspace  (dependencies/auth.py)
    ├── JWT →  decode → user_id
    │         resolve active workspace:
    │           X-Workspace-Id present? use it  :  user's single membership (back-compat)
    │         ── VERIFY membership ──────────────────────────────────────────────┐
    │           WorkspaceMemberRepository.get(workspace_id, user_id)              │  ← NEW trust boundary
    │             None → NotAMemberError → 404  (anti-enumeration, never 403)      │
    │             found → role                                                     │
    │         AuthContext(workspace_id, user_id, role, method="jwt")  ◀───────────┘
    └── ApiKey → hashed lookup → AuthContext(workspace_id=key.workspace_id,
                                             user_id=None, role=None, method="api_key")
        │
        ▼
  require_role(min_role)  →  403 InsufficientRoleError if role < min_role
        │                     (API-key path: allowed on data-plane; rejected on management routes)
        ▼
  use case  (unchanged: filters every query by AuthContext.workspace_id)
```

> **Why 404, not 403, for a non-member.** A caller who is not a member of workspace *X* must not learn whether *X* exists — the same anti-enumeration rule the resource use cases already use (`_get_owned` returns `NotFoundError` for both missing and foreign). `InsufficientRoleError` (403) is only for a *member* who lacks the *role*.

---

## Invitation flow

```
Admin (JWT, admin+)              Hookforge                              Invitee
──────────────────              ─────────                              ───────
POST /workspaces/{id}/invitations
  { email, role }          →    require_role(admin)
                                mint (raw, token_hash)   (hf_inv_… + sha256)
                                INSERT invitations (token_hash, role, expires_at)
                                EmailSender.send(email, link=public_base_url/accept?token=raw)
                                write AuditLog(action="invitation.created", …)
                           →    201 { invitation_id }  (raw token NEVER returned to the admin)
                                                                    │
                                                        Email w/ link ──▶ Invitee clicks
                                                                    │
POST /api/v1/invitations/accept  { token: <raw>, password? }  ◀─────┘
        │
        ▼
  re-hash raw → get_by_token_hash → ensure_valid(now)  (not expired)
        ├── expired/unknown → 410/404
        └── ok → find_or_create User (by email; set password if new)
                 INSERT workspace_members (workspace_id, user_id, role)   ← idempotent via UK
                   duplicate → already a member → 200 (no-op), not 409 storm
                 write AuditLog(action="invitation.accepted", actor=invitee)
        │
        ▼
  200 { workspace_id, role }   (the invitation row STAYS — auditability, erd.md §12 Q6)
```

> **No `status` column (erd-faithful).** `invitations` has only `token_hash` as its uniqueness. Acceptance idempotency comes from the `workspace_members` UK `(workspace_id, user_id)`, and expiry from `expires_at` — not a status flag. Revocation is a **delete** of the row plus an `audit_logs` entry (the audit log now carries the durable record the ephemeral row used to). Adding a `status`/`accepted_at` column would **deviate from erd.md §5** and must be recorded there if chosen (§ *In-depth* H).

---

## Audit logging

```
Any mutating use case  (member add/remove, role change, invite create/accept/revoke,
                        endpoint/key/alert-rule CRUD)
        │  actor_user_id, ip_address arrive via the input DTO (AuditContext)
        ▼
  … perform the state change …
        │
        ▼
  AuditLog(workspace_id, actor_user_id, action="endpoint.deleted",
           resource_type="endpoint", resource_id=<uuid>,
           metadata={"url": "…"}, ip_address=<inet>)
        │
        ▼
  AuditLogRepository.save(log)   →  session.add + flush   (APPEND-ONLY; never update/delete)
        │  ── same request transaction as the action ──
        ▼   a rolled-back action leaves NO audit row (and vice-versa)
```

- **Immutability** — `AuditLogRepository` exposes `save` + `list_by_workspace` only; no update/delete. As defense-in-depth, the production DB role for the app can be granted `INSERT`/`SELECT` but not `UPDATE`/`DELETE` on `audit_logs`.
- **Same transaction as the action** — the audit row rides the request's single `AsyncSession` (`get_db_session` commits at the boundary), so audit and effect are atomic: no orphan audit rows, no unaudited effects.
- **Coverage is explicit** — there is no cross-cutting interceptor; each audited use case takes the `AuditContext` and writes the row. The plan enumerates the audited actions (§ *Application layer*) so coverage is not left inconsistent.

### Monitoring stack

```
Hookforge App / Worker
    │
    ├── Structured logs (JSON, request-id) → stdout → container runtime → Sentry / ELK
    │
    ├── Metrics (/metrics, internal) → Prometheus → Grafana
    │     ├── webhook_deliveries_total{status}          (worker)
    │     ├── webhook_delivery_duration_seconds         (worker, histogram)
    │     ├── webhook_retries_total                     (worker)
    │     ├── webhook_dead_letter_total                 (worker)
    │     ├── active_endpoints_count                    (gauge)
    │     └── api_requests_total{method,path,status}    (API middleware)   ← NO workspace_id label
    │
    ├── Sentry ← unhandled exceptions (API + Celery), PII-scrubbed
    │
    ├── Liveness  (/health)  → static ok  → K8s livenessProbe
    └── Readiness (/readyz)  → DB SELECT 1 + Redis PING → K8s readinessProbe
```

---

## Kubernetes architecture

```
                         Ingress (TLS)
                              │
                    ┌─────────┼─────────┐
                    ▼         ▼         ▼
                FastAPI   FastAPI   FastAPI      ← app Deployment (HPA, stateless)
                Pod #1    Pod #2    Pod #3         readiness /readyz · liveness /health
                    └─────────┼─────────┘
                              │
     pre-install: migration Job (alembic upgrade head) ── gates the rollout
                              │
                    ┌─────────┼─────────┐
                    ▼         ▼         ▼
                Celery    Celery    Celery        ← worker Deployment (HPA)
                Worker#1  Worker#2  Worker#3
                              │
                    ┌─────────┴─────────┐
                    ▼                   ▼
              Celery Beat  (replicas=1, Recreate)   ← SINGLETON — two Beats double-fire
                    │
           ┌────────┴────────┐
           ▼                 ▼
       PostgreSQL          Redis          (external RDS/ElastiCache or in-cluster)
       (+ PgBouncer)       db0=app state · db1=Celery broker
```

- **Migration ordering** — the compose `migrate` one-shot (which every service gates on via `service_completed_successfully`) becomes a **Helm pre-install/pre-upgrade Job** (or an initContainer). This requires the Dockerfile to `COPY alembic/` — it doesn't today.
- **Beat is a singleton** — enforced by `replicas=1` + a `Recreate` strategy (or a leader-election lock), not by convention. A second Beat re-fires `scan-pending-retries`/`evaluate-alert-rules` → duplicate deliveries and duplicate alert emails.
- **Connection fan-out** — each pod owns its own pool (SQLAlchemy default 5 + overflow 10). Size pools explicitly and front Postgres with PgBouncer so `N_pods × pool` can't exhaust `max_connections`.

---

## API versioning

```
/api/v1/endpoints     ← current, stable contract (the SDKs pin this)
/api/v2/endpoints     ← introduced when the first breaking change lands
Header alternative:   X-API-Version: 2
```

`/api/v1` is applied **per `include_router`** — there is no shared parent router to "bump". Phase 6 delivers the **mechanism and policy**, not a duplicate surface:

- **Shared handlers, two mounts.** A version-neutral router set is mounted under both prefixes; only endpoints that actually change get a v2-specific handler.
- **Version-safe `operation_id`.** `generate_unique_id_function` currently returns `route.name`; if v2 reuses v1 handler names the OpenAPI `operationId`s collide and SDK codegen breaks. Make it version-aware (e.g. prefix with the mount version) before adding `/api/v2`.
- **Deprecation policy.** A `Sunset`/`Deprecation` header on v1 once v2 exists; documented timeline; the SDKs' `/api/v1` pin means a v2 is a new SDK major (faza5 Decision #13).
- **No forced breaking change** in Phase 6 — `/v2` ships as the mechanism + docs so the current contract stays `/v1` and CI's `contract.yml` gate stays green (§ *Out of scope*).

---

## Domain layer

New for Phase 6 (contrast: much of faza3's domain was a reference — these are to be built).

### Entities

- **`WorkspaceMember`** (`entities/workspace_member.py`) — `workspace_id`, `user_id`, `role: Role`, `created_at`. **No `id`** — the identity *is* `(workspace_id, user_id)` (Decision #1, § *In-depth* A). Behavior `change_role(new_role)`; the "can't remove/demote the owner" rule lives in the use case (it needs the workspace's `owner_id`). VO `Role` (`StrEnum`, same file) with `can_act_as(min_role) -> bool` over the rank `viewer < member < admin < owner`.
- **`Invitation`** (`entities/invitation.py`) — `workspace_id`, `email: Email` (reused VO), `role: Role`, `token_hash: str`, `expires_at: datetime`, `id`, `created_at`. Behaviors `is_expired(now)`, `ensure_valid(now)` → `InvitationExpiredError`. **No status** (erd.md §5).
- **`AuditLog`** (`entities/audit_log.py`) — `workspace_id`, `actor_user_id`, `action: str`, `resource_type: str`, `resource_id: UUID | None`, `metadata: dict`, `ip_address: str | None`, `id`, `created_at`. Behavior-free append-only record — the `ReplayJob` template generalized.

### Repository interfaces (ABC, `async`)

| Repo | Key methods |
|---|---|
| `WorkspaceMemberRepository` | `save(member)`, `get(workspace_id, user_id) -> WorkspaceMember \| None`, `list_by_workspace(workspace_id)`, `list_for_user(user_id)`, `delete(workspace_id, user_id)` |
| `InvitationRepository` | `save`, `get_by_id`, `get_by_token_hash(token_hash) -> Invitation \| None`, `list_by_workspace(workspace_id)`, `delete(id)` |
| `AuditLogRepository` | `save(log)` (append-only), `list_by_workspace(workspace_id, filters) -> list[AuditLog]` — **no update/delete** |
| `WorkspaceRepository` (extended) | keep `get_by_owner` (creator); add `list_for_member(user_id)` if a "my workspaces" surface is exposed |

### Domain services & exceptions

- `InvitationTokenGenerator` (`domain/services/`) — copy `ApiKeyGenerator`: `generate() -> (raw, token_hash)`, `hash_key(raw)` staticmethod, `hf_inv_` prefix, `secrets.token_urlsafe(32)`.
- New `HookforgeError` subclasses with HTTP-mapping docstrings: `NotAMemberError` (404), `InsufficientRoleError` (403), `WorkspaceMemberNotFoundError` (404), `DuplicateWorkspaceMemberError` (409), `CannotRemoveOwnerError` (409), `InvitationNotFoundError` (404), `InvitationExpiredError` (410 or 409), `DuplicateInvitationError` (409, only if a pending-invite policy is added).

---

## Application layer

### Use cases

| Use case | Input → steps → output |
|---|---|
| `WorkspaceMemberUseCases.list/get` | `(workspace_id[, user_id])` → scoped read → `MemberView` |
| `WorkspaceMemberUseCases.change_role` | `(AuditContext, workspace_id, user_id, role)` → load member → guard (not the owner) → `change_role` → save → **audit** → `MemberView` |
| `WorkspaceMemberUseCases.remove` | `(AuditContext, workspace_id, user_id)` → guard (not the owner) → `delete` → **audit** |
| `InvitationUseCases.create` | `(AuditContext, workspace_id, email, role)` → mint token → save `Invitation` → `EmailSender.send(link)` → **audit** → `InvitationCreatedResult` (raw once) |
| `InvitationUseCases.accept` | `(raw_token, user_id \| registration)` → re-hash → `get_by_token_hash` → `ensure_valid` → find/create user → **insert member (idempotent via UK)** → **audit** → `{workspace_id, role}` |
| `InvitationUseCases.revoke` | `(AuditContext, workspace_id, invitation_id)` → scoped load → `delete` → **audit** |
| `AuditLogUseCases.list` | `(workspace_id, filters)` → newest-first scoped read → `list[AuditLogView]` |
| `AuthUseCases.register` (extended) | create `User` + `Workspace` + **owner `WorkspaceMember`** in one unit of work |
| Existing CRUD (extended) | endpoints/api-keys/alert-rules mutations take `AuditContext` and write an `AuditLog` |

> **Transaction boundary (unchanged rule).** No use case calls `commit()`; the request's single `AsyncSession` (`get_db_session`) commits at the boundary. `register` writing three rows and any use case writing an audit row all ride that one transaction — so effect and audit are atomic (§ *In-depth* D, G).

### Ports (impls in `infrastructure/`)

| Port | Contract | Impl (infra) |
|---|---|---|
| `EmailSender` *(new)* | `async send(to: str, subject: str, body: str) -> None` — validated recipient, not an open relay | `SmtpEmailSender` |

> The existing `NotificationSender` is **`AlertChannel`-coupled** (`send(channel: AlertChannel, destination, subject, body)`) and scoped to alerting — it cannot carry a plain recipient + invite link. Phase 6 adds a **distinct** `EmailSender` port; both adapters can share a low-level SMTP helper.

### DTOs (`@dataclass(frozen=True, slots=True)`)

`MemberView`, `RoleChangeInput`; `InvitationInput`, `InvitationView`, `InvitationCreatedResult` (raw token/link, shown once); `AuditLogView`; `AuditContext(actor_user_id, ip_address)` — the carrier that threads transport facts into audited use cases without leaking `Request` into the application layer.

---

## Infrastructure layer

### 1. SQLAlchemy models (added to the single `models.py`)

| Model | Table | Column notes |
|---|---|---|
| `WorkspaceMemberModel` | `workspace_members` | `workspace_id` FK+index, `user_id` FK+index, `role` (String), `created_at`; **composite PK `(workspace_id, user_id)`** — no `id` (mirror `EndpointSubscriptionModel`); `ondelete='CASCADE'` on `workspace_id` (a deleted workspace drops its memberships) |
| `InvitationModel` | `invitations` | `id` Uuid PK, `workspace_id` FK+index, `email` (String), `role` (String), `token_hash` (String) **UK**, `expires_at`, `created_at` |
| `AuditLogModel` | `audit_logs` | `id` Uuid PK, `workspace_id` FK+index, `actor_user_id` FK, `action` (String), `resource_type` (String), `resource_id` (Uuid, nullable), `metadata_` → **`JSONB`** (map to a non-reserved attr; `metadata` is reserved on the Declarative `Base`), `ip_address` → **`INET`** (nullable), `created_at`; composite index `(workspace_id, created_at DESC)` |

Conventions carry over: app-generated UUIDs (no server default), `DateTime(timezone=True)`, explicit `nullable=`, **no `relationship()`**, inline `Index()` with a reasoning comment. **New to the codebase:** `from sqlalchemy.dialects.postgresql import INET` — `ip_address: Mapped[str | None] = mapped_column(INET, nullable=True)` (a `str` column avoids asyncpg's `ipaddress`-object mapper friction; § *In-depth* J).

### 2. Alembic migration (+ backfill)

One new revision **on head `52fc24d6df2e`**. Create the 3 tables in FK order (both reference existing `workspaces`/`users`), then **backfill**:

```sql
INSERT INTO workspace_members (workspace_id, user_id, role, created_at)
SELECT id, owner_id, 'owner', now() FROM workspaces;
```

Without this, every existing user loses access the moment auth stops calling `get_by_owner` (§ *In-depth* D). `owner_id` is **kept** as the creator (erd.md §9). `downgrade()` drops indexes then tables in reverse.

### 3. Mappers, repos, adapters

- Mappers: `workspace_member_to_*` (`Role(m.role)` / `.value`), `invitation_to_*` (`Email` unwrap), `audit_log_to_*` (jsonb/inet passthrough).
- `SqlAlchemyWorkspaceMemberRepository` — `merge` on the composite PK; translate the `(workspace_id, user_id)` UK violation → `DuplicateWorkspaceMemberError` in a SAVEPOINT.
- `SqlAlchemyInvitationRepository` — `get_by_token_hash`; translate the `token_hash` UK violation.
- `SqlAlchemyAuditLogRepository` — **`session.add` + `flush`** (append-only, like `ReplayJob`); `list` uses `order_by(created_at.desc())`; **no** update/delete methods.
- `SmtpEmailSender` — reuse the `SmtpNotificationSender` transport; the invite link (`public_base_url` + raw token) is the only place the raw token travels.
- `infrastructure/observability/` — `logging.py` (structlog JSON + request-id contextvar), `sentry.py` (guarded init, FastAPI + Celery integrations), `metrics.py` (multiprocess registry + the six instruments).

### 4. Config (additions)

`LoggingSettings` (`LOGGING_`: level, json), `SentrySettings` (`SENTRY_`: dsn `SecretStr`, environment, traces_sample_rate), `MetricsSettings` (`METRICS_`: enabled, port), `AppSettings` (`APP_`: `public_base_url`), + `RateLimitSettings.api_max`/`api_window` wired to the reserved `rate:api:{workspace_id}` key. Composed onto root `Settings` via `default_factory` (existing pattern).

---

## Constraints & indexes (from erd.md §5)

| Type | Table | Rule |
|---|---|---|
| PK / UK | `workspace_members` | Composite PK `(workspace_id, user_id)` — the uniqueness *is* the key (no surrogate `id`) |
| UK | `invitations` | `token_hash` (the sole uniqueness; there is **no** `(workspace_id, email)` UK) |
| Index | `audit_logs` | `(workspace_id, created_at DESC)` — serves the workspace-scoped newest-first listing |
| Index | every workspace-scoped table | `(workspace_id)` — applies to `workspace_members`, `invitations`, `audit_logs` |

> Every workspace-scoped query is filtered by `workspace_id` (erd.md §5) **and** — the Phase-6 addition — the caller's membership of that `workspace_id` is verified first (Decision #3). The two together are what make isolation real rather than trusted.

---

## Presentation layer

### Routes

| Method | Route | Use case | Auth |
|---|---|---|---|
| GET | `/api/v1/workspaces/{workspace_id}/members` | `WorkspaceMemberUseCases.list` | jwt · admin+ |
| GET | `/api/v1/workspaces/{workspace_id}/members/{user_id}` | `.get` | jwt · admin+ |
| PATCH | `/api/v1/workspaces/{workspace_id}/members/{user_id}` | `.change_role` | jwt · admin+ (owner for owner) |
| DELETE | `/api/v1/workspaces/{workspace_id}/members/{user_id}` | `.remove` | jwt · admin+ |
| POST | `/api/v1/workspaces/{workspace_id}/invitations` | `InvitationUseCases.create` | jwt · admin+ |
| GET | `/api/v1/workspaces/{workspace_id}/invitations` | `.list` | jwt · admin+ |
| DELETE | `/api/v1/workspaces/{workspace_id}/invitations/{id}` | `.revoke` | jwt · admin+ |
| POST | `/api/v1/invitations/accept` | `.accept` | public (raw token) |
| GET | `/api/v1/workspaces/{workspace_id}/audit-logs` | `AuditLogUseCases.list` | jwt · admin+ |
| GET | `/health` | liveness | public |
| GET | `/readyz` | readiness (DB + Redis) | public (internal) |
| GET | `/metrics` | Prometheus | internal (scrape-only) |

### RBAC, middleware & wiring

- **`dependencies/rbac.py`** — `require_role(min_role)` reads `AuthContext.role` and raises `InsufficientRoleError` (403); API keys are allowed on data-plane routes and rejected on management routes.
- **Middleware** — request-id (correlation) → structured-log → Prometheus, alongside `BodySizeLimitMiddleware` (pure-ASGI). A security-headers middleware for the OWASP pass.
- **`main.py`** — split `/health`↔`/readyz`, mount `/metrics`, init logging+Sentry in `lifespan`, register new routers + `_OPENAPI_TAGS` (`members`, `invitations`, `audit`), add the `/api/v2` mount + version-safe `operation_id`.
- **Exceptions** — register the new errors in `_STATUS_BY_EXCEPTION`; the `{detail, code}` envelope is automatic.
- **Schemas** — never expose `token_hash`; the raw invite token/link appears only in the create response.

---

## In-depth clarifications — design decisions

### A) Why `WorkspaceMember` has no `id` (and breaks the entity convention on purpose)

Every other entity carries `id: UUID = field(default_factory=uuid4)`. `WorkspaceMember` deliberately does not: erd.md §5 defines its PK as the composite `(workspace_id, user_id)`, and `EndpointSubscriptionModel` is the in-repo precedent for a composite-PK join. A surrogate `id` would let the same `(workspace, user)` pair be inserted twice (two "memberships" for one person), defeating the UK that acceptance-idempotency relies on. So the natural key *is* the identity; the repo `merge`s on it and the entity is keyed by the pair. This is a conscious, documented exception — like faza4's "`delivery_stats_daily` is a read model, not a rich entity."

### B) Active-workspace selection — a header, not a token claim or a path re-prefix

The access JWT carries only `sub=user_id`; with N workspaces per user, *which* workspace a request targets is ambiguous. Three options: put `workspace_id` in the JWT (switching workspace then needs a token re-issue), re-prefix every route to `/workspaces/{id}/…` (a breaking change to the entire existing data-plane and every SDK call), or an **`X-Workspace-Id` header** resolved per request. The header wins: it leaves every existing path and the SDKs unchanged, needs no token churn to switch, and defaults cleanly — a user who belongs to exactly one workspace (i.e. everyone migrating from Phase 5) sends no header and keeps working. Workspace-management sub-resources still use an explicit `/workspaces/{workspace_id}/…` path (as faza6's invitation example shows) because there the workspace *is* the resource. A JWT `workspace_id` claim remains a viable future optimization if per-request header overhead ever matters.

### C) Membership verification is the real isolation boundary

Today `AuthContext.workspace_id` is trustworthy for a subtle reason: it was produced by `get_by_owner(caller)`, so it is definitionally the caller's own workspace. Every downstream repo then filters by it and isolation holds. Under M:N the workspace id arrives from the caller (header/path) and is **no longer self-certifying** — a valid JWT plus a foreign `workspace_id` would sail straight into another tenant's data, because the repos filter by whatever id they're handed. So `get_current_workspace` must actively **verify** membership (`WorkspaceMemberRepository.get(workspace_id, user_id)`) before any query and load the role. This single check is the load-bearing security change of the phase; everything else (role gates, audit) sits on top of it. A miss here is a full cross-tenant read/write, so it gets dedicated isolation tests treated as security regressions.

### D) The owner→member backfill — the migration that can't be skipped

The moment the auth path stops calling `get_by_owner` and starts requiring a `workspace_members` row, **every existing user is locked out** unless that row already exists. So the Phase-6 Alembic migration must, in the same revision, backfill an `owner` membership for every current `workspaces.owner_id` (`INSERT … SELECT id, owner_id, 'owner', now() FROM workspaces`). Ordering matters: create tables → backfill → *then* the auth-cutover code ships (so there is never a window where the new code runs against an un-backfilled table). `owner_id` is retained as the creator marker (erd.md §9) — it is not dropped. This is exactly the kind of "obvious in hindsight, catastrophic if missed" step that belongs in the plan, not discovered in staging.

### E) RBAC enforcement point — dependency for the coarse gate, use case for the nuance

The existing gate is ad-hoc: `if context.user_id is None: raise HTTPException(403)` inline in the replay handler. Phase 6 generalizes it to a **reusable `require_role(min_role)` dependency** reading `AuthContext.role` — clean for "this route needs admin". But some rules a coarse gate can't express: `viewer` read-only is "member+ on *every* write route" (enforced by putting `require_role(member)` on each), and "an admin may change roles but not the owner's, and may not remove the owner" is a *data-dependent* rule that needs the workspace's `owner_id` — so it lives as a domain guard in the use case (`CannotRemoveOwnerError`). The principle from faza3 holds: the use case *decides* (business `if`), the dependency *gates* (transport). New domain errors must be registered in `_STATUS_BY_EXCEPTION` or they silently degrade to 400.

### F) API keys under RBAC — unchanged for data, rejected for human actions

An API key has `user_id=None` and no role. Two facts collide with RBAC: role gates would block a role-less actor, and `audit_logs.actor_user_id` is NOT NULL (erd.md §5) so a key can't be the actor of an audited human action. The resolution keeps backward compatibility: API keys **retain their current data-plane capability** (they can still send events, manage endpoints — whatever they do today), because downgrading them to a role would break live integrations; and the **new management surface** (members, invitations, role changes, audit-log read) is **JWT-only**, rejecting API keys with 403 exactly as replay already does. So a key is unchanged for *tenant scoping* but is *not* automatically compatible with role gating or actor-attributed auditing — and that is by design, not an oversight. Giving keys an explicit `role` column (and a synthetic service-actor for auditing) is a deliberate future option, deferred to keep this phase's blast radius bounded.

### G) Audit coverage is manual — so enumerate it

There is no interceptor that magically audits every mutation; `ReplayJob` shows the pattern (the use case builds the record and `save`s it), and Phase 6 generalizes it, but coverage is only as complete as the list of use cases that opt in. So the plan **enumerates** the audited actions (member add/remove, role change, invite create/accept/revoke, endpoint/key/alert-rule CRUD) and threads `AuditContext(actor_user_id, ip_address)` into each via the input DTO. The audit write rides the same request transaction as the effect (§ D), giving atomicity. Immutability is enforced structurally (no update/delete on the repo) and, in production, by a DB grant lacking `UPDATE`/`DELETE` on `audit_logs`.

### H) The invitation lifecycle without a status column

erd.md §5 gives `invitations` exactly `{id, workspace_id, email, role, token_hash UK, expires_at, created_at}` — no `status`, no `accepted_at`, and `token_hash` as the only uniqueness. That shapes three behaviors: **(1) double-redemption** is prevented not by flipping a status but by the `workspace_members` UK — a second accept finds the member already exists and returns 200 (no-op), never a duplicate; **(2) revocation** is a delete of the invitation row plus an `audit_logs` entry (the audit log is now the durable record the erd's "keep the row for auditability" argument once needed the row for — that argument predates audit_logs); **(3) duplicate pending invites** to the same email are *not* structurally prevented (only `token_hash` is unique), so if a "one pending invite per email" policy is wanted it needs a new `(workspace_id, email)` partial UK — a **deviation from erd.md §5** that must be recorded there if adopted. The acceptance flow also has to handle a **non-existing invitee** (create the user + set a password) versus an existing one (attach membership) — faza6's outline showed the link but not this branch, so the plan pins it. The token itself is minted and stored exactly like an API key (raw `hf_inv_…` emailed once, only the sha256 persisted), and the email needs the **new `EmailSender` port** and a `public_base_url` setting to build the link (neither exists today).

> **Decision (from the Phase-6 B review):** because an accepted invitation is *not* consumed (the row survives, no status flag) and `expires_at` bounds it at `EXPIRY_HOURS`, a member who accepts, is later removed, and still holds the emailed link could **rejoin within the expiry window**. To close this, **member removal auto-revokes that user's pending invitation(s)** for the workspace: `WorkspaceMemberUseCases.remove` resolves the removed user's email (via `UserRepository`) and deletes matching `invitations` rows (via `InvitationRepository`) + writes an `invitation.revoked` audit entry. This lands in **Phase D** alongside the member-removal route (it needs the two extra repos wired into the member use case). Until then it is a documented, bounded (`EXPIRY_HOURS`) limitation.

### I) Horizontal scaling — what scales, what must not

The engine is already stateless per process and its retry state lives in Postgres (faza3), so API pods and Celery **workers** scale out freely. Two things don't: **Beat must stay a singleton** — a second Beat re-runs `scan-pending-retries` (duplicate deliveries) and `evaluate-alert-rules` (duplicate alert emails, the very storm faza4's per-rule cooldown works to avoid) — so Helm pins it to `replicas=1`/`Recreate` (or a leader lock), not convention. And **DB connections fan out**: each pod holds its own pool (default 5 + overflow 10), so `N_pods × pool` can blow past Postgres `max_connections`; the plan sizes pools explicitly and recommends PgBouncer. Readiness (`/readyz`) gates traffic so K8s never routes to a pod whose DB/Redis isn't reachable — the current static `/health` can't do that.

### J) `ip_address` — where it comes from and how it reaches the use case

`audit_logs.ip_address` is a transport fact. Two traps: **(1) behind a load balancer**, `request.client.host` is the LB's IP, not the client's — the app must run uvicorn with `--proxy-headers` and a **trusted** `forwarded-allow-ips` (the ingress only), because `rate_limit.py` deliberately refuses raw `X-Forwarded-For` (attacker-controlled) and blindly trusting it would let a caller forge the audited IP; **(2) layering** — the IP originates in presentation, but the audited use cases must stay transport-agnostic, so it travels as *data* inside `AuditContext` (the input DTO), never as a `Request` parameter into `application/`. `INET` is a brand-new column type for this repo (only `JSONB` was used before); a plain-`str` `INET` column avoids asyncpg returning `ipaddress` objects that the mappers would then have to juggle.

### K) `/metrics` — don't leak the tenant

A naive `/metrics` on the public `:8000` is two problems at once: it is unauthenticated (leaking request cardinality and internals), and if metrics are labeled with `workspace_id` it becomes both a cardinality bomb (unbounded label values) and a cross-tenant information leak (one scrape reveals every tenant's id and volume). So `/metrics` is **not** on the public data-plane (a separate internal port or scrape-only auth + a NetworkPolicy), and **no metric carries a `workspace_id` label**. The other half: the six intended series mostly originate in the **Celery worker/beat**, which have no HTTP server — instrumenting only the API would silently drop every delivery/retry/dead-letter metric. The worker uses a **multiprocess** Prometheus registry (or a pushgateway) so its counters are actually exposed.

---

## Security — notes

- **Membership verification before every query** (Decision #3, § C) — the primary isolation control; a foreign workspace is 404, never 403.
- **RBAC** — `require_role` gate + use-case guards; `owner`-only actions explicitly guarded; new permission errors mapped to 403.
- **API keys** — retain data-plane capability, rejected on actor-required management routes (§ F); no role escalation via a key.
- **Invitation tokens** — high-entropy raw token, **only the sha256 stored** (`token_hash` UK), emailed once, constant-time-safe lookup by hash; expiry enforced; the raw token never returned to the inviter or logged.
- **Audit immutability** — append-only repo + a DB grant without `UPDATE`/`DELETE` on `audit_logs`; PII-conscious `metadata` (ids/counts, not payloads/secrets).
- **`ip_address` trust** — `--proxy-headers` + trusted `forwarded-allow-ips`; never trust raw `X-Forwarded-For` (§ J).
- **`/metrics` exposure** — internal only; no `workspace_id` labels (§ K).
- **Per-workspace rate limiting** — wire the reserved `rate:api:{workspace_id}` key so one tenant can't exhaust shared capacity (multi-tenant abuse control).
- **Secrets** — `SecretStr` for the Sentry DSN and SMTP password; the existing JWT-algorithm allowlist and SMTP cleartext-auth refusal carry over.
- **Sentry PII scrubbing** — never send payloads, secrets, tokens, or the `Authorization` header to Sentry.
- **OWASP pass** — documented Top-10 checklist; `pip-audit` + image scan in CI; security-headers middleware (HSTS, `X-Content-Type-Options`, `Referrer-Policy`).

---

## Folder structure (Phase 6 additions)

```
src/
  domain/
    entities/          ★ workspace_member.py (+ Role VO), invitation.py, audit_log.py
    services/          ★ invitation_token_generator.py
    repositories/      ★ workspace_member_repository.py, invitation_repository.py,
                         audit_log_repository.py  (+ WorkspaceRepository extension)
    exceptions/        domain_exceptions.py (+ membership/invitation/permission errors)
    common/            constants.py (+ MembershipDefaults, InvitationDefaults)
  application/
    dtos/              ★ member_dtos.py, invitation_dtos.py, audit_dtos.py (AuditContext)
    ports/             ★ email_sender.py
    use_cases/         ★ workspace_member_use_cases.py, invitation_use_cases.py,
                         audit_log_use_cases.py  (+ audit threading into existing CRUD;
                         auth_use_cases.py: owner-member on register)
  infrastructure/
    database/
      models.py        (+ 3 models — same file; + INET import)
      repositories/    ★ sqlalchemy_workspace_member_repository.py,
                         sqlalchemy_invitation_repository.py,
                         sqlalchemy_audit_log_repository.py, mappers.py (+ new mappings)
    notifications/     ★ smtp_email_sender.py
    observability/     ★ logging.py, sentry.py, metrics.py
    config/            settings.py (+ Logging/Sentry/Metrics/App settings)
  presentation/
    api/v1/routers/    ★ members.py, invitations.py, audit.py
    api/v1/schemas/    ★ member_schemas.py, invitation_schemas.py, audit_schemas.py
    dependencies/      ★ rbac.py ; auth.py (membership resolve+verify), ws.py (same swap)
    middleware.py      (+ request-id, structured-log, metrics, security-headers)
    api/main.py        (+ /readyz, /metrics, new routers, /api/v2 mount, logging/Sentry init)
alembic/versions/      ★ <new_rev>_phase6_multiuser.py  (down_revision=52fc24d6df2e; + backfill)
deploy/                ★ helm/hookforge/ (Deployments, beat singleton, migration Job, Ingress),
                         monitoring/ (Grafana dashboard, Prometheus scrape), terraform/ (AWS, optional)
docker/                Dockerfile (+ COPY alembic/), docker-compose.yml
                       (monitoring shipped as deploy/monitoring/ + the Helm
                        ServiceMonitor, not as a compose prometheus/grafana demo)
docs/                  ★ security-audit.md ; self-hosting.md (K8s + monitoring)
.github/workflows/     ★ deploy.yml (image build/push + helm lint + pip-audit/trivy)
```

---

## Testing plan

### Unit (no DB — fake repos/ports)

- **RBAC:** `Role.can_act_as` ordering; `require_role` allows ≥min and 403s below; API-key path rejected on management routes.
- **Membership verification:** a JWT + foreign `workspace_id` → `NotAMemberError` (404); a member → correct role in `AuthContext`.
- **Invitations:** `accept` is idempotent (second accept → no duplicate member, 200); expired token → `InvitationExpiredError`; token hashing round-trips; a non-existing invitee creates the user.
- **Members:** owner cannot be removed/demoted (`CannotRemoveOwnerError`); role change writes an `AuditLog`.
- **Audit:** each audited use case emits exactly one `AuditLog` with the right `resource_type`/`resource_id`/`action`.

### Integration (real DB + Redis, `httpx.AsyncClient`)

- **Migration + backfill:** all four revisions apply; every pre-existing workspace gets an `owner` `workspace_members` row; composite PK + `token_hash` UK + `(workspace_id, created_at DESC)` index present.
- **Cross-tenant isolation:** a member of A cannot read/write B (404), even with a valid token and B's id in the header — the security regression test.
- **Invite→accept end-to-end:** create → email captured (fake `EmailSender`) → accept via raw token → member row created; second accept is a no-op.
- **Audit immutability:** rows are insert-only; `list` is workspace-scoped, newest-first, admin-only.
- **Readiness:** `/readyz` returns 200 when DB+Redis are up and 503 when Redis is stopped; `/health` stays 200 (liveness).

### Integration (HTTP, `ASGITransport`)

- Member CRUD + role gates (viewer → 403 on writes; member → 403 on member-management); invitation lifecycle; audit listing admin-only; API-key → 403 on management routes.

### Contract & CI

- Regenerate `openapi.json` (`scripts/export_openapi.py`), the JS SDK `types.ts`, and the signature vectors so `contract.yml` passes on the first Phase-6 PR (every new route changes the contract).
- `helm lint`/`helm template` render; `pip-audit`/`trivy` clean (or triaged).

---

## Dependencies

| Package / tool | Where | Status | Action |
|---|---|---|---|
| `structlog` | runtime | ✗ | Structured JSON logging |
| `sentry-sdk[fastapi,celery]` | runtime | ✗ | Error tracking (API + worker) |
| `prometheus-client` | runtime | ✗ | Metrics + multiprocess exposition |
| `psycopg`/`asyncpg` `INET` support | runtime | ✔ (`asyncpg`) | `postgresql.INET` column — no new dep, new usage |
| `smtplib`, `secrets`, `hashlib`, `hmac`, `ipaddress`, `logging` | stdlib | ✔ | Invitation tokens, email, ip handling |
| `pip-audit` | dev/CI | ✗ | Dependency vuln scan (OWASP) |
| `trivy` | CI action | ✗ | Image scan (OWASP) |
| Helm / `helm` CLI | deploy/CI | ✗ | Chart + `helm lint` in CI |
| Terraform (optional) | deploy | ✗ | AWS module (second track) |
| Prometheus + Grafana | deploy | ✗ | Monitoring stack (compose demo + K8s) |

> The **product schema** changes (3 tables), but the app gains only observability runtime deps; membership/invitation/audit ride entirely on stdlib + the existing stack.

---

## Out of scope (don't add these now)

- **`endpoint_secret_versions` / secret rotation** — in erd.md (§9, §12 Q5) but deferred since Phase 3; **not** a Phase 6 deliverable (a single `secret` column stands).
- **A hosted dashboard / web UI** — Phase 6 ships the multi-user *API* + ops; a front-end is separate.
- **Hookforge Cloud commercial tables** (`billing_accounts`, `subscriptions`, `plans`, usage) and **Postgres RLS** — Phase 7+ (erd.md §6, §12 Q1); `workspaces.billing_account_id`/`slug` stay unadded.
- **A licensed-self-hosted control plane** (`customers`, `licenses`, `installations`) — Phase 7+ (erd.md §7).
- **SSO / OAuth / SCIM / external IdP** — invitations + local accounts only.
- **A forced `/api/v2` breaking change** — Phase 6 delivers the versioning *mechanism* + policy; the current contract stays `/v1` (§ *API versioning*).
- **An API-key `role` column / synthetic service-actor auditing** — keys keep data-plane capability; management stays JWT-only (§ *In-depth* F).
- **A `status`/`accepted_at` column on `invitations`** — kept erd-faithful (`token_hash` only); acceptance is idempotent via the member UK (§ *In-depth* H).
- **Distributed tracing (OpenTelemetry)** — logs + metrics + Sentry are the Phase-6 observability set; tracing is a later add.
- **Multi-region / data-residency** — single region (erd.md §12 Q4).

---

## Recommended implementation order

1. **Domain** — `WorkspaceMember` (+ `Role`), `Invitation`, `AuditLog`, `InvitationTokenGenerator`, the repository interfaces, the new exceptions, the constants (unit-tested as written).
2. **Models + migration + backfill** — the 3 tables in `models.py`, an Alembic revision on head `52fc24d6df2e`, the owner→member backfill; verify constraints/indexes and that existing users are backfilled.
3. **Mappers + repos** — member/invitation/audit; the append-only vs merge split; UK→domain-error translation.
4. **Ports + adapters** — `EmailSender`/`SmtpEmailSender`; the observability adapters (`logging`, `sentry`, `metrics`).
5. **Auth cutover** — `AuthContext.role`; `get_current_workspace` membership resolve+verify; `require_role`; the `ws.py` swap; `register` owner-member. **Ship after the backfill migration is applied.**
6. **Use cases** — member management → invitations (create/accept/revoke) → audit listing → thread `AuditContext` into the existing CRUD use cases.
7. **Presentation** — members/invitations/audit routers + schemas + RBAC gates + middleware + `/readyz`/`/metrics` + exception mapping + `_OPENAPI_TAGS`.
8. **Observability wiring** — logging bootstrap + Sentry init in `lifespan`; the six metrics in API + worker; Grafana dashboard.
9. **IaC** — Dockerfile `COPY alembic/`; the Helm chart (Deployments, singleton beat, migration Job, Ingress, ConfigMap/Secret); pool sizing/PgBouncer; monitoring (shipped as `deploy/monitoring/` — Prometheus scrape config + Grafana dashboard — plus the Helm `ServiceMonitor`, instead of a compose Prometheus/Grafana demo).
10. **Security + CI** — the OWASP doc + security-headers; `pip-audit`/`trivy`, `helm lint`, the deploy workflow; **regenerate the contract** (`openapi.json`/JS types/vectors).
11. **API versioning** — version-safe `operation_id` + the `/api/v2` mount mechanism + deprecation docs.
12. **Tests** — unit alongside every step; integration (migration/backfill, isolation, invite flow, readiness) and the RBAC/isolation security regressions at the end.

---

## What we learn

- **Multi-tenant architecture** — workspace-scoped queries *plus* verified membership as the real isolation boundary (trusted vs verified tenant identity).
- **RBAC** — roles as a `StrEnum`, a reusable `require_role` gate vs data-dependent use-case guards, anti-enumeration (404 for non-members, 403 for wrong role).
- **Schema-faithful modeling** — a composite-key association entity with no surrogate id; an invitation lifecycle with no status column; `resource_type`+`resource_id` audit records.
- **Data migrations with a cutover** — backfilling existing owners into a new membership table *before* the auth path changes, so nobody is locked out.
- **Immutable audit logging** — append-only writes, DB-grant immutability, and the reality that coverage is manual (thread the actor + ip through each mutation).
- **Invitation flows** — hashed single-use-ish tokens, idempotent acceptance via a unique key, and building links from a configured base URL.
- **Observability** — structured JSON logs with request-id correlation, Sentry for the unhandled tail, Prometheus without high-cardinality tenant labels, and metrics that originate in a worker with no HTTP server.
- **Health probes** — liveness vs readiness, and why K8s needs a readiness check that touches its dependencies.
- **Horizontal scaling** — what scales (stateless pods, workers) and what must not (a singleton Beat), plus connection fan-out and pooling.
- **Kubernetes / Helm** — Deployments, a pre-install migration Job, singleton constraints, ConfigMap/Secret, and packaging an image that can migrate itself.
- **API versioning** — running `/v1` and `/v2` without forking the app, version-safe operation ids, and a deprecation policy the SDKs can track.
- **Security auditing** — an OWASP Top-10 pass over authz, injection, SSRF, secrets, rate limiting, and headers, backed by automated dependency/image scanning.
