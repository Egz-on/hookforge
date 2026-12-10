#!/usr/bin/env python3
"""Gate S check: is an OpenSpec change approved by the Product Owner?

Usage: python3 scripts/agents/check_change_approved.py <change-id>
Exit 0 = approved; 1 = not approved / malformed; 2 = change not found.

The approval lives in `openspec/changes/<id>/proposal.md`:

    ## Approval
    - Status: APPROVED          (PROPOSED | APPROVED | REJECTED)
    - Approved-by: <Product Owner name>
    - Date: YYYY-MM-DD

Agents may write `Status: PROPOSED`; only the PO writes APPROVED (the agent guard blocks agents).
"""

from __future__ import annotations

import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def approval(proposal: str) -> dict[str, str]:
    section = re.split(r"^##\s+Approval\s*$", proposal, flags=re.M | re.I)
    if len(section) < 2:
        return {}
    body = re.split(r"^##\s", section[1], flags=re.M)[0]
    fields = {}
    for key in ("Status", "Approved-by", "Date"):
        match = re.search(
            rf"^\s*[-*]?\s*\**{key}\**\s*:\s*\**(.*?)\**\s*$", body, re.M | re.I
        )
        fields[key.lower()] = match.group(1).strip() if match else ""
    return fields


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print(__doc__.strip().splitlines()[2], file=sys.stderr)
        return 1
    change = argv[0]
    proposal = ROOT / "openspec" / "changes" / change / "proposal.md"
    if not proposal.is_file():
        print(
            f"change '{change}' not found at {proposal.relative_to(ROOT)}",
            file=sys.stderr,
        )
        return 2
    fields = approval(proposal.read_text(encoding="utf-8"))
    status = fields.get("status", "").upper()
    if status != "APPROVED":
        print(
            f"Gate S CLOSED for '{change}': status is {status or 'missing'} (needs the Product Owner)"
        )
        return 1
    if not fields.get("approved-by") or fields["approved-by"].startswith("<"):
        print(f"Gate S CLOSED for '{change}': Approved-by is empty")
        return 1
    try:
        date.fromisoformat(fields.get("date", ""))
    except ValueError:
        print(f"Gate S CLOSED for '{change}': Date must be YYYY-MM-DD")
        return 1
    print(
        f"Gate S OPEN for '{change}': approved by {fields['approved-by']} on {fields['date']}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
