#!/usr/bin/env python3
"""Check that §11.4 and the input mapping schema list the same device inputs.

The catalogue of Keyboard, Mouse, Gamepad, Gyro and XR inputs is written twice: as a
table in the specification and as enums in ``schemas/input_mapping.json``. This
fails when a name is in one and not in the other. The reference checkers
(``scripts/check_example_references.py`` and ``packages/spec/src/references.ts``)
carry the inputs marked (2D) in the table as their list of vector inputs; this
fails when either list differs from the table.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SPEC = ROOT / "spec" / "part-3-asynchronous-execution" / "11-input-integration.adoc"
SCHEMA = ROOT / "schemas" / "input_mapping.json"
CHECKERS = (ROOT / "scripts" / "check_example_references.py", ROOT / "packages" / "spec" / "src" / "references.ts")
DEFS = ("KeyboardInput", "MouseInput", "GamepadInput", "GyroInput", "XRInput")
NAME = r"`((?:Key|Mouse|Gamepad|Gyro|XR)\.[A-Za-z0-9.]+)`"


def expand(first: str, last: str) -> list[str]:
    """`Key.A` to `Key.Z`, `Key.F1` to `Key.F12`: the names from first to last."""
    head = re.match(r"(.*?)(\d+|[A-Z])$", first)
    tail = re.match(r"(.*?)(\d+|[A-Z])$", last)
    if not head or not tail or head.group(1) != tail.group(1):
        raise ValueError(f"cannot read the range {first} to {last}")
    prefix, start, end = head.group(1), head.group(2), tail.group(2)
    if start.isdigit() and end.isdigit():
        return [f"{prefix}{n}" for n in range(int(start), int(end) + 1)]
    if start.isalpha() and end.isalpha():
        return [f"{prefix}{chr(c)}" for c in range(ord(start), ord(end) + 1)]
    raise ValueError(f"cannot read the range {first} to {last}")


def spec_names(text: str) -> set[str]:
    start = text.index("==== 11.4 Device Inputs")
    table = text[start:text.index("==== 11.5", start)]
    table = table[table.index("|==="):table.rindex("|===")]
    names: set[str] = set()
    for first, last in re.findall(NAME + r" to " + NAME, table):
        names.update(expand(first, last))
    names.update(re.findall(NAME, table))
    return names


def spec_vectors(text: str) -> set[str]:
    start = text.index("==== 11.4 Device Inputs")
    return set(re.findall(NAME + r" \(2D", text[start:text.index("==== 11.5", start)]))


def checker_vectors(text: str) -> set[str]:
    found = re.search(r"VECTOR_INPUTS[^=]*= [(\[]([^)\]]*)[)\]]", text)
    return set(re.findall(r"[\"']([A-Za-z0-9.]+)[\"']", found.group(1))) if found else set()


def schema_names(schema: dict) -> set[str]:
    return {name for key in DEFS for name in schema["$defs"][key]["enum"]}


def main() -> int:
    in_spec = spec_names(SPEC.read_text(encoding="utf-8"))
    in_schema = schema_names(json.loads(SCHEMA.read_text(encoding="utf-8")))
    problems = [f"in §11.4 but not in the schema: {name}" for name in sorted(in_spec - in_schema)]
    problems += [f"in the schema but not in §11.4: {name}" for name in sorted(in_schema - in_spec)]
    vectors = spec_vectors(SPEC.read_text(encoding="utf-8"))
    for checker in CHECKERS:
        if checker_vectors(checker.read_text(encoding="utf-8")) != vectors:
            problems.append(f"VECTOR_INPUTS in {checker.relative_to(ROOT)} is not the (2D) inputs of §11.4: {sorted(vectors)}")
    if problems:
        print("Device input catalogue check failed:\n")
        for problem in problems:
            print(f"- {problem}")
        return 1
    print(f"✓ device input catalogue OK ({len(in_schema)} names in §11.4 and the schema)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
