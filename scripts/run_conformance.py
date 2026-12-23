#!/usr/bin/env python3
"""Run the conformance corpus against the schema bundle.

Asserts every entity under conformance/valid/ validates and every entity under
conformance/invalid/ is rejected for the reason conformance/invalid/expected.json
declares (failing keyword + instance path) — a shared, labelled corpus that regression-
tests the schemas here and that downstream loaders/validators can run too.

An entry with `"tolerated": true` marks a fixture that is invalid only because it writes
tolerated spellings (§1.3): it is valid once `format_spelling` rewrites them, so a runtime
that reads those spellings can pick these fixtures out. An unmarked fixture stays invalid
after `format_spelling`.

Validation goes through the in-memory schema bundle (built from schemas/), so
this also exercises the bundle's offline $ref resolution and its dispatch on kind,
then on $schema.

Run from the repo root: run_conformance.py
"""
from __future__ import annotations

import sys
from pathlib import Path

from jsonschema import Draft7Validator

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build_schema_bundle  # noqa: E402
from check_example_references import format_spelling, load_yaml_all  # noqa: E402  (refuses a key written twice)

EXPECTED = "expected.json"


def load_docs(path: Path):
    if path.suffix == ".json":
        import json
        return [json.loads(path.read_text(encoding="utf-8"))]
    return [d for d in load_yaml_all(path.read_text(encoding="utf-8")) if d]


def kinds_of(bundle: dict) -> dict[str, str]:
    """kind value -> type name, from the root kind each bundled schema declares (its long
    value and, for three types, its short value, §1.3)."""
    return {kind: t for t, body in bundle["$defs"].items()
            for kind in build_schema_bundle.kinds_of(body)}


def schema_type(doc: dict, kinds: dict[str, str]) -> str | None:
    """The type a document names: its kind, else its $schema (kind decides when both)."""
    if not isinstance(doc, dict):
        return None
    if "kind" in doc:
        return kinds.get(doc["kind"])
    ref = doc.get("$schema")
    if not isinstance(ref, str) or not ref:
        return None
    return ref.rsplit("/", 1)[-1].removesuffix(".json")


def leaf_errors(error):
    """The errors that actually name a failing keyword, through oneOf/anyOf/if dispatch."""
    if error.context:
        for child in error.context:
            yield from leaf_errors(child)
    else:
        yield error


def failures(validator, doc) -> list[tuple[str, str]]:
    """(keyword, instance path) of every leaf error, path segments joined by '/'."""
    found = []
    for error in validator.iter_errors(doc):
        for leaf in leaf_errors(error):
            found.append((leaf.validator, "/".join(str(p) for p in leaf.absolute_path)))
    return found


def corpus_files(directory: Path, errors: list[str]) -> list[Path]:
    """Fixture files directly under directory; anything the runner would skip is an error."""
    files = []
    for path in sorted(directory.iterdir()):
        rel = f"{directory.name}/{path.name}"
        if path.is_dir():
            errors.append(f"{rel}: nested directories are not part of the corpus")
        elif path.name == EXPECTED:
            continue
        elif path.suffix.lower() not in {".yaml", ".yml", ".json"}:
            errors.append(f"{rel}: not a .yaml/.yml/.json fixture")
        else:
            files.append(path)
    return files


def main() -> int:
    bundle = build_schema_bundle.build(ROOT / "schemas", "v0")
    validator = Draft7Validator(bundle)  # internal #/$defs refs resolve against the bundle
    known_types = set(bundle["$defs"])
    kinds = kinds_of(bundle)

    corpus = ROOT / "conformance"
    errors: list[str] = []
    n_valid = n_invalid = 0

    for path in corpus_files(corpus / "valid", errors):
        docs = load_docs(path)
        if not docs:
            errors.append(f"valid/{path.name}: contains no document")
        for doc in docs:
            n_valid += 1
            if schema_type(doc, kinds) not in known_types:
                errors.append(f"valid/{path.name}: neither kind nor $schema names a known type")
                continue
            errs = list(validator.iter_errors(doc))
            if errs:
                errors.append(f"valid/{path.name}: expected to pass but failed — {errs[0].message}")

    # Every invalid fixture declares WHY it must fail: the JSON Schema keyword and the
    # instance path it fails at. A fixture that is rejected for some other reason (a
    # typo, a later schema change) no longer proves its constraint, so that is an error.
    import json
    expected = json.loads((corpus / "invalid" / EXPECTED).read_text(encoding="utf-8"))
    invalid_files = corpus_files(corpus / "invalid", errors)
    for name in sorted(set(expected) - {p.name for p in invalid_files}):
        errors.append(f"invalid/{EXPECTED}: '{name}' has no fixture file")
    for path in invalid_files:
        docs = load_docs(path)
        if not docs:
            errors.append(f"invalid/{path.name}: contains no document")
        if len(docs) > 1:
            errors.append(f"invalid/{path.name}: an invalid fixture holds exactly one document")
        want = expected.get(path.name)
        if (not isinstance(want, dict) or not {"keyword", "path"} <= set(want) <= {"keyword", "path", "tolerated"}
                or want.get("tolerated", True) is not True):
            errors.append(f"invalid/{path.name}: no {{keyword, path}} entry (with an optional tolerated: true) in {EXPECTED}")
            continue
        for doc in docs:
            n_invalid += 1
            # bundle_* cases test the dispatch itself: an unknown kind, or no kind and a
            # missing or unknown $schema, must be rejected by the bundle, not skipped.
            if not path.name.startswith("bundle_") and schema_type(doc, kinds) not in known_types:
                errors.append(f"invalid/{path.name}: neither kind nor $schema names a known type (dispatch would not engage)")
                continue
            found = failures(validator, doc)
            if not found:
                errors.append(f"invalid/{path.name}: expected to fail but passed")
            elif (want["keyword"], want["path"]) not in found:
                seen = ", ".join(sorted({f"{k} at '{p}'" for k, p in found}))
                errors.append(
                    f"invalid/{path.name}: rejected, but not by {want['keyword']} at '{want['path']}' (got: {seen})"
                )
            # The tolerated marker holds both ways: a marked fixture is valid once its
            # tolerated spellings are rewritten, and an unmarked one is not made valid by it.
            spelled = format_spelling(json.loads(json.dumps(doc)), schema_type(doc, kinds))
            if want.get("tolerated") and failures(validator, spelled):
                errors.append(f"invalid/{path.name}: marked tolerated, but still invalid after format_spelling")
            elif not want.get("tolerated") and not failures(validator, spelled):
                errors.append(f"invalid/{path.name}: valid after format_spelling; mark it tolerated: true in {EXPECTED}")

    if errors:
        print(f"✗ {len(errors)} conformance failure(s):", file=sys.stderr)
        for e in errors:
            print(f"  - {e}", file=sys.stderr)
        return 1
    print(f"✓ conformance OK ({n_valid} valid pass, {n_invalid} invalid rejected for the declared reason)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
