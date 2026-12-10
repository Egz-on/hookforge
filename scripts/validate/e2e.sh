#!/usr/bin/env bash
# Playwright e2e (Chromium) against a production build, in node:22-bookworm like CI.
# The suite mocks the API (MSW), so no backend or database is involved.
source "$(dirname "$0")/lib.sh"
cd "$ROOT" || exit 2
require_docker
say "validate:e2e (run $RUN_ID)"
new_volume e2e-nm; NM="$VOLUME"
new_volume e2e-next; NEXT="$VOLUME"
# Browser download cache only (no project data); kept between runs to save ~150 MB per run.
docker volume create --label hookforge.validate=cache hf-cache-playwright >/dev/null
e2e() { node_run node:22-bookworm frontend "$NM:/w/frontend/node_modules" "$NEXT:/w/frontend/.next" "hf-cache-playwright:/root/.cache/ms-playwright" -- "$*"; }

step npm-ci e2e npm ci --no-audit --no-fund
# --with-deps installs Chromium's OS libraries into the container, so install and run share one container.
step playwright e2e 'npx playwright install --with-deps chromium >/dev/null && npm run test:e2e -- --reporter=line'
finish
