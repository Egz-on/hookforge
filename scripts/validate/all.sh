#!/usr/bin/env bash
# Full project validation: every suite, in dependency-light order, with a summary table.
# Exit status is non-zero if any suite fails. Each suite creates and removes its own
# disposable environment.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SUITES=(backend integration frontend e2e sdk security specs)
declare -a SUMMARY=()
failed=0
for suite in "${SUITES[@]}"; do
  if bash "$HERE/$suite.sh"; then
    SUMMARY+=("PASS  $suite")
  else
    SUMMARY+=("FAIL  $suite")
    failed=1
  fi
  echo
done
echo "validate:all summary"
printf '  %s\n' "${SUMMARY[@]}"
exit $failed
