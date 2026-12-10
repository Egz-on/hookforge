---
name: hookforge-migration
description: Author and verify an Alembic schema migration for Hookforge (PostgreSQL 16, SQLAlchemy 2 models in src/infrastructure/database/models.py) as part of an approved OpenSpec change. Use whenever a change adds, alters or drops tables, columns, constraints or indexes. Migrations are only ever applied to disposable test databases; anything else needs the PO's G-MIG approval.
---

# hookforge-migration

## Responsibilities
- Produce one reversible, non-destructive Alembic revision that matches the change's design.
- Prove upgrade → downgrade → upgrade on a disposable database and document rollout order.

## Required inputs
1. Approved OpenSpec change id (Gate S) whose `design.md` names the schema change.
2. Current Alembic head (`ls alembic/versions/`, `uv run alembic heads` against a disposable DB
   only) and the model changes in `src/infrastructure/database/models.py`.

## Scope boundaries
- One revision per change, `down_revision` = current head; short lowercase slug.
- Only schema for this change; data backfills only if the spec requires them, idempotent and batched.
- Never run `alembic upgrade|downgrade|stamp` yourself against any database: migrations run only
  inside `task validate:integration` (disposable containers). The agent guard blocks raw alembic.

## Constraints
- Non-destructive by default: add nullable columns or columns with server defaults; never drop or
  rename a column/table in the same release that stops using it (expand → migrate → contract over
  separate releases, each separately approved).
- `downgrade()` must restore the previous schema exactly; data loss on downgrade must be stated
  in the PR and approved.
- Every workspace-scoped table gets a `(workspace_id)` index; foreign keys state `ondelete`.
- Model, mapper, repository and migration change together; no `relationship()`.
- Large tables: no table rewrites or long locks without a written plan (concurrent index creation
  needs `postgresql_concurrently=True` outside a transaction).

## Security requirements
- No secrets or environment-specific values in migrations. No production connection strings.
- Migrations never weaken constraints that enforce tenancy or idempotency.

## Procedure
1. Update models/mappers/repositories with their tests (via `hookforge-implement`).
2. Write the revision by hand (or generate it inside a disposable environment) and review the SQL.
3. Extend `tests/integration/test_migration.py` if the revision needs specific checks.
4. Run `task validate:integration` (applies `alembic upgrade head` to a throwaway database and runs
   the migration tests), then `task validate:backend`.
5. Write the rollout note: apply order (`alembic upgrade head` before starting new workers/API),
   rollback command and data impact.

## Acceptance criteria
- Chain is linear (single head); upgrade/downgrade/upgrade pass on a disposable DB.
- Integration suite green; no destructive operation without explicit PO approval.
- Rollout and rollback notes present in the PR description.

## Definition of done
Revision + tests + rollout/rollback notes committed in your worktree; reviewer checklist item 5 of
`hookforge-review` satisfied; **G-MIG requested from the PO**.

## Requires human (PO) approval
G-MIG to merge any migration and before it is applied anywhere other than a disposable test
database; any destructive or lossy step; any production backup/restore.
