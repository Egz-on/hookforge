---
name: hookforge-review
description: Independent, read-only review of a Hookforge branch or PR against its approved OpenSpec change and AGENTS.md (spec compliance, tenancy, security, migrations, architecture, tests). Use when asked to review, verify or audit a Hookforge change made by another agent. Produces findings ranked P0-P3; never edits the code under review.
---

# hookforge-review

The reviewer is never the author. Claude reviews Codex's branches and Codex reviews Claude's.
`AGENTS.md` ("Code Review Rules") is authoritative.

## Responsibilities
- Decide whether the branch implements its approved OpenSpec change — no more, no less — safely.
- Report findings with evidence; do not fix them (the owning agent fixes in its own worktree).

## Required inputs
1. Branch/worktree or PR and its base (normally `main`).
2. OpenSpec change id, or the statement that it is a small change exempt from OpenSpec.
3. The author's handoff (scenario → test map, validation summary).

## Scope boundaries
- Read-only: no edits, commits, pushes, rebases or comments on GitHub unless the PO asks.
  Codex: run in `read-only` sandbox (`codex review --base main`, `codex exec -s read-only`).
- Review the diff plus whatever it touches transitively; flag anything outside the change scope.

## Checklist (each item: pass / finding with file:line)
1. **Gate S:** `python3 scripts/agents/check_change_approved.py <id>` exits 0 (unless exempt).
2. **Spec compliance:** every scenario in the change's spec deltas has a test that would fail
   without the change; no behaviour beyond the spec; `task spec:validate` passes.
3. **Tenancy & authz:** every workspace-scoped query filters by `workspace_id`; foreign ids → 404;
   role checks via `require_role`/`require_workspace_role`; API keys cannot perform JWT-only actions.
4. **Security:** SSRF guard and IP pinning intact; signatures unchanged unless specified; no
   secrets/QA artifacts in the diff; input validation at the edge; no new unauthenticated surface.
5. **Migrations:** chained on head, reversible `downgrade()`, non-destructive, tested (see
   `hookforge-migration`); flags G-MIG.
6. **Architecture:** dependency rule, no business logic in presentation/use cases, no commits in
   repos/use cases, exceptions mapped once, constants in the domain.
7. **Contract:** `openapi.json`, `schema.d.ts`, SDK `types.ts` regenerated when the API changed.
8. **Tests & evidence:** validation actually run (`task validate:all` output), failures explained.
9. **Hygiene:** no unrelated refactors/formatting, conventional commits referencing the change id.

## Severity
P0 security/data-loss/tenancy break · P1 spec violation, missing test for a scenario, broken
migration · P2 architecture/maintainability · P3 nits. Only P0/P1 block Gate M.

## Validation commands (read-only use)
`git diff --stat <base>...HEAD` · `task spec:validate` · re-run the narrowest relevant
`task validate:*` when the evidence is missing or doubtful (needs the PO's OK for Codex outside
its sandbox).

## Acceptance criteria / definition of done
A report: verdict (`approve` / `changes requested`), findings ranked with file:line and evidence,
the scenario → test check, and what was not verified. Nothing modified.

## Requires human (PO) approval
Posting comments or reviews on GitHub, and every merge decision. The reviewer recommends; the PO
decides.
