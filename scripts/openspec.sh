#!/usr/bin/env bash
# Project-local OpenSpec CLI (pinned in tools/openspec/package-lock.json). No global install,
# telemetry disabled. Usage: scripts/openspec.sh <openspec args>   (or: task spec -- <args>)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TOOL="$ROOT/tools/openspec"
BIN="$TOOL/node_modules/.bin/openspec"
export OPENSPEC_TELEMETRY=0 DO_NOT_TRACK=1
if [ ! -x "$BIN" ]; then
  # Exact versions + integrity hashes from the lockfile; lifecycle scripts disabled.
  npm ci --ignore-scripts --no-audit --no-fund --prefix "$TOOL" >&2
fi
exec "$BIN" "$@"
