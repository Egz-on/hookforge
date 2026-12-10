#!/usr/bin/env bash
# Frontend checks in node:22 (the CI toolchain; avoids host npm lockfile drift).
source "$(dirname "$0")/lib.sh"
cd "$ROOT" || exit 2
require_docker
say "validate:frontend (run $RUN_ID)"
IMAGE="node:22-alpine"
new_volume fe-nm; NM="$VOLUME"
new_volume fe-next; NEXT="$VOLUME"
fe() { node_run "$IMAGE" frontend "$NM:/w/frontend/node_modules" "$NEXT:/w/frontend/.next" -- "$*"; }

step npm-ci fe 'LOCK=$(sha256sum package-lock.json); npm ci --no-audit --no-fund && [ "$LOCK" = "$(sha256sum package-lock.json)" ]'
step typecheck fe npm run typecheck
step lint fe npm run lint
step prettier fe npm run format:check
step vitest fe npm test
step build fe npm run build
# Same pattern as frontend.yml. The verdict comes from grep's own status (0 = a hit = fail,
# 1 = clean = pass, anything else = error); hits are printed redacted. A pipeline would not
# work here: busybox sh has no pipefail, so `! grep … | sed …` reports sed's status.
step bundle-secret-scan fe '[ -d .next/static ] || exit 2; hits=$(grep -rEoh "whsec_[A-Za-z0-9_-]+|hf_(live|inv|key)_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}" .next/static); rc=$?; [ "$rc" -eq 1 ] && exit 0; [ "$rc" -eq 0 ] || exit 2; printf "%s\n" "$hits" | sed -E "s/(whsec_|hf_[a-z]+_|eyJ)[A-Za-z0-9_.-]{4,}/\1<redacted>/g"; exit 1'
step bundle-size fe npm run size
step schema-drift fe 'cp lib/api/schema.d.ts /tmp/schema.before && npm run gen:api >/dev/null && cmp -s lib/api/schema.d.ts /tmp/schema.before; rc=$?; cp /tmp/schema.before lib/api/schema.d.ts; exit $rc'
finish
