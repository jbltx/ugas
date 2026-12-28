#!/usr/bin/env python3
"""Validate schema examples in schemas/examples, genres/ and the spec's AsciiDoc source.

Spec snippets are read from SPEC.adoc and spec/**/*.adoc, not the generated SPEC.md,
which only exists at publish time: reading it would silently skip them in CI.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

import yaml
from jsonschema import Draft7Validator

PLACEHOLDER_SCALARS = {"string", "float", "enum", "boolean", "object", "number"}

SCHEMA_FILES = {
    "attribute_set": "schemas/attribute_set.json",
    "gameplay_effect": "schemas/gameplay_effect.json",
    "gameplay_ability": "schemas/gameplay_ability.json",
    "gameplay_tag": "schemas/gameplay_tag.json",
    "gameplay_controller": "schemas/gameplay_controller.json",
    "input_action": "schemas/input_action.json",
    "input_action_set": "schemas/input_action_set.json",
    "input_mapping": "schemas/input_mapping.json",
    "input_modifier": "schemas/input_modifier.json",
    "scene": "schemas/scene.json",
    "curve": "schemas/curve.json",
    "gc_snapshot": "schemas/gc_snapshot.json",
    "world_save": "schemas/world_save.json",
}

# A document names its type by kind, else by $schema (kind decides when both).
KINDS = {
    "AttributeSet": "attribute_set",
    "Curve": "curve",
    "GameplayAbility": "gameplay_ability",
    "GameplayController": "gameplay_controller",
    "GameplayEffect": "gameplay_effect",
    "TagRegistry": "gameplay_tag",
    "GCSnapshot": "gc_snapshot",
    "InputAction": "input_action",
    "InputActionSet": "input_action_set",
    "InputMapping": "input_mapping",
    "InputModifier": "input_modifier",
    "Scene": "scene",
    "WorldSave": "world_save",
}

SCHEMA_SUFFIXES = {
    "/schemas/attribute_set.json": "attribute_set",
    "/schemas/gameplay_effect.json": "gameplay_effect",
    "/schemas/gameplay_ability.json": "gameplay_ability",
    "/schemas/gameplay_tag.json": "gameplay_tag",
    "/schemas/gameplay_controller.json": "gameplay_controller",
    "/schemas/input_action.json": "input_action",
    "/schemas/input_action_set.json": "input_action_set",
    "/schemas/input_mapping.json": "input_mapping",
    "/schemas/input_modifier.json": "input_modifier",
    "/schemas/scene.json": "scene",
    "/schemas/curve.json": "curve",
    "/schemas/gc_snapshot.json": "gc_snapshot",
    "/schemas/world_save.json": "world_save",
}


def load_json(path: Path) -> Dict[str, Any]:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def has_placeholder(value: Any) -> bool:
    if isinstance(value, dict):
        return any(has_placeholder(v) for v in value.values())
    if isinstance(value, list):
        return any(has_placeholder(v) for v in value)
    if isinstance(value, str):
        return value.strip() in PLACEHOLDER_SCALARS
    return False


def normalize_candidate(data: Any) -> Optional[Tuple[str, Any]]:
    if not isinstance(data, dict):
        return None

    schema_key = document_type(data)
    if schema_key:
        payload = {key: value for key, value in data.items() if key != "$schema"}
        return schema_key, payload

    return None


def document_type(doc: Any) -> Optional[str]:
    """The type a document names: its kind, else its $schema."""
    if not isinstance(doc, dict):
        return None
    if "kind" in doc:
        return KINDS.get(doc["kind"]) if isinstance(doc["kind"], str) else None
    return schema_key_from_schema_id(doc.get("$schema"))


def schema_key_from_schema_id(schema_id: Any) -> Optional[str]:
    if not isinstance(schema_id, str):
        return None
    for suffix, schema_key in SCHEMA_SUFFIXES.items():
        if schema_id.endswith(suffix):
            return schema_key
    return None


SOURCE_BLOCK = re.compile(r"^\[source,\s*(yaml|yml|json)\b([^\]]*)\]\s*$")
BLOCK_TITLE = re.compile(r"^\.[^\s.].*$")
ATTRIBUTE_ENTRY = re.compile(r"^:([\w-]+):\s*(.*)$")
ATTRIBUTE_REF = re.compile(r"\{([\w-]+)\}")


def read_document_attributes(path: Path) -> Dict[str, str]:
    """The `:name: value` entries of an AsciiDoc document header."""
    attributes: Dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        match = ATTRIBUTE_ENTRY.match(line)
        if match:
            attributes[match.group(1)] = match.group(2).strip()
    return attributes


def extract_adoc_blocks(
    text: str, attributes: Dict[str, str]
) -> Iterable[Tuple[str, str, int]]:
    """Yield (lang, content, first line) for each [source,yaml|json] listing block.

    Applies attribute substitution where the block opts in with subs="+attributes",
    as Asciidoctor does when rendering.
    """
    lines = text.splitlines()
    i = 0
    while i < len(lines):
        match = SOURCE_BLOCK.match(lines[i])
        # A block title (".Some title") may sit between the attribute line and the
        # delimiter; Asciidoctor accepts it in either position.
        fence = i + 1
        while match and fence < len(lines) and BLOCK_TITLE.match(lines[fence]):
            fence += 1
        if not match or fence >= len(lines) or not re.fullmatch(r"-{4,}", lines[fence]):
            i += 1
            continue
        lang, options = match.group(1), match.group(2)
        delimiter = lines[fence]
        start = fence + 1
        end = start
        while end < len(lines) and lines[end] != delimiter:
            end += 1
        content = "\n".join(lines[start:end])
        if "attributes" in options:
            content = ATTRIBUTE_REF.sub(
                lambda m: attributes.get(m.group(1), m.group(0)), content
            )
        yield lang, content, start + 1
        i = end + 1


def validate_document(
    validator: Draft7Validator,
    data: Any,
    source: str,
    errors: List[str],
) -> None:
    validation_errors = sorted(validator.iter_errors(data), key=lambda e: e.path)
    if not validation_errors:
        return

    for error in validation_errors:
        path = ".".join(str(p) for p in error.path) or "<root>"
        errors.append(f"{source}: {path}: {error.message}")


def validate_example_file(
    path: Path,
    validators: Dict[str, Draft7Validator],
    required_fields: Dict[str, List[str]],
    errors: List[str],
) -> int:
    try:
        if path.suffix.lower() == ".json":
            docs = [load_json(path)]
        else:
            with path.open("r", encoding="utf-8") as handle:
                docs = list(yaml.safe_load_all(handle))
    except Exception as exc:  # noqa: BLE001
        errors.append(f"{path}: failed to parse ({exc})")
        return 0

    validated = 0
    for index, doc in enumerate(docs, start=1):
        # §1.3: a document is a mapping. An empty or `null` document (a trailing `---`
        # leaves one) is refused, as is a list or a scalar.
        if doc is None:
            errors.append(f"{path}: document {index} is empty or null; a document is a mapping")
            continue
        if not isinstance(doc, dict):
            errors.append(f"{path}: document {index} is a {type(doc).__name__}, not a mapping")
            continue
        schema_key = document_type(doc)
        if schema_key is None:
            errors.append(f"{path}: missing or unknown kind or $schema for document {index}")
            continue

        payload = {key: value for key, value in doc.items() if key != "$schema"}
        if schema_key not in validators:
            errors.append(f"{path}: missing schema for {schema_key}")
            continue

        if has_placeholder(payload):
            errors.append(f"{path}: placeholder values found in document {index}")
            continue

        required = required_fields.get(schema_key, [])
        if required and not all(key in payload for key in required):
            errors.append(f"{path}: missing required fields in document {index}")
            continue

        source = f"{path} (doc {index})"
        validate_document(validators[schema_key], payload, source, errors)
        validated += 1
    return validated


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    schemas_root = root / "schemas"
    spec_main = root / "SPEC.adoc"

    schemas: Dict[str, Dict[str, Any]] = {}
    validators: Dict[str, Draft7Validator] = {}
    required_fields: Dict[str, List[str]] = {}

    for key, rel_path in SCHEMA_FILES.items():
        schema_path = root / rel_path
        if not schema_path.exists():
            continue
        schema = load_json(schema_path)
        schemas[key] = schema
        validators[key] = Draft7Validator(schema)
        required_fields[key] = schema.get("required", [])

    if not schemas:
        print("No schemas found. Expected JSON schemas in schemas/.")
        return 1

    errors: List[str] = []
    validated_count = 0
    skipped_spec = 0

    # Validate example/template folders: core examples + genre packs
    example_roots = [schemas_root / "examples", root / "genres"]
    for examples_root in example_roots:
        if not examples_root.exists():
            continue
        for path in sorted(examples_root.rglob("*")):
            if path.suffix.lower() not in {".yaml", ".yml", ".json"}:
                continue
            # pack.yaml is genre-pack metadata, and index.json is a generated
            # manifest — neither is a schema-bearing entity.
            if path.name in {"pack.yaml", "index.json"}:
                continue
            validated_count += validate_example_file(
                path, validators, required_fields, errors
            )

    # Validate the spec's own snippets, from the AsciiDoc source.
    spec_validated = 0
    attributes = read_document_attributes(spec_main)
    spec_sources = [spec_main, *sorted((root / "spec").rglob("*.adoc"))]
    for spec_path in spec_sources:
        rel = spec_path.relative_to(root)
        spec_text = spec_path.read_text(encoding="utf-8")
        for lang, content, start_line in extract_adoc_blocks(spec_text, attributes):
            try:
                if lang == "json":
                    docs = [json.loads(content)]
                else:
                    docs = list(yaml.safe_load_all(content))
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{rel}:{start_line}: failed to parse ({exc})")
                continue

            for index, doc in enumerate(docs, start=1):
                source = f"{rel}:{start_line} (doc {index})"
                if doc is None:
                    # An empty snippet, or a trailing `---`, is no document (§1.3).
                    errors.append(f"{source}: the snippet holds an empty or null document")
                    continue
                # A snippet that carries a kind or $schema line claims to be a complete
                # entity. It is validated in full: an unknown type, a placeholder value or
                # a missing required field is a broken example, not a "partial snippet".
                # Only snippets with neither (shape sketches, fragments) are skipped.
                if not isinstance(doc, dict) or ("$schema" not in doc and "kind" not in doc):
                    skipped_spec += 1
                    continue
                normalized = normalize_candidate(doc)
                if normalized is None or normalized[0] not in validators:
                    named = f"kind {doc['kind']!r}" if "kind" in doc else f"$schema {doc.get('$schema')!r}"
                    errors.append(f"{source}: {named} names no UGAS schema")
                    continue

                schema_key, payload = normalized
                if has_placeholder(payload):
                    errors.append(f"{source}: placeholder values in a snippet that declares its type")
                    continue
                validate_document(validators[schema_key], payload, source, errors)
                validated_count += 1
                spec_validated += 1

    # A spec whose snippets all vanish (moved, renamed, re-fenced) must not pass quietly.
    if spec_validated == 0:
        errors.append("no complete schema snippet found in SPEC.adoc or spec/**/*.adoc")

    if errors:
        print("Schema example validation failed:\n")
        for error in errors:
            print(f"- {error}")
        return 1

    print(
        f"Schema example validation passed. Validated {validated_count} snippets "
        f"({spec_validated} from the spec)."
    )
    if skipped_spec:
        print(f"Skipped {skipped_spec} non-schema or partial spec snippets.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
