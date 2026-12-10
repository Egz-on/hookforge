# Self-hosting

Hookforge is self-hosted by design — nothing leaves your servers. The repository ships a
Docker Compose stack that runs the whole system.

For production on Ubuntu, follow the [Ubuntu deployment guide](deployment-ubuntu.md)
using `Taskfile.deploy.yml` and `compose.prod.yml`. The stack below is the
development workflow, with loopback-only host ports and a Next dev server. Do not use it as a public deployment.

## Development Docker Compose

```bash
git clone https://github.com/Egz-on/hookforge.git
cd hookforge
cp .env.example .env
# Set a real secret:
#   python -c "import secrets; print(secrets.token_urlsafe(48))"  -> AUTH_SECRET_KEY
docker compose --env-file .env -f docker/docker-compose.yml up -d
```

!!! danger "Keep `--env-file .env`"
    With `-f docker/docker-compose.yml`, Compose looks for its env file next to the
    compose file (`docker/.env`), **not** the repo-root `.env` you just edited. Without
    `--env-file .env` it silently uses the built-in default `AUTH_SECRET_KEY` — public in
    this repo — and anyone can forge access tokens for your instance.

The stack (`docker/docker-compose.yml`):

| Service | Image / role | Notes |
|---|---|---|
| `db` | `postgres:16-alpine` | loopback port `5435` → `5432`; `postgres_data` volume |
| `redis` | `redis:7-alpine` | loopback port `6380` → `6379`; `redis_data` volume |
| `migrate` | one-shot | runs `alembic upgrade head`, then exits; app/worker/beat wait for it |
| `app` | FastAPI (uvicorn) | **loopback port `8000`** — the API |
| `worker` | Celery worker | performs the outbound webhook POSTs + retries |
| `beat` | Celery beat | schedules retry scans, alert evaluation, and the daily rollup |
| `frontend` | `node:22-alpine` (`next dev`) | **loopback port `3000`** — the web dashboard; the first start runs `npm ci` (a few minutes) |
| `mailpit` | `axllent/mailpit` | catches alert email locally — SMTP on `mailpit:1025` (no TLS), web UI at `http://localhost:8025` |

!!! note "The dashboard runs in dev mode"
    The compose `frontend` service runs `next dev` against the real backend. Mock
    data is enabled only when explicitly setting `HF_MOCK_API=1`; leave it unset
    for real delivery workflows. SQL debug logging is disabled because parameter
    logs can include endpoint signing secrets. To omit the dashboard, name the
    backend services explicitly:

    ```bash
    docker compose --env-file .env -f docker/docker-compose.yml up -d \
      db redis migrate app worker beat mailpit
    ```

Check it's up:

```bash
curl http://localhost:8000/health        # {"status":"ok"}
docker compose --env-file .env -f docker/docker-compose.yml logs -f app worker
```

Apply new migrations after pulling changes:

```bash
docker compose --env-file .env -f docker/docker-compose.yml run --rm migrate
```

## Configuration

All configuration is environment variables (see `.env.example`), grouped by prefix:
`DB_*`, `REDIS_*`, `AUTH_*` (JWT secret/TTLs, bcrypt cost), `RATELIMIT_*`, `CELERY_*`,
`HTTP_*` (outbound timeouts), `SMTP_*` (alert and invitation email), `EMAIL_*`
(which mail transport sends it). The authoritative list — every
variable, its default, and its validation — is `src/infrastructure/config/settings.py`.
**Always** set a strong `AUTH_SECRET_KEY` in production.

Before enabling email alerts, set `SMTP_APPROVED_ALERT_RECIPIENTS` to a JSON array
of exact mailboxes whose owners have agreed to receive them, for example
`["ops@example.com"]`. The default empty array rejects alert-rule creation and
blocks sends from existing rules; invitation emails are unaffected. Domain and
wildcard approvals are not supported. Approval changes take effect when the API
and workers restart. The alert cooldown applies to each workspace, channel, and
recipient together, including duplicate rules and rules whose destination changes.
Apply the database migrations before starting the updated worker.

### Sending email through Brevo's API

Some hosts block outbound SMTP (for example Railway's Hobby plan), so alert email
from the worker times out. If your provider is Brevo, set `EMAIL_TRANSPORT=brevo_api`
and `EMAIL_BREVO_API_KEY` to send over Brevo's HTTPS API (port 443) instead. The
setting applies to every email the process sends, alerts and invitations alike, and
each process (API, worker) reads its own environment.

- The sender stays `SMTP_FROM_ADDR` (`alerts@example.com` or
  `Hookforge Alerts <alerts@example.com>`); Brevo must have verified it.
- If Brevo's authorised-IP restriction is on for the key, requests from hosts with
  changing egress IPs are refused with `401`; turn it off for that key.
- `SMTP_APPROVED_ALERT_RECIPIENTS` still applies to alerts.
- Set the key **before** switching the transport: with `EMAIL_TRANSPORT=brevo_api`
  and no key, settings fail to load — the API refuses to start and every worker
  task that loads settings fails, webhook delivery included.
- To roll back, unset `EMAIL_TRANSPORT` (or set `smtp`) and restart.
Rules with notification history cannot be deleted: the API returns `409` with
instructions to disable the rule instead, preserving the audit log. Rules that
have never generated a notification can still be deleted.

## Running on a VPS

Use the [Ubuntu deployment guide](deployment-ubuntu.md), `Taskfile.deploy.yml`, and
`compose.prod.yml`. That stack keeps PostgreSQL, Redis, and the API off host-facing
ports and puts the dashboard/API behind its TLS proxy. Do not put a public reverse
proxy in front of the development Compose stack.

Back up PostgreSQL using the production guide's backup procedure. Run one Beat
scheduler; scale delivery workers only after sizing the database connection budget.

## Deploying the dashboard

The compose `frontend` service is a dev server. For production, build the dashboard's
own image — `frontend/Dockerfile`, a three-stage standalone build:

```bash
docker build -t hookforge-dashboard ./frontend
```

Key environment (the full story is in `frontend/.env.example`):

| Variable | Purpose |
|---|---|
| `HOOKFORGE_API_URL` | where the dashboard's server-side (BFF) routes reach the API — may be an internal address |
| `APP_ORIGIN` | the dashboard's public origin; required behind a TLS-terminating proxy, or the CSRF origin check rejects every session call |
| `NEXT_PUBLIC_API_BASE_URL` | the API origin the *browser* calls, baked in at **build time** (`--build-arg`); leave empty to keep API calls same-origin — an absolute origin means the backend must allow CORS from the dashboard's origin |
| `NEXT_PUBLIC_REALTIME_URL` | the origin of the realtime delivery stream (`/ws/deliveries`) only, baked in at **build time**; set it when the dashboard's host proxies the API's HTTP routes but not WebSocket upgrades (Vercel's external rewrites answer the handshake with a 404), so data calls stay same-origin while the browser dials the API directly — the stream authenticates with `?token=`, so it needs no CORS, and the origin is added to the CSP `connect-src`. Empty falls back to `NEXT_PUBLIC_API_BASE_URL`, then to the dashboard's own origin |
| `NEXT_PUBLIC_SITE_URL` | the dashboard's canonical public URL (SEO metadata), baked in at build time |

The Helm chart below deploys the **backend only** — it does not deploy the dashboard.
Run the dashboard image on whatever container platform fronts your users.

## Kubernetes (Helm)

A Helm chart ships in `deploy/helm/hookforge`. It deploys the same topology as Compose —
stateless API pods, horizontally scalable Celery workers, and a **singleton** beat — plus
a pre-install migration Job, readiness/liveness probes, HPA/PodDisruptionBudgets, and
internal Prometheus metrics.

**Production model:** bring your own managed Postgres and Redis (RDS/Cloud SQL,
ElastiCache/MemoryStore). The chart's optional in-cluster `postgres`/`redis` are for local
demos only.

No public Hookforge image is published yet. The chart requires `image.repository`
and refuses to render without it. Build `docker/Dockerfile`, push it to your own
registry, and supply the image for every `helm install` / `helm upgrade`. Use
`image.digest=sha256:...` to bind a deployment to immutable content; it takes
precedence over `image.tag`:

```bash
docker build -f docker/Dockerfile -t YOUR_REGISTRY/hookforge:0.1.0 .
docker push YOUR_REGISTRY/hookforge:0.1.0
# then add to the helm commands below:
#   --set image.repository=YOUR_REGISTRY/hookforge --set image.tag=0.1.0
```

```bash
helm install hookforge deploy/helm/hookforge \
  --namespace hookforge --create-namespace \
  --set image.repository=YOUR_REGISTRY/hookforge --set image.tag=0.1.0 \
  --set config.publicBaseUrl=https://dashboard.yourcompany.com \
  --set externalDatabase.host=YOUR_PG_HOST \
  --set externalDatabase.password=YOUR_PG_PASSWORD \
  --set externalRedis.host=YOUR_REDIS_HOST \
  --set externalRedis.password=YOUR_REDIS_PASSWORD \
  --set secrets.authSecretKey="$(python -c 'import secrets;print(secrets.token_urlsafe(48))')" \
  --set ingress.enabled=true --set ingress.host=hooks.yourcompany.com
```

Key values (full list in `deploy/helm/hookforge/values.yaml`):

| Value | Purpose |
|---|---|
| `externalDatabase.*` / `secrets.databaseUrl` | Managed Postgres connection + pool sizing |
| `externalRedis.*` | Managed Redis connection; authentication required by default |
| `image.repository` / `image.digest` | Explicit application image and optional immutable digest |
| `config.publicBaseUrl` | Required public **frontend** origin for invitation links |
| `secrets.authSecretKey` | **Required** JWT signing key |
| `migrations.strategy` | `hook` (default pre-install Job) · `initContainer` · `none` |
| `app.autoscaling` / `worker.autoscaling` | HPA (CPU) for API + workers |
| `app.podDisruptionBudget` / `worker.podDisruptionBudget` | Keep min replicas during drains |
| `ingress.*` | TLS ingress in front of the API |
| `metrics.serviceMonitor.enabled` | Prometheus Operator ServiceMonitor |
| `metrics.networkPolicy.enabled` | Restrict the worker metrics port to the monitoring namespace |
| `postgres.enabled` / `redis.enabled` | In-cluster **dev** Postgres/Redis |

!!! warning "Beat is a singleton"
    `beat` runs `replicas: 1` with the `Recreate` strategy. A second beat re-fires every
    periodic task — duplicate retries and duplicate alert emails. Never scale it.

!!! danger "Migrations gate the rollout"
    By default `migrations.strategy=hook` runs `alembic upgrade head` as a pre-install/
    pre-upgrade Job, so pods never serve an unmigrated schema. With the in-cluster dev
    database (`postgres.enabled=true`), use `--set migrations.strategy=initContainer` — the
    pre-install hook would otherwise run before the dev DB is ready.

!!! info "Connection pooling"
    Each API pod and worker owns its own DB pool (`DB_POOL_SIZE` + `DB_MAX_OVERFLOW`), so
    the total fan-out is `(app + worker replicas) × pool`. Size the pool for your replica
    count and front Postgres with PgBouncer at scale so you never exhaust `max_connections`.

Local demo (kind/minikube) with in-cluster Postgres + Redis:

```bash
helm install hookforge deploy/helm/hookforge \
  --namespace hookforge --create-namespace \
  --set image.repository=YOUR_REGISTRY/hookforge --set image.tag=0.1.0 \
  --set config.publicBaseUrl=http://localhost:3000 \
  --set postgres.enabled=true --set redis.enabled=true \
  --set migrations.strategy=initContainer --set app.replicaCount=1 \
  --set externalDatabase.password=devpass \
  --set secrets.authSecretKey=dev-only-secret
```

!!! warning "initContainer migrations are single-replica"
    The `initContainer` strategy runs `alembic upgrade head` in *each* app pod, so keep
    `app.replicaCount=1` for it — two pods would race the migration. Production uses the
    default `hook` strategy (one migration Job), which has no such limit.

## Monitoring

Hookforge emits structured JSON logs (a request-id correlates the API and worker),
Prometheus metrics, and Sentry error events. `deploy/monitoring/` holds a Prometheus
scrape config and a ready-to-import Grafana dashboard.

- **Metrics** — disabled by default because the API's `/metrics` route shares its
  public listener. Enable `config.metrics.enabled=true` only after independently
  verifying that your ingress blocks this route and permits only private monitoring
  access. The nginx annotation is a configuration aid, not proof that a controller
  accepts snippets. Other controllers require their own route restriction. The
  worker uses a separate internal port. No metric carries a `workspace_id` label.
  Enable `metrics.serviceMonitor.enabled` only alongside metrics and private access.
- **Logs** — `LOGGING_JSON_LOGS=true` (the chart default) emits JSON to stdout for the
  cluster log pipeline.
- **Sentry** — set `secrets.sentryDsn` to capture unhandled errors in the API and worker;
  payloads, secrets, and tokens are scrubbed from events.

Health probes: `/health` is liveness (static) and `/readyz` is readiness (checks Postgres
+ Redis), so Kubernetes stops routing to a pod whose dependencies are down.

### Deployment security compatibility

External Redis requires `externalRedis.password`, or `secrets.existingSecret` with
`REDIS_PASSWORD`. The chart cannot inspect an existing Secret or a managed provider's
ACL/TLS/network policy. `externalRedis.allowUnauthenticated=true` is an explicit
exception for an independently isolated Redis endpoint; it does not establish
isolation. The optional in-cluster Redis remains a local demo service only.

Store real secrets in an access-restricted values file or existing Kubernetes Secret,
not literal shell arguments or source control. The command examples above contain
placeholders. Do not enable public Redis or PostgreSQL access.

The application image now runs as UID/GID `10001` by default. Code and dependencies
remain read-only to that user; Beat writes its schedule under `/tmp`. Bind mounts or
custom commands needing writes must provide a dedicated writable directory. Backend
access logging is suppressed so capability URLs (invitations and WebSocket tokens)
are not written by uvicorn; configure upstream proxies to redact or omit them too.
