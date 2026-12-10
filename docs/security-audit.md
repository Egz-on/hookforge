# Security Audit — OWASP Top 10

This document maps Hookforge's controls to the [OWASP Top 10 (2021)](https://owasp.org/Top10/)
and records the residual gaps. It is verified against the code, not the roadmap — where a
control is partial or a gap remains, it says so.

> **Threat model.** Hookforge is a multi-tenant, internet-facing service that makes
> **outbound HTTP** calls to user-supplied URLs and stores per-tenant secrets. The two
> highest-consequence risks are **cross-tenant access** (one workspace reading/writing
> another's data) and **SSRF** (a registered endpoint coercing the delivery worker into
> calling internal infrastructure). Both get dedicated controls and regression tests.

Security-regression tests carry the `security` marker — run them with `uv run pytest -m security`.

---

## A01 — Broken Access Control

**Controls.**

- **Membership is a verified trust boundary.** `get_current_workspace`
  (`presentation/dependencies/auth.py`) resolves the active workspace and **verifies the
  caller is a member** before any query; a foreign/unknown workspace is a **404**
  (anti-enumeration), never 403. This is the load-bearing multi-tenant isolation control.
- **Every query is workspace-scoped** and resource use cases resolve ownership with a
  `_get_owned` helper that returns the same "not found" for missing *and* foreign ids.
- **RBAC.** `dependencies/rbac.py` (`require_role` / `require_workspace_role`) gates writes
  at `member+`, and member/invitation/audit management at `admin+`. Owner-only actions have
  explicit domain guards (`CannotRemoveOwnerError`).
- **API keys are JWT-scoped for management.** Actor-required/audited routes (members,
  invitations, role changes, audit read, delivery replay) reject API keys with 403.

**Tests.** `test_get_current_workspace.py`, `test_rbac.py`, and the HTTP role-gate/isolation
tests (all `-m security`).

**Residual.** None material. Postgres row-level security is a defense-in-depth option
deferred to a later phase (app-layer scoping + membership verification is the control today).

## A02 — Cryptographic Failures

- **Secrets use `SecretStr`** for the JWT signing key, the SMTP password, and the Sentry
  DSN, so they never render in logs or reprs. The DB and Redis passwords are currently
  plain `str` (they are interpolated into the connection/broker URL, which is never
  logged) — promoting them to `SecretStr` is a tracked hardening item (see *Known gaps*).
- **JWT HS256 with a fixed algorithm allowlist** — `jwt.decode(..., algorithms=[self._algorithm])`
  (`infrastructure/security/jwt_token_service.py`) rejects `alg=none` / algorithm confusion.
- **Only hashes are stored.** API keys and invitation tokens are high-entropy raw values
  shown once; only their SHA-256 hash is persisted. **API-key** verification re-hashes the
  presented key and compares with `hmac.compare_digest` (constant-time,
  `dependencies/auth.py`). **Invitation** tokens are matched by an indexed equality lookup
  on the stored hash; the ~256-bit token entropy makes a hash-lookup timing side-channel
  non-exploitable.
- **Passwords** use bcrypt with a configurable cost (`bcrypt_password_hasher.py`,
  `AUTH_BCRYPT_ROUNDS`).
- **Webhook signatures** are HMAC-SHA256 over `{t}.{body}` (`signature_service.py`).
- **Transport** is TLS-terminated at the ingress (Helm `ingress.tls`); HSTS is set (A05).

## A03 — Injection

- **No string SQL.** Every query uses SQLAlchemy Core/ORM with bound parameters; repos map
  entities manually. Event payloads are stored as JSONB **data**, never executed.
- **Input validation** happens at the boundary with Pydantic v2 schemas (length/shape
  constraints from the domain constants); domain VOs re-validate (`EndpointURL`, `Email`,
  `EventType`).
- **Header/log injection** is bounded — the request-id is echoed verbatim but constrained,
  and structured logging emits JSON (no format-string interpolation of user data).

## A04 — Insecure Design

- **Hexagonal boundaries** keep business rules in the domain/use cases; the single
  transaction boundary lives at the composition root (repos never commit), so an audit row
  and its effect are atomic.
- **Idempotent invitation acceptance** (member UK, no status flag), **append-only audit**,
  **circuit breaker + dead-letter** on delivery, and a **body-size limit** middleware
  (memory-amplification DoS) are design-level safety controls.
- Retry state lives in Postgres (durable across worker/broker loss).

## A05 — Security Misconfiguration

- **Security headers** on every response — `SecurityHeadersMiddleware` stamps every routed
  response and the unhandled-500 handler stamps the one path that bypasses it (Starlette's
  outer `ServerErrorMiddleware`): `Strict-Transport-Security`, `X-Content-Type-Options:
  nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and a strict
  `Content-Security-Policy` (`default-src 'none'; frame-ancestors 'none'; base-uri 'none'`).
  The CSP is exempted only for `/docs` and `/redoc` (Swagger/ReDoc would break under it).
- **`/metrics` is internal** — no `workspace_id` labels (cardinality/leak), off the public
  data-plane (worker on a dedicated internal port; the API's shared-port `/metrics` is 403'd
  at the ingress via `ingress.denyMetricsPath`).
- **Sentry PII scrubbing** — `send_default_pii=False`, `max_request_body_size="never"`,
  `include_local_variables=False`, so payloads/tokens/secrets never leave.
- **SMTP** does STARTTLS before AUTH (`_smtp.py`); the password is unwrapped only for the
  `login` call.
- **Helm** splits non-secret env (ConfigMap) from secrets (Secret), runs a non-root-friendly
  image, and `automountServiceAccountToken: false`.

## A06 — Vulnerable and Outdated Components

- **`pip-audit`** (Python deps) and **Trivy** (container image + IaC misconfig) run in CI on
  every push/PR and on a **weekly schedule** (`.github/workflows/security.yml`).
- Dependencies are pinned via `uv.lock`.
- This audit fixed one finding: **`pydantic-settings` bumped `2.14.1 → 2.14.2`**
  (GHSA-4xgf-cpjx-pc3j); `pip-audit` is now clean.

## A07 — Identification and Authentication Failures

- **bcrypt** password hashing (configurable cost).
- **Per-IP login/register rate limiting** — fixed-window, `429 + Retry-After`
  (`dependencies/rate_limit.py`); it uses the **socket peer** and refuses raw
  `X-Forwarded-For` (only trusted behind a proxy with `--proxy-headers` + a trusted
  `forwarded-allow-ips`).
- **Short access-token TTL** (900 s) + **refresh-token rotation & revocation** by `jti`
  (`redis_refresh_token_store.py`).
- **Invitation tokens** are high-entropy, hashed at rest, and expire (`EXPIRY_HOURS`);
  member removal auto-revokes pending invites.

**Residual.** No MFA / SSO / external IdP (local accounts + invitations only) — deferred to a
later phase. **Per-workspace API rate limiting is reserved but not wired** — only per-IP
login limiting is live today; the `rate:api:{workspace_id}` key is reserved for a follow-up.

## A08 — Software and Data Integrity Failures

- **Signed webhooks** (HMAC-SHA256) let receivers verify authenticity/integrity; the signing
  scheme has **committed test vectors** and a `contract.yml` anti-drift gate.
- **Immutable audit log** — the repository exposes only `save` + `list` (no update/delete).
  DB-grant immutability (INSERT/SELECT only on `audit_logs`) is a **deployment
  recommendation**, not enforced by the chart.
- The OpenAPI/SDK contract is drift-gated in CI.

## A09 — Security Logging and Monitoring Failures

- **Structured JSON logs** with a **request-id correlated across the API and the worker**
  (propagated on the Celery task headers).
- **Immutable audit log** of mutating actions carries `actor_user_id` + `ip_address`
  (`INET`), written in the same transaction as the effect.
- **Sentry** captures unhandled errors in the API **and** the worker; **Prometheus** metrics
  + a real **readiness** probe (`/readyz`) surface health.
- Logging is **PII-conscious** — no payloads, tokens, or secrets in log lines or metrics.

## A10 — Server-Side Request Forgery (SSRF)

Webhook delivery makes outbound calls to user-supplied URLs, so SSRF is a first-class risk.

- **Address policy** (`domain/services/ssrf_policy.py`, pure) blocks any target that is
  loopback, private (RFC 1918), link-local (incl. the `169.254.169.254` cloud-metadata
  endpoint), reserved/documentation/CGNAT, multicast, unspecified, or otherwise not a
  globally-routable public unicast address — including IPv4-mapped IPv6.
- **`WebhookUrlGuard`** (`application/services/webhook_url_guard.py`) composes that policy
  with a `HostResolver` port and enforces it in **two** places (defense in depth):
  **registration/update** (block before storing) and **delivery** (re-resolve right before
  the POST — DNS-rebinding defense; a blocked target is never connected to).
- **Scheme allowlist** — `EndpointURL` accepts only `http(s)://`.
- **Self-hoster opt-out** — `HTTP_ALLOW_PRIVATE_TARGETS=true` disables the guard for
  deployments that legitimately deliver to internal receivers. Leave it **false** on any
  internet-facing / multi-tenant instance.

**Tests.** `test_ssrf_policy.py`, `test_webhook_url_guard.py`, the sender rebinding test, and
the HTTP end-to-end block (`test_phase6_security.py`) — all `-m security`.

**Residual.** The delivery-time re-resolution is not IP-pinned, so a **narrow DNS-rebinding
TOCTOU window** remains between the guard's lookup and httpx's connect. Registration-time
blocking plus delivery re-checks reduce this to a precise-timing attack; full closure would
require pinning the connection to the validated IP.

---

## Automated scanning & regression suite

| Check | Tool | Where | Gate |
|---|---|---|---|
| Python dependency CVEs | `pip-audit` | `security.yml` | **blocking** (push/PR + weekly) |
| Container image CVEs | Trivy (`image`) | `security.yml` | report-only (tighten once triaged) |
| IaC misconfiguration | Trivy (`config`) | `security.yml` | report-only (tighten once triaged) |
| Helm lint / template / kubeconform | Helm + kubeconform | `deploy.yml` | **blocking** |
| Isolation / RBAC / SSRF / headers | pytest (`-m security`) | `ci.yml` unit+integration | **blocking** |

## Known gaps (tracked)

1. **Per-workspace API rate limiting** is reserved (`rate:api:{workspace_id}`) but not wired
   — only per-IP login limiting is live.
2. **SSRF delivery re-resolution** has a narrow rebinding TOCTOU window (not IP-pinned).
3. **Audit-log DB-grant immutability** (INSERT/SELECT only) is a deployment recommendation,
   not enforced by the Helm chart.
4. **API `/metrics`** shares the API port; it is blocked at the ingress for nginx
   (`denyMetricsPath`), but operators on other ingress controllers must block it themselves.
5. **No MFA/SSO** — local accounts + email invitations only.
6. **DB/Redis passwords are plain `str`** in settings (not `SecretStr`) — they are only
   interpolated into the never-logged connection/broker URL, but `SecretStr` would add
   defense-in-depth against accidental logging.
7. **Unhandled 500s** are emitted by Starlette's `ServerErrorMiddleware` (outside the
   middleware stack); the unhandled-exception handler stamps the security headers itself,
   so 500s are covered, but any future 500 path that bypasses that handler would not be.
