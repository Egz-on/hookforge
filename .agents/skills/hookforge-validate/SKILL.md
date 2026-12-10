---
name: hookforge-validate
description: Run Hookforge's automated validation (backend, integration, frontend, e2e, SDKs, security, OpenSpec) in disposable environments and report results truthfully. Use before handing off or reviewing any change, or when asked whether something passes. Never targets persistent or production databases.
---

# hookforge-validate

## Responsibilities
- Run the right `task validate:*` suites for a change and report exactly what passed, failed or
  was not run — with the failing output, never a summary that hides it.

## Required inputs
- The worktree/branch to validate (run from its root) and what changed (`git diff --stat`).

## Scope boundaries
- Runs checks only; never "fixes" a failure by weakening a test, a lint rule or a security gate.
- Disposable environments only: the scripts create throwaway Postgres/Redis containers with
  random ports and credentials, verify the application settings resolve to them, and remove them.
  They refuse to run if settings point anywhere else. Never point tests at the dev stack
  (5435/6380) or any persistent database.
- Docker must be running. Codex: these tasks need Docker and network, so they run outside the
  `workspace-write` sandbox only with the PO's approval; otherwise report "not run".

## Which suites
| Changed | Run |
|---|---|
| `src/`, `tests/`, `alembic/`, `pyproject.toml`, `uv.lock` | `task validate:backend` + `task validate:integration` |
| `frontend/` or `openapi.json` | `task validate:frontend` (+ `task validate:e2e` for UI behaviour) |
| `sdks/`, `examples/`, `openapi.json` | `task validate:sdk` |
| dependencies, auth, SSRF, secrets handling | `task validate:security` |
| `openspec/`, `.agents/`, `.claude/`, `.codex/`, `AGENTS.md` | `task spec:validate` + `task agents:check` |
| before handoff or merge | `task validate:all` |

## Security requirements
- Do not print secrets from logs; the scripts never read `.env`.
- Treat new audit findings as blockers unless they are pre-existing on `origin/main` (name them).

## Acceptance criteria
- Every relevant suite was run and its exit status is reported; `task validate:all` prints a
  summary table and exits non-zero on any failure.
- Pre-existing failures are proven by running the same suite on `origin/main`, not assumed.

## Definition of done
A validation report: suites run, pass/fail per suite, failing output excerpts, suites not run and
why, environment (Node/Python/uv versions). Disposable containers and volumes removed.

## Requires human (PO) approval
Running validation that needs network/Docker from Codex's sandbox; accepting any known failure;
any action outside disposable environments.
