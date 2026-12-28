#!/usr/bin/env python3
"""Check that JSON and YAML schema definitions are equivalent.

Every `schemas/<name>.json` must have a `schemas/<name>.yaml` twin (and the
reverse) that describes the same schema. The pairs are discovered from the
directory, so a schema added without its twin fails.

The comparison is type-strict. Python's `==` treats `False == 0` and `True == 1`
as equal, which would let `additionalProperties: 0` in one file pass for `false`
in the other, although JSON Schema gives them different meanings. Only `1` and
`1.0` are interchangeable: JSON Schema has a single number type.

A body that one schema repeats from another (`world_save` holds a copy of the
`gc_snapshot` body and its definitions) must be equal to its source, compared the
same way: the bundle cannot resolve a `$ref` from one file into another.

Usage: compare_schema_definitions.py [schemas-dir]
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, Iterator, List

import yaml

ROOT_METADATA_KEYS = {"$schema", "$id", "title", "description"}
YAML_SUFFIXES = (".yaml", ".yml")


def load_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def load_yaml(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as handle:
        return yaml.safe_load(handle)


def strip_root_metadata(schema: Any) -> Any:
    if not isinstance(schema, dict):
        return schema
    return {key: value for key, value in schema.items() if key not in ROOT_METADATA_KEYS}


def describe(value: Any) -> str:
    return f"{value!r} ({type(value).__name__})"


def kind(value: Any) -> type:
    """The JSON type of a value: bool is not a number, int and float are one type."""
    return float if type(value) in (int, float) else type(value)


def differences(a: Any, b: Any, path: str = "$") -> Iterator[str]:
    """Yield where two documents differ, comparing types exactly (JSON first, YAML second)."""
    if kind(a) is not kind(b):
        yield f"{path}: JSON has {describe(a)}, YAML has {describe(b)}"
    elif isinstance(a, dict):
        for key in a.keys() | b.keys():
            if type(key) is not str:
                yield f"{path}: non-string key {describe(key)}"
        for key in sorted(map(str, a.keys() | b.keys())):
            if key not in a:
                yield f"{path}.{key}: only in YAML"
            elif key not in b:
                yield f"{path}.{key}: only in JSON"
            else:
                yield from differences(a[key], b[key], f"{path}.{key}")
    elif isinstance(a, list):
        if len(a) != len(b):
            yield f"{path}: JSON has {len(a)} items, YAML has {len(b)}"
        for index, (x, y) in enumerate(zip(a, b)):
            yield from differences(x, y, f"{path}[{index}]")
    elif a != b:
        yield f"{path}: JSON has {describe(a)}, YAML has {describe(b)}"


def schema_names(schemas_dir: Path) -> List[str]:
    """Stems of the entity schemas in the directory, from either format."""
    return sorted(
        {p.stem for p in schemas_dir.iterdir() if p.is_file() and p.suffix in (".json", *YAML_SUFFIXES)}
        - {"bundle"}  # generated at publish time, JSON only
    )


def compare(schemas_dir: Path) -> List[str]:
    errors: List[str] = []
    names = schema_names(schemas_dir)
    if not names:
        errors.append(f"no schemas found in {schemas_dir}")

    for name in names:
        json_path = schemas_dir / f"{name}.json"
        yaml_paths = [p for s in YAML_SUFFIXES if (p := schemas_dir / f"{name}{s}").exists()]

        if not json_path.exists():
            errors.append(f"{name}: missing JSON schema ({json_path.name})")
            continue
        if not yaml_paths:
            errors.append(f"{name}: missing YAML schema ({name}.yaml)")
            continue
        if len(yaml_paths) > 1:
            errors.append(f"{name}: both {yaml_paths[0].name} and {yaml_paths[1].name} exist")
            continue

        try:
            json_schema = load_json(json_path)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{name}: failed to parse JSON schema ({exc})")
            continue

        try:
            yaml_schema = load_yaml(yaml_paths[0])
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{name}: failed to parse YAML schema ({exc})")
            continue

        diffs = list(differences(strip_root_metadata(json_schema), strip_root_metadata(yaml_schema)))
        if diffs:
            errors.append(f"{name}: JSON and YAML schemas differ")
            errors.extend(f"  {name} {d}" for d in diffs[:20])
            if len(diffs) > 20:
                errors.append(f"  {name} ... and {len(diffs) - 20} more")

    errors.extend(compare_repeated_bodies(schemas_dir))
    return errors


# The bundle rewrites only internal (#/) references, so a schema cannot $ref another
# file and repeats what it shares. Each entry: (schema that repeats, path of the copy
# in it, schema that owns the body, path of the body there; () is the root).
REPEATED_BODIES = (
    ("world_save", ("$defs", "GCSnapshot"), "gc_snapshot", ()),
    ("world_save", ("$defs", "ActiveEffectRecord"), "gc_snapshot", ("$defs", "ActiveEffectRecord")),
    ("world_save", ("$defs", "StreamState"), "gc_snapshot", ("$defs", "StreamState")),
    ("world_save", ("$defs", "AttributeReference"), "gc_snapshot", ("$defs", "AttributeReference")),
)


def compare_repeated_bodies(schemas_dir: Path) -> List[str]:
    """A body one schema repeats from another must be equal to it (the snapshot in a world save, §14.6)."""
    errors: List[str] = []
    for copy_name, copy_path, owner_name, owner_path in REPEATED_BODIES:
        copy_file, owner_file = schemas_dir / f"{copy_name}.json", schemas_dir / f"{owner_name}.json"
        if not (copy_file.exists() and owner_file.exists()):
            continue
        copy, owner = load_json(copy_file), load_json(owner_file)
        for key in copy_path:
            copy = copy.get(key, {}) if isinstance(copy, dict) else {}
        for key in owner_path:
            owner = owner.get(key, {}) if isinstance(owner, dict) else {}
        if not owner_path:
            owner = {k: v for k, v in strip_root_metadata(owner).items() if k != "$defs"}
        where = f"{copy_name}.json #/{'/'.join(copy_path)}"
        source = f"{owner_name}.json #/{'/'.join(owner_path)}"
        diffs = list(differences(owner, copy))
        if diffs:
            errors.append(f"{where}: differs from {source}, which it repeats")
            errors.extend(f"  {where} {d.replace('JSON has', 'source has').replace('YAML has', 'copy has').replace('only in YAML', 'only in the copy').replace('only in JSON', 'only in the source')}" for d in diffs[:20])
    return errors


def main(argv: List[str]) -> int:
    root = Path(__file__).resolve().parents[1]
    schemas_dir = Path(argv[1]) if len(argv) > 1 else root / "schemas"
    if not schemas_dir.is_dir():
        print(f"Schema directory not found: {schemas_dir}")
        return 1

    errors = compare(schemas_dir)
    if errors:
        print("Schema definition equivalence check failed:\n")
        for error in errors:
            print(f"- {error}")
        return 1

    print(f"Schema definition equivalence check passed ({len(schema_names(schemas_dir))} schema pairs).")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
