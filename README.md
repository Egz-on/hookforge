# 🔔 Hookforge

**Open-source webhook delivery platform. Self-host it, own your data.**

Hookforge lets developers register endpoints, send webhook events, and monitor deliveries — without depending on a third-party service. Think of it as a lightweight, self-hosted alternative to [Svix](https://svix.com) or [Hookdeck](https://hookdeck.com).

---

## Why Hookforge?

Most webhook platforms are SaaS — you pay per message, you trust their infrastructure, and you lose control of your data.

Hookforge is different:

- **Self-hosted** — deploy it on your own infrastructure
- **Your data** — nothing leaves your servers
- **No usage fees** — run it for free, forever
- **Open source** — MIT license, fork it, extend it, contribute to it

---

## Features

### Core
- Register webhook endpoints with custom event subscriptions
- Send events to multiple endpoints simultaneously
- HMAC-SHA256 payload signing for security
- Automatic retries with exponential backoff (1min → 5min → 30min → 2h)
- Dead-letter queue for permanently failed deliveries
- Full delivery logs with HTTP status, response body, and latency
- Idempotent event send — retrying a request with the same `idempotency_key` returns the existing message instead of dispatching twice

### Developer Experience
- REST API with OpenAPI documentation and a ready-made [Postman collection](postman)
- API key authentication
- Per-workspace isolation (multi-tenant ready)
- Team management — member roles and invitations
- Audit log of workspace actions
- Official [Python](sdks/python) and [JavaScript/TypeScript](sdks/javascript) SDKs

### Observability
- Live delivery status via WebSockets
- Success rate, latency, and volume analytics
- Replay failed webhooks manually
- Email alerts when an endpoint fails repeatedly
- Prometheus `/metrics` endpoint on the API and worker

### Dashboard

The web dashboard — the Next.js app in [`frontend/`](frontend) — puts all of this in the browser: endpoints, deliveries, live delivery status, analytics, replay, and team management. It starts as part of `task up` (below); for the frontend dev loop, run `task fe:dev` (or `npm run dev` inside `frontend/`).

---

## How It Works

```
Your App                         Hookforge                  Your Endpoint
────────                         ─────────                  ─────────────
POST /api/v1/events/send   →     Signs payload         →    POST https://yourapp.com/webhooks
                                 Queues delivery             Verifies HMAC signature
                                 Retries on failure          Processes event
                                 Logs everything
```

---

## Tech Stack

| Layer | Tool |
|---|---|
| API | FastAPI |
| Dashboard | Next.js + React (TypeScript) |
| Database | PostgreSQL + SQLAlchemy |
| Queue / Cache | Redis |
| Background Workers | Celery |
| Migrations | Alembic |
| Observability | Prometheus + Sentry + structlog |
| Containers | Docker + Docker Compose |

---

## Quick Start

**Recommended: [go-task](https://taskfile.dev)** — two commands bootstrap and run everything:

```bash
git clone https://github.com/Egz-on/hookforge.git
cd hookforge
brew install go-task          # or: https://taskfile.dev/installation
task setup                    # .env with a generated AUTH_SECRET_KEY, deps, datastores (waits for healthy), migrations, frontend deps
task up                       # the whole stack in containers
```

`task up` starts the API on `http://localhost:8000`, the web dashboard on `http://localhost:3000`, and the Mailpit UI on `http://localhost:8025` (where the alert emails land locally). The dashboard container installs its dependencies on first start, which takes a few minutes. Authentication, dashboard data, and live delivery updates use the real API through the frontend's same-origin routes.

**No extra tools** — the raw Docker Compose equivalent (API + web dashboard + Postgres + Redis + one-shot migrations + Celery worker/beat + Mailpit):

```bash
git clone https://github.com/Egz-on/hookforge.git
cd hookforge
cp .env.example .env          # set AUTH_SECRET_KEY (see the comment in the file)
docker compose --env-file .env -f docker/docker-compose.yml up -d
```

> `--env-file .env` is required: with `-f docker/docker-compose.yml`, Compose otherwise
> looks for `docker/.env` and silently falls back to the built-in default
> `AUTH_SECRET_KEY`, signing JWTs with a value that is public in this repo.

API is available at `http://localhost:8000` · interactive docs at `http://localhost:8000/docs`.

Deploying to Kubernetes instead? A Helm chart lives in [`deploy/helm/hookforge`](deploy/helm/hookforge), with Prometheus scrape config and a Grafana dashboard in [`deploy/monitoring`](deploy/monitoring).

## SDKs

Integrating is a 3-line job.

> The hookforge packages are not yet published to PyPI/npm; until the first release, install from this repository.

**Python** — `pip install ./sdks/python` (from the repo root; `pip install hookforge` once published)

```python
from hookforge import Hookforge

hf = Hookforge(api_key="hf_live_...", base_url="http://localhost:8000")
hf.events.send("order.created", {"order_id": 456, "amount": 99.99})
```

**JavaScript / TypeScript** — `npm install ./sdks/javascript` (from the repo root, after a one-time `(cd sdks/javascript && npm install && npm run build)`; `npm install hookforge` once published)

```ts
import { Hookforge } from "hookforge";

const hf = new Hookforge({ apiKey: "hf_live_...", baseUrl: "http://localhost:8000" });
await hf.events.send("order.created", { orderId: 456, amount: 99.99 });
```

Verifying an inbound webhook is one call. Full docs: the [documentation site](docs/index.md) (`task docs` serves it on `http://localhost:8001`), the [Python SDK](sdks/python) and [JS/TS SDK](sdks/javascript), and runnable [examples](examples) for FastAPI, Django, Express, and Next.js.

## Local development (uv)

Prefer running the app directly (no app container) with [`uv`](https://docs.astral.sh/uv/):

```bash
uv sync                                                      # install deps
cp .env.example .env                                         # set AUTH_SECRET_KEY
docker compose --env-file .env -f docker/docker-compose.yml up -d --wait db redis  # datastores (--wait blocks until healthy)
uv run alembic upgrade head                                  # migrations
uv run uvicorn presentation.api.main:app --app-dir src --reload  # localhost:8000/docs

uv run pytest -m "not integration"                           # unit tests (no DB)
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full workflow.

For production on a small Ubuntu server, use the separate
[Ubuntu deployment guide](docs/deployment-ubuntu.md) and
`task -t Taskfile.deploy.yml`. It includes private networking, Nginx/Cloudflare
setup, migrations, backups, and safe GitHub updates.

---

## Architecture

Hookforge is built with Clean Architecture — domain logic is completely decoupled from FastAPI, SQLAlchemy, and Redis. This makes it easy to test, extend, and understand.

```
src/
├── domain/           # Business logic — pure Python, no frameworks
├── application/      # Use cases — orchestrates the domain
├── infrastructure/   # Database, Redis, HTTP client
└── presentation/     # FastAPI routers and schemas
```

**Data model:** [docs/erd.md](docs/erd.md) — product ERD (Phases 2–6), deployment models (OSS self-hosted, Hookforge Cloud SaaS, licensed control plane), and commercial tracking semantics.

**Hookforge Cloud** (optional future): hosted SaaS on your infrastructure with Stripe billing — documented in `docs/erd.md` Section 6. The OSS self-hosted path remains the primary model.

---

## Roadmap

- [x] Project structure and architecture
- [x] Authentication and API keys
- [x] Core webhook engine with retries
- [x] Delivery logs and analytics dashboard
- [x] WebSocket live status
- [x] Web dashboard (Next.js console)
- [x] Email alerts
- [x] Python SDK
- [x] JavaScript / TypeScript SDK
- [x] Kubernetes deployment (Helm chart in [`deploy/helm/hookforge`](deploy/helm/hookforge))

---

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

---

## License

MIT — free to use, modify, and distribute.

Vendored third-party agent tooling keeps its own (MIT) licenses; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
