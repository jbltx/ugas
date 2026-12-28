#!/usr/bin/env python3
"""Regression tests for check_example_references.py. Standalone: no pytest.

Run from the repo root: python scripts/test_check_example_references.py
"""
from __future__ import annotations

import json
import sys
import tempfile
import textwrap
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_example_references import check, load, main as checker_main, notes  # noqa: E402

BASE = "https://ugas.jbltx.com/0/schemas/"

ATTRIBUTE = f"""
$schema: {BASE}attribute_set.json
name: Vitals
attributes:
  - name: Health
    defaultBaseValue: 100
"""
REGISTRY = f"""
$schema: {BASE}gameplay_tag.json
tags:
  - tag: Faction.Enemy
"""
# Three Multiply values that get a note (-0.5, 0, 1), and four that get none: 0.5, 1.5,
# an AttributeBased one and an Add of 0.
MULTIPLY_NOTES = f"""
$schema: {BASE}gameplay_effect.json
name: GE_Old
durationPolicy: Infinite
modifiers:
  - {{attribute: Health, operation: Multiply, magnitude: -0.5}}
  - {{attribute: Health, operation: Multiply, magnitude: 0}}
  - {{attribute: Health, operation: Multiply, magnitude: {{type: ScalableFloat, value: 1.0}}}}
  - {{attribute: Health, operation: Multiply, magnitude: 0.5}}
  - {{attribute: Health, operation: Multiply, magnitude: {{type: ScalableFloat, value: 1.5}}}}
  - {{attribute: Health, operation: Multiply, magnitude: {{type: AttributeBased, backingAttribute: Health, coefficient: 0}}}}
  - {{attribute: Health, operation: Add, magnitude: 0}}
"""
# The same notes for op, a tolerated spelling of operation, and for multiply, Multiply (§9.4).
MULTIPLY_NOTES_OP = f"""
$schema: {BASE}gameplay_effect.json
name: GE_Old
durationPolicy: Infinite
modifiers:
  - {{attribute: Health, op: multiply, magnitude: 0}}
  - {{attribute: Health, operation: multiply, magnitude: 1}}
  - {{attribute: Health, op: Multiply, magnitude: 1.5}}
  - {{attribute: Health, op: add, magnitude: 0}}
"""


def run(**files: str) -> list[str]:
    with tempfile.TemporaryDirectory() as tmp:
        for name, body in files.items():
            Path(tmp, name if "." in name else f"{name}.yaml").write_text(textwrap.dedent(body), encoding="utf-8")
        return check(Path(tmp))


def run_notes(**files: str) -> list[str]:
    with tempfile.TemporaryDirectory() as tmp:
        for name, body in files.items():
            Path(tmp, f"{name}.yaml").write_text(textwrap.dedent(body), encoding="utf-8")
        return notes(load(Path(tmp)))


def main_exit(argv: list[str]) -> int:
    """Exit code of the checker's CLI entry point, with its output silenced."""
    import contextlib
    import io

    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        return checker_main(argv)


def root_property_drift() -> list[str]:
    """Types whose ROOT_PROPERTIES differ from the root properties of schemas/<type>.json."""
    from check_example_references import ROOT_PROPERTIES

    drift = []
    schemas = Path(__file__).resolve().parent.parent / "schemas"
    for path in sorted(schemas.glob("*.json")):
        if path.stem not in ROOT_PROPERTIES:
            drift.append(f"{path.stem}: not in ROOT_PROPERTIES")
            continue
        declared = [k for k in json.loads(path.read_text(encoding="utf-8")).get("properties", {})
                    if k not in ("$schema", "kind")]
        if sorted(declared) != sorted(ROOT_PROPERTIES[path.stem]):
            drift.append(f"{path.stem}: schema {sorted(declared)} != ROOT_PROPERTIES "
                         f"{sorted(ROOT_PROPERTIES[path.stem])}")
    return drift


def attribute_reference_drift() -> list[str]:
    """The embedded AUTHORED_ATTRIBUTE_REFERENCES must be what the schemas mark, and a
    property a schema marks must be read without touching the checker."""
    from check_example_references import AUTHORED_ATTRIBUTE_REFERENCES, attribute_reference_paths

    drift = []
    schemas = Path(__file__).resolve().parent.parent / "schemas"
    derived = attribute_reference_paths(schemas)
    if derived != AUTHORED_ATTRIBUTE_REFERENCES:
        drift.append(f"AUTHORED_ATTRIBUTE_REFERENCES {AUTHORED_ATTRIBUTE_REFERENCES} != schemas {derived}")
    with tempfile.TemporaryDirectory() as tmp:
        ref = {"$ref": "#/$defs/AttributeReference"}
        Path(tmp, "gameplay_effect.json").write_text(json.dumps({
            "properties": {"period": {"oneOf": [{"type": "number"}, {"$ref": "#/$defs/M"}]},
                           "weights": {"type": "object", "propertyNames": ref}},
            "$defs": {"M": {"properties": {"backingAttribute": ref}}, "AttributeReference": {"type": "string"}},
        }), encoding="utf-8")
        got = attribute_reference_paths(Path(tmp))
        want = {"gameplay_effect": (("period", "backingAttribute"), ("weights", "{key}"))}
        if got != want:
            drift.append(f"a marked property is not found: {got} != {want}")
    return drift


def format_spelling_mismatches() -> list[str]:
    """format_spelling writes each tolerated spelling as the format does, leaves the format's
    short forms as written, and leaves a place as written where the rewrite would hide an error."""
    from check_example_references import format_spelling

    cases = [
        ("gameplay_effect",
         {"id": "GE_Burn", "duration": {"policy": "HasDuration", "seconds": 6}, "period": {"seconds": 1},
          "modifiers": [{"attribute": "Health", "op": "add", "magnitude": -4},
                        {"attribute": "Health", "operation": "override", "magnitude": 1}]},
         {"name": "GE_Burn", "durationPolicy": "HasDuration", "duration": 6, "period": {"period": 1},
          "modifiers": [{"attribute": "Health", "operation": "Add", "magnitude": -4},
                        {"attribute": "Health", "operation": "Override", "magnitude": 1}]}),
        # The format's short forms stay as written: a number duration, an inferred policy.
        ("gameplay_effect", {"name": "GE_A", "duration": {"seconds": 3}, "period": 1},
         {"name": "GE_A", "duration": 3, "period": 1}),
        ("attribute_set", {"id": "Vitals", "attributes": {"Health": {"default": 1}, "Mana": {"base": 2, "max": "Vitals.Health"}}},
         {"name": "Vitals", "attributes": [{"name": "Health", "defaultBaseValue": 1},
                                           {"name": "Mana", "defaultBaseValue": 2, "max": "Vitals.Health"}]}),
        ("gameplay_controller", {"name": "GC", "attributeSets": ["Movement", {"set": "Vitals", "initial": {"Health": 1}}]},
         {"name": "GC", "attributeSets": ["Movement", {"name": "Vitals", "attributes": [{"name": "Health", "baseValue": 1}]}]}),
        ("gameplay_tag", {"tags": ["State.Alive", {"name": "State.Stunned"}]},
         {"tags": ["State.Alive", {"tag": "State.Stunned"}]}),
    ]
    # Left as written: both keys, an operation that is no operation, two value spellings,
    # a mapping value that is not an Attribute, a group beside durationPolicy, an empty group.
    unchanged = [
        ("gameplay_effect", {"name": "A", "id": "B"}),
        ("gameplay_effect", {"name": "A", "modifiers": [{"attribute": "H", "op": "add", "operation": "Add", "magnitude": 1}]}),
        ("gameplay_effect", {"name": "A", "modifiers": [{"attribute": "H", "op": "ADD", "magnitude": 1}]}),
        ("gameplay_effect", {"name": "A", "modifiers": [{"attribute": "H", "operation": "set", "magnitude": 1}]}),
        ("gameplay_effect", {"name": "A", "durationPolicy": "Infinite", "duration": {"seconds": 1}}),
        ("gameplay_effect", {"name": "A", "duration": {}}),
        ("gameplay_effect", {"name": "A", "duration": 1, "period": {"period": 1, "seconds": 1}}),
        ("attribute_set", {"name": "S", "attributes": [{"name": "A", "base": 1, "initial": 1}]}),
        ("attribute_set", {"name": "S", "attributes": {"A": 1}}),
        ("gameplay_tag", {"tags": [{"tag": "A.B", "name": "A.B"}]}),
        # A document with no type is returned unchanged.
        (None, {"id": "GE_A", "modifiers": [{"attribute": "H", "op": "add", "magnitude": 1}]}),
    ]
    found = []
    for kind, written, want in cases + [(k, d, d) for k, d in unchanged]:
        before = json.dumps(written)
        got = format_spelling(written, kind)
        if got != want:
            found.append(f"{kind} {before}: got {got}, expected {want}")
        if json.dumps(written) != before:
            found.append(f"{kind} {before}: the input was changed")
    return found


def expect(name: str, errors: list[str], *needles: str) -> bool:
    missing = [n for n in needles if not any(n in e for e in errors)]
    if needles and missing or not needles and errors:
        print(f"FAIL {name}: missing {missing}, got {errors}")
        return False
    print(f"ok   {name}")
    return True


def main() -> int:
    results = [
        expect(
            "scene references are checked",
            run(attr=ATTRIBUTE, reg=REGISTRY, scene=f"""
                $schema: {BASE}scene.json
                name: Arena
                placements:
                  - controller: Goblin
                    startupTags: [Faction.Player]
                    startupEffects: [{{effectClass: Missing_GE}}]
                    attributeOverrides: {{Mana: 10}}
                regions:
                  - name: Pit
                    shape: Sphere
                    origin: [0, 0, 0]
                    radius: 4
                    filter: {{excludeTags: [State.Immune]}}
                    grantedTags: [Zone.Hazard.Fire]
                spawnPoints:
                  - name: Respawn
                    tags: [Spawn.Player]
            """),
            "'Faction.Player'", "'Missing_GE'", "'Mana'", "'Zone.Hazard.Fire'", "'State.Immune'",
            "'Spawn.Player'",
        ),
        expect(
            "effect magnitudes and area tags are checked",
            run(attr=ATTRIBUTE, reg=REGISTRY, effect=f"""
                $schema: {BASE}gameplay_effect.json
                name: GE_Blast
                durationPolicy: Instant
                modifiers:
                  - attribute: Health
                    operation: Add
                    magnitude: {{type: AttributeBased, backingAttribute: AttackPower}}
                area:
                  shape: Sphere
                  radius: {{type: SetByCaller, dataTag: Data.Radius}}
                  requireTags: [Faction.Enemy]
                  excludeTags: [State.Dead]
            """),
            "'AttackPower'", "'Data.Radius'", "'State.Dead'",
        ),
        expect(
            "a magnitude's curve names a curve",
            run(attr=ATTRIBUTE, curve=f"""
                $schema: {BASE}curve.json
                name: DamageByLevel
                points: [{{in: 1, out: 10}}, {{in: 5, out: 50}}]
            """, effect=f"""
                $schema: {BASE}gameplay_effect.json
                name: GE_Blast
                durationPolicy: HasDuration
                duration: {{type: ScalableFloat, curve: MissingDurationCurve}}
                modifiers:
                  - attribute: Health
                    operation: Add
                    magnitude: {{type: ScalableFloat, curve: DamageByLevel}}
                  - attribute: Health
                    operation: Add
                    magnitude: {{type: ScalableFloat, value: 2, curve: MissingCurve}}
            """),
            "duration.curve 'MissingDurationCurve' names no curve",
            "modifiers.magnitude.curve 'MissingCurve' names no curve",
        ),
        expect(
            "a resolved curve is not reported",
            run(attr=ATTRIBUTE, curve=f"""
                $schema: {BASE}curve.json
                name: DamageByLevel
                points: [{{in: 1, out: 10}}]
            """, effect=f"""
                $schema: {BASE}gameplay_effect.json
                name: GE_Blast
                durationPolicy: Instant
                modifiers:
                  - attribute: Health
                    operation: Add
                    magnitude: {{type: ScalableFloat, curve: DamageByLevel}}
            """),
        ),
        expect(
            "curve points are in strictly ascending in and curve names are unique",
            run(falling=f"""
                $schema: {BASE}curve.json
                name: Falling
                points: [{{in: 5, out: 1}}, {{in: 1, out: 2}}]
            """, repeated=f"""
                $schema: {BASE}curve.json
                name: Repeated
                points: [{{in: 1, out: 1}}, {{in: 1, out: 2}}]
                ---
                $schema: {BASE}curve.json
                name: Repeated
                points: [{{in: 1, out: 1}}, {{in: 2, out: 2}}]
            """),
            "curve 'Falling' has points that are not in strictly ascending in",
            "curve 'Repeated' has points that are not in strictly ascending in",
            "curve 'Repeated' is already defined in",
        ),
        expect(
            "no registry is fine when no tag is used",
            run(attr=ATTRIBUTE, effect=f"""
                $schema: {BASE}gameplay_effect.json
                name: GE_Hit
                durationPolicy: Instant
                modifiers:
                  - attribute: Health
                    operation: Add
                    magnitude: {{type: ScalableFloat, value: -1}}
            """),
        ),
        expect(
            "no registry fails once a tag is used",
            run(attr=ATTRIBUTE, effect=f"""
                $schema: {BASE}gameplay_effect.json
                name: GE_Hit
                durationPolicy: Instant
                grantedTags: [State.Damaged]
            """),
            "no tag registry",
        ),
        expect(
            "task params.inputId is checked",
            run(reg=REGISTRY, jump=f"""
                $schema: {BASE}input_action.json
                name: Jump
                valueType: Digital
            """, ability=f"""
                $schema: {BASE}gameplay_ability.json
                name: GA_Charge
                tasks:
                  - type: WaitInputRelease
                    params: {{inputId: Charge}}
            """),
            "tasks.params.inputId 'Charge'",
        ),
        expect(
            "mapping bindings must be in the mapping's action set",
            run(jump=f"""
                $schema: {BASE}input_action.json
                name: Jump
                valueType: Digital
            """, steer=f"""
                $schema: {BASE}input_action.json
                name: Steer
                valueType: Axis1D
            """, sets=f"""
                $schema: {BASE}input_action_set.json
                name: OnFoot
                actions: [Jump]
                ---
                $schema: {BASE}input_action_set.json
                name: InVehicle
                actions: [Steer]
            """, mapping=f"""
                $schema: {BASE}input_mapping.json
                actionSet: OnFoot
                bindings:
                  - action: Jump
                    inputs: [{{device: Keyboard, input: Space}}]
                  - action: Steer
                    inputs: [{{device: Keyboard, input: A}}]
            """),
            "'Steer' is not in action set 'OnFoot'",
        ),
        expect(
            "json examples are checked",
            run(**{"ability.json": json.dumps({
                "$schema": f"{BASE}gameplay_ability.json",
                "name": "GA_Json",
                "cost": "MissingEffect",
            })}),
            "cost 'MissingEffect'",
        ),
        expect(
            "attribute bounds and set dependencies are checked",
            run(aset=f"""
                $schema: {BASE}attribute_set.json
                name: Vitals
                dependencies: [MissingSet]
                attributes:
                  - name: Health
                    defaultBaseValue: 100
                    min: MissingMin
                    max: MissingMax
            """),
            "Health.min 'MissingMin'", "Health.max 'MissingMax'",
            "dependencies 'MissingSet' names no attribute set",
        ),
        expect(
            "every effect reference is checked",
            run(attr=ATTRIBUTE, reg=REGISTRY, effect=f"""
                $schema: {BASE}gameplay_effect.json
                name: GE_Everything
                durationPolicy: HasDuration
                duration: {{type: AttributeBased, backingAttribute: MissingDurationAttr}}
                modifiers:
                  - attribute: MissingModAttr
                    operation: Add
                    magnitude: {{type: SetByCaller, dataTag: Data.Missing}}
                grantedAbilities:
                  - abilityClass: GA_Missing
                    inputId: MissingInput
                grantedTags: [State.MissingGranted]
                effectTags: [Gameplay.Effect.MissingEffectTag]
                applicationRequiredTags: [State.MissingRequired]
                applicationBlockedTags: [State.MissingBlocked]
                gameplayCues: [GameplayCue.Missing]
                area:
                  shape: Sphere
                  radius: {{type: AttributeBased, backingAttribute: MissingRadiusAttr}}
                  requireTags: [State.MissingAreaRequire]
            """),
            "duration.backingAttribute 'MissingDurationAttr'", "modifiers.attribute 'MissingModAttr'",
            "modifiers.magnitude.dataTag tag 'Data.Missing'",
            "grantedAbilities.abilityClass 'GA_Missing'", "grantedAbilities.inputId 'MissingInput'",
            "grantedTags tag 'State.MissingGranted'", "effectTags tag 'Gameplay.Effect.MissingEffectTag'",
            "applicationRequiredTags tag 'State.MissingRequired'",
            "applicationBlockedTags tag 'State.MissingBlocked'", "gameplayCues tag 'GameplayCue.Missing'",
            "area.radius.backingAttribute 'MissingRadiusAttr'",
            "area.requireTags tag 'State.MissingAreaRequire'",
        ),
        expect(
            "every ability reference is checked, including WaitAny children",
            run(attr=ATTRIBUTE, reg=REGISTRY, ability=f"""
                $schema: {BASE}gameplay_ability.json
                name: GA_Everything
                abilityTags: [Ability.MissingA]
                blockAbilitiesWithTags: [Ability.MissingB]
                cancelAbilitiesWithTags: [Ability.MissingC]
                activationRequiredTags: [State.MissingD]
                activationBlockedTags: [State.MissingE]
                activationOwnedTags: [State.MissingF]
                cooldown: GE_MissingCooldown
                tasks:
                  - type: ApplyEffectToOwner
                    params: {{effectClass: GE_MissingTaskEffect}}
                  - type: WaitGameplayEvent
                    params: {{eventTag: Event.Missing}}
                  - type: ApplyEffectToTarget
                    params: {{effectClass: GE_MissingTarget, requireTags: [State.MissingG], excludeTags: [State.MissingH]}}
                  - type: WaitAny
                    params:
                      tasks:
                        - type: WaitInputRelease
                          params: {{inputId: MissingNestedInput}}
                        - type: WaitTagAdded
                          params: {{tag: State.MissingNested}}
            """),
            "abilityTags tag 'Ability.MissingA'", "blockAbilitiesWithTags tag 'Ability.MissingB'",
            "cancelAbilitiesWithTags tag 'Ability.MissingC'",
            "activationRequiredTags tag 'State.MissingD'",
            "activationBlockedTags tag 'State.MissingE'", "activationOwnedTags tag 'State.MissingF'",
            "cooldown 'GE_MissingCooldown'", "tasks.params.effectClass 'GE_MissingTaskEffect'",
            "tasks.params.eventTag tag 'Event.Missing'", "tasks.params.effectClass 'GE_MissingTarget'",
            "tasks.params.requireTags tag 'State.MissingG'", "tasks.params.excludeTags tag 'State.MissingH'",
            "tasks.params.inputId 'MissingNestedInput'", "tasks.params.tag tag 'State.MissingNested'",
        ),
        expect(
            "cost must be Instant; cooldown must be durational and grant a cooldown tag",
            run(attr=ATTRIBUTE, reg=f"""
                $schema: {BASE}gameplay_tag.json
                tags:
                  - tag: State.Recovering
            """, effects=f"""
                $schema: {BASE}gameplay_effect.json
                name: GE_DrainCost
                durationPolicy: Infinite
                ---
                $schema: {BASE}gameplay_effect.json
                name: GE_InstantCooldown
                durationPolicy: Instant
                ---
                $schema: {BASE}gameplay_effect.json
                name: GE_UntaggedCooldown
                durationPolicy: HasDuration
                duration: {{type: ScalableFloat, value: 1}}
                grantedTags: [State.Recovering]
            """, abilities=f"""
                $schema: {BASE}gameplay_ability.json
                name: GA_One
                cost: GE_DrainCost
                cooldown: GE_InstantCooldown
                ---
                $schema: {BASE}gameplay_ability.json
                name: GA_Two
                cooldown: GE_UntaggedCooldown
            """),
            "cost 'GE_DrainCost' must be an Instant effect",
            "cooldown 'GE_InstantCooldown' must be a durational effect",
            "cooldown 'GE_InstantCooldown' grants no Cooldown.* tag",
            "cooldown 'GE_UntaggedCooldown' grants no Cooldown.* tag",
        ),
        expect(
            "a cost or cooldown that lists removeEffectsWithTags; the listed tags are registered",
            run(attr=ATTRIBUTE, reg=f"""
                $schema: {BASE}gameplay_tag.json
                tags:
                  - tag: Cooldown.Purge
                  - tag: State.Charged
            """, effects=f"""
                $schema: {BASE}gameplay_effect.json
                name: GE_SpendCharge
                durationPolicy: Instant
                removeEffectsWithTags: [State.Charged]
                ---
                $schema: {BASE}gameplay_effect.json
                name: GE_PurgeCooldown
                durationPolicy: HasDuration
                duration: {{type: ScalableFloat, value: 1}}
                grantedTags: [Cooldown.Purge]
                removeEffectsWithTags: [State.MissingRemoved]
            """, abilities=f"""
                $schema: {BASE}gameplay_ability.json
                name: GA_Purge
                cost: GE_SpendCharge
                cooldown: GE_PurgeCooldown
            """),
            "cost 'GE_SpendCharge' lists removeEffectsWithTags",
            "cooldown 'GE_PurgeCooldown' lists removeEffectsWithTags",
            "removeEffectsWithTags tag 'State.MissingRemoved' is not in the tag registry",
        ),
        expect(
            "every expirationEffects entry names an effect of the set (§9.2)",
            run(attr=ATTRIBUTE, effects=f"""
                $schema: {BASE}gameplay_effect.json
                name: GE_Stun
                durationPolicy: HasDuration
                duration: {{type: ScalableFloat, value: 2}}
                expirationEffects: [GE_StunImmunity, GE_Missing]
                ---
                $schema: {BASE}gameplay_effect.json
                name: GE_StunImmunity
                durationPolicy: HasDuration
                duration: {{type: ScalableFloat, value: 3}}
            """),
            "expirationEffects 'GE_Missing' names no effect",
        ),
        expect(
            "every controller reference is checked, and attributes are set-scoped",
            run(reg=REGISTRY, sets=f"""
                $schema: {BASE}attribute_set.json
                name: Vitals
                attributes:
                  - name: Health
                    defaultBaseValue: 100
                ---
                $schema: {BASE}attribute_set.json
                name: Offense
                attributes:
                  - name: AttackPower
                    defaultBaseValue: 10
            """, gc=f"""
                $schema: {BASE}gameplay_controller.json
                name: GC_Hero
                ownerActor: {{actorType: Hero}}
                attributeSets:
                  - name: MissingSet
                  - name: Vitals
                    attributes:
                      - name: MissingAttr
                      - name: AttackPower
                abilities:
                  - abilityClass: GA_MissingGrant
                    inputId: MissingGrantInput
                startupEffects:
                  - effectClass: GE_MissingActive
                ownedTags: [State.MissingOwned]
            """),
            "attributeSets.name 'MissingSet'", "attributeSets.attributes.name 'MissingAttr'",
            "'AttackPower' is not in attribute set 'Vitals'",
            "abilities.abilityClass 'GA_MissingGrant'", "abilities.inputId 'MissingGrantInput'",
            "startupEffects.effectClass 'GE_MissingActive'", "ownedTags tag 'State.MissingOwned'",
        ),
        expect(
            "string entries of the controller lists and the tag registry are checked as their long forms",
            run(reg=f"""
                $schema: {BASE}gameplay_tag.json
                tags:
                  - State.Alive
                  - State.Alive
            """, attr=ATTRIBUTE, gc=f"""
                $schema: {BASE}gameplay_controller.json
                name: GC_Hero
                attributeSets: [Vitals, MissingSet]
                abilities: [GA_MissingGrant]
                startupEffects: [GE_MissingActive]
                ownedTags: [State.Alive]
            """),
            "attributeSets.name 'MissingSet'", "abilities.abilityClass 'GA_MissingGrant'",
            "startupEffects.effectClass 'GE_MissingActive'", "tag 'State.Alive' is already defined",
        ),
        expect(
            "scene controllers, parents, region effects and filters are checked",
            run(reg=REGISTRY, scene=f"""
                $schema: {BASE}scene.json
                name: Level
                extends: [MissingParent]
                placements:
                  - controller: GC_Missing
                    startupEffects: [GE_MissingPlacementShort]
                regions:
                  - name: Mud
                    shape: Sphere
                    origin: [0, 0, 0]
                    radius: 2
                    appliedEffects: [GE_MissingRegionEffect]
                    filter: {{requireTags: [State.MissingRegionRequire]}}
            """),
            "extends 'MissingParent' names no scene", "placements.controller 'GC_Missing' names no controller",
            "placements.startupEffects.effectClass 'GE_MissingPlacementShort'",
            "regions.appliedEffects 'GE_MissingRegionEffect'",
            "regions.filter.requireTags tag 'State.MissingRegionRequire'",
        ),
        expect(
            "every input reference is checked",
            run(reg=REGISTRY, action=f"""
                $schema: {BASE}input_action.json
                name: Jump
                valueType: Digital
                tags: {{actionTags: [Input.MissingActionTag]}}
            """, aset=f"""
                $schema: {BASE}input_action_set.json
                name: OnFoot
                actions: [Jump, MissingAction]
                activationTags:
                  requiredTags: [State.MissingSetRequired]
                  blockedTags: [State.MissingSetBlocked]
            """, mapping=f"""
                $schema: {BASE}input_mapping.json
                actionSet: MissingActionSet
                bindings:
                  - action: MissingBoundAction
                    inputs: [{{device: Keyboard, input: A}}]
                    modifiers: [MissingModifier]
                    tags: {{requiredTags: [State.MissingBindingTag]}}
            """),
            "tags.actionTags tag 'Input.MissingActionTag'", "actions 'MissingAction'",
            "activationTags.requiredTags tag 'State.MissingSetRequired'",
            "activationTags.blockedTags tag 'State.MissingSetBlocked'",
            "actionSet 'MissingActionSet'", "bindings.action 'MissingBoundAction'",
            "bindings.modifiers 'MissingModifier'", "bindings.tags.requiredTags tag 'State.MissingBindingTag'",
        ),
        expect(
            "duplicate names are reported per kind",
            run(a=ATTRIBUTE, b=ATTRIBUTE, reg=f"""
                $schema: {BASE}gameplay_tag.json
                tags:
                  - tag: Faction.Enemy
                  - tag: Faction.Enemy
            """, effects=f"""
                $schema: {BASE}gameplay_effect.json
                name: GE_Twice
                durationPolicy: Instant
                ---
                $schema: {BASE}gameplay_effect.json
                name: GE_Twice
                durationPolicy: Instant
            """, abilities=f"""
                $schema: {BASE}gameplay_ability.json
                name: GA_Twice
                ---
                $schema: {BASE}gameplay_ability.json
                name: GA_Twice
            """, controllers=f"""
                $schema: {BASE}gameplay_controller.json
                name: GC_Twice
                ---
                $schema: {BASE}gameplay_controller.json
                name: GC_Twice
            """),
            "attribute 'Health' is already defined in", "tag 'Faction.Enemy' is already defined in",
            "effect 'GE_Twice' is already defined in", "ability 'GA_Twice' is already defined in",
            "controller 'GC_Twice' is already defined in",
        ),
        expect(
            "a pair of action set and platform has at most one mapping (§11.5)",
            run(sets=f"""
                $schema: {BASE}input_action_set.json
                name: OnFoot
                actions: []
                ---
                $schema: {BASE}input_action_set.json
                name: InVehicle
                actions: []
            """, pc_a=f"""
                $schema: {BASE}input_mapping.json
                actionSet: OnFoot
                platform: PC
                bindings: []
            """, pc_b=f"""
                $schema: {BASE}input_mapping.json
                actionSet: OnFoot
                platform: PC
                bindings: []
            """),
            "pc_a.yaml: input mapping for action set 'OnFoot' and platform 'PC' is repeated (§11.5)",
            "pc_b.yaml: input mapping for action set 'OnFoot' and platform 'PC' is repeated (§11.5)",
        ),
        expect(
            "a mapping with no platform is repeated like any other (§11.5)",
            run(sets=f"""
                $schema: {BASE}input_action_set.json
                name: OnFoot
                actions: []
                ---
                $schema: {BASE}input_action_set.json
                name: InVehicle
                actions: []
            """, any_a=f"""
                $schema: {BASE}input_mapping.json
                actionSet: OnFoot
                bindings: []
            """, any_b=f"""
                $schema: {BASE}input_mapping.json
                actionSet: OnFoot
                bindings: []
            """),
            "any_a.yaml: input mapping for action set 'OnFoot' and no platform is repeated (§11.5)",
            "any_b.yaml: input mapping for action set 'OnFoot' and no platform is repeated (§11.5)",
        ),
        expect(
            "a platform mapping and a platformless one for the same set are distinct pairs",
            run(sets=f"""
                $schema: {BASE}input_action_set.json
                name: OnFoot
                actions: []
                ---
                $schema: {BASE}input_action_set.json
                name: InVehicle
                actions: []
            """, pc=f"""
                $schema: {BASE}input_mapping.json
                actionSet: OnFoot
                platform: PC
                bindings: []
            """, any=f"""
                $schema: {BASE}input_mapping.json
                actionSet: OnFoot
                bindings: []
            """),
        ),
        expect(
            "the same platform for two action sets is two pairs",
            run(sets=f"""
                $schema: {BASE}input_action_set.json
                name: OnFoot
                actions: []
                ---
                $schema: {BASE}input_action_set.json
                name: InVehicle
                actions: []
            """, foot=f"""
                $schema: {BASE}input_mapping.json
                actionSet: OnFoot
                platform: PC
                bindings: []
            """, vehicle=f"""
                $schema: {BASE}input_mapping.json
                actionSet: InVehicle
                platform: PC
                bindings: []
            """),
        ),
        expect(
            "forward and backward on an Axis2D composite are reported (§11.5)",
            run(actions=f"""
                $schema: {BASE}input_action.json
                name: Move
                valueType: Axis2D
                ---
                $schema: {BASE}input_action_set.json
                name: OnFoot
                actions: [Move]
            """, keys=f"""
                $schema: {BASE}input_mapping.json
                actionSet: OnFoot
                bindings:
                  - action: Move
                    compositeInputs:
                        up: {{device: Keyboard, input: Keyboard.W}}
                        forward: {{device: Keyboard, input: Keyboard.E}}
                        backward: {{device: Keyboard, input: Keyboard.Q}}
            """),
            "keys.yaml: bindings.compositeInputs.forward is set for Axis2D action 'Move' (§11.5)",
            "keys.yaml: bindings.compositeInputs.backward is set for Axis2D action 'Move' (§11.5)",
        ),
        expect(
            "forward and backward on an Axis3D composite are fine",
            run(actions=f"""
                $schema: {BASE}input_action.json
                name: Move
                valueType: Axis3D
                ---
                $schema: {BASE}input_action_set.json
                name: OnFoot
                actions: [Move]
            """, keys=f"""
                $schema: {BASE}input_mapping.json
                actionSet: OnFoot
                bindings:
                  - action: Move
                    compositeInputs:
                        up: {{device: Keyboard, input: Keyboard.W}}
                        forward: {{device: Keyboard, input: Keyboard.E}}
                        backward: {{device: Keyboard, input: Keyboard.Q}}
            """),
        ),
        expect(
            "a vector input on a Digital or Axis1D binding is reported (§11.5)",
            run(actions=f"""
                $schema: {BASE}input_action.json
                name: Fire
                valueType: Digital
                ---
                $schema: {BASE}input_action.json
                name: Steer
                valueType: Axis1D
                ---
                $schema: {BASE}input_action.json
                name: Move
                valueType: Axis2D
                ---
                $schema: {BASE}input_action_set.json
                name: OnFoot
                actions: [Fire, Steer, Move]
            """, pads=f"""
                $schema: {BASE}input_mapping.json
                actionSet: OnFoot
                bindings:
                  - action: Fire
                    inputs: [{{device: Mouse, input: Mouse.Axis}}]
                  - action: Steer
                    inputs: [{{device: Gamepad, input: Gamepad.LeftStick}}]
                  - action: Steer
                    inputs: [{{device: Gamepad, input: Gamepad.LeftStick.X}}]
                  - action: Move
                    inputs: [{{device: Gamepad, input: Gamepad.RightStick}}]
            """),
            "pads.yaml: bindings.inputs names vector input 'Mouse.Axis' for Digital action 'Fire' (§11.5)",
            "pads.yaml: bindings.inputs names vector input 'Gamepad.LeftStick' for Axis1D action 'Steer' (§11.5)",
        ),
        expect(
            "an input modifier's curvePoints share no in (§11.6)",
            run(mods=f"""
                $schema: {BASE}input_modifier.json
                name: Twice
                type: ResponseCurve
                params:
                  curveType: Custom
                  curvePoints: [{{in: 0.5, out: 0.2}}, {{in: 0, out: 0}}, {{in: 0.5, out: 0.8}}]
                ---
                $schema: {BASE}input_modifier.json
                name: Unordered
                type: ResponseCurve
                params:
                  curveType: Custom
                  curvePoints: [{{in: 1, out: 1}}, {{in: 0, out: 0}}]
            """),
            "mods.yaml: input modifier 'Twice' has curvePoints with a repeated in (§11.6)",
        ),
        expect(
            "an attribute written as a document of its own is not an entity (§6.2)",
            run(attr=f"""
                $schema: {BASE}attribute.json
                name: Mana
                defaultBaseValue: 100
            """),
            "$schema 'attribute' is not a UGAS entity schema",
        ),
        expect(
            "an override must name an attribute the placement's controller registers",
            run(attr=ATTRIBUTE, combat=f"""
                $schema: {BASE}attribute_set.json
                name: Combat
                attributes:
                  - name: Armor
                    defaultBaseValue: 0
            """, gc=f"""
                $schema: {BASE}gameplay_controller.json
                name: Crate
                ownerActor: {{actorType: Prop}}
                attributeSets:
                  - name: Combat
            """, scene=f"""
                $schema: {BASE}scene.json
                name: Yard
                placements:
                  - controller: Crate
                    attributeOverrides: {{Armor: 5, Health: 60}}
            """),
            "placements.attributeOverrides 'Health' is not registered by controller 'Crate'",
        ),
        expect(
            "an override on a registered attribute is fine",
            run(attr=ATTRIBUTE, gc=f"""
                $schema: {BASE}gameplay_controller.json
                name: Goblin
                ownerActor: {{actorType: Enemy}}
                attributeSets:
                  - name: Vitals
            """, scene=f"""
                $schema: {BASE}scene.json
                name: Yard
                placements:
                  - controller: Goblin
                    attributeOverrides: {{Health: 60}}
            """),
        ),
        expect(
            "a document with an unknown $schema is reported, not skipped",
            run(typo=f"""
                $schema: {BASE}gameplay_efect.json
                name: GE_Typo
                durationPolicy: Instant
            """),
            "$schema 'gameplay_efect' is not a UGAS entity schema",
        ),
        expect(
            "a document typed by kind alone is checked",
            run(attr=ATTRIBUTE, reg=REGISTRY, effect="""
                kind: GameplayEffect
                name: GE_KindOnly
                durationPolicy: Instant
                modifiers:
                  - attribute: MissingKindAttr
                    operation: Add
                    magnitude: 1
            """),
            "modifiers.attribute 'MissingKindAttr' names no attribute",
        ),
        expect(
            "kind decides over a $schema that names another type",
            run(attr=ATTRIBUTE, reg=REGISTRY, effect=f"""
                $schema: {BASE}curve.json
                kind: GameplayEffect
                name: GE_KindDecides
                durationPolicy: Instant
                grantedTags: [State.MissingKindTag]
            """),
            "grantedTags tag 'State.MissingKindTag' is not in the tag registry",
        ),
        expect(
            "a document with an unknown kind is reported, not skipped",
            run(typo=f"""
                $schema: {BASE}gameplay_effect.json
                kind: GameplaySpell
                name: GE_Typo
                durationPolicy: Instant
            """),
            "kind 'GameplaySpell' is not a UGAS document kind",
        ),
        expect(
            "a save document is a known kind, and no reference rule reads it yet (§14)",
            run(snapshot=f"""
                $schema: {BASE}gc_snapshot.json
                version: 1
                ownerActorId: hero
                attributeSets: []
                activeEffects:
                  - {{handle: "1", effectClass: GE_Nope, durationPolicy: Infinite, level: 1}}
                grantedAbilities: []
            """, world=f"""
                $schema: {BASE}world_save.json
                version: 1
                scene: Nowhere
                time: 0
                instances: []
            """),
        ),
        expect(
            "a typed document with none of its root properties gets a note, not an error",
            run_notes(old=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Old
                DurationPolicy: Instant
            """, new=f"""
                kind: GameplayEffect
                name: GE_New
                durationPolicy: Instant
            """),
            "old.yaml: none of the root properties of gameplay_effect",
        ),
        expect(
            "that document is no error",
            run(old=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Old
                DurationPolicy: Instant
            """),
        ),
        expect(
            "a schema-valid document gets no note",
            run_notes(attr=ATTRIBUTE, reg=REGISTRY),
        ),
        expect(
            "a Multiply factor below 0, of 0 or of 1 gets a note (§5.3): likely data written as the change",
            run_notes(attr=ATTRIBUTE, ge=MULTIPLY_NOTES),
            "ge.yaml: GE_Old: Multiply on Health has a negative factor: the value changes sign. A cut is written below 1 (0.75 for -25%)",
            "ge.yaml: GE_Old: Multiply on Health has factor 0: the value is 0 while the effect applies. No change is 1",
            "ge.yaml: GE_Old: Multiply on Health has factor 1: it changes nothing. +100% is 2",
        ),
        expect(
            "a factor of 0 or 1 under op, or written multiply, gets the same note (§9.4)",
            run_notes(attr=ATTRIBUTE, ge=MULTIPLY_NOTES_OP),
            "ge.yaml: GE_Old: Multiply on Health has factor 0: the value is 0 while the effect applies. No change is 1",
            "ge.yaml: GE_Old: Multiply on Health has factor 1: it changes nothing. +100% is 2",
        ),
        expect(
            "only those three static values get a note",
            [] if len([n for n in run_notes(attr=ATTRIBUTE, ge=MULTIPLY_NOTES) if "Multiply" in n]) == 3
            else run_notes(attr=ATTRIBUTE, ge=MULTIPLY_NOTES),
        ),
        expect(
            "a Multiply note is no error (and the parity capture sees it)",
            run(attr=ATTRIBUTE, ge=MULTIPLY_NOTES),
        ),
        expect(
            "a nonexistent directory fails",
            ["not a directory"] if main_exit(["/nonexistent/ugas-pack"]) == 1 else [],
            "not a directory",
        ),
        expect(
            "short kind values type a document; an effects entry names an effect (§1.3, §8)",
            run(ge="""
                kind: Effect
                name: GE_Burn
                duration: 3
            """, ga="""
                kind: Ability
                name: GA_Fire
                effects:
                  - GE_Burn
                  - {effect: GE_Nope, target: Target}
            """),
            "ga.yaml: effects.effect 'GE_Nope' names no effect",
        ),
        expect(
            "a cost with no durationPolicy and no duration is Instant; with a duration it is not (§9.2)",
            run(cost="""
                kind: Effect
                name: GE_Cost
            """, slow="""
                kind: Effect
                name: GE_SlowCost
                duration: 2
            """, ga="""
                kind: Ability
                name: GA_A
                cost: GE_Cost
            """, gb="""
                kind: Ability
                name: GA_B
                cost: GE_SlowCost
            """),
            "gb.yaml: cost 'GE_SlowCost' must be an Instant effect",
        ),
        expect(
            "a qualified attribute reference resolves like the bare name (§6.5)",
            run(vitals="""
                kind: AttributeSet
                name: Vitals
                attributes:
                  - {name: Health, defaultBaseValue: 100, max: Vitals.MaxHealth}
                  - {name: MaxHealth, defaultBaseValue: 100}
            """, wallet="""
                kind: AttributeSet
                name: Wallet
                attributes:
                  - {name: Cash, defaultBaseValue: 0}
            """, ge="""
                kind: Effect
                name: GE_Pay
                duration: {policy: HasDuration, seconds: 2}
                modifiers:
                  - attribute: Vitals.Health
                    operation: Add
                    magnitude: {type: AttributeBased, backingAttribute: Wallet.Cash}
            """, gc="""
                kind: Controller
                name: GC_Hero
                attributeSets:
                  - name: Vitals
                    attributes: [{name: Vitals.Health, baseValue: 50}]
            """),
        ),
        expect(
            "a qualified attribute reference names a defined set that declares it, with one dot (§6.5)",
            run(vitals="""
                kind: AttributeSet
                name: Vitals
                attributes:
                  - {name: Health, defaultBaseValue: 100, max: Vitals.MaxHealth}
                  - {name: MaxHealth, defaultBaseValue: 100}
            """, wallet="""
                kind: AttributeSet
                name: Wallet
                attributes:
                  - {name: Cash, defaultBaseValue: 0}
            """, ge="""
                kind: Effect
                name: GE_Pay
                modifiers:
                  - {attribute: Purse.Cash, operation: Add, magnitude: 1}
                  - {attribute: Vitals.Cash, operation: Add, magnitude: 1}
                  - {attribute: Vitals.Health.Max, operation: Add, magnitude: 1}
                  - {attribute: Vitals.Mana, operation: Add, magnitude: 1}
            """),
            "ge.yaml: modifiers.attribute 'Purse.Cash' names set 'Purse', which is not defined",
            "ge.yaml: modifiers.attribute 'Vitals.Cash': attribute 'Cash' is not declared in set 'Vitals' (it is declared in 'Wallet')",
            "ge.yaml: modifiers.attribute 'Vitals.Health.Max' has more than one dot",
            "ge.yaml: modifiers.attribute 'Vitals.Mana': attribute 'Mana' is not declared in set 'Vitals'",
        ),
        expect(
            "a cost whose duration group says Instant is Instant; a group with seconds only is not (§8.3, §9.2)",
            run(cost="""
                kind: Effect
                name: GE_Cost
                duration: {policy: Instant}
            """, slow="""
                kind: Effect
                name: GE_SlowCost
                duration: {seconds: 2}
            """, ga="""
                kind: Ability
                name: GA_A
                cost: GE_Cost
            """, gb="""
                kind: Ability
                name: GA_B
                cost: GE_SlowCost
            """),
            "gb.yaml: cost 'GE_SlowCost' must be an Instant effect",
        ),
        expect(
            "a reference to a document named by id resolves (§1.3)",
            run(vitals="""
                kind: AttributeSet
                id: Vitals
                attributes:
                  - {name: Health, default: 100}
            """, ge="""
                kind: Effect
                id: GE_Heal
                modifiers:
                  - {attribute: Vitals.Health, operation: Add, magnitude: 5}
            """, ga="""
                kind: Ability
                id: GA_Heal
                effects: [GE_Heal]
            """, gc="""
                kind: Controller
                id: GC_Hero
                attributeSets: [Vitals]
                abilities: [GA_Heal]
                startupEffects: [GE_Heal]
            """),
        ),
        expect(
            "an id equal to another document's name is a duplicate (§1.3)",
            run(a="""
                kind: Effect
                name: GE_Heal
            """, b="""
                kind: Effect
                id: GE_Heal
            """),
            "b.yaml: effect 'GE_Heal' is already defined in",
        ),
        expect(
            "an attribute declared in a mapping is found by a modifier and a qualified reference (§6.5)",
            run(vitals="""
                kind: AttributeSet
                id: Vitals
                attributes:
                  MaxHealth: {default: 100}
                  Health: {base: 100, max: Vitals.MaxHealth}
            """, ge="""
                kind: Effect
                name: GE_Heal
                modifiers:
                  - {attribute: Health, operation: Add, magnitude: 5}
                  - {attribute: Vitals.MaxHealth, operation: Add, magnitude: 5}
            """, gc="""
                kind: Controller
                name: GC_Hero
                attributeSets:
                  - set: Vitals
                    initial: {Vitals.Health: 80, MaxHealth: 120}
            """),
        ),
        expect(
            "a YAML mapping that writes a key twice is refused, not read as its last value",
            run(vitals="""
                kind: AttributeSet
                name: Vitals
                attributes:
                  Health: {defaultBaseValue: 1}
                  Health: {defaultBaseValue: 2}
            """),
            "vitals.yaml: key 'Health' is written twice (line 6)",
        ),
        expect(
            "an attribute declared in a mapping is a duplicate of one in a list (§6.5)",
            run(a="""
                kind: AttributeSet
                name: A
                attributes:
                  Health: {default: 100}
            """, b="""
                kind: AttributeSet
                name: B
                attributes:
                  - {name: Health, default: 100}
            """),
            "b.yaml: attribute 'Health' is already defined in",
        ),
        expect(
            "an initial key the set does not declare is reported like the list form (§4.6)",
            run(vitals="""
                kind: AttributeSet
                name: Vitals
                attributes:
                  Health: {default: 100}
            """, combat="""
                kind: AttributeSet
                name: Combat
                attributes:
                  Armor: {default: 0}
            """, gc="""
                kind: Controller
                name: GC_Hero
                attributeSets:
                  - {name: Vitals, initial: {Armor: 5, Stamina: 3, Combat.Health: 1}}
                  - {set: Combat, attributes: [{name: Health, baseValue: 1}]}
            """),
            "attributeSets.initial 'Armor' is not in attribute set 'Vitals'",
            "attributeSets.initial 'Stamina' names no attribute",
            "attributeSets.initial 'Combat.Health': attribute 'Health' is not declared in set 'Combat'",
            "attributeSets.attributes.name 'Health' is not in attribute set 'Combat'",
        ),
        expect(
            "an attributeSets entry with neither name nor set is named, not printed as None (§4.6)",
            run(gc="""
                kind: Controller
                name: GC_Hero
                attributeSets:
                  - attributes: [{name: Health, baseValue: 1}]
            """),
            "gc.yaml: an attributeSets entry writes neither name nor set",
        ),
        expect(
            "a tag entry written with name declares its tag (§7)",
            run(tags="""
                kind: TagRegistry
                tags:
                  - name: State.Boss.Engaged
                  - tag: State.Dead
            """, gc="""
                kind: Controller
                name: GC_Boss
                attributeSets: []
                ownedTags: [State.Boss.Engaged, State.Dead]
            """),
        ),
        expect(
            "a tag written with name and again with tag is a duplicate (§7)",
            run(tags="""
                kind: TagRegistry
                tags:
                  - name: State.Dead
                  - tag: State.Dead
            """),
            "tag 'State.Dead' is already defined in",
        ),
        expect(
            # Tolerated spellings resolve; each gets a form note (held to formNotes by parity.test.mjs).
            "a set written in tolerated spellings resolves",
            run(reg="""
                kind: TagRegistry
                id: CoreTags
                tags:
                  - State.Alive
                  - {name: State.Burning}
            """, vitals="""
                kind: AttributeSet
                id: Vitals
                attributes: [{name: Health, initial: 100}]
            """, ge="""
                kind: GameplayEffect
                id: GE_Burn
                duration: {policy: HasDuration, seconds: 6}
                period: {seconds: 1}
                grantedTags: [State.Burning]
                modifiers:
                  - {attribute: Health, op: add, magnitude: -4}
                  - {attribute: Health, operation: override, magnitude: 1}
            """),
        ),
        expect(
            "format_spelling rewrites the tolerated spellings only, and none that would hide an error",
            format_spelling_mismatches(),
        ),
        expect(
            "the attribute references are the properties the schemas mark as AttributeReference",
            attribute_reference_drift(),
        ),
        expect(
            "ROOT_PROPERTIES lists the root properties of every schema",
            root_property_drift(),
        ),
        expect(
            "the shipped examples resolve",
            check(Path(__file__).resolve().parent.parent / "schemas" / "examples"),
        ),
    ]
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
