---
name: hookforge
description: "Hookforge phase-planning and implementation assistant for this repo (webhook-delivery engine, hexagonal/clean architecture, phased plan docs in docs/fazaN.md). ALWAYS use this skill whenever the user mentions Hookforge, 'faza' followed by a number (faza3, faza 4, faza5), 'faza tjetër'/'fazën e radhës'/'next phase', asks to write or expand a phase plan document (fazaN.md), or asks to implement anything from a phase plan — endpoints, dispatch, webhook delivery, retries, Celery workers, Alembic migrations, repositories, use cases, ports, adapters — even if they never say 'skill' or 'plan', and whether they write in Albanian or English. Also use it for any code change under src/ that must follow this project's hexagonal conventions (DTOs, ports, mappers, SQLAlchemy models, FastAPI wiring, tests)."
---

# Hookforge — phase planning & implementation

Hookforge is an open-source webhook-delivery engine (a self-hosted alternative to Svix/Hookdeck), built as a Python monolith with **Hexagonal (Ports & Adapters) + tactical DDD** architecture — FastAPI + PostgreSQL/SQLAlchemy + Redis + Celery, managed with `uv`. The project is developed in **6 phases** documented in `docs/faza1.md` … `docs/faza6.md`.

This skill has two modes. Tell them apart from the request:

- **A) PLANNING** — the user asks to write/expand a plan document (`fazaN.md`): "write the phase 4 plan", "expand faza5.md", "prepare the next phase".
- **B) IMPLEMENTATION** — a plan document already exists and the user asks to move to code: "let's start phase 3", "implement checklist C", "continue with Infrastructure".

If the request is ambiguous (e.g. just "faza4"), look at `docs/faza4.md`: if it is a short outline (only a Checklist plus a few sections), it most likely needs expanding into a full plan (mode A); if it is already a full plan, ask whether implementation should begin.

> **Language:** the user may converse in Albanian or English — reply in the user's language, but ALWAYS write the documents and the code (comments, docstrings) in English.

## Document map (read as needed, don't reproduce)

| Document | Role |
|---|---|
| `docs/faza3.md` | **The structural model** for every new plan — the section structure is copied from it |
| `docs/faza2.md` | The model for the per-layer sections (Domain/Application/Infrastructure/Presentation) |
| `docs/erd.md` | **Source of truth for the schema** — tables, constraints, indexes, per-phase split |
| `docs/system_design.md` | Global architecture rules (§2 Dependency Rule, §3 import matrix, service taxonomy) |
| `docs/overview.md`, `docs/tech_stack.md` | The 6-phase roadmap and the stack |

> **Golden rule:** status recorded in documents may be stale — **the code is the source of truth**. Before writing any status table or deciding what exists, verify against `src/`, `alembic/versions/`, and `git log`.

---

## A) PLANNING — writing a new plan document (fazaN.md)

### Before you write

1. **Read `docs/faza3.md` in full** — it is the living template; the structure below summarizes it, but tone, density, and style come from reading it.
2. **Read the existing outline** — `faza4.md`/`faza5.md`/`faza6.md` already exist as short outlines. Expand them while **preserving** their content (the checklist, diagrams, ideas); do not overwrite them without reading them.
3. **Read the relevant sections of `erd.md`** for the phase's tables (columns, UKs, indexes are defined there — cite them as "erd.md §X").
4. **Verify the real state**: look at `src/` (which entities/repos/ports exist), `alembic/versions/` (the current head), `pyproject.toml` (which dependencies are already there), `docker/docker-compose.yml`, and `git log --oneline -20`. The "Before you start" table is filled from this inspection, not from the memory of old documents.

### Mandatory section structure (the order of faza3.md)

1. `# Phase N — <Title> (Weeks X-Y)` + immediately a blockquote `> **Goal:** ...` (one sentence).
2. `## What we're building` — short paragraph + numbered end-state list ("By the end of this phase a call to X must: 1. ..., 2. ...").
3. `## Before you start — current state` — context paragraph + table `| State | Status | What remains for Phase N |`, then subsection `### Infrastructure that already exists (from Phase N-1 — don't recreate it)` with table `| Asset | Where | What remains for Phase N |`. This section is the contract against rework — every row verified in code.
4. `## Architecture decisions` — table `| # | Decision | Choice | Reasoning |` (8–12 decisions; the reasoning is the valuable part — cite erd.md/system_design.md where it rests).
5. `## Expanded checklist` — split into `### A. Domain`, `### B. Application`, `### C. Infrastructure`, `### D. Presentation`, `### E. Tests`, with checkboxes `- [ ]` (or `- [x]` for what was closed earlier; mark closed layers as "✔ closed in Phase N-1").
6. `## Detailed flows` — ASCII diagrams (box/arrow with `│ ▼ ├── └──`) for the main flows + `mermaid stateDiagram-v2` when there is a state machine.
7. *(optional, per phase)* phase-specific technical sections — in faza3: "Retry Strategy" (immediately after the flows) and "Signature scheme (HMAC-SHA256)" (after the Presentation layer). For other phases these might be "WebSocket flow", "Analytics rollups", etc. Place them where the reading flows naturally — not necessarily in one fixed spot.
8. `## Domain layer`, `## Application layer`, `## Infrastructure layer`, `## Presentation layer` — per-layer reference sections: entities/contracts with tables (`| Repo | Key methods |`, `| Use case | Input → steps → output |`, `| Port | Contract | Impl (infra) |`, `| Model | Table | Column notes |`, `| Method | Route | Use case | Auth |`). What is already implemented is marked "(existing contracts — reference)".
9. `## Constraints & indexes (from erd.md §5)` — table `| Type | Table | Rule |` (the UKs, partial indexes, and the rule that every workspace-scoped table has a `(workspace_id)` index). **Order as in faza3.md: this section goes between `## Infrastructure layer` and `## Presentation layer`**, not after all four layers.
10. `## In-depth clarifications — design decisions` — subsections `### A) ...`, `### B) ...` with the full reasoning behind non-trivial decisions (trade-offs, race conditions, why not the alternative). This is the "why" section, not the "what".
11. `## Security — notes` — concrete bullets for the phase's risks (SSRF, timing attacks, secrets, limits).
12. `## Folder structure (Phase N additions)` — code tree showing **only the additions**, with inline notes.
13. `## Testing plan` — `### Unit (no DB — fake repos/ports)` and `### Integration (real DB + Redis, httpx.AsyncClient)`, with concrete cases, not generic ones.
14. `## Dependencies` — table `| Package | Status | Action |`; check the real `pyproject.toml` — packages are often already there and only need wiring.
15. `## Out of scope (don't add these now)` — every deferred item with its destination ("→ Phase 5", "erd.md §12").
16. `## Recommended implementation order` — numbered list (in faza3: models+migration → mappers+repos → services → ports+adapters → use cases → worker wiring (Celery+Beat) → presentation → docker → tests). Adapt per phase.
17. `## What we learn` — bullets of the concepts the phase teaches the reader.

### Language and style

- **English**, precise and rationale-dense; technical terms as-is: webhook, endpoint, use case, port, adapter, repo, dead-letter, retry, checklist, mapper, fan-out, idempotency, trade-off…
- Status symbols: ✔/✅ done, ⏳ pending, 🔄 in progress, ★ new (in folder trees), `- [x]`/`- [ ]` for checklists. **No emoji in headings.**
- Blockquotes for rules and notes: `> **Note:** ...`, `> **Why X:** ...`.
- Arrow `→` for flows, em dash for clarifications, exact references like `erd.md §5`.
- Top-level (`##`) sections are separated with a horizontal rule `---`.

---

## B) IMPLEMENTATION — from the plan to the code

### Workflow

1. **Read the phase document in full.** "Recommended implementation order" is your step-by-step plan; the "Expanded checklist" (A→E) is the scope. Do not improvise a different order without a reason.
2. **Respect the "Before you start" table** — anything marked ✔/existing is NOT recreated. When in doubt, verify in `src/` before creating a file.
3. **Tests in parallel with every step**, not at the end: when you write an entity/service → unit test in the same step; when you close the repos/migrations → the corresponding integration tests. (Even if the plan document lists integration tests as the last step, write them as soon as the infrastructure they test exists.) Run `uv run pytest -m "not integration"` often; the integration tests once `db`/`redis` are up.
4. **"Out of scope" is a hard gate**: if the user asks for something marked as deferred (e.g. secret rotation, exactly-once, metrics), **ask first** — tell them where it was deferred and why, and wait for confirmation before adding it.
5. **Summarize progress after every major layer** (e.g. after C. Infrastructure): what was closed, which tests pass, what comes next. At the end, propose ticking the `- [x]` checkboxes in `fazaN.md`.

### Code conventions (verified in the repo — follow these, not generic habits)

**General**
- Absolute imports from the `src` root **with no package prefix**: `from application.ports.token_service import TokenService` (enabled by `pythonpath = ["src"]`).
- Application/infrastructure/presentation modules usually start with `from __future__ import annotations`; the current domain layer does **not** use it — match the neighboring files of the layer. Module docstrings carry the architectural **reasoning** where the placement isn't self-evident (the model: `application/exceptions.py`).
- Type hints everywhere (including `-> None`). Module-private constants/functions with a `_prefix`.
- `__init__.py` empty (or docstring only) — **no re-exports**, except `infrastructure/database/repositories/__init__.py` which has `__all__`.
- Exceptions are raised deep and translated once at the edge (`presentation/exception_handlers.py`). **Anti-corruption rule**: no library type (`jwt.*`, `sqlalchemy.*`) may leak above its adapter — the JWT adapter already follows it; new repos must follow it too (e.g. catch `IntegrityError` and translate).

**Dependency rule (system_design.md §3.1)**
- `domain/` → stdlib only. `application/` → domain + stdlib, **Pydantic forbidden**. `infrastructure/` → everything, but nothing leaks upward. `presentation/` → everything, but zero business logic (HTTP ↔ DTO translation only).

**Domain** (`src/domain/`)
- Entities: plain `@dataclass` (mutable); required fields first, then `id: UUID = field(default_factory=uuid4)` and `created_at` via `datetime.now(UTC)` (timezone-aware, `from datetime import UTC`).
- Value objects: `@dataclass(frozen=True)` **in the same file** as their owning entity, single `value: str` field, validation in `__post_init__` raising a domain exception.
- Behavior as small intention-named methods: `record_failure()`, `deactivate()`, and guards `ensure_active()` that raise.
- Repository interfaces in `domain/repositories/`: one ABC per aggregate, **all methods `async`** with one-line `...` bodies; `save(entity) -> None` (upsert semantics), `get_by_id(...) -> Entity | None` (returns `None`, doesn't raise for not-found).
- Exceptions in `domain/exceptions/domain_exceptions.py` under `HookforgeError`; names `Invalid<X>Error`, `<X>NotFoundError`…; the docstring notes the HTTP mapping when it is clear (e.g. *"Maps to HTTP 409."*).
- Constants in `domain/common/constants.py` as namespace classes (`Security.MIN_PASSWORD_LENGTH`) — the single source for business limits.

**Application** (`src/application/`)
- DTOs: **`@dataclass(frozen=True, slots=True)` — not Pydantic**, one module per resource (`dispatch_dtos.py`). Existing naming: `<X>Result` for outputs, `<X>View` for read models, plain nouns (`TokenPair`, `AuthContext`) for the rest; if the plan document specifies names (`DispatchEventInput/Output`), follow the document.
- Use cases: the base convention is **one grouped class per resource** (`<Resource>UseCases` in `<resource>_use_cases.py`), async methods with action names (`register`, `dispatch`), no `execute()`. **But the plan wins over the convention**: if the phase document specifies separate classes/files (faza3.md: `DispatchEvent` in `dispatch_event.py`, `ProcessDelivery` in `process_delivery.py`), follow the document. Constructor injection of abstractions only (repos + ports), stored as `self._name`. Methods take primitives and wrap them into VOs inside; they return DTOs. A use case **never commits** — the transaction boundary lives at the composition root.
- Ports: one ABC per file in `application/ports/` (no `I` prefix, no `Port` suffix); `async` only when there is I/O; a `# raises ...` comment for the contract's exceptions.
- **No-I/O** services in `application/services/` (stdlib; `signature_service.py` is currently an empty placeholder — that is where `SignatureService` gets implemented with `hmac`/`hashlib`); logic "graduates" here only when reused by ≥2 use cases. Pure domain services (the real existing model: `domain/services/api_key_generator.py`) go in `domain/services/`.
- Mechanism (non-business) exceptions in `application/exceptions.py` under `ApplicationError`.

**Infrastructure** (`src/infrastructure/`)
- SQLAlchemy models: **all in the single `database/models.py`** (not one file per model), SQLAlchemy 2.0 `Mapped[...]`/`mapped_column`, class `<Entity>Model`, plural snake_case `__tablename__`, `Base` in `database/base.py`. App-generated UUIDs (no server default), `DateTime(timezone=True)` everywhere, explicit `nullable=` on non-PK columns, inline indexes with a reasoning comment when it isn't self-evident. **No `relationship()`** — the repos map manually.
- Mappers: free functions in `database/repositories/mappers.py` — `<entity>_to_domain(m) -> X` / `<entity>_to_model(x) -> XModel`; VOs are wrapped/unwrapped here.
- Concrete repos: `SqlAlchemy<X>Repository`; `save` via `session.merge(to_model(...))`; **never `commit()`** — the request boundary does it.
- Alembic: **a new revision on top of the current head** (`uv run alembic revision`), short lowercase slug; `create_table` order respects the FKs; tested by `tests/integration/test_migration.py`.
- Settings: pydantic-settings with per-concern subclasses each with its own env prefix (`DB_`, `REDIS_`, `AUTH_`…), `SecretStr` for secrets, `Field(default=..., description=...)` everywhere, `@lru_cache get_settings()` singleton.

**Presentation** (`src/presentation/`) — **the only layer where Pydantic models the API** (the other allowed exception: `pydantic-settings` in `infrastructure/config/`)
- Pydantic v2 schemas in `api/v1/schemas/<resource>_schemas.py`, named `<Action>Request`/`<Action>Response`; constraints from the domain constants (`Field(min_length=Security....)`). Never expose secrets in responses.
- Thin routers in `api/v1/routers/<resource>.py`: `router = APIRouter(prefix=..., tags=[...])` at module level; handler = parse schema → call the use-case method → build the response; private `_x_response` helpers for DTO→schema. Registered in `api/main.py` with `include_router(prefix="/api/v1")` — **don't forget the wiring**.
- DI in `presentation/dependencies/providers.py` (the per-request composition root): functions `get_<thing>(...) -> PortType` returning a concrete adapter typed as the port. Routers depend only on the use-case providers. Process-wide resources in `lifespan` in `main.py` (`app.state`).
- New exceptions → add them to `_STATUS_BY_EXCEPTION` in `exception_handlers.py`; uniform `{detail, code}` body.

**Tests** (`tests/unit/`, `tests/integration/`)
- **Fakes, not mocks**: in-memory classes inheriting the real ABCs (`FakeUserRepository(UserRepository)`) in `tests/unit/conftest.py`, exposed as fixtures; pure (no-I/O) services are used **real** in unit tests.
- `asyncio_mode = "auto"` — tests are plain `async def`, **without** `@pytest.mark.asyncio`; async fixtures with `@pytest_asyncio.fixture`.
- One class per operation (`class TestDispatch:`), names `test_<behavior>`, `parametrize` for variants.
- Integration: **real** Postgres + Redis from `docker/docker-compose.yml` (no sqlite, no testcontainers); isolation via an outer transaction + rollback (`join_transaction_mode="create_savepoint"`); Redis db 15 with `flushdb`; HTTP via `httpx.AsyncClient(transport=ASGITransport(app=app))` + `app.dependency_overrides`; every integration module has `pytestmark = pytest.mark.integration`.

### Project commands

```bash
uv sync                                          # dependencies (uv, not pip)
docker compose -f docker/docker-compose.yml up -d db redis
uv run pytest -m "not integration"               # unit — fast, no DB
uv run pytest                                    # everything (needs db+redis)
uv run alembic revision -m "short slug"          # new migration on head
uv run alembic upgrade head
uv run pre-commit run --all-files                # ruff + ruff-format + mypy
```

---

## Shared rules (both modes)

- **The Dependency Rule above everything**: dependency arrows always point outside → inside; the domain knows nothing of FastAPI/SQLAlchemy/Redis/Celery.
- **"The use case conducts, it doesn't decide"**: any business `if` in a use case belongs in an entity/VO/domain service.
- **erd.md is the source of the schema**: schema changes belong to their owning phase and are registered there; every workspace-scoped table gets a `(workspace_id)` index and every query is filtered by `workspace_id`.
- **Code over documents**: when the status in a document conflicts with `src/`, trust the code and update the document.
