#!/usr/bin/env python3
"""Verify the generated consumer artifacts in a built version tree.

Doubles as the CI drift guard: run it after build-artifacts.sh. Checks that
  * index.json and sections/index.json validate against their meta-schemas,
  * every manifest resource path exists and its sha256 matches,
  * no section file splits a fenced code block or carries a stray Part heading,
  * the generated llms.txt lists every genre pack and every schema, and each of
    its links resolves from the docs root,
  * schemas/bundle.json accepts every example, genre entity and valid
    conformance fixture in the tree, rejects every invalid fixture, and has each
    of its $defs exercised by at least one of them,
  * no unsubstituted %%UGAS_VERSION%% placeholder is left in any file of the
    version tree (or in llms.txt / llms-full.txt / versions.json beside it).

Usage:
    check_artifacts.py <version-dir> <llms-txt>
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path

from jsonschema import Draft7Validator

FENCE_RE = re.compile(r"^\s*(```|~~~)")


def fail(msg: str, errors: list[str]) -> None:
    errors.append(msg)


def validate_meta(version_dir: Path, errors: list[str]) -> dict | None:
    manifest_path = version_dir / "index.json"
    sections_index = version_dir / "sections" / "index.json"
    meta_dir = version_dir / "schemas" / "manifest"

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    checks = [
        (manifest, meta_dir / "index.schema.json"),
        (json.loads(sections_index.read_text(encoding="utf-8")),
         meta_dir / "sections-index.schema.json"),
    ]
    genres_index = version_dir / "genres" / "index.json"
    if genres_index.is_file():
        checks.append(
            (json.loads(genres_index.read_text(encoding="utf-8")),
             meta_dir / "genres-index.schema.json")
        )
    # versions.json lives at the docs root (one level up), when the landing page
    # has already produced it.
    versions_json = version_dir.parent / "versions.json"
    if versions_json.is_file() and (meta_dir / "versions.schema.json").is_file():
        checks.append(
            (json.loads(versions_json.read_text(encoding="utf-8")),
             meta_dir / "versions.schema.json")
        )
    for data, schema_path in checks:
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
        errs = sorted(Draft7Validator(schema).iter_errors(data), key=lambda e: list(e.path))
        for e in errs:
            fail(f"{schema_path.name}: {list(e.path)} {e.message}", errors)
    return manifest


def check_checksums(version_dir: Path, manifest: dict, errors: list[str]) -> None:
    for r in manifest["resources"]:
        # manifest paths are docs-root-relative (vX/...); resolve against the
        # version dir by dropping that leading version segment — works whether
        # the dir is named vX (publish) or something else (preview dist/).
        rel = Path(*Path(r["path"]).parts[1:])
        p = version_dir / rel
        if not p.is_file():
            fail(f"manifest path missing on disk: {r['path']}", errors)
            continue
        digest = hashlib.sha256(p.read_bytes()).hexdigest()
        if digest != r["sha256"]:
            fail(f"checksum mismatch: {r['path']}", errors)
        if p.stat().st_size != r["bytes"]:
            fail(f"byte size mismatch: {r['path']}", errors)


def check_genre_index(version_dir: Path, errors: list[str]) -> None:
    gi = version_dir / "genres" / "index.json"
    if not gi.is_file():
        return
    data = json.loads(gi.read_text(encoding="utf-8"))

    def resolve(p: str) -> Path:  # strip leading vX/ segment
        return version_dir / Path(*Path(p).parts[1:])

    for pack in data.get("packs", []):
        if not resolve(pack["specPath"]).is_file():
            fail(f"genres/index.json specPath missing: {pack['specPath']}", errors)
        for e in pack["entities"]:
            if not resolve(e["path"]).is_file():
                fail(f"genres/index.json entity path missing: {e['path']}", errors)


ENTITY_SUFFIXES = {".yaml", ".yml", ".json"}


def load_entities(path: Path) -> list:
    """The entity documents in a file (a YAML file may hold several)."""
    text = path.read_text(encoding="utf-8")
    if path.suffix.lower() == ".json":
        return [json.loads(text)]
    import yaml
    return [d for d in yaml.safe_load_all(text) if d is not None]


def entity_files(version_dir: Path, *patterns: str) -> list[Path]:
    return sorted(
        p for pattern in patterns for p in version_dir.glob(pattern)
        if p.is_file() and p.suffix.lower() in ENTITY_SUFFIXES
    )


def check_bundle(version_dir: Path, errors: list[str]) -> None:
    bundle_path = version_dir / "schemas" / "bundle.json"
    if not bundle_path.is_file():
        return
    bundle = json.loads(bundle_path.read_text(encoding="utf-8"))
    try:
        Draft7Validator.check_schema(bundle)
    except Exception as e:  # malformed bundle
        fail(f"schemas/bundle.json is not a valid draft-07 schema: {e}", errors)
        return
    validator = Draft7Validator(bundle)
    defs = set(bundle.get("$defs", {}))

    # Every entity schema shipped next to the bundle must be in it.
    meta = {"bundle"}
    for path in sorted((version_dir / "schemas").glob("*.json")):
        if path.stem not in meta and path.stem not in defs:
            fail(f"schemas/bundle.json has no $defs.{path.stem} for schemas/{path.name}", errors)

    # Validating `{}` never reaches a `then` branch, so it would pass with every
    # $defs entry broken. Validate the instances that ship in the tree instead:
    # each one dispatches on its kind, else its $schema, into #/$defs/<type> and
    # follows the rewritten $refs there. A dangling $ref raises, which is reported.
    def problems(doc) -> list[str]:
        try:
            return [e.message for e in validator.iter_errors(doc)]
        except Exception as e:
            return [f"unresolved $ref: {e}"]

    kinds = {
        body.get("properties", {}).get("kind", {}).get("const"): name
        for name, body in bundle.get("$defs", {}).items()
    }

    def type_of(doc) -> str | None:
        if isinstance(doc, dict) and "kind" in doc:
            return kinds.get(doc["kind"])
        ref = doc.get("$schema") if isinstance(doc, dict) else None
        return ref.rsplit("/", 1)[-1].removesuffix(".json") if isinstance(ref, str) else None

    exercised: set[str] = set()
    valid = entity_files(
        version_dir, "schemas/examples/*", "genres/*/entities/*", "conformance/valid/*"
    )
    for path in valid:
        rel = path.relative_to(version_dir).as_posix()
        try:
            docs = load_entities(path)
        except Exception as e:
            fail(f"{rel}: cannot be parsed: {e}", errors)
            continue
        if not docs:
            fail(f"{rel}: holds no entity document", errors)
        for doc in docs:
            found = problems(doc)
            if found:
                fail(f"{rel}: rejected by schemas/bundle.json: {found[0]}", errors)
            elif type_of(doc) in defs:
                exercised.add(type_of(doc))

    for path in entity_files(version_dir, "conformance/invalid/*"):
        rel = path.relative_to(version_dir).as_posix()
        try:
            docs = load_entities(path)
        except Exception as e:
            fail(f"{rel}: cannot be parsed: {e}", errors)
            continue
        if not docs:
            fail(f"{rel}: holds no entity document", errors)
        for doc in docs:
            if not problems(doc):
                fail(f"{rel}: accepted by schemas/bundle.json but must be rejected", errors)

    if not valid:
        fail("no entity instance in the tree to validate schemas/bundle.json with", errors)
    for name in sorted(defs - exercised):
        fail(f"schemas/bundle.json $defs.{name} is exercised by no valid instance in the tree", errors)


def check_fences(version_dir: Path, errors: list[str]) -> None:
    for md in sorted((version_dir / "sections").glob("*.md")):
        in_fence = False
        for line in md.read_text(encoding="utf-8").splitlines():
            if FENCE_RE.match(line):
                in_fence = not in_fence
            elif not in_fence and re.match(r"^#\s+Part\s", line):
                # A grouping heading belongs to no section; one here is the
                # opening of the next Part appended to this chapter.
                fail(f"stray Part heading in section {md.name}: {line.strip()}", errors)
        if in_fence:
            fail(f"unbalanced code fence in section {md.name}", errors)


def check_rag(version_dir: Path, errors: list[str]) -> None:
    chunks_path = version_dir / "rag" / "chunks.jsonl"
    if not chunks_path.is_file():
        return
    meta = version_dir / "schemas" / "manifest" / "rag-chunk.schema.json"
    validator = Draft7Validator(json.loads(meta.read_text(encoding="utf-8"))) if meta.is_file() else None

    ids: set[str] = set()
    for lineno, line in enumerate(chunks_path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        chunk = json.loads(line)
        ids.add(chunk["id"])
        if validator is not None:
            for e in validator.iter_errors(chunk):
                fail(f"rag/chunks.jsonl:{lineno} {list(e.path)} {e.message}", errors)
        if chunk["text"].count("```") % 2:
            fail(f"rag/chunks.jsonl:{lineno} chunk {chunk['id']} splits a code fence", errors)
        if hashlib.sha256(chunk["text"].encode("utf-8")).hexdigest() != chunk["sha256"]:
            fail(f"rag/chunks.jsonl:{lineno} chunk {chunk['id']} sha256 mismatch", errors)

    index_path = version_dir / "rag" / "llms-index.json"
    if index_path.is_file():
        index = json.loads(index_path.read_text(encoding="utf-8"))
        for intent, chunk_ids in index.items():
            for cid in chunk_ids:
                if cid not in ids:
                    fail(f"rag/llms-index.json intent {intent!r} references unknown chunk {cid}", errors)


def check_behavior(version_dir: Path, manifest: dict, errors: list[str]) -> None:
    corpus = version_dir / "conformance" / "behavior"
    if not corpus.is_dir():  # Older version trees have no behavioral corpus.
        return
    from run_behavior_conformance import run
    try:
        run(corpus)
        expected = {p.name for p in corpus.glob("*.json") if p.name != "format.schema.json"}
        listed = {Path(r["path"]).name for r in manifest["resources"]
                  if r["kind"] == "behavioral-conformance"}
        if expected != listed:
            fail("behavior corpus manifest membership differs from disk", errors)
        for resource in manifest["resources"]:
            if resource["kind"] == "conformance" and "/conformance/behavior/" in resource["path"]:
                fail("behavior fixture misclassified as an entity fixture", errors)
    except Exception as exc:
        fail(f"behavioral conformance: {exc}", errors)


def check_core(version_dir: Path, manifest: dict, errors: list[str]) -> None:
    """Run the core behavioural corpus as packaged, against the packaged genre packs."""
    corpus = version_dir / "conformance" / "core"
    if not corpus.is_dir():  # Older version trees have no core corpus.
        return
    from run_core_conformance import run
    try:
        result = run(corpus, version_dir / "genres")
        for failure in result["failures"]:
            fail(f"core conformance: {failure}", errors)
        if not result["scenarios"]:
            fail("core conformance: the packaged corpus holds no scenario", errors)
        expected = {p.name for p in corpus.glob("*.json")
                    if p.name not in {"format.schema.json", "manifest.json", "trace.schema.json"}}
        listed = {Path(r["path"]).name for r in manifest["resources"]
                  if r["kind"] == "core-conformance"}
        if expected != listed:
            fail("core corpus manifest membership differs from disk", errors)
    except Exception as exc:
        fail(f"core conformance: {exc}", errors)


def check_llms(version_dir: Path, llms_path: Path, manifest: dict, errors: list[str]) -> None:
    text = llms_path.read_text(encoding="utf-8")
    packs = sorted(
        d.name for d in (version_dir / "genres").iterdir()
        if d.is_dir() and (d / "spec.adoc").is_file() and not d.name.startswith("_")
    )
    for pack in packs:
        if f"genres/{pack}/spec.adoc" not in text:
            fail(f"llms.txt missing genre pack: {pack}", errors)
    schema_yamls = sorted(
        p.name for p in (version_dir / "schemas").glob("*.yaml")
    )
    for s in schema_yamls:
        if f"schemas/{s}" not in text:
            fail(f"llms.txt missing schema: {s}", errors)

    # llms.txt sits at the docs root, so every link is docs-root-relative: into
    # this version's directory (as the manifest spells it), or to a root file.
    prefixes = {r["path"].split("/", 1)[0] for r in manifest["resources"] if "/" in r["path"]}
    root_files = {"llms-full.txt", "versions.json"}
    for target in re.findall(r"\]\(([^)\s]+)\)", text):
        if re.match(r"^[a-z][a-z0-9+.-]*:", target) or target in root_files:
            continue
        head, _, rest = target.partition("/")
        if head not in prefixes or not rest:
            fail(f"llms.txt link is not docs-root-relative: {target}", errors)
        elif not (version_dir / rest.split("#", 1)[0]).exists():
            fail(f"llms.txt link target missing on disk: {target}", errors)


PLACEHOLDER = b"%%UGAS_VERSION%%"


def check_placeholders(version_dir: Path, llms_path: Path, errors: list[str]) -> None:
    """No published file may still carry the source placeholder.

    Scans every file of the version tree (schemas, genre entities, conformance
    fixtures, sections, rag, HTML, ...) plus the docs-root files generated
    beside it, not only the two that were easiest to check.
    """
    outside = [llms_path, llms_path.parent / "llms-full.txt", version_dir.parent / "versions.json"]
    tree = sorted(p for p in version_dir.rglob("*") if p.is_file())
    seen: set[Path] = set()
    leaked: list[str] = []
    for f in tree + outside:
        key = f.resolve()
        if key in seen or not f.is_file():
            continue
        seen.add(key)
        if PLACEHOLDER in f.read_bytes():
            leaked.append(f.relative_to(version_dir).as_posix() if f in tree else f.name)
    for name in leaked[:25]:
        fail(f"unsubstituted %%UGAS_VERSION%% in {name}", errors)
    if len(leaked) > 25:
        fail(f"unsubstituted %%UGAS_VERSION%% in {len(leaked) - 25} more file(s)", errors)


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(f"Usage: {argv[0]} <version-dir> <llms-txt>", file=sys.stderr)
        return 2
    version_dir = Path(argv[1])
    llms_path = Path(argv[2])

    errors: list[str] = []
    manifest = validate_meta(version_dir, errors)
    if manifest is not None:
        check_checksums(version_dir, manifest, errors)
        check_behavior(version_dir, manifest, errors)
        check_core(version_dir, manifest, errors)
        check_llms(version_dir, llms_path, manifest, errors)
    check_genre_index(version_dir, errors)
    check_bundle(version_dir, errors)
    check_fences(version_dir, errors)
    check_rag(version_dir, errors)
    check_placeholders(version_dir, llms_path, errors)

    if errors:
        print(f"✗ {len(errors)} artifact check(s) failed:", file=sys.stderr)
        for e in errors:
            print(f"  - {e}", file=sys.stderr)
        return 1
    n = len(manifest["resources"]) if manifest else 0
    print(f"✓ artifacts OK ({n} resources, meta-schemas valid, checksums match)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
