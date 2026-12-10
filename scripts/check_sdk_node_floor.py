#!/usr/bin/env python3
"""Fail when the JS SDK's declared, documented and tested Node.js floors disagree.

The floor ``N`` comes from ``sdks/javascript/package.json`` (``engines.node`` must be exactly
``>=N``). The check then requires that:

* every prose file names ``Node N+`` and none mentions an older Node line ("Node 18+",
  "Node 18–20", "Node 21+");
* no SDK source file (comments, error messages) mentions an older Node line;
* the SDK CI ``js-sdk`` matrix starts at the floor, every single-version ``node-version`` in
  the SDK workflows is the floor, and ``scripts/validate/sdk.sh`` uses ``node:N-alpine``.

It exists because "Node 18+" was declared for months while CI only ran Node 20 and
``webhooks.verify`` did not work on Node 18 (OpenSpec change raise-js-sdk-node-floor).

Run:
    python3 scripts/check_sdk_node_floor.py                # this checkout
    python3 scripts/check_sdk_node_floor.py --root <dir>   # another checkout
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

_PACKAGE_JSON = Path("sdks/javascript/package.json")
_PROSE = (
    Path("sdks/javascript/README.md"),
    Path("docs/sdk-javascript.md"),
    Path("frontend/content/docs/sdk-javascript.mdx"),
    Path("frontend/lib/marketing/sdk-content.ts"),
)
_SOURCE_DIR = Path("sdks/javascript/src")
_SDK_CI = Path(".github/workflows/sdk-ci.yml")
_SINGLE_VERSION_WORKFLOWS = (
    _SDK_CI,
    Path(".github/workflows/contract.yml"),
    Path(".github/workflows/release-js.yml"),
)
_VALIDATE_SDK = Path("scripts/validate/sdk.sh")

# "Node 18", "Node 18+", "Node.js 20", "Node 18-20", "Node 18–20".
_NODE_MENTION = re.compile(r"\bNode(?:\.js)?\s+(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?")
_SCALAR_NODE_VERSION = re.compile(r"""node-version:\s*["']?(\d+)["']?\s*$""")
_MATRIX_NODE_VERSION = re.compile(r"node-version:\s*\[([^\]]*)\]")


def _read_floor(root: Path, problems: list[str]) -> int | None:
    path = root / _PACKAGE_JSON
    engines = json.loads(path.read_text(encoding="utf-8")).get("engines", {})
    declared = engines.get("node") if isinstance(engines, dict) else None
    match = re.fullmatch(r">=(\d+)", str(declared))
    if match is None:
        problems.append(
            f"{_PACKAGE_JSON}: engines.node must be '>=N', found {declared!r}"
        )
        return None
    return int(match.group(1))


def _stale_mentions(root: Path, relative: Path, floor: int) -> list[str]:
    found = []
    lines = (root / relative).read_text(encoding="utf-8").splitlines()
    for number, line in enumerate(lines, start=1):
        for mention in _NODE_MENTION.finditer(line):
            if int(mention.group(1)) < floor:
                found.append(
                    f"{relative}:{number}: mentions {mention.group(0)!r}, "
                    f"below the declared floor Node {floor}"
                )
    return found


def _job_block(text: str, job: str) -> str:
    """Return the lines of one top-level job under ``jobs:`` (2-space indented key)."""
    lines = text.splitlines()
    start = next((i for i, line in enumerate(lines) if line == f"  {job}:"), None)
    if start is None:
        return ""
    block = []
    for line in lines[start + 1 :]:
        if re.match(r"^  \S", line) or re.match(r"^\S", line):
            break
        block.append(line)
    return "\n".join(block)


def _check_pins(root: Path, floor: int) -> list[str]:
    problems = []
    js_job = _job_block((root / _SDK_CI).read_text(encoding="utf-8"), "js-sdk")
    matrix = _MATRIX_NODE_VERSION.search(js_job)
    versions = (
        [v.strip().strip("\"'") for v in matrix.group(1).split(",")] if matrix else []
    )
    if not versions or versions[0] != str(floor):
        problems.append(
            f"{_SDK_CI}: the js-sdk job's node-version matrix must start at the floor "
            f"{floor}, found {versions or 'no matrix'}"
        )
    for relative in _SINGLE_VERSION_WORKFLOWS:
        lines = (root / relative).read_text(encoding="utf-8").splitlines()
        for number, line in enumerate(lines, start=1):
            pin = _SCALAR_NODE_VERSION.search(line)
            if pin and int(pin.group(1)) != floor:
                problems.append(
                    f"{relative}:{number}: node-version {pin.group(1)} is not the "
                    f"floor {floor}"
                )
    if f"node:{floor}-alpine" not in (root / _VALIDATE_SDK).read_text(encoding="utf-8"):
        problems.append(f"{_VALIDATE_SDK}: JS checks must run on node:{floor}-alpine")
    return problems


def check(root: Path) -> list[str]:
    problems: list[str] = []
    floor = _read_floor(root, problems)
    if floor is None:
        return problems
    for relative in _PROSE:
        text = (root / relative).read_text(encoding="utf-8")
        if f"Node {floor}+" not in text:
            problems.append(f"{relative}: does not name the floor 'Node {floor}+'")
        problems.extend(_stale_mentions(root, relative, floor))
    for source in sorted((root / _SOURCE_DIR).rglob("*.ts")):
        problems.extend(_stale_mentions(root, source.relative_to(root), floor))
    problems.extend(_check_pins(root, floor))
    return problems


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--root",
        type=Path,
        default=Path(__file__).resolve().parents[1],
        help="repository checkout to check (default: this one)",
    )
    root = parser.parse_args().root.resolve()
    problems = check(root)
    for problem in problems:
        print(problem, file=sys.stderr)
    if problems:
        print(f"SDK Node floor check: {len(problems)} problem(s)", file=sys.stderr)
        return 1
    floor = _read_floor(root, [])
    print(f"SDK Node floor check: Node {floor} is declared, documented and tested")
    return 0


if __name__ == "__main__":
    sys.exit(main())
