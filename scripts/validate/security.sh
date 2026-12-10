#!/usr/bin/env bash
# Dependency audits + agent-tooling integrity. Audits use lockfiles only (no install scripts run).
source "$(dirname "$0")/lib.sh"
cd "$ROOT" || exit 2
require_docker
sanitize_env
say "validate:security (run $RUN_ID)"
# npm audit level: moderate. Known, accepted low-severity advisories are recorded in
# docs/engineering/agent-workflow.md (e.g. esbuild GHSA-g7r4-m6w7-qqqr: Windows dev server only).
AUDIT_LEVEL="${HOOKFORGE_NPM_AUDIT_LEVEL:-moderate}"
audit() { node_run node:22-alpine "$1" -- "npm audit --package-lock-only --audit-level=$AUDIT_LEVEL"; }

step pip-audit uv run --with pip-audit pip-audit --strict
step npm-audit-sdk-js audit sdks/javascript
step npm-audit-frontend audit frontend
step vendored-skills-integrity python3 scripts/agents/verify_vendored_skills.py
step agent-guard-tests uv run pytest tests/tooling -q -p no:cacheprovider
if command -v trivy >/dev/null 2>&1; then
  step trivy-config trivy config --exit-code 1 --severity HIGH,CRITICAL .
else
  skip trivy-config "trivy not installed locally; CI runs it"
fi
finish
