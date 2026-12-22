#!/usr/bin/env python3
"""Bundle the individual JSON schemas into one self-contained schemas/bundle.json.

Consumers (browser builds, CI, air-gapped) get one-file, network-free
validation: every entity type lives under ``#/$defs/<type>`` with all internal
``$ref``s rewritten to resolve inside the bundle. A top-level ``allOf`` of
``if``/``then`` clauses dispatches on the document's ``kind`` first, then on its
``$schema``: a document whose ``kind`` is the kind of ``<type>`` is validated
against that type's schema whatever its ``$schema`` says; a document without
``kind`` whose ``$schema`` names ``<type>`` is validated against it. A document
with an unknown ``kind``, or with no ``kind`` and a missing or unknown
``$schema``, is rejected.

Usage:
    build_schema_bundle.py <schemas-dir> <version> [--out schemas/bundle.json]
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

# Not entity types: skip the bundle itself, the meta-schemas, and examples.
SKIP = {"bundle"}


def rewrite_refs(node, type_name: str):
    """Prefix every internal (#/...) $ref so it resolves under #/$defs/<type>."""
    if isinstance(node, dict):
        out = {}
        for k, v in node.items():
            if k == "$ref" and isinstance(v, str) and v.startswith("#/"):
                out[k] = f"#/$defs/{type_name}{v[1:]}"
            else:
                out[k] = rewrite_refs(v, type_name)
        return out
    if isinstance(node, list):
        return [rewrite_refs(v, type_name) for v in node]
    return node


def load_type_body(path: Path, type_name: str) -> dict:
    schema = json.loads(path.read_text(encoding="utf-8"))
    schema.pop("$schema", None)
    schema.pop("$id", None)
    return rewrite_refs(schema, type_name)


def kinds_of(body: dict) -> list[str]:
    """The ``kind`` values an entity schema declares at its root: its ``const``, or the
    values of its ``enum`` (a long value and its short value, §1.3)."""
    kind = body.get("properties", {}).get("kind", {})
    values = [kind["const"]] if "const" in kind else kind.get("enum")
    if not values or not all(isinstance(v, str) for v in values):
        raise ValueError(f"schema {body.get('title')!r} declares no root kind const or enum")
    return list(values)


def build(schemas_dir: Path, version: str) -> dict:
    defs: dict[str, dict] = {}
    for path in sorted(schemas_dir.glob("*.json")):
        type_name = path.stem
        if type_name in SKIP:
            continue
        defs[type_name] = load_type_body(path, type_name)

    kinds = {t: kinds_of(body) for t, body in defs.items()}
    dispatch = []
    for t in defs:
        # kind decides; $schema types the document only when it has no kind.
        dispatch.append(
            {
                "if": {
                    "required": ["kind"],
                    "properties": {
                        "kind": {"const": kinds[t][0]} if len(kinds[t]) == 1 else {"enum": kinds[t]}
                    },
                },
                "then": {"$ref": f"#/$defs/{t}"},
            }
        )
        dispatch.append(
            {
                "if": {
                    "not": {"required": ["kind"]},
                    "required": ["$schema"],
                    "properties": {"$schema": {"pattern": rf"/schemas/{t}\.json$"}},
                },
                "then": {"$ref": f"#/$defs/{t}"},
            }
        )
    # Without this, a document matching no if-clause passes every then-clause
    # vacuously: an unknown kind, or a missing or unknown $schema without kind,
    # would validate as anything.
    known = "|".join(re.escape(t) for t in defs)
    dispatch.append(
        {
            "if": {"required": ["kind"]},
            "then": {"properties": {"kind": {"enum": sorted(v for values in kinds.values() for v in values)}}},
            "else": {
                "required": ["$schema"],
                "properties": {
                    "$schema": {"type": "string", "pattern": rf"/schemas/({known})\.json$"}
                },
            },
        }
    )

    return {
        "$schema": "http://json-schema.org/draft-07/schema#",
        "$id": f"https://ugas.jbltx.com/{version}/schemas/bundle.json",
        "title": "UGAS schema bundle",
        "description": (
            "Self-contained bundle of every UGAS entity schema. Validate an entity "
            "against #/$defs/<type>, or against the whole bundle to dispatch on its kind, "
            "else on the <type> its $schema names; the whole bundle rejects an unknown "
            "kind, and without kind a missing or unknown $schema. Resolves offline."
        ),
        "$defs": defs,
        "allOf": dispatch,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("schemas_dir")
    ap.add_argument("version")
    ap.add_argument("--out")
    args = ap.parse_args()

    schemas_dir = Path(args.schemas_dir)
    if not schemas_dir.is_dir():
        print(f"schemas dir not found: {schemas_dir}")
        return 1
    version = args.version if args.version.startswith("v") else f"v{args.version}"

    bundle = build(schemas_dir, version)
    out = Path(args.out) if args.out else schemas_dir / "bundle.json"
    out.write_text(json.dumps(bundle, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {out} ({len(bundle['$defs'])} entity types)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
