#!/usr/bin/env python3
"""Regression tests for the format steps of sync_version.py and check_version_consistency.py.
Standalone: no pytest.

`packages/spec/src/format/steps.json` records the first release of a format step
(`multiplyFactor.since`). The release pull request writes it (sync_version.py, when it is
null); the check fails when the step's changeset is in a release and `since` is still null.

Run from the repo root: python scripts/test_version_scripts.py
"""
from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_version_consistency import STEP_CHANGESETS, STEPS, check_steps, lockfiles  # noqa: E402
from sync_version import sync  # noqa: E402

FAILED = 0


def expect(name: str, ok: bool) -> None:
    global FAILED
    print(f"{'ok  ' if ok else 'FAIL'} {name}")
    if not ok:
        FAILED += 1


def tree(root: Path, since: object, changesets: list[str]) -> None:
    (root / STEPS).parent.mkdir(parents=True, exist_ok=True)
    (root / STEPS).write_text(json.dumps({"multiplyFactor": {"since": since}}, indent=2) + "\n", encoding="utf-8")
    (root / ".changeset").mkdir(exist_ok=True)
    (root / ".changeset" / "pre.json").write_text(json.dumps({"changesets": changesets}), encoding="utf-8")
    (root / "package.json").write_text(json.dumps({"name": "ugas", "version": "1.0.0-draft.34"}), encoding="utf-8")


def errors_of(root: Path) -> list[str]:
    errors: list[str] = []
    check_steps(root, errors)
    return errors


def main() -> int:
    changeset = STEP_CHANGESETS["multiplyFactor"]
    with tempfile.TemporaryDirectory() as d:
        root = Path(d)

        tree(root, None, ["other"])
        expect("since null, changeset not released: no error", errors_of(root) == [])

        tree(root, None, ["other", changeset])
        errs = errors_of(root)
        expect("since null, changeset released: one error", len(errs) == 1 and "multiplyFactor.since is null" in errs[0])

        tree(root, "1.0.0-draft.34", [changeset])
        expect("since set, changeset released: no error", errors_of(root) == [])

        tree(root, None, [changeset])
        sync(root)
        steps = json.loads((root / STEPS).read_text(encoding="utf-8"))
        expect("sync writes the released version when since is null", steps["multiplyFactor"]["since"] == "1.0.0-draft.34")
        expect("after sync the check passes", errors_of(root) == [])

        (root / "package.json").write_text(json.dumps({"name": "ugas", "version": "1.0.0-draft.35"}), encoding="utf-8")
        before = (root / STEPS).read_text(encoding="utf-8")
        sync(root)
        expect("a later sync keeps the first release", (root / STEPS).read_text(encoding="utf-8") == before)

    with tempfile.TemporaryDirectory() as d:
        expect("no steps.json: no error", errors_of(Path(d)) == [])

    with tempfile.TemporaryDirectory() as d:
        root = Path(d)
        (root / "package.json").write_text(json.dumps({"name": "ugas", "version": "1.0.0-draft.34"}), encoding="utf-8")
        for name in ("spec", "js", "unity", "benchmark"):
            pkg = root / "packages" / name
            pkg.mkdir(parents=True)
            (pkg / "package.json").write_text(json.dumps({"name": name, "version": "0.1.0"}), encoding="utf-8")
            (pkg / "package-lock.json").write_text(json.dumps({"name": name, "version": "0.1.0"}), encoding="utf-8")
        locked = [lock.parent.name for lock, _ in lockfiles(root)]
        expect("only packages/spec's lockfile is synced among packages/", locked == ["spec"])

    real = json.loads((Path(__file__).resolve().parent.parent / STEPS).read_text(encoding="utf-8"))
    expect("steps.json names multiplyFactor", "multiplyFactor" in real and "since" in real["multiplyFactor"])

    print(f"{'FAILED' if FAILED else 'passed'}: {FAILED} failure(s)")
    return 1 if FAILED else 0


if __name__ == "__main__":
    raise SystemExit(main())
