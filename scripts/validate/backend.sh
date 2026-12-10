#!/usr/bin/env bash
# Backend static checks + unit tests + contract drift. No database, no network beyond `uv sync`.
source "$(dirname "$0")/lib.sh"
cd "$ROOT" || exit 2
sanitize_env
say "validate:backend"
step uv-sync-locked uv sync --locked
step ruff-check uv run ruff check .
step ruff-format uv run ruff format --check .
step mypy uv run mypy src/
step unit-tests uv run pytest -m "not integration" -q -p no:cacheprovider
step openapi-drift uv run python scripts/export_openapi.py --check
step signature-vectors-drift uv run python scripts/generate_signature_vectors.py --check
finish
