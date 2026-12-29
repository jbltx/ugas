#!/usr/bin/env python3
"""Validate and execute the core behavioural conformance corpus (`conformance/core/`).

Each scenario is one JSON file: a world (attributes and effects on a single
Gameplay Controller, written inline or loaded from a genre pack's real entity
files), a timeline of effect applications, and expectations — Current and Base
Values, tag counts, execution counts, application outcomes, cost affordability.
The format is described in `conformance/core/README.md` and pinned by
`conformance/core/format.schema.json`.

A one-controller scenario may also save the controller and restore it (series S,
§14): the reference writes each save as a `GCSnapshot`, and a `saved` check
compares that document, validated against `schemas/gc_snapshot.json`. A `load`
entry loads a document written in the scenario: the reference makes the checks of
§14.4 step 0 and §14.4.1, and a `load` check compares the outcome and the reason.

The format also writes what only a full runtime executes: several controllers,
an `AttributeBased` magnitude written inline, ability activation, a scene with
its regions, moves and region evaluations, a world save (§14.6) and the snapshot
of one controller among several. Those are the
scenarios of series E, kept in `conformance/engine/`. The reference
implementation refuses each of them by name; they are checked with `--results`.

Run from anywhere:

    python scripts/run_core_conformance.py
    python scripts/run_core_conformance.py --results observed.json
    python scripts/run_core_conformance.py --results observed.json --rel-tol 1e-5 --abs-tol 1e-5
    python scripts/run_core_conformance.py --corpus conformance/engine --results observed.json
    python scripts/run_core_conformance.py --round-trip
    python scripts/run_core_conformance.py --advance
    python scripts/run_core_conformance.py --advance-corpus DIR
    python scripts/run_core_conformance.py --results observed.json --advance

Without `--results` the scenarios are executed by the reference implementation,
the simulator bundled with the `ugas-schema-author` skill. With `--results` the
expectations are compared against observations produced by another runtime:
`{scenario_id: [observation, ...]}`, one observation per entry of the scenario's
`expect` list, in order (see "Consuming the corpus" in the README). `--rel-tol`
and `--abs-tol` loosen the number comparison for a runtime that computes in single
precision; the summary line then states the tolerance the result was obtained at.

An `advance` entry advances a save, or a document written in the scenario, by an
elapsed time before a load (§14.5): the reference does it in `advance_document`, and
the `advance` and `missed` checks compare its outcome and its list. `--advance` is
the advance pass: a save advanced over a stretch with no call must be the save made
live at its end, but for the values §14.5 leaves out ("The advance pass" in the
README).

`--round-trip` is the round-trip pass of §14.1: every scenario that does not save,
restore or load runs again with a save and an immediate restore inserted at the
instants of its `state` and `grants` checks, and must give the same observations and
trace ("The round-trip pass" in the README).

Expectations are authored by hand from the specification. This runner never
writes them.

Exit status: 0 when every scenario passes, 1 otherwise (2 for a usage error). The
last line printed is a one-line summary.
"""
from __future__ import annotations

import argparse
import copy
import dataclasses
import json
import math
import re
import sys
from pathlib import Path

import yaml
from jsonschema import Draft7Validator

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CORPUS = ROOT / "conformance" / "core"

# The reference implementation. A one-way import: `scripts/` reads the skill's
# simulator, the skill never imports from `scripts/`.
sys.path.insert(0, str(ROOT / ".claude" / "skills" / "ugas-schema-author" / "scripts"))
import simulate as S  # noqa: E402

# Two numbers are equal when they differ by at most 1e-9 absolutely or 1e-9
# relatively, whichever is larger. Every expected value in the corpus is a short
# decimal; the tolerance only absorbs binary floating-point residue (1.0 x 1.1 x
# 0.4 is 0.44000000000000006). Counts, outcomes and booleans compare exactly.
# These are the corpus's own tolerances: the reference implementation is always
# held to them, and `--results` can only loosen them (`--rel-tol`, `--abs-tol`).
REL_TOL = 1e-9
ABS_TOL = 1e-9

# Files of the corpus directory that are not scenarios.
SUPPORT_FILES = frozenset({"README.md", "format.schema.json", "manifest.json",
                           "trace.schema.json"})
FORMAT_SCHEMA = "format.schema.json"
TRACE_SCHEMA = "trace.schema.json"
# The series the reference implementation runs, and the one it does not.
SERIES = "CBPXTMGSHDQWF"
ENGINE_SERIES = "E"

# The name of the generated effect that holds a controller's `ownedTags` (§9.7).
OWNED_TAGS_EFFECT = "<ownedTags>"
# The fixed names of a one-controller snapshot: its `ownerActorId`, which is also
# every record's `instigatorGC` (every application is self-applied), and the one
# Attribute Set of an inline world.
OWNER = "controller"
ATTRIBUTE_SET = "attributes"
GC_SNAPSHOT_SCHEMA = ROOT / "schemas" / "gc_snapshot.json"
# Fields of an `ActiveEffectRecord` that an expected record of a `saved` check
# compares, and the document field each is read from. A field the expectation
# leaves out must be absent from the document, but `Stream` and `sourceLastValues`,
# which then assert nothing. `Handle` and `activationOrder` are not compared: handle
# numbers are the runtime's, and only the order of the ranks is fixed (a world
# save's `order`).
RECORD_FIELDS = ("effectClass", "durationPolicy", "level", "instigatorGC", "sourceAbility",
                 "remainingDuration", "periodicState", "queueIndex", "capturedAttributes",
                 "setByCallerMagnitudes", "stream", "grantHandles", "sourceLastValues")
WORLD_SAVE_SCHEMA = ROOT / "schemas" / "world_save.json"
# The simulator has no application that fails for its magnitudes. An application
# whose curve cannot be resolved (§9.4.2) is given this required tag, which no
# controller holds, so it fails as §9.1 says: rejected, and nothing changes.
UNRESOLVED_CURVE_TAG = "Reference.UnresolvedCurve"

# Simulator event kind -> the corpus's vocabulary.
EVENT_NAMES = {
    "apply": "applied", "tick": "executed", "expire": "expired",
    "remove": "removed", "merge": "merged", "queued": "queued", "refreshed": "refreshed",
    "rejected": "rejected", "save": "saved", "restore": "restored",
    "loaded": "loaded", "refused": "refused", "grant": "granted", "ungrant": "ungranted",
    "advanced": "advanced",
}
# The simulator kind of an `advance` entry that was refused. Its trace event is
# `refused`, named by `advance` and not by `load`.
ADVANCE_REFUSED = "advance-refused"
# The reasons a load is refused for (§14.4.1), in the order of its table: the
# order a runtime SHOULD check them in. When several apply, any one is correct,
# so every refused load of the corpus holds exactly one fault.
REASONS = ("unsupported-version", "malformed", "unknown-reference", "content-mismatch",
           "clock-mismatch", "dependency-cycle", "value-mismatch")


class CorpusError(Exception):
    """The corpus itself is malformed: a scenario, the manifest or a pack file."""


# ----------------------------------------------------------------------- loading
def load_json(path: Path):
    """Parse JSON strictly: no duplicate keys, no NaN / Infinity."""
    def pairs(items):
        seen = {}
        for key, value in items:
            if key in seen:
                raise CorpusError(f"{path.name}: duplicate key {key!r}")
            seen[key] = value
        return seen

    def constant(value):
        raise CorpusError(f"{path.name}: non-finite number {value}")

    def finite(value):
        number = float(value)
        if not math.isfinite(number):
            raise CorpusError(f"{path.name}: non-finite number {value}")
        return number

    try:
        return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=pairs,
                          parse_constant=constant, parse_float=finite)
    except (OSError, UnicodeDecodeError) as exc:
        raise CorpusError(f"{path.name}: cannot read: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise CorpusError(f"{path.name}: not valid JSON: {exc}") from exc


def load_corpus(corpus: Path, genres: Path | None = None) -> list:
    """Load every scenario, in manifest order. Raises CorpusError listing every
    problem with the file set, the manifest or a scenario's shape. `genres` is
    where a scenario's pack scene is read from (default: this repository's)."""
    if not corpus.is_dir():
        raise CorpusError(f"corpus directory {corpus} does not exist")
    problems = []
    # One format, one schema: a corpus that does not carry its own copy is
    # validated against the core corpus's.
    support = set(SUPPORT_FILES)
    schema_path = corpus / FORMAT_SCHEMA
    if not schema_path.is_file() and corpus.resolve() != DEFAULT_CORPUS.resolve():
        schema_path = DEFAULT_CORPUS / FORMAT_SCHEMA
        support.discard(FORMAT_SCHEMA)
        support.discard(TRACE_SCHEMA)
    schema = load_json(schema_path)
    Draft7Validator.check_schema(schema)
    validator = Draft7Validator(schema)

    manifest = load_json(corpus / "manifest.json")
    if (not isinstance(manifest, dict) or set(manifest) != {"scenarios"}
            or not isinstance(manifest["scenarios"], list)
            or not all(isinstance(i, str) for i in manifest["scenarios"])):
        raise CorpusError('manifest.json: expected {"scenarios": [id, ...]}')
    ids = manifest["scenarios"]
    if not ids:
        raise CorpusError("manifest.json: no scenarios listed")
    if ids != sorted(set(ids), key=id_order):
        problems.append("manifest.json: scenario ids must be sorted and unique: by series "
                        "letter, then by number (`E69` before `E100`)")

    # The directory must hold exactly the manifest's scenarios and the support
    # files: a deleted scenario, an unlisted one, a `.JSON` / `.json5` / `.yaml`
    # twin and a nested directory are all errors, never silently skipped.
    expected = {f"{i}.json" for i in ids} | support
    present = {p.name for p in corpus.iterdir()}
    for name in sorted(expected - present):
        problems.append(f"{name}: listed in manifest.json (or required) but missing")
    for name in sorted(present - expected):
        kind = "directory" if (corpus / name).is_dir() else "file"
        problems.append(f"{name}: unexpected {kind} — not a scenario listed in "
                        f"manifest.json")

    scenarios = []
    for scenario_id in sorted(set(ids), key=id_order):
        path = corpus / f"{scenario_id}.json"
        if not path.is_file():
            continue
        try:
            scenario = load_json(path)
        except CorpusError as exc:
            problems.append(str(exc))
            continue
        kinds = []
        errors = sorted(validator.iter_errors(scenario), key=lambda e: list(e.absolute_path))
        if errors:
            # The schema states which scenarios save what; the runner's sentence for
            # those rules reads better than the schema's, so it replaces it.
            kinds = safe_kind_problems(scenario)
            if kinds:
                problems.extend(f"{path.name}: {problem}" for problem in kinds)
                errors = [e for e in errors if not is_kind_error(schema, e)]
        for error in errors:
            where = "/".join(map(str, error.absolute_path)) or "<root>"
            problems.append(f"{path.name}: {where}: {error.message}")
        if errors or kinds:
            continue
        scenario = long_form_scenario(scenario)
        if scenario["id"] != scenario_id:
            problems.append(f"{path.name}: id {scenario['id']!r} does not match the "
                            f"file name")
        elif scenario["series"] != scenario_id[0]:
            problems.append(f"{path.name}: series {scenario['series']!r} does not "
                            f"match the id prefix")
        else:
            parts = engine_parts(scenario)
            if parts and scenario["series"] != ENGINE_SERIES:
                problems.append(f"{path.name}: uses {', '.join(parts)}, which only "
                                f"series {ENGINE_SERIES} may: the reference "
                                f"implementation runs every other series")
            elif not parts and scenario["series"] == ENGINE_SERIES:
                problems.append(f"{path.name}: series {ENGINE_SERIES} is for scenarios "
                                f"the reference implementation does not run, and it "
                                f"runs this one")
            else:
                found = [f"{path.name}: {problem}"
                         for problem in engine_problems(scenario, genres)
                         + persistence_problems(scenario)]
                problems.extend(found)
                if not found:
                    scenarios.append(scenario)
    if problems:
        raise CorpusError("\n".join(problems))
    return scenarios


# ------------------------------------------------------------- draws (§9.5)
def has_executions(scenario: dict) -> bool:
    """Whether an effect of the scenario's inline world has `Executions`: the
    format's `Roll` calculation, which draws from the instance's stream."""
    return any("executions" in effect for effect in scenario.get("world", {}).get("effects", []))


def roll(calculation: dict, stream) -> list:
    """The conformance calculation `Roll` (README, "World"): `NextInt(Min, Max)`
    from `context.RNG`, the instance's effect stream, and `Scale × roll` added to
    the Base Value of `Attribute`. It is the one Execution Calculation the
    reference adapter supplies to the simulator."""
    spec = calculation["roll"]
    if not spec["min"] < spec["max"]:
        raise CorpusError(f"Roll on {spec['attribute']!r}: Min {spec['min']} is not below "
                          f"Max {spec['max']}")
    drawn = stream.next_int(spec["min"], spec["max"])
    return [S.Modifier(spec["attribute"], "Add", spec["scale"] * drawn)]


# ------------------------------------------------------------------ engine parts
def engine_parts(scenario: dict) -> list:
    """The parts of a scenario that only a full runtime executes, by name.

    Empty for a scenario the reference implementation runs. A scenario that has
    any is of series E and is checked with `--results`.
    """
    world, pack = scenario.get("world", {}), scenario.get("pack", {})
    parts = []
    if "controllers" in world or "controllers" in pack:
        parts.append("several controllers")
    if any(isinstance(modifier["magnitude"], dict) and not is_scalable(modifier["magnitude"])
           for effect in world.get("effects", [])
           for modifier in effect.get("modifiers", [])):
        parts.append("an AttributeBased magnitude written inline")
    if any(isinstance(effect.get("duration"), dict) and not is_scalable(effect["duration"])
           for effect in world.get("effects", [])):
        parts.append("an AttributeBased Duration written inline")
    if "abilities" in world:
        parts.append("abilities written inline")
    if any("activate" in step for step in scenario["timeline"]):
        parts.append("ability activation")
    if any("trigger" in step for step in scenario["timeline"]):
        parts.append("an input trigger")
    if any("ungrant" in step for step in scenario["timeline"]):
        parts.append("an `ungrant` entry")
    if any(e["check"] == "active" for e in scenario["expect"]):
        parts.append("an `active` check")
    if any(e["check"] == "ungrant" for e in scenario["expect"]):
        parts.append("an `ungrant` check")
    if "scene" in world or "scene" in pack:
        parts.append("a scene")
    if any("move" in step for step in scenario["timeline"]):
        parts.append("a `move` entry")
    if any("evaluate" in step for step in scenario["timeline"]):
        parts.append("a region evaluation")
    if any("destroy" in step for step in scenario["timeline"]):
        parts.append("a `destroy` entry")
    if any("seed" in c for c in controller_entries(scenario)):
        parts.append("a controller `seed`")
    if any("activate" in step and "seed" in step for step in scenario["timeline"]):
        parts.append("a `seed` on an `activate` entry")
    if has_scene(scenario) and (
            any(("save" in step and "controller" not in step) or "load" in step
                or "advance" in step for step in scenario["timeline"])
            or any(e["check"] in ("saved", "load", "advance", "missed")
                   for e in scenario["expect"])):
        parts.append("a world save")
    if any("save" in step and "controller" in step for step in scenario["timeline"]):
        parts.append("a snapshot of one controller among several")
    if area_effects(scenario):
        parts.append("an Area written inline")
    if any("origin" in step for step in scenario["timeline"]):
        parts.append("a supplied `origin`")
    if any("rotation" in p for p in inline_placements(scenario)):
        parts.append("a placement `Rotation`")
    if any("unload" in step for step in scenario["timeline"]):
        parts.append("an `unload` entry")
    return parts


def area_effects(scenario: dict) -> set:
    """The names of the inline world's effects that declare `Area` (§17.3). A pack
    effect's `Area` is refused by the reference adapter, so a pack world has none."""
    return {e["name"] for e in scenario.get("world", {}).get("effects", []) if "area" in e}


def inline_placements(scenario: dict) -> list:
    """The placements of a scene written in the scenario, inline or in `pack.scene`;
    a pack scene named by its `Name` is the pack's and is not listed."""
    scene = scenario.get("world", {}).get("scene", scenario.get("pack", {}).get("scene"))
    return scene.get("placements", []) if isinstance(scene, dict) else []


def article(word: str) -> str:
    """`a` or `an` before a key written in a message."""
    return "an" if word[:1] in "aeiou" else "a"


def id_order(scenario_id: str) -> tuple:
    """The order of scenario ids: by series letter, then by number, so `E69` comes
    before `E100`. The whole id breaks a tie."""
    match = re.match(r"([A-Z])([0-9]+)", scenario_id)
    if not match:
        return (scenario_id, -1, scenario_id)
    return (match.group(1), int(match.group(2)), scenario_id)


def has_scene(scenario: dict) -> bool:
    """Whether the scenario's world is a scene: its saves are world saves (§14.6)."""
    return "scene" in scenario.get("world", {}) or "scene" in scenario.get("pack", {})


def written_world_saves(scenario: dict) -> list:
    """The documents a scene scenario writes in its timeline, as `load` or
    `advance` values. The format does not validate them: a scenario may hold one a
    runtime must refuse."""
    if not has_scene(scenario):
        return []
    return [step[key] for step in scenario["timeline"] for key in ("load", "advance")
            if isinstance(step.get(key), dict)]


def controller_entries(scenario: dict) -> list:
    """The entries that declare a controller and may give it a `seed`: the
    `controllers` of a world and the `configurations` of a scene. A pack world
    gives no Seed: its effects with `Executions` are refused."""
    world = scenario.get("world", {})
    return world.get("controllers", []) + world.get("configurations", [])


def scene_of(scenario: dict, genres: Path | None = None) -> tuple:
    """`(scene, pack index or None, problems)` of a scenario with a scene. A scene
    a pack names is read from the pack's entity files; one written inline is the
    scenario's own. `scene` is None when there is none or it cannot be read."""
    if "world" in scenario:
        return scenario["world"].get("scene"), None, []
    pack = scenario["pack"]
    if "scene" not in pack:
        return None, None, []
    try:
        index = load_pack(genres or ROOT / "genres", pack["name"])
    except CorpusError as exc:
        return None, None, [str(exc)]
    if isinstance(pack["scene"], dict):
        return pack["scene"], index, []
    scene = index.get("scene", {}).get(pack["scene"])
    if scene is None:
        return None, index, [f"pack {pack['name']!r} has no scene named {pack['scene']!r}"]
    problems = []
    if scene.get("extends"):
        problems.append(f"scene {pack['scene']!r} extends another scene, which the "
                        f"format does not compose")
    for number, placement in enumerate(scene.get("placements", []), start=1):
        where = f"scene {pack['scene']!r} placement {number}"
        if placement.get("enabled", True) is False:
            problems.append(f"{where} is disabled, which the format does not instantiate")
        handle = placement.get("instanceId")
        if not isinstance(handle, str) or not re.fullmatch(r"[a-z][a-z0-9-]*", handle):
            problems.append(f"{where} has no instanceId that is a handle "
                            f"([a-z][a-z0-9-]*): got {handle!r}")
    return scene, index, problems


def engine_problems(scenario: dict, genres: Path | None = None) -> list:
    """What the schema cannot say about a scenario with engine parts: that its
    handles and names exist, and the writing rules of a scene. The reference
    implementation finds the same mistakes in the scenarios it runs, by running
    them; nothing here runs these."""
    if not engine_parts(scenario):
        return []
    problems = []
    seeds = [(f"controller {c.get('id', c.get('name'))!r}", c["seed"])
             for c in controller_entries(scenario) if "seed" in c]
    seeds += [(f"timeline[{number}]", step["seed"])
              for number, step in enumerate(scenario["timeline"]) if "seed" in step]
    problems += [f"{where}: seed {seed} is above 2^64 - 1" for where, seed in seeds
                 if int(seed) > S.Stream.MASK64]
    declared = scenario.get("world", scenario.get("pack")).get("controllers", [])
    controllers = [c["id"] for c in declared]
    # Controllers with an anchor: a `move` names one of them.
    anchored = {c["id"] for c in declared if "position" in c}
    scene, index, found = scene_of(scenario, genres)
    problems += found
    regions = []
    if scene is not None:
        placements = scene.get("placements", [])
        controllers = [p.get("instanceId") for p in placements]
        anchored = {p.get("instanceId") for p in placements if "position" in p}
        # An instance a written world save creates that is no placement: its
        # instanceId names a controller from the load on (README, "World saves").
        # Kept out of the duplicate check: a written document lists ids again.
        spawned = []
        for document in written_world_saves(scenario):
            entries = document.get("instances")
            for entry in entries if isinstance(entries, list) else []:
                if not isinstance(entry, dict) or not isinstance(entry.get("controller"), str):
                    continue
                handle = entry.get("instanceId")
                if isinstance(handle, str) and handle not in controllers + spawned:
                    spawned.append(handle)
                # Created from its `Controller`, also under a placement's id (§14.6
                # rule 2): its anchor is the entry's.
                if isinstance(handle, str) and "position" in entry:
                    anchored.add(handle)
        regions = scene.get("regions", [])
        if index is None:
            world = scenario["world"]
            configurations = [c["name"] for c in world["configurations"]]
            effects = {e["name"] for e in world.get("effects", [])}
            for duplicate in sorted({c for c in configurations if configurations.count(c) > 1}):
                problems.append(f"duplicate configuration name {duplicate!r}")
            for configuration in world["configurations"]:
                for name in configuration.get("startup_effects", []):
                    if name not in effects:
                        problems.append(f"configuration {configuration['name']!r} names "
                                        f"unknown effect {name!r}")
        else:
            configurations = list(index.get("gameplay_controller", {}))
            effects = set(index.get("gameplay_effect", {}))
        for placement in placements:
            where = f"placement {placement.get('instanceId')!r}"
            if placement.get("controller") not in configurations:
                problems.append(f"{where} names unknown configuration "
                                f"{placement.get('controller')!r}")
            for entry in placement.get("startupEffects", []):
                # A string entry is the short form of {effectClass: <string>} (§4.6).
                name = entry if isinstance(entry, str) else entry.get("effectClass")
                if name not in effects:
                    problems.append(f"{where} names unknown effect {name!r}")
        for region in regions:
            for name in region.get("appliedEffects", []):
                if name not in effects:
                    problems.append(f"region {region.get('name')!r} names unknown "
                                    f"effect {name!r}")
        names = [r.get("name") for r in regions]
        for duplicate in sorted({n for n in names if names.count(n) > 1}):
            problems.append(f"duplicate region name {duplicate!r}")
    scene_checks = [e for e in scenario["expect"] if e["check"] == "scene"]
    if scene_checks and (len(scenario["expect"]) != 1 or scenario["timeline"]
                         or scenario["duration"] != 0):
        problems.append("a `scene` check stands alone: it is the only expectation, "
                        "the timeline is empty and the duration is 0")
    for duplicate in sorted({c for c in controllers if controllers.count(c) > 1}):
        problems.append(f"duplicate controller id {duplicate!r}")
    if scene is not None:
        controllers = controllers + spawned

    def known(name, what):
        if name is not None and name not in controllers:
            problems.append(f"{what} names unknown controller {name!r}")

    kinds, previous = {}, 0.0
    for number, step in enumerate(scenario["timeline"], start=1):
        where = f"timeline[{number}]"
        if step["at"] < previous:
            problems.append(f"{where}: timeline is not in time order at t={step['at']}")
        previous = step["at"]
        for key in ("source", "target", "controller", "move", "destroy"):
            known(step.get(key), f"{where}: {key}")
        if "move" in step and step["move"] in controllers and step["move"] not in anchored:
            problems.append(f"{where}: moves {step['move']!r}, which has no position")
        for key in ("remove_at", "cancel_at"):
            if step.get(key, step["at"]) < step["at"]:
                problems.append(f"{where}: {key} is before the entry's own time")
        if "id" in step:
            if step["id"] in kinds:
                problems.append(f"{where}: duplicate timeline id {step['id']!r}")
            kinds[step["id"]] = next(k for k in ("activate", "apply", "move", "evaluate",
                                                 "save", "restore", "load", "advance", "grant",
                                                 "trigger", "ungrant", "destroy", "unload")
                                     if k in step)
    for number, step in enumerate(scenario["timeline"], start=1):
        # An activation that names one grant names it by a timeline entry.
        target = step.get("handle", {})
        for key, wanted in (("held_by", "apply"), ("grant", "grant")):
            if key in target and kinds.get(target[key]) != wanted:
                problems.append(f"timeline[{number}]: handle {key} {target[key]!r} is not the "
                                f"id of {article(wanted)} `{wanted}` entry")
    problems += destroy_problems(scenario)
    problems += unload_problems(scenario, scene, [p.get("instanceId") for p in placements]
                                if scene is not None else [])
    problems += area_problems(scenario, scene, genres)
    problems += ability_problems(scenario, kinds)
    # §9.2: an expirationEffects entry names an effect of the world, as a task's
    # effectClass does.
    effect_names = {e["name"] for e in scenario.get("world", {}).get("effects", [])}
    for effect in scenario.get("world", {}).get("effects", []):
        for listed in effect.get("expirationEffects", []):
            if listed not in effect_names:
                problems.append(f"effect {effect['name']!r}: expirationEffects names unknown "
                                f"effect {listed!r}")
    for number, expectation in enumerate(scenario["expect"], start=1):
        where = f"expect[{number}]"
        known(expectation.get("controller"), f"{where}: controller")
        for entry in (expectation.get("list", []) + expectation.get("expirations", [])
                      if expectation["check"] == "missed" else []):
            known(entry.get("owner"), f"{where}: owner")
        if expectation.get("at", 0) > scenario["duration"]:
            problems.append(f"{where}: at t={expectation['at']} is past the "
                            f"scenario's duration")
        for key in ("after", "before"):
            if key in expectation and expectation[key] not in kinds:
                problems.append(f"{where}: {key} names unknown timeline id "
                                f"{expectation[key]!r}")
        targets = [t.get("controller") for t in expectation.get("targets", [])]
        for target in targets:
            known(target, f"{where}: targets")
        for duplicate in sorted({t for t in targets if targets.count(t) > 1}):
            problems.append(f"{where}: targets lists controller {duplicate!r} twice: an area "
                            f"application applies the effect once to each target")
        wanted = {"application": "apply", "activation": "activate",
                  "ungrant": "ungrant"}.get(expectation["check"])
        if wanted and kinds.get(expectation["id"]) != wanted:
            problems.append(f"{where}: id {expectation['id']!r} is not the id of an "
                            f"`{wanted}` entry")
    if regions:
        # The last `move` of an instant is followed by an `evaluate` at that instant:
        # nothing evaluates membership but the harness (README, "Scenes").
        last_move, last_evaluate = {}, {}
        for number, step in enumerate(scenario["timeline"], start=1):
            if "move" in step:
                last_move[step["at"]] = number
            if "evaluate" in step:
                last_evaluate[step["at"]] = number
        for at, number in last_move.items():
            if last_evaluate.get(at, 0) < number:
                problems.append(f"timeline[{number}]: the last `move` at t={at:g} is not "
                                f"followed by an `evaluate` at that instant")
    return problems


def destroy_problems(scenario: dict) -> list:
    """After its `destroy` entry a controller is named only by checks, which read its
    final state, and by `apply` and `activate`, which are then rejected (README,
    "Destroying a controller"). A `move` or a `trigger` of a controller that no longer
    exists is something the specification does not describe, so the format does not
    write one."""
    problems, destroyed = [], set()
    for number, step in enumerate(scenario["timeline"], start=1):
        for key in ("move", "controller"):
            if key == "controller" and "trigger" not in step:
                continue
            if step.get(key) in destroyed:
                kind = "move" if key == "move" else "trigger"
                problems.append(f"timeline[{number}]: a `{kind}` names {step[key]!r}, which a "
                                f"`destroy` entry before it destroyed")
        if "destroy" in step:
            destroyed.add(step["destroy"])
    return problems


def unload_problems(scenario: dict, scene, placements: list) -> list:
    """The writing rules of an `unload` entry (README, "Unloading a scene"): the
    scenario has a scene and the entry names it; from an `unload` to the next
    `restore` or accepted `load`, no `move` and no `trigger` of a placement's id,
    since its instance no longer exists, no `save`, since a capture is refused then
    and the format has no refused save, and no `load` expected `refused`, since the
    format has no refused world load into an unloaded world. A second `unload` there
    is allowed: it does nothing. A world load after an `unload` is allowed: from it on
    every id names the instance of the loaded world, and an id a loaded document
    lists with `Controller` is the instance of no placement (§14.6 rule 2)."""
    steps = [(number, step) for number, step in enumerate(scenario["timeline"], start=1)
             if "unload" in step]
    if not steps:
        return []
    if not has_scene(scenario):
        return [f"timeline[{number}]: an `unload` needs a scene" for number, _ in steps]
    problems = []
    name = scene.get("name") if isinstance(scene, dict) else None
    if name is None and isinstance(scenario.get("pack", {}).get("scene"), str):
        name = scenario["pack"]["scene"]
    for number, step in steps:
        if name is not None and step["unload"] != name:
            problems.append(f"timeline[{number}]: unloads {step['unload']!r}, which is not "
                            f"the scenario's scene {name!r}")
    refused = {e["id"] for e in scenario["expect"]
               if e["check"] == "load" and e.get("outcome") == "refused"}
    for number, step, unloaded, placed in unload_walk(scenario, placements):
        where = f"timeline[{number}]"
        if not unloaded or "unload" in step:
            continue
        if "load" in step and step.get("id") in refused:
            problems.append(f"{where}: a `load` expected `refused` after an `unload` and "
                            f"before the next accepted world load: the format has no "
                            f"refused world load into an unloaded world")
        if "save" in step:
            problems.append(f"{where}: a `save` after an `unload` and before the next "
                            f"`restore` or accepted `load`: a capture is refused then")
        for key, kind in (("move", "move"), ("controller", "trigger")):
            if key == "controller" and "trigger" not in step:
                continue
            if step.get(key) in placed:
                problems.append(f"{where}: a `{kind}` names {step[key]!r}, the instance of a "
                                f"placement an `unload` before it destroyed")
    return problems


def unload_walk(scenario: dict, placements: list):
    """Walk the timeline, yielding `(number, step, unloaded, placed)`: whether the
    scene is unloaded when the step comes (for an `unload`, before it), and the ids
    that name the instance of a placement then. A `restore` and an accepted `load`
    load the scene again; a `load` expected `refused` changes nothing. After a world
    load, an id its document lists with `Controller` is the instance of no placement
    (§14.6 rule 2); a restore brings back the placements of the save it restores."""
    refused = {e["id"] for e in scenario["expect"]
               if e["check"] == "load" and e.get("outcome") == "refused"}
    placed, unloaded, kept = set(placements), False, {}

    def displaced(document) -> set:
        entries = document.get("instances") if isinstance(document, dict) else None
        return {e.get("instanceId") for e in entries if isinstance(e, dict)
                and isinstance(e.get("controller"), str)} if isinstance(entries, list) else set()
    for number, step in enumerate(scenario["timeline"], start=1):
        yield number, step, unloaded, placed
        if "save" in step:
            kept[step["save"]] = placed
        if "advance" in step and "as" in step:
            kept[step["as"]] = (set(placements) - displaced(step["advance"])
                                if isinstance(step["advance"], dict)
                                else kept.get(step["advance"], placed))
        if "restore" in step:
            unloaded, placed = False, kept.get(step["restore"], placed)
        if "load" in step and step.get("id") not in refused:
            unloaded = False
            placed = set(placements) - displaced(step["load"])
        if "unload" in step:
            unloaded = True


def unloads_of_a_loaded_scene(scenario: dict) -> list:
    """The positions, from 0, of the `unload` entries that unload a loaded scene; an
    `unload` of a scene that is not loaded does nothing and has no event."""
    return [number - 1 for number, step, unloaded, _ in unload_walk(scenario, [])
            if "unload" in step and not unloaded]


def pack_entities(scenario: dict, genres: Path | None, kind: str) -> dict:
    """`{Name: document}` of one kind of entity of a pack world; empty for an inline
    world, or for a pack that cannot be read (found and reported elsewhere)."""
    if "pack" not in scenario:
        return {}
    try:
        return load_pack(genres or ROOT / "genres", scenario["pack"]["name"]).get(kind, {})
    except CorpusError:
        return {}


def area_problems(scenario: dict, scene=None, genres: Path | None = None) -> list:
    """The writing rules of an `Area` (an inline effect's or a pack effect's), a
    supplied `origin`, a placement's `Rotation` and the `application` check of an
    area entry (README, "An area application"). Empty for a scenario that has none
    of them."""
    areas = area_effects(scenario) | {name for name, effect in pack_entities(
        scenario, genres, "gameplay_effect").items() if "area" in effect}
    problems = []
    timeline = scenario["timeline"]
    applies = {step["id"]: step["apply"] for step in timeline if "apply" in step and "id" in step}
    for number, step in enumerate(timeline, start=1):
        where = f"timeline[{number}]"
        if "apply" in step and step["apply"] in areas and "remove_at" in step:
            problems.append(f"{where}: an `apply` of {step['apply']!r}, which declares `Area`, "
                            f"has no `remove_at`: an area application leaves no one instance "
                            f"to remove")
        if "origin" in step and step.get("apply") not in areas:
            problems.append(f"{where}: `origin` is written on an `apply` of an effect that "
                            f"declares `Area`: nothing else reads a WorldOrigin")
        held_by = step.get("handle", {}).get("held_by")
        if held_by in applies and applies[held_by] in areas:
            problems.append(f"{where}: handle held_by {held_by!r} names an `apply` of "
                            f"{applies[held_by]!r}, which declares `Area`: an area application "
                            f"creates one instance on each target, and none is the entry's")
    for number, expectation in enumerate(scenario["expect"], start=1):
        if expectation["check"] != "application" or expectation["id"] not in applies:
            continue
        area = applies[expectation["id"]] in areas
        if expectation["outcome"] == "made" and not area:
            problems.append(f"expect[{number}]: `made` names an `apply` of "
                            f"{applies[expectation['id']]!r}, which declares no `Area`")
        if expectation["outcome"] in ("applied", "merged", "queued", "refreshed") and area:
            problems.append(f"expect[{number}]: an `apply` of {applies[expectation['id']]!r}, "
                            f"which declares `Area`, is `made` or `rejected`, not "
                            f"`{expectation['outcome']}`")
    # An Area that a region, a Cost or a Cooldown names is an authoring error a
    # runtime refuses: the scenario says so, with the scene refused, or with the
    # activation of the ability rejected.
    if areas:
        alone = [e["check"] for e in scenario["expect"]] == ["scene"] \
            and scenario["expect"][0]["loaded"] is False
        world = scenario.get("world", {})
        for region in (scene or {}).get("regions", []) if isinstance(scene, dict) else []:
            for name in region.get("appliedEffects", []):
                if name in areas and not alone:
                    problems.append(f"region {region.get('name')!r} applies {name!r}, which "
                                    f"declares `Area`: the scenario expects the scene "
                                    f"refused, a `scene` check with `loaded: false`")
        activated = {step["id"]: step["activate"] for step in timeline
                     if "activate" in step and "id" in step}
        outcomes = {}
        for e in scenario["expect"]:
            if e["check"] == "activation" and e["id"] in activated:
                outcomes.setdefault(activated[e["id"]], set()).add(e["outcome"])
        # A `grants` check that does not list the ability states the refused grant.
        unlisted = [{g.get("ability") for g in e["grants"]} for e in scenario["expect"]
                    if e["check"] == "grants"]
        abilities = world.get("abilities", []) + list(
            pack_entities(scenario, genres, "gameplay_ability").values())
        for ability in abilities:
            name = ability.get("name")
            for key in ("cost", "cooldown"):
                if ability.get(key) not in areas or alone:
                    continue
                if "activated" in outcomes.get(name, set()):
                    problems.append(f"ability {name!r}: its {key} {ability[key]!r} declares "
                                    f"`Area`, so a runtime refuses to grant it, and the "
                                    f"scenario expects an activation of it `activated`")
                elif "rejected" not in outcomes.get(name, set()) and \
                        not any(name not in listed for listed in unlisted):
                    problems.append(f"ability {name!r}: its {key} {ability[key]!r} declares "
                                    f"`Area`: the scenario states the refused grant, with an "
                                    f"activation of it expected `rejected` or a `grants` check "
                                    f"that does not list it")
    for placement in inline_placements(scenario):
        if "rotation" not in placement:
            continue
        if "position" not in placement:
            problems.append(f"placement {placement.get('instanceId')!r} has a `Rotation` and "
                            f"no `Position`")
        if any("save" in step for step in timeline):
            problems.append(f"placement {placement.get('instanceId')!r} has a `Rotation`, and "
                            f"a scenario with a `Rotation` has no `save`: the format's world "
                            f"saves do not write one")
    return problems


def ability_problems(scenario: dict, kinds: dict) -> list:
    """The names of an inline world's abilities (`world.abilities`): every ability a
    grant, an activation or an `ungrant` names is one of them, every effect an
    ability names is an effect of the world, every Input Action a `trigger` names is
    bound to a grant, and every `held_by` of a `grants` check names an application.
    Empty for a world without abilities. An ability a runtime must refuse to grant (a
    `Cost` that is not Instant, an unknown task type) is not a problem here: the
    scenario says that the runtime refuses it."""
    world = scenario.get("world", {})
    if "abilities" not in world:
        return []
    problems = []
    names = [a["name"] for a in world["abilities"]]
    for duplicate in sorted({n for n in names if names.count(n) > 1}):
        problems.append(f"duplicate ability name {duplicate!r}")
    effects = {e["name"] for e in world.get("effects", [])}

    def tasks(listed):
        for task in listed:
            yield task
            yield from tasks(task.get("params", {}).get("tasks", []))

    for ability in world["abilities"]:
        where = f"ability {ability['name']!r}"
        for key in ("cost", "cooldown"):
            if key in ability and ability[key] not in effects:
                problems.append(f"{where}: {key} names unknown effect {ability[key]!r}")
        for task in tasks(ability.get("tasks", [])):
            effect = task.get("params", {}).get("effectClass")
            if effect is not None and effect not in effects:
                problems.append(f"{where}: task {task['type']} names unknown effect {effect!r}")
    grants = list(world.get("grants", []))
    for effect in world.get("effects", []):
        grants += effect.get("grantedAbilities", [])
    for grant in grants:
        if grant["abilityClass"] not in names:
            problems.append(f"a grant names unknown ability {grant['abilityClass']!r}")
    inputs = {g["inputId"] for g in grants if "inputId" in g}
    for number, step in enumerate(scenario["timeline"], start=1):
        where = f"timeline[{number}]"
        for key in ("activate", "grant", "ungrant"):
            if key in step and step[key] not in names:
                problems.append(f"{where}: {key} names unknown ability {step[key]!r}")
        if "input" in step:
            inputs.add(step["input"])
    for number, step in enumerate(scenario["timeline"], start=1):
        if "trigger" in step and step["trigger"] not in inputs:
            problems.append(f"timeline[{number}]: trigger {step['trigger']!r} is the inputId "
                            f"of no grant")
    for number, expectation in enumerate(scenario["expect"], start=1):
        for listed in expectation.get("grants", []) if expectation["check"] == "grants" else []:
            if listed.get("held_by") is not None and kinds.get(listed["held_by"]) != "apply":
                problems.append(f"expect[{number}]: held_by {listed['held_by']!r} is not the id "
                                f"of an `apply` entry")
            if listed["ability"] not in names:
                problems.append(f"expect[{number}]: lists unknown ability {listed['ability']!r}")
        if expectation["check"] == "active" and expectation["ability"] not in names:
            problems.append(f"expect[{number}]: names unknown ability {expectation['ability']!r}")
    return problems


# ------------------------------------------------------------- persistence (§14)
def kind_problems(scenario: dict) -> list:
    """Which saves a scenario writes (README, "World saves"): a scene saves its world,
    and several controllers without a scene save one controller at a time, named with
    `controller`, and have no `load`, no `advance` and no check of either."""
    world = scenario.get("world", scenario.get("pack", {}))
    scene, several = has_scene(scenario), "controllers" in world and not has_scene(scenario)
    problems = []
    for number, step in enumerate(scenario["timeline"], start=1):
        where = f"timeline[{number}]"
        if "save" in step and scene and "controller" in step:
            problems.append(f"{where}: a `save` in a scenario with a scene saves the world "
                            f"and names no `controller`")
        if several and "save" in step and "controller" not in step:
            problems.append(f"{where}: a `save` in a scenario with several controllers and "
                            f"no scene names the controller it captures with `controller`")
        for key in ("load", "advance"):
            if several and key in step:
                problems.append(f"{where}: a scenario with several controllers and no scene "
                                f"has no `{key}`: it saves one controller at a time")
    for number, expectation in enumerate(scenario["expect"], start=1):
        if several and expectation["check"] in ("load", "advance", "missed"):
            problems.append(f"expect[{number}]: a scenario with several controllers and no "
                            f"scene has no `{expectation['check']}` check: it has no `load` "
                            f"and no `advance`")
    return problems


KIND_BLOCKS = ("A scenario with a scene saves its world",
               "A scenario with several controllers and no scene saves one controller")


def safe_kind_problems(scenario: dict) -> list:
    """`kind_problems` of a scenario the schema refused: empty when its shape is too
    broken to read."""
    try:
        return kind_problems(scenario)
    except (KeyError, TypeError, AttributeError):
        return []


def is_kind_error(schema: dict, error) -> bool:
    """Whether a schema error is one of the rules `kind_problems` words: a timeline
    entry or a check kind refused by the world-save or several-controller block."""
    route = list(error.schema_path)
    if len(route) < 2 or route[0] != "allOf" or not isinstance(route[1], int):
        return False
    block = schema.get("allOf", [])[route[1]]
    if not str(block.get("description", "")).startswith(KIND_BLOCKS):
        return False
    return "timeline" in route or route[-3:] == ["properties", "check", "not"]


def persistence_problems(scenario: dict) -> list:
    """The writing rules of `save` and `restore` entries that the schema cannot
    state (README, "Saves and restores"). Empty for a scenario without them."""
    timeline = scenario["timeline"]
    kinds = kind_problems(scenario)
    if kinds:
        return kinds
    if not any("save" in step or "restore" in step or "load" in step or "advance" in step
               for step in timeline):
        if any(e["check"] == "saved" for e in scenario["expect"]):
            return ["a `saved` check names a save, and the timeline has none"]
        if any(e["check"] == "load" for e in scenario["expect"]):
            return ["a `load` check names a load, and the timeline has none"]
        if any(e["check"] in ("advance", "missed") for e in scenario["expect"]):
            return ["an `advance` or `missed` check names an advance, and the timeline has none"]
        return []
    # `saves` maps every document name (a save, or what an advance names with `as`)
    # to the time of the capture it comes from; a document advanced from one written
    # in the scenario comes from no capture and is not restored (`written`).
    problems, saves, written, advances = [], {}, set(), set()
    loads = [step for step in timeline if "load" in step]
    for number, step in enumerate(timeline, start=1):
        where = f"timeline[{number}]"
        later = timeline[number] if number < len(timeline) else None
        same_instant = later is not None and later["at"] == step["at"]
        if "save" in step:
            if step["save"] in saves:
                problems.append(f"{where}: a second save named {step['save']!r}")
            saves[step["save"]] = step["at"]
            if same_instant and "restore" not in later and "advance" not in later:
                problems.append(f"{where}: a save is the last entry of its instant, "
                                f"or is followed by advances and restores only")
        if "advance" in step:
            source = step["advance"]
            if isinstance(source, str) and source not in saves:
                problems.append(f"{where}: advances {source!r}, which no earlier entry "
                                f"saves or advances")
            if step["as"] in saves or step["as"] in advances:
                problems.append(f"{where}: a second document named {step['as']!r}")
            advances.add(step["as"])
            if isinstance(source, str) and source in saves:
                saves[step["as"]] = saves[source]
                if source in written:
                    written.add(step["as"])
            elif not isinstance(source, str):
                saves[step["as"]] = step["at"]
                written.add(step["as"])
            if same_instant and "restore" not in later and "advance" not in later:
                problems.append(f"{where}: an advance is the last entry of its instant, "
                                f"or is followed by advances and restores only")
        if "restore" in step:
            if step["restore"] not in saves:
                problems.append(f"{where}: restores {step['restore']!r}, which no earlier "
                                f"entry saves")
            elif step["restore"] in written:
                problems.append(f"{where}: restores {step['restore']!r}, advanced from a "
                                f"document written in the scenario: a `load` loads one")
            elif saves[step["restore"]] < step["at"] and any(
                    "apply" in other and saves[step["restore"]] < other["at"] <= step["at"]
                    for other in timeline):
                problems.append(f"{where}: an application between a save and its later "
                                f"restore would hold a handle the restored controller "
                                f"issues again")
            elif saves[step["restore"]] < step["at"] and any(
                    "grant" in other and saves[step["restore"]] < other["at"] <= step["at"]
                    for other in timeline):
                problems.append(f"{where}: a grant between a save and its later restore "
                                f"would hold a grant handle the restored controller "
                                f"issues again")
            if same_instant:
                problems.append(f"{where}: a restore is the last entry of its instant")
        if "load" in step:
            if same_instant:
                problems.append(f"{where}: a load is the last entry of its instant")
        for key in ("load", "advance"):
            if has_scene(scenario) and isinstance(step.get(key), dict) and \
                    not isinstance(step[key].get("instances"), list):
                problems.append(f"{where}: {article(key)} `{key}` in a scenario with a scene takes a world "
                                f"save, a document with `instances`")
        if "apply" in step and "remove_at" in step and any(
                step["at"] <= load["at"] < step["remove_at"] for load in loads):
            problems.append(f"{where}: a removal after a load names a handle of the state "
                            f"the load replaced")
        if "grant" in step and "ungrant_at" in step and any(
                step["at"] <= load["at"] < step["ungrant_at"] for load in loads):
            problems.append(f"{where}: a grant removal after a load names a grant handle of "
                            f"the state the load replaced")
    for number, expectation in enumerate(scenario["expect"], start=1):
        if expectation["check"] == "saved" and expectation["save"] not in saves:
            problems.append(f"expect[{number}]: names save {expectation['save']!r}, which "
                            f"no timeline entry writes")
        if expectation["check"] == "load" and expectation["id"] not in \
                {step["id"] for step in loads}:
            problems.append(f"expect[{number}]: names load {expectation['id']!r}, which is "
                            f"not the id of a `load` entry")
        if expectation["check"] in ("advance", "missed") and expectation["as"] not in advances:
            problems.append(f"expect[{number}]: names {expectation['as']!r}, which no "
                            f"`advance` entry names with `as`")
    return problems


_SNAPSHOT_VALIDATOR = None


def snapshot_validator() -> Draft7Validator:
    global _SNAPSHOT_VALIDATOR
    if _SNAPSHOT_VALIDATOR is None:
        schema = load_json(GC_SNAPSHOT_SCHEMA)
        Draft7Validator.check_schema(schema)
        _SNAPSHOT_VALIDATOR = Draft7Validator(schema)
    return _SNAPSHOT_VALIDATOR


def queue_index(record: dict) -> int:
    policy = record.get("executionPolicyState")
    return policy.get("queueIndex", 0) if isinstance(policy, dict) else 0


def document_problems(document, owner: str = OWNER) -> list:
    """What makes a captured document not a snapshot of the scenario's controller:
    it is malformed (`form_problems`), or its `ownerActorId` is not `owner`. An
    advanced document keeps the owner of its source, which may be another GC's.
    Empty for a well-formed snapshot."""
    problems = form_problems(document)
    if not problems and document["ownerActorId"] != owner:
        problems.append(f"ownerActorId is {document['ownerActorId']!r}, expected {owner!r}")
    if not problems:
        # grantedAbilities is written in grant order (14.2), ascending handle order
        # (8.1). Not a load refusal: a restore orders the grants by handle itself.
        granted = [int(g["handle"]) for g in document["grantedAbilities"]]
        if granted != sorted(granted):
            problems.append("grantedAbilities is not in grant order (ascending Handle)")
        # A record's grantHandles are in declaration order, which is the order the
        # grants were made in (8.1): ascending.
        for record in document["activeEffects"]:
            held = [int(h) for h in record.get("grantHandles", [])]
            if held != sorted(held):
                problems.append(f"the grantHandles of record {record['handle']} do not ascend")
    return problems


def form_problems(document) -> list:
    """What makes a document `malformed` (§14.4.1): it does not validate against
    `schemas/gc_snapshot.json`, or breaks a rule of its form that needs no game
    data. Empty for a well-formed snapshot."""
    errors = sorted(snapshot_validator().iter_errors(document), key=lambda e: list(e.path))
    if errors:
        where = "/".join(str(p) for p in errors[0].path) or "(root)"
        return [f"the document does not validate against schemas/gc_snapshot.json at "
                f"{where}: {errors[0].message}"]
    problems = []
    records = document["activeEffects"]
    handles = [int(r["handle"]) for r in records]
    if len(set(handles)) != len(handles):
        problems.append("a Handle is used twice")
    if "lastEffectHandle" in document and handles and \
            int(document["lastEffectHandle"]) < max(handles):
        problems.append("lastEffectHandle is below a Handle")
    # Grant handles: one sequence for the grants no instance holds and the grants
    # each record holds (14.4.1). A waiting record with grantHandles fails the schema.
    granted = [int(g["handle"]) for g in document["grantedAbilities"]]
    granted += [int(h) for r in records for h in r.get("grantHandles", [])]
    if len(set(granted)) != len(granted):
        problems.append("a grant handle is used twice")
    if "lastGrantHandle" in document and granted and \
            int(document["lastGrantHandle"]) < max(granted):
        problems.append("lastGrantHandle is below a grant handle")
    waiting = [queue_index(r) > 0 for r in records]
    if any(w and not later for w, later in zip(waiting, waiting[1:])):
        problems.append("a running record is listed after a waiting record")
    for name in dict.fromkeys(r["effectClass"] for r in records if "executionPolicyState" in r):
        indices = sorted(queue_index(r) for r in records
                         if r["effectClass"] == name and "executionPolicyState" in r)
        if indices != list(range(len(indices))):
            problems.append(f"the queueIndex values of {name!r} are not 0 .. n-1")
    for record in records:
        progress = record.get("periodicState", {})
        if queue_index(record) > 0 and (progress.get("periodElapsed", 0) != 0
                                        or progress.get("executionCount", 0) != 0):
            problems.append(f"waiting record {record['handle']} has period progress")
    # §14.3.5: in a snapshot, activationOrder is on every running record or on none,
    # and ascends strictly along them. (A waiting record with one fails the schema.)
    ranks = [r.get("activationOrder") for r in records if queue_index(r) == 0]
    given = [rank for rank in ranks if rank is not None]
    if given and len(given) != len(ranks):
        problems.append("some but not all running records carry an activationOrder")
    elif any(a >= b for a, b in zip(given, given[1:])):
        problems.append("the activationOrder values repeat or do not ascend")
    return problems + stream_problems(document)


def stream_problems(document) -> list:
    """What makes the `Stream`s of a schema-valid document `malformed` (§14.4.1,
    §14.3.6): a `State` or an `Increment` above 2^64 - 1, an even `Increment`, a
    waiting record whose `Stream.Draws` is not 0. Empty when there is none."""
    held = [("the snapshot's Stream", document.get("stream"))]
    held += [(f"the Stream of record {r['handle']}", r.get("stream"))
             for r in document["activeEffects"]]
    problems = []
    for where, stream in held:
        if stream is None:
            continue
        for key in ("state", "increment"):
            if int(stream[key]) > S.Stream.MASK64:
                problems.append(f"{where}: {key} {stream[key]} is above 2^64 - 1")
        if int(stream["increment"]) % 2 == 0:
            problems.append(f"{where}: Increment {stream['increment']} is even")
    for record in document["activeEffects"]:
        if queue_index(record) > 0 and record.get("stream", {}).get("draws", 0) != 0:
            problems.append(f"waiting record {record['handle']} has Stream.Draws "
                            f"{record['stream']['draws']}, not 0")
    return problems


def late_source_attributes(effect: dict) -> set:
    """The Attributes an effect reads from its instigator by a late `Source` read
    (§9.4.2): the backing attribute of each `AttributeBased` `Source` magnitude of a
    modifier of a durational effect that is not a `Snapshot`. Such a magnitude is
    live, or evaluated at each periodic execution. A `Duration` is evaluated once,
    at application, and an Instant effect reads once: neither is a late read. The
    corpus models no `Executions`, so no `OnExecution` capture is found here."""
    if effect.get("durationPolicy") == "Instant":
        return set()
    return {m["magnitude"]["backingAttribute"] for m in effect.get("modifiers", [])
            if isinstance(m.get("magnitude"), dict)
            and m["magnitude"].get("type") == "AttributeBased"
            and m["magnitude"].get("source", "Source") == "Source"
            and not m["magnitude"].get("snapshot", False)}


def load_refusal(document, sets: list, definitions: dict, curves: dict,
                 abilities: frozenset = frozenset(), late_source: dict | None = None,
                 advance: bool = False, clock: float = 0.0):
    """§14.4 step 0: `(reason, detail)` when the document must be refused, None
    when it passes every check that changes nothing. `value-mismatch` needs the
    restored state and is checked by the caller (`Reference.load`).

    `sets` is `[(set name, [attribute names])]` the controller registers,
    `definitions` the world's effects by name, `abilities` the abilities the world
    knows (`world_abilities`), `late_source` the Attributes each effect reads by a
    late `Source` read (`late_source_attributes`), computed from `definitions` when
    not given (a pack world gives it: its magnitudes are already resolved). The world of a scenario has no region,
    so every document that names one is refused, and there
    is never a cycle to find (`dependency-cycle` needs live magnitudes, which only
    a runtime has).

    With `advance`, the checks of the advance of a lone snapshot (§14.5): only what
    the document and the game data decide. `sets` is then the Attribute Sets the
    data defines (`data_sets`), the owner is not checked, regions are not checked,
    and no registered attribute is asked for a Base Value: these need the GC the
    document is loaded into.

    A `Stream` (§14.3.6) is checked for its form (`stream_problems`, `malformed`),
    its `Profile` (`unknown-reference`) and, on a record, for being there exactly
    when the effect has `Executions` (`content-mismatch`).

    `clock` is the restoring clock (§14.3.3): the time of the load, or `0` for the
    advance of a lone snapshot (§14.5). A running record of a periodic effect
    outside its window is `clock-mismatch`."""
    version = document.get("version") if isinstance(document, dict) else None
    if type(version) is int and version != S.SNAPSHOT_VERSION:
        return "unsupported-version", f"Version {version}"
    problems = form_problems(document)
    if problems:
        return "malformed", problems[0]

    # unknown-reference: what the document names that the world does not have.
    if not advance and document["ownerActorId"] != OWNER:
        return "unknown-reference", f"ownerActorId {document['ownerActorId']!r}"
    registered = dict(sets)
    for attribute_set in document["attributeSets"]:
        if attribute_set["name"] not in registered:
            return "unknown-reference", f"Attribute Set {attribute_set['name']!r}"
        for attribute in attribute_set["attributes"]:
            if attribute["name"] not in registered[attribute_set["name"]]:
                return "unknown-reference", f"Attribute {attribute['name']!r}"
    for record in document["activeEffects"]:
        if record["effectClass"] not in definitions:
            return "unknown-reference", f"effect {record['effectClass']!r}"
    for grant in document["grantedAbilities"]:
        if grant["abilityClass"] not in abilities:
            return "unknown-reference", f"ability {grant['abilityClass']!r}"
    for membership in [] if advance else document.get("regions", []):
        return "unknown-reference", f"region {membership['region']!r}"
    held = [("the snapshot's Stream", document.get("stream"))]
    held += [(f"the Stream of record {r['handle']}", r.get("stream"))
             for r in document["activeEffects"]]
    for where, stream in held:
        if stream is not None and stream["profile"] != S.Stream.PROFILE:
            return "unknown-reference", f"{where}: Profile {stream['profile']!r}"

    # content-mismatch: a record against the definition it names, and a
    # registered attribute without a Base Value.
    merged = set()
    for record in document["activeEffects"]:
        effect = definitions[record["effectClass"]]
        name = record["effectClass"]
        period = effect.get("period", {}).get("period")
        if record["durationPolicy"] != effect["durationPolicy"]:
            return "content-mismatch", f"{name}: durationPolicy {record['durationPolicy']}"
        if ("periodicState" in record) != (period is not None):
            return "content-mismatch", f"{name}: periodicState and Period disagree"
        if period is not None and not record["periodicState"]["periodElapsed"] < period:
            return "content-mismatch", f"{name}: periodElapsed is not below the Period"
        sequence = effect.get("executionPolicy") == "RunInSequence"
        if ("executionPolicyState" in record) != sequence:
            return "content-mismatch", f"{name}: executionPolicyState and policy disagree"
        if effect.get("executionPolicy") == "RunInMerge":
            if name in merged:
                return "content-mismatch", f"{name}: two records of a RunInMerge effect"
            merged.add(name)
        if ("stream" in record) != bool(effect.get("executions")):
            return "content-mismatch", (f"{name}: a Stream on an effect without Executions"
                                        if "stream" in record else
                                        f"{name}: no Stream on an effect with Executions")
        # A running record holds one grant per entry of its effect (9.8): no ability
        # of a core world is refused, so every entry grants. Absent counts as none.
        if queue_index(record) == 0 and \
                len(record.get("grantHandles", [])) != len(effect.get("grantedAbilities", [])):
            return "content-mismatch", (f"{name}: grantHandles are not as many as the "
                                        f"grants of its effect")
        try:
            for modifier in effect.get("modifiers", []):
                magnitude_at(modifier["magnitude"], record["level"], curves)
            magnitude_at(effect.get("duration"), record["level"], curves)
        except UnresolvedCurve:
            return "content-mismatch", f"{name}: a magnitude cannot be evaluated"
        # §14.3.2: a record whose instigator is another GC holds the kept value of
        # every Attribute its late Source reads read. Other keys are ignored.
        instigator = record.get("instigatorGC")
        if instigator is not None and instigator != document["ownerActorId"]:
            reads = (late_source[name] if late_source is not None and name in late_source
                     else late_source_attributes(effect))
            kept = record.get("sourceLastValues", {})
            for attribute in sorted(reads):
                if attribute not in kept:
                    return "content-mismatch", (f"{name}: no sourceLastValues entry "
                                                f"for {attribute!r}")
    given = {a["name"] for s in document["attributeSets"] for a in s["attributes"]}
    for _, names in [] if advance else sets:
        for attribute in names:
            if attribute not in given:
                return "content-mismatch", f"no Base Value for {attribute!r}"

    # clock-mismatch: a running periodic record outside the restoring clock's window
    # (§14.3.3). Its activation time and the clock must be held at a time resolution
    # below its Period, or the catch-up of its due times has no bound (§9.3 rule 3).
    for record in document["activeEffects"]:
        period = definitions[record["effectClass"]].get("period", {}).get("period")
        if period is None or queue_index(record) > 0:
            continue
        state = record["periodicState"]
        start = activation_time(clock, state["periodElapsed"], state["executionCount"], period)
        if not (time_resolution(start) < period and time_resolution(clock) < period):
            return "clock-mismatch", (f"{record['effectClass']}: executionCount "
                                      f"{state['executionCount']} puts its activation time at "
                                      f"{start!r}, where the time resolution is not below its "
                                      f"Period {period!r}")
    return None


def time_resolution(time: float) -> float:
    """The reference's time resolution at clock `time` (§9.3 rule 7): two due times are
    the same instant when they differ by at most this (`simulate.same_instant`)."""
    return max(1e-12 * abs(time), S.TIME_EPS)


def activation_time(clock: float, period_elapsed: float, count: int, period: float) -> float:
    """`clock - periodElapsed - executionCount x Period` (§14.3.3 rule 3), infinite when
    it does not fit a float."""
    try:
        return clock - period_elapsed - float(count) * period
    except OverflowError:
        return -math.inf


# ------------------------------------------------- offline advance (§14.5)
class AdvanceRefused(Exception):
    """An advance that returns no list and changes nothing (§14.5): `reason` is the
    §14.4.1 reason of a document the check refuses, None for a bad `elapsed`."""

    def __init__(self, reason, detail: str) -> None:
        super().__init__(detail)
        self.reason = reason
        self.detail = detail


@dataclasses.dataclass
class Run:
    """`NewRun` of §14.5: a record that runs during the gap. `saved` is the record as
    it was in the document before the advance; `end` is None for an Infinite one."""
    record: dict
    saved: dict
    start: float
    end: float | None
    started: bool = False
    ended: bool = False


def new_run(record: dict, start: float, started: bool = False) -> Run:
    end = start + record["remainingDuration"] if record["durationPolicy"] == "HasDuration" \
        else None
    return Run(record, copy.deepcopy(record), start, end, started)


def order_starters(pairs: list, document: dict) -> list:
    """The records that start at one instant, as `(predecessor, starter)` pairs, in
    the order they start: the order their predecessors became active (§14.5, §9.3
    rule 4). The pairs come in that order already; `document` is the document as
    given, which plays no part."""
    return pairs


def executes_on_application(definition: dict) -> bool:
    """Whether a record that starts makes an execution on application (§9.6)."""
    return bool(definition.get("period", {}).get("executeOnApplication", False))


def scheduled_count(start: float, period: float, elapsed_in_period: float, stop: float) -> int:
    """How many due times `start + (n + 1) * period - elapsed_in_period` are at or
    before `stop`, each compared as an instant (§9.3 rule 7), never a quotient. The
    quotient only gives a first guess, which the comparisons correct."""
    n = max(0, int(math.floor((stop - start + elapsed_in_period) / period)) - 1)
    while S.at_or_before(start + (n + 1) * period - elapsed_in_period, stop):
        n += 1
    while n > 0 and not S.at_or_before(start + n * period - elapsed_in_period, stop):
        n -= 1
    return n


def period_elapsed_after(last: float, elapsed: float, period: float) -> float:
    """`periodElapsed` of a record that remains: `0` when its last execution was due
    at `elapsed` (§14.5, a closed instant), the time since it otherwise."""
    return 0.0 if S.same_instant(last, elapsed) else elapsed - last


def missed_entries(owner: str, run: Run, first_at: float, period: float, count: int,
                   on_application: bool) -> list:
    """The entry of one instance in the list (§14.5 `MissedExecutions`)."""
    return [{"Owner": owner, "Record": run.saved, "FirstAt": first_at, "period": period,
             "Count": count, "OnApplication": on_application}]


def ordered_missed(missed: list) -> list:
    """The list, in the order the instances became active (§14.5): the order it was
    built in."""
    return missed


def drop_copies(document: dict) -> None:
    """Remove every `currentValue` copy of the document (§14.5)."""
    for attribute_set in document["attributeSets"]:
        for attribute in attribute_set["attributes"]:
            attribute.pop("currentValue", None)


def greatest_grant_handle(document: dict) -> int:
    """`lastGrantHandle`, or the greatest grant handle of the snapshot when absent."""
    if "lastGrantHandle" in document:
        return int(document["lastGrantHandle"])
    handles = [int(g["handle"]) for g in document["grantedAbilities"]]
    handles += [int(h) for r in document["activeEffects"] for h in r.get("grantHandles", [])]
    return max(handles, default=0)


def greatest_effect_handle(document: dict) -> int:
    """`lastEffectHandle`, or the greatest `Handle` of the snapshot when absent."""
    if "lastEffectHandle" in document:
        return int(document["lastEffectHandle"])
    return max((int(r["handle"]) for r in document["activeEffects"]), default=0)


def write_last_handles(document: dict, last_effect: int, last_grant: int) -> None:
    """An advance that changes anything writes `lastEffectHandle` and
    `lastGrantHandle`: the values the snapshot as given has or defaults to, the
    second past every grant handle the advance issued (§14.5). An expiry may drop
    the record or grant that held the greatest handle, and the default of the
    advanced document would then be lower. A value of 0 (no handle issued) stays
    absent: a handle is from 1."""
    for key, value in (("lastEffectHandle", last_effect), ("lastGrantHandle", last_grant)):
        if value:
            document[key] = str(value)


def advance_document(document: dict, elapsed, definitions: dict, timestamp=None,
                     check=None) -> tuple:
    """`AdvanceOfflineTime` of §14.5 on a lone snapshot. Returns `(advanced
    document, executions, expirations)`: `executions` holds one `MissedExecutions`
    per instance with at least one listed execution, `expirations` one
    `MissedExpiration` per record that expired in the gap and whose effect lists
    `expirationEffects` (§9.2), in the order the expiries were processed. `document` is not changed. `definitions` is the
    world's effects by name; `check(document)` is the check of §14.4.1 without
    `value-mismatch` and `dependency-cycle`, `(reason, detail)` or None. Raises
    AdvanceRefused for an `elapsed` that is negative or not finite, and for a
    document the check refuses."""
    if isinstance(elapsed, bool) or not isinstance(elapsed, (int, float)) \
            or not math.isfinite(elapsed) or elapsed < 0:
        raise AdvanceRefused(None, f"elapsed {elapsed!r} is negative or not finite")
    if check is not None:
        found = check(document)
        if found is not None:
            raise AdvanceRefused(*found)
    doc = copy.deepcopy(document)
    if elapsed == 0:
        return doc, [], []
    owner = doc["ownerActorId"]
    records = doc["activeEffects"]
    runs = [new_run(r, 0.0) for r in records if queue_index(r) == 0]
    waiting = [r for r in records if queue_index(r) > 0]
    orders = [r["activationOrder"] for r in records if "activationOrder" in r]
    next_order = max(orders, default=0) + 1
    last_effect = greatest_effect_handle(doc)
    last_grant = greatest_grant_handle(doc)
    changed = False
    expirations = []

    # 1. Expiries and starts, in the order of §9.3 rule 4.
    while True:
        due = [x for x in runs if not x.ended and x.end is not None
               and S.at_or_before(x.end, elapsed)]
        if not due:
            break
        t = min(x.end for x in due)
        pairs = []
        for x in due:  # in activation order: the order of `runs`
            if not S.same_instant(x.end, t):
                continue
            x.ended = changed = True
            for membership in doc.get("regions", []):
                membership["appliedEffects"] = [h for h in membership["appliedEffects"]
                                                if h != x.record["handle"]]
            queue = sorted((r for r in waiting if r["effectClass"] == x.record["effectClass"]),
                           key=queue_index)
            if queue:  # the hand-over (§9.6): it starts at x.end
                waiting.remove(queue[0])
                pairs.append((x, new_run(queue[0], x.end, started=True)))
            # Listed, not applied (§14.5): after the hand-over, in expiry order.
            effects = definitions[x.record["effectClass"]].get("expirationEffects", [])
            if effects:
                expirations.append({"Owner": owner, "Record": x.saved, "At": x.end,
                                    "Effects": list(effects)})
        for x, y in order_starters(pairs, document):
            if "activationOrder" in x.record:
                y.record["activationOrder"] = next_order
                next_order += 1
            grants = len(definitions[y.record["effectClass"]].get("grantedAbilities", []))
            if grants:
                y.record["grantHandles"] = [str(last_grant + k) for k in range(1, grants + 1)]
                last_grant += grants
            runs.append(y)

    # 2. The executions of the gap, one entry per instance, and the timers of the
    # records that remain.
    missed = []
    for x in runs:
        definition = definitions[x.record["effectClass"]]
        stop = x.end if x.ended else elapsed
        state = x.record.get("periodicState")
        period = None
        if state is not None:
            period = definition["period"]["period"]
            # §14.5: the window of §14.3.3 on the clock this run ends at, its expiry
            # or the end of the gap (a lone snapshot's gap starts at clock 0). Outside
            # it the due times stop moving and no count of them ends.
            if not time_resolution(stop) < period:
                raise AdvanceRefused("clock-mismatch", (
                    f"{x.record['effectClass']}: the advance runs it to the clock {stop!r}, "
                    f"where the time resolution is not below its Period {period!r}"))
            phase = state["periodElapsed"]
            on_application = x.started and executes_on_application(definition)
            n = scheduled_count(x.start, period, phase, stop)
            count = n + (1 if on_application else 0)
            if count:
                first_at = x.start if on_application else x.start + period - phase
                missed += missed_entries(owner, x, first_at, period, count, on_application)
            if not x.ended:
                last = x.start + n * period - phase
                state["periodElapsed"] = period_elapsed_after(last, elapsed, period)
                next_due = n + 1
        if not x.ended and x.end is not None:
            remaining = x.end - elapsed
            if period is not None:
                # §14.3.3: where the expiry falls on one of its own executions, the
                # two fields agree exactly. Only remainingDuration moves.
                ahead = period - state["periodElapsed"]
                k = round((remaining - ahead) / period)
                if k >= 0 and S.same_instant(
                        x.start + (next_due + k) * period - phase, x.end):
                    remaining = ahead + k * period
            x.record["remainingDuration"] = remaining

    # 3. The document: running records in the order they became active, then the
    # waiting records by queue, the queues in the order of their running records,
    # queueIndex from 0 (§14.3).
    running = [x.record for x in runs if not x.ended]
    ordered = list(running)
    for record in running:
        if "executionPolicyState" in record:
            record["executionPolicyState"]["queueIndex"] = 0
    for name in dict.fromkeys(r["effectClass"] for r in running):
        for index, record in enumerate(sorted((r for r in waiting if r["effectClass"] == name),
                                              key=queue_index), start=1):
            record["executionPolicyState"]["queueIndex"] = index
            ordered.append(record)
    doc["activeEffects"] = ordered
    if changed:
        drop_copies(doc)
    write_last_handles(doc, last_effect, last_grant)
    if timestamp is None:
        doc.pop("captureTimestamp", None)
    else:
        doc["captureTimestamp"] = timestamp
    return doc, ordered_missed(missed), expirations


def expected_record(expected: dict) -> dict:
    """An expected record in the document's shape: `queueIndex` is written flat."""
    record = {k: v for k, v in expected.items() if k != "queueIndex"}
    if "queueIndex" in expected:
        record["executionPolicyState"] = {"queueIndex": expected["queueIndex"]}
    return record


def stream_check_problems(want, have, where: str) -> list:
    """A `Stream` check (`saved`): `null` asserts there is none, an object its
    `State` (decimal text) and `Draws` (an integer), exactly."""
    if want is None:
        return [] if have is None else [f"{where} is {have!r}, expected none"]
    if not isinstance(have, dict):
        return [f"{where} is missing, expected {want!r}"]
    problems = []
    if have.get("state") != want["state"]:
        problems.append(f"{where}.State is {have.get('state')!r}, expected {want['state']!r}")
    if type(have.get("draws")) is not int or have["draws"] != want["draws"]:
        problems.append(f"{where}.Draws is {have.get('draws')!r}, expected {want['draws']!r}")
    return problems


def record_problems(expected: dict, observed: dict, rel_tol: float, abs_tol: float) -> list:
    """Differences between one expected record and one record of the document."""
    want = expected_record(expected)
    problems = []
    for field in RECORD_FIELDS:
        key = "executionPolicyState" if field == "queueIndex" else field
        if key == "stream":
            # Left out asserts nothing; null asserts the record has none.
            if key in want:
                problems += stream_check_problems(want[key], observed.get(key), "stream")
            continue
        if key == "sourceLastValues" and key not in want:
            # Left out asserts nothing (§14.3.2: written only for another instigator).
            continue
        if key not in want:
            if key in observed:
                problems.append(f"{key} is {observed[key]!r}, expected none")
            continue
        if key not in observed:
            problems.append(f"{key} is missing, expected {want[key]!r}")
        elif key == "grantHandles":
            # A count: the handle numbers are the runtime's.
            if len(observed[key]) != want[key]:
                problems.append(f"grantHandles holds {len(observed[key])} handle(s), "
                                f"expected {want[key]}")
        elif not values_equal(want[key], observed[key], rel_tol, abs_tol, key):
            problems.append(f"{key} is {observed[key]!r}, expected {want[key]!r}")
    return problems


# Record fields that are integers: compared exactly. Every other number is a value
# or a time, compared within the tolerance.
INTEGER_FIELDS = frozenset({"level", "executionCount", "queueIndex"})


def values_equal(want, have, rel_tol: float, abs_tol: float, key: str = "") -> bool:
    """Numbers within the tolerance (an integer field exactly), everything else
    exactly, objects key by key."""
    if isinstance(want, dict):
        return isinstance(have, dict) and set(want) == set(have) and all(
            values_equal(want[k], have[k], rel_tol, abs_tol, k) for k in want)
    if isinstance(want, (bool, str)):
        return type(have) is type(want) and have == want
    if isinstance(want, (int, float)):
        if key in INTEGER_FIELDS:
            return type(have) is int and have == want
        return numbers_equal(have, want, rel_tol, abs_tol)
    return want == have


# ------------------------------------------------------------------ curves (§9.4.2)
class UnresolvedCurve(Exception):
    """A magnitude names a curve the runtime cannot resolve."""


def is_scalable(magnitude) -> bool:
    return isinstance(magnitude, dict) and magnitude.get("type") == "ScalableFloat"


def usable_curves(documents) -> dict:
    """`{Name: Points}` of the curves a runtime resolves. A curve whose points are
    not in strictly ascending `In` is refused, and so is every curve of a repeated
    name; a magnitude that names one of those names nothing."""
    documents = list(documents)
    names = [document["name"] for document in documents]
    return {
        document["name"]: document["points"] for document in documents
        if names.count(document["name"]) == 1
        and all(b["in"] > a["in"] for a, b in zip(document["points"], document["points"][1:]))
    }


def curve_value(points: list, x: float) -> float:
    """Linear between two neighbouring points, the first or last `Out` outside them."""
    if x <= points[0]["in"]:
        return float(points[0]["out"])
    for a, b in zip(points, points[1:]):
        if x == b["in"]:
            return float(b["out"])
        if x < b["in"]:
            return interpolate(float(a["in"]), float(a["out"]), float(b["in"]), float(b["out"]), float(x))
    return float(points[-1]["out"])


def interpolate(in0: float, out0: float, in1: float, out1: float, x: float) -> float:
    """§9.4.2: the line through two points at `x` strictly between them, in the order that
    overflows at no step: the weights first, each from its own distance, then the difference
    of the outs when they have one sign, else a weighted sum."""
    span = in1 - in0
    w1 = (x - in0) / span
    if (out0 >= 0) == (out1 >= 0) or out0 == 0 or out1 == 0:
        return out0 + (out1 - out0) * w1
    return out0 * ((in1 - x) / span) + out1 * w1


def magnitude_at(magnitude, level: int, curves: dict) -> float:
    """A neutral magnitude at a level: the number itself, or `Value × Curve(level)`
    with `Value` 1 when it is absent."""
    if not is_scalable(magnitude):
        return magnitude
    points = curves.get(magnitude["curve"])
    if points is None:
        raise UnresolvedCurve(magnitude["curve"])
    return magnitude.get("value", 1.0) * curve_value(points, level)


# ------------------------------------------------------------- genre-pack adapter
# kind value -> type name (design D4: kind decides, else $schema).
KIND_TYPES = {
    "AttributeSet": "attribute_set", "Curve": "curve", "GameplayAbility": "gameplay_ability",
    "GameplayController": "gameplay_controller", "GameplayEffect": "gameplay_effect",
    "TagRegistry": "gameplay_tag", "GCSnapshot": "gc_snapshot", "InputAction": "input_action",
    "InputActionSet": "input_action_set", "InputMapping": "input_mapping",
    "InputModifier": "input_modifier", "Scene": "scene", "WorldSave": "world_save",
    # Short kind values (§1.3).
    "Effect": "gameplay_effect", "Ability": "gameplay_ability", "Controller": "gameplay_controller",
}


def schema_kind(document) -> str:
    """The type a document names: its kind, else the <type> of its $schema."""
    if isinstance(document, dict) and "kind" in document:
        return KIND_TYPES.get(document["kind"], "")
    url = document.get("$schema", "") if isinstance(document, dict) else ""
    return url.rsplit("/", 1)[-1].removesuffix(".json") if isinstance(url, str) else ""


def load_pack(genres: Path, name: str) -> dict:
    """Every entity of a pack, as {kind: {Name: document}}."""
    entities = genres / name / "entities"
    if not entities.is_dir():
        raise CorpusError(f"genre pack {name!r}: no directory {entities}")
    index: dict = {}
    for path in sorted(entities.glob("*.yaml")):
        for document in yaml.safe_load_all(path.read_text(encoding="utf-8")):
            if not isinstance(document, dict):
                continue
            document = named(document)
            if "name" not in document:
                continue
            if schema_kind(document) == "attribute_set":
                # Every reader of the pack's sets sees the long form of their attributes.
                document = long_form_attribute_set(document)
            bucket = index.setdefault(schema_kind(document), {})
            if document["name"] in bucket:
                raise CorpusError(f"genre pack {name!r}: two "
                                  f"{schema_kind(document)} entities named "
                                  f"{document['name']!r}")
            bucket[document["name"]] = document
    return index


# Effect fields the adapter converts, fields that cannot change the attribute or
# tag state of the one controller a scenario models, and everything else — which
# is refused, so a scenario can never quietly drop behaviour.
CONVERTED_EFFECT_FIELDS = frozenset({
    "name", "durationPolicy", "duration", "period", "modifiers", "grantedTags",
    "applicationRequiredTags", "applicationBlockedTags", "executionPolicy",
    "maxInstances", "overflowPolicy", "priority", "grantedAbilities", "gameplayCues",
    "effectTags", "removeEffectsWithTags", "expirationEffects",
})
INERT_EFFECT_FIELDS = frozenset({"$schema", "kind", "metadata", "description"})


def scalar_magnitude(magnitude, what: str):
    """A pack `ScalableFloat` in the corpus's neutral shape: a number when it is a
    static `Value`, the object itself when it reads a `Curve`. A number is the short
    form of a static `Value` (§9.4.2)."""
    if isinstance(magnitude, (int, float)) and not isinstance(magnitude, bool):
        return float(magnitude)
    if is_scalable(magnitude) and magnitude.get("curveInput", "Level") == "Level":
        if set(magnitude) <= {"type", "value"} and "value" in magnitude:
            return float(magnitude["value"])
        if set(magnitude) <= {"type", "value", "curve", "curveInput"} and "curve" in magnitude:
            return {k: magnitude[k] for k in ("type", "value", "curve") if k in magnitude}
    raise CorpusError(f"{what}: only a ScalableFloat with a static Value or a Curve "
                      f"can be modelled here, got {magnitude!r}")


def neutral_effect(document: dict, where: str) -> dict:
    """A pack effect in the corpus's neutral shape, magnitudes still unresolved."""
    name = document["name"]
    unsupported = sorted(set(document) - CONVERTED_EFFECT_FIELDS - INERT_EFFECT_FIELDS)
    if unsupported:
        raise CorpusError(f"{where}: effect {name!r} uses {unsupported}, which a "
                          f"core scenario cannot model (an engine seam or a "
                          f"multi-controller feature)")
    effect = bare_attributes(long_form_effect(
        {k: document[k] for k in CONVERTED_EFFECT_FIELDS if k in document}))
    if "duration" in effect:
        effect["duration"] = scalar_magnitude(effect["duration"], f"{where}: {name} Duration")
    if "grantedAbilities" in effect:
        effect["grantedAbilities"] = grant_entries(effect["grantedAbilities"])
    return effect


def bounds_of(attribute: dict) -> dict:
    """An attribute's bounds (§5.4): its `min` and `max`, those it declares. A bound
    written `Set.Attribute` names the attribute `Attribute` (§6.5)."""
    return {k: bare_name(attribute[k]) for k in ("min", "max") if k in attribute}


def bare_name(name):
    """The attribute a reference names: `Set.Attribute` is `Attribute` (§6.5). The
    reference checker checks the set; a core world has no sets."""
    return name.split(".", 1)[1] if isinstance(name, str) and name.count(".") == 1 else name


def bare_attributes(effect: dict) -> dict:
    """A pack effect with each attribute reference (a modifier's `attribute`, a
    `backingAttribute`) written by the attribute's name alone (§6.5)."""
    def magnitude(m):
        if isinstance(m, dict) and "backingAttribute" in m:
            return {**m, "backingAttribute": bare_name(m["backingAttribute"])}
        return m

    effect = dict(effect)
    if "duration" in effect:
        effect["duration"] = magnitude(effect["duration"])
    if "modifiers" in effect:
        effect["modifiers"] = [
            {**m, "attribute": bare_name(m.get("attribute")), "magnitude": magnitude(m.get("magnitude"))}
            if isinstance(m, dict) else m for m in effect["modifiers"]]
    return effect


def grant_entries(entries: list) -> list:
    """Grant entries (a configuration's `abilities`, an effect's `grantedAbilities`)
    with the fields a grant reads (§4.6, §9.8): `abilityClass`, `level` (1 when
    absent) and `inputId` when given."""
    return [{k: entry[k] for k in ("abilityClass", "level", "inputId") if k in entry}
            for entry in entries]


def renamed(document: dict, spellings: tuple, to: str) -> dict:
    """The document with the one key of `spellings` it writes renamed `to`, in its
    place. Written twice or more (invalid), it is left as written."""
    written = [k for k in (to, *spellings) if k in document]
    if len(written) != 1 or written[0] == to:
        return document
    return {(to if k == written[0] else k): v for k, v in document.items()}


def named(document: dict) -> dict:
    """A document whose root `id` is written as `name`: `id` is a tolerated spelling of
    the root `name` (§1.3). A document that writes both is left as written."""
    return renamed(document, ("id",), "name")


def keyed_attributes(attributes):
    """`attributes` written as a mapping (§6.5) as the list it is short for: each value
    with `name` set to its key, in the order the keys are written. A mapping with a value
    that is not an object, or that writes `name` (invalid), is left as written."""
    if not isinstance(attributes, dict) or not all(
            isinstance(v, dict) and "name" not in v for v in attributes.values()):
        return attributes
    return [{"name": k, **v} for k, v in attributes.items()]


def long_form_attribute_set(attribute_set: dict) -> dict:
    """An attribute set with its root `id` as `name` (§1.3), `attributes` written as a
    mapping as its list (§6.5) and each attribute's `default`, `base` or `initial` as
    its `defaultBaseValue` (§5.7)."""
    attribute_set = named(attribute_set)
    if isinstance(attribute_set.get("attributes"), dict):
        attribute_set = {**attribute_set, "attributes": keyed_attributes(attribute_set["attributes"])}
    if isinstance(attribute_set.get("attributes"), list):
        attribute_set = {**attribute_set, "attributes": [
            renamed(a, ("default", "base", "initial"), "defaultBaseValue")
            if isinstance(a, dict) else a for a in attribute_set["attributes"]]}
    return attribute_set


def long_form_set_entry(entry):
    """A controller's `attributeSets` entry in its long form (§4.6): `set` is its `name`,
    and `initial` is `attributes`, one `{name, baseValue}` per key in the order written.
    Written beside the key it stands for (invalid), each is left as written."""
    if not isinstance(entry, dict):
        return entry
    entry = renamed(entry, ("set",), "name")
    initial = entry.get("initial")
    if isinstance(initial, dict) and "attributes" not in entry:
        entry = {("attributes" if k == "initial" else k):
                 ([{"name": n, "baseValue": b} for n, b in initial.items()] if k == "initial" else v)
                 for k, v in entry.items()}
    return entry


def long_form_controller(controller: dict) -> dict:
    """A controller configuration with its root `id` as `name` (§1.3) and each string
    entry of its lists in the long form it is short for (§4.6): `attributeSets` `{name}`,
    `abilities` `{abilityClass}`, `startupEffects` `{effectClass}`. An `attributeSets`
    entry's `set` and `initial` are its `name` and `attributes` (§4.6)."""
    controller = dict(named(controller))
    for field, key in (("attributeSets", "name"), ("abilities", "abilityClass"),
                       ("startupEffects", "effectClass")):
        if field in controller:
            controller[field] = [{key: e} if isinstance(e, str) else e for e in controller[field]]
    if isinstance(controller.get("attributeSets"), list):
        controller["attributeSets"] = [long_form_set_entry(e) for e in controller["attributeSets"]]
    return controller


# The four operations of a modifier (§9.4), each by its value with a lower-case first letter.
OPERATIONS = {"add": "Add", "addPost": "AddPost", "multiply": "Multiply", "override": "Override"}


def long_form_modifier(modifier: object) -> object:
    """A modifier with `op`, a tolerated spelling of `operation`, written as `operation`, and an
    operation written with a lower-case first letter written with its upper-case one (§9.4).
    A modifier that writes both keys, or another value, is left as written."""
    if not isinstance(modifier, dict):
        return modifier
    long = renamed(modifier, ("op",), "operation")
    operation = long.get("operation")
    if "op" in long or not isinstance(operation, str):
        return modifier
    if operation in OPERATIONS:
        return {**long, "operation": OPERATIONS[operation]}
    return long if operation in OPERATIONS.values() else modifier


def long_form_effect(effect: dict) -> dict:
    """An effect in the long form its short forms stand for: a `duration` group
    `{policy, seconds}` is `durationPolicy` and `duration` (§9.2); an absent `durationPolicy`
    is `HasDuration` with a `duration`, else `Instant` (§9.2); a number `period` n is
    `{period: n}`, and a period's `seconds` is its `period` (§9.3); a root `id` is its
    `name` (§1.3); a modifier's `op` is its `operation`, and a lower-case operation the
    upper-case one (§9.4)."""
    effect = dict(named(effect))
    if isinstance(effect.get("modifiers"), list):
        effect["modifiers"] = [long_form_modifier(m) for m in effect["modifiers"]]
    group = effect.get("duration")
    if isinstance(group, dict) and "type" not in group and "durationPolicy" not in effect:
        effect = {k: v for k, v in effect.items() if k != "duration"}
        if "policy" in group:
            effect["durationPolicy"] = group["policy"]
        if "seconds" in group:
            effect["duration"] = group["seconds"]
    if "durationPolicy" not in effect:
        effect["durationPolicy"] = "HasDuration" if "duration" in effect else "Instant"
    period = effect.get("period")
    if isinstance(period, (int, float)) and not isinstance(period, bool):
        effect["period"] = {"period": period}
    elif isinstance(period, dict) and "seconds" in period and "period" not in period:
        effect["period"] = {("period" if k == "seconds" else k): v for k, v in period.items()}
    return effect


def long_form_ability(ability: dict) -> dict:
    """An ability with its `effects` list as the tasks it stands for (§8, §10.8): one
    `ApplyEffectToOwner` (target `Self`, the default) or `ApplyEffectToTarget` per entry,
    in listed order; a string entry is `{effect: <string>}`. When an entry is not one of
    those (an empty name, no string `effect`, a `target` other than `Self` or `Target`),
    `effects` is left as written. A root `id` is its `name` (§1.3)."""
    ability = named(ability)
    def readable(entry: object) -> bool:
        if isinstance(entry, str):
            return entry != ""
        return (isinstance(entry, dict) and isinstance(entry.get("effect"), str)
                and entry.get("target", "Self") in ("Self", "Target"))

    if "effects" not in ability or not isinstance(ability["effects"], list) \
            or not all(readable(e) for e in ability["effects"]):
        return ability
    tasks = []
    for entry in ability["effects"]:
        entry = {"effect": entry} if isinstance(entry, str) else entry
        task_type = "ApplyEffectToTarget" if entry.get("target") == "Target" else "ApplyEffectToOwner"
        tasks.append({"type": task_type, "params": {"effectClass": entry["effect"]}})
    return {("tasks" if k == "effects" else k): (tasks if k == "effects" else v)
            for k, v in ability.items()}


def long_form_scenario(scenario: dict) -> dict:
    """The scenario with its inline world's effects and abilities in long form."""
    world = scenario.get("world")
    if not isinstance(world, dict):
        return scenario
    world = dict(world)
    if "effects" in world:
        world["effects"] = [long_form_effect(e) for e in world["effects"]]
    if "abilities" in world:
        world["abilities"] = [long_form_ability(a) for a in world["abilities"]]
    return {**scenario, "world": world}


def pack_world(scenario: dict, genres: Path) -> dict:
    """Build the neutral world of a `pack` scenario from the pack's entity files."""
    spec = scenario["pack"]
    where = f"{scenario['id']}: pack {spec['name']!r}"
    pack = load_pack(genres, spec["name"])
    controller = pack.get("gameplay_controller", {}).get(spec["controller"])
    if controller is None:
        raise CorpusError(f"{where}: no controller named {spec['controller']!r}")
    controller = long_form_controller(controller)

    # Attributes: every attribute of the sets the controller registers, at the
    # set's defaultBaseValue unless the controller (then the scenario) overrides.
    attributes: dict = {}
    for registration in controller.get("attributeSets", []):
        attribute_set = pack.get("attribute_set", {}).get(registration["name"])
        if attribute_set is None:
            raise CorpusError(f"{where}: no attribute set {registration['name']!r}")
        attribute_set = long_form_attribute_set(attribute_set)
        for attribute in attribute_set["attributes"]:
            entry = {"name": attribute["name"], "baseValue": attribute["defaultBaseValue"]}
            entry.update(bounds_of(attribute))
            attributes[attribute["name"]] = entry
        for override in registration.get("attributes", []):
            name = bare_name(override["name"])
            if name not in attributes:
                raise CorpusError(f"{where}: controller sets unknown attribute "
                                  f"{override['name']!r}")
            if "baseValue" in override:
                attributes[name]["baseValue"] = override["baseValue"]
    for name, value in spec.get("base_values", {}).items():
        if name not in attributes:
            raise CorpusError(f"{where}: base_values names unknown attribute {name!r}")
        attributes[name]["baseValue"] = value

    scope = spec.get("attributes")
    if scope is not None:
        for name in scope:
            if name not in attributes:
                raise CorpusError(f"{where}: attributes names unknown attribute {name!r}")
        attributes = {name: attributes[name] for name in attributes if name in scope}
        for entry in attributes.values():
            for bound in bounds_of(entry).values():
                if isinstance(bound, str) and bound not in attributes:
                    raise CorpusError(
                        f"{where}: {entry['name']} is bounded by {bound!r}, which "
                        f"is outside the scenario's attributes")

    startup, startup_levels = [], []
    if spec.get("startup_effects", True):
        for active in controller.get("startupEffects", []):
            # §4.6: a configuration entry needs only its effectClass, and may give a
            # Level (1 when it does not, §9.9). Every other field is snapshot state,
            # "ignored when a GC is created from a configuration".
            if not isinstance(active, dict) or "effectClass" not in active:
                raise CorpusError(f"{where}: startup effect entry {active!r} names no "
                                  f"effectClass")
            startup.append(active["effectClass"])
            startup_levels.append(active.get("level", 1))
    used = set(startup) | {step["apply"] for step in scenario["timeline"] if "apply" in step}
    used |= {e["cost"] for e in scenario["expect"] if e["check"] == "affordable"}
    # The effects a document written in a `load` or an `advance` names, when the pack
    # has them: one it does not have is an unknown reference the entry refuses.
    used |= {r.get("effectClass") for step in scenario["timeline"]
             for key in ("load", "advance") if isinstance(step.get(key), dict)
             for r in step[key].get("activeEffects", []) if isinstance(r, dict)
             and r.get("effectClass") in pack.get("gameplay_effect", {})}
    effects = []
    for name in sorted(used):
        document = pack.get("gameplay_effect", {}).get(name)
        if document is None:
            raise CorpusError(f"{where}: no effect named {name!r}")
        effects.append(neutral_effect(document, where))

    # The late Source reads of each effect, read before its magnitudes are resolved
    # to numbers below: a load checks a record against them (§14.3.2).
    late_source = {e["name"]: late_source_attributes(e) for e in effects}
    # Modifiers on attributes outside the scenario's scope are dropped: they
    # cannot reach an in-scope attribute (bounds are closed over the scope above,
    # backing attributes below).
    for effect in effects:
        effect["modifiers"] = [m for m in effect.get("modifiers", [])
                               if m["attribute"] in attributes]
    written = {m["attribute"] for effect in effects for m in effect["modifiers"]}
    for effect in effects:
        for modifier in effect["modifiers"]:
            modifier_where = f"{where}: {effect['name']} on {modifier['attribute']}"
            magnitude = modifier["magnitude"]
            if isinstance(magnitude, dict) and magnitude.get("type") == "AttributeBased":
                modifier["magnitude"] = constant_attribute_based(
                    magnitude, attributes, written, modifier_where)
            else:
                modifier["magnitude"] = scalar_magnitude(magnitude, modifier_where)
    # Grants: the controller's abilities are made at creation, in declaration
    # order, before the owned tags and the startup effects (§4.3 step 4), as an
    # inline world's `grants` are. The world knows the abilities the pack declares,
    # by name; the reference grants them and never runs one.
    grants = grant_entries(controller.get("abilities", []))
    abilities = frozenset(pack.get("gameplay_ability", {}))
    named = [g["abilityClass"] for g in grants]
    named += [g["abilityClass"] for e in effects for g in e.get("grantedAbilities", [])]
    named += [step["grant"] for step in scenario["timeline"] if "grant" in step]
    for name in named:
        if name not in abilities:
            raise CorpusError(f"{where}: a grant names {name!r}, which is no ability "
                              f"of the pack")
    return {
        "attributes": list(attributes.values()),
        "effects": effects,
        "owned_tags": list(controller.get("ownedTags", [])),
        "startup": startup,
        "startup_levels": startup_levels,
        "curves": usable_curves(pack.get("curve", {}).values()),
        "grants": grants,
        "abilities": abilities,
        "late_source": late_source,
        # The Attribute Sets the controller registers, for a snapshot.
        "sets": [(registration["name"],
                  [a["name"] for a in pack["attribute_set"][registration["name"]]["attributes"]
                   if a["name"] in attributes])
                 for registration in controller.get("attributeSets", [])],
        # The Attribute Sets the pack defines, for the advance of a lone snapshot
        # (§14.5): it checks against the data, not against the controller.
        "data_sets": [(name, [a["name"] for a in definition["attributes"]])
                      for name, definition in pack.get("attribute_set", {}).items()],
    }


def constant_attribute_based(magnitude: dict, attributes: dict, written: set,
                             where: str) -> float:
    """An `AttributeBased` magnitude whose backing attribute cannot change.

    §9.4.2 makes such a magnitude live on a durational modifier and re-evaluated
    on each execution. The reference implementation holds magnitudes constant,
    so the adapter accepts the type only where the two agree: the backing
    attribute is on the same controller (every effect of a scenario is
    self-applied, so `Source` and `Target` name the same GC), no effect of the
    scenario modifies it, and its bounds are static. Its Current Value is then
    its clamped Base Value for the whole run.
    """
    extra = set(magnitude) - {"type", "backingAttribute", "source", "coefficient",
                              "preMultiplyAdditive", "postMultiplyAdditive", "snapshot"}
    backing = magnitude.get("backingAttribute")
    if extra or backing not in attributes:
        raise CorpusError(f"{where}: cannot model AttributeBased magnitude "
                          f"{magnitude!r} (backing attribute must be in the "
                          f"scenario's attributes)")
    if backing in written:
        raise CorpusError(f"{where}: backing attribute {backing!r} is modified by "
                          f"an effect of this scenario; a live magnitude is not "
                          f"modelled")
    entry = attributes[backing]
    bounds = bounds_of(entry)
    if any(isinstance(b, str) for b in bounds.values()):
        raise CorpusError(f"{where}: backing attribute {backing!r} has an "
                          f"attribute-referenced bound")
    value = S.apply_bounds(float(entry["baseValue"]), bounds.get("min"), bounds.get("max"))
    return ((value + magnitude.get("preMultiplyAdditive", 0.0))
            * magnitude.get("coefficient", 1.0)
            + magnitude.get("postMultiplyAdditive", 0.0))


# ------------------------------------------------------ neutral world -> simulator
def neutral_world(scenario: dict, genres: Path) -> dict:
    if "pack" in scenario:
        return pack_world(scenario, genres)
    world = scenario["world"]
    return {
        "attributes": world["attributes"],
        "effects": world.get("effects", []),
        "owned_tags": world.get("owned_tags", []),
        "startup": [],
        "startup_levels": [],
        "curves": usable_curves(world.get("curves", [])),
        "grants": world.get("grants", []),
        "abilities": world_abilities(scenario),
        "sets": [(ATTRIBUTE_SET, [a["name"] for a in world["attributes"]])],
        # An inline world defines one set, the one its controller registers: the
        # data and the controller cannot be told apart, so an advance checks it.
        "data_sets": [(ATTRIBUTE_SET, [a["name"] for a in world["attributes"]])],
    }


def world_abilities(scenario: dict) -> frozenset:
    """The abilities an inline world knows: a core world defines no ability, so it
    knows the names its grants make, those of `world.grants`, of the effects'
    `grantedAbilities` and of the timeline's `grant` entries. A document that
    grants another one names an unknown reference (14.4.1)."""
    world = scenario.get("world", {})
    names = {g["abilityClass"] for g in world.get("grants", [])}
    names |= {g["abilityClass"] for e in world.get("effects", [])
              for g in e.get("grantedAbilities", [])}
    names |= {step["grant"] for step in scenario["timeline"] if "grant" in step}
    return frozenset(names)


def has_grants(scenario: dict, genres: Path | None = None) -> bool:
    """Whether the scenario's world can hold a grant: only then does a trace state
    carry `grants` (README, "Run traces"). A pack world can when its controller's
    configuration grants, an effect it uses grants or a `grant` entry grants."""
    if "pack" not in scenario:
        return bool(world_abilities(scenario))
    world = pack_world(scenario, genres or ROOT / "genres")
    return bool(world["grants"]
                or any(e.get("grantedAbilities") for e in world["effects"])
                or any("grant" in step for step in scenario["timeline"]))


def simulator_grants(grants: list) -> list:
    """Grant entries (`abilityClass`, `Level`, `inputId`) in the simulator's keys."""
    return [{"ability": g["abilityClass"],
             **({"level": g["level"]} if "level" in g else {}),
             **({"input": g["inputId"]} if "inputId" in g else {})} for g in grants]


def simulator_effect(effect: dict, apply_at: float, remove_at=None, level: int = 1,
                     curves=None) -> dict:
    """One application of an effect, its magnitudes evaluated at `level`."""
    curves = curves or {}
    try:
        values = [magnitude_at(m["magnitude"], level, curves)
                  for m in effect.get("modifiers", [])]
        duration = magnitude_at(effect.get("duration"), level, curves)
        if duration is not None and not duration > 0:
            # §9.4.2: an evaluated Duration that is not greater than zero fails the
            # application, as an unresolved curve does.
            raise UnresolvedCurve(effect["name"])
    except UnresolvedCurve:
        failed = {"name": effect["name"], "duration_policy": "Instant",
                  "apply_at": apply_at, "modifiers": [],
                  "application_required_tags": [UNRESOLVED_CURVE_TAG]}
        if remove_at is not None:
            failed["remove_at"] = remove_at
        return failed
    entry = {
        "name": effect["name"],
        "duration_policy": effect["durationPolicy"],
        "apply_at": apply_at,
        "modifiers": [
            {"attribute": m["attribute"], "operation": m["operation"],
             "value": value,
             **({"channel": m["channel"]} if "channel" in m else {})}
            for m, value in zip(effect.get("modifiers", []), values)
        ],
    }
    if duration is not None:
        entry["duration"] = duration
    if "period" in effect:
        entry["period"] = effect["period"]["period"]
        entry["execute_on_application"] = effect["period"].get("executeOnApplication", False)
    for neutral, key in (("executionPolicy", "execution_policy"),
                         ("maxInstances", "max_instances"),
                         ("overflowPolicy", "overflow_policy"),
                         ("grantedTags", "granted_tags"),
                         ("priority", "priority"),
                         ("applicationRequiredTags", "application_required_tags"),
                         ("applicationBlockedTags", "application_blocked_tags"),
                         ("effectTags", "effect_tags"),
                         ("removeEffectsWithTags", "remove_effects_with_tags"),
                         ("expirationEffects", "expiration_effects")):
        if neutral in effect:
            entry[key] = effect[neutral]
    if remove_at is not None:
        entry["remove_at"] = remove_at
    if effect.get("grantedAbilities"):
        entry["granted_abilities"] = simulator_grants(effect["grantedAbilities"])
    return entry


def effect_definitions(scenario: dict, world: dict) -> dict:
    """`{Name: effect}` of the world, each without the Modifiers on an attribute
    the controller does not register (§9.1)."""
    where = scenario["id"]
    registered = {attribute["name"] for attribute in world["attributes"]}
    by_name = {}
    for effect in world["effects"]:
        if effect["name"] in by_name or effect["name"] == OWNED_TAGS_EFFECT:
            raise CorpusError(f"{where}: duplicate effect name {effect['name']!r}")
        if "modifiers" in effect:
            # §9.1: a Modifier whose Attribute the controller does not register is
            # skipped. Its magnitude is never evaluated, so it cannot fail test 3.
            effect = {**effect, "modifiers": [m for m in effect["modifiers"]
                                              if m["attribute"] in registered]}
        by_name[effect["name"]] = effect
    for effect in by_name.values():
        for listed in effect.get("expirationEffects", []):
            if listed not in by_name:
                raise CorpusError(f"{where}: {effect['name']} lists unknown effect "
                                  f"{listed!r} in expirationEffects")
    return by_name


def simulator_config(scenario: dict, world: dict) -> tuple:
    """`(config, {timeline id: index of its config entry}, details)`.

    `details` holds what the simulator's config does not: `levels` (the Level of
    each config entry), `generated` (the entry of the owned-tags effect),
    `positions` (the timeline position of each config entry that has one),
    `grants` (the configuration's grants) and `title_grants` (the timeline's
    `grant` entries, each ordered among the applications of its instant by its
    place in the file, and keyed by its timeline position).

    Initialisation comes first, at t = 0 and in this order: the generated effect
    holding the controller's owned tags, then its startup effects in declared
    order. The timeline follows in file order, which is the application order of
    entries that share an instant.
    """
    where = scenario["id"]
    by_name = effect_definitions(scenario, world)

    def lookup(name):
        if name not in by_name:
            raise CorpusError(f"{where}: unknown effect {name!r}")
        return by_name[name]

    entries, levels, generated = [], [], []
    if world["owned_tags"]:
        generated.append(len(entries))
        levels.append(1)
        entries.append(simulator_effect(
            {"name": OWNED_TAGS_EFFECT, "durationPolicy": "Infinite",
             "grantedTags": world["owned_tags"]}, 0.0))
    cues = {}
    for name, level in zip(world["startup"], world["startup_levels"]):
        levels.append(level)
        if lookup(name).get("gameplayCues"):
            cues[len(entries)] = tuple(lookup(name)["gameplayCues"])
        entries.append(simulator_effect(lookup(name), 0.0, None, level, world["curves"]))

    indices, positions, seen, title_grants, executions = {}, {}, set(), [], {}
    previous = 0.0
    for position, step in enumerate(scenario["timeline"]):
        if step["at"] < previous:
            raise CorpusError(f"{where}: timeline is not in time order at "
                              f"t={step['at']}")
        previous = step["at"]
        if "id" in step:
            if step["id"] in seen:
                raise CorpusError(f"{where}: duplicate timeline id {step['id']!r}")
            seen.add(step["id"])
        if "grant" in step:
            if step.get("ungrant_at", step["at"]) < step["at"]:
                raise CorpusError(f"{where}: ungrant_at is before the grant's own time")
            # Between the application before it and the one after it in the file.
            grant = S.TitleGrant(position, step["grant"], step.get("level", 1),
                                 step.get("input"),
                                 None if "ungrant_at" not in step else float(step["ungrant_at"]))
            title_grants.append((float(step["at"]), len(entries) - 0.5, grant))
            continue
        if "apply" not in step:
            continue  # a save or a restore: a call, not a config entry
        if "id" in step:
            indices[step["id"]] = len(entries)
        positions[len(entries)] = position
        if "executions" in lookup(step["apply"]):
            executions[len(entries)] = lookup(step["apply"])["executions"]
        if lookup(step["apply"]).get("gameplayCues"):
            cues[len(entries)] = tuple(lookup(step["apply"])["gameplayCues"])
        levels.append(step.get("level", 1))
        entries.append(simulator_effect(lookup(step["apply"]), step["at"],
                                        step.get("remove_at"), step.get("level", 1),
                                        world["curves"]))

    attributes, clamping = {}, {}
    for attribute in world["attributes"]:
        if attribute["name"] in attributes:
            raise CorpusError(f"{where}: duplicate attribute {attribute['name']!r}")
        attributes[attribute["name"]] = attribute["baseValue"]
        bounds = bounds_of(attribute)
        if bounds:
            clamping[attribute["name"]] = {k.lower(): v for k, v in bounds.items()}
    config = {"attributes": attributes, "effects": entries}
    if clamping:
        config["clamping"] = clamping
    grants = [(g["ability"], g.get("level", 1), g.get("input"))
              for g in simulator_grants(world["grants"])]
    return config, indices, {"levels": levels, "generated": generated, "positions": positions,
                             "grants": grants, "title_grants": title_grants,
                             "executions": executions, "cues": cues}


# ------------------------------------------------------------------ observations
def all_tag_counts(explicit: dict) -> dict:
    """§7.2 `AllTagCounts`: each held tag counts for itself and every ancestor."""
    counts: dict = {}
    for tag, count in explicit.items():
        parts = tag.split(".")
        for depth in range(1, len(parts) + 1):
            key = ".".join(parts[:depth])
            counts[key] = counts.get(key, 0) + count
    return counts


class Reference:
    """Answers a scenario's expectations from a simulator trace."""

    def __init__(self, scenario: dict, genres: Path) -> None:
        parts = engine_parts(scenario)
        if parts:
            raise CorpusError(f"{scenario['id']}: the reference implementation does "
                              f"not run {', '.join(parts)}; check this scenario "
                              f"against a runtime with --results")
        seed = scenario.get("world", {}).get("seed")
        if seed is not None and int(seed) > S.Stream.MASK64:
            raise CorpusError(f"{scenario['id']}: seed {seed} is above 2^64 - 1")
        self.scenario = scenario
        self.world = neutral_world(scenario, genres)
        config, self.indices, details = simulator_config(scenario, self.world)
        self.positions = details["positions"]
        # Saves and restores are calls at the end of their instant, by timeline
        # position. `calls` maps a save or restore entry's id to that position.
        self.calls = {step["id"]: position for position, step in enumerate(scenario["timeline"])
                      if "id" in step and "apply" not in step}
        self.saves: dict = {}
        # `{load id: (outcome, reason or None)}`
        self.loads: dict = {}
        # `{as: (outcome, reason or None, listed entries or None, issued grant handles)}`
        self.advances: dict = {}
        calls = [(step["at"], position, self.call(step))
                 for position, step in enumerate(scenario["timeline"])
                 if "apply" not in step and "grant" not in step]
        self.grants = has_grants(scenario, genres)
        try:
            self.trace = S.run_trace(config, scenario["duration"], details["levels"],
                                     details["generated"], calls, details["grants"],
                                     details["title_grants"],
                                     None if seed is None else int(seed),
                                     details["executions"], roll, details["cues"],
                                     self.definition)
        except S.ConfigError as exc:
            raise CorpusError(f"{scenario['id']}: the reference implementation "
                              f"rejects the scenario: {exc}") from exc
        self.clamping = {a["name"]: bounds_of(a) for a in self.world["attributes"]}

    def call(self, step: dict):
        """The simulator call of a `save` or `restore` entry."""
        if "save" in step:
            def save(engine, now):
                document = engine.capture(now, OWNER, self.world["sets"])
                problems = document_problems(document)
                if problems:
                    raise CorpusError(f"{self.scenario['id']}: the reference wrote an invalid "
                                      f"snapshot {step['save']!r}: {problems[0]}")
                self.saves[step["save"]] = document
                engine.record_call(now, "save", step["save"])
            return save

        if "advance" in step:
            def advance(engine, now):
                source = step["advance"]
                written = not isinstance(source, str)
                document = json.loads(json.dumps(source if written else self.saves[source]))
                definitions = effect_definitions(self.scenario, self.world)
                try:
                    advanced, missed, expired = advance_document(
                        document, step["by"], definitions, step.get("timestamp"),
                        lambda d: load_refusal(d, self.world["data_sets"], definitions,
                                               self.world["curves"], self.world["abilities"],
                                               self.world.get("late_source"), advance=True))
                except AdvanceRefused as refused:
                    self.advances[step["as"]] = ("refused", refused.reason, None, None)
                    engine.record_call(now, ADVANCE_REFUSED, step["as"])
                    return
                problems = document_problems(advanced, document["ownerActorId"])
                if problems:
                    raise CorpusError(f"{self.scenario['id']}: the reference advanced "
                                      f"{step['as']!r} into an invalid snapshot: {problems[0]}")
                self.saves[step["as"]] = advanced
                # Each entry names its instance by the application that made it: the
                # timeline position its handle came from, or None (a startup effect,
                # or a document written in the scenario, whose handles are its own).
                listed = []
                for entry in missed:
                    created = None if written else engine.creators.get(int(entry["Record"]["handle"]))
                    listed.append({"effect": entry["Record"]["effectClass"],
                                   "position": self.positions.get(created),
                                   "first_at": entry["FirstAt"], "period": entry["period"],
                                   "count": entry["Count"],
                                   "on_application": entry["OnApplication"]})
                expirations = []
                for entry in expired:
                    created = None if written else engine.creators.get(int(entry["Record"]["handle"]))
                    expirations.append({"effect": entry["Record"]["effectClass"],
                                        "position": self.positions.get(created),
                                        "at": entry["At"], "effects": entry["Effects"]})
                issues = greatest_grant_handle(advanced) > greatest_grant_handle(document)
                self.advances[step["as"]] = ("advanced", None, (listed, expirations), issues)
                engine.record_call(now, "advanced", step["as"])
            return advance

        if "load" in step:
            def load(engine, now):
                document = json.loads(json.dumps(step["load"]))
                refusal = self.refusal(document, engine, now)
                if refusal is None:
                    engine.restore(document, now, self.definition)
                    self.loads[step["id"]] = ("loaded", None)
                    engine.record_call(now, "loaded", step["id"])
                else:
                    # All or nothing (§14.4.1): the controller is left as it was.
                    self.loads[step["id"]] = ("refused", refusal[0])
                    engine.record_call(now, "refused", step["id"])
            return load

        def restore(engine, now):
            # The document as written, read again: the restore shares nothing with
            # the world it was captured from. It is checked as any load is.
            if step["restore"] not in self.saves:
                raise CorpusError(f"{self.scenario['id']}: restores {step['restore']!r}, an "
                                  f"advance the reference refused")
            document = json.loads(json.dumps(self.saves[step["restore"]]))
            refusal = self.refusal(document, engine, now)
            if refusal is not None:
                raise CorpusError(f"{self.scenario['id']}: the reference refuses its own "
                                  f"snapshot {step['restore']!r}: {refusal[0]} ({refusal[1]})")
            engine.restore(document, now, self.definition)
            engine.record_call(now, "restore", step["restore"])
        return restore

    def refusal(self, document, engine, now):
        """§14.4 step 0 for `document` loaded into `engine` at `now`: `(reason,
        detail)` or None. Step 6 is made on a copy of the engine, so a refused
        load leaves the controller exactly as it was."""
        definitions = effect_definitions(self.scenario, self.world)
        found = load_refusal(document, self.world["sets"], definitions, self.world["curves"],
                             self.world["abilities"], self.world.get("late_source"), clock=now)
        if found is not None:
            return found
        trial = copy.deepcopy(engine)
        trial.restore(json.loads(json.dumps(document)), now, self.definition)
        current = trial.current_values()
        for attribute_set in document["attributeSets"]:
            for attribute in attribute_set["attributes"]:
                if "currentValue" in attribute and not numbers_equal(
                        current[attribute["name"]], attribute["currentValue"]):
                    return "value-mismatch", (f"{attribute['name']} recomputes to "
                                              f"{current[attribute['name']]!r}")
        return None

    def definition(self, name: str, level: int):
        """An effect of the world evaluated at `level`, as the simulator holds it."""
        effects = effect_definitions(self.scenario, self.world)
        if name not in effects:
            raise CorpusError(f"{self.scenario['id']}: a snapshot names unknown effect {name!r}")
        entry = simulator_effect(effects[name], 0.0, None, level, self.world["curves"])
        # Its `Executions` (`Roll`), which the simulator is given by application.
        return dataclasses.replace(
            S.parse_effects([entry])[0], level=level, instance_id=-1,
            executions=tuple(effects[name].get("executions", ())),
            gameplay_cues=tuple(dict.fromkeys(effects[name].get("gameplayCues", ()))))

    def trace_document(self) -> dict:
        """The run as a trace (`trace.schema.json`): every event in processing
        order, each with the controller's complete state after it."""
        def state(event) -> dict:
            found = {"current": dict(event.attributes), "base": dict(event.base_values),
                     "tags": {t: n for t, n in sorted(event.tags.items()) if n > 0}}
            if self.grants:
                found["grants"] = self.grant_list(event.grants, positions=True)
            return found

        initial = {"current": dict(self.trace.initial_attributes),
                   "base": dict(self.trace.initial_base_values), "tags": {}}
        if self.grants:
            initial["grants"] = self.grant_list(self.trace.initial_grants, positions=True)
        events = []
        for event in self.trace.events:
            if event.effect == OWNED_TAGS_EFFECT:
                # A generated effect has no event of its own: the controller's
                # owned tags are part of the state it is created with.
                initial = state(event)
                continue
            if event.kind in ("grant", "ungrant"):
                # A title grant (GrantAbility) and its removal (RemoveAbility).
                step = self.scenario["timeline"][event.title]
                entry = {"at": event.time, "event": EVENT_NAMES[event.kind],
                         "ability": step["grant"]}
                if event.kind == "grant":
                    entry["timeline"] = event.title
            elif event.kind in ("advanced", ADVANCE_REFUSED):
                entry = {"at": event.time, "advance": event.save, "timeline": event.call,
                         "event": "advanced" if event.kind == "advanced" else "refused"}
                if self.advances[event.save][1] is not None:
                    entry["reason"] = self.advances[event.save][1]
            elif event.kind in ("loaded", "refused"):
                entry = {"at": event.time, "event": event.kind, "load": event.save,
                         "timeline": event.call}
                if event.kind == "refused":
                    entry["reason"] = self.loads[event.save][1]
            elif event.kind == "cue":
                # A cue notification (§12.4), right after the event that caused
                # it, with that event's `timeline`.
                entry = {"at": event.time, "event": "cue", "effect": event.effect,
                         "cue": event.cue, "type": event.notify}
                if event.application in self.positions:
                    entry["timeline"] = self.positions[event.application]
            elif event.save is not None:
                entry = {"at": event.time, "event": EVENT_NAMES[event.kind],
                         "save": event.save, "timeline": event.call}
            else:
                entry = {"at": event.time, "event": EVENT_NAMES[event.kind],
                         "effect": event.effect}
                if event.application in self.positions:
                    entry["timeline"] = self.positions[event.application]
            entry["state"] = state(event)
            events.append(entry)
        return {"scenario": self.scenario["id"], "duration": self.scenario["duration"],
                "initial": initial, "events": events}

    def grant_list(self, grants, positions: bool = False) -> list:
        """The grants in grant order, as a `grants` check or a trace writes them:
        `held_by` names the application whose instance holds the grant, by its
        timeline `id` (or, in a trace, its timeline position). A grant held by an
        instance no timeline entry applied (a startup effect's) has `held_by` null:
        held, but by no entry. Handle numbers are the runtime's and are never written."""
        listed = []
        for grant in grants:
            entry = {"ability": grant.ability, "level": grant.level}
            if grant.input is not None:
                entry["input"] = grant.input
            if grant.holder:
                position = self.positions.get(self.trace.creators.get(grant.holder))
                if position is None:
                    entry["held_by"] = None
                elif positions:
                    entry["held_by"] = position
                else:
                    step = self.scenario["timeline"][position]
                    if "id" not in step:
                        raise CorpusError(f"{self.scenario['id']}: timeline[{position + 1}] "
                                          f"holds a grant a `grants` check lists, and has "
                                          f"no id to name it by")
                    entry["held_by"] = step["id"]
            listed.append(entry)
        return listed

    def index(self, timeline_id: str) -> int:
        if timeline_id in self.calls and "grant" in self.scenario["timeline"][self.calls[timeline_id]]:
            raise CorpusError(f"{self.scenario['id']}: timeline id {timeline_id!r} is a "
                              f"grant, not an application")
        if timeline_id in self.calls:
            raise CorpusError(f"{self.scenario['id']}: timeline id {timeline_id!r} is a "
                              f"save, a restore or a load, not an application")
        if timeline_id not in self.indices:
            raise CorpusError(f"{self.scenario['id']}: expectation names unknown "
                              f"timeline id {timeline_id!r}")
        return self.indices[timeline_id]

    def moment(self, expectation: dict):
        """The trace event whose state is the expectation's moment, or None for the
        controller as it was created."""
        trace = self.trace
        if "at" in expectation:
            t = expectation["at"]
            if t > self.scenario["duration"]:
                raise CorpusError(f"{self.scenario['id']}: expectation at t={t} is "
                                  f"past the scenario's duration")
            return trace._last(t)
        key = "after" if "after" in expectation else "before"
        if expectation[key] in self.calls:
            position = self.calls[expectation[key]]
            events = [i for i, e in enumerate(trace.events) if e.call == position
                      or (e.kind == "grant" and e.title == position)]
            if not events:
                raise CorpusError(f"{self.scenario['id']}: timeline entry "
                                  f"{expectation[key]!r} is never reached")
            at = events[-1] if key == "after" else events[0] - 1
            return trace.events[at] if at >= 0 else None
        index = self.index(expectation[key])
        event = trace.after_application(index)
        if event is None:
            raise CorpusError(f"{self.scenario['id']}: timeline entry "
                              f"{expectation[key]!r} is never reached")
        if key == "before":
            first = next(i for i, e in enumerate(trace.events) if e.application == index)
            return trace.events[first - 1] if first else None
        return event

    def snapshot(self, expectation: dict) -> tuple:
        """`(current, base, explicit tag counts)` at the expectation's moment."""
        event = self.moment(expectation)
        if event is None:
            return dict(self.trace.initial_attributes), dict(self.trace.initial_base_values), {}
        return dict(event.attributes), dict(event.base_values), dict(event.tags)

    def observe(self, expectation: dict) -> dict:
        check = expectation["check"]
        if check == "state":
            current, base, tags = self.snapshot(expectation)
            everything = all_tag_counts(tags)
            observed = {}
            for key, source in (("current", current), ("base", base)):
                if key in expectation:
                    for name in expectation[key]:
                        if name not in source:
                            raise CorpusError(f"{self.scenario['id']}: expectation "
                                              f"names unknown attribute {name!r}")
                    observed[key] = {name: source[name] for name in expectation[key]}
            for key, source in (("tags", tags), ("all_tags", everything)):
                if key in expectation:
                    observed[key] = {tag: source.get(tag, 0) for tag in expectation[key]}
            if "has_tags" in expectation:
                observed.setdefault("all_tags", {}).update(
                    {tag: everything.get(tag, 0) for tag in expectation["has_tags"]})
            return observed
        if check == "grants":
            event = self.moment(expectation)
            return {"grants": self.grant_list(self.trace.initial_grants if event is None
                                              else event.grants)}
        if check == "executions":
            return {"count": self.trace.tick_count(expectation["effect"],
                                                   expectation.get("until"))}
        if check == "application":
            index = self.index(expectation["id"])
            first = next((e for e in self.trace.events if e.application == index), None)
            if first is None:
                raise CorpusError(f"{self.scenario['id']}: timeline entry "
                                  f"{expectation['id']!r} is never reached")
            return {"outcome": EVENT_NAMES[first.kind]}
        if check == "events":
            return {"sequence": [
                {"event": EVENT_NAMES[e.kind], "at": e.time}
                for e in self.trace.events
                if e.effect == expectation["effect"] and e.kind != "cue"
            ]}
        if check == "cues":
            return {"sequence": [
                {"at": e.time, "cue": e.cue, "type": e.notify, "effect": e.effect}
                for e in self.trace.events
                if e.kind == "cue" and expectation.get("cue", e.cue) == e.cue
            ]}
        if check == "active_cues":
            event = self.moment(expectation)
            listed = [] if event is None else event.active_cues
            return {"cues": [{"cue": tag, "effect": effect, "level": level}
                             for tag, effect, level in listed]}
        if check == "affordable":
            return {"affordable": self.affordable(expectation["cost"], expectation["at"],
                                                  expectation.get("level", 1))}
        if check == "saved":
            if expectation["save"] not in self.saves:
                raise CorpusError(f"{self.scenario['id']}: save {expectation['save']!r} is "
                                  f"never reached")
            return {"document": self.saves[expectation["save"]]}
        if check == "load":
            if expectation["id"] not in self.loads:
                raise CorpusError(f"{self.scenario['id']}: load {expectation['id']!r} is "
                                  f"never reached")
            outcome, reason = self.loads[expectation["id"]]
            return {"outcome": outcome, **({"reason": reason} if reason else {})}
        if check in ("advance", "missed"):
            if expectation["as"] not in self.advances:
                raise CorpusError(f"{self.scenario['id']}: advance {expectation['as']!r} is "
                                  f"never reached")
            outcome, reason, listed, issues = self.advances[expectation["as"]]
            if check == "advance":
                return {"outcome": outcome, **({"reason": reason} if reason else {}),
                        **({"issues_grant_handles": issues} if issues is not None else {})}
            if listed is None:
                raise CorpusError(f"{self.scenario['id']}: a `missed` check names "
                                  f"{expectation['as']!r}, an advance that was refused")
            found = {}
            for key, entries_of in zip(("list", "expirations"), listed):
                entries = []
                for entry in entries_of:
                    entry = dict(entry)
                    position = entry.pop("position")
                    if position is None:
                        entry["apply"] = None
                    else:
                        step = self.scenario["timeline"][position]
                        if "id" not in step:
                            raise CorpusError(f"{self.scenario['id']}: timeline[{position + 1}] "
                                              f"made an instance a `missed` check lists, and "
                                              f"has no id to name it by")
                        entry["apply"] = step["id"]
                    entries.append(entry)
                found[key] = entries
            return found
        raise CorpusError(f"{self.scenario['id']}: unknown check {check!r}")

    def affordable(self, cost_name: str, t: float, level: int = 1) -> bool:
        """§8.3 cost check: the Cost effect's modifiers, read at `level` (the level
        of the ability's grant, §9.9), applied to each Base Value in authored order
        and without clamping, leave it at or above the attribute's resolved `Min`
        (0 when it declares none)."""
        cost = next((e for e in self.world["effects"] if e["name"] == cost_name), None)
        if cost is None:
            raise CorpusError(f"{self.scenario['id']}: unknown cost effect {cost_name!r}")
        if cost["durationPolicy"] != "Instant":
            raise CorpusError(f"{self.scenario['id']}: cost effect {cost_name!r} is "
                              f"not Instant (§8.3)")
        if cost.get("executions"):
            # §8.3 runs a cost's executions on a copy of the streams the Commit would draw
            # from. The reference reads the check off its trace, which holds no stream
            # positions, so it does not model that case.
            raise CorpusError(f"{self.scenario['id']}: the reference does not model an "
                              f"affordable check on a cost effect with Executions (§8.3)")
        current, base = self.trace.values_at(t), self.trace.base_values_at(t)
        scratch: dict = {}
        for modifier in cost.get("modifiers", []):
            value = scratch.get(modifier["attribute"], base[modifier["attribute"]])
            operation = modifier["operation"]
            try:
                magnitude = magnitude_at(modifier["magnitude"], level, self.world["curves"])
            except UnresolvedCurve as error:
                raise CorpusError(f"{self.scenario['id']}: cost effect {cost_name!r} reads "
                                  f"curve {error} that the world does not define") from None
            if operation in ("Add", "AddPost"):
                value += magnitude
            elif operation == "Multiply":
                value *= magnitude
            else:
                value = magnitude
            scratch[modifier["attribute"]] = value
        for attribute, value in scratch.items():
            floor = self.clamping[attribute].get("min", 0.0)
            if isinstance(floor, str):
                floor = current[floor]
            if value < floor:
                return False
        return True


# -------------------------------------------------------------------- comparison
def numbers_equal(actual, expected, rel_tol: float = REL_TOL,
                  abs_tol: float = ABS_TOL) -> bool:
    if isinstance(actual, bool) or not isinstance(actual, (int, float)):
        return False
    return math.isclose(actual, expected, rel_tol=rel_tol, abs_tol=abs_tol)


def compare(expectation: dict, observed, rel_tol: float = REL_TOL,
            abs_tol: float = ABS_TOL, sets=None, scenario: dict | None = None,
            genres: Path | None = None) -> list:
    """Differences between one expectation and its observation (empty = pass).

    The tolerances apply to attribute values and event times only; counts,
    outcomes, event names and booleans are always compared exactly. `sets` is the
    names of the Attribute Sets a snapshot of the scenario registers, in order.
    `scenario` says what kind of document a `saved` check reads (`saved_problems`),
    and `genres` where its pack scene is read from.
    """
    if not isinstance(observed, dict):
        return [f"observation must be an object, got {observed!r}"]
    check = expectation["check"]
    problems = []
    if check == "state":
        for key in ("current", "base", "tags", "all_tags"):
            if key not in expectation:
                continue
            got = observed.get(key)
            if not isinstance(got, dict):
                problems.append(f"{key}: missing from the observation")
                continue
            for name, want in expectation[key].items():
                have = got.get(name)
                exact = key in ("tags", "all_tags")
                same = (type(have) is int and have == want) if exact \
                    else numbers_equal(have, want, rel_tol, abs_tol)
                if not same:
                    problems.append(f"{key}.{name}: expected {want!r}, got {have!r}")
        if "has_tags" in expectation:
            got = observed.get("all_tags")
            if not isinstance(got, dict):
                problems.append("has_tags: all_tags missing from the observation")
            else:
                for tag in expectation["has_tags"]:
                    have = got.get(tag)
                    if type(have) is not int or have < 1:
                        problems.append(f"has_tags.{tag}: expected the tag held, "
                                        f"got an AllTagCounts of {have!r}")
    elif check == "grants":
        got = observed.get("grants")
        if not grants_equal(expectation["grants"], got):
            problems.append(f"grants: expected {expectation['grants']!r}, got {got!r}")
    elif check == "executions" and expectation.get("report"):
        if type(observed.get("count")) is not int or observed["count"] < 0:
            problems.append(f"count: expected an integer, got {observed.get('count')!r}")
    elif check == "executions":
        if type(observed.get("count")) is not int or observed["count"] != expectation["count"]:
            problems.append(f"count: expected {expectation['count']!r}, got "
                            f"{observed.get('count')!r}")
    elif check == "application":
        if observed.get("outcome") != expectation["outcome"]:
            problems.append(f"outcome: expected {expectation['outcome']!r}, got "
                            f"{observed.get('outcome')!r}")
        elif "targets" in expectation and observed.get("targets") != expectation["targets"]:
            problems.append(f"targets: expected {expectation['targets']!r}, got "
                            f"{observed.get('targets')!r}")
    elif check == "events":
        want, got = expectation["sequence"], observed.get("sequence")
        same = isinstance(got, list) and len(got) == len(want) and all(
            isinstance(g, dict) and g.get("event") == w["event"]
            and numbers_equal(g.get("at"), w["at"], rel_tol, abs_tol)
            for g, w in zip(got, want))
        if not same:
            problems.append(f"sequence: expected {want!r}, got {got!r}")
    elif check == "cues":
        want, got = expectation["sequence"], observed.get("sequence")
        same = isinstance(got, list) and len(got) == len(want) and all(
            isinstance(g, dict) and set(g) == {"at", "cue", "type", "effect"}
            and (g["cue"], g["type"]) == (w["cue"], w["type"])
            and ("effect" not in w or g["effect"] == w["effect"])
            and numbers_equal(g["at"], w["at"], rel_tol, abs_tol)
            for g, w in zip(got, want))
        if not same:
            problems.append(f"sequence: expected {want!r}, got {got!r}")
    elif check == "active_cues":
        want, got = expectation["cues"], observed.get("cues")
        same = isinstance(got, list) and len(got) == len(want) and all(
            isinstance(g, dict) and set(g) == {"cue", "effect", "level"}
            and type(g["level"]) is int and all(g[k] == w[k] for k in w)
            for g, w in zip(got, want))
        if not same:
            problems.append(f"cues: expected {want!r}, got {got!r}")
    elif check == "affordable":
        if observed.get("affordable") is not expectation["affordable"]:
            problems.append(f"affordable: expected {expectation['affordable']!r}, got "
                            f"{observed.get('affordable')!r}")
    elif check == "activation":
        if observed.get("outcome") != expectation["outcome"]:
            problems.append(f"outcome: expected {expectation['outcome']!r}, got "
                            f"{observed.get('outcome')!r}")
    elif check == "ungrant":
        if observed.get("removed") is not expectation["removed"]:
            problems.append(f"removed: expected {expectation['removed']!r}, got "
                            f"{observed.get('removed')!r}")
    elif check == "active":
        if observed.get("active") is not expectation["active"]:
            problems.append(f"active: expected {expectation['active']!r}, got "
                            f"{observed.get('active')!r}")
    elif check == "scene":
        if observed.get("loaded") is not expectation["loaded"]:
            problems.append(f"loaded: expected {expectation['loaded']!r}, got "
                            f"{observed.get('loaded')!r}")
    elif check == "load":
        for key in ("outcome", "reason"):
            if observed.get(key) != expectation.get(key):
                problems.append(f"{key}: expected {expectation.get(key)!r}, got "
                                f"{observed.get(key)!r}")
    elif check == "saved":
        problems += saved_problems(expectation, observed.get("document"), rel_tol, abs_tol, sets,
                                   scenario, genres)
    elif check == "advance":
        for key in ("outcome", "reason"):
            if observed.get(key) != expectation.get(key):
                problems.append(f"{key}: expected {expectation.get(key)!r}, got "
                                f"{observed.get(key)!r}")
        if "issues_grant_handles" in expectation and \
                observed.get("issues_grant_handles") is not expectation["issues_grant_handles"]:
            problems.append(f"issues_grant_handles: expected "
                            f"{expectation['issues_grant_handles']!r}, got "
                            f"{observed.get('issues_grant_handles')!r}")
    elif check == "missed" and expectation.get("report"):
        problems += reported_missed_problems(observed.get("list"))
    elif check == "missed":
        problems += missed_problems(expectation["list"], observed.get("list"), rel_tol, abs_tol)
        if "expirations" in expectation:
            problems += missed_problems(expectation["expirations"], observed.get("expirations"),
                                        rel_tol, abs_tol, "expirations")
    return problems


def missed_problems(want: list, got, rel_tol: float, abs_tol: float,
                    name: str = "list") -> list:
    """Differences between an expected list of an advance (§14.5) and the one a
    runtime returned: the same entries in the same order, `first_at`, `period` and
    `at` within the tolerance, everything else exactly. `name` is `list` for the
    executions, `expirations` for the expirations."""
    if not isinstance(got, list):
        return [f"{name}: expected a list, got {got!r}"]
    if len(got) != len(want):
        return [f"{name}: expected {len(want)} entr(ies), got {len(got)}: {got!r}"]
    problems = []
    for number, (w, g) in enumerate(zip(want, got)):
        if not isinstance(g, dict) or set(g) != set(w):
            problems.append(f"{name}[{number}]: expected the keys {sorted(w)}, got {g!r}")
            continue
        for key, value in w.items():
            if key in ("first_at", "period", "at"):
                same = numbers_equal(g[key], value, rel_tol, abs_tol)
            else:
                same = type(g[key]) is type(value) and g[key] == value
            if not same:
                problems.append(f"{name}[{number}] ({w['effect']}): {key} is {g[key]!r}, "
                                f"expected {value!r}")
    return problems


def reported_missed_problems(got) -> list:
    """What makes a reported list of an advance (a `missed` check with `report`)
    unreadable: each entry needs the `effect` and `count` the advance pass reads."""
    if not isinstance(got, list):
        return [f"list: expected a list, got {got!r}"]
    return [f"list[{number}]: expected an `effect` and a positive integer `count`, got {g!r}"
            for number, g in enumerate(got)
            if not isinstance(g, dict) or not isinstance(g.get("effect"), str)
            or type(g.get("count")) is not int or g["count"] < 1]


def grants_equal(want: list, got) -> bool:
    """Two grant lists are the same: the same entries in the same order, each with
    the same keys, levels compared exactly."""
    return isinstance(got, list) and len(got) == len(want) and all(
        isinstance(g, dict) and set(g) == set(w)
        and all(type(g[k]) is type(w[k]) and g[k] == w[k] for k in w)
        for g, w in zip(got, want))


def saved_problems(expectation: dict, document, rel_tol: float, abs_tol: float,
                   sets=None, scenario: dict | None = None,
                   genres: Path | None = None) -> list:
    """Differences between a `saved` check and the document a runtime wrote.

    `scenario` says what the document is. In a scenario with a scene it is a world
    save (§14.6): checked by `world_document_problems`, then read whole, or, with
    `controller`, on that instance's `Snapshot`. With several controllers and no
    scene it is the snapshot of the controller its `save` names. Otherwise, and
    without `scenario`, it is the snapshot of the one controller."""
    if scenario is not None and has_scene(scenario):
        problems = world_document_problems(document, scenario, genres)
        if problems:
            return problems
        if "controller" not in expectation:
            return world_key_problems(expectation, document, rel_tol, abs_tol)
        entry = next((e for e in document["instances"]
                      if e["instanceId"] == expectation["controller"]), None)
        if entry is None:
            return [f"the world save lists no instance {expectation['controller']!r}"]
        snapshot = entry["snapshot"]
        problems = snapshot_problems(expectation, snapshot, rel_tol, abs_tol,
                                     inline_sets(scenario, entry), entry["instanceId"])
        if "regions" in expectation:
            problems += region_problems(expectation["regions"], snapshot)
        return problems
    owner = OWNER
    if scenario is not None and "controllers" in scenario.get("world", scenario.get("pack", {})):
        owner = next(step.get("controller") for step in scenario["timeline"]
                     if step.get("save") == expectation["save"])
        if sets is None:
            sets = inline_sets(scenario, {"instanceId": owner})
    elif sets is None and scenario is not None and "attributes" in scenario.get("world", {}):
        # One controller of an inline world that no Reference ran (an engine scenario):
        # the one set `attributes`, with the world's attributes.
        sets = [(ATTRIBUTE_SET, [a["name"] for a in scenario["world"]["attributes"]])]
    return snapshot_problems(expectation, document, rel_tol, abs_tol, sets, owner)


def snapshot_problems(expectation: dict, document, rel_tol: float, abs_tol: float,
                      sets, owner: str) -> list:
    """Differences between the snapshot keys of a `saved` check and one snapshot,
    owned by `owner`."""
    problems = document_problems(document, owner)
    if problems:
        return problems
    names = [s["name"] for s in document["attributeSets"]]
    if sets is not None and names != [name for name, _ in sets]:
        problems.append(f"attributeSets are {names}, expected {[name for name, _ in sets]}")
    elif sets is not None:
        # Every attribute the controller registers, and no other (a pack world
        # registers the attributes it keeps).
        for attribute_set, (name, wanted) in zip(document["attributeSets"], sets):
            held = sorted(a["name"] for a in attribute_set["attributes"])
            if held != sorted(wanted):
                problems.append(f"AttributeSet {name!r} holds {held}, expected {sorted(wanted)}")
    if "base" in expectation:
        bases = {a["name"]: a["baseValue"] for s in document["attributeSets"]
                 for a in s["attributes"]}
        for name, want in expectation["base"].items():
            if not numbers_equal(bases.get(name), want, rel_tol, abs_tol):
                problems.append(f"base.{name}: expected {want!r}, got {bases.get(name)!r}")
    if "grants" in expectation:
        # The grants no instance holds, in grant order, without their handles.
        got = [{k: v for k, v in g.items() if k != "handle"} for g in document["grantedAbilities"]]
        if not grants_equal(expectation["grants"], got):
            problems.append(f"grants: expected {expectation['grants']!r}, got {got!r}")
    if "copies" in expectation:
        # Whether the document holds currentValue copies (14.2, 14.5).
        copies = any("currentValue" in a for s in document["attributeSets"]
                     for a in s["attributes"])
        if copies is not expectation["copies"]:
            problems.append(f"copies: expected {expectation['copies']!r}, got {copies!r}")
    if "activation_order" in expectation:
        # Every running record carries an activationOrder, or none does (14.3.5).
        ranks = [r for r in document["activeEffects"] if queue_index(r) == 0]
        given = bool(ranks) and all("activationOrder" in r for r in ranks)
        if given is not expectation["activation_order"]:
            problems.append(f"activation_order: expected {expectation['activation_order']!r}, "
                            f"got {given!r}")
    if "last_handles" in expectation:
        # The lastEffectHandle and lastGrantHandle the document writes; null: absent (14.5).
        for key, member in (("effect", "lastEffectHandle"), ("grant", "lastGrantHandle")):
            if key not in expectation["last_handles"]:
                continue
            want, have = expectation["last_handles"][key], document.get(member)
            if want is None:
                if have is not None:
                    problems.append(f"last_handles: expected no {member}, got {have!r}")
            elif have is None or int(have) != want:
                problems.append(f"last_handles: expected {member} {want!r}, got {have!r}")
    if "capture_timestamp" in expectation:
        want, have = expectation["capture_timestamp"], document.get("captureTimestamp")
        if (want is None) != (have is None) or (want is not None and
                                                not numbers_equal(have, want, rel_tol, abs_tol)):
            problems.append(f"capture_timestamp: expected {want!r}, got {have!r}")
    if "stream" in expectation:
        problems += stream_check_problems(expectation["stream"], document.get("stream"),
                                          "stream")
    if "effects" in expectation:
        want, got = expectation["effects"], document["activeEffects"]
        if len(want) != len(got):
            names = [r["effectClass"] for r in got]
            problems.append(f"effects: expected {len(want)} record(s), got {len(got)} {names}")
        else:
            for number, (w, g) in enumerate(zip(want, got)):
                problems += [f"effects[{number}] ({w['effectClass']}): {p}"
                             for p in record_problems(w, g, rel_tol, abs_tol)]
    return problems


def inline_sets(scenario: dict, entry: dict):
    """The Attribute Sets a snapshot of one controller of an inline world holds: one
    set named `attributes`, with the attributes of the controller's entry or of its
    configuration (README, "World saves"). None for a pack world, whose sets are its
    controller's."""
    world = scenario.get("world")
    if world is None:
        return None
    handle = entry["instanceId"]
    for declared in world.get("controllers", []):
        if declared["id"] == handle:
            return [(ATTRIBUTE_SET, [a["name"] for a in declared["attributes"]])]
    # An entry with `Controller` is created from it, also when the scene has a
    # placement of its instanceId (§14.6 rule 2); one without is that placement.
    name = entry.get("controller")
    for placement in world.get("scene", {}).get("placements", []):
        if name is None and placement["instanceId"] == handle:
            name = placement["controller"]
    for configuration in world.get("configurations", []):
        if configuration["name"] == name:
            return [(ATTRIBUTE_SET, [a["name"] for a in configuration["attributes"]])]
    return None


_WORLD_SAVE_VALIDATOR = None


def world_save_validator() -> Draft7Validator:
    global _WORLD_SAVE_VALIDATOR
    if _WORLD_SAVE_VALIDATOR is None:
        schema = load_json(WORLD_SAVE_SCHEMA)
        Draft7Validator.check_schema(schema)
        _WORLD_SAVE_VALIDATOR = Draft7Validator(schema)
    return _WORLD_SAVE_VALIDATOR


def world_document_problems(document, scenario: dict, genres: Path | None = None) -> list:
    """What makes a world save a runtime reported not a save of the scenario's world
    (§14.6, §14.4.1, README "World saves"): it does not validate against
    `schemas/world_save.json`; its `Scene` is not the scene's `Name`; it lists an
    `instanceId` twice; a snapshot breaks a rule of `document_problems` with its
    `instanceId` as owner; a running record has no `activationOrder`, or two share
    one; a placement's entry has `Controller` or `Team`; another entry has no
    `Controller` that names a configuration. Empty for a well-formed world save."""
    errors = sorted(world_save_validator().iter_errors(document), key=lambda e: list(e.path))
    if errors:
        where = "/".join(str(p) for p in errors[0].path) or "(root)"
        return [f"the world save does not validate against schemas/world_save.json at "
                f"{where}: {errors[0].message}"]
    scene, index, _ = scene_of(scenario, genres)
    problems = []
    if scene is not None and document["scene"] != scene["name"]:
        problems.append(f"Scene is {document['scene']!r}, expected {scene['name']!r}")
    placements = {p.get("instanceId") for p in (scene or {}).get("placements", [])}
    if index is None:
        configurations = {c["name"] for c in scenario.get("world", {}).get("configurations", [])}
    else:
        configurations = set(index.get("gameplay_controller", {}))
    ids = [entry["instanceId"] for entry in document["instances"]]
    for duplicate in sorted({i for i in ids if ids.count(i) > 1}):
        problems.append(f"instanceId {duplicate!r} is listed twice")
    ranks = []
    for entry in document["instances"]:
        handle, snapshot = entry["instanceId"], entry["snapshot"]
        problems += [f"instance {handle!r}: {p}" for p in document_problems(snapshot, handle)]
        if handle in placements:
            problems += [f"instance {handle!r} is a placement and has {key}"
                         for key in ("controller", "team") if key in entry]
        elif entry.get("controller") not in configurations:
            problems.append(f"instance {handle!r} is no placement and names no configuration "
                            f"with Controller ({entry.get('controller')!r})")
        for record in snapshot["activeEffects"]:
            if queue_index(record) > 0:
                continue
            if "activationOrder" not in record:
                problems.append(f"instance {handle!r}: running record {record['handle']} has "
                                f"no activationOrder")
            else:
                ranks.append(record["activationOrder"])
    if len(set(ranks)) != len(ranks):
        problems.append("two running records share an activationOrder")
    return problems


def world_key_problems(expectation: dict, document: dict, rel_tol: float,
                       abs_tol: float) -> list:
    """Differences between the world keys of a `saved` check and a well-formed world
    save: `time`, `instances`, `order`, `copies`, `capture_timestamp`."""
    problems = []
    if "time" in expectation and not numbers_equal(document["time"], expectation["time"],
                                                   rel_tol, abs_tol):
        problems.append(f"time: expected {expectation['time']!r}, got {document['time']!r}")
    if "instances" in expectation:
        want, got = expectation["instances"], document["instances"]
        if [w["id"] for w in want] != [g["instanceId"] for g in got]:
            problems.append(f"instances: expected {[w['id'] for w in want]}, got "
                            f"{[g['instanceId'] for g in got]}")
        else:
            for w, g in zip(want, got):
                where = f"instances {w['id']!r}"
                if "position" in w:
                    have = g.get("position")
                    if w["position"] is None:
                        if have is not None:
                            problems.append(f"{where}: Position is {have!r}, expected none")
                    elif have is None or not all(numbers_equal(h, p, rel_tol, abs_tol)
                                                 for h, p in zip(have, w["position"])):
                        problems.append(f"{where}: Position is {have!r}, expected "
                                        f"{w['position']!r}")
                for key, member in (("controller", "controller"), ("team", "team")):
                    if g.get(member) != w.get(key):
                        problems.append(f"{where}: {member} is {g.get(member)!r}, expected "
                                        f"{w.get(key)!r}")
    if "order" in expectation:
        running = sorted(((r["activationOrder"], e["instanceId"], r["effectClass"])
                          for e in document["instances"] for r in e["snapshot"]["activeEffects"]
                          if queue_index(r) == 0), key=lambda item: item[0])
        got = [{"controller": c, "effect": n} for _, c, n in running]
        if got != expectation["order"]:
            problems.append(f"order: expected {expectation['order']!r}, got {got!r}")
    if "copies" in expectation:
        copies = any("currentValue" in a for e in document["instances"]
                     for s in e["snapshot"]["attributeSets"] for a in s["attributes"])
        if copies is not expectation["copies"]:
            problems.append(f"copies: expected {expectation['copies']!r}, got {copies!r}")
    if "capture_timestamp" in expectation:
        # A world capture writes its captureTimestamp on the world save and on every
        # snapshot in it, the same value, or none anywhere (§14.6, §14.5).
        want = expectation["capture_timestamp"]
        held = [("the world save", document.get("captureTimestamp"))]
        held += [(f"instance {e['instanceId']!r}", e["snapshot"].get("captureTimestamp"))
                 for e in document["instances"]]
        for where, have in held:
            if (want is None) != (have is None) or (
                    want is not None and not numbers_equal(have, want, rel_tol, abs_tol)):
                problems.append(f"capture_timestamp: expected {want!r} on {where}, got {have!r}")
    return problems


def region_problems(want: list, snapshot: dict) -> list:
    """Differences between the `regions` of a `saved` check and a snapshot's
    `regions` (absent read as none). A handle a membership names is read as the
    position, from 0, of the record of `activeEffects` that has it."""
    positions = {r["handle"]: n for n, r in enumerate(snapshot["activeEffects"])}
    got, problems = [], []
    for membership in snapshot.get("regions", []):
        missing = [h for h in membership["appliedEffects"] if h not in positions]
        if missing:
            problems.append(f"regions: {membership['region']!r} names handle(s) {missing} that "
                            f"no record has")
        got.append({"region": membership["region"],
                    "appliedEffects": [positions.get(h) for h in membership["appliedEffects"]]})
    if got != want:
        problems.append(f"regions: expected {want!r}, got {got!r}")
    return problems


# --------------------------------------------------------------------- traces
def trace_validator() -> Draft7Validator:
    schema = load_json(DEFAULT_CORPUS / TRACE_SCHEMA)
    Draft7Validator.check_schema(schema)
    return Draft7Validator(schema)


def state_problems(expected: dict, observed: dict, rel_tol: float, abs_tol: float) -> list:
    problems = []
    for key in ("current", "base"):
        want, got = expected[key], observed[key]
        if set(want) != set(got):
            problems.append(f"{key} holds {sorted(got)}, expected {sorted(want)}")
            continue
        for name in sorted(want):
            if not numbers_equal(got[name], want[name], rel_tol, abs_tol):
                problems.append(f"{key} {name} is {got[name]!r}, expected {want[name]!r}")
    if expected["tags"] != observed["tags"]:
        problems.append(f"tags are {observed['tags']!r}, expected {expected['tags']!r}")
    if ("grants" in expected) != ("grants" in observed):
        problems.append("grants are listed in one trace and not in the other")
    elif "grants" in expected and not grants_equal(expected["grants"], observed["grants"]):
        problems.append(f"grants are {observed.get('grants')!r}, expected "
                        f"{expected.get('grants')!r}")
    return problems


def compare_traces(expected: dict, observed: dict, rel_tol: float = REL_TOL,
                   abs_tol: float = ABS_TOL) -> list:
    """Problems that make `observed` a different run from `expected`. Both are
    single-controller traces that already validate against the schema."""
    problems = []
    if observed["scenario"] != expected["scenario"]:
        problems.append(f"scenario is {observed['scenario']!r}")
    if not numbers_equal(observed["duration"], expected["duration"], rel_tol, abs_tol):
        problems.append(f"duration is {observed['duration']!r}, expected "
                        f"{expected['duration']!r}")
    if "initial" not in observed:
        return problems + ["the trace names controllers, the scenario has one"]
    problems += [f"initial: {p}" for p in
                 state_problems(expected["initial"], observed["initial"], rel_tol, abs_tol)]
    want, got = expected["events"], observed["events"]
    if len(want) != len(got):
        problems.append(f"{len(got)} event(s), expected {len(want)}")
    for number, (e, o) in enumerate(zip(want, got)):
        label = (f"events[{number}] ({e['event']} "
                 f"{e.get('effect', e.get('save', e.get('load', e.get('advance'))))} "
                 f"at {e['at']:g})")
        if (o["event"], o.get("effect"), o.get("ability"), o.get("save"), o.get("load"),
                o.get("advance"), o.get("reason"), o.get("cue"), o.get("type")) != (
                    e["event"], e.get("effect"), e.get("ability"), e.get("save"),
                    e.get("load"), e.get("advance"), e.get("reason"), e.get("cue"),
                    e.get("type")):
            name = o.get("effect", o.get("ability", o.get("save")))
            problems.append(f"{label}: is {o['event']} {name}")
            # Everything after an event out of place differs too: report the first.
            break
        if not numbers_equal(o["at"], e["at"], rel_tol, abs_tol):
            problems.append(f"{label}: at {o['at']!r}")
        if o.get("timeline") != e.get("timeline"):
            problems.append(f"{label}: timeline is {o.get('timeline')!r}, expected "
                            f"{e.get('timeline')!r}")
        problems += [f"{label}: {p}" for p in
                     state_problems(e["state"], o["state"], rel_tol, abs_tol)]
    return problems


def unload_trace_problems(scenario: dict, trace: dict) -> list:
    """What breaks the order of an `unload` in a trace that validates (README, "Run
    traces"), checked with no reference run: the events of an `unload` of a loaded
    scene are contiguous, no `destroyed` follows a `left`, and the last of them is
    its one `unloaded`. An `unload` of a scene that is not loaded has no event, and
    every `unloaded` event is of an `unload` of a loaded scene."""
    unloads = [number for number, step in enumerate(scenario["timeline"]) if "unload" in step]
    loaded = unloads_of_a_loaded_scene(scenario) if unloads else []
    problems = []
    for number, event in enumerate(trace["events"]):
        if event["event"] == "unloaded" and event.get("timeline") not in loaded:
            problems.append(f"events[{number}]: an `unloaded` event has timeline "
                            f"{event.get('timeline')!r}, which is not an `unload` of a "
                            f"loaded scene")
    for k in unloads:
        positions = [n for n, e in enumerate(trace["events"]) if e.get("timeline") == k]
        kinds = [trace["events"][n]["event"] for n in positions]
        if k not in loaded:
            if positions:
                problems.append(f"timeline[{k}]: an `unload` of a scene that is not loaded "
                                f"has no event, and the trace has {len(positions)}")
            continue
        if kinds.count("unloaded") != 1:
            problems.append(f"timeline[{k}]: an `unload` has one `unloaded` event, and the "
                            f"trace has {kinds.count('unloaded')}")
        elif kinds[-1] != "unloaded":
            problems.append(f"timeline[{k}]: the `unloaded` event of an `unload` is the last "
                            f"of its events, and {kinds[-1]!r} follows it")
        if positions and positions != list(range(positions[0], positions[-1] + 1)):
            problems.append(f"timeline[{k}]: the events of an `unload` are contiguous, and "
                            f"another event comes between them")
        if "left" in kinds and "destroyed" in kinds[kinds.index("left"):]:
            problems.append(f"timeline[{k}]: an `unload` destroys the instances before the "
                            f"exits from its regions, and a `destroyed` follows a `left`")
    return problems


def reference_traces(corpus: Path = DEFAULT_CORPUS, genres: Path | None = None) -> dict:
    """`{scenario id: trace}` for every scenario the reference implementation runs.
    A scenario with engine parts has no reference trace."""
    genres = genres or corpus.parent.parent / "genres"
    return {s["id"]: Reference(s, genres).trace_document()
            for s in load_corpus(corpus, genres) if not engine_parts(s)}


def write_traces(out: Path, corpus: Path = DEFAULT_CORPUS, genres: Path | None = None) -> int:
    out.mkdir(parents=True, exist_ok=True)
    traces = reference_traces(corpus, genres)
    for scenario_id, trace in traces.items():
        (out / f"{scenario_id}.trace.json").write_text(
            json.dumps(trace, indent=2) + "\n", encoding="utf-8")
    return len(traces)


def check_traces(directory: Path, corpus: Path = DEFAULT_CORPUS, genres: Path | None = None,
                 rel_tol: float = REL_TOL, abs_tol: float = ABS_TOL) -> dict:
    """Compare a runtime's traces with the reference's. Returns
    `{"traces": compared, "validated": schema-only, "failures": [...]}`.

    Every scenario the reference runs needs `<id>.trace.json` in `directory`. A
    scenario with engine parts has no reference trace: its file, when present, is
    validated against the schema and not compared."""
    genres = genres or corpus.parent.parent / "genres"
    validator = trace_validator()
    scenarios = load_corpus(corpus, genres)
    known = {s["id"] for s in scenarios}
    failures, compared, validated = [], 0, 0
    for path in sorted(directory.iterdir()):
        if not path.name.endswith(".trace.json") or path.name[:-11] not in known:
            failures.append(f"{path.name}: not the trace of a scenario of this corpus")
    for scenario in scenarios:
        sid = scenario["id"]
        path = directory / f"{sid}.trace.json"
        engine = bool(engine_parts(scenario))
        if not path.is_file():
            if not engine:
                failures.append(f"{sid}: no trace ({path.name})")
            continue
        try:
            observed = load_json(path)
        except CorpusError as exc:
            failures.append(str(exc))
            continue
        errors = sorted(validator.iter_errors(observed), key=lambda e: list(e.path))
        if errors:
            first = errors[0]
            location = "/".join(str(p) for p in first.path) or "(root)"
            failures.append(f"{sid}: trace does not match trace.schema.json at "
                            f"{location}: {first.message}")
            continue
        failures += [f"{sid}: trace: {p}" for p in unload_trace_problems(scenario, observed)]
        if engine:
            validated += 1
            continue
        compared += 1
        try:
            expected = Reference(scenario, genres).trace_document()
        except CorpusError as exc:
            failures.append(str(exc))
            continue
        failures += [f"{sid}: trace: {p}" for p in
                     compare_traces(expected, observed, rel_tol, abs_tol)]
    return {"traces": compared, "validated": validated, "failures": failures}


# ------------------------------------------------------------- round-trip pass
# §14.1: a save is faithful. The round-trip pass runs a scenario again with a save
# and an immediate restore of that save inserted at chosen instants, and requires
# the same observations and the same trace (README, "The round-trip pass").
ROUND_TRIP_SAVE = "round-trip-{}"
# Why a scenario, or one instant of it, takes no insertion.
SKIP_PERSISTENCE = "it saves, restores, loads or advances already (series S)"
SKIP_WORLD = "several controllers and no scene: no world save"
SKIP_NO_INSTANT = "no `state` or `grants` check `at` an instant before its duration"
SKIP_HARNESS = "an insertion breaks a writing rule of saves and restores"
SKIP_ABILITY = "an ability may be active (§14.2: a save holds no attempt in progress)"
SKIP_ROTATION = "a placement `Rotation`: the format's world saves do not write one"
SKIP_UNLOAD = "after an `unload` and before the next world load (§18.3: a capture is refused)"


def round_trip_plan(scenario: dict) -> tuple:
    """`(instants, skipped instants by reason, reason the scenario is skipped or None)`.

    The instants are every distinct `at` of a `state` or `grants` check (the two
    checks of the controller's state at a moment) below the scenario's duration. An instant at or after the scenario's first `activate` or `trigger` entry takes no
    insertion: an attempt may be in progress there, and a save holds none (§14.2,
    as if cancelled), so the continuation rule does not cover it.

    A scenario with a scene takes part: its inserted save names no `controller`, so
    it is a world save and its restore a world load (§14.6). One with several
    controllers and no scene is skipped: it has no world save, and saving its
    controllers one at a time is no round trip of the world (`E100`).

    A scene with a placement `Rotation` is skipped: a world save would write it, and
    the format's world saves do not. An instant at or after an `unload` takes no
    insertion: a capture is refused until the next world load, and a scenario that
    reaches this point has none."""
    world, pack = scenario.get("world", {}), scenario.get("pack", {})
    if ("controllers" in world or "controllers" in pack) and not has_scene(scenario):
        return [], {}, SKIP_WORLD
    if any(k in step for step in scenario["timeline"]
           for k in ("save", "restore", "load", "advance")) \
            or any(e["check"] in ("saved", "load", "advance", "missed") for e in scenario["expect"]):
        return [], {}, SKIP_PERSISTENCE
    if any("rotation" in p for p in inline_placements(scenario)):
        return [], {}, SKIP_ROTATION
    activations = [step["at"] for step in scenario["timeline"]
                   if "activate" in step or "trigger" in step]
    # Here no world load follows an unload: the scenario has none.
    unloads = [step["at"] for step in scenario["timeline"] if "unload" in step]
    instants, skipped = [], {}
    for t in sorted({e["at"] for e in scenario["expect"]
                     if e["check"] in ("state", "grants") and "at" in e and e["at"] < scenario["duration"]}):
        if activations and t >= min(activations):
            skipped[SKIP_ABILITY] = skipped.get(SKIP_ABILITY, 0) + 1
        elif unloads and t >= min(unloads):
            skipped[SKIP_UNLOAD] = skipped.get(SKIP_UNLOAD, 0) + 1
        else:
            instants.append(t)
    if not instants:
        return [], skipped, SKIP_NO_INSTANT
    return instants, skipped, None


def round_trip_scenario(scenario: dict, instants: list) -> tuple:
    """`(rewritten scenario, timeline positions of the inserted entries)`.

    At each instant a `save` named `round-trip-<n>` and a `restore` of it are
    inserted after the last timeline entry of that instant (before the first entry
    of a later one). Nothing else changes: ids, expectations and duration stay."""
    rewritten = copy.deepcopy(scenario)
    timeline, pending, inserted = [], list(instants), []

    def insert(t):
        name = ROUND_TRIP_SAVE.format(len(inserted) // 2 + 1)
        for entry in ({"at": t, "save": name}, {"at": t, "restore": name}):
            inserted.append(len(timeline))
            timeline.append({**entry, "comment": "round-trip pass (§14.1)"})

    for step in scenario["timeline"]:
        while pending and step["at"] > pending[0]:
            insert(pending.pop(0))
        timeline.append(copy.deepcopy(step))
    while pending:
        insert(pending.pop(0))
    rewritten["timeline"] = timeline
    return rewritten, inserted


def round_trip_corpus(scenarios: list) -> dict:
    """The pass over a corpus: `{"runs": [(original, rewritten, instants,
    inserted positions)], "skipped": {reason: scenarios}, "skipped_instants":
    {reason: instants}}`."""
    runs, skipped, skipped_instants = [], {}, {}
    for scenario in scenarios:
        instants, lost, reason = round_trip_plan(scenario)
        for key, count in lost.items():
            skipped_instants[key] = skipped_instants.get(key, 0) + count
        if reason is None:
            rewritten, inserted = round_trip_scenario(scenario, instants)
            if persistence_problems(rewritten):
                reason = SKIP_HARNESS
            else:
                runs.append((scenario, rewritten, instants, inserted))
                continue
        skipped[reason] = skipped.get(reason, 0) + 1
    return {"runs": runs, "skipped": skipped, "skipped_instants": skipped_instants}


def round_trip_trace_problems(plain: dict, observed: dict, instants: list, inserted: list,
                              rel_tol: float = REL_TOL, abs_tol: float = ABS_TOL) -> list:
    """Problems that make the trace of a rewritten scenario a different run from the
    plain trace. At each instant there must be one `saved` event and then one
    `restored` event of its save, adjacent, the restore changing nothing; with them
    taken out and timeline positions read back in the plain timeline, the trace
    must be the plain one."""
    problems = []
    names = {ROUND_TRIP_SAVE.format(n) for n in range(1, len(instants) + 1)}
    events = observed["events"]
    for number, t in enumerate(instants, start=1):
        name = ROUND_TRIP_SAVE.format(number)
        at = [i for i, e in enumerate(events) if e.get("save") == name]
        kinds = [events[i]["event"] for i in at]
        if kinds != ["saved", "restored"] or at[1] != at[0] + 1:
            problems.append(f"round trip {number} at {t:g}: events {kinds}, expected a "
                            f"saved event and then a restored event")
            continue
        if not numbers_equal(events[at[0]]["at"], t, rel_tol, abs_tol):
            problems.append(f"round trip {number}: saved at {events[at[0]]['at']!r}, "
                            f"expected {t!r}")
        problems += [f"round trip {number} at {t:g}: the restore changed the state: {p}"
                     for p in state_problems(events[at[0]]["state"], events[at[1]]["state"],
                                             rel_tol, abs_tol)]

    def back(position):
        return position - sum(1 for p in inserted if p < position)

    def state(found):
        found = copy.deepcopy(found)
        for grant in found.get("grants", []):
            if grant.get("held_by") is not None:
                grant["held_by"] = back(grant["held_by"])
        return found

    stripped = copy.deepcopy(observed)
    stripped["events"] = []
    for event in events:
        if event.get("save") in names:
            continue
        event = dict(event, state=state(event["state"]))
        if "timeline" in event:
            event["timeline"] = back(event["timeline"])
        stripped["events"].append(event)
    stripped["initial"] = state(observed["initial"])
    return problems + compare_traces(plain, stripped, rel_tol, abs_tol)


def run_round_trip(corpus: Path = DEFAULT_CORPUS, genres: Path | None = None, results=None,
                   rel_tol: float = REL_TOL, abs_tol: float = ABS_TOL) -> dict:
    """The round-trip pass. Returns `{"scenarios", "insertions", "checks",
    "failures", "skipped", "skipped_instants"}`.

    On the reference: each rewritten scenario's observations are compared with the
    scenario's expectations, and its trace with the plain run's
    (`round_trip_trace_problems`). With `results`: a runtime's observations of the
    rewritten scenarios (`--round-trip-corpus`), one key per scenario of the pass."""
    if results is None and (rel_tol, abs_tol) != (REL_TOL, ABS_TOL):
        raise ValueError("a tolerance applies to `results` only: the reference "
                         "implementation is held to the corpus's own")
    genres = genres or corpus.parent.parent / "genres"
    plan = round_trip_corpus(load_corpus(corpus, genres))
    failures, checks, insertions = [], 0, 0
    if results is not None:
        unknown = sorted(set(results) - {original["id"] for original, *_ in plan["runs"]}, key=id_order)
        if unknown:
            failures.append(f"results name scenario(s) not in the round-trip pass {unknown}")
    for original, rewritten, instants, inserted in plan["runs"]:
        sid = original["id"]
        insertions += len(instants)
        try:
            reference = None
            if results is None or not engine_parts(rewritten):
                reference = Reference(rewritten, genres)
            if results is None:
                observations = [reference.observe(e) for e in rewritten["expect"]]
                plain = Reference(original, genres).trace_document()
                failures += [f"{sid}: round-trip trace: {p}" for p in round_trip_trace_problems(
                    plain, reference.trace_document(), instants, inserted)]
            else:
                observations = results.get(sid)
                if not isinstance(observations, list) or \
                        len(observations) != len(rewritten["expect"]):
                    failures.append(f"{sid}: results must hold one observation per "
                                    f"expectation ({len(rewritten['expect'])})")
                    continue
        except CorpusError as exc:
            failures.append(f"{sid}: round trip: {exc}")
            continue
        sets = reference.world["sets"] if reference else None
        for number, (expectation, observed) in enumerate(
                zip(rewritten["expect"], observations), start=1):
            checks += 1
            for problem in compare(expectation, observed, rel_tol, abs_tol, sets):
                failures.append(f"{sid}: round trip: expect[{number}] "
                                f"({where_of(expectation)}): {problem}")
    return {"scenarios": len(plan["runs"]), "insertions": insertions, "checks": checks,
            "failures": failures, "skipped": plan["skipped"],
            "skipped_instants": plan["skipped_instants"]}


def check_round_trip_traces(directory: Path, corpus: Path = DEFAULT_CORPUS,
                            genres: Path | None = None, rel_tol: float = REL_TOL,
                            abs_tol: float = ABS_TOL) -> dict:
    """Compare a runtime's traces of the rewritten scenarios with the reference's
    plain traces (`round_trip_trace_problems`). Every run of the pass the reference
    can run needs `<id>.trace.json` in `directory`; one with engine parts is
    validated against the schema only."""
    genres = genres or corpus.parent.parent / "genres"
    validator = trace_validator()
    plan = round_trip_corpus(load_corpus(corpus, genres))
    runs = plan["runs"]
    known = {original["id"] for original, *_ in runs}
    failures, compared, validated = [], 0, 0
    for path in sorted(directory.iterdir()):
        if not path.name.endswith(".trace.json") or path.name[:-11] not in known:
            failures.append(f"{path.name}: not the trace of a scenario of the round-trip pass")
    for original, rewritten, instants, inserted in runs:
        sid = original["id"]
        path = directory / f"{sid}.trace.json"
        engine = bool(engine_parts(original))
        if not path.is_file():
            if not engine:
                failures.append(f"{sid}: no trace ({path.name})")
            continue
        try:
            observed = load_json(path)
        except CorpusError as exc:
            failures.append(str(exc))
            continue
        errors = sorted(validator.iter_errors(observed), key=lambda e: list(e.path))
        if errors:
            location = "/".join(str(p) for p in errors[0].path) or "(root)"
            failures.append(f"{sid}: trace does not match trace.schema.json at "
                            f"{location}: {errors[0].message}")
            continue
        if engine:
            validated += 1
            continue
        compared += 1
        try:
            plain = Reference(original, genres).trace_document()
        except CorpusError as exc:
            failures.append(str(exc))
            continue
        failures += [f"{sid}: round-trip trace: {p}" for p in round_trip_trace_problems(
            plain, observed, instants, inserted, rel_tol, abs_tol)]
    return {"traces": compared, "validated": validated, "failures": failures,
            "skipped": plan["skipped"], "skipped_instants": plan["skipped_instants"]}


def round_trip_summary(outcome: dict) -> list:
    """The lines the pass prints before its summary: what was skipped, by reason."""
    lines = [f"round trip: {count} scenario(s) skipped: {reason}"
             for reason, count in sorted(outcome["skipped"].items())]
    lines += [f"round trip: {count} instant(s) skipped: {reason}"
              for reason, count in sorted(outcome["skipped_instants"].items())]
    return lines


def write_round_trip(out: Path, corpus: Path = DEFAULT_CORPUS,
                     genres: Path | None = None) -> int:
    """Write the rewritten scenario of every run of the pass to `out/<id>.json`:
    what a runtime's adapter executes for `--results ... --round-trip`."""
    genres = genres or corpus.parent.parent / "genres"
    out.mkdir(parents=True, exist_ok=True)
    runs = round_trip_corpus(load_corpus(corpus, genres))["runs"]
    for _, rewritten, _, _ in runs:
        (out / f"{rewritten['id']}.json").write_text(
            json.dumps(rewritten, indent=2) + "\n", encoding="utf-8")
    return len(runs)


# --------------------------------------------------------------- advance pass
# §14.5: an advanced document is exact in its structure. The advance pass saves a
# scenario at an instant `t1` and at a later instant `t2` with no call between them,
# advances the first save by `t2 - t1` and requires the second, on every field but
# those §14.5 says are not those of live play (README, "The advance pass").
# Ids, save names and `as` names with this prefix are the pass's own: a scenario
# that uses one is refused, and the checker finds the pass's entries by it.
ADVANCE_PREFIX = "advance-pass-"
ADVANCE_SAVE = ADVANCE_PREFIX + "{}"
SKIP_ENGINE = "engine parts: the reference implementation does not run it"
SKIP_CALL_AT = "a timeline entry, a removal or a grant removal at the check's instant"
SKIP_NO_GAP = "no earlier instant: the check is at 0"
SKIP_NO_PAIR = "no `state` check `at` an instant before its duration with no call at it"
SKIP_EXPIRATION = ("an effect lists `expirationEffects`: an advance lists their applications "
                   "and makes none (§14.5), so its records are not those of live play")
# The fields an advanced document does not share with the live capture (§14.5):
# Base Values and their copies, executionCount, the record streams, and the
# clock reading. The snapshot's own Stream is kept: an advance draws nothing.
ADVANCE_UNEQUAL = ("baseValue", "currentValue", "executionCount", "stream", "captureTimestamp")


def advance_plan(scenario: dict) -> tuple:
    """`(pairs, skipped instants by reason, reason the scenario is skipped or None)`.

    `t2` is every distinct `at` of a `state` check below the duration. `t1` is the
    time of the last call at or before it: a timeline entry, a `remove_at` or an
    `ungrant_at`, or 0. A `t2` with a call at it, or no time before it, is skipped."""
    if engine_parts(scenario):
        return [], {}, SKIP_ENGINE
    if any(k in step for step in scenario["timeline"]
           for k in ("save", "restore", "load", "advance")) \
            or any(e["check"] in ("saved", "load", "advance", "missed") for e in scenario["expect"]):
        return [], {}, SKIP_PERSISTENCE
    if any(effect.get("expirationEffects") for effect in scenario.get("world", {}).get("effects", [])):
        return [], {}, SKIP_EXPIRATION
    calls = [step["at"] for step in scenario["timeline"]]
    calls += [step[k] for step in scenario["timeline"] for k in ("remove_at", "ungrant_at")
              if k in step]
    pairs, skipped = [], {}
    for t2 in sorted({e["at"] for e in scenario["expect"]
                      if e["check"] == "state" and "at" in e and e["at"] < scenario["duration"]}):
        if any(c == t2 for c in calls):
            skipped[SKIP_CALL_AT] = skipped.get(SKIP_CALL_AT, 0) + 1
            continue
        t1 = max((c for c in calls if c < t2), default=0.0)
        if not t1 < t2:
            skipped[SKIP_NO_GAP] = skipped.get(SKIP_NO_GAP, 0) + 1
            continue
        pairs.append((t1, t2))
    if not pairs:
        return [], skipped, SKIP_NO_PAIR
    return pairs, skipped, None


def advance_scenario(scenario: dict, pairs: list) -> tuple:
    """`(rewritten scenario, {instant: save name})`: a save at every instant of the
    pairs, after the last timeline entry of that instant. Nothing else changes.
    A scenario that already uses a name of the pass (`ADVANCE_PREFIX`) is refused."""
    for step in scenario["timeline"] + scenario["expect"]:
        for key in ("id", "save", "as"):
            if str(step.get(key, "")).startswith(ADVANCE_PREFIX):
                raise CorpusError(f"{scenario['id']}: {key} {step[key]!r} uses the prefix "
                                  f"{ADVANCE_PREFIX!r}, reserved for the advance pass")
    instants = sorted({t for pair in pairs for t in pair})
    names = {t: ADVANCE_SAVE.format(n) for n, t in enumerate(instants, start=1)}
    rewritten = copy.deepcopy(scenario)
    timeline, pending = [], list(instants)
    for step in scenario["timeline"]:
        while pending and step["at"] > pending[0]:
            t = pending.pop(0)
            timeline.append({"at": t, "save": names[t], "comment": "advance pass (§14.5)"})
        timeline.append(copy.deepcopy(step))
    for t in pending:
        timeline.append({"at": t, "save": names[t], "comment": "advance pass (§14.5)"})
    rewritten["timeline"] = timeline
    return rewritten, names


def structure(document: dict) -> dict:
    """The document without the fields §14.5 says an advance does not share with
    live play (`ADVANCE_UNEQUAL`). The snapshot's own `Stream` is not one of them:
    only the records' are left out."""
    def strip(value):
        if isinstance(value, dict):
            return {k: strip(v) for k, v in value.items() if k not in ADVANCE_UNEQUAL}
        if isinstance(value, list):
            return [strip(v) for v in value]
        return value
    stripped = strip(document)
    if isinstance(document, dict) and "stream" in document:
        stripped["stream"] = copy.deepcopy(document["stream"])
    return stripped


def structure_problems(want, have, path: str = "", rel_tol: float = REL_TOL,
                       abs_tol: float = ABS_TOL) -> list:
    """Where two stripped documents differ: numbers within the corpus tolerance,
    everything else exactly."""
    if isinstance(want, dict) and isinstance(have, dict):
        problems = []
        for key in sorted(set(want) | set(have)):
            where = f"{path}/{key}"
            if key not in have:
                problems.append(f"{where}: missing, live play has {want[key]!r}")
            elif key not in want:
                problems.append(f"{where}: is {have[key]!r}, live play has none")
            else:
                problems += structure_problems(want[key], have[key], where, rel_tol, abs_tol)
        return problems
    if isinstance(want, list) and isinstance(have, list):
        if len(want) != len(have):
            return [f"{path}: {len(have)} item(s), live play has {len(want)}"]
        return [p for n, (w, h) in enumerate(zip(want, have))
                for p in structure_problems(w, h, f"{path}/{n}", rel_tol, abs_tol)]
    if isinstance(want, float) or isinstance(have, float):
        if not isinstance(want, bool) and not isinstance(have, bool) and \
                numbers_equal(have, want, rel_tol, abs_tol):
            return []
    elif type(want) is type(have) and want == have:
        return []
    return [f"{path or '/'}: is {have!r}, live play has {want!r}"]


def run_advance_pass(corpus: Path = DEFAULT_CORPUS, genres: Path | None = None) -> dict:
    """The advance pass, on the reference. Returns `{"scenarios", "comparisons",
    "failures", "skipped", "skipped_instants"}`.

    For each pair `(t1, t2)`: the document advanced from the save at `t1` by
    `t2 - t1` equals the save at `t2` on every field but `ADVANCE_UNEQUAL`, it passes
    the load check, and its list holds, per effect, as many executions as the live
    run made in `(t1, t2]`."""
    genres = genres or corpus.parent.parent / "genres"
    failures, comparisons, ran, skipped, skipped_instants = [], 0, 0, {}, {}
    for scenario in load_corpus(corpus, genres):
        sid = scenario["id"]
        pairs, lost, reason = advance_plan(scenario)
        for key, count in lost.items():
            skipped_instants[key] = skipped_instants.get(key, 0) + count
        if reason is not None:
            skipped[reason] = skipped.get(reason, 0) + 1
            continue
        ran += 1
        try:
            rewritten, names = advance_scenario(scenario, pairs)
            reference = Reference(rewritten, genres)
        except CorpusError as exc:
            failures.append(f"{sid}: advance pass: {exc}")
            continue
        definitions = effect_definitions(rewritten, reference.world)

        def check(document):
            return load_refusal(document, reference.world["data_sets"], definitions,
                                reference.world["curves"], reference.world["abilities"],
                                reference.world.get("late_source"), advance=True)

        for t1, t2 in pairs:
            comparisons += 1
            label = (f"{sid}: advance pass {t1:g} -> {t2:g} "
                     f"({ADVANCE_AS.format(names[t2])} against {names[t2]})")
            try:
                advanced, missed, _ = advance_document(reference.saves[names[t1]], t2 - t1,
                                                       definitions, None, check)
            except AdvanceRefused as exc:
                failures.append(f"{label}: the advance is refused: {exc.detail}")
                continue
            live = reference.saves[names[t2]]
            failures += [f"{label}: {p}" for p in
                         structure_problems(structure(live), structure(advanced))]
            refused = check(advanced)
            if refused is not None:
                failures.append(f"{label}: the advanced document is refused: "
                                f"{refusal_text(refused)}")
            listed, made = {}, {}
            for entry in missed:
                name = entry["Record"]["effectClass"]
                listed[name] = listed.get(name, 0) + entry["Count"]
            for event in reference.trace.events:
                if event.kind == "tick" and event.time > t1 and not S.same_instant(event.time, t1) \
                        and S.at_or_before(event.time, t2):
                    made[event.effect] = made.get(event.effect, 0) + 1
            if listed != made:
                failures.append(f"{label}: the list holds {listed} execution(s) by effect, "
                                f"live play made {made}")
    return {"scenarios": ran, "comparisons": comparisons, "failures": failures,
            "skipped": skipped, "skipped_instants": skipped_instants}


ADVANCE_AS = "{}-advanced"
ADVANCE_APPLY = "advance-pass-apply-{}"
# A note for a human reader only: the checker finds the pass's entries by name.
ADVANCE_COMMENT = "advance pass (§14.5)"


def advance_pass_scenario(scenario: dict, pairs: list, effects: list) -> tuple:
    """`(rewritten scenario, [(t1, t2, save at t2, advance as)])`: the scenario an
    adapter runs for the pass. At every `t2`, after its save, an `advance` of the save
    at `t1` by `t2 - t1`; an `apply` entry with no `id` gets one, so a reported list
    can name it. Appended to `expect`, each with `report` (it asserts nothing by
    itself): a `saved` check of the live save at `t2` and of the advanced document,
    an `advance` check, a `missed` check, and an `executions` check of every effect
    `until` every instant of the pairs, from which the live executions in
    `(t1, t2]` are counted."""
    rewritten, names = advance_scenario(scenario, pairs)
    used = {step["id"] for step in rewritten["timeline"] if "id" in step}
    timeline, compared = [], []
    for position, step in enumerate(rewritten["timeline"]):
        if "apply" in step and "id" not in step:
            name = ADVANCE_APPLY.format(position + 1)
            if name in used:
                raise CorpusError(f"{scenario['id']}: id {name!r} is the advance pass's own")
            step = {**step, "id": name}
        timeline.append(step)
        for t1, t2 in pairs:
            if step.get("save") == names[t2]:
                name = ADVANCE_AS.format(names[t2])
                timeline.append({"at": t2, "advance": names[t1], "by": t2 - t1, "as": name,
                                 "comment": ADVANCE_COMMENT})
                compared.append((t1, t2, names[t2], name))
    rewritten["timeline"] = timeline
    added = []
    for _, _, live, name in compared:
        added += [{"check": "saved", "save": live, "report": True},
                  {"check": "saved", "save": name, "report": True},
                  {"check": "advance", "as": name, "outcome": "advanced"},
                  {"check": "missed", "as": name, "report": True}]
    for t in sorted(names):
        added += [{"check": "executions", "effect": effect, "until": t, "report": True}
                  for effect in effects]
    rewritten["expect"] = rewritten["expect"] + [dict(e, comment=ADVANCE_COMMENT) for e in added]
    return rewritten, compared


def advance_corpus(scenarios: list, genres: Path) -> dict:
    """The pass over a corpus, as an adapter runs it: `{"runs": [(original,
    rewritten, compared)], "skipped", "skipped_instants"}`."""
    runs, skipped, skipped_instants = [], {}, {}
    for scenario in scenarios:
        pairs, lost, reason = advance_plan(scenario)
        for key, count in lost.items():
            skipped_instants[key] = skipped_instants.get(key, 0) + count
        if reason is not None:
            skipped[reason] = skipped.get(reason, 0) + 1
            continue
        effects = sorted(effect_definitions(scenario, neutral_world(scenario, genres)))
        rewritten, compared = advance_pass_scenario(scenario, pairs, effects)
        problems = persistence_problems(rewritten)
        if problems:
            raise CorpusError(f"{scenario['id']}: the advance pass breaks a writing rule: "
                              f"{problems[0]}")
        runs.append((scenario, rewritten, compared))
    return {"runs": runs, "skipped": skipped, "skipped_instants": skipped_instants}


def write_advance(out: Path, corpus: Path = DEFAULT_CORPUS, genres: Path | None = None) -> int:
    """Write the rewritten scenario of every run of the advance pass to
    `out/<id>.json`: what a runtime's adapter executes for `--results ... --advance`."""
    genres = genres or corpus.parent.parent / "genres"
    out.mkdir(parents=True, exist_ok=True)
    runs = advance_corpus(load_corpus(corpus, genres), genres)["runs"]
    for _, rewritten, _ in runs:
        (out / f"{rewritten['id']}.json").write_text(
            json.dumps(rewritten, indent=2) + "\n", encoding="utf-8")
    return len(runs)


def check_advance_results(results: dict, corpus: Path = DEFAULT_CORPUS,
                          genres: Path | None = None, rel_tol: float = REL_TOL,
                          abs_tol: float = ABS_TOL) -> dict:
    """The advance pass on a runtime's observations of the rewritten scenarios
    (`--advance-corpus`). Every expectation is compared as in the plain run; then,
    for each pair, the advanced document against the live save at `t2` on every
    field but `ADVANCE_UNEQUAL`, the load check of the advanced document, and the
    list against the live executions in `(t1, t2]`, counted from the runtime's own
    `executions` observations at `t2` and `t1`. Nothing here is the reference's run."""
    genres = genres or corpus.parent.parent / "genres"
    plan = advance_corpus(load_corpus(corpus, genres), genres)
    failures, checks, comparisons = [], 0, 0
    unknown = sorted(set(results) - {original["id"] for original, *_ in plan["runs"]}, key=id_order)
    if unknown:
        failures.append(f"results name scenario(s) not in the advance pass {unknown}")
    for original, rewritten, compared in plan["runs"]:
        sid = original["id"]
        observations = results.get(sid)
        if not isinstance(observations, list) or len(observations) != len(rewritten["expect"]):
            failures.append(f"{sid}: results must hold one observation per "
                            f"expectation ({len(rewritten['expect'])})")
            continue
        world = neutral_world(rewritten, genres)
        definitions = effect_definitions(rewritten, world)
        broken = set()
        for number, (expectation, observed) in enumerate(
                zip(rewritten["expect"], observations), start=1):
            checks += 1
            problems = compare(expectation, observed, rel_tol, abs_tol, world["sets"])
            if problems:
                broken.add(number - 1)
            for problem in problems:
                failures.append(f"{sid}: advance pass: expect[{number}] "
                                f"({where_of(expectation)}): {problem}")
        found = {}
        for index, expectation in enumerate(rewritten["expect"]):
            if expectation.get("report") or str(expectation.get(
                    "save", expectation.get("as", ""))).startswith(ADVANCE_PREFIX):
                key = (expectation["check"], expectation.get("save", expectation.get("as")),
                       expectation.get("effect"), expectation.get("until"))
                found[key] = index

        def observed(key):
            index = found[key]
            return None if index in broken else observations[index]

        for t1, t2, live_name, name in compared:
            comparisons += 1
            label = f"{sid}: advance pass {t1:g} -> {t2:g} ({name} against {live_name})"
            live = observed(("saved", live_name, None, None))
            advanced = observed(("saved", name, None, None))
            outcome = observed(("advance", name, None, None))
            listed = observed(("missed", name, None, None))
            if None in (live, advanced, outcome, listed):
                failures.append(f"{label}: not compared: an observation it needs failed above")
                continue
            live, advanced = live["document"], advanced["document"]
            failures += [f"{label}: {p}" for p in structure_problems(
                structure(live), structure(advanced), rel_tol=rel_tol, abs_tol=abs_tol)]
            refused = load_refusal(advanced, world["data_sets"], definitions, world["curves"],
                                   world["abilities"], world.get("late_source"), advance=True)
            if refused is not None:
                failures.append(f"{label}: the advanced document is refused: "
                                f"{refusal_text(refused)}")
            counts, made = {}, {}
            for entry in listed["list"]:
                counts[entry["effect"]] = counts.get(entry["effect"], 0) + entry["count"]
            for effect in definitions:
                before = observed(("executions", None, effect, t1))
                after = observed(("executions", None, effect, t2))
                if before is None or after is None:
                    made = None
                    break
                if after["count"] != before["count"]:
                    made[effect] = after["count"] - before["count"]
            if made is None:
                failures.append(f"{label}: the list is not compared: an `executions` "
                                f"observation it needs failed above")
            elif counts != made:
                failures.append(f"{label}: the list holds {counts} execution(s) by effect, "
                                f"live play made {made}")
    return {"scenarios": len(plan["runs"]), "comparisons": comparisons, "checks": checks,
            "failures": failures, "skipped": plan["skipped"],
            "skipped_instants": plan["skipped_instants"]}


def advance_summary(outcome: dict) -> list:
    """The lines the advance pass prints before its summary: what it skipped."""
    lines = [f"advance pass: {count} scenario(s) skipped: {reason}"
             for reason, count in sorted(outcome["skipped"].items())]
    lines += [f"advance pass: {count} instant(s) skipped: {reason}"
              for reason, count in sorted(outcome["skipped_instants"].items())]
    return lines


def refusal_text(refusal: tuple) -> str:
    """A load refusal `(reason, detail)` as text: `reason (detail)`."""
    reason, detail = refusal
    return f"{reason} ({detail})" if detail else str(reason)


def where_of(expectation: dict) -> str:
    for key in ("at", "after", "before", "until", "id", "as", "save"):
        if key in expectation:
            return f"{expectation['check']} {key}={expectation[key]!r}"
    return expectation["check"]


def run(corpus: Path = DEFAULT_CORPUS, genres: Path | None = None, results=None,
        rel_tol: float = REL_TOL, abs_tol: float = ABS_TOL) -> dict:
    """Run the corpus. Returns `{"scenarios": n, "checks": n, "failures": [...]}`.

    `rel_tol` and `abs_tol` loosen the number comparison for `results` produced by
    a single-precision runtime. The reference implementation is always compared at
    the corpus's own tolerance, so they are refused without `results`.

    Raises CorpusError when the corpus cannot be loaded at all.
    """
    if results is None and (rel_tol, abs_tol) != (REL_TOL, ABS_TOL):
        raise ValueError("a tolerance applies to `results` only: the reference "
                         "implementation is held to the corpus's own")
    genres = genres or corpus.parent.parent / "genres"
    scenarios = load_corpus(corpus, genres)
    failures, checks, hint = [], 0, None
    if results is not None:
        unknown = sorted(set(results) - {s["id"] for s in scenarios}, key=id_order)
        if unknown:
            failures.append(f"results name unknown scenario(s) {unknown}")
    for scenario in scenarios:
        sid = scenario["id"]
        try:
            # The reference is always built, so a scenario the adapter cannot
            # express (an unknown effect, an unmodellable pack field) fails here
            # whichever implementation is being checked. The one exception is a
            # scenario with engine parts: the reference refuses it by name, and
            # only another runtime's observations can be compared.
            reference = None
            if results is None or not engine_parts(scenario):
                reference = Reference(scenario, genres)
            if results is None:
                observations = [reference.observe(e) for e in scenario["expect"]]
            else:
                observations = results.get(sid)
                if not isinstance(observations, list) or \
                        len(observations) != len(scenario["expect"]):
                    if isinstance(observations, list) and \
                            len(observations) > len(scenario["expect"]):
                        hint = ("hint: observations of a rewritten corpus are checked "
                                "with --advance or --round-trip")
                    failures.append(f"{sid}: results must hold one observation per "
                                    f"expectation ({len(scenario['expect'])})")
                    continue
        except CorpusError as exc:
            failures.append(str(exc))
            continue
        sets = reference.world["sets"] if reference else None
        for number, (expectation, observed) in enumerate(
                zip(scenario["expect"], observations), start=1):
            checks += 1
            for problem in compare(expectation, observed, rel_tol, abs_tol, sets, scenario,
                                   genres):
                failures.append(f"{sid}: expect[{number}] ({where_of(expectation)}): "
                                f"{problem}")
    return {"scenarios": len(scenarios), "checks": checks, "failures": failures, "hint": hint}


def tolerance(text: str) -> float:
    """An argparse type: a finite tolerance no tighter than the corpus's own."""
    try:
        value = float(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"{text!r} is not a number") from None
    if not math.isfinite(value) or value < REL_TOL:
        raise argparse.ArgumentTypeError(
            f"{text!r} must be a finite number of at least {REL_TOL:g}, the corpus's "
            "own tolerance")
    return value


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--corpus", type=Path, default=DEFAULT_CORPUS,
                        help="corpus directory (default: conformance/core)")
    parser.add_argument("--genres", type=Path,
                        help="genre packs directory (default: genres/ beside conformance/)")
    parser.add_argument("--results", type=Path,
                        help="observations from another runtime, instead of running "
                             "the reference implementation")
    parser.add_argument("--trace", type=Path, metavar="DIR",
                        help="also write the reference implementation's trace of "
                             "every scenario it runs to DIR/<id>.trace.json")
    parser.add_argument("--traces", type=Path, metavar="DIR",
                        help="compare another runtime's traces (DIR/<id>.trace.json) "
                             "with the reference implementation's, instead of "
                             "checking expectations")
    parser.add_argument("--rel-tol", type=tolerance, default=REL_TOL, metavar="TOL",
                        help="relative tolerance for attribute values and event times "
                             f"in --results (default and minimum: {REL_TOL:g})")
    parser.add_argument("--abs-tol", type=tolerance, default=ABS_TOL, metavar="TOL",
                        help="absolute tolerance for attribute values and event times "
                             f"in --results (default and minimum: {ABS_TOL:g})")
    parser.add_argument("--round-trip", action="store_true",
                        help="the round-trip pass (§14.1): run every eligible scenario "
                             "again with a save and a restore inserted at the instants of "
                             "its state checks, and require the same observations and "
                             "trace; with --results or --traces, check a runtime's run "
                             "of the rewritten scenarios")
    parser.add_argument("--round-trip-corpus", type=Path, metavar="DIR",
                        help="write the rewritten scenario of every run of the round-trip "
                             "pass to DIR/<id>.json, for a runtime's adapter")
    parser.add_argument("--advance", action="store_true",
                        help="the advance pass (§14.5): advance a save of every eligible "
                             "scenario to the instant of a later state check and require "
                             "the save made live there, on every field an advance keeps "
                             "exact; with --results, check a runtime's run of the "
                             "rewritten scenarios")
    parser.add_argument("--advance-corpus", type=Path, metavar="DIR",
                        help="write the rewritten scenario of every run of the advance "
                             "pass to DIR/<id>.json, for a runtime's adapter")
    args = parser.parse_args(argv)
    if args.advance_corpus:
        if args.traces or args.trace or args.round_trip or args.round_trip_corpus or \
                (args.results and not args.advance):
            parser.error("--advance-corpus combines with --advance only")
        try:
            written = write_advance(args.advance_corpus, args.corpus, args.genres)
        except CorpusError as exc:
            for line in str(exc).splitlines():
                print(f"FAIL {line}")
            print("core conformance: FAILED — the corpus could not be loaded")
            return 1
        print(f"wrote {written} advance-pass scenario(s) to {args.advance_corpus}")
        if not args.advance:
            return 0
    if args.advance:
        if args.traces or args.trace or args.round_trip or args.round_trip_corpus:
            parser.error("--advance cannot be combined with --traces, --trace or the "
                         "round-trip pass")
        loosened = (args.rel_tol, args.abs_tol) != (REL_TOL, ABS_TOL)
        if loosened and not args.results:
            parser.error("--rel-tol and --abs-tol apply to --results only: the reference "
                         "implementation is held to the corpus's own tolerance")
        try:
            if args.results:
                results = load_json(args.results)
                if not isinstance(results, dict):
                    raise CorpusError(f"{args.results.name}: expected an object keyed by "
                                      f"scenario id")
                outcome = check_advance_results(results, args.corpus, args.genres,
                                                args.rel_tol, args.abs_tol)
            else:
                outcome = run_advance_pass(args.corpus, args.genres)
        except CorpusError as exc:
            for line in str(exc).splitlines():
                print(f"FAIL {line}")
            print("core conformance: FAILED — the corpus could not be loaded")
            return 1
        for failure in outcome["failures"]:
            print(f"FAIL {failure}")
        for line in advance_summary(outcome):
            print(line)
        status = "FAILED" if outcome["failures"] else "ok"
        skipped = sum(outcome["skipped"].values())
        if args.results:
            mode = "advance, results"
            if loosened:
                mode += f", rel-tol {args.rel_tol:g}, abs-tol {args.abs_tol:g}"
            print(f"core conformance ({mode}): {status} — {outcome['scenarios']} scenarios, "
                  f"{outcome['comparisons']} comparisons, {outcome['checks']} checks, "
                  f"{skipped} scenarios skipped, {len(outcome['failures'])} failure(s)")
            return 1 if outcome["failures"] else 0
        print(f"core conformance (advance, reference): {status} — {outcome['scenarios']} "
              f"scenarios, {outcome['comparisons']} comparisons, {skipped} scenarios skipped, "
              f"{len(outcome['failures'])} failure(s)")
        return 1 if outcome["failures"] else 0
    if args.round_trip_corpus:
        try:
            written = write_round_trip(args.round_trip_corpus, args.corpus, args.genres)
        except CorpusError as exc:
            for line in str(exc).splitlines():
                print(f"FAIL {line}")
            print("core conformance: FAILED — the corpus could not be loaded")
            return 1
        print(f"wrote {written} round-trip scenario(s) to {args.round_trip_corpus}")
        if not args.round_trip:
            return 0
    if args.round_trip and args.trace:
        parser.error("--trace cannot be combined with --round-trip")
    loosened = (args.rel_tol, args.abs_tol) != (REL_TOL, ABS_TOL)
    if loosened and not (args.results or args.traces):
        parser.error("--rel-tol and --abs-tol apply to --results and --traces only: "
                     "the reference implementation is held to the corpus's own tolerance")
    if args.traces and (args.results or args.trace):
        parser.error("--traces is a mode of its own: it cannot be combined with "
                     "--results or --trace")
    if args.traces:
        try:
            if not args.traces.is_dir():
                raise CorpusError(f"trace directory {args.traces} does not exist")
            check = check_round_trip_traces if args.round_trip else check_traces
            outcome = check(args.traces, args.corpus, args.genres, args.rel_tol, args.abs_tol)
        except CorpusError as exc:
            for line in str(exc).splitlines():
                print(f"FAIL {line}")
            print("core conformance: FAILED — the corpus could not be loaded")
            return 1
        for failure in outcome["failures"]:
            print(f"FAIL {failure}")
        mode = "round-trip, traces" if args.round_trip else "traces"
        if args.round_trip:
            for line in round_trip_summary(outcome):
                print(line)
        if loosened:
            mode += f", rel-tol {args.rel_tol:g}, abs-tol {args.abs_tol:g}"
        status = "FAILED" if outcome["failures"] else "ok"
        print(f"core conformance ({mode}): {status} — {outcome['traces']} trace(s) "
              f"compared, {outcome['validated']} validated only, "
              f"{len(outcome['failures'])} failure(s)")
        return 1 if outcome["failures"] else 0
    if args.round_trip:
        try:
            results = load_json(args.results) if args.results else None
            if results is not None and not isinstance(results, dict):
                raise CorpusError(f"{args.results.name}: expected an object keyed by "
                                  f"scenario id")
            outcome = run_round_trip(args.corpus, args.genres, results, args.rel_tol,
                                     args.abs_tol)
        except CorpusError as exc:
            for line in str(exc).splitlines():
                print(f"FAIL {line}")
            print("core conformance: FAILED — the corpus could not be loaded")
            return 1
        for failure in outcome["failures"]:
            print(f"FAIL {failure}")
        for line in round_trip_summary(outcome):
            print(line)
        mode = "round-trip, " + ("results" if args.results else "reference")
        if loosened:
            mode += f", rel-tol {args.rel_tol:g}, abs-tol {args.abs_tol:g}"
        status = "FAILED" if outcome["failures"] else "ok"
        skipped = sum(outcome["skipped"].values())
        print(f"core conformance ({mode}): {status} — {outcome['scenarios']} scenarios, "
              f"{outcome['insertions']} insertions, {outcome['checks']} checks, "
              f"{skipped} scenarios skipped, {len(outcome['failures'])} failure(s)")
        return 1 if outcome["failures"] else 0
    try:
        results = load_json(args.results) if args.results else None
        if results is not None and not isinstance(results, dict):
            raise CorpusError(f"{args.results.name}: expected an object keyed by scenario id")
        outcome = run(args.corpus, args.genres, results, args.rel_tol, args.abs_tol)
        if args.trace:
            written = write_traces(args.trace, args.corpus, args.genres)
            print(f"wrote {written} reference trace(s) to {args.trace}")
    except CorpusError as exc:
        for line in str(exc).splitlines():
            print(f"FAIL {line}")
        print("core conformance: FAILED — the corpus could not be loaded")
        return 1
    for failure in outcome["failures"]:
        print(f"FAIL {failure}")
    if outcome.get("hint"):
        print(outcome["hint"])
    series = {}
    for scenario_id in load_json(args.corpus / "manifest.json")["scenarios"]:
        series[scenario_id[0]] = series.get(scenario_id[0], 0) + 1
    breakdown = " ".join(f"{s}:{series[s]}" for s in SERIES + ENGINE_SERIES if s in series)
    mode = "results" if args.results else "reference"
    if loosened:
        # A result obtained at a looser tolerance says so, on the line a reader quotes.
        mode += f", rel-tol {args.rel_tol:g}, abs-tol {args.abs_tol:g}"
    status = "FAILED" if outcome["failures"] else "ok"
    print(f"core conformance ({mode}): {status} — {outcome['scenarios']} scenarios "
          f"({breakdown}), {outcome['checks']} checks, "
          f"{len(outcome['failures'])} failure(s)")
    return 1 if outcome["failures"] else 0


if __name__ == "__main__":
    sys.exit(main())
