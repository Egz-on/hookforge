# ADR-0001: AI-driven engineering workflow (BMAD + OpenSpec + Hookforge skills)

- Status: Proposed (pending the Product Owner's review of the M7 PR)
- Date: 2026-11-17
- Deciders: Product Owner

## Context

Hookforge is developed by AI agents (Claude Code, OpenAI Codex) with the human user as Product
Owner. Requirements lived in code and in historical phase plans; two agents edited the same
checkout concurrently; approval points were informal.

## Decision

1. **OpenSpec 2.0.0** (pinned, project-local) is the single source of truth for functional
   behaviour; `openspec/specs/` holds verified current behaviour, `openspec/changes/` proposals.
2. **BMAD Method** (V7 preview, pinned commit, vendored, 4 skills + core) is used for planning
   only — initiatives, epics, stories, architecture decisions, retrospectives — as an
   experimental trial. Its implementation skills are not installed.
3. **Hookforge skills** (`hookforge-implement`, `-review`, `-migration`, `-validate`) in the
   shared `.agents/skills/` directory are the execution layer for both agents.
4. **`AGENTS.md`** is the single shared instruction file; `CLAUDE.md` imports it.
5. **One writer per worktree**, enforced by a Claude `PreToolUse` hook and the Codex sandbox +
   rules; the primary checkout is integration-only.
6. **Disposable validation** (`task validate:*`) and **PO gates** (S, G-MIG, G-REMOTE, M, G-PROD).

## Alternatives considered

- GitHub Spec Kit 1.4.1: greenfield-oriented, `init --force` may replace managed files, no spec
  content validation. Rejected for now.
- BMAD stable v6.12.4: frozen line, different layout; V7 is where the skills format both agents
  consume lives. Re-evaluate when V7 is released stable.
- OpenSpec 2.1.0: released the same day, fetches skills from GitHub at install time, global by
  default. Re-evaluate after it has aged.

## Consequences

- Every behaviour change ships an OpenSpec delta validated in CI (`specs.yml`).
- Agents can work autonomously inside a change; the PO approves specs, migrations, merges and
  deployments.
- Extra maintenance: re-pinning BMAD/OpenSpec deliberately; keeping baseline specs current when
  the Stage A security remediation lands (it needs its own delta).
- Reversible: see `docs/engineering/agent-workflow.md` § Rollback.
