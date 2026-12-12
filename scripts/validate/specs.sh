#!/usr/bin/env bash
# OpenSpec strict validation.
source "$(dirname "$0")/lib.sh"
cd "$ROOT" || exit 2
say "spec:validate"
step openspec-validate-strict "$ROOT/scripts/openspec.sh" validate --all --strict
step openspec-config-rules node "$ROOT/scripts/check_openspec_config.mjs"
finish
