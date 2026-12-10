#!/usr/bin/env bash
# SDKs: JS on Node 22 (the SDK's declared floor, first in SDK CI's matrix) in a container;
# Python SDK via uv; examples; the JS SDK Node-floor consistency check.
source "$(dirname "$0")/lib.sh"
cd "$ROOT" || exit 2
require_docker
sanitize_env
say "validate:sdk (run $RUN_ID)"
new_volume sdk-nm; NM="$VOLUME"
js() { node_run node:22-alpine sdks/javascript "$NM:/w/sdks/javascript/node_modules" -- "$*"; }

step js-npm-ci js 'LOCK=$(sha256sum package-lock.json); npm ci --no-audit --no-fund && [ "$LOCK" = "$(sha256sum package-lock.json)" ]'
step js-format js npm run format
step js-typecheck js npm run typecheck
step js-test js npm test
step js-build js 'npm run build && rm -rf dist'
step js-types-drift js 'cp src/types.ts /tmp/types.before && npm run codegen >/dev/null && cmp -s src/types.ts /tmp/types.before; rc=$?; cp /tmp/types.before src/types.ts; exit $rc'

py() { (cd "$ROOT/sdks/python" && "$@"); }
step py-uv-sync py uv sync --locked
step py-ruff-check py uv run ruff check .
step py-ruff-format py uv run ruff format --check .
step py-mypy py uv run mypy
step py-pytest py uv run pytest -q -p no:cacheprovider
step examples py bash -c 'cd "$0" && python3 -m py_compile examples/fastapi/app.py examples/django/app.py && node --check examples/express/server.js' "$ROOT"
step node-floor python3 "$ROOT/scripts/check_sdk_node_floor.py" --root "$ROOT"
finish
