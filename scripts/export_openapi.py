#!/usr/bin/env python3
"""Export the FastAPI OpenAPI schema to the committed ``openapi.json``.

The exported contract is the spine of Phase 5: the Python models, the TypeScript
types, and the Postman collection all derive from it, so they can never disagree
with the API or each other. ``contract.yml`` regenerates it in CI and fails on a
diff, so the generated SDK layers can't silently drift from the server.

No running server, database, or Redis is needed — ``app.openapi()`` is a pure
function of the route table. The app *does* build settings at import (the body-
size middleware reads ``max_request_body_bytes`` and ``AUTH_SECRET_KEY`` is a
required setting), so a placeholder secret is injected below; it never appears in
the schema.

Usage::

    uv run python scripts/export_openapi.py            # write openapi.json
    uv run python scripts/export_openapi.py --check     # fail if it drifted
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

_REPO_ROOT = Path(__file__).resolve().parents[1]
_SRC = _REPO_ROOT / "src"
_OUTPUT = _REPO_ROOT / "openapi.json"

_HTTP_METHODS = frozenset(
    {"get", "put", "post", "delete", "options", "head", "patch", "trace"}
)

# Placeholder so the app imports in a bare checkout with no `.env`. The exported
# schema never embeds the secret, so any value works; `setdefault` keeps a real
# environment secret if one is already present.
os.environ.setdefault("AUTH_SECRET_KEY", "openapi-export-placeholder-not-a-real-secret")

if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))


def _build_schema() -> dict[str, Any]:
    """Import the app and render its OpenAPI document."""
    # Imported lazily, after sys.path/env setup, so this module stays importable
    # even when `src` isn't already on the path.
    from presentation.api.main import app

    return app.openapi()


def _render(schema: dict[str, Any]) -> str:
    """Serialize deterministically: sorted keys + a trailing newline.

    ``sort_keys`` makes the output independent of dict insertion order so the
    drift check compares content, not incidental ordering.
    """
    return json.dumps(schema, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def _duplicate_operation_ids(schema: dict[str, Any]) -> list[str]:
    """Return any ``operationId`` shared by more than one operation.

    ``main._operation_id`` derives the id from the handler name, so two handlers with
    the same name across routers produce a duplicate id — an invalid OpenAPI document
    and broken SDK codegen that FastAPI only flags with a non-fatal ``UserWarning``.
    Failing here (and therefore in ``contract.yml``) makes the invariant mechanical.
    """
    counts: dict[str, int] = {}
    for path_item in schema.get("paths", {}).values():
        for method, operation in path_item.items():
            if method not in _HTTP_METHODS or not isinstance(operation, dict):
                continue
            op_id = operation.get("operationId")
            if op_id is not None:
                counts[op_id] = counts.get(op_id, 0) + 1
    return sorted(op_id for op_id, count in counts.items() if count > 1)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="Exit non-zero if openapi.json is missing or out of date "
        "(does not write). Used by contract.yml.",
    )
    args = parser.parse_args()

    schema = _build_schema()
    duplicates = _duplicate_operation_ids(schema)
    if duplicates:
        print(
            "duplicate operationId(s): "
            f"{', '.join(duplicates)} — route handler names must be unique across "
            "routers (see presentation.api.main._operation_id)",
            file=sys.stderr,
        )
        return 1
    rendered = _render(schema)

    if args.check:
        if not _OUTPUT.exists():
            print(
                f"{_OUTPUT.name} is missing — run: uv run python scripts/export_openapi.py",
                file=sys.stderr,
            )
            return 1
        if _OUTPUT.read_text(encoding="utf-8") != rendered:
            print(
                f"{_OUTPUT.name} is out of date — regenerate with: "
                "uv run python scripts/export_openapi.py",
                file=sys.stderr,
            )
            return 1
        print(f"{_OUTPUT.name} is up to date.")
        return 0

    _OUTPUT.write_text(rendered, encoding="utf-8")
    print(
        f"Wrote {_OUTPUT.relative_to(_REPO_ROOT)} "
        f"({len(schema['paths'])} paths, OpenAPI {schema['openapi']})."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
