#!/usr/bin/env python3
"""Validate and execute the core behavioural conformance corpus (`conformance/core/`).

Each scenario is one JSON file: a world (attributes and effects on a single
Gameplay Controller, written inline or loaded from a genre pack's real entity
files), a timeline of effect applications, and expectations — Current and Base
Values, tag counts, execution counts, application outcomes, cost affordability.
The format is described in `conformance/core/README.md` and pinned by
`conformance/core/format.schema.json`.

Run from anywhere:

    python scripts/run_core_conformance.py
    python scripts/run_core_conformance.py --results observed.json

Without `--results` the scenarios are executed by the reference implementation,
the simulator bundled with the `ugas-schema-author` skill. With `--results` the
expectations are compared against observations produced by another runtime:
`{scenario_id: [observation, ...]}`, one observation per entry of the scenario's
`expect` list, in order (see "Consuming the corpus" in the README).

Expectations are authored by hand from the specification. This runner never
writes them.

Exit status: 0 when every scenario passes, 1 otherwise. The last line printed is
a one-line summary.
"""
from __future__ import annotations

import argparse
import json
import math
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
REL_TOL = 1e-9
ABS_TOL = 1e-9

# Files of the corpus directory that are not scenarios.
SUPPORT_FILES = frozenset({"README.md", "format.schema.json", "manifest.json"})
SERIES = "CBPXTG"

# The name of the generated effect that holds a controller's `OwnedTags` (§9.7).
OWNED_TAGS_EFFECT = "<OwnedTags>"

# Simulator event kind -> the corpus's vocabulary.
EVENT_NAMES = {
    "apply": "applied", "tick": "executed", "expire": "expired",
    "remove": "removed", "merge": "merged", "queued": "queued",
    "rejected": "rejected",
}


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


def load_corpus(corpus: Path) -> list:
    """Load every scenario, in manifest order. Raises CorpusError listing every
    problem with the file set, the manifest or a scenario's shape."""
    if not corpus.is_dir():
        raise CorpusError(f"corpus directory {corpus} does not exist")
    problems = []
    schema = load_json(corpus / "format.schema.json")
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
    if ids != sorted(set(ids)):
        problems.append("manifest.json: scenario ids must be sorted and unique")

    # The directory must hold exactly the manifest's scenarios and the support
    # files: a deleted scenario, an unlisted one, a `.JSON` / `.json5` / `.yaml`
    # twin and a nested directory are all errors, never silently skipped.
    expected = {f"{i}.json" for i in ids} | SUPPORT_FILES
    present = {p.name for p in corpus.iterdir()}
    for name in sorted(expected - present):
        problems.append(f"{name}: listed in manifest.json (or required) but missing")
    for name in sorted(present - expected):
        kind = "directory" if (corpus / name).is_dir() else "file"
        problems.append(f"{name}: unexpected {kind} — not a scenario listed in "
                        f"manifest.json")

    scenarios = []
    for scenario_id in sorted(set(ids)):
        path = corpus / f"{scenario_id}.json"
        if not path.is_file():
            continue
        try:
            scenario = load_json(path)
        except CorpusError as exc:
            problems.append(str(exc))
            continue
        errors = sorted(validator.iter_errors(scenario), key=lambda e: list(e.absolute_path))
        for error in errors:
            where = "/".join(map(str, error.absolute_path)) or "<root>"
            problems.append(f"{path.name}: {where}: {error.message}")
        if errors:
            continue
        if scenario["id"] != scenario_id:
            problems.append(f"{path.name}: id {scenario['id']!r} does not match the "
                            f"file name")
        elif scenario["series"] != scenario_id[0]:
            problems.append(f"{path.name}: series {scenario['series']!r} does not "
                            f"match the id prefix")
        else:
            scenarios.append(scenario)
    if problems:
        raise CorpusError("\n".join(problems))
    return scenarios


# ------------------------------------------------------------- genre-pack adapter
def schema_kind(document) -> str:
    url = document.get("$schema", "") if isinstance(document, dict) else ""
    return url.rsplit("/", 1)[-1].removesuffix(".json")


def load_pack(genres: Path, name: str) -> dict:
    """Every entity of a pack, as {kind: {Name: document}}."""
    entities = genres / name / "entities"
    if not entities.is_dir():
        raise CorpusError(f"genre pack {name!r}: no directory {entities}")
    index: dict = {}
    for path in sorted(entities.glob("*.yaml")):
        for document in yaml.safe_load_all(path.read_text(encoding="utf-8")):
            if not isinstance(document, dict) or "Name" not in document:
                continue
            bucket = index.setdefault(schema_kind(document), {})
            if document["Name"] in bucket:
                raise CorpusError(f"genre pack {name!r}: two "
                                  f"{schema_kind(document)} entities named "
                                  f"{document['Name']!r}")
            bucket[document["Name"]] = document
    return index


# Effect fields the adapter converts, fields that cannot change the attribute or
# tag state of the one controller a scenario models, and everything else — which
# is refused, so a scenario can never quietly drop behaviour.
CONVERTED_EFFECT_FIELDS = frozenset({
    "Name", "DurationPolicy", "Duration", "Period", "Modifiers", "GrantedTags",
    "ApplicationRequiredTags", "ApplicationBlockedTags", "ExecutionPolicy",
    "MaxInstances", "CapPolicy", "RefreshInstances", "Priority",
    "EffectTags", "BlockEffectsWithTags", "RemoveEffectsWithTags",
})
INERT_EFFECT_FIELDS = frozenset({"$schema", "GameplayCues", "Metadata"})


def scalar_magnitude(magnitude, what: str) -> float:
    if (isinstance(magnitude, dict) and magnitude.get("Type") == "ScalableFloat"
            and set(magnitude) <= {"Type", "Value"} and "Value" in magnitude):
        return float(magnitude["Value"])
    raise CorpusError(f"{what}: only a ScalableFloat with a static Value can be "
                      f"modelled here, got {magnitude!r}")


def neutral_effect(document: dict, where: str) -> dict:
    """A pack effect in the corpus's neutral shape, magnitudes still unresolved."""
    name = document["Name"]
    unsupported = sorted(set(document) - CONVERTED_EFFECT_FIELDS - INERT_EFFECT_FIELDS)
    if unsupported:
        raise CorpusError(f"{where}: effect {name!r} uses {unsupported}, which a "
                          f"core scenario cannot model (an engine seam or a "
                          f"multi-controller feature)")
    effect = {k: document[k] for k in CONVERTED_EFFECT_FIELDS if k in document}
    if "Duration" in effect:
        effect["Duration"] = scalar_magnitude(effect["Duration"], f"{where}: {name} Duration")
    return effect


def pack_world(scenario: dict, genres: Path) -> dict:
    """Build the neutral world of a `pack` scenario from the pack's entity files."""
    spec = scenario["pack"]
    where = f"{scenario['id']}: pack {spec['name']!r}"
    pack = load_pack(genres, spec["name"])
    controller = pack.get("gameplay_controller", {}).get(spec["controller"])
    if controller is None:
        raise CorpusError(f"{where}: no controller named {spec['controller']!r}")

    # Attributes: every attribute of the sets the controller registers, at the
    # set's DefaultBaseValue unless the controller (then the scenario) overrides.
    attributes: dict = {}
    for registration in controller.get("AttributeSets", []):
        attribute_set = pack.get("attribute_set", {}).get(registration["Name"])
        if attribute_set is None:
            raise CorpusError(f"{where}: no attribute set {registration['Name']!r}")
        for attribute in attribute_set["Attributes"]:
            entry = {"Name": attribute["Name"], "BaseValue": attribute["DefaultBaseValue"]}
            if "Clamping" in attribute:
                entry["Clamping"] = dict(attribute["Clamping"])
            attributes[attribute["Name"]] = entry
        for override in registration.get("Attributes", []):
            if override["Name"] not in attributes:
                raise CorpusError(f"{where}: controller sets unknown attribute "
                                  f"{override['Name']!r}")
            if "BaseValue" in override:
                attributes[override["Name"]]["BaseValue"] = override["BaseValue"]
    for name, value in spec.get("base_values", {}).items():
        if name not in attributes:
            raise CorpusError(f"{where}: base_values names unknown attribute {name!r}")
        attributes[name]["BaseValue"] = value

    scope = spec.get("attributes")
    if scope is not None:
        for name in scope:
            if name not in attributes:
                raise CorpusError(f"{where}: attributes names unknown attribute {name!r}")
        attributes = {name: attributes[name] for name in attributes if name in scope}
        for entry in attributes.values():
            for bound in entry.get("Clamping", {}).values():
                if isinstance(bound, str) and bound not in attributes:
                    raise CorpusError(
                        f"{where}: {entry['Name']} is bounded by {bound!r}, which "
                        f"is outside the scenario's attributes")

    startup = []
    if spec.get("startup_effects", True):
        for active in controller.get("StartupEffects", []):
            if set(active) != {"EffectClass"}:
                raise CorpusError(f"{where}: startup effect entry {active!r} carries "
                                  f"more than an EffectClass")
            startup.append(active["EffectClass"])
    used = set(startup) | {step["apply"] for step in scenario["timeline"]}
    used |= {e["cost"] for e in scenario["expect"] if e["check"] == "affordable"}
    effects = []
    for name in sorted(used):
        document = pack.get("gameplay_effect", {}).get(name)
        if document is None:
            raise CorpusError(f"{where}: no effect named {name!r}")
        effects.append(neutral_effect(document, where))

    # Modifiers on attributes outside the scenario's scope are dropped: they
    # cannot reach an in-scope attribute (bounds are closed over the scope above,
    # backing attributes below).
    for effect in effects:
        effect["Modifiers"] = [m for m in effect.get("Modifiers", [])
                               if m["Attribute"] in attributes]
    written = {m["Attribute"] for effect in effects for m in effect["Modifiers"]}
    for effect in effects:
        for modifier in effect["Modifiers"]:
            modifier_where = f"{where}: {effect['Name']} on {modifier['Attribute']}"
            magnitude = modifier["Magnitude"]
            if isinstance(magnitude, dict) and magnitude.get("Type") == "AttributeBased":
                modifier["Magnitude"] = constant_attribute_based(
                    magnitude, attributes, written, modifier_where)
            else:
                modifier["Magnitude"] = scalar_magnitude(magnitude, modifier_where)
    return {
        "attributes": list(attributes.values()),
        "effects": effects,
        "owned_tags": list(controller.get("OwnedTags", [])),
        "startup": startup,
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
    extra = set(magnitude) - {"Type", "BackingAttribute", "Source", "Coefficient",
                              "PreMultiplyAdditive", "PostMultiplyAdditive", "Snapshot"}
    backing = magnitude.get("BackingAttribute")
    if extra or backing not in attributes:
        raise CorpusError(f"{where}: cannot model AttributeBased magnitude "
                          f"{magnitude!r} (backing attribute must be in the "
                          f"scenario's attributes)")
    if backing in written:
        raise CorpusError(f"{where}: backing attribute {backing!r} is modified by "
                          f"an effect of this scenario; a live magnitude is not "
                          f"modelled")
    entry = attributes[backing]
    bounds = entry.get("Clamping", {})
    if any(isinstance(b, str) for b in bounds.values()):
        raise CorpusError(f"{where}: backing attribute {backing!r} has an "
                          f"attribute-referenced bound")
    value = S.apply_bounds(float(entry["BaseValue"]), bounds.get("Min"), bounds.get("Max"))
    return ((value + magnitude.get("PreMultiplyAdditive", 0.0))
            * magnitude.get("Coefficient", 1.0)
            + magnitude.get("PostMultiplyAdditive", 0.0))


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
    }


def simulator_effect(effect: dict, apply_at: float, remove_at=None) -> dict:
    entry = {
        "name": effect["Name"],
        "duration_policy": effect["DurationPolicy"],
        "apply_at": apply_at,
        "modifiers": [
            {"attribute": m["Attribute"], "operation": m["Operation"],
             "value": m["Magnitude"],
             **({"channel": m["Channel"]} if "Channel" in m else {})}
            for m in effect.get("Modifiers", [])
        ],
    }
    if "Duration" in effect:
        entry["duration"] = effect["Duration"]
    if "Period" in effect:
        entry["period"] = effect["Period"]["Period"]
        entry["execute_on_application"] = effect["Period"].get("ExecuteOnApplication", False)
    for neutral, key in (("ExecutionPolicy", "execution_policy"),
                         ("MaxInstances", "max_instances"),
                         ("CapPolicy", "cap_policy"),
                         ("RefreshInstances", "refresh_instances"),
                         ("EffectTags", "effect_tags"),
                         ("BlockEffectsWithTags", "block_effects_with_tags"),
                         ("RemoveEffectsWithTags", "remove_effects_with_tags"),
                         ("GrantedTags", "granted_tags"),
                         ("Priority", "priority"),
                         ("ApplicationRequiredTags", "application_required_tags"),
                         ("ApplicationBlockedTags", "application_blocked_tags")):
        if neutral in effect:
            entry[key] = effect[neutral]
    if remove_at is not None:
        entry["remove_at"] = remove_at
    return entry


def simulator_config(scenario: dict, world: dict) -> tuple:
    """`(config, {timeline id: index of its config entry})`.

    Initialisation comes first, at t = 0 and in this order: the generated effect
    holding the controller's owned tags, then its startup effects in declared
    order. The timeline follows in file order, which is the application order of
    entries that share an instant.
    """
    where = scenario["id"]
    by_name = {}
    for effect in world["effects"]:
        if effect["Name"] in by_name or effect["Name"] == OWNED_TAGS_EFFECT:
            raise CorpusError(f"{where}: duplicate effect name {effect['Name']!r}")
        by_name[effect["Name"]] = effect

    def lookup(name):
        if name not in by_name:
            raise CorpusError(f"{where}: unknown effect {name!r}")
        return by_name[name]

    entries = []
    if world["owned_tags"]:
        entries.append(simulator_effect(
            {"Name": OWNED_TAGS_EFFECT, "DurationPolicy": "Infinite",
             "GrantedTags": world["owned_tags"]}, 0.0))
    for name in world["startup"]:
        entries.append(simulator_effect(lookup(name), 0.0))

    indices = {}
    previous = 0.0
    for step in scenario["timeline"]:
        if step["at"] < previous:
            raise CorpusError(f"{where}: timeline is not in time order at "
                              f"t={step['at']}")
        previous = step["at"]
        if "id" in step:
            if step["id"] in indices:
                raise CorpusError(f"{where}: duplicate timeline id {step['id']!r}")
            indices[step["id"]] = len(entries)
        entries.append(simulator_effect(lookup(step["apply"]), step["at"],
                                        step.get("remove_at")))

    attributes, clamping = {}, {}
    for attribute in world["attributes"]:
        if attribute["Name"] in attributes:
            raise CorpusError(f"{where}: duplicate attribute {attribute['Name']!r}")
        attributes[attribute["Name"]] = attribute["BaseValue"]
        bounds = attribute.get("Clamping", {})
        if bounds:
            clamping[attribute["Name"]] = {k.lower(): v for k, v in bounds.items()}
    config = {"attributes": attributes, "effects": entries}
    if clamping:
        config["clamping"] = clamping
    return config, indices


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
        self.scenario = scenario
        self.world = neutral_world(scenario, genres)
        config, self.indices = simulator_config(scenario, self.world)
        try:
            self.trace = S.run_trace(config, scenario["duration"])
        except S.ConfigError as exc:
            raise CorpusError(f"{scenario['id']}: the reference implementation "
                              f"rejects the scenario: {exc}") from exc
        self.clamping = {a["Name"]: a.get("Clamping", {}) for a in self.world["attributes"]}

    def index(self, timeline_id: str) -> int:
        if timeline_id not in self.indices:
            raise CorpusError(f"{self.scenario['id']}: expectation names unknown "
                              f"timeline id {timeline_id!r}")
        return self.indices[timeline_id]

    def snapshot(self, expectation: dict) -> tuple:
        """`(current, base, explicit tag counts)` at the expectation's moment."""
        trace = self.trace
        if "at" in expectation:
            t = expectation["at"]
            if t > self.scenario["duration"]:
                raise CorpusError(f"{self.scenario['id']}: expectation at t={t} is "
                                  f"past the scenario's duration")
            return trace.values_at(t), trace.base_values_at(t), trace.tag_counts_at(t)
        key = "after" if "after" in expectation else "before"
        index = self.index(expectation[key])
        event = trace.after_application(index)
        if event is None:
            raise CorpusError(f"{self.scenario['id']}: timeline entry "
                              f"{expectation[key]!r} is never reached")
        if key == "before":
            first = next(i for i, e in enumerate(trace.events) if e.application == index)
            if first == 0:
                return dict(trace.initial_attributes), dict(trace.initial_base_values), {}
            event = trace.events[first - 1]
        return event.attributes, event.base_values, event.tags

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
            return observed
        if check == "executions":
            return {"count": self.trace.tick_count(expectation["effect"],
                                                   expectation.get("until"))}
        if check == "application":
            index = self.index(expectation["id"])
            # An application can also remove instances (CapPolicy ReplaceOldest,
            # RemoveEffectsWithTags) and, by ending a sequence's running instance,
            # start a queued one. Its own outcome is the last apply / merge / queue /
            # reject event it produced.
            outcomes = [e for e in self.trace.events if e.application == index
                        and e.kind in ("apply", "merge", "queued", "rejected")]
            if not outcomes:
                raise CorpusError(f"{self.scenario['id']}: timeline entry "
                                  f"{expectation['id']!r} is never reached")
            return {"outcome": EVENT_NAMES[outcomes[-1].kind]}
        if check == "events":
            return {"sequence": [
                {"event": EVENT_NAMES[e.kind], "at": e.time}
                for e in self.trace.events if e.effect == expectation["effect"]
            ]}
        if check == "affordable":
            return {"affordable": self.affordable(expectation["cost"], expectation["at"])}
        raise CorpusError(f"{self.scenario['id']}: unknown check {check!r}")

    def affordable(self, cost_name: str, t: float) -> bool:
        """§8.3 cost check: on a scratch copy, each attribute the Cost effect writes is
        first re-clamped to its bounds as they resolve now (§5.2 step 1), then the
        effect's modifiers are applied in authored order with no clamp after them. The
        cost is affordable when every result is at or above the attribute's resolved
        `Min` (0 when it declares none) and at or below its resolved `Max` (when it
        declares one)."""
        cost = next((e for e in self.world["effects"] if e["Name"] == cost_name), None)
        if cost is None:
            raise CorpusError(f"{self.scenario['id']}: unknown cost effect {cost_name!r}")
        if cost["DurationPolicy"] != "Instant":
            raise CorpusError(f"{self.scenario['id']}: cost effect {cost_name!r} is "
                              f"not Instant (§8.3)")
        current, base = self.trace.values_at(t), self.trace.base_values_at(t)

        def bounds(attribute: str) -> tuple:
            low, high = (self.clamping[attribute].get(key) for key in ("Min", "Max"))
            low = current[low] if isinstance(low, str) else low
            high = current[high] if isinstance(high, str) else high
            if low is not None and high is not None:
                high = max(high, low)  # Min wins over Max (§5.4)
            return low, high

        scratch: dict = {}
        for modifier in cost.get("Modifiers", []):
            attribute = modifier["Attribute"]
            if attribute not in scratch:
                low, high = bounds(attribute)
                value = base[attribute]
                if high is not None:
                    value = min(high, value)
                if low is not None:
                    value = max(low, value)
            else:
                value = scratch[attribute]
            magnitude, operation = modifier["Magnitude"], modifier["Operation"]
            if operation in ("Add", "AddPost"):
                value += magnitude
            elif operation == "Multiply":
                value *= max(0.0, 1.0 + magnitude)
            else:
                value = magnitude
            scratch[attribute] = value
        for attribute, value in scratch.items():
            low, high = bounds(attribute)
            if value < (0.0 if low is None else low):
                return False
            if high is not None and value > high:
                return False
        return True


# -------------------------------------------------------------------- comparison
def numbers_equal(actual, expected) -> bool:
    if isinstance(actual, bool) or not isinstance(actual, (int, float)):
        return False
    return math.isclose(actual, expected, rel_tol=REL_TOL, abs_tol=ABS_TOL)


def compare(expectation: dict, observed) -> list:
    """Differences between one expectation and its observation (empty = pass)."""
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
                    else numbers_equal(have, want)
                if not same:
                    problems.append(f"{key}.{name}: expected {want!r}, got {have!r}")
    elif check == "executions":
        if type(observed.get("count")) is not int or observed["count"] != expectation["count"]:
            problems.append(f"count: expected {expectation['count']!r}, got "
                            f"{observed.get('count')!r}")
    elif check == "application":
        if observed.get("outcome") != expectation["outcome"]:
            problems.append(f"outcome: expected {expectation['outcome']!r}, got "
                            f"{observed.get('outcome')!r}")
    elif check == "events":
        want, got = expectation["sequence"], observed.get("sequence")
        same = isinstance(got, list) and len(got) == len(want) and all(
            isinstance(g, dict) and g.get("event") == w["event"]
            and numbers_equal(g.get("at"), w["at"]) for g, w in zip(got, want))
        if not same:
            problems.append(f"sequence: expected {want!r}, got {got!r}")
    elif check == "affordable":
        if observed.get("affordable") is not expectation["affordable"]:
            problems.append(f"affordable: expected {expectation['affordable']!r}, got "
                            f"{observed.get('affordable')!r}")
    return problems


def where_of(expectation: dict) -> str:
    for key in ("at", "after", "before", "until", "id"):
        if key in expectation:
            return f"{expectation['check']} {key}={expectation[key]!r}"
    return expectation["check"]


def run(corpus: Path = DEFAULT_CORPUS, genres: Path | None = None, results=None) -> dict:
    """Run the corpus. Returns `{"scenarios": n, "checks": n, "failures": [...]}`.

    Raises CorpusError when the corpus cannot be loaded at all.
    """
    genres = genres or corpus.parent.parent / "genres"
    scenarios = load_corpus(corpus)
    failures, checks = [], 0
    if results is not None:
        unknown = sorted(set(results) - {s["id"] for s in scenarios})
        if unknown:
            failures.append(f"results name unknown scenario(s) {unknown}")
    for scenario in scenarios:
        sid = scenario["id"]
        try:
            # The reference is always built, so a scenario the adapter cannot
            # express (an unknown effect, an unmodellable pack field) fails here
            # whichever implementation is being checked.
            reference = Reference(scenario, genres)
            if results is None:
                observations = [reference.observe(e) for e in scenario["expect"]]
            else:
                observations = results.get(sid)
                if not isinstance(observations, list) or \
                        len(observations) != len(scenario["expect"]):
                    failures.append(f"{sid}: results must hold one observation per "
                                    f"expectation ({len(scenario['expect'])})")
                    continue
        except CorpusError as exc:
            failures.append(str(exc))
            continue
        for number, (expectation, observed) in enumerate(
                zip(scenario["expect"], observations), start=1):
            checks += 1
            for problem in compare(expectation, observed):
                failures.append(f"{sid}: expect[{number}] ({where_of(expectation)}): "
                                f"{problem}")
    return {"scenarios": len(scenarios), "checks": checks, "failures": failures}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--corpus", type=Path, default=DEFAULT_CORPUS,
                        help="corpus directory (default: conformance/core)")
    parser.add_argument("--genres", type=Path,
                        help="genre packs directory (default: genres/ beside conformance/)")
    parser.add_argument("--results", type=Path,
                        help="observations from another runtime, instead of running "
                             "the reference implementation")
    args = parser.parse_args(argv)
    try:
        results = load_json(args.results) if args.results else None
        if results is not None and not isinstance(results, dict):
            raise CorpusError(f"{args.results.name}: expected an object keyed by scenario id")
        outcome = run(args.corpus, args.genres, results)
    except CorpusError as exc:
        for line in str(exc).splitlines():
            print(f"FAIL {line}")
        print("core conformance: FAILED — the corpus could not be loaded")
        return 1
    for failure in outcome["failures"]:
        print(f"FAIL {failure}")
    series = {}
    for scenario_id in load_json(args.corpus / "manifest.json")["scenarios"]:
        series[scenario_id[0]] = series.get(scenario_id[0], 0) + 1
    breakdown = " ".join(f"{s}:{series[s]}" for s in SERIES if s in series)
    mode = "results" if args.results else "reference"
    status = "FAILED" if outcome["failures"] else "ok"
    print(f"core conformance ({mode}): {status} — {outcome['scenarios']} scenarios "
          f"({breakdown}), {outcome['checks']} checks, "
          f"{len(outcome['failures'])} failure(s)")
    return 1 if outcome["failures"] else 0


if __name__ == "__main__":
    sys.exit(main())
