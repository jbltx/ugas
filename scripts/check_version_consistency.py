#!/usr/bin/env python3
"""Guard against version drift and placeholder leakage (feedback F4).

package.json is the single source of truth for the UGAS version. This check
enforces, in the source tree:

1. Authored data (everything under schemas/, genres/ and conformance/) names the
   published site through the `%%UGAS_VERSION%%` placeholder, never a concrete
   version: in `$schema`, `$id`, `$ref` or anywhere else. A concrete version
   baked into source pins the file to a stale release and bypasses the
   publish-time substitution.

2. Every place that restates the version agrees with package.json, and is
   present: the `:revnumber:` / `:ugas-version:` attributes of SPEC.adoc and of
   each genre AsciiDoc document, the README citation, and the name/version
   recorded in package-lock.json.

3. Every format step of `packages/spec/src/format/steps.json` whose changeset
   is listed in `.changeset/pre.json` (it is in a release) names the release it
   shipped in (`since`). `ugas-migrate multiply` refuses nothing and converts
   no versioned document while `since` is null.

`scripts/sync_version.py` rewrites everything this check covers; `npm run
version` runs it after `changeset version`.

Run from the repo root: check_version_consistency.py [repo-root]
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

PLACEHOLDER = "%%UGAS_VERSION%%"

# A concrete pinned version in a canonical site URL, e.g.
# https://ugas.jbltx.com/v1.0.0-draft.4/schemas/attribute_set.json
CONCRETE_URL = re.compile(r"ugas\.jbltx\.com/v[0-9][^/\s\"'#)>]*(?=/)")

# Trees whose files are published with the placeholder substituted.
DATA_DIRS = ("schemas", "genres", "conformance")
DATA_SUFFIXES = {".json", ".yaml", ".yml", ".md", ".adoc"}

README_CITATION = re.compile(r"(version\s*=\s*\{)([^}]*)(\})")

# Format steps whose first release the migration tool must know, and the changeset
# that ships each one.
STEPS = Path("packages") / "spec" / "src" / "format" / "steps.json"
STEP_CHANGESETS = {"multiplyFactor": "multiply-factor"}


def outside_spec(path: Path, root: Path) -> bool:
    """True for a file under packages/ that is not packages/spec.

    The other packages in this repository (packages/js, packages/unity,
    packages/benchmark) keep their own versions and tooling: the spec's checks and
    its version sync never read or rewrite them.
    """
    parts = path.relative_to(root).parts
    return len(parts) > 1 and parts[0] == "packages" and parts[1] != "spec"


def data_files(root: Path) -> list[Path]:
    """Every authored text file that is published with placeholders resolved."""
    return sorted(
        p
        for d in DATA_DIRS
        if (root / d).is_dir()
        for p in (root / d).rglob("*")
        if p.is_file() and p.suffix.lower() in DATA_SUFFIXES
    )


def versioned_docs(root: Path) -> list[Path]:
    """AsciiDoc documents that carry their own version attributes."""
    docs = [root / "SPEC.adoc"]
    docs += sorted((root / "genres").glob("*/spec.adoc"))
    docs += [root / "genres" / n for n in ("index.adoc", "taxonomy.adoc") if (root / "genres" / n).is_file()]
    return docs


def doc_attributes(version: str) -> tuple[tuple[str, str], ...]:
    return ((":revnumber:", version), (":ugas-version:", f"v{version}"))


def lockfiles(root: Path) -> list[tuple[Path, Path]]:
    """(package-lock.json, the package.json it locks) pairs that exist."""
    pairs = [(root / "package-lock.json", root / "package.json")]
    pairs += [
        (p.parent / "package-lock.json", p)
        for p in sorted((root / "packages").glob("*/package.json"))
        if not outside_spec(p, root)
    ]
    return [(lock, pkg) for lock, pkg in pairs if lock.is_file()]


def check_placeholder_leakage(root: Path, errors: list[str]) -> None:
    for path in data_files(root):
        for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if CONCRETE_URL.search(line):
                errors.append(
                    f"{path.relative_to(root)}:{lineno} pins a concrete version in a site URL; "
                    f"use {PLACEHOLDER} instead"
                )


def check_doc_headers(root: Path, version: str, errors: list[str]) -> None:
    for doc in versioned_docs(root):
        rel = doc.relative_to(root)
        if not doc.is_file():
            errors.append(f"{rel} is missing")
            continue
        text = doc.read_text(encoding="utf-8")
        for attr, expected in doc_attributes(version):
            found = re.findall(rf"^{re.escape(attr)}[ \t]*(.*)$", text, flags=re.M)
            if not found:
                errors.append(f"{rel} has no {attr} attribute (expected {expected!r}); run scripts/sync_version.py")
            for value in found:
                if value.strip() != expected:
                    errors.append(
                        f"{rel} {attr} is {value.strip()!r}, expected {expected!r} "
                        f"(package.json version); run scripts/sync_version.py"
                    )


def check_readme(root: Path, version: str, errors: list[str]) -> None:
    readme = root / "README.md"
    found = README_CITATION.findall(readme.read_text(encoding="utf-8")) if readme.is_file() else []
    if not found:
        errors.append("README.md has no `version = {...}` citation field")
    for _, value, _ in found:
        if value.strip() != version:
            errors.append(
                f"README.md citation version is {value.strip()!r}, expected {version!r}; "
                f"run scripts/sync_version.py"
            )


def check_lockfiles(root: Path, errors: list[str]) -> None:
    for lock_path, pkg_path in lockfiles(root):
        rel = lock_path.relative_to(root)
        pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
        lock = json.loads(lock_path.read_text(encoding="utf-8"))
        entries = (("", lock), ('packages[""].', lock.get("packages", {}).get("", {})))
        for where, entry in entries:
            for key in ("name", "version"):
                if entry.get(key) != pkg.get(key):
                    errors.append(
                        f"{rel} {where}{key} is {entry.get(key)!r}, expected {pkg.get(key)!r} "
                        f"({pkg_path.relative_to(root)}); run scripts/sync_version.py"
                    )


def released_changesets(root: Path) -> list[str]:
    pre = root / ".changeset" / "pre.json"
    return json.loads(pre.read_text(encoding="utf-8")).get("changesets", []) if pre.is_file() else []


def check_steps(root: Path, errors: list[str]) -> None:
    path = root / STEPS
    if not path.is_file():
        return
    steps = json.loads(path.read_text(encoding="utf-8"))
    released = released_changesets(root)
    for step, changeset in STEP_CHANGESETS.items():
        if changeset in released and steps.get(step, {}).get("since") is None:
            errors.append(
                f"{STEPS.as_posix()} {step}.since is null but .changeset/pre.json lists {changeset}; "
                f"run scripts/sync_version.py"
            )


def check(root: Path = ROOT) -> tuple[str, list[str]]:
    version = json.loads((root / "package.json").read_text(encoding="utf-8"))["version"]
    errors: list[str] = []
    check_placeholder_leakage(root, errors)
    check_doc_headers(root, version, errors)
    check_readme(root, version, errors)
    check_lockfiles(root, errors)
    check_steps(root, errors)
    return version, errors


def main(argv: list[str]) -> int:
    root = Path(argv[1]).resolve() if len(argv) > 1 else ROOT
    version, errors = check(root)
    if errors:
        print(f"✗ {len(errors)} version-consistency issue(s):", file=sys.stderr)
        for e in errors:
            print(f"  - {e}", file=sys.stderr)
        return 1
    print(f"✓ version consistency OK (package.json = {version})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
