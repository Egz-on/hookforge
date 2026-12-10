# Contributing to Hookforge

Thanks for your interest in Hookforge. This guide covers the local setup, the
conventions the codebase follows, and how to get a change merged.

Hookforge is a monorepo:

| Path | What it is |
|---|---|
| `src/` | The webhook-delivery service (FastAPI + PostgreSQL + Redis + Celery) |
| `frontend/` | The Next.js web dashboard |
| `sdks/python/` | The `hookforge` Python SDK (`pip install ./sdks/python`) |
| `sdks/javascript/` | The `hookforge` JS/TS SDK (`npm install ./sdks/javascript`) |
| `examples/` | Runnable framework integrations (FastAPI, Django, Express, Next.js) |
| `docs/` | Planning docs (`fazaN.md`, `erd.md`, …) and the documentation site |
| `postman/` | Postman collection generated from `openapi.json` |
| `openapi.json` | The exported API contract — **generated**, never hand-edited |

The `hookforge` packages are not yet published to PyPI/npm; until the first
release, install from this repository as shown above. `pip install hookforge` /
`npm install hookforge` are what you'll use once published.

## Prerequisites

- Python **3.13+**
- [`uv`](https://docs.astral.sh/uv/) (dependency and environment manager — not `pip`)
- Docker + Docker Compose (for Postgres and Redis)
- Node **22** + npm (for the frontend)

### Task runner (optional)

With [go-task](https://taskfile.dev/) installed, `task setup` bootstraps a
fresh clone (.env, deps, datastores, migrations, frontend deps) and a bare
`task` lists every available command. The raw commands below work without it.

## Local setup (the service)

```bash
uv sync                                                  # install deps into .venv
cp .env.example .env                                     # set AUTH_SECRET_KEY, etc.
docker compose --env-file .env -f docker/docker-compose.yml up -d --wait db redis
uv run alembic upgrade head                              # apply migrations
uv run uvicorn presentation.api.main:app --app-dir src --reload  # localhost:8000/docs
```

`--wait` blocks until the `db`/`redis` healthchecks pass, so the migration
doesn't race a Postgres that is still starting. (`task setup` does all of this
for you.)

## Tests

```bash
uv run pytest -m "not integration"     # unit tests — fast, no DB/Redis
uv run pytest                          # everything (needs db + redis up)
```

- **Unit tests** use in-memory fakes that inherit the real repository/port ABCs —
  no mocks, no sqlite. Pure (no-I/O) services are used real.
- **Integration tests** run against real Postgres + Redis from
  `docker/docker-compose.yml`; isolation is an outer transaction + rollback.
  Every integration module is marked `pytestmark = pytest.mark.integration`.

Write tests **alongside** the code they cover, in the same change — not as a
follow-up.

## Frontend

The `frontend/` app is the Next.js web dashboard. The common commands, as
`task` shortcuts or their npm equivalents (run from `frontend/`):

| Task | npm equivalent | What it does |
|---|---|---|
| `task fe:setup` | `npm ci` | Install frontend dependencies |
| `task fe:dev` | `npm run dev` | Next dev server against the live API |
| `task fe:mock` | `npm run dev:mock` | Next dev server against the mock API (no backend needed) |
| `task fe:test` | `npm test` | Vitest unit tests |
| `task fe:e2e` | `npm run test:e2e` | Playwright end-to-end tests (`task fe:e2e:setup` first) |

**Hard rule — the lockfile:** `frontend/package-lock.json` must be regenerated
with npm from **Node 22**, e.g. inside a `node:22-alpine` container:

```bash
docker run --rm -v "$PWD/frontend":/app -w /app node:22-alpine npm install --package-lock-only
```

CI (`frontend.yml`) and the compose `frontend` service both pin Node 22, and a
newer host npm resolves optional peer dependencies differently — producing a
lockfile that passes on your machine but fails `npm ci` there.

## Linting, formatting, and types

`ruff`, `ruff format`, and `mypy` run in CI and via pre-commit. Run them locally
before pushing:

```bash
uv run pre-commit run --all-files      # ruff + ruff-format + mypy + frontend eslint/prettier
# or individually:
uv run ruff check .
uv run ruff format --check .
uv run mypy src/
```

Pre-commit also runs **ESLint and Prettier on `frontend/` files** (via `npx`,
from `frontend/`), so it needs `frontend/node_modules` to exist — run
`npm ci` in `frontend/` (or `task fe:setup`) once before committing frontend
changes.

## The API contract (`openapi.json`)

`openapi.json` is exported from the app, not written by hand. If you change a
route, request/response schema, or status code, regenerate it:

```bash
uv run python scripts/export_openapi.py
```

CI (`contract.yml`) runs `--check` and **fails on drift**, so commit the
regenerated file with your change. The SDKs and the Postman collection derive
from this one file, so it must stay in sync with the server.

## Architecture — the rules that matter

Hookforge is **Hexagonal (Ports & Adapters) + tactical DDD**. The dependency
arrow always points inward:

- `domain/` — pure Python, stdlib only. No FastAPI / SQLAlchemy / Redis / Celery.
- `application/` — use cases and ports; depends on `domain` + stdlib. **No Pydantic.**
- `infrastructure/` — adapters (DB, Redis, HTTP, JWT); may use anything, but no
  library type leaks upward past its adapter.
- `presentation/` — FastAPI routers and Pydantic schemas; HTTP ↔ DTO translation
  only, **zero business logic**. (The only other place Pydantic is allowed is
  `pydantic-settings` in `infrastructure/config/`.)

Business decisions (`if` branches on business state) belong in an entity, value
object, or domain service — never in a use case. A use case orchestrates; it
does not decide, and it never commits (the request boundary owns the transaction).

**Schema changes** are owned by their phase and recorded in `docs/erd.md`; every
workspace-scoped table gets a `(workspace_id)` index and every query filters by
`workspace_id`.

The phase plans in `docs/fazaN.md` describe what each phase builds and why —
read the relevant one before a large change.

## Pull requests

1. Branch off `main`.
2. Keep the change focused; include tests and, if the contract changed, the
   regenerated `openapi.json`.
3. Make sure `uv run pre-commit run --all-files` and `uv run pytest` pass.
4. Use conventional-commit-style messages (`feat:`, `fix:`, `test:`, `docs:`,
   `refactor:`, `chore:`) — matching the existing history.
5. Open the PR against `main` with a clear description of the change and its
   motivation.

## Reporting security issues

Do **not** open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md)
for private reporting.

## License

By contributing, you agree that your contributions are licensed under the
project's [MIT License](LICENSE).
