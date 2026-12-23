#!/usr/bin/env python3
"""Copy the validation scripts into each skill that runs them.

A skill is installed by itself, into a project that has nothing else of UGAS, so a
script it runs has to ship inside it. Each script has one source and the copies are
generated, never edited:

- `scripts/check_example_references.py`, the reference checker, is copied as
  `scripts/check_references.py` into `gameplay-creator-assistant`,
  `ugas-schema-author` and `ugas-author-minimal`;
- `gameplay-creator-assistant/scripts/validate_dir.py`, the directory validator,
  is copied into `ugas-schema-author` and `ugas-author-minimal`.

A copy is its source plus a header that says so.

Usage:
    sync_skill_scripts.py            # rewrite the copies
    sync_skill_scripts.py --check    # exit 1 when a committed copy differs
    sync_skill_scripts.py [--check] [repo-root]
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKILLS = Path(".claude/skills")

# source -> copies, all relative to the repository root.
COPIES: dict[Path, tuple[Path, ...]] = {
    Path("scripts/check_example_references.py"): (
        SKILLS / "gameplay-creator-assistant/scripts/check_references.py",
        SKILLS / "ugas-schema-author/scripts/check_references.py",
        SKILLS / "ugas-author-minimal/scripts/check_references.py",
    ),
    SKILLS / "gameplay-creator-assistant/scripts/validate_dir.py": (
        SKILLS / "ugas-schema-author/scripts/validate_dir.py",
        SKILLS / "ugas-author-minimal/scripts/validate_dir.py",
    ),
}


def header(source: Path) -> str:
    return (
        f"# GENERATED COPY of {source.as_posix()} in the UGAS repository. Do not edit.\n"
        "# Regenerate: python3 scripts/sync_skill_scripts.py\n"
        "# Verify:     python3 scripts/sync_skill_scripts.py --check\n"
    )


def render(source: Path, text: str) -> str:
    """The copy: the source with the header after its shebang line."""
    first, newline, rest = text.partition("\n")
    if first.startswith("#!"):
        return first + newline + header(source) + rest
    return header(source) + text


def main(argv: list[str]) -> int:
    check = "--check" in argv
    paths = [a for a in argv if a != "--check"]
    if len(paths) > 1:
        print(__doc__, file=sys.stderr)
        return 2
    root = Path(paths[0]).resolve() if paths else ROOT

    stale: list[str] = []
    for source, copies in COPIES.items():
        if not (root / source).is_file():
            print(f"error: missing source {source.as_posix()}", file=sys.stderr)
            return 2
        expected = render(source, (root / source).read_text(encoding="utf-8"))
        for copy in copies:
            target = root / copy
            current = target.read_text(encoding="utf-8") if target.is_file() else None
            if current == expected:
                continue
            stale.append(copy.as_posix())
            if not check:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(expected, encoding="utf-8")

    if check and stale:
        print("✗ skill scripts differ from their source:", file=sys.stderr)
        for name in stale:
            print(f"  - {name}", file=sys.stderr)
        print("Run: python3 scripts/sync_skill_scripts.py", file=sys.stderr)
        return 1
    count = sum(len(copies) for copies in COPIES.values())
    print(f"✓ {count} skill script copies " + ("are in sync" if check or not stale else f"written ({len(stale)} changed)"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
