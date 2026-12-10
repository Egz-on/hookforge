# AGENTS.md — Hookforge engineering standard for AI agents

This file is the **single authoritative instruction set** for every coding agent working on
Hookforge (OpenAI Codex reads it natively; Claude Code imports it from `CLAUDE.md`). Tool-specific
files may add tool mechanics, never different rules. If anything conflicts with this file, this
file wins; if this file conflicts with the code, report it — do not silently pick one.

## 1. Roles and authority

- **Product Owner (PO): the human user.** Owns product decisions and approves specifications,
  architecture decisions, database migrations, merges, releases and anything touching production.
- **Claude Code:** plans, specifies, implements, tests and prepares changes.
- **OpenAI Codex:** independent review, security analysis, verification and isolated
  implementation when assigned.
- Agents act autonomously **inside an approved task boundary** and never bypass a gate (§6).
  An agent never records an approval on the PO's behalf.

## 2. Methodology — who owns what (no duplication)

| Layer | Tool | Owns | Lives in |
|---|---|---|---|
| Planning | **BMAD Method** (pinned trial, see `.agents/skills/BMAD-PROVENANCE.txt`) | initiatives, epics, stories, ordering, architecture decisions, retrospectives | `docs/planning/`, `docs/decisions/` (ADRs) |
| Specification | **OpenSpec** (pinned in `tools/openspec/`) | **all functional requirements**, API contracts, acceptance scenarios | `openspec/specs/` (current behaviour), `openspec/changes/<id>/` (proposed) |
| Execution | **Hookforge skills** (`hookforge-implement`, `-review`, `-migration`, `-validate`) | how work is done, checked and validated | `.agents/skills/` (Claude links them from `.claude/skills/`) |

- **Requirements live only in OpenSpec.** Tickets link an OpenSpec change id and name the
  scenarios that prove "done"; they never restate requirement text.
- `openspec/specs/` describes **current, verified behaviour**. Proposed behaviour exists only
  in `openspec/changes/<id>/` until that change is implemented, merged and archived.
- The OpenSpec CLI is project-local: run it as `task spec -- <args>` (equivalently
  `scripts/openspec.sh <args>`). When an OpenSpec skill says `openspec <args>`, use that.
  Telemetry is disabled by the wrapper; never run OpenSpec through a global install.

### Flow
1. PO states a goal → `bmad-agent-po` drafts/updates the epic and stories (`docs/planning/`).
2. `/openspec-propose` (`$openspec-propose` in Codex) creates the change: proposal, spec deltas,
   design, tasks. `task spec:validate` must pass.
3. **Gate S** — the PO approves the change (§6). Until then: no production code.
4. `hookforge-implement` (with `/openspec-apply-change`) in the implementer's own worktree.
5. `hookforge-validate` → `task validate:all` (disposable environments only).
6. Independent review by the *other* agent with `hookforge-review` (Codex: `codex review --base
   main` + `$hookforge-review`; Claude: `/hookforge-review`).
7. **Gate M** — PO approves the merge (plus **G-MIG** for migrations, **G-PROD** for deploys).
8. After merge: `/openspec-archive-change` updates `openspec/specs/`; `bmad-retrospective` for epics.

Small changes (typo, docs wording, formatting, dependency patch with no behaviour change) skip
BMAD and OpenSpec but still use `hookforge-validate` and an independent review.

## 3. Worktree ownership (one writer per worktree)

- `git worktree list` shows each worktree's owner in its lock reason (`owner=claude|codex`).
  Locks are labels, not enforcement; enforcement is §7.
- **The primary checkout (the one holding `.git/`) is integration-only. No agent writes there.**
- An agent writes only inside a worktree it owns, on branches with its prefix:
  Claude `claude/*`, `m7/*`, `stage-a/*`, `m5v2/*`; Codex `codex/*`.
- Never edit, commit, rebase, reset or delete another agent's worktree or branch. To change
  another agent's work, report the finding; its owner fixes it.
- QA output, screenshots, logs and audit evidence go **outside the repository**
  (`$HOOKFORGE_QA_DIR`, default `~/hookforge-qa/`). `artifacts/` is git-ignored legacy only.

## 4. Architecture rules (verified against `src/`)

Hexagonal (Ports & Adapters) + tactical DDD; dependencies point inward.
- `domain/` — stdlib only. Entities are `@dataclass`; value objects `@dataclass(frozen=True)`
  in the owning entity's file; business limits in `domain/common/constants.py`; exceptions under
  `HookforgeError` in `domain/exceptions/domain_exceptions.py`; repository ABCs, all `async`.
- `application/` — use cases and ports; domain + stdlib; **no Pydantic**. DTOs are
  `@dataclass(frozen=True, slots=True)`. A use case orchestrates, never decides (business `if`s
  belong in the domain) and **never commits**. Ports are ABCs in `application/ports/`.
- `infrastructure/` — adapters. All SQLAlchemy models in `database/models.py` (2.0 `Mapped`,
  no `relationship()`), mappers in `repositories/mappers.py`, repos never commit, no library type
  leaks above its adapter (translate e.g. `IntegrityError`). Settings via pydantic-settings with
  per-concern prefixes and `SecretStr` for secrets.
- `presentation/` — FastAPI routers and Pydantic v2 schemas only; zero business logic; new
  exceptions mapped once in `exception_handlers.py`; DI in `dependencies/providers.py`.
- Imports are absolute from `src` with no package prefix (`from application.ports...`).
- **Tenancy:** every workspace-scoped query filters by `workspace_id`; foreign or unknown ids
  return 404 (anti-enumeration); every workspace-scoped table has a `(workspace_id)` index.
- **Contract:** API changes regenerate `openapi.json`, `frontend/lib/api/schema.d.ts` and
  `sdks/javascript/src/types.ts` in the same change (CI enforces drift).
- Tests: fakes not mocks (`tests/unit/conftest.py`), `asyncio_mode=auto`, one class per
  operation; integration tests use real Postgres/Redis and `pytestmark = pytest.mark.integration`.
- Code, comments and documents in English; the PO may write in Albanian or English.

## 5. Security requirements (non-negotiable)

- Never read, print, copy or commit secrets: `.env`, `.env.prod*` (except `*.example`), keys,
  tokens, QA credentials. Never weaken the SSRF guard, signature verification, tenancy checks,
  rate limits, security headers or any CI security gate to make something pass.
- No production access: no `ssh`/`scp` to servers, no `Taskfile.deploy.yml`, no
  `deploy/production/*`, no `compose.prod.yml` operations, no production database connections.
- Tests and validation run only against **disposable** Postgres/Redis created by
  `scripts/validate/*` (never the dev stack on 5435/6380, never a persistent database).
- Dependency changes: lockfiles regenerated with the CI toolchain (Node 22/npm 10 in a
  container for `frontend/`; `uv lock` for Python); `pip-audit`/`npm audit` must not regress.

## 6. Approval gates (only the PO opens them)

| Gate | Required before | How it is recorded |
|---|---|---|
| **S** — spec | any production-code change for a change id | `## Approval` in `openspec/changes/<id>/proposal.md`: `Status: APPROVED`, `Approved-by:`, `Date:` (written by the PO) |
| **G-MIG** — migration | adding/applying an Alembic revision outside disposable test DBs, or merging one | PO approval in the PR; `hookforge-migration` checklist complete |
| **M** — merge | merging any PR into `main` | PO merges or explicitly instructs the merge |
| **G-REMOTE** | pushing a feature branch, opening a PR | the PO approves each one at the agent's permission prompt (asked every time); force/delete pushes, pushes to `main`, PR merges and GitHub settings stay blocked for agents |
| **G-PROD** | deploys, production config/secrets/infrastructure | explicit PO instruction per action |

`python3 scripts/agents/check_change_approved.py <change-id>` reports whether Gate S is open.
Agents never write `Status: APPROVED` (the agent guard blocks it).

## 7. Enforcement (what actually stops mistakes)

- **Claude Code:** `.claude/settings.json` deny rules + a `PreToolUse` hook running
  `scripts/agents/agent_guard.py` (blocks writes to the integration checkout or another
  agent's worktree, force/delete pushes and pushes to `main`, PR merges, destructive
  git/docker commands, production tooling, raw migrations, secret reads, and forged approvals).
  A feature-branch `git push` and `gh pr create` reach the `ask` rule, so the PO approves each.
- **Codex:** `.codex/config.toml` (`workspace-write` sandbox, no network, on-request approvals)
  and `.codex/rules/hookforge.rules` (forbidden command prefixes). Project config and rules load
  only after the PO trusts the project in Codex.
- These are guard rails, not a security boundary against a malicious agent. Known gaps are
  listed in `docs/engineering/agent-workflow.md`.

## 8. Validation commands

| Command | What it runs |
|---|---|
| `task validate:backend` | ruff check + format, mypy, unit tests, OpenAPI + signature-vector drift |
| `task validate:integration` | integration tests against throwaway Postgres 16 / Redis 7 containers |
| `task validate:frontend` | npm ci (Node 22), typecheck, lint, Prettier, Vitest, build, bundle size, bundle secret scan, schema drift |
| `task validate:e2e` | Playwright (Chromium) against a production build |
| `task validate:sdk` | JS SDK on Node 22 (its declared floor; CI also runs 24 and 26) + Python SDK checks, SDK contract drift, JS SDK Node-floor consistency |
| `task validate:security` | pip-audit, npm audit (SDK + frontend), vendored-skill integrity |
| `task spec:validate` | `openspec validate --all --strict` |
| `task validate:all` | everything above, with a summary; non-zero on any failure |

Never claim a check passed without running it; report failures with their output.

## Code Review Rules

Used by Codex reviews on GitHub and by `hookforge-review`. Flag as **P0/P1**:
- Behaviour not described by an approved OpenSpec change, or a spec scenario without a test.
- A workspace-scoped query without a `workspace_id` filter, or a foreign id answered with
  anything but 404.
- Any change that weakens SSRF protection, signature verification, auth, RBAC, rate limiting,
  security headers or a CI security gate.
- A migration without a working `downgrade()`, a destructive schema change, or a migration not
  chained on the current head.
- Business logic in `presentation/` or a use case; Pydantic in `domain/`/`application/`;
  a library type leaking above its adapter; a repository or use case that commits.
- Secrets, QA artifacts or `.env` content in the diff; `openapi.json`/`schema.d.ts`/SDK types
  out of sync with the API.
