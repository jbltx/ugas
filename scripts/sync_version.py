#!/usr/bin/env python3
"""Propagate the package.json version everywhere the source restates it.

Run automatically by `npm run version` (i.e. after `changeset version`) so the
synced files land inside the same Release PR. package.json is the single source
of truth for the UGAS version; this script rewrites everything
`scripts/check_version_consistency.py` checks:

* `:revnumber:` / `:ugas-version:` in SPEC.adoc and each genre AsciiDoc document
  (added when absent), and SPEC.adoc's `:revdate:` when its version changes;
* the README citation;
* the name/version recorded in each package-lock.json;
* concrete site versions in authored data, back to `%%UGAS_VERSION%%`;
* the first release of each format step in packages/spec/src/format/steps.json
  whose `since` is still null (the release that ships it).

Idempotent: a second run changes nothing.

Usage: sync_version.py [repo-root]
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from check_version_consistency import (  # noqa: E402
    CONCRETE_URL,
    PLACEHOLDER,
    README_CITATION,
    ROOT,
    STEPS,
    data_files,
    doc_attributes,
    lockfiles,
    versioned_docs,
)


def set_attribute(text: str, attr: str, value: str) -> str:
    """Set an AsciiDoc header attribute, adding it to the header when absent."""
    line = f"{attr} {value}"
    pattern = re.compile(rf"^{re.escape(attr)}.*$", flags=re.M)
    if pattern.search(text):
        return pattern.sub(line, text)
    # The document header ends at the first blank line; append the entry to it.
    head, sep, rest = text.partition("\n\n")
    return f"{head}\n{line}{sep}{rest}" if sep else f"{text.rstrip(chr(10))}\n{line}\n"


def write_if_changed(path: Path, text: str, changed: list[Path]) -> None:
    if path.read_text(encoding="utf-8") != text:
        path.write_text(text, encoding="utf-8")
        changed.append(path)


def sync(root: Path = ROOT) -> tuple[str, list[Path]]:
    version = json.loads((root / "package.json").read_text(encoding="utf-8"))["version"]
    changed: list[Path] = []

    for doc in versioned_docs(root):
        if not doc.is_file():
            continue
        before = doc.read_text(encoding="utf-8")
        text = before
        for attr, value in doc_attributes(version):
            text = set_attribute(text, attr, value)
        # The revision date moves with the revision, not with every sync run.
        if text != before and re.search(r"^:revdate:.*$", text, flags=re.M):
            text = set_attribute(text, ":revdate:", datetime.now().strftime("%B %Y"))
        write_if_changed(doc, text, changed)

    readme = root / "README.md"
    if readme.is_file():
        text = README_CITATION.sub(lambda m: f"{m.group(1)}{version}{m.group(3)}", readme.read_text(encoding="utf-8"))
        write_if_changed(readme, text, changed)

    for lock_path, pkg_path in lockfiles(root):
        pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
        lock = json.loads(lock_path.read_text(encoding="utf-8"))
        for entry in (lock, lock.setdefault("packages", {}).setdefault("", {})):
            for key in ("name", "version"):
                if key in pkg:
                    entry[key] = pkg[key]
        # Key order is preserved, so this reproduces npm's own formatting.
        write_if_changed(lock_path, json.dumps(lock, indent=2, ensure_ascii=False) + "\n", changed)

    for path in data_files(root):
        text = path.read_text(encoding="utf-8")
        if CONCRETE_URL.search(text):
            write_if_changed(path, CONCRETE_URL.sub(f"ugas.jbltx.com/{PLACEHOLDER}", text), changed)

    steps_path = root / STEPS
    if steps_path.is_file():
        steps = json.loads(steps_path.read_text(encoding="utf-8"))
        for step in steps.values():
            if isinstance(step, dict) and step.get("since") is None:
                step["since"] = version
        write_if_changed(steps_path, json.dumps(steps, indent=2) + "\n", changed)

    return version, changed


def main(argv: list[str]) -> int:
    root = Path(argv[1]).resolve() if len(argv) > 1 else ROOT
    version, changed = sync(root)
    print(f"Synced version {version}: {len(changed)} file(s) changed")
    for path in changed:
        print(f"  - {path.relative_to(root)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
