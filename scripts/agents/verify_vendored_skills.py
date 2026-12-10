#!/usr/bin/env python3
"""Verify the vendored BMAD skills are byte-identical to their pinned upstream commit.

Reads `.agents/skills/BMAD-PROVENANCE.txt` (`<sha256>  <path>  <=  <upstream path>` lines) and
checks every listed file's hash, that no unlisted file was added to a vendored skill, and that the
`.claude/skills/` links point at the shared copies. Offline; stdlib only. Exit 0 = intact.
"""

from __future__ import annotations

import hashlib
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SKILLS = ROOT / ".agents" / "skills"
MANIFEST = SKILLS / "BMAD-PROVENANCE.txt"


def main() -> int:
    if not MANIFEST.is_file():
        print(f"missing {MANIFEST.relative_to(ROOT)}", file=sys.stderr)
        return 1
    expected: dict[str, str] = {}
    commit = ""
    for line in MANIFEST.read_text(encoding="utf-8").splitlines():
        if line.startswith("# commit:"):
            commit = line.split()[2]
        if not line or line.startswith("#"):
            continue
        digest, rel = line.split("  ")[:2]
        expected[rel] = digest
    problems = []
    for rel, digest in expected.items():
        path = SKILLS / rel
        if not path.is_file():
            problems.append(f"missing {rel}")
        elif hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            problems.append(f"modified {rel}")
    skills = {rel.split("/", 1)[0] for rel in expected}
    for skill in sorted(skills):
        for path in sorted((SKILLS / skill).rglob("*")):
            rel = path.relative_to(SKILLS).as_posix()
            if path.is_file() and rel not in expected and "__pycache__" not in rel:
                problems.append(f"unexpected file {rel}")
        link = ROOT / ".claude" / "skills" / skill
        if not link.is_symlink() or link.resolve() != (SKILLS / skill).resolve():
            problems.append(
                f".claude/skills/{skill} is not a link to .agents/skills/{skill}"
            )
    if problems:
        print("vendored BMAD skills: FAILED", *problems, sep="\n  ", file=sys.stderr)
        return 1
    print(
        f"vendored BMAD skills: OK ({len(expected)} files in {len(skills)} skills, pinned to {commit[:12]})"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
