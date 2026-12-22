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
from check_example_references import check, main as checker_main  # noqa: E402

BASE = "https://ugas.jbltx.com/0/schemas/"

ATTRIBUTE = f"""
$schema: {BASE}attribute_set.json
Name: Vitals
Attributes:
  - Name: Health
    DefaultBaseValue: 100
"""
REGISTRY = f"""
$schema: {BASE}gameplay_tag.json
Tags:
  - Tag: Faction.Enemy
"""


def run(**files: str) -> list[str]:
    with tempfile.TemporaryDirectory() as tmp:
        for name, body in files.items():
            Path(tmp, name if "." in name else f"{name}.yaml").write_text(textwrap.dedent(body), encoding="utf-8")
        return check(Path(tmp))


def main_exit(argv: list[str]) -> int:
    """Exit code of the checker's CLI entry point, with its output silenced."""
    import contextlib
    import io

    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        return checker_main(argv)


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
                Name: Arena
                Placements:
                  - Controller: Goblin
                    StartupTags: [Faction.Player]
                    StartupEffects: [{{EffectClass: Missing_GE}}]
                    AttributeOverrides: {{Mana: 10}}
                Regions:
                  - Name: Pit
                    Shape: Sphere
                    Origin: [0, 0, 0]
                    Radius: 4
                    Filter: {{ExcludeTags: [State.Immune]}}
                    GrantedTags: [Zone.Hazard.Fire]
                SpawnPoints:
                  - Name: Respawn
                    Tags: [Spawn.Player]
            """),
            "'Faction.Player'", "'Missing_GE'", "'Mana'", "'Zone.Hazard.Fire'", "'State.Immune'",
            "'Spawn.Player'",
        ),
        expect(
            "effect magnitudes and area tags are checked",
            run(attr=ATTRIBUTE, reg=REGISTRY, effect=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Blast
                DurationPolicy: Instant
                Modifiers:
                  - Attribute: Health
                    Operation: Add
                    Magnitude: {{Type: AttributeBased, BackingAttribute: AttackPower}}
                Area:
                  Shape: Sphere
                  Radius: {{Type: SetByCaller, DataTag: Data.Radius}}
                  RequireTags: [Faction.Enemy]
                  ExcludeTags: [State.Dead]
            """),
            "'AttackPower'", "'Data.Radius'", "'State.Dead'",
        ),
        expect(
            "a magnitude's Curve names a curve",
            run(attr=ATTRIBUTE, curve=f"""
                $schema: {BASE}curve.json
                Name: DamageByLevel
                Points: [{{In: 1, Out: 10}}, {{In: 5, Out: 50}}]
            """, effect=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Blast
                DurationPolicy: HasDuration
                Duration: {{Type: ScalableFloat, Curve: MissingDurationCurve}}
                Modifiers:
                  - Attribute: Health
                    Operation: Add
                    Magnitude: {{Type: ScalableFloat, Curve: DamageByLevel}}
                  - Attribute: Health
                    Operation: Add
                    Magnitude: {{Type: ScalableFloat, Value: 2, Curve: MissingCurve}}
            """),
            "Duration.Curve 'MissingDurationCurve' names no curve",
            "Modifiers.Magnitude.Curve 'MissingCurve' names no curve",
        ),
        expect(
            "a resolved Curve is not reported",
            run(attr=ATTRIBUTE, curve=f"""
                $schema: {BASE}curve.json
                Name: DamageByLevel
                Points: [{{In: 1, Out: 10}}]
            """, effect=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Blast
                DurationPolicy: Instant
                Modifiers:
                  - Attribute: Health
                    Operation: Add
                    Magnitude: {{Type: ScalableFloat, Curve: DamageByLevel}}
            """),
        ),
        expect(
            "curve points are in strictly ascending In and curve names are unique",
            run(falling=f"""
                $schema: {BASE}curve.json
                Name: Falling
                Points: [{{In: 5, Out: 1}}, {{In: 1, Out: 2}}]
            """, repeated=f"""
                $schema: {BASE}curve.json
                Name: Repeated
                Points: [{{In: 1, Out: 1}}, {{In: 1, Out: 2}}]
                ---
                $schema: {BASE}curve.json
                Name: Repeated
                Points: [{{In: 1, Out: 1}}, {{In: 2, Out: 2}}]
            """),
            "curve 'Falling' has Points that are not in strictly ascending In",
            "curve 'Repeated' has Points that are not in strictly ascending In",
            "curve 'Repeated' is already defined in",
        ),
        expect(
            "no registry is fine when no tag is used",
            run(attr=ATTRIBUTE, effect=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Hit
                DurationPolicy: Instant
                Modifiers:
                  - Attribute: Health
                    Operation: Add
                    Magnitude: {{Type: ScalableFloat, Value: -1}}
            """),
        ),
        expect(
            "no registry fails once a tag is used",
            run(attr=ATTRIBUTE, effect=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Hit
                DurationPolicy: Instant
                GrantedTags: [State.Damaged]
            """),
            "no tag registry",
        ),
        expect(
            "task Params.InputID is checked",
            run(reg=REGISTRY, jump=f"""
                $schema: {BASE}input_action.json
                Name: Jump
                ValueType: Digital
            """, ability=f"""
                $schema: {BASE}gameplay_ability.json
                Name: GA_Charge
                Tasks:
                  - Type: WaitInputRelease
                    Params: {{InputID: Charge}}
            """),
            "Tasks.Params.InputID 'Charge'",
        ),
        expect(
            "mapping bindings must be in the mapping's action set",
            run(jump=f"""
                $schema: {BASE}input_action.json
                Name: Jump
                ValueType: Digital
            """, steer=f"""
                $schema: {BASE}input_action.json
                Name: Steer
                ValueType: Axis1D
            """, sets=f"""
                $schema: {BASE}input_action_set.json
                Name: OnFoot
                Actions: [Jump]
                ---
                $schema: {BASE}input_action_set.json
                Name: InVehicle
                Actions: [Steer]
            """, mapping=f"""
                $schema: {BASE}input_mapping.json
                ActionSet: OnFoot
                Bindings:
                  - Action: Jump
                    Inputs: [{{Device: Keyboard, Input: Space}}]
                  - Action: Steer
                    Inputs: [{{Device: Keyboard, Input: A}}]
            """),
            "'Steer' is not in action set 'OnFoot'",
        ),
        expect(
            "json examples are checked",
            run(**{"ability.json": json.dumps({
                "$schema": f"{BASE}gameplay_ability.json",
                "Name": "GA_Json",
                "Cost": "MissingEffect",
            })}),
            "Cost 'MissingEffect'",
        ),
        expect(
            "attribute bounds and set dependencies are checked",
            run(aset=f"""
                $schema: {BASE}attribute_set.json
                Name: Vitals
                Dependencies: [MissingSet]
                Attributes:
                  - Name: Health
                    DefaultBaseValue: 100
                    Clamping: {{Min: MissingMin, Max: MissingMax}}
            """),
            "Health.Clamping.Min 'MissingMin'", "Health.Clamping.Max 'MissingMax'",
            "Dependencies 'MissingSet' names no attribute set",
        ),
        expect(
            "every effect reference is checked",
            run(attr=ATTRIBUTE, reg=REGISTRY, effect=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Everything
                DurationPolicy: HasDuration
                Duration: {{Type: AttributeBased, BackingAttribute: MissingDurationAttr}}
                Modifiers:
                  - Attribute: MissingModAttr
                    Operation: Add
                    Magnitude: {{Type: SetByCaller, DataTag: Data.Missing}}
                GrantedAbilities:
                  - AbilityClass: GA_Missing
                    InputID: MissingInput
                GrantedTags: [State.MissingGranted]
                EffectTags: [Gameplay.Effect.MissingEffectTag]
                ApplicationRequiredTags: [State.MissingRequired]
                ApplicationBlockedTags: [State.MissingBlocked]
                GameplayCues: [GameplayCue.Missing]
                Area:
                  Shape: Sphere
                  Radius: {{Type: AttributeBased, BackingAttribute: MissingRadiusAttr}}
                  RequireTags: [State.MissingAreaRequire]
            """),
            "Duration.BackingAttribute 'MissingDurationAttr'", "Modifiers.Attribute 'MissingModAttr'",
            "Modifiers.Magnitude.DataTag tag 'Data.Missing'",
            "GrantedAbilities.AbilityClass 'GA_Missing'", "GrantedAbilities.InputID 'MissingInput'",
            "GrantedTags tag 'State.MissingGranted'", "EffectTags tag 'Gameplay.Effect.MissingEffectTag'",
            "ApplicationRequiredTags tag 'State.MissingRequired'",
            "ApplicationBlockedTags tag 'State.MissingBlocked'", "GameplayCues tag 'GameplayCue.Missing'",
            "Area.Radius.BackingAttribute 'MissingRadiusAttr'",
            "Area.RequireTags tag 'State.MissingAreaRequire'",
        ),
        expect(
            "every ability reference is checked, including WaitAny children",
            run(attr=ATTRIBUTE, reg=REGISTRY, ability=f"""
                $schema: {BASE}gameplay_ability.json
                Name: GA_Everything
                Tags:
                  AbilityTags: [Ability.MissingA]
                  BlockAbilitiesWithTags: [Ability.MissingB]
                  CancelAbilitiesWithTags: [Ability.MissingC]
                  ActivationRequiredTags: [State.MissingD]
                  ActivationBlockedTags: [State.MissingE]
                  ActivationOwnedTags: [State.MissingF]
                Cooldown: GE_MissingCooldown
                Tasks:
                  - Type: ApplyEffectToOwner
                    Params: {{EffectClass: GE_MissingTaskEffect}}
                  - Type: WaitGameplayEvent
                    Params: {{EventTag: Event.Missing}}
                  - Type: ApplyEffectToTarget
                    Params: {{EffectClass: GE_MissingTarget, RequireTags: [State.MissingG], ExcludeTags: [State.MissingH]}}
                  - Type: WaitAny
                    Params:
                      Tasks:
                        - Type: WaitInputRelease
                          Params: {{InputID: MissingNestedInput}}
                        - Type: WaitTagAdded
                          Params: {{Tag: State.MissingNested}}
            """),
            "Tags.AbilityTags tag 'Ability.MissingA'", "Tags.BlockAbilitiesWithTags tag 'Ability.MissingB'",
            "Tags.CancelAbilitiesWithTags tag 'Ability.MissingC'",
            "Tags.ActivationRequiredTags tag 'State.MissingD'",
            "Tags.ActivationBlockedTags tag 'State.MissingE'", "Tags.ActivationOwnedTags tag 'State.MissingF'",
            "Cooldown 'GE_MissingCooldown'", "Tasks.Params.EffectClass 'GE_MissingTaskEffect'",
            "Tasks.Params.EventTag tag 'Event.Missing'", "Tasks.Params.EffectClass 'GE_MissingTarget'",
            "Tasks.Params.RequireTags tag 'State.MissingG'", "Tasks.Params.ExcludeTags tag 'State.MissingH'",
            "Tasks.Params.InputID 'MissingNestedInput'", "Tasks.Params.Tag tag 'State.MissingNested'",
        ),
        expect(
            "cost must be Instant; cooldown must be durational and grant a Cooldown tag",
            run(attr=ATTRIBUTE, reg=f"""
                $schema: {BASE}gameplay_tag.json
                Tags:
                  - Tag: State.Recovering
            """, effects=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_DrainCost
                DurationPolicy: Infinite
                ---
                $schema: {BASE}gameplay_effect.json
                Name: GE_InstantCooldown
                DurationPolicy: Instant
                ---
                $schema: {BASE}gameplay_effect.json
                Name: GE_UntaggedCooldown
                DurationPolicy: HasDuration
                Duration: {{Type: ScalableFloat, Value: 1}}
                GrantedTags: [State.Recovering]
            """, abilities=f"""
                $schema: {BASE}gameplay_ability.json
                Name: GA_One
                Cost: GE_DrainCost
                Cooldown: GE_InstantCooldown
                ---
                $schema: {BASE}gameplay_ability.json
                Name: GA_Two
                Cooldown: GE_UntaggedCooldown
            """),
            "Cost 'GE_DrainCost' must be an Instant effect",
            "Cooldown 'GE_InstantCooldown' must be a durational effect",
            "Cooldown 'GE_InstantCooldown' grants no Cooldown.* tag",
            "Cooldown 'GE_UntaggedCooldown' grants no Cooldown.* tag",
        ),
        expect(
            "a cost or cooldown that lists RemoveEffectsWithTags; the listed tags are registered",
            run(attr=ATTRIBUTE, reg=f"""
                $schema: {BASE}gameplay_tag.json
                Tags:
                  - Tag: Cooldown.Purge
                  - Tag: State.Charged
            """, effects=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_SpendCharge
                DurationPolicy: Instant
                RemoveEffectsWithTags: [State.Charged]
                ---
                $schema: {BASE}gameplay_effect.json
                Name: GE_PurgeCooldown
                DurationPolicy: HasDuration
                Duration: {{Type: ScalableFloat, Value: 1}}
                GrantedTags: [Cooldown.Purge]
                RemoveEffectsWithTags: [State.MissingRemoved]
            """, abilities=f"""
                $schema: {BASE}gameplay_ability.json
                Name: GA_Purge
                Cost: GE_SpendCharge
                Cooldown: GE_PurgeCooldown
            """),
            "Cost 'GE_SpendCharge' lists RemoveEffectsWithTags",
            "Cooldown 'GE_PurgeCooldown' lists RemoveEffectsWithTags",
            "RemoveEffectsWithTags tag 'State.MissingRemoved' is not in the tag registry",
        ),
        expect(
            "every ExpirationEffects entry names an effect of the set (§9.2)",
            run(attr=ATTRIBUTE, effects=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Stun
                DurationPolicy: HasDuration
                Duration: {{Type: ScalableFloat, Value: 2}}
                ExpirationEffects: [GE_StunImmunity, GE_Missing]
                ---
                $schema: {BASE}gameplay_effect.json
                Name: GE_StunImmunity
                DurationPolicy: HasDuration
                Duration: {{Type: ScalableFloat, Value: 3}}
            """),
            "ExpirationEffects 'GE_Missing' names no effect",
        ),
        expect(
            "every controller reference is checked, and attributes are set-scoped",
            run(reg=REGISTRY, sets=f"""
                $schema: {BASE}attribute_set.json
                Name: Vitals
                Attributes:
                  - Name: Health
                    DefaultBaseValue: 100
                ---
                $schema: {BASE}attribute_set.json
                Name: Offense
                Attributes:
                  - Name: AttackPower
                    DefaultBaseValue: 10
            """, gc=f"""
                $schema: {BASE}gameplay_controller.json
                Name: GC_Hero
                OwnerActor: {{ActorType: Hero}}
                AttributeSets:
                  - Name: MissingSet
                  - Name: Vitals
                    Attributes:
                      - Name: MissingAttr
                      - Name: AttackPower
                GrantedAbilities:
                  - AbilityClass: GA_MissingGrant
                    InputID: MissingGrantInput
                StartupEffects:
                  - EffectClass: GE_MissingActive
                OwnedTags: [State.MissingOwned]
            """),
            "AttributeSets.Name 'MissingSet'", "AttributeSets.Attributes.Name 'MissingAttr'",
            "'AttackPower' is not in attribute set 'Vitals'",
            "GrantedAbilities.AbilityClass 'GA_MissingGrant'", "GrantedAbilities.InputID 'MissingGrantInput'",
            "StartupEffects.EffectClass 'GE_MissingActive'", "OwnedTags tag 'State.MissingOwned'",
        ),
        expect(
            "string entries of the controller lists and the tag registry are checked as their long forms",
            run(reg=f"""
                $schema: {BASE}gameplay_tag.json
                Tags:
                  - State.Alive
                  - State.Alive
            """, attr=ATTRIBUTE, gc=f"""
                $schema: {BASE}gameplay_controller.json
                Name: GC_Hero
                AttributeSets: [Vitals, MissingSet]
                GrantedAbilities: [GA_MissingGrant]
                StartupEffects: [GE_MissingActive]
                OwnedTags: [State.Alive]
            """),
            "AttributeSets.Name 'MissingSet'", "GrantedAbilities.AbilityClass 'GA_MissingGrant'",
            "StartupEffects.EffectClass 'GE_MissingActive'", "tag 'State.Alive' is already defined",
        ),
        expect(
            "scene controllers, parents, region effects and filters are checked",
            run(reg=REGISTRY, scene=f"""
                $schema: {BASE}scene.json
                Name: Level
                Extends: [MissingParent]
                Placements:
                  - Controller: GC_Missing
                    StartupEffects: [GE_MissingPlacementShort]
                Regions:
                  - Name: Mud
                    Shape: Sphere
                    Origin: [0, 0, 0]
                    Radius: 2
                    AppliedEffects: [GE_MissingRegionEffect]
                    Filter: {{RequireTags: [State.MissingRegionRequire]}}
            """),
            "Extends 'MissingParent' names no scene", "Placements.Controller 'GC_Missing' names no controller",
            "Placements.StartupEffects.EffectClass 'GE_MissingPlacementShort'",
            "Regions.AppliedEffects 'GE_MissingRegionEffect'",
            "Regions.Filter.RequireTags tag 'State.MissingRegionRequire'",
        ),
        expect(
            "every input reference is checked",
            run(reg=REGISTRY, action=f"""
                $schema: {BASE}input_action.json
                Name: Jump
                ValueType: Digital
                Tags: {{ActionTags: [Input.MissingActionTag]}}
            """, aset=f"""
                $schema: {BASE}input_action_set.json
                Name: OnFoot
                Actions: [Jump, MissingAction]
                ActivationTags:
                  RequiredTags: [State.MissingSetRequired]
                  BlockedTags: [State.MissingSetBlocked]
            """, mapping=f"""
                $schema: {BASE}input_mapping.json
                ActionSet: MissingActionSet
                Bindings:
                  - Action: MissingBoundAction
                    Inputs: [{{Device: Keyboard, Input: A}}]
                    Modifiers: [MissingModifier]
                    Tags: {{RequiredTags: [State.MissingBindingTag]}}
            """),
            "Tags.ActionTags tag 'Input.MissingActionTag'", "Actions 'MissingAction'",
            "ActivationTags.RequiredTags tag 'State.MissingSetRequired'",
            "ActivationTags.BlockedTags tag 'State.MissingSetBlocked'",
            "ActionSet 'MissingActionSet'", "Bindings.Action 'MissingBoundAction'",
            "Bindings.Modifiers 'MissingModifier'", "Bindings.Tags.RequiredTags tag 'State.MissingBindingTag'",
        ),
        expect(
            "duplicate names are reported per kind",
            run(a=ATTRIBUTE, b=ATTRIBUTE, reg=f"""
                $schema: {BASE}gameplay_tag.json
                Tags:
                  - Tag: Faction.Enemy
                  - Tag: Faction.Enemy
            """, effects=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Twice
                DurationPolicy: Instant
                ---
                $schema: {BASE}gameplay_effect.json
                Name: GE_Twice
                DurationPolicy: Instant
            """, abilities=f"""
                $schema: {BASE}gameplay_ability.json
                Name: GA_Twice
                ---
                $schema: {BASE}gameplay_ability.json
                Name: GA_Twice
            """, controllers=f"""
                $schema: {BASE}gameplay_controller.json
                Name: GC_Twice
                ---
                $schema: {BASE}gameplay_controller.json
                Name: GC_Twice
            """),
            "attribute 'Health' is already defined in", "tag 'Faction.Enemy' is already defined in",
            "effect 'GE_Twice' is already defined in", "ability 'GA_Twice' is already defined in",
            "controller 'GC_Twice' is already defined in",
        ),
        expect(
            "a pair of action set and platform has at most one mapping (§11.5)",
            run(sets=f"""
                $schema: {BASE}input_action_set.json
                Name: OnFoot
                Actions: []
                ---
                $schema: {BASE}input_action_set.json
                Name: InVehicle
                Actions: []
            """, pc_a=f"""
                $schema: {BASE}input_mapping.json
                ActionSet: OnFoot
                Platform: PC
                Bindings: []
            """, pc_b=f"""
                $schema: {BASE}input_mapping.json
                ActionSet: OnFoot
                Platform: PC
                Bindings: []
            """),
            "pc_a.yaml: input mapping for action set 'OnFoot' and platform 'PC' is repeated (§11.5)",
            "pc_b.yaml: input mapping for action set 'OnFoot' and platform 'PC' is repeated (§11.5)",
        ),
        expect(
            "a mapping with no platform is repeated like any other (§11.5)",
            run(sets=f"""
                $schema: {BASE}input_action_set.json
                Name: OnFoot
                Actions: []
                ---
                $schema: {BASE}input_action_set.json
                Name: InVehicle
                Actions: []
            """, any_a=f"""
                $schema: {BASE}input_mapping.json
                ActionSet: OnFoot
                Bindings: []
            """, any_b=f"""
                $schema: {BASE}input_mapping.json
                ActionSet: OnFoot
                Bindings: []
            """),
            "any_a.yaml: input mapping for action set 'OnFoot' and no platform is repeated (§11.5)",
            "any_b.yaml: input mapping for action set 'OnFoot' and no platform is repeated (§11.5)",
        ),
        expect(
            "a platform mapping and a platformless one for the same set are distinct pairs",
            run(sets=f"""
                $schema: {BASE}input_action_set.json
                Name: OnFoot
                Actions: []
                ---
                $schema: {BASE}input_action_set.json
                Name: InVehicle
                Actions: []
            """, pc=f"""
                $schema: {BASE}input_mapping.json
                ActionSet: OnFoot
                Platform: PC
                Bindings: []
            """, any=f"""
                $schema: {BASE}input_mapping.json
                ActionSet: OnFoot
                Bindings: []
            """),
        ),
        expect(
            "the same platform for two action sets is two pairs",
            run(sets=f"""
                $schema: {BASE}input_action_set.json
                Name: OnFoot
                Actions: []
                ---
                $schema: {BASE}input_action_set.json
                Name: InVehicle
                Actions: []
            """, foot=f"""
                $schema: {BASE}input_mapping.json
                ActionSet: OnFoot
                Platform: PC
                Bindings: []
            """, vehicle=f"""
                $schema: {BASE}input_mapping.json
                ActionSet: InVehicle
                Platform: PC
                Bindings: []
            """),
        ),
        expect(
            "Forward and Backward on an Axis2D composite are reported (§11.5)",
            run(actions=f"""
                $schema: {BASE}input_action.json
                Name: Move
                ValueType: Axis2D
                ---
                $schema: {BASE}input_action_set.json
                Name: OnFoot
                Actions: [Move]
            """, keys=f"""
                $schema: {BASE}input_mapping.json
                ActionSet: OnFoot
                Bindings:
                  - Action: Move
                    CompositeInputs:
                        Up: {{Device: Keyboard, Input: Keyboard.W}}
                        Forward: {{Device: Keyboard, Input: Keyboard.E}}
                        Backward: {{Device: Keyboard, Input: Keyboard.Q}}
            """),
            "keys.yaml: Bindings.CompositeInputs.Forward is set for Axis2D action 'Move' (§11.5)",
            "keys.yaml: Bindings.CompositeInputs.Backward is set for Axis2D action 'Move' (§11.5)",
        ),
        expect(
            "Forward and Backward on an Axis3D composite are fine",
            run(actions=f"""
                $schema: {BASE}input_action.json
                Name: Move
                ValueType: Axis3D
                ---
                $schema: {BASE}input_action_set.json
                Name: OnFoot
                Actions: [Move]
            """, keys=f"""
                $schema: {BASE}input_mapping.json
                ActionSet: OnFoot
                Bindings:
                  - Action: Move
                    CompositeInputs:
                        Up: {{Device: Keyboard, Input: Keyboard.W}}
                        Forward: {{Device: Keyboard, Input: Keyboard.E}}
                        Backward: {{Device: Keyboard, Input: Keyboard.Q}}
            """),
        ),
        expect(
            "a vector input on a Digital or Axis1D binding is reported (§11.5)",
            run(actions=f"""
                $schema: {BASE}input_action.json
                Name: Fire
                ValueType: Digital
                ---
                $schema: {BASE}input_action.json
                Name: Steer
                ValueType: Axis1D
                ---
                $schema: {BASE}input_action.json
                Name: Move
                ValueType: Axis2D
                ---
                $schema: {BASE}input_action_set.json
                Name: OnFoot
                Actions: [Fire, Steer, Move]
            """, pads=f"""
                $schema: {BASE}input_mapping.json
                ActionSet: OnFoot
                Bindings:
                  - Action: Fire
                    Inputs: [{{Device: Mouse, Input: Mouse.Axis}}]
                  - Action: Steer
                    Inputs: [{{Device: Gamepad, Input: Gamepad.LeftStick}}]
                  - Action: Steer
                    Inputs: [{{Device: Gamepad, Input: Gamepad.LeftStick.X}}]
                  - Action: Move
                    Inputs: [{{Device: Gamepad, Input: Gamepad.RightStick}}]
            """),
            "pads.yaml: Bindings.Inputs names vector input 'Mouse.Axis' for Digital action 'Fire' (§11.5)",
            "pads.yaml: Bindings.Inputs names vector input 'Gamepad.LeftStick' for Axis1D action 'Steer' (§11.5)",
        ),
        expect(
            "an input modifier's CurvePoints share no In (§11.6)",
            run(mods=f"""
                $schema: {BASE}input_modifier.json
                Name: Twice
                Type: ResponseCurve
                Params:
                  CurveType: Custom
                  CurvePoints: [{{In: 0.5, Out: 0.2}}, {{In: 0, Out: 0}}, {{In: 0.5, Out: 0.8}}]
                ---
                $schema: {BASE}input_modifier.json
                Name: Unordered
                Type: ResponseCurve
                Params:
                  CurveType: Custom
                  CurvePoints: [{{In: 1, Out: 1}}, {{In: 0, Out: 0}}]
            """),
            "mods.yaml: input modifier 'Twice' has CurvePoints with a repeated In (§11.6)",
        ),
        expect(
            "an attribute written as a document of its own is not an entity (§6.2)",
            run(attr=f"""
                $schema: {BASE}attribute.json
                Name: Mana
                DefaultBaseValue: 100
            """),
            "$schema 'attribute' is not a UGAS entity schema",
        ),
        expect(
            "an override must name an attribute the placement's controller registers",
            run(attr=ATTRIBUTE, combat=f"""
                $schema: {BASE}attribute_set.json
                Name: Combat
                Attributes:
                  - Name: Armor
                    DefaultBaseValue: 0
            """, gc=f"""
                $schema: {BASE}gameplay_controller.json
                Name: Crate
                OwnerActor: {{ActorType: Prop}}
                AttributeSets:
                  - Name: Combat
            """, scene=f"""
                $schema: {BASE}scene.json
                Name: Yard
                Placements:
                  - Controller: Crate
                    AttributeOverrides: {{Armor: 5, Health: 60}}
            """),
            "Placements.AttributeOverrides 'Health' is not registered by controller 'Crate'",
        ),
        expect(
            "an override on a registered attribute is fine",
            run(attr=ATTRIBUTE, gc=f"""
                $schema: {BASE}gameplay_controller.json
                Name: Goblin
                OwnerActor: {{ActorType: Enemy}}
                AttributeSets:
                  - Name: Vitals
            """, scene=f"""
                $schema: {BASE}scene.json
                Name: Yard
                Placements:
                  - Controller: Goblin
                    AttributeOverrides: {{Health: 60}}
            """),
        ),
        expect(
            "a document with an unknown $schema is reported, not skipped",
            run(typo=f"""
                $schema: {BASE}gameplay_efect.json
                Name: GE_Typo
                DurationPolicy: Instant
            """),
            "$schema 'gameplay_efect' is not a UGAS entity schema",
        ),
        expect(
            "a save document is a known kind, and no reference rule reads it yet (§14)",
            run(snapshot=f"""
                $schema: {BASE}gc_snapshot.json
                Version: 1
                OwnerActorID: hero
                AttributeSets: []
                ActiveEffects:
                  - {{Handle: "1", EffectClass: GE_Nope, DurationPolicy: Infinite, Level: 1}}
                GrantedAbilities: []
            """, world=f"""
                $schema: {BASE}world_save.json
                Version: 1
                Scene: Nowhere
                Time: 0
                Instances: []
            """),
        ),
        expect(
            "a nonexistent directory fails",
            ["not a directory"] if main_exit(["/nonexistent/ugas-pack"]) == 1 else [],
            "not a directory",
        ),
        expect(
            "the shipped examples resolve",
            check(Path(__file__).resolve().parent.parent / "schemas" / "examples"),
        ),
    ]
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
