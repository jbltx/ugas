#!/usr/bin/env python3
# GENERATED COPY of .claude/skills/gameplay-creator-assistant/scripts/validate_dir.py in the UGAS repository. Do not edit.
# Regenerate: python3 scripts/sync_skill_scripts.py
# Verify:     python3 scripts/sync_skill_scripts.py --check
"""Validate a directory of authored UGAS entities in a project that consumes UGAS.

Every YAML / JSON document under the directory is validated against the UGAS
schema bundle (`schemas/bundle.json`), which dispatches on the document's `kind`,
else on its `$schema`, and resolves offline. On top of the schema, the set must be
coherent:

  * every document names its type: by `kind` (one of the UGAS document types), or
    by `$schema` when it has no `kind`;
  * a `$schema` is `https://ugas.jbltx.com/<version>/schemas/<type>.json` with a
    concrete version (the `%%UGAS_VERSION%%` placeholder only means something
    inside the UGAS repository). With a `kind`, a `$schema` that is not the
    canonical URL of that kind is a note, not a failure;
  * every document names the same version, and it is the bundle's version.

Cross-entity references (an ability's `cost` naming an effect that exists, a tag
declared in the registry) are checked by `check_references.py`, which ships beside
this script and needs nothing more than this script does. It reports what
`checkReferences` from the `@ugas/spec` npm package reports. If that file is
missing, the report says the reference check was skipped; it is never reported
as passed.

The bundle is taken from, in order:
  1. `--bundle <file>`;
  2. `node_modules/@ugas/spec/schemas/bundle.json`, searched upward from the
     directory;
  3. the `@ugas/spec` package this script ships in, when the skill is used from
     `node_modules/@ugas/spec/skills/<name>/` (or a link to it);
  4. `https://ugas.jbltx.com/<version>/schemas/bundle.json`, where <version> is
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
# The `kind` of each document type, and the schema file it names.
KINDS: dict[str, str] = {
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
    # Short kind values (§1.3).
    "Effect": "gameplay_effect",
    "Ability": "gameplay_ability",
    "Controller": "gameplay_controller",
}


def own_package_bundle() -> Path | None:
    """The bundle of the `@ugas/spec` package this script ships in, if it ships in one."""
    try:
        package = Path(__file__).resolve().parents[3]  # <package>/skills/<name>/scripts/
        name = json.loads((package / "package.json").read_text(encoding="utf-8")).get("name")
    except (IndexError, OSError, ValueError):
        return None
    candidate = package / "schemas" / "bundle.json"
    return candidate if name == "@ugas/spec" and candidate.is_file() else None
ENTITY_SUFFIXES = {".yaml", ".yml", ".json"}


class CannotRun(Exception):
    """The validation could not be performed at all (exit 2)."""


def load_yaml_all(text: str) -> list:
    """Every document of a YAML text. With check_references.py beside this script, a key
    written twice in one mapping is an error ("key 'K' is written twice (line N)"), not its
    last value."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    try:
        from check_references import load_yaml_all as unique_keys
    except ImportError:
        return list(yaml.safe_load_all(text))
    return unique_keys(text)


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
            loaded = [json.loads(text)] if path.suffix == ".json" else load_yaml_all(text)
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


def document_type(entity: dict) -> str | None:
    """The type a document names: its `kind`, else the <type> of its `$schema`."""
    if "kind" in entity:
        return KINDS.get(entity["kind"]) if isinstance(entity["kind"], str) else None
    match = SCHEMA_URL.match(str(entity.get("$schema", "")))
    return match.group("type") if match else None


def check_schema_ids(
    documents: list[dict], allow_placeholder: bool, notes: list[dict] | None = None
) -> tuple[list[dict], str | None]:
    """Check each `kind` and `$schema`; return (failures, the single version named or None).

    Notes (a `$schema` that `kind` overrides) are appended to `notes`; they never fail.
    """
    failures: list[dict] = []
    versions: dict[str, list[str]] = {}
    for doc in documents:
        entity = doc["entity"]
        kind = entity.get("kind")
        has_kind = "kind" in entity
        if has_kind and (not isinstance(kind, str) or kind not in KINDS):
            failures.append({
                "path": doc["path"],
                "message": f"kind {kind!r} is not a UGAS document type; one of {', '.join(sorted(KINDS))}",
            })
            continue
        value = entity.get("$schema")
        if not isinstance(value, str):
            if has_kind:
                continue
            failures.append({
                "path": doc["path"],
                "message": f"no kind and no $schema; every document names its type by kind "
                           f"(e.g. kind: GameplayEffect) or by $schema "
                           f"{HOST}/<version>/schemas/<type>.json",
            })
            continue
        match = SCHEMA_URL.match(value)
        if has_kind and (not match or match.group("type") != KINDS[kind]):
            if notes is not None:
                notes.append({
                    "path": doc["path"],
                    "message": f"$schema {value} is not the canonical URL of kind {kind} "
                               f"({HOST}/<version>/schemas/{KINDS[kind]}.json); kind decides",
                })
            if not match:
                continue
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
    candidate = own_package_bundle()
    if candidate is not None:
        return json.loads(candidate.read_text(encoding="utf-8")), str(candidate)
    if version is None:
        raise CannotRun(
            "no schema bundle: pass --bundle, install @ugas/spec, or give the entities a "
            "concrete-version $schema so the bundle can be fetched"
        )
    url = f"{HOST}/{version}/schemas/bundle.json"
    # The site refuses urllib's default User-Agent (HTTP 403), so name the client.
    request = urllib.request.Request(url, headers={"User-Agent": "ugas-validate-dir"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:  # noqa: S310 - fixed https host
            return json.load(response), url
    except (urllib.error.URLError, TimeoutError, ValueError) as exc:
        raise CannotRun(
            f"cannot fetch {url} ({exc}); download it once and pass --bundle, or install @ugas/spec"
        ) from exc


# Keys commonly written for a schema property under another name, per entity type and
# place ("" is the document root, "*" any list index). A target is a dotted path from
# that place; the test suite checks every target exists in the schema bundle.
ABILITY_TAG_LISTS = (
    "abilityTags", "cancelAbilitiesWithTags", "blockAbilitiesWithTags",
    "activationRequiredTags", "activationBlockedTags", "activationOwnedTags",
)
ALIASES: dict[str, dict[str, dict[str, tuple[str, ...]]]] = {
    "gameplay_effect": {
        "": {"cues": ("gameplayCues",)},
    },
    "gameplay_ability": {
        "": {
            "onHit": ("tasks",), "steps": ("tasks",),
            "blockedByTags": ("activationBlockedTags",),
            "tags": ABILITY_TAG_LISTS, "Tags": ABILITY_TAG_LISTS,
        },
    },
    "attribute_set": {
        "attributes/*": {
            "id": ("name",),
            "initialValue": ("defaultBaseValue",), "baseValue": ("defaultBaseValue",),
            "defaultValue": ("defaultBaseValue",),
            "clamping": ("min", "max"), "Clamping": ("min", "max"),
        },
    },
    "gameplay_controller": {
        "": {"grantedAbilities": ("abilities",), "GrantedAbilities": ("abilities",)},
    },
}
# Said after an alias target, when the target alone does not show the form.
ALIAS_NOTES = {
    "tasks": ", a list of tasks such as {type: ApplyEffectToTarget, params: {effectClass: <effect>}}",
    "abilities": ", a list of {abilityClass: <ability>}",
    "min": " directly on the attribute; there is no clamping block",
    "abilityTags": " (and the other tag lists) at the ability's root; there is no tags block",
}


def canon(key: object) -> str | None:
    """Case- and underscore-insensitive form of a key, for hints only.

    The old boolean prefix goes too: `bIsRebindable` reads as `isRebindable`.
    """
    if not isinstance(key, str):
        return None
    if len(key) > 1 and key[0] == "b" and key[1].isupper():
        key = key[1:]
    return key.lower().replace("_", "")


def place(path: list) -> str:
    return "/".join("*" if isinstance(part, int) else str(part) for part in path)


# Keys written twice under two spellings (§1.3, §5.7, §7, §9.4): one of each group is written.
SPELLINGS = (("name", "id"), ("defaultBaseValue", "default", "base", "initial"), ("tag", "name"),
             ("operation", "op"))

# A modifier's operation (§9.4), by its value in lower case, and values written for one of them.
OPERATIONS = {"add": "Add", "addpost": "AddPost", "multiply": "Multiply", "override": "Override",
              "set": "Override", "mul": "Multiply", "mult": "Multiply", "times": "Multiply"}

# A controller's attributeSets entry (§4.6): each pair is one key under two spellings or forms.
SET_ENTRY_PAIRS = (("name", "set"), ("initial", "attributes"))


def key_hint(key: object, allowed: list[str], aliases: dict[str, tuple[str, ...]]) -> str | None:
    if isinstance(key, str) and key in aliases:
        targets = aliases[key]
        if targets == ("defaultBaseValue",):
            return f"write defaultBaseValue (or default) for {key!r}"
        listed = " and ".join(targets) if len(targets) < 3 else ", ".join(targets[:-1]) + " and " + targets[-1]
        return f"did you mean {listed} for {key!r}" + ALIAS_NOTES.get(targets[0], "")
    wanted = {canon(a): a for a in allowed}
    if canon(key) in wanted:
        return f"did you mean {wanted[canon(key)]} for {key!r}"
    return None


def hint(error, kind: str | None) -> str | None:
    """A "did you mean" for a schema error, or None. Never changes pass or fail."""
    path = list(error.absolute_path)
    # An effect's duration group (§9.2) is {policy, seconds}; `type` is the key of a magnitude.
    group_with_type = "write policy, not type: duration: {policy: HasDuration, seconds: n}"
    if kind == "gameplay_effect" and path[-1:] == ["duration"]:
        if isinstance(error.instance, str):
            policies = {p.lower(): p for p in ("Instant", "HasDuration", "Infinite")}
            policy = policies.get(error.instance.replace(" ", "").lower())
            return f"write durationPolicy: {policy}" if policy else "write the number: duration: 3"
        if (error.validator == "additionalProperties" and isinstance(error.instance, dict)
                and "type" in error.instance and ("seconds" in error.instance or "policy" in error.instance)):
            return group_with_type
    if kind == "gameplay_effect" and path[-2:] == ["duration", "type"] and error.validator == "enum":
        return group_with_type
    if (kind == "gameplay_effect" and len(path) == 3 and path[0] == "modifiers"
            and path[2] in ("operation", "op") and error.validator == "enum"
            and isinstance(error.instance, str) and error.instance.lower() in OPERATIONS):
        return f"write {OPERATIONS[error.instance.lower()]}"
    if (kind == "gameplay_effect" and path[-1:] == ["period"] and error.validator == "oneOf"
            and isinstance(error.instance, dict) and {"period", "seconds"} <= set(error.instance)):
        return "write period or seconds, not both"
    # Attributes as a mapping (§6.5): each value is the Attribute, without its name.
    if kind == "attribute_set" and len(path) == 2 and path[0] == "attributes" and isinstance(path[1], str):
        if error.validator == "type" and isinstance(error.instance, (int, float)) and not isinstance(error.instance, bool):
            return f"write {path[1]}: {{default: {error.instance}}}"
        if error.validator == "not" and isinstance(error.instance, dict) and "name" in error.instance:
            return "the key is the Attribute's name: leave name out"
    # A controller's initial (§4.6) maps each Attribute name to its Base Value.
    if (kind == "gameplay_controller" and path[-1:] == ["initial"] and error.validator == "type"
            and isinstance(error.instance, list)):
        return "write initial as a mapping: initial: {Health: 100}"
    if kind == "gameplay_controller" and error.validator == "not" and isinstance(error.instance, dict):
        for pair in SET_ENTRY_PAIRS:
            if set(pair) <= set(error.instance) and set(pair) <= set(error.validator_value.get("required", [])):
                return f"write {' or '.join(pair)}, not both"
    if error.validator == "oneOf" and isinstance(error.instance, dict):
        for group in SPELLINGS:
            written = [k for k in group if k in error.instance]
            if len(written) > 1:
                return (f"write {' or '.join(written)}, not both" if len(written) == 2
                        else f"write one of {', '.join(written)}")
    if error.validator == "additionalProperties" and isinstance(error.instance, dict):
        allowed = list(error.schema.get("properties", {}))
        aliases = ALIASES.get(kind or "", {}).get(place(path), {})
        hints = [key_hint(k, allowed, aliases) for k in error.instance if k not in allowed]
        hints = [h for h in hints if h]
        return "; ".join(hints) or None
    if error.validator == "not" and isinstance(error.instance, dict):
        doc = error.instance
        if error.validator_value == {"required": ["effects", "tasks"]}:
            return "write effects or tasks, not both"
        if "period" in doc and "duration" not in doc and "durationPolicy" not in doc:
            return "an effect with a period writes a duration or durationPolicy: Infinite"
        if "durationPolicy" in doc and isinstance(doc.get("duration"), dict) and "type" not in doc["duration"]:
            return "write the policy once: durationPolicy beside a number duration, or the group {policy, seconds}"
    return None


def schema_url_type(entity: dict) -> str | None:
    """The <type> the document's `$schema` names, whatever its `kind` says."""
    match = SCHEMA_URL.match(str(entity.get("$schema", "")))
    return match.group("type") if match else None


def validate_schema(documents: list[dict], bundle: dict) -> list[dict]:
    validator = Draft7Validator(bundle)
    failures: list[dict] = []
    for doc in documents:
        entity = doc["entity"]
        kind = document_type(entity)
        errors = sorted(validator.iter_errors(entity), key=lambda e: list(e.absolute_path))
        # An unknown `kind` is the file's error (check_schema_ids), but when `$schema` names
        # a type the body is also checked against it, so one round shows every error.
        body_type = schema_url_type(entity)
        if kind is None and "kind" in entity and body_type in bundle.get("$defs", {}):
            body = {k: v for k, v in entity.items() if k != "kind"}
            body_validator = Draft7Validator({"$ref": f"#/$defs/{body_type}", "$defs": bundle["$defs"]})
            errors += sorted(body_validator.iter_errors(body), key=lambda e: list(e.absolute_path))
            kind = body_type
        for error in errors:
            # The bundle's dispatch wraps each type in if/then; the cause is in the context.
            leaf = error
            while leaf.context:
                leaf = sorted(leaf.context, key=lambda e: len(list(e.absolute_path)))[-1]
            at = "/".join(str(part) for part in leaf.absolute_path) or "(root)"
            message = f"{at}: {leaf.message}"
            extra = hint(leaf, kind)
            if extra:
                message += f" ({extra})"
            failures.append({"path": doc["path"], "message": message})
    return failures


def check_references(directory: Path, documents: list[dict], notes: list[dict] | None = None) -> tuple[str, list[dict]]:
    """Return (status, failures); status is 'checked' or 'skipped: <why>'.

    The checker's notes on a static `Multiply` factor (below 0, 0 or 1) are appended to
    `notes`, in the checker's words; they never fail."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    try:
        import check_references as checker
    except ImportError:
        return "skipped: check_references.py is not beside validate_dir.py", []
    entities: dict = {}
    for doc in documents:
        kind = document_type(doc["entity"])
        # A document with no type is already a failure of its own.
        if kind is not None:
            entities.setdefault(kind, []).append((doc["path"], doc["entity"]))
    failures = []
    for error in checker.check_entities(entities, directory.name):
        path, _, message = error.partition(": ")
        failures.append({"path": path, "message": message})
    if notes is not None:
        for src, doc in entities.get("gameplay_effect", []):
            for modifier in checker.items(doc.get("modifiers")):
                note = checker.multiply_note(checker.mapping(modifier))
                if note:
                    message = f"{doc.get('name')}: Multiply on {checker.mapping(modifier).get('attribute')} {note}"
                    notes.append({"path": src, "message": message})
        # A tolerated spelling (a root `id`, `op`, `multiply`, ...) is valid: a note names the
        # format's spelling. The notes come from the checker, so both read the same.
        for note in checker.form_notes(entities):
            path, _, message = note.partition(": ")
            notes.append({"path": path, "message": message})
    return "checked", failures


def multiply_hint(version: str, directory: str) -> str:
    """Said on a version mismatch when the set holds a `Multiply`."""
    return (
        ". In earlier drafts a `Multiply` magnitude was a bonus: `0.5` meant +50%; it is now a factor: `1.5`."
        f" Convert with `ugas-migrate multiply --from {version} {directory}`, which also updates `$schema`,"
        " instead of editing the version"
    )


def holds_multiply(documents: list[dict]) -> bool:
    """Whether some document of the set holds a `Multiply` modifier: its `operation`, or
    `op`, another spelling of it, is `Multiply` or `multiply` (§9.4)."""
    for doc in documents:
        modifiers = doc["entity"].get("modifiers") if isinstance(doc["entity"], dict) else None
        for modifier in modifiers if isinstance(modifiers, list) else []:
            if not isinstance(modifier, dict):
                continue
            operation = modifier["operation"] if "operation" in modifier else modifier.get("op")
            if operation in ("Multiply", "multiply"):
                return True
    return False


def run(args: argparse.Namespace) -> dict:
    directory = Path(args.directory).resolve()
    if not directory.is_dir():
        raise CannotRun(f"not a directory: {directory}")
    documents, failures = load_documents(directory)
    if not documents and not failures:
        raise CannotRun(f"no .yaml / .yml / .json documents under {directory}")

    notes: list[dict] = []
    id_failures, version = check_schema_ids(documents, args.allow_placeholder, notes)
    failures += id_failures
    try:
        bundle, bundle_source = find_bundle(directory, args.bundle, version)
    except CannotRun as exc:
        # With a `$schema` to fix first, say so: that is why there is no bundle to pick.
        if not id_failures:
            raise
        bundle, bundle_source = None, "none"
        failures.append({"path": ".", "message": f"schema validation did not run: {exc}"})

    if bundle is not None:
        bundle_id = BUNDLE_ID.match(str(bundle.get("$id", "")))
        bundle_version = bundle_id.group("version") if bundle_id else None
        if version and bundle_version and bundle_version not in (version, PLACEHOLDER):
            failures.append({
                "path": ".",
                "message": f"documents target {version} but the bundle is {bundle_version} ({bundle_source})"
                + (multiply_hint(version, args.directory) if holds_multiply(documents) else ""),
            })
        failures += validate_schema(documents, bundle)
    references, reference_failures = check_references(directory, documents, notes)
    failures += reference_failures

    return {
        "directory": str(directory),
        "bundle": bundle_source,
        "version": version,
        "documents": len(documents),
        "references": references,
        "failures": failures,
        "notes": notes,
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
        for note in report["notes"]:
            print(f"NOTE {note['path']}: {note['message']}")
        print(f"bundle:     {report['bundle']}")
        print(f"documents:  {report['documents']}")
        print(f"references: {report['references']}")
        print(f"all_valid:  {str(report['all_valid']).lower()} ({len(report['failures'])} failures)")
    return 0 if report["all_valid"] else 1


if __name__ == "__main__":
    sys.exit(main())
