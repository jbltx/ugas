#!/usr/bin/env python3
"""Run the normalization corpus (`conformance/normalization/`) against the Python
long-form helpers of `run_core_conformance.py`.

Each case is a document as written (`input`) and its long form (`expected`). For each
case this checks the case format, that `expected` is valid against the schema of the
case's type, that `input` is valid as written for tier `format` and, for tier
`tolerated`, refused as written and valid once `format_spelling` (of
`check_example_references.py`) has rewritten its tolerated spellings (a `refused` case
stays refused after it, and has no `expected`), that the helper
gives `expected` for `input`, and that it gives `expected` again for `expected` (the fixed
point). The TypeScript `longForm` is
the reference: `packages/spec/test/normalization.test.mjs` runs every case through it.

The Python helpers serve the core runner, which reads magnitudes as plain numbers and
ignores metadata, so they do not write the whole long form: the cases where they differ
are listed in KNOWN_DISAGREEMENTS, each with the reason. A listed case that agrees is a
failure too, so the list stays true. A type with no helper is checked for format and
validity only.

Run from anywhere:

    python scripts/run_normalization_conformance.py

Prints one line per failure and exits 1 when there is any.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import yaml  # noqa: F401  (run_core_conformance needs it; fail early with a clear import error)
from jsonschema import Draft7Validator

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

import run_core_conformance as core  # noqa: E402
from check_example_references import format_spelling  # noqa: E402

CORPUS = ROOT / "conformance" / "normalization"
SCHEMAS = ROOT / "schemas"
SUPPORT_FILES = frozenset({"README.md", "format.schema.json", "manifest.json"})
# The forms of format.schema.json that are tolerated spellings; a case is tier tolerated
# exactly when it uses one of them.
TOLERATED_FORMS = frozenset({
    "id", "start-value-spelling", "op", "lower-case-operation", "attributes-mapping",
    "set-entry-set", "set-entry-initial", "tag-entry-name", "duration-group", "period-seconds",
})


def effect(document: dict) -> dict:
    """The core runner's reading of an effect: its long form, attribute names bare."""
    return core.bare_attributes(core.long_form_effect(document))


HELPERS = {
    "attribute_set": core.long_form_attribute_set,
    "gameplay_controller": core.long_form_controller,
    "gameplay_effect": effect,
    "gameplay_ability": core.long_form_ability,
}

# Cases where the Python helpers do not give the TypeScript `longForm`'s result. The
# helpers write only what the core runner reads; each reason says what they leave out.
NUMBER = "a number magnitude stays a number (the core runner reads numbers), not {type: ScalableFloat, value}"
DESCRIPTION = "a root description is not moved under metadata (the core runner ignores both)"
KIND = "a short kind value is not written long (the core runner does not read kind)"
QUALIFIED = "a Set.Attribute name is kept here (the core runner's bounds_of and pack loader make it bare where they read it)"
KNOWN_DISAGREEMENTS: dict[str, str] = {
    "F01-number-modifier-magnitude": NUMBER,
    "F02-number-duration": NUMBER,
    "F14-effect-root-description": DESCRIPTION,
    "F15-ability-description-beside-metadata": DESCRIPTION,
    "F16-attribute-set-root-description": DESCRIPTION,
    "F17-controller-root-description": DESCRIPTION,
    "F20-qualified-attribute-bound": QUALIFIED,
    "F21-qualified-set-entry-attribute": QUALIFIED,
    "F23-kind-effect": KIND,
    "F24-kind-ability": KIND,
    "F25-kind-controller": KIND,
    "F26-number-area-radius": NUMBER,
    "T18-duration-group": NUMBER,
    "T20-duration-group-seconds": NUMBER,
    "C01-effect-tolerated-and-short": NUMBER,
    "C02-effect-format-forms": f"{NUMBER}; {DESCRIPTION}; {KIND}",
    "C03-attribute-set-tolerated": f"{DESCRIPTION}; {QUALIFIED}",
    "C04-controller-mixed": f"{KIND}; {QUALIFIED}",
    "C05-ability-mixed": f"{DESCRIPTION}; {KIND}",
}


def load_cases(corpus: Path, failures: list[str]) -> list[dict]:
    """The cases in manifest order; every problem with the file set or a case's format
    is appended to `failures`."""
    try:
        manifest = core.load_json(corpus / "manifest.json")
        case_format = Draft7Validator(core.load_json(corpus / "format.schema.json"))
    except core.CorpusError as exc:
        failures.append(str(exc))
        return []
    ids = manifest.get("cases") if isinstance(manifest, dict) and set(manifest) == {"cases"} else None
    if not isinstance(ids, list) or not ids or not all(isinstance(i, str) for i in ids):
        failures.append('manifest.json: expected {"cases": [id, ...]}, not empty')
        return []
    if len(set(ids)) != len(ids):
        failures.append("manifest.json: a case id is listed twice")
    expected_files = {f"{i}.json" for i in ids} | SUPPORT_FILES
    present = {p.name for p in corpus.iterdir()}
    for name in sorted(expected_files - present):
        failures.append(f"{name}: listed in manifest.json (or required) but missing")
    for name in sorted(present - expected_files):
        failures.append(f"{name}: unexpected file, not a case listed in manifest.json")
    cases = []
    for case_id in ids:
        path = corpus / f"{case_id}.json"
        if not path.is_file():
            continue
        try:
            case = core.load_json(path)
        except core.CorpusError as exc:
            failures.append(str(exc))
            continue
        errors = sorted(case_format.iter_errors(case), key=lambda e: list(e.absolute_path))
        for error in errors:
            where = "/".join(str(p) for p in error.absolute_path) or "(root)"
            failures.append(f"{case_id}: format: {where}: {error.message}")
        if errors:
            continue
        if case["id"] != case_id:
            failures.append(f"{case_id}: id {case['id']!r} is not its file name")
            continue
        tolerated = bool(TOLERATED_FORMS & set(case["forms"]))
        if tolerated != (case["tier"] == "tolerated"):
            failures.append(f"{case_id}: tier {case['tier']} does not match its forms {case['forms']}")
        cases.append(case)
    return cases


def run(corpus: Path = CORPUS) -> tuple[list[str], dict]:
    """Return (failures, counts)."""
    failures: list[str] = []
    cases = load_cases(corpus, failures)
    validators: dict[str, Draft7Validator] = {}
    counts = {"cases": len(cases), "compared": 0, "known": 0, "no_helper": 0, "refused": 0}
    for case in cases:
        cid, kind = case["id"], case["type"]
        if kind not in validators:
            validators[kind] = Draft7Validator(json.loads((SCHEMAS / f"{kind}.json").read_text(encoding="utf-8")))
        # A tolerated spelling is not part of the format: the schema refuses it as written,
        # and accepts the document once the tolerated spellings are rewritten.
        if case.get("refused"):
            counts["refused"] += 1
            if validators[kind].is_valid(case["input"]):
                failures.append(f"{cid}: input is a valid {kind} as written; a refused case is refused by the schema")
            if validators[kind].is_valid(format_spelling(json.loads(json.dumps(case["input"])), kind)):
                failures.append(f"{cid}: input is valid after format_spelling; a refused case stays refused")
            continue
        checked = {"expected": case["expected"]}
        if case["tier"] == "tolerated":
            if validators[kind].is_valid(case["input"]):
                failures.append(f"{cid}: input is a valid {kind} as written; a tolerated spelling is refused by the schema")
            checked["input after format_spelling"] = format_spelling(json.loads(json.dumps(case["input"])), kind)
        else:
            checked["input"] = case["input"]
        for field, document in checked.items():
            for error in sorted(validators[kind].iter_errors(document), key=lambda e: list(e.absolute_path)):
                where = "/".join(str(p) for p in error.absolute_path) or "(root)"
                failures.append(f"{cid}: {field} is not a valid {kind}: {where}: {error.message}")
        if cid.startswith("L") and case["input"] != case["expected"]:
            failures.append(f"{cid}: a series L case's expected must equal its input")
        helper = HELPERS.get(kind)
        if helper is None:
            counts["no_helper"] += 1
            continue
        got = helper(json.loads(json.dumps(case["input"])))
        again = helper(json.loads(json.dumps(case["expected"])))
        agrees = got == case["expected"] and again == case["expected"]
        if cid in KNOWN_DISAGREEMENTS:
            counts["known"] += 1
            if agrees:
                failures.append(f"{cid}: listed in KNOWN_DISAGREEMENTS but the Python helper now agrees; remove it from the list")
            continue
        counts["compared"] += 1
        if got != case["expected"]:
            failures.append(f"{cid}: long form of input is {json.dumps(got, sort_keys=True)}, "
                            f"expected {json.dumps(case['expected'], sort_keys=True)}")
        if again != case["expected"]:
            failures.append(f"{cid}: expected is not a fixed point: its long form is {json.dumps(again, sort_keys=True)}")
    for cid in sorted(set(KNOWN_DISAGREEMENTS) - {c["id"] for c in cases}):
        failures.append(f"{cid}: listed in KNOWN_DISAGREEMENTS but not a case")
    return failures, counts


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--corpus", type=Path, default=CORPUS, help="the case folder (default: conformance/normalization)")
    args = parser.parse_args()
    failures, counts = run(args.corpus)
    for failure in failures:
        print(failure)
    print(f"{counts['cases']} case(s): {counts['compared']} compared with the Python helpers, "
          f"{counts['known']} known disagreement(s), {counts['no_helper']} of a type with no helper, "
          f"{counts['refused']} refused; "
          f"{len(failures)} failure(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
