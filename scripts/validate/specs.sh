#!/usr/bin/env bash
# OpenSpec strict validation + Gate S status of open changes (informational).
source "$(dirname "$0")/lib.sh"
cd "$ROOT" || exit 2
say "spec:validate"
step openspec-validate-strict "$ROOT/scripts/openspec.sh" validate --all --strict
step openspec-config-rules node "$ROOT/scripts/agents/check_openspec_config.mjs"
for dir in openspec/changes/*/; do
  change="$(basename "$dir")"
  [ "$change" = "archive" ] && continue
  printf '  %-30s %s\n' "gate-s:$change" "$(python3 scripts/agents/check_change_approved.py "$change" 2>&1 | head -1)"
done
finish
