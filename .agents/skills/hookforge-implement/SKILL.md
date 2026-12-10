---
name: hookforge-implement
description: Implement an APPROVED OpenSpec change in Hookforge (FastAPI/Celery/SQLAlchemy hexagonal backend, Next.js frontend, SDKs) inside the agent's own worktree, test-first, within the change's scope only. Use when asked to build, fix or change Hookforge behaviour that has an OpenSpec change id. Refuses to touch production code without Gate S approval.
---

# hookforge-implement

Implements exactly one approved OpenSpec change. `AGENTS.md` is authoritative; this skill is the
procedure.

## Responsibilities
- Turn the change's `tasks.md` into code and tests that satisfy every scenario in its spec deltas.
- Keep the implementation inside the change's scope and Hookforge's architecture rules.
- Hand off a validated branch with a scenario → test map for independent review.

## Required inputs (stop and ask if any is missing)
1. OpenSpec change id (`openspec/changes/<id>/` with proposal, spec deltas, design, tasks).
2. Gate S open: `python3 scripts/agents/check_change_approved.py <id>` exits 0.
3. A worktree you own (`git worktree list` → your `owner=` lock reason) on your branch prefix
   (Claude `claude/<id>`, Codex `codex/<id>`), based on current `origin/main` unless told otherwise.

## Scope boundaries
- In scope: files the change's `tasks.md`/`design.md` name, their tests, and contract artefacts the
  change requires (`openapi.json`, `frontend/lib/api/schema.d.ts`, `sdks/javascript/src/types.ts`).
- Out of scope: unrelated refactors, formatting of untouched files, dependency upgrades not in the
  change, edits to `openspec/specs/` (archive does that), other agents' worktrees, `artifacts/`.
- If the change is wrong or incomplete, **stop**: propose an update with `/openspec-update-change`
  (Codex `$openspec-update-change`) and wait for the PO to re-approve. Never code around the spec.

## Architecture constraints (from AGENTS.md §4 — check each before committing)
- Dependency rule: domain ← application ← infrastructure/presentation; no Pydantic below
  presentation; no library types above their adapter; use cases orchestrate and never commit.
- Business limits as constants in `domain/common/constants.py`; new exceptions under
  `HookforgeError` and mapped once in `presentation/exception_handlers.py`.
- Every workspace-scoped read/write filters by `workspace_id`; foreign ids → 404.
- Schema changes go through `hookforge-migration` (separate gate G-MIG).

## Security requirements
- Never weaken SSRF protection, signing, auth/RBAC, rate limiting, headers or CI gates.
- No secrets in code, tests, fixtures or logs; tests use generated throwaway values.
- Never run migrations or tests against a persistent database; use `task validate:*` only.

## Procedure
1. Read `AGENTS.md`, the change folder, and the current specs it modifies (`openspec/specs/...`).
2. Run `/openspec-apply-change <id>` to load tasks; work them in order.
3. For each scenario: write the failing test first (unit with fakes; integration where the
   scenario crosses DB/HTTP), then the code; keep commits small and conventional
   (`feat:`, `fix:`, `test:`, `refactor:`) and reference the change id in the body.
4. Tick tasks in `tasks.md` as they are completed.
5. Run `hookforge-validate` (at least the affected suites, then `task validate:all`).
6. Write the handoff (below) and request review from the other agent via `hookforge-review`.

## Validation commands
`task validate:backend` · `task validate:integration` · `task validate:frontend` ·
`task validate:sdk` · `task spec:validate` · finally `task validate:all`.

## Acceptance criteria
- Every scenario in the change's spec deltas maps to at least one passing test (listed in the handoff).
- `task validate:all` passes, or each remaining failure is pre-existing on `origin/main` and named.
- No file outside the scope list changed (`git diff --stat origin/main...HEAD` reviewed).
- Contract artefacts regenerated if the API changed.

## Definition of done
Branch in your worktree, all tasks ticked, validation evidence and handoff written:
`change id · scenario → test map · validation summary · files changed · risks · open questions`.
Push the branch and open the PR only through the permission prompt the PO approves
(Gate G-REMOTE); never merge.

## Requires human (PO) approval
Gate S before step 2 · G-MIG for any migration · G-REMOTE to push/open a PR · Gate M to merge ·
any scope change or spec correction.
