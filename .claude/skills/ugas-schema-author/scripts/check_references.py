#!/usr/bin/env python3
# GENERATED COPY of scripts/check_example_references.py in the UGAS repository. Do not edit.
# Regenerate: python3 scripts/sync_skill_scripts.py
# Verify:     python3 scripts/sync_skill_scripts.py --check
"""Check that the gameplay examples resolve as a set.

Loads every gameplay entity under a directory (default: schemas/examples) and
asserts each schema-supported cross-entity reference names an entity in that
same directory:

- attribute: Clamping Min/Max names -> attribute (§5.4)
- attribute set: Dependencies -> attribute set (§6)
- effect: Modifiers[].Attribute, and BackingAttribute in any magnitude
  (modifier, Duration, Area.Radius) -> attribute (§9), Curve in any magnitude
  -> curve (§9.4.2); GrantedAbilities[] AbilityClass -> ability, InputID ->
  input action; ExpirationEffects[] -> effect (§9.2)
- ability: Cost / Cooldown and task Params.EffectClass -> effect (§8.5), task
  Params.InputID (WaitInputRelease, WaitInputPressed) -> input action (§10.3)
- controller: AttributeSets[] Name -> attribute set, Attributes[].Name ->
  attribute, GrantedAbilities[].AbilityClass -> ability, StartupEffects[].EffectClass
  -> effect, InputID -> input action (§4)
- scene: Extends -> scene, StartupEffects[].EffectClass -> effect, AttributeOverrides keys
  -> attribute (§18)
- input: action set Actions and mapping Bindings[].Action -> input action,
  mapping ActionSet -> input action set, each mapping Bindings[].Action -> a member
  of that set's Actions, Bindings[].Modifiers -> input modifier (§11)
- every tag any of them uses -> the tag registry (§7): ability Tags.*, task
  Params *Tag / *Tags, effect GrantedTags, ApplicationRequiredTags, RemoveEffectsWithTags,
  GameplayCues, Area.RequireTags / ExcludeTags and SetByCaller DataTag,
  controller OwnedTags, scene StartupTags,
  Regions[].GrantedTags and Filter.RequireTags / ExcludeTags, SpawnPoints[].Tags, input ActionTags,
  ActivationTags and binding RequiredTags

Also checked: entity names are unique per kind; a controller lists an attribute
under the set that declares it; an ability's Cost is Instant and its Cooldown is
durational and grants a Cooldown.* tag, and neither lists RemoveEffectsWithTags
(§8.3); a curve's Points are in strictly
ascending In (§9.4.2); no two input mappings share an ActionSet and Platform, an
absent Platform counting as its own value (§11.5); a composite binding of an
Axis2D action sets no Forward or Backward (§11.5); a Digital or Axis1D binding
names no vector device input in Inputs (§11.5); no two CurvePoints of an input
modifier share an In (§11.6); a document's $schema names one of the entity schemas; and
every directory argument exists.

Not checked, because UGAS defines no named entity for them: CalculatorClass,
and task Params that name engine assets (MontageToPlay, ProjectileClass).

Schema validation cannot catch these: each file is valid on its own. Consumers
vendor the examples as one set, so a dangling name is a broken example.

Run from the repo root: check_example_references.py [DIR ...]
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent

ABILITY_TAG_FIELDS = (
    "AbilityTags",
    "BlockAbilitiesWithTags",
    "CancelAbilitiesWithTags",
    "ActivationRequiredTags",
    "ActivationBlockedTags",
    "ActivationOwnedTags",
)
EFFECT_TAG_FIELDS = (
    "GrantedTags",
    "EffectTags",
    "ApplicationRequiredTags",
    "ApplicationBlockedTags",
    "RemoveEffectsWithTags",
    "GameplayCues",
)
# The device inputs that report a vector, marked (2D) in §11.4; check_device_inputs.py
# keeps this list equal to that table.
VECTOR_INPUTS = ("Mouse.Axis", "Gamepad.LeftStick", "Gamepad.RightStick")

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


def schema_type(doc: dict) -> str | None:
    ref = doc.get("$schema")
    return ref.rsplit("/", 1)[-1].removesuffix(".json") if isinstance(ref, str) else None


def load(directory: Path):
    """Return {type: [(source, doc), ...]} for every document under directory."""
    entities: dict[str, list[tuple[str, dict]]] = {}
    for path in sorted(directory.rglob("*")):
        if path.suffix.lower() not in {".yaml", ".yml", ".json"}:
            continue
        # Same skips as validate_schema_examples.py: pack metadata and the
        # generated manifest are not schema-bearing entities.
        if path.name in {"pack.yaml", "index.json"}:
            continue
        text = path.read_text(encoding="utf-8")
        docs = [json.loads(text)] if path.suffix.lower() == ".json" else yaml.safe_load_all(text)
        for doc in docs:
            if isinstance(doc, dict):
                rel = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path
                entities.setdefault(schema_type(doc), []).append((str(rel), doc))
    return entities


def items(value) -> list:
    return value if isinstance(value, list) else []


def mapping(value) -> dict:
    return value if isinstance(value, dict) else {}


def entries(value, key: str) -> list:
    """A list whose entries may be a string, the short form of {key: <string>} (§4.6, §7)."""
    return [{key: e} if isinstance(e, str) else e for e in items(value)]


def check(directory: Path) -> list[str]:
    return check_entities(load(directory), directory.name)


def check_entities(entities: dict, scope: str) -> list[str]:
    """Check a set that is already loaded: {schema type: [(source, document), ...]}.

    `scope` names the set in the messages, as a directory name does for `check`.
    """
    # An Attribute exists only as a member of an Attribute Set (§6.2).
    attributes = [
        (src, a)
        for src, aset in entities.get("attribute_set", [])
        for a in items(aset.get("Attributes"))
    ]

    def names(kind: str) -> set:
        return {e.get("Name") for _, e in entities.get(kind, [])}

    known = {
        "attribute": {a.get("Name") for _, a in attributes},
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
        t.get("Tag")
        for _, reg in entities.get("gameplay_tag", [])
        for t in entries(reg.get("Tags"), "Tag")
    }

    errors: list[str] = []
    tag_uses: list[tuple[str, str, str]] = []

    # A document whose $schema names none of the entity schemas would otherwise be
    # skipped silently, and every reference in it would go unchecked.
    for kind in entities:
        if kind not in KNOWN_SCHEMAS:
            for src, _ in entities[kind]:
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

    duplicates("attribute", [(src, a.get("Name")) for src, a in attributes])
    for label, kind in NAMED_SCHEMAS:
        duplicates(label, [(src, e.get("Name")) for src, e in entities.get(kind, [])])
    duplicates("tag", [
        (src, t.get("Tag"))
        for src, reg in entities.get("gameplay_tag", [])
        for t in entries(reg.get("Tags"), "Tag")
    ])

    def expect(src: str, field: str, name, kind: str) -> None:
        if name not in known[kind]:
            errors.append(f"{src}: {field} '{name}' names no {kind} in {scope}/")

    def expect_all(src: str, field: str, values, kind: str) -> None:
        for name in items(values):
            expect(src, field, name, kind)

    def tags(src: str, field: str, values) -> None:
        for tag in items(values):
            tag_uses.append((src, field, tag))

    def magnitude(src: str, field: str, mag) -> None:
        mag = mapping(mag)
        if mag.get("BackingAttribute") is not None:
            expect(src, f"{field}.BackingAttribute", mag["BackingAttribute"], "attribute")
        if mag.get("Curve") is not None:
            expect(src, f"{field}.Curve", mag["Curve"], "curve")
        if mag.get("DataTag") is not None:
            tags(src, f"{field}.DataTag", [mag["DataTag"]])

    def grants(src: str, field: str, values) -> None:
        for grant in items(values):
            expect(src, f"{field}.AbilityClass", grant.get("AbilityClass"), "ability")
            if grant.get("InputID") is not None:
                expect(src, f"{field}.InputID", grant["InputID"], "input action")

    for src, attr in attributes:
        for bound in ("Min", "Max"):
            value = mapping(attr.get("Clamping")).get(bound)
            if isinstance(value, str):
                expect(src, f"{attr.get('Name')}.Clamping.{bound}", value, "attribute")

    for src, aset in entities.get("attribute_set", []):
        expect_all(src, "Dependencies", aset.get("Dependencies"), "attribute set")

    # §9.4.2: a curve is read by the In of its points, so they are in strictly ascending In.
    for src, curve in entities.get("curve", []):
        xs = [mapping(point).get("In") for point in items(curve.get("Points"))]
        xs = [x for x in xs if isinstance(x, (int, float)) and not isinstance(x, bool)]
        if any(b <= a for a, b in zip(xs, xs[1:])):
            errors.append(f"{src}: curve '{curve.get('Name')}' has Points that are not in strictly ascending In (§9.4.2)")

    # §11.6: a Custom response curve is read by the In of its points, so no two share one.
    for src, mod in entities.get("input_modifier", []):
        xs = [mapping(point).get("In") for point in items(mapping(mod.get("Params")).get("CurvePoints"))]
        xs = [x for x in xs if isinstance(x, (int, float)) and not isinstance(x, bool)]
        if len(set(xs)) < len(xs):
            errors.append(f"{src}: input modifier '{mod.get('Name')}' has CurvePoints with a repeated In (§11.6)")

    for src, effect in entities.get("gameplay_effect", []):
        magnitude(src, "Duration", effect.get("Duration"))
        for mod in items(effect.get("Modifiers")):
            expect(src, "Modifiers.Attribute", mod.get("Attribute"), "attribute")
            magnitude(src, "Modifiers.Magnitude", mod.get("Magnitude"))
        grants(src, "GrantedAbilities", effect.get("GrantedAbilities"))
        expect_all(src, "ExpirationEffects", effect.get("ExpirationEffects"), "effect")
        for field in EFFECT_TAG_FIELDS:
            tags(src, field, effect.get(field))
        area = mapping(effect.get("Area"))
        magnitude(src, "Area.Radius", area.get("Radius"))
        tags(src, "Area.RequireTags", area.get("RequireTags"))
        tags(src, "Area.ExcludeTags", area.get("ExcludeTags"))

    effects_by_name = {e.get("Name"): e for _, e in entities.get("gameplay_effect", [])}

    def task_refs(src: str, task_list) -> None:
        for task in items(task_list):
            for key, value in mapping(mapping(task).get("Params")).items():
                if key == "EffectClass":
                    expect(src, "Tasks.Params.EffectClass", value, "effect")
                elif key == "InputID":
                    expect(src, "Tasks.Params.InputID", value, "input action")
                elif key == "Tasks":
                    task_refs(src, value)  # WaitAny children (§10.8)
                elif key.endswith("Tag") and isinstance(value, str):
                    tags(src, f"Tasks.Params.{key}", [value])
                elif key.endswith("Tags"):
                    tags(src, f"Tasks.Params.{key}", value)

    for src, ability in entities.get("gameplay_ability", []):
        for field in ("Cost", "Cooldown"):
            if ability.get(field) is not None:
                expect(src, field, ability[field], "effect")
        # §8.3: a Cost effect is Instant; a Cooldown effect is durational and grants a
        # Cooldown.* tag, because that tag is the cooldown check.
        cost = effects_by_name.get(ability.get("Cost")) if ability.get("Cost") is not None else None
        if cost is not None and cost.get("DurationPolicy") != "Instant":
            errors.append(f"{src}: Cost '{ability['Cost']}' must be an Instant effect (§8.3)")
        cooldown = effects_by_name.get(ability.get("Cooldown")) if ability.get("Cooldown") is not None else None
        if cooldown is not None:
            if cooldown.get("DurationPolicy") == "Instant":
                errors.append(f"{src}: Cooldown '{ability['Cooldown']}' must be a durational effect (§8.3)")
            if not any(isinstance(t, str) and t.startswith("Cooldown.") for t in items(cooldown.get("GrantedTags"))):
                errors.append(f"{src}: Cooldown '{ability['Cooldown']}' grants no Cooldown.* tag (§8.3)")
        # §8.3: a Commit cannot stage the removals an application makes (§9.1).
        for field, effect in (("Cost", cost), ("Cooldown", cooldown)):
            if effect is not None and effect.get("RemoveEffectsWithTags"):
                errors.append(f"{src}: {field} '{ability[field]}' lists RemoveEffectsWithTags (§8.3)")
        for field in ABILITY_TAG_FIELDS:
            tags(src, f"Tags.{field}", mapping(ability.get("Tags")).get(field))
        task_refs(src, ability.get("Tasks"))

    set_attributes = {
        aset.get("Name"): {a.get("Name") for a in items(aset.get("Attributes"))}
        for _, aset in entities.get("attribute_set", [])
    }
    # What each controller registers: every attribute of every set it names.
    controller_attributes: dict = {}
    for src, gc in entities.get("gameplay_controller", []):
        registered_here = controller_attributes.setdefault(gc.get("Name"), set())
        for aset in entries(gc.get("AttributeSets"), "Name"):
            set_name = aset.get("Name")
            registered_here |= set_attributes.get(set_name, set())
            expect(src, "AttributeSets.Name", set_name, "attribute set")
            for attr in items(aset.get("Attributes")):
                expect(src, "AttributeSets.Attributes.Name", attr.get("Name"), "attribute")
                # An attribute listed under a set must be declared by that set, not merely exist.
                members = set_attributes.get(set_name)
                if members is not None and attr.get("Name") in known["attribute"] and attr.get("Name") not in members:
                    errors.append(
                        f"{src}: AttributeSets.Attributes.Name '{attr.get('Name')}' is not in attribute set '{set_name}'"
                    )
        grants(src, "GrantedAbilities", entries(gc.get("GrantedAbilities"), "AbilityClass"))
        for startup in entries(gc.get("StartupEffects"), "EffectClass"):
            expect(src, "StartupEffects.EffectClass", startup.get("EffectClass"), "effect")
        tags(src, "OwnedTags", gc.get("OwnedTags"))

    for src, scene in entities.get("scene", []):
        expect_all(src, "Extends", scene.get("Extends"), "scene")
        for placement in items(scene.get("Placements")):
            expect(src, "Placements.Controller", placement.get("Controller"), "controller")
            tags(src, "Placements.StartupTags", placement.get("StartupTags"))
            for startup in entries(placement.get("StartupEffects"), "EffectClass"):
                expect(src, "Placements.StartupEffects.EffectClass", startup.get("EffectClass"), "effect")
            controller = placement.get("Controller")
            for name in mapping(placement.get("AttributeOverrides")):
                expect(src, "Placements.AttributeOverrides", name, "attribute")
                # An override sets a Base Value the instance has (§18.2); it cannot add one.
                held = controller_attributes.get(controller)
                if held is not None and name in known["attribute"] and name not in held:
                    errors.append(
                        f"{src}: Placements.AttributeOverrides '{name}' is not registered by "
                        f"controller '{controller}' (§18.2)"
                    )
        for region in items(scene.get("Regions")):
            expect_all(src, "Regions.AppliedEffects", region.get("AppliedEffects"), "effect")
            tags(src, "Regions.GrantedTags", region.get("GrantedTags"))
            region_filter = mapping(region.get("Filter"))
            tags(src, "Regions.Filter.RequireTags", region_filter.get("RequireTags"))
            tags(src, "Regions.Filter.ExcludeTags", region_filter.get("ExcludeTags"))
        for spawn in items(scene.get("SpawnPoints")):
            tags(src, "SpawnPoints.Tags", spawn.get("Tags"))

    for src, action in entities.get("input_action", []):
        tags(src, "Tags.ActionTags", mapping(action.get("Tags")).get("ActionTags"))

    for src, aset in entities.get("input_action_set", []):
        expect_all(src, "Actions", aset.get("Actions"), "input action")
        activation = mapping(aset.get("ActivationTags"))
        tags(src, "ActivationTags.RequiredTags", activation.get("RequiredTags"))
        tags(src, "ActivationTags.BlockedTags", activation.get("BlockedTags"))

    set_actions = {
        aset.get("Name"): set(items(aset.get("Actions")))
        for _, aset in entities.get("input_action_set", [])
    }
    action_types = {a.get("Name"): a.get("ValueType") for _, a in entities.get("input_action", [])}
    for src, imap in entities.get("input_mapping", []):
        set_name = imap.get("ActionSet")
        expect(src, "ActionSet", set_name, "input action set")
        for binding in items(imap.get("Bindings")):
            action = binding.get("Action")
            expect(src, "Bindings.Action", action, "input action")
            # A mapping binds within its Action Set (§11.5), so the action must be a member.
            if set_name in set_actions and action not in set_actions[set_name]:
                errors.append(f"{src}: Bindings.Action '{action}' is not in action set '{set_name}'")
            expect_all(src, "Bindings.Modifiers", binding.get("Modifiers"), "input modifier")
            tags(src, "Bindings.Tags.RequiredTags", mapping(binding.get("Tags")).get("RequiredTags"))
            # §11.5: Forward and Backward compose Z, which an Axis2D action does not have.
            if action_types.get(action) == "Axis2D":
                for slot in ("Forward", "Backward"):
                    if slot in mapping(binding.get("CompositeInputs")):
                        errors.append(f"{src}: Bindings.CompositeInputs.{slot} is set for Axis2D action '{action}' (§11.5)")
            # §11.5: a Digital or Axis1D binding takes one-component inputs; it does not read a vector's length.
            if action_types.get(action) in ("Digital", "Axis1D"):
                for entry in items(binding.get("Inputs")):
                    name = mapping(entry).get("Input")
                    if name in VECTOR_INPUTS:
                        errors.append(f"{src}: Bindings.Inputs names vector input '{name}' for {action_types.get(action)} action '{action}' (§11.5)")

    # §11.5: at most one mapping per pair of ActionSet and Platform, an absent Platform
    # counting as its own value; a runtime refuses every mapping of a repeated pair.
    pairs: dict[tuple[str, str | None], list[str]] = {}
    for src, imap in entities.get("input_mapping", []):
        set_name, platform = imap.get("ActionSet"), imap.get("Platform")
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


def main(argv: list[str]) -> int:
    directories = [Path(a).resolve() for a in argv] or [ROOT / "schemas" / "examples"]
    errors = [f"{d}: not a directory" for d in directories if not d.is_dir()]
    errors += [e for d in directories if d.is_dir() for e in check(d)]
    if errors:
        print(f"✗ {len(errors)} unresolved example reference(s):", file=sys.stderr)
        for e in errors:
            print(f"  - {e}", file=sys.stderr)
        return 1
    print(f"✓ example references resolve ({', '.join(d.name for d in directories)})")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
