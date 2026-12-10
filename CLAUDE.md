# Claude Code instructions for Hookforge

@AGENTS.md

`AGENTS.md` (imported above) is the authoritative engineering standard shared with OpenAI Codex.
This file adds only Claude-specific mechanics; it must never contradict `AGENTS.md`.

- Skills: the Hookforge, OpenSpec and BMAD skills live in `.agents/skills/` and are linked from
  `.claude/skills/` (invoke as `/hookforge-implement`, `/openspec-propose`, `/bmad-agent-po`, ...).
  The legacy `hookforge` skill stays until its replacements are verified; when they disagree,
  `AGENTS.md` and the `hookforge-*` skills win.
- Guard rails: `.claude/settings.json` (deny rules + `PreToolUse` hook
  `scripts/agents/agent_guard.py`). If the guard blocks an action, do not work around it —
  report the block and ask the Product Owner.

<!-- code-review-graph MCP tools -->
## MCP Tools: code-review-graph

**This project has a knowledge graph. Start with the code-review-graph
MCP tools to narrow scope, then read the source.** The graph is cheaper than scanning files and
gives you structural context (callers, dependents, test coverage) that file search cannot.

### When to use graph tools FIRST

- **Exploring code**: `semantic_search_nodes_tool` or `query_graph_tool` instead of Grep
- **Understanding impact**: `get_impact_radius_tool` instead of manually tracing imports
- **Code review**: `detect_changes_tool` + `get_review_context_tool` instead of reading entire files
- **Finding relationships**: `query_graph_tool` with callers_of/callees_of/imports_of/tests_for
- **Architecture questions**: `get_architecture_overview_tool` + `list_communities_tool`

### Verify in the source

- Narrow scope with the graph, then read the source. Do not change code from graph output alone.
- For any non-trivial change, read the implementation and the relevant tests before concluding.
- Verify the exact source when touching behavior, database logic, migrations, retries, fallbacks,
  recovery, or compatibility code.
- When the graph and the source disagree, the source wins. The graph may be stale or may not
  model that relationship.
- An empty graph result can mean "not indexed" or "not statically visible", not "does not exist".

### Key Tools

| Tool | Use when |
| ------ | ---------- |
| `detect_changes_tool` | Reviewing code changes — gives risk-scored analysis |
| `get_review_context_tool` | Need source snippets for review — token-efficient |
| `get_impact_radius_tool` | Understanding blast radius of a change |
| `get_affected_flows_tool` | Finding which execution paths are impacted |
| `query_graph_tool` | Tracing callers, callees, imports, tests, dependencies |
| `semantic_search_nodes_tool` | Finding functions/classes by name or keyword |
| `get_architecture_overview_tool` | Understanding high-level codebase structure |
| `refactor_tool` | Planning renames, finding dead code |

### Workflow

1. The graph does **not** auto-update here: it was installed with `--no-hooks`, because
   `pre-commit` owns `.git/hooks/pre-commit` in this repo and a second manager would
   silently overwrite it (see `.pre-commit-config.yaml`). Refresh it yourself with
   `code-review-graph update` (incremental) or keep `code-review-graph watch` running.
2. Use `detect_changes_tool` for code review.
3. Use `get_affected_flows_tool` to understand impact.
4. Use `query_graph_tool` pattern="tests_for" to check coverage.
<!-- /code-review-graph MCP tools -->
