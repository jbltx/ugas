#!/usr/bin/env python3
"""Check that the gameplay examples resolve as a set.

Loads every gameplay entity under a directory (default: schemas/examples) and
asserts each schema-supported cross-entity reference names an entity in that
same directory:

- attribute: Clamping Min/Max names -> attribute (§5.4)
- attribute set: Dependencies -> attribute set (§6)
- effect: Modifiers[].Attribute, and BackingAttribute in any magnitude
  (modifier, Duration, Area.Radius) -> attribute (§9); GrantedAbilities[]
  AbilityClass -> ability, InputID -> input action
- ability: Cost / Cooldown and task Params.EffectClass -> effect (§8.5), task
  Params.InputID (WaitInputRelease, WaitInputPressed) -> input action (§10.3)
- controller: AttributeSets[] Name -> attribute set, Attributes[].Name ->
  attribute, GrantedAbilities[].AbilityClass -> ability, InputID -> input
  action, StartupEffects[].EffectClass -> effect (§4)
- scene: Extends -> scene, StartupEffects -> effect, AttributeOverrides keys
  -> attribute (§18)
- snapshot: Scene -> scene; per instance Controller -> controller, AttributeSets
  as for a controller, GrantedAbilities, ActiveEffects[].EffectClass -> effect,
  SourceAbility -> ability, Region and Regions[] -> a region of a scene,
  CapturedAttributes keys (after Source. / Target.) -> attribute (§14)
- input: action set Actions and mapping Bindings[].Action -> input action,
  mapping ActionSet -> input action set, each mapping Bindings[].Action -> a member
  of that set's Actions, Bindings[].Modifiers -> input modifier (§11)
- every tag any of them uses -> the tag registry (§7): ability Tags.*, task
  Params *Tag / *Tags, effect GrantedTags, EffectTags, ApplicationRequiredTags,
  ApplicationBlockedTags, BlockEffectsWithTags, RemoveEffectsWithTags,
  GameplayCues, Area.RequireTags / ExcludeTags and SetByCaller DataTag,
  controller OwnedTags, snapshot StartupTags and SetByCallerMagnitudes keys, scene StartupTags,
  Regions[].GrantedTags and Filter.RequireTags / ExcludeTags, SpawnPoints[].Tags, input ActionTags,
  ActivationTags and binding RequiredTags

Also checked: entity names are unique per kind; a controller lists an attribute
under the set that declares it; an ability's Cost is Instant and its Cooldown is
durational and grants a Cooldown.* tag (§8.3); a deferred commit has one top-level
CommitAbility task with no effect applied or removed before it (§8.4); a task
Id is unique and a removal by Id names an ApplyEffectToOwner of the same ability
(§10.8); a scene's Extends chain has no
cycle, and placement InstanceIds and region Names are unique within the composed
scene (§18.5); a snapshot's InstanceIds are unique, and when it names its Scene,
its placed and destroyed instances are placements of that scene (§14.4); a
document's $schema names one of the UGAS schemas; and every directory argument
exists.

Not checked, because UGAS defines no named entity for them: CalculatorClass,
Curve, and instance ids such as Handle and InstigatorGC, nor task Params that
name engine assets (MontageToPlay, ProjectileClass).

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
    "BlockEffectsWithTags",
    "RemoveEffectsWithTags",
    "GameplayCues",
)
# Every $schema basename the checker knows how to read (the 12 UGAS schemas).
KNOWN_SCHEMAS = (
    "attribute",
    "attribute_set",
    "gameplay_effect",
    "gameplay_ability",
    "gameplay_tag",
    "gameplay_controller",
    "scene",
    "snapshot",
    "input_action",
    "input_action_set",
    "input_mapping",
    "input_modifier",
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


def check(directory: Path) -> list[str]:
    entities = load(directory)
    attributes = [(src, a) for src, a in entities.get("attribute", [])]
    for src, aset in entities.get("attribute_set", []):
        attributes += [(src, a) for a in items(aset.get("Attributes"))]

    def names(kind: str) -> set:
        return {e.get("Name") for _, e in entities.get(kind, [])}

    known = {
        "attribute": {a.get("Name") for _, a in attributes},
        "attribute set": names("attribute_set"),
        "effect": names("gameplay_effect"),
        "ability": names("gameplay_ability"),
        "controller": names("gameplay_controller"),
        "scene": names("scene"),
        "region": {
            r.get("Name")
            for _, scene in entities.get("scene", [])
            for r in items(scene.get("Regions"))
        },
        "input action": names("input_action"),
        "input action set": names("input_action_set"),
        "input modifier": names("input_modifier"),
    }
    registered = {
        t.get("Tag")
        for _, reg in entities.get("gameplay_tag", [])
        for t in items(reg.get("Tags"))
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
        for t in items(reg.get("Tags"))
    ])

    def expect(src: str, field: str, name, kind: str) -> None:
        if name not in known[kind]:
            errors.append(f"{src}: {field} '{name}' names no {kind} in {directory.name}/")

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

    for src, effect in entities.get("gameplay_effect", []):
        magnitude(src, "Duration", effect.get("Duration"))
        for mod in items(effect.get("Modifiers")):
            expect(src, "Modifiers.Attribute", mod.get("Attribute"), "attribute")
            magnitude(src, "Modifiers.Magnitude", mod.get("Magnitude"))
        grants(src, "GrantedAbilities", effect.get("GrantedAbilities"))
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

    def nested_tasks(task: dict) -> list[dict]:
        """Every task inside a task's Params.Tasks (WaitAny children), depth-first."""
        found: list[dict] = []
        for child in items(mapping(task.get("Params")).get("Tasks")):
            child = mapping(child)
            found.append(child)
            found.extend(nested_tasks(child))
        return found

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
        for field in ABILITY_TAG_FIELDS:
            tags(src, f"Tags.{field}", mapping(ability.get("Tags")).get(field))
        task_refs(src, ability.get("Tasks"))
        # §17.3: the radius task has already chosen the targets, so the effect it applies
        # must not declare an Area of its own.
        for task in [t for top in items(ability.get("Tasks")) for t in [mapping(top), *nested_tasks(mapping(top))]]:
            if task.get("Type") == "ApplyEffectToActorsInRadius":
                applied = effects_by_name.get(mapping(task.get("Params")).get("EffectClass"))
                if applied is not None and applied.get("Area") is not None:
                    errors.append(
                        f"{src}: Tasks: ApplyEffectToActorsInRadius applies '{applied.get('Name')}', "
                        f"which declares its own Area (§17.3)"
                    )
        # §10.8: a removal by Id names an ApplyEffectToOwner task of the same ability, and
        # an Id is used by one such task only.
        flat = [task for top in items(ability.get("Tasks")) for task in [mapping(top), *nested_tasks(mapping(top))]]
        applied_ids: set = set()
        for task in flat:
            task_id = mapping(task.get("Params")).get("Id")
            if task.get("Type") == "ApplyEffectToOwner" and task_id is not None:
                if task_id in applied_ids:
                    errors.append(f"{src}: Tasks.Params.Id '{task_id}' is used by more than one ApplyEffectToOwner task")
                applied_ids.add(task_id)
        for task in flat:
            task_id = mapping(task.get("Params")).get("Id")
            if task.get("Type") == "RemoveEffectFromOwner" and task_id is not None and task_id not in applied_ids:
                errors.append(f"{src}: Tasks.Params.Id '{task_id}' names no ApplyEffectToOwner task of this ability")
        # §8.4 Deferred Commit: one CommitAbility, at the top level, and nothing that
        # applies or removes an effect before it.
        sequence = [mapping(task) for task in items(ability.get("Tasks"))]
        commits = [i for i, task in enumerate(sequence) if task.get("Type") == "CommitAbility"]
        if any(task.get("Type") == "CommitAbility" for top in sequence for task in nested_tasks(top)):
            errors.append(f"{src}: Tasks: CommitAbility must be at the top level of the sequence, not inside WaitAny (§8.4)")
        if len(commits) > 1:
            errors.append(f"{src}: Tasks: more than one CommitAbility task (§8.4)")
        for top in sequence[:commits[0]] if commits else []:
            for task in [top, *nested_tasks(top)]:
                if "EffectClass" in mapping(task.get("Params")):
                    errors.append(
                        f"{src}: Tasks: '{task.get('Type')}' applies or removes an effect before CommitAbility (§8.4)"
                    )

    set_attributes = {
        aset.get("Name"): {a.get("Name") for a in items(aset.get("Attributes"))}
        for _, aset in entities.get("attribute_set", [])
    }
    def attribute_sets(src: str, values) -> None:
        for aset in items(values):
            set_name = aset.get("Name")
            expect(src, "AttributeSets.Name", set_name, "attribute set")
            for attr in items(aset.get("Attributes")):
                expect(src, "AttributeSets.Attributes.Name", attr.get("Name"), "attribute")
                # An attribute listed under a set must be declared by that set, not merely exist.
                members = set_attributes.get(set_name)
                if members is not None and attr.get("Name") in known["attribute"] and attr.get("Name") not in members:
                    errors.append(
                        f"{src}: AttributeSets.Attributes.Name '{attr.get('Name')}' is not in attribute set '{set_name}'"
                    )

    for src, gc in entities.get("gameplay_controller", []):
        attribute_sets(src, gc.get("AttributeSets"))
        grants(src, "GrantedAbilities", gc.get("GrantedAbilities"))
        for startup in items(gc.get("StartupEffects")):
            expect(src, "StartupEffects.EffectClass", startup.get("EffectClass"), "effect")
        tags(src, "OwnedTags", gc.get("OwnedTags"))

    scenes_by_name = {scene.get("Name"): scene for _, scene in entities.get("scene", [])}

    def composed(scene: dict) -> tuple[list[dict], list | None]:
        """The scenes a scene composes, parents first, each once (§18.5), and the first
        Extends cycle met on the way (None when there is none)."""
        order: list[dict] = []
        cycle: list | None = None
        trail: list = []

        def visit(node: dict) -> None:
            nonlocal cycle
            name = node.get("Name")
            if name in trail:
                if cycle is None:
                    cycle = trail[trail.index(name):] + [name]
                return
            if any(node is seen for seen in order):
                return
            trail.append(name)
            for parent in items(node.get("Extends")):
                if parent in scenes_by_name:
                    visit(scenes_by_name[parent])
            trail.pop()
            order.append(node)

        visit(scene)
        return order, cycle

    for src, scene in entities.get("scene", []):
        expect_all(src, "Extends", scene.get("Extends"), "scene")
        for placement in items(scene.get("Placements")):
            expect(src, "Placements.Controller", placement.get("Controller"), "controller")
            tags(src, "Placements.StartupTags", placement.get("StartupTags"))
            expect_all(src, "Placements.StartupEffects", placement.get("StartupEffects"), "effect")
            expect_all(src, "Placements.AttributeOverrides",
                       list(mapping(placement.get("AttributeOverrides"))), "attribute")
        for region in items(scene.get("Regions")):
            expect_all(src, "Regions.AppliedEffects", region.get("AppliedEffects"), "effect")
            tags(src, "Regions.GrantedTags", region.get("GrantedTags"))
            region_filter = mapping(region.get("Filter"))
            tags(src, "Regions.Filter.RequireTags", region_filter.get("RequireTags"))
            tags(src, "Regions.Filter.ExcludeTags", region_filter.get("ExcludeTags"))
        for spawn in items(scene.get("SpawnPoints")):
            tags(src, "SpawnPoints.Tags", spawn.get("Tags"))
        # §18.5: composition is additive, so an Extends cycle, or an InstanceId or region Name
        # used twice in the composed scene, has no winner.
        parts, cycle = composed(scene)
        if cycle is not None:
            errors.append(f"{src}: Extends forms a cycle: {' -> '.join(str(n) for n in cycle)}")
        for label, key, field in (("Placements.InstanceId", "Placements", "InstanceId"),
                                  ("Regions.Name", "Regions", "Name")):
            seen: dict[object, object] = {}
            for part in parts:
                for entry in items(part.get(key)):
                    value = mapping(entry).get(field)
                    if value is None:
                        continue
                    if value in seen:
                        errors.append(
                            f"{src}: {label} '{value}' is used twice in the composed scene "
                            f"(in '{seen[value]}' and '{part.get('Name')}')"
                        )
                    else:
                        seen[value] = part.get("Name")

    for src, snapshot in entities.get("snapshot", []):
        scene_name = snapshot.get("Scene")
        placed: set | None = None
        if scene_name is not None:
            expect(src, "Scene", scene_name, "scene")
            if scene_name in scenes_by_name:
                placed = {
                    mapping(placement).get("InstanceId")
                    for part in composed(scenes_by_name[scene_name])[0]
                    for placement in items(part.get("Placements"))
                }
        duplicates("snapshot instance", [
            (src, mapping(instance).get("InstanceId")) for instance in items(snapshot.get("Instances"))
        ])
        for instance in items(snapshot.get("Instances")):
            instance_id = instance.get("InstanceId")
            expect(src, "Instances.Controller", instance.get("Controller"), "controller")
            # §14.4: a Placed record restores a placement of the scene it was captured from.
            if placed is not None and instance.get("Origin", "Placed") == "Placed" and instance_id not in placed:
                errors.append(f"{src}: Instances.InstanceId '{instance_id}' is not a placement of scene '{scene_name}'")
            attribute_sets(src, instance.get("AttributeSets"))
            grants(src, "Instances.GrantedAbilities", instance.get("GrantedAbilities"))
            tags(src, "Instances.StartupTags", instance.get("StartupTags"))
            expect_all(src, "Instances.Regions", instance.get("Regions"), "region")
            for active in items(instance.get("ActiveEffects")):
                expect(src, "ActiveEffects.EffectClass", active.get("EffectClass"), "effect")
                if active.get("SourceAbility") is not None:
                    expect(src, "ActiveEffects.SourceAbility", active["SourceAbility"], "ability")
                if active.get("Region") is not None:
                    expect(src, "ActiveEffects.Region", active["Region"], "region")
                # Keys are Source.<Attribute> or Target.<Attribute> (§14.3).
                expect_all(src, "ActiveEffects.CapturedAttributes",
                           [str(key).partition(".")[2] for key in mapping(active.get("CapturedAttributes"))],
                           "attribute")
                tags(src, "ActiveEffects.SetByCallerMagnitudes",
                     list(mapping(active.get("SetByCallerMagnitudes"))))
        if placed is not None:
            for destroyed in items(snapshot.get("Destroyed")):
                if destroyed not in placed:
                    errors.append(f"{src}: Destroyed '{destroyed}' is not a placement of scene '{scene_name}'")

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

    if tag_uses and not registered:
        errors.append(f"{directory.name}/: examples use tags but no tag registry was found")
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
