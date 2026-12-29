#!/usr/bin/env python3
# GENERATED COPY of scripts/check_example_references.py in the UGAS repository. Do not edit.
# Regenerate: python3 scripts/sync_skill_scripts.py
# Verify:     python3 scripts/sync_skill_scripts.py --check
"""Check that the gameplay examples resolve as a set.

Loads every gameplay entity under a directory (default: schemas/examples) and
asserts each schema-supported cross-entity reference names an entity in that
same directory:

- attribute: min / max names -> attribute (§5.4)
- attribute set: dependencies -> attribute set (§6)
- effect: modifiers[].attribute, and backingAttribute in any magnitude
  (modifier, duration, area.radius) -> attribute (§9), curve in any magnitude
  -> curve (§9.4.2); grantedAbilities[] abilityClass -> ability, inputId ->
  input action; expirationEffects[] -> effect (§9.2)
- ability: cost / cooldown, task params.effectClass and effects[] effect -> effect (§8.5), task
  params.inputId (WaitInputRelease, WaitInputPressed) -> input action (§10.3)
- controller: attributeSets[] name -> attribute set, attributes[].name ->
  attribute, abilities[].abilityClass -> ability, startupEffects[].effectClass
  -> effect, inputId -> input action (§4)
- scene: extends -> scene, startupEffects[].effectClass -> effect, attributeOverrides keys
  -> attribute (§18)
- input: action set actions and mapping bindings[].action -> input action,
  mapping actionSet -> input action set, each mapping bindings[].action -> a member
  of that set's actions, bindings[].modifiers -> input modifier (§11)
- every tag any of them uses -> the tag registry (§7): the ability's tag lists, task
  params *Tag / *Tags, effect grantedTags, applicationRequiredTags, removeEffectsWithTags,
  gameplayCues, area.requireTags / excludeTags and SetByCaller dataTag,
  controller ownedTags, scene startupTags,
  regions[].grantedTags and filter.requireTags / excludeTags, spawnPoints[].tags, input actionTags,
  activationTags and binding requiredTags

A YAML document that writes the same key twice in one mapping is refused, anywhere in it.
The check also reads the tolerated spellings, which the schemas refuse: a root id for
name, attributes as a mapping keyed by name, set and initial in a controller's
attributeSets entry, name in a tag entry (format_spelling rewrites them; form_notes names
them).
Which properties name an Attribute is read from the schemas, not listed here: each
property a schema marks with `$ref: "#/$defs/AttributeReference"` (see
attribute_reference_paths). An attribute reference may be written Set.Attribute (§6.5): the set must be defined and
must declare the attribute, and a reference holds at most one dot.

Also checked: entity names are unique per kind; a controller lists an attribute
under the set that declares it; an ability's cost is Instant and its cooldown is
durational and grants a Cooldown.* tag, and neither lists removeEffectsWithTags
(§8.3); a curve's points are in strictly
ascending in (§9.4.2); no two input mappings share an actionSet and platform, an
absent platform counting as its own value (§11.5); a composite binding of an
Axis2D action sets no forward or backward (§11.5); a Digital or Axis1D binding
names no vector device input in inputs (§11.5); no two curvePoints of an input
modifier share an in (§11.6); a document's kind, else its $schema, names one of the
entity schemas; and every directory argument exists.

The checker assumes schema-valid input: run it after schema validation. A document
that is not schema-valid is read as far as it goes, and a reference in a key the
checker does not know (an old PascalCase name, say) goes unchecked. A typed document
that has none of its type's root properties is reported as a note, which does not fail
the run.

Not checked, because UGAS defines no named entity for them: calculatorClass,
and task params that name engine assets (montageToPlay, projectileClass).

Schema validation cannot catch these: each file is valid on its own. Consumers
vendor the examples as one set, so a dangling name is a broken example.

Run from the repo root: check_example_references.py [DIR ...]
(schema-valid input assumed: validate the documents first)
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import yaml


class DuplicateKeyError(yaml.YAMLError):
    """A YAML mapping writes the same key twice. The message names the key and its second line."""


class UniqueKeyLoader(yaml.SafeLoader):
    """The safe YAML loader, except that a mapping that writes the same key twice is an error,
    not its last value. The loader every YAML reading of these scripts uses."""

    def construct_mapping(self, node, deep=False):
        if isinstance(node, yaml.MappingNode):
            seen = set()
            for key_node, _ in node.value:
                if key_node.tag == "tag:yaml.org,2002:merge":
                    continue
                key = self.construct_object(key_node, deep=True)
                try:
                    repeated = key in seen
                    seen.add(key)
                except TypeError:  # an unhashable key: the base constructor reports it
                    continue
                if repeated:
                    raise DuplicateKeyError(f"key {key!r} is written twice (line {key_node.start_mark.line + 1})")
        return super().construct_mapping(node, deep=deep)


def load_yaml_all(text: str) -> list:
    """Every document of a YAML text, refusing a key written twice in one mapping."""
    return list(yaml.load_all(text, Loader=UniqueKeyLoader))

ROOT = Path(__file__).resolve().parent.parent

ABILITY_TAG_FIELDS = (
    "abilityTags",
    "blockAbilitiesWithTags",
    "cancelAbilitiesWithTags",
    "activationRequiredTags",
    "activationBlockedTags",
    "activationOwnedTags",
)
EFFECT_TAG_FIELDS = (
    "grantedTags",
    "effectTags",
    "applicationRequiredTags",
    "applicationBlockedTags",
    "removeEffectsWithTags",
    "gameplayCues",
)
# The device inputs that report a vector, marked (2D) in §11.4; check_device_inputs.py
# keeps this list equal to that table.
VECTOR_INPUTS = ("Mouse.Axis", "Gamepad.LeftStick", "Gamepad.RightStick", "XR.LeftStick", "XR.RightStick")

# Every $schema basename the checker knows how to read: the 11 entity schemas and the
# 2 save documents (§14), which a runtime writes and which no rule here reads yet.
KNOWN_SCHEMAS = (
    "attribute_set",
    "gameplay_effect",
    "gameplay_ability",
    "gameplay_tag",
    "gameplay_controller",
    "scene",
    "input_action",
    "input_action_set",
    "input_mapping",
    "input_modifier",
    "curve",
    "gc_snapshot",
    "world_save",
)
# Entity kinds whose Name must be unique within a set, in report order.
NAMED_SCHEMAS = (
    ("attribute set", "attribute_set"),
    ("effect", "gameplay_effect"),
    ("ability", "gameplay_ability"),
    ("controller", "gameplay_controller"),
    ("scene", "scene"),
    ("input action", "input_action"),
    ("input action set", "input_action_set"),
    ("input modifier", "input_modifier"),
    ("curve", "curve"),
)


# Where each authored type names an Attribute. A schema marks every such property with
# `$ref: "#/$defs/AttributeReference"` (a map whose keys are attribute names marks its
# `propertyNames`), and `attribute_reference_paths` reads those marks, so a new field that
# names an attribute is checked once its schema marks it. A path step is a property name,
# "[]" for each item of a list, "{}" for each value of a map and "{key}" for each key.
# The save documents mark theirs too, but no rule here reads a save (§14).
# This table is what `attribute_reference_paths(schemas/)` returns; it is used when the
# script runs without the repo's schemas (as a skill's copy does), and
# test_check_example_references.py keeps it equal to the schemas.
ATTRIBUTE_REFERENCE = "#/$defs/AttributeReference"
AUTHORED_ATTRIBUTE_REFERENCES = {
    "attribute_set": (("attributes", "[]", "min"), ("attributes", "[]", "max")),
    "gameplay_effect": (
        ("duration", "backingAttribute"),
        ("modifiers", "[]", "attribute"),
        ("modifiers", "[]", "magnitude", "backingAttribute"),
        ("area", "radius", "backingAttribute"),
    ),
    "gameplay_controller": (("attributeSets", "[]", "attributes", "[]", "name"),),
    "scene": (("placements", "[]", "attributeOverrides", "{key}"),),
}
SAVE_SCHEMAS = ("gc_snapshot", "world_save")


def attribute_reference_paths(schemas_dir: Path) -> dict:
    """{schema type: (path, ...)} for every authored type whose schema marks a property that
    names an Attribute, paths in the schema's property order."""
    found: dict = {}
    for path in sorted(schemas_dir.glob("*.json")):
        if path.stem in SAVE_SCHEMAS:
            continue
        schema = json.loads(path.read_text(encoding="utf-8"))
        out: list = []

        def walk(node, at: tuple, seen: frozenset) -> None:
            if not isinstance(node, dict):
                return
            ref = node.get("$ref")
            if ref == ATTRIBUTE_REFERENCE:
                if at not in out:
                    out.append(at)
                return
            if isinstance(ref, str) and ref.startswith("#/") and ref not in seen:
                target = schema
                for key in ref[2:].split("/"):
                    target = mapping(target).get(key)
                walk(target, at, seen | {ref})
            for key, sub in mapping(node.get("properties")).items():
                walk(sub, at + (key,), seen)
            walk(node.get("items"), at + ("[]",), seen)
            if mapping(node.get("propertyNames")).get("$ref") == ATTRIBUTE_REFERENCE and at + ("{key}",) not in out:
                out.append(at + ("{key}",))
            walk(node.get("additionalProperties"), at + ("{}",), seen)
            for key in ("oneOf", "anyOf", "allOf"):
                for sub in items(node.get(key)):
                    walk(sub, at, seen)
            for key in ("if", "then", "else"):
                walk(node.get(key), at, seen)

        walk(schema, (), frozenset())
        if out:
            found[path.stem] = tuple(out)
    return found


def attribute_references() -> dict:
    """The paths the repo's schemas mark, or the embedded table when they are not there."""
    schemas_dir = ROOT / "schemas"
    if (schemas_dir / "gameplay_effect.json").is_file():
        return attribute_reference_paths(schemas_dir)
    return AUTHORED_ATTRIBUTE_REFERENCES


# The kind of each document type: a document is typed by its kind, else by its $schema.
KINDS = {
    "AttributeSet": "attribute_set",
    "GameplayEffect": "gameplay_effect",
    "GameplayAbility": "gameplay_ability",
    "TagRegistry": "gameplay_tag",
    "GameplayController": "gameplay_controller",
    "Scene": "scene",
    "InputAction": "input_action",
    "InputActionSet": "input_action_set",
    "InputMapping": "input_mapping",
    "InputModifier": "input_modifier",
    "Curve": "curve",
    "GCSnapshot": "gc_snapshot",
    "WorldSave": "world_save",
    # Short kind values (§1.3).
    "Effect": "gameplay_effect",
    "Ability": "gameplay_ability",
    "Controller": "gameplay_controller",
}

# The root properties of each type ($schema and kind aside), from schemas/. A typed
# document with none of them is likely not in this format (an old PascalCase document, say).
ROOT_PROPERTIES = {
    "attribute_set": ("name", "description", "dependencies", "attributes", "metadata"),
    "gameplay_effect": (
        "name", "description", "durationPolicy", "duration", "period", "executionPolicy", "maxInstances",
        "overflowPolicy", "priority", "modifiers", "executions", "grantedTags", "effectTags",
        "applicationRequiredTags", "applicationBlockedTags", "removeEffectsWithTags",
        "expirationEffects", "grantedAbilities", "gameplayCues", "area", "metadata",
    ),
    "gameplay_ability": (
        "name", "description", "abilityTags", "blockAbilitiesWithTags", "cancelAbilitiesWithTags",
        "activationRequiredTags", "activationBlockedTags", "activationOwnedTags", "cost",
        "cooldown", "instancing", "maxRange", "target", "asyncValidation", "tasks", "effects", "metadata",
    ),
    "gameplay_tag": ("name", "description", "tags"),
    "gameplay_controller": (
        "name", "description", "ownerActor", "avatarActor", "attributeSets", "abilities", "startupEffects",
        "ownedTags", "team", "replicationMode", "metadata",
    ),
    "scene": ("name", "extends", "placements", "regions", "spawnPoints", "metadata"),
    "input_action": (
        "name", "valueType", "triggerBehavior", "tapThreshold", "doubleTapWindow",
        "consumeInput", "tags", "metadata",
    ),
    "input_action_set": (
        "name", "actions", "priority", "activationTags", "exclusive", "inputBuffer", "metadata",
    ),
    "input_mapping": ("actionSet", "platform", "bindings", "metadata"),
    "input_modifier": ("name", "type", "params", "userConfigurable", "metadata"),
    "curve": ("name", "points", "metadata"),
    "gc_snapshot": (
        "version", "ownerActorId", "captureTimestamp", "attributeSets", "activeEffects",
        "lastEffectHandle", "lastGrantHandle", "grantedAbilities", "regions", "stream",
    ),
    "world_save": (
        "version", "contentVersion", "captureTimestamp", "scene", "time", "instances", "extensions",
    ),
}


def schema_type(doc: dict) -> str | None:
    """The document's type: its kind decides, else the basename its $schema names.

    An unknown kind is kept as "kind:<value>", so the check reports it."""
    if "kind" in doc:
        kind = doc["kind"]
        return KINDS.get(kind, f"kind:{kind}") if isinstance(kind, str) else f"kind:{kind}"
    ref = doc.get("$schema")
    return ref.rsplit("/", 1)[-1].removesuffix(".json") if isinstance(ref, str) else None


def load(directory: Path, errors: list[str] | None = None):
    """Return {type: [(source, doc), ...]} for every document under directory.

    A YAML file that writes a key twice in one mapping is left out and reported in `errors`,
    as "<file>: key 'K' is written twice (line N)"; without `errors` it raises."""
    entities: dict[str, list[tuple[str, dict]]] = {}
    for path in sorted(directory.rglob("*")):
        if path.suffix.lower() not in {".yaml", ".yml", ".json"}:
            continue
        # Same skips as validate_schema_examples.py: pack metadata and the
        # generated manifest are not schema-bearing entities.
        if path.name in {"pack.yaml", "index.json"}:
            continue
        text = path.read_text(encoding="utf-8")
        rel = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path
        try:
            docs = [json.loads(text)] if path.suffix.lower() == ".json" else load_yaml_all(text)
        except DuplicateKeyError as exc:
            if errors is None:
                raise DuplicateKeyError(f"{rel}: {exc}") from None
            errors.append(f"{rel}: {exc}")
            continue
        for doc in docs:
            if isinstance(doc, dict):
                entities.setdefault(schema_type(doc), []).append((str(rel), doc))
    return entities


def root_name(doc: dict):
    """A document's name: its root `name`, or `id`, a tolerated spelling of it (§1.3)."""
    return doc["name"] if "name" in doc else doc.get("id")


def items(value) -> list:
    return value if isinstance(value, list) else []


def mapping(value) -> dict:
    return value if isinstance(value, dict) else {}


def entries(value, key: str) -> list:
    """A list whose entries may be a string, the short form of {key: <string>} (§4.6, §7)."""
    return [{key: e} if isinstance(e, str) else e for e in items(value)]


def members(aset: dict) -> list:
    """An attribute set's attributes: its list, or its mapping as that list, each value
    named by its key (§6.5)."""
    value = aset.get("attributes")
    if isinstance(value, dict):
        return [{**mapping(v), "name": k} for k, v in value.items()]
    return items(value)


def tag_of(entry):
    """A tag entry's tag: `tag`, or `name`, a tolerated spelling of it (§7)."""
    return entry.get("tag") if "tag" in mapping(entry) else mapping(entry).get("name")


def set_entry(entry: dict) -> tuple:
    """A controller's attributeSets entry as (set name, [(attribute name, field)]): `set` is
    a tolerated spelling of `name`, and `initial` the short form of `attributes` (§4.6)."""
    entry = mapping(entry)
    name = entry.get("name") if "name" in entry else entry.get("set")
    listed = [(mapping(a).get("name"), "attributeSets.attributes.name") for a in items(entry.get("attributes"))]
    listed += [(k, "attributeSets.initial") for k in mapping(entry.get("initial"))]
    return name, listed


def references_at(doc, paths, kind: str) -> list:
    """[(field, name)] for every string a document writes at one of `paths`, in document order.

    The field is the dotted path without its list and map steps (`modifiers.magnitude.backingAttribute`),
    except that an attribute's own bound is named after the attribute (`Health.min`). A list step
    also walks a mapping's values: the tolerated spelling of an attribute set's attributes (§6.5)."""
    trie: dict = {}
    for path in paths:
        node = trie
        for step in path:
            node = node.setdefault(step, {})
    found: list = []

    def walk(value, node: dict, field: tuple) -> None:
        for step, sub in node.items():
            if step == "{key}":
                found.extend((".".join(field), k) for k in mapping(value) if isinstance(k, str))
            elif step in ("[]", "{}"):
                pairs = value.items() if isinstance(value, dict) else ((None, v) for v in items(value))
                if step == "{}" and not isinstance(value, dict):
                    continue
                for key, entry in pairs:
                    here = field
                    if kind == "attribute_set" and field == ("attributes",):
                        name = mapping(entry).get("name", key)
                        here = (str(name),)
                    walk(entry, sub, here)
            elif isinstance(value, dict) and step in value:
                if sub:
                    walk(value[step], sub, field + (step,))
                elif isinstance(value[step], str):
                    found.append((".".join(field + (step,)), value[step]))

    walk(doc, trie, ())
    return found


def check(directory: Path) -> list[str]:
    errors: list[str] = []
    entities = load(directory, errors)
    return errors + check_entities(entities, directory.name)


def check_entities(entities: dict, scope: str) -> list[str]:
    """Check a set that is already loaded: {schema type: [(source, document), ...]}.

    `scope` names the set in the messages, as a directory name does for `check`.
    """
    # An Attribute exists only as a member of an Attribute Set (§6.2).
    attributes = [
        (src, a)
        for src, aset in entities.get("attribute_set", [])
        for a in members(aset)
    ]

    def names(kind: str) -> set:
        return {root_name(e) for _, e in entities.get(kind, [])}

    known = {
        "attribute": {a.get("name") for _, a in attributes},
        "attribute set": names("attribute_set"),
        "effect": names("gameplay_effect"),
        "ability": names("gameplay_ability"),
        "controller": names("gameplay_controller"),
        "scene": names("scene"),
        "input action": names("input_action"),
        "input action set": names("input_action_set"),
        "input modifier": names("input_modifier"),
        "curve": names("curve"),
    }
    registered = {
        tag_of(t)
        for _, reg in entities.get("gameplay_tag", [])
        for t in entries(reg.get("tags"), "tag")
    }

    errors: list[str] = []
    tag_uses: list[tuple[str, str, str]] = []

    # A document whose kind or $schema names none of the entity schemas would otherwise be
    # skipped silently, and every reference in it would go unchecked.
    for kind in entities:
        if kind not in KNOWN_SCHEMAS:
            for src, _ in entities[kind]:
                if isinstance(kind, str) and kind.startswith("kind:"):
                    errors.append(f"{src}: kind '{kind[5:]}' is not a UGAS document kind")
                else:
                    errors.append(f"{src}: $schema '{kind}' is not a UGAS entity schema")

    # Names are how entities refer to each other, so a duplicate makes a reference ambiguous.
    def duplicates(label: str, sources: list[tuple[str, object]]) -> None:
        seen: dict[object, str] = {}
        for src, name in sources:
            if name is None:
                continue
            if name in seen:
                errors.append(f"{src}: {label} '{name}' is already defined in {seen[name]}")
            else:
                seen[name] = src

    duplicates("attribute", [(src, a.get("name")) for src, a in attributes])
    for label, kind in NAMED_SCHEMAS:
        duplicates(label, [(src, root_name(e)) for src, e in entities.get(kind, [])])
    duplicates("tag", [
        (src, tag_of(t))
        for src, reg in entities.get("gameplay_tag", [])
        for t in entries(reg.get("tags"), "tag")
    ])

    def expect(src: str, field: str, name, kind: str) -> None:
        if name not in known[kind]:
            errors.append(f"{src}: {field} '{name}' names no {kind} in {scope}/")

    def expect_all(src: str, field: str, values, kind: str) -> None:
        for name in items(values):
            expect(src, field, name, kind)

    set_attributes = {
        root_name(aset): {a.get("name") for a in members(aset)}
        for _, aset in entities.get("attribute_set", [])
    }

    def attribute(src: str, field: str, name):
        """Check an attribute reference, bare or Set.Attribute (§6.5); return the bare name."""
        if not isinstance(name, str) or "." not in name:
            expect(src, field, name, "attribute")
            return name
        if name.count(".") > 1:
            errors.append(f"{src}: {field} '{name}' has more than one dot: write Attribute or Set.Attribute")
            return name
        set_name, bare = name.split(".")
        if set_name not in set_attributes:
            errors.append(f"{src}: {field} '{name}' names set '{set_name}', which is not defined in {scope}/")
        elif bare not in set_attributes[set_name]:
            owners = sorted(s for s, members in set_attributes.items() if bare in members and isinstance(s, str))
            where = f" (it is declared in '{owners[0]}')" if owners else ""
            errors.append(f"{src}: {field} '{name}': attribute '{bare}' is not declared in set '{set_name}'{where}")
        else:
            expect(src, field, bare, "attribute")
        return bare

    def bare_name(name):
        """The attribute an attribute reference names, without reporting anything."""
        return name.split(".", 1)[1] if isinstance(name, str) and name.count(".") == 1 else name

    # Every property a schema marks as naming an Attribute (see attribute_reference_paths).
    reference_paths = attribute_references()

    def attribute_refs(src: str, kind: str, doc) -> None:
        for field, name in references_at(doc, reference_paths.get(kind, ()), kind):
            attribute(src, field, name)

    def tags(src: str, field: str, values) -> None:
        for tag in items(values):
            tag_uses.append((src, field, tag))

    def magnitude(src: str, field: str, mag) -> None:
        mag = mapping(mag)
        if mag.get("curve") is not None:
            expect(src, f"{field}.curve", mag["curve"], "curve")
        if mag.get("dataTag") is not None:
            tags(src, f"{field}.dataTag", [mag["dataTag"]])

    def grants(src: str, field: str, values) -> None:
        for grant in items(values):
            expect(src, f"{field}.abilityClass", grant.get("abilityClass"), "ability")
            if grant.get("inputId") is not None:
                expect(src, f"{field}.inputId", grant["inputId"], "input action")

    for src, aset in entities.get("attribute_set", []):
        attribute_refs(src, "attribute_set", aset)
        expect_all(src, "dependencies", aset.get("dependencies"), "attribute set")

    # §9.4.2: a curve is read by the In of its points, so they are in strictly ascending In.
    for src, curve in entities.get("curve", []):
        xs = [mapping(point).get("in") for point in items(curve.get("points"))]
        xs = [x for x in xs if isinstance(x, (int, float)) and not isinstance(x, bool)]
        if any(b <= a for a, b in zip(xs, xs[1:])):
            errors.append(f"{src}: curve '{root_name(curve)}' has points that are not in strictly ascending in (§9.4.2)")

    # §11.6: a Custom response curve is read by the In of its points, so no two share one.
    for src, mod in entities.get("input_modifier", []):
        xs = [mapping(point).get("in") for point in items(mapping(mod.get("params")).get("curvePoints"))]
        xs = [x for x in xs if isinstance(x, (int, float)) and not isinstance(x, bool)]
        if len(set(xs)) < len(xs):
            errors.append(f"{src}: input modifier '{root_name(mod)}' has curvePoints with a repeated in (§11.6)")

    for src, effect in entities.get("gameplay_effect", []):
        attribute_refs(src, "gameplay_effect", effect)
        magnitude(src, "duration", effect.get("duration"))
        for mod in items(effect.get("modifiers")):
            magnitude(src, "modifiers.magnitude", mod.get("magnitude"))
        grants(src, "grantedAbilities", effect.get("grantedAbilities"))
        expect_all(src, "expirationEffects", effect.get("expirationEffects"), "effect")
        for field in EFFECT_TAG_FIELDS:
            tags(src, field, effect.get(field))
        area = mapping(effect.get("area"))
        magnitude(src, "area.radius", area.get("radius"))
        tags(src, "area.requireTags", area.get("requireTags"))
        tags(src, "area.excludeTags", area.get("excludeTags"))

    effects_by_name = {root_name(e): e for _, e in entities.get("gameplay_effect", [])}

    def policy(effect: dict):
        """The effect's durationPolicy; absent, HasDuration with a duration, else Instant (§9.2).
        A duration group {policy, seconds} holds the policy, or only the duration."""
        if "durationPolicy" in effect:
            return effect["durationPolicy"]
        group = effect.get("duration")
        if isinstance(group, dict) and "type" not in group and "policy" in group:
            return group["policy"]
        return "HasDuration" if "duration" in effect else "Instant"

    def task_refs(src: str, task_list) -> None:
        for task in items(task_list):
            for key, value in mapping(mapping(task).get("params")).items():
                if key == "effectClass":
                    expect(src, "tasks.params.effectClass", value, "effect")
                elif key == "inputId":
                    expect(src, "tasks.params.inputId", value, "input action")
                elif key == "tasks":
                    task_refs(src, value)  # WaitAny children (§10.8)
                elif (key == "tag" or key.endswith("Tag")) and isinstance(value, str):
                    tags(src, f"tasks.params.{key}", [value])
                elif key == "tags" or key.endswith("Tags"):
                    tags(src, f"tasks.params.{key}", value)

    for src, ability in entities.get("gameplay_ability", []):
        for field in ("cost", "cooldown"):
            if ability.get(field) is not None:
                expect(src, field, ability[field], "effect")
        # §8.3: a Cost effect is Instant; a Cooldown effect is durational and grants a
        # Cooldown.* tag, because that tag is the cooldown check.
        cost = effects_by_name.get(ability.get("cost")) if ability.get("cost") is not None else None
        if cost is not None and policy(cost) != "Instant":
            errors.append(f"{src}: cost '{ability['cost']}' must be an Instant effect (§8.3)")
        cooldown = effects_by_name.get(ability.get("cooldown")) if ability.get("cooldown") is not None else None
        if cooldown is not None:
            if policy(cooldown) == "Instant":
                errors.append(f"{src}: cooldown '{ability['cooldown']}' must be a durational effect (§8.3)")
            if not any(isinstance(t, str) and t.startswith("Cooldown.") for t in items(cooldown.get("grantedTags"))):
                errors.append(f"{src}: cooldown '{ability['cooldown']}' grants no Cooldown.* tag (§8.3)")
        # §8.3: a Commit cannot stage the removals an application makes (§9.1).
        for field, effect in (("cost", cost), ("cooldown", cooldown)):
            if effect is not None and effect.get("removeEffectsWithTags"):
                errors.append(f"{src}: {field} '{ability[field]}' lists removeEffectsWithTags (§8.3)")
        for field in ABILITY_TAG_FIELDS:
            tags(src, field, ability.get(field))
        task_refs(src, ability.get("tasks"))
        # The effects list is the short form of ApplyEffectTo* tasks (§8, §10.8).
        for entry in entries(ability.get("effects"), "effect"):
            expect(src, "effects.effect", mapping(entry).get("effect"), "effect")

    # What each controller registers: every attribute of every set it names.
    controller_attributes: dict = {}
    for src, gc in entities.get("gameplay_controller", []):
        registered_here = controller_attributes.setdefault(root_name(gc), set())
        attribute_refs(src, "gameplay_controller", gc)
        for aset in entries(gc.get("attributeSets"), "name"):
            set_name, listed = set_entry(aset)
            if set_name is None:
                errors.append(f"{src}: an attributeSets entry writes neither name nor set: it names no attribute set")
                continue
            registered_here |= set_attributes.get(set_name, set())
            expect(src, "attributeSets.name", set_name, "attribute set")
            for written, field in listed:
                # A listed attribute is checked above with every reference its schema marks;
                # `initial`, a tolerated spelling, is not in the schema.
                attr_name = attribute(src, field, written) if field == "attributeSets.initial" else bare_name(written)
                # An attribute listed under a set must be declared by that set, not merely exist.
                declared = set_attributes.get(set_name)
                if declared is not None and attr_name in known["attribute"] and attr_name not in declared:
                    errors.append(f"{src}: {field} '{written}' is not in attribute set '{set_name}'")
        grants(src, "abilities", entries(gc.get("abilities"), "abilityClass"))
        for startup in entries(gc.get("startupEffects"), "effectClass"):
            expect(src, "startupEffects.effectClass", startup.get("effectClass"), "effect")
        tags(src, "ownedTags", gc.get("ownedTags"))

    for src, scene in entities.get("scene", []):
        attribute_refs(src, "scene", scene)
        expect_all(src, "extends", scene.get("extends"), "scene")
        for placement in items(scene.get("placements")):
            expect(src, "placements.controller", placement.get("controller"), "controller")
            tags(src, "placements.startupTags", placement.get("startupTags"))
            for startup in entries(placement.get("startupEffects"), "effectClass"):
                expect(src, "placements.startupEffects.effectClass", startup.get("effectClass"), "effect")
            controller = placement.get("controller")
            for written in mapping(placement.get("attributeOverrides")):
                name = bare_name(written)
                # An override sets a Base Value the instance has (§18.2); it cannot add one.
                held = controller_attributes.get(controller)
                if held is not None and name in known["attribute"] and name not in held:
                    errors.append(
                        f"{src}: placements.attributeOverrides '{name}' is not registered by "
                        f"controller '{controller}' (§18.2)"
                    )
        for region in items(scene.get("regions")):
            expect_all(src, "regions.appliedEffects", region.get("appliedEffects"), "effect")
            tags(src, "regions.grantedTags", region.get("grantedTags"))
            region_filter = mapping(region.get("filter"))
            tags(src, "regions.filter.requireTags", region_filter.get("requireTags"))
            tags(src, "regions.filter.excludeTags", region_filter.get("excludeTags"))
        for spawn in items(scene.get("spawnPoints")):
            tags(src, "spawnPoints.tags", spawn.get("tags"))

    for src, action in entities.get("input_action", []):
        tags(src, "tags.actionTags", mapping(action.get("tags")).get("actionTags"))

    for src, aset in entities.get("input_action_set", []):
        expect_all(src, "actions", aset.get("actions"), "input action")
        activation = mapping(aset.get("activationTags"))
        tags(src, "activationTags.requiredTags", activation.get("requiredTags"))
        tags(src, "activationTags.blockedTags", activation.get("blockedTags"))

    set_actions = {
        root_name(aset): set(items(aset.get("actions")))
        for _, aset in entities.get("input_action_set", [])
    }
    action_types = {root_name(a): a.get("valueType") for _, a in entities.get("input_action", [])}
    for src, imap in entities.get("input_mapping", []):
        set_name = imap.get("actionSet")
        expect(src, "actionSet", set_name, "input action set")
        for binding in items(imap.get("bindings")):
            action = binding.get("action")
            expect(src, "bindings.action", action, "input action")
            # A mapping binds within its Action Set (§11.5), so the action must be a member.
            if set_name in set_actions and action not in set_actions[set_name]:
                errors.append(f"{src}: bindings.action '{action}' is not in action set '{set_name}'")
            expect_all(src, "bindings.modifiers", binding.get("modifiers"), "input modifier")
            tags(src, "bindings.tags.requiredTags", mapping(binding.get("tags")).get("requiredTags"))
            # §11.5: Forward and Backward compose Z, which an Axis2D action does not have.
            if action_types.get(action) == "Axis2D":
                for slot in ("forward", "backward"):
                    if slot in mapping(binding.get("compositeInputs")):
                        errors.append(f"{src}: bindings.compositeInputs.{slot} is set for Axis2D action '{action}' (§11.5)")
            # §11.5: a Digital or Axis1D binding takes one-component inputs; it does not read a vector's length.
            if action_types.get(action) in ("Digital", "Axis1D"):
                for entry in items(binding.get("inputs")):
                    name = mapping(entry).get("input")
                    if name in VECTOR_INPUTS:
                        errors.append(f"{src}: bindings.inputs names vector input '{name}' for {action_types.get(action)} action '{action}' (§11.5)")

    # §11.5: at most one mapping per pair of actionSet and Platform, an absent Platform
    # counting as its own value; a runtime refuses every mapping of a repeated pair.
    pairs: dict[tuple[str, str | None], list[str]] = {}
    for src, imap in entities.get("input_mapping", []):
        set_name, platform = imap.get("actionSet"), imap.get("platform")
        if isinstance(set_name, str) and (platform is None or isinstance(platform, str)):
            pairs.setdefault((set_name, platform), []).append(src)
    for (set_name, platform), sources in pairs.items():
        if len(sources) > 1:
            where = f"platform '{platform}'" if platform is not None else "no platform"
            for src in sources:
                errors.append(f"{src}: input mapping for action set '{set_name}' and {where} is repeated (§11.5)")

    if tag_uses and not registered:
        errors.append(f"{scope}/: tags are used but there is no tag registry (a gameplay_tag document) to declare them")
    elif registered:
        for src, field, tag in tag_uses:
            # A parent of a registered tag is implicitly registered (§7 hierarchy).
            if tag not in registered and not any(r.startswith(f"{tag}.") for r in registered):
                errors.append(f"{src}: {field} tag '{tag}' is not in the tag registry")
    return errors


def notes(entities: dict) -> list[str]:
    """Notes, not errors: each typed document that has none of its type's root properties.

    The checker assumes schema-valid input; such a document (an old PascalCase one, say)
    would otherwise pass with none of its references checked."""
    found: list[str] = []
    for kind, docs in entities.items():
        props = ROOT_PROPERTIES.get(kind)
        if props is None:
            continue
        for src, doc in docs:
            if not any(p in doc for p in props):
                found.append(
                    f"{src}: none of the root properties of {kind} (is it schema-valid?); its references are not checked"
                )
    for src, doc in entities.get("gameplay_effect", []):
        for modifier in items(doc.get("modifiers")):
            note = multiply_note(mapping(modifier))
            if note:
                found.append(f"{src}: {root_name(doc)}: Multiply on {mapping(modifier).get('attribute')} {note}")
    return found


# Tolerated spellings: keys and values the format refuses and the tools read, because authors
# guess them. Each one gets a note that names the format's spelling; the forms the format teaches get none.
# packages/spec/src/references.ts (formNotes) writes the same notes in the same words.
ROOT_ID_TYPES = frozenset({
    "attribute_set", "curve", "gameplay_ability", "gameplay_controller", "gameplay_effect",
    "gameplay_tag", "input_action", "input_action_set", "input_modifier", "scene",
})
BASE_VALUE_SPELLINGS = ("default", "base", "initial")
LOWER_OPERATIONS = {"add": "Add", "addPost": "AddPost", "multiply": "Multiply", "override": "Override"}


def form_notes(entities: dict) -> list[str]:
    """One note per tolerated spelling in the set: "<src>: <type> <name> (or <type> (unnamed)): '<written>' [at <where>]
    is a tolerated spelling; the format's key is '<key>'" (or value, keys, form). Notes, never errors."""
    found: list[str] = []

    def note(src, kind, doc, written, where, what, spelling):
        at = f" at {where}" if where else ""
        name = root_name(doc)
        title = f"{kind} (unnamed)" if name is None else f"{kind} {name}"
        verb = "are" if what == "keys" else "is"
        found.append(f"{src}: {title}: '{written}'{at} is a tolerated spelling; the format's {what} {verb} {spelling}")

    for kind, docs in entities.items():
        for src, doc in docs:
            if kind in ROOT_ID_TYPES and "id" in doc and "name" not in doc:
                note(src, kind, doc, "id", "", "key", "'name'")
            if kind == "attribute_set":
                attributes = doc.get("attributes")
                if isinstance(attributes, dict):
                    note(src, kind, doc, "attributes", "", "form", "a list of attributes, each with its 'name'")
                    listed = [(f"attributes.{k}", v) for k, v in attributes.items()]
                else:
                    listed = [(f"attributes[{i}]", a) for i, a in enumerate(items(attributes))]
                for where, attribute in listed:
                    for key in BASE_VALUE_SPELLINGS:
                        if isinstance(attribute, dict) and key in attribute and "defaultBaseValue" not in attribute:
                            note(src, kind, doc, key, where, "key", "'defaultBaseValue'")
            if kind == "gameplay_controller":
                for i, entry in enumerate(items(doc.get("attributeSets"))):
                    if not isinstance(entry, dict):
                        continue
                    if "set" in entry and "name" not in entry:
                        note(src, kind, doc, "set", f"attributeSets[{i}]", "key", "'name'")
                    if isinstance(entry.get("initial"), dict) and "attributes" not in entry:
                        note(src, kind, doc, "initial", f"attributeSets[{i}]", "key", "'attributes'")
            if kind == "gameplay_tag":
                for i, entry in enumerate(items(doc.get("tags"))):
                    if isinstance(entry, dict) and "name" in entry and "tag" not in entry:
                        note(src, kind, doc, "name", f"tags[{i}]", "key", "'tag'")
            if kind == "gameplay_effect":
                duration = doc.get("duration")
                if isinstance(duration, dict) and "type" not in duration:
                    note(src, kind, doc, "duration", "", "keys", "'durationPolicy' and 'duration'")
                period = doc.get("period")
                if isinstance(period, dict) and "seconds" in period and "period" not in period:
                    note(src, kind, doc, "seconds", "period", "key", "'period'")
                for i, modifier in enumerate(items(doc.get("modifiers"))):
                    if not isinstance(modifier, dict):
                        continue
                    key = "operation" if "operation" in modifier else "op"
                    if key == "op" and "op" in modifier:
                        note(src, kind, doc, "op", f"modifiers[{i}]", "key", "'operation'")
                    value = modifier.get(key)
                    if isinstance(value, str) and value in LOWER_OPERATIONS:
                        note(src, kind, doc, value, f"modifiers[{i}].{key}", "value", f"'{LOWER_OPERATIONS[value]}'")
    return found


def _renamed(d: dict, spellings: tuple, to: str) -> dict:
    """The one key of `spellings` that `d` writes, renamed `to` in its place; `d` as written
    when it writes the format's key, or two or more of the keys."""
    written = [k for k in (to, *spellings) if k in d]
    if len(written) != 1 or written[0] == to:
        return d
    return {(to if k == written[0] else k): v for k, v in d.items()}


def _replace_key(d: dict, key: str, entries: dict) -> dict:
    out: dict = {}
    for k, v in d.items():
        if k == key:
            out.update(entries)
        else:
            out[k] = v
    return out


def _is_positive(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 and v != float("inf")


def _readable_group(d: dict) -> dict | None:
    """A duration group {policy, seconds} that reads as durationPolicy and duration: valid,
    and no durationPolicy beside it."""
    g = d.get("duration")
    if not isinstance(g, dict) or "type" in g or "durationPolicy" in d:
        return None
    if not g or any(k not in ("policy", "seconds") for k in g):
        return None
    if "policy" in g and g["policy"] not in ("Instant", "HasDuration", "Infinite"):
        return None
    if "seconds" in g and not _is_positive(g["seconds"]):
        return None
    if g.get("policy") == "HasDuration" and "seconds" not in g:
        return None
    return g


def _modifier_spelling(m: dict) -> dict:
    """`op` as `operation`, and a lower-case first letter upper-cased; both keys written, or a
    value that is no operation, leave the modifier as written."""
    out = _renamed(m, ("op",), "operation")
    op = out.get("operation")
    if "op" in out or not isinstance(op, str):
        return m
    if op in LOWER_OPERATIONS:
        return {**out, "operation": LOWER_OPERATIONS[op]}
    return out if op in LOWER_OPERATIONS.values() else m


def format_spelling(document, kind: str | None):
    """The document with each tolerated spelling written as the format writes it, and nothing
    else changed: the forms the format teaches (a number magnitude, a plain name, ...) stay as
    written. Where the rewrite would hide an error (a key written beside the one it stands
    for, an operation that is no operation, a mapping value that is not an Attribute) the
    document is left as written there, so schema validation still refuses it. `form_notes`
    of the document as written names each spelling. A document with no type (`kind` None) is
    returned unchanged. The input is not changed."""
    if not isinstance(document, dict):
        return document
    d = document
    if kind in ROOT_ID_TYPES:
        d = _renamed(d, ("id",), "name")
    if kind == "attribute_set":
        attributes = d.get("attributes")
        if isinstance(attributes, dict) and all(isinstance(v, dict) and "name" not in v for v in attributes.values()):
            d = {**d, "attributes": [{"name": k, **v} for k, v in attributes.items()]}
        if isinstance(d.get("attributes"), list):
            d = {**d, "attributes": [_renamed(a, BASE_VALUE_SPELLINGS, "defaultBaseValue") if isinstance(a, dict) else a
                                     for a in d["attributes"]]}
    if kind == "gameplay_controller" and isinstance(d.get("attributeSets"), list):
        entries = []
        for entry in d["attributeSets"]:
            if isinstance(entry, dict):
                entry = _renamed(entry, ("set",), "name")
                if isinstance(entry.get("initial"), dict) and "attributes" not in entry:
                    entry = _replace_key(entry, "initial", {"attributes": [
                        {"name": k, "baseValue": v} for k, v in entry["initial"].items()]})
            entries.append(entry)
        d = {**d, "attributeSets": entries}
    if kind == "gameplay_tag" and isinstance(d.get("tags"), list):
        d = {**d, "tags": [_renamed(t, ("name",), "tag") if isinstance(t, dict) else t for t in d["tags"]]}
    if kind == "gameplay_effect":
        group = _readable_group(d)
        if group is not None:
            entries = {}
            if "policy" in group:
                entries["durationPolicy"] = group["policy"]
            if "seconds" in group:
                entries["duration"] = group["seconds"]
            d = _replace_key(d, "duration", entries)
        period = d.get("period")
        if isinstance(period, dict) and "seconds" in period and "period" not in period:
            d = {**d, "period": _renamed(period, ("seconds",), "period")}
        if isinstance(d.get("modifiers"), list):
            d = {**d, "modifiers": [_modifier_spelling(m) if isinstance(m, dict) else m for m in d["modifiers"]]}
    return d


def static_magnitude(magnitude) -> float | None:
    """A number, or a ScalableFloat's value when it has no curve; else None."""
    if isinstance(magnitude, (int, float)) and not isinstance(magnitude, bool):
        return magnitude
    m = mapping(magnitude)
    value = m.get("value")
    if m.get("type") == "ScalableFloat" and "curve" not in m and isinstance(value, (int, float)) and not isinstance(value, bool):
        return value
    return None


def multiply_note(modifier: dict) -> str | None:
    """A Multiply magnitude is a factor (§5.3). Three static values are most likely data written
    for the earlier reading (the change, not the factor). The number is not printed: Python and JavaScript print
    it differently. `op` is a tolerated spelling of `operation`, and `multiply` is `Multiply` (§9.4)."""
    operation = modifier["operation"] if "operation" in modifier else modifier.get("op")
    if operation not in ("Multiply", "multiply"):
        return None
    f = static_magnitude(modifier.get("magnitude"))
    if f is None:
        return None
    if f < 0:
        return "has a negative factor: the value changes sign. A cut is written below 1 (0.75 for -25%)"
    if f == 0:
        return "has factor 0: the value is 0 while the effect applies. No change is 1"
    if f == 1:
        return "has factor 1: it changes nothing. +100% is 2"
    return None


def main(argv: list[str]) -> int:
    directories = [Path(a).resolve() for a in argv] or [ROOT / "schemas" / "examples"]
    errors = [f"{d}: not a directory" for d in directories if not d.is_dir()]
    for d in directories:
        if d.is_dir():
            entities = load(d, errors)
            for n in notes(entities) + form_notes(entities):
                print(f"note: {n}")
            errors += check_entities(entities, d.name)
    if errors:
        print(f"✗ {len(errors)} unresolved example reference(s):", file=sys.stderr)
        for e in errors:
            print(f"  - {e}", file=sys.stderr)
        return 1
    print(f"✓ example references resolve ({', '.join(d.name for d in directories)})")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
