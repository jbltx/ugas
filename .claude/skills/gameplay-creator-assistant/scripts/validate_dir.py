#!/usr/bin/env python3
"""Validate a directory of authored UGAS entities in a project that consumes UGAS.

Every YAML / JSON document under the directory is validated against the UGAS
schema bundle (`schemas/bundle.json`), which dispatches on the document's own
`$schema` and resolves offline. On top of the schema, the set must be coherent:

  * every `$schema` is `https://ugas.jbltx.com/<version>/schemas/<type>.json`
    with a concrete version (the `%%UGAS_VERSION%%` placeholder only means
    something inside the UGAS repository);
  * every document names the same version, and it is the bundle's version.

Cross-entity references (an ability's `Cost` naming an effect that exists, a tag
declared in the registry) are checked with `checkReferences` from the
`@ugas/spec` npm package when Node and the package are available. When they are
not, the report says the reference check was skipped; it is never reported as
passed.

The bundle is taken from, in order:
  1. `--bundle <file>`;
  2. `node_modules/@ugas/spec/schemas/bundle.json`, searched upward from the
     directory;
  3. `https://ugas.jbltx.com/<version>/schemas/bundle.json`, where <version> is
     the one the entities name.

Usage:
    validate_dir.py <directory> [--bundle FILE] [--json] [--allow-placeholder]

Exit status: 0 all valid, 1 at least one failure, 2 could not run.
Requires: pyyaml, jsonschema.
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

try:
    import yaml
    from jsonschema import Draft7Validator
except ImportError as exc:  # pragma: no cover - environment guard
    print(f"error: missing dependency ({exc.name}). Run: pip install pyyaml jsonschema",
          file=sys.stderr)
    sys.exit(2)

HOST = "https://ugas.jbltx.com"
PLACEHOLDER = "%%UGAS_VERSION%%"
SCHEMA_URL = re.compile(
    r"^https://ugas\.jbltx\.com/(?P<version>[^/]+)/schemas/(?P<type>[a-z_]+)\.json$"
)
BUNDLE_ID = re.compile(r"^https://ugas\.jbltx\.com/(?P<version>[^/]+)/schemas/bundle\.json$")
PACKAGE_BUNDLE = Path("node_modules/@ugas/spec/schemas/bundle.json")
ENTITY_SUFFIXES = {".yaml", ".yml", ".json"}

NODE_REFERENCE_CHECK = """
import { checkReferences } from '@ugas/spec';
let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
process.stdout.write(JSON.stringify(checkReferences(JSON.parse(input))));
"""


class CannotRun(Exception):
    """The validation could not be performed at all (exit 2)."""


def load_documents(directory: Path) -> tuple[list[dict], list[dict]]:
    """Return (documents, failures). A document is {path, entity}."""
    documents: list[dict] = []
    failures: list[dict] = []
    files = sorted(
        p for p in directory.rglob("*")
        if p.is_file() and p.suffix in ENTITY_SUFFIXES and "node_modules" not in p.parts
    )
    for path in files:
        label = path.relative_to(directory).as_posix()
        try:
            text = path.read_text(encoding="utf-8")
            loaded = [json.loads(text)] if path.suffix == ".json" else list(yaml.safe_load_all(text))
        except (OSError, ValueError, yaml.YAMLError) as exc:
            failures.append({"path": label, "message": f"cannot parse: {exc}"})
            continue
        loaded = [doc for doc in loaded if doc is not None]
        if not loaded:
            failures.append({"path": label, "message": "file is empty"})
        for index, entity in enumerate(loaded):
            where = label if len(loaded) == 1 else f"{label}#{index}"
            if not isinstance(entity, dict):
                failures.append({"path": where, "message": "document is not a mapping"})
                continue
            documents.append({"path": where, "entity": entity})
    return documents, failures


def check_schema_ids(documents: list[dict], allow_placeholder: bool) -> tuple[list[dict], str | None]:
    """Check each `$schema`; return (failures, the single version named or None)."""
    failures: list[dict] = []
    versions: dict[str, list[str]] = {}
    for doc in documents:
        value = doc["entity"].get("$schema")
        if not isinstance(value, str):
            failures.append({"path": doc["path"], "message": "missing $schema"})
            continue
        match = SCHEMA_URL.match(value)
        if not match:
            failures.append({
                "path": doc["path"],
                "message": f"$schema is not {HOST}/<version>/schemas/<type>.json: {value}",
            })
            continue
        version = match.group("version")
        if version == PLACEHOLDER:
            if not allow_placeholder:
                failures.append({
                    "path": doc["path"],
                    "message": f"$schema carries the {PLACEHOLDER} placeholder; "
                               "write the concrete version this project targets",
                })
            continue
        versions.setdefault(version, []).append(doc["path"])
    if len(versions) > 1:
        summary = ", ".join(f"{v} ({len(paths)} documents)" for v, paths in sorted(versions.items()))
        failures.append({"path": ".", "message": f"documents name different versions: {summary}"})
        return failures, None
    return failures, next(iter(versions), None)


def find_bundle(directory: Path, explicit: str | None, version: str | None) -> tuple[dict, str]:
    """Return (bundle, where it came from)."""
    if explicit:
        path = Path(explicit)
        if not path.is_file():
            raise CannotRun(f"bundle not found: {path}")
        return json.loads(path.read_text(encoding="utf-8")), str(path)
    for parent in [directory, *directory.parents]:
        candidate = parent / PACKAGE_BUNDLE
        if candidate.is_file():
            return json.loads(candidate.read_text(encoding="utf-8")), str(candidate)
    if version is None:
        raise CannotRun(
            "no schema bundle: pass --bundle, install @ugas/spec, or give the entities a "
            "concrete-version $schema so the bundle can be fetched"
        )
    url = f"{HOST}/{version}/schemas/bundle.json"
    try:
        with urllib.request.urlopen(url, timeout=30) as response:  # noqa: S310 - fixed https host
            return json.load(response), url
    except (urllib.error.URLError, TimeoutError, ValueError) as exc:
        raise CannotRun(
            f"cannot fetch {url} ({exc}); download it once and pass --bundle, or install @ugas/spec"
        ) from exc


def validate_schema(documents: list[dict], bundle: dict) -> list[dict]:
    validator = Draft7Validator(bundle)
    failures: list[dict] = []
    for doc in documents:
        errors = sorted(validator.iter_errors(doc["entity"]), key=lambda e: list(e.absolute_path))
        for error in errors:
            # The bundle's dispatch wraps each type in if/then; the cause is in the context.
            leaf = error
            while leaf.context:
                leaf = sorted(leaf.context, key=lambda e: len(list(e.absolute_path)))[-1]
            at = "/".join(str(part) for part in leaf.absolute_path) or "(root)"
            failures.append({"path": doc["path"], "message": f"{at}: {leaf.message}"})
    return failures


def check_references(directory: Path, documents: list[dict]) -> tuple[str, list[dict]]:
    """Return (status, failures); status is 'checked' or 'skipped: <why>'."""
    node = shutil.which("node")
    if node is None:
        return "skipped: node is not installed", []
    project = next(
        (p for p in [directory, *directory.parents] if (p / PACKAGE_BUNDLE).is_file()), None
    )
    if project is None:
        return "skipped: @ugas/spec is not installed (npm install @ugas/spec@next)", []
    try:
        result = subprocess.run(
            [node, "--input-type=module", "-e", NODE_REFERENCE_CHECK],
            input=json.dumps(documents), capture_output=True, text=True, cwd=project,
            timeout=120, check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return f"skipped: could not run node ({exc})", []
    if result.returncode != 0:
        reason = (result.stderr.strip().splitlines() or ["unknown error"])[-1]
        return f"skipped: checkReferences failed to run ({reason})", []
    return "checked", [
        {"path": issue["path"], "message": issue["message"]} for issue in json.loads(result.stdout)
    ]


def run(args: argparse.Namespace) -> dict:
    directory = Path(args.directory).resolve()
    if not directory.is_dir():
        raise CannotRun(f"not a directory: {directory}")
    documents, failures = load_documents(directory)
    if not documents and not failures:
        raise CannotRun(f"no .yaml / .yml / .json documents under {directory}")

    id_failures, version = check_schema_ids(documents, args.allow_placeholder)
    failures += id_failures
    bundle, bundle_source = find_bundle(directory, args.bundle, version)

    bundle_id = BUNDLE_ID.match(str(bundle.get("$id", "")))
    bundle_version = bundle_id.group("version") if bundle_id else None
    if version and bundle_version and bundle_version not in (version, PLACEHOLDER):
        failures.append({
            "path": ".",
            "message": f"documents target {version} but the bundle is {bundle_version} ({bundle_source})",
        })

    failures += validate_schema(documents, bundle)
    references, reference_failures = check_references(directory, documents)
    failures += reference_failures

    return {
        "directory": str(directory),
        "bundle": bundle_source,
        "version": version,
        "documents": len(documents),
        "references": references,
        "failures": failures,
        "all_valid": not failures,
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Validate a directory of UGAS entities against the schema bundle."
    )
    parser.add_argument("directory")
    parser.add_argument("--bundle", help="path to schemas/bundle.json")
    parser.add_argument("--json", action="store_true", help="print the report as JSON")
    parser.add_argument(
        "--allow-placeholder", action="store_true",
        help=f"accept {PLACEHOLDER} in $schema (only correct inside the UGAS repository)",
    )
    args = parser.parse_args()
    try:
        report = run(args)
    except CannotRun as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    if args.json:
        print(json.dumps(report, indent=2))
    else:
        for failure in report["failures"]:
            print(f"FAIL {failure['path']}: {failure['message']}")
        print(f"bundle:     {report['bundle']}")
        print(f"documents:  {report['documents']}")
        print(f"references: {report['references']}")
        print(f"all_valid:  {str(report['all_valid']).lower()} ({len(report['failures'])} failures)")
    return 0 if report["all_valid"] else 1


if __name__ == "__main__":
    sys.exit(main())
