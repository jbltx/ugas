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
$schema: {BASE}attribute.json
Name: Health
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
                    StartupEffects: [Missing_GE]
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
            "a deferred commit has one top-level CommitAbility and no effect before it",
            run(attr=ATTRIBUTE, effect=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Hit
                DurationPolicy: Instant
            """, ability=f"""
                $schema: {BASE}gameplay_ability.json
                Name: GA_Early
                CommitTiming: Task
                Tasks:
                  - Type: WaitAny
                    Params:
                      Tasks:
                        - Type: ApplyEffectToOwner
                          Params: {{EffectClass: GE_Hit}}
                        - Type: CommitAbility
                  - Type: RemoveEffectFromOwner
                    Params: {{EffectClass: GE_Hit}}
                  - Type: CommitAbility
                  - Type: CommitAbility
            """),
            "CommitAbility must be at the top level of the sequence",
            "more than one CommitAbility task",
            "'ApplyEffectToOwner' applies or removes an effect before CommitAbility",
            "'RemoveEffectFromOwner' applies or removes an effect before CommitAbility",
        ),
        expect(
            "the radius task must not apply an effect that declares its own Area",
            run(attr=ATTRIBUTE, effect=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Blast
                DurationPolicy: Instant
                Area:
                  Shape: Sphere
                  Radius: {{Type: ScalableFloat, Value: 3}}
            """, ability=f"""
                $schema: {BASE}gameplay_ability.json
                Name: GA_Nova
                Tasks:
                  - Type: ApplyEffectToActorsInRadius
                    Params: {{EffectClass: GE_Blast, Radius: 5}}
                  - Type: ApplyEffectToTarget
                    Params: {{EffectClass: GE_Blast}}
            """),
            "ApplyEffectToActorsInRadius applies 'GE_Blast', which declares its own Area",
        ),
        expect(
            "a removal by Id names an ApplyEffectToOwner of the same ability; an Id is used once",
            run(attr=ATTRIBUTE, effect=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Guard
                DurationPolicy: Infinite
            """, ability=f"""
                $schema: {BASE}gameplay_ability.json
                Name: GA_Block
                Tasks:
                  - Type: ApplyEffectToOwner
                    Params: {{EffectClass: GE_Guard, Id: guard}}
                  - Type: ApplyEffectToOwner
                    Params: {{EffectClass: GE_Guard, Id: guard}}
                  - Type: WaitDelay
                    Params: {{Duration: 1}}
                  - Type: RemoveEffectFromOwner
                    Params: {{Id: guard}}
                  - Type: RemoveEffectFromOwner
                    Params: {{Id: missing}}
            """),
            "Tasks.Params.Id 'guard' is used by more than one ApplyEffectToOwner task",
            "Tasks.Params.Id 'missing' names no ApplyEffectToOwner task of this ability",
        ),
        expect(
            "a well-formed deferred commit is accepted",
            run(attr=ATTRIBUTE, effect=f"""
                $schema: {BASE}gameplay_effect.json
                Name: GE_Hit
                DurationPolicy: Instant
            """, ability=f"""
                $schema: {BASE}gameplay_ability.json
                Name: GA_Aimed
                CommitTiming: Task
                Tasks:
                  - Type: WaitDelay
                    Params: {{Duration: 1}}
                  - Type: CommitAbility
                  - Type: ApplyEffectToOwner
                    Params: {{EffectClass: GE_Hit}}
            """),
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
                  - EffectClass: GE_MissingStartup
                OwnedTags: [State.MissingOwned]
            """),
            "AttributeSets.Name 'MissingSet'", "AttributeSets.Attributes.Name 'MissingAttr'",
            "'AttackPower' is not in attribute set 'Vitals'",
            "GrantedAbilities.AbilityClass 'GA_MissingGrant'", "GrantedAbilities.InputID 'MissingGrantInput'",
            "StartupEffects.EffectClass 'GE_MissingStartup'", "OwnedTags tag 'State.MissingOwned'",
        ),
        expect(
            "every snapshot reference is checked",
            run(attr=ATTRIBUTE, reg=REGISTRY, scene=f"""
                $schema: {BASE}scene.json
                Name: Level
                Placements:
                  - Controller: GC_Missing
                    InstanceId: hero-1
                Regions:
                  - Name: Mud
                    Shape: Sphere
                    Origin: [0, 0, 0]
                    Radius: 2
                    GrantedTags: [Faction.Enemy]
            """, save=f"""
                $schema: {BASE}snapshot.json
                Version: 1
                Scene: Level
                Instances:
                  - InstanceId: hero-1
                    Controller: GC_MissingSaved
                    AttributeSets:
                      - Name: MissingSet
                        Attributes:
                          - Name: MissingAttr
                            BaseValue: 1
                    GrantedAbilities:
                      - AbilityClass: GA_MissingGrant
                    Regions: [Mud, MissingRegion]
                    ActiveEffects:
                      - Handle: 1
                        EffectClass: GE_MissingActive
                        DurationPolicy: Infinite
                        SourceAbility: GA_MissingSource
                        Region: MissingEffectRegion
                        CapturedAttributes: {{Source.MissingCaptured: 1, Target.Health: 2}}
                        SetByCallerMagnitudes: {{Data.MissingCaller: 1}}
                  - InstanceId: hero-1
                    Controller: GC_MissingSaved
                  - InstanceId: ghost-1
                    Controller: GC_MissingSaved
                  - InstanceId: summon-1
                    Controller: GC_MissingSaved
                    Origin: Spawned
                    StartupTags: [State.MissingStartup]
                Destroyed: [gone-1]
            """),
            "snapshot instance 'hero-1' is already defined in", "Instances.Controller 'GC_MissingSaved'",
            "AttributeSets.Name 'MissingSet'", "AttributeSets.Attributes.Name 'MissingAttr'",
            "Instances.GrantedAbilities.AbilityClass 'GA_MissingGrant'",
            "Instances.Regions 'MissingRegion' names no region",
            "ActiveEffects.EffectClass 'GE_MissingActive'", "ActiveEffects.SourceAbility 'GA_MissingSource'",
            "ActiveEffects.Region 'MissingEffectRegion' names no region",
            "ActiveEffects.CapturedAttributes 'MissingCaptured'",
            "ActiveEffects.SetByCallerMagnitudes tag 'Data.MissingCaller'",
            "Instances.InstanceId 'ghost-1' is not a placement of scene 'Level'",
            "Instances.StartupTags tag 'State.MissingStartup'",
            "Destroyed 'gone-1' is not a placement of scene 'Level'",
        ),
        expect(
            "a snapshot that names an unknown scene is reported",
            run(save=f"""
                $schema: {BASE}snapshot.json
                Version: 1
                Scene: MissingScene
                Instances: []
            """),
            "Scene 'MissingScene' names no scene",
        ),
        expect(
            "an Extends cycle and a reused InstanceId or region Name are reported",
            run(reg=REGISTRY, scenes=f"""
                $schema: {BASE}scene.json
                Name: Base
                Extends: [Overlay]
                Placements:
                  - Controller: GC_Hero
                    InstanceId: hero-1
                Regions:
                  - Name: Mud
                    Shape: Sphere
                    Origin: [0, 0, 0]
                    Radius: 2
                    GrantedTags: [Faction.Enemy]
                ---
                $schema: {BASE}scene.json
                Name: Overlay
                Extends: [Base]
                Placements:
                  - Controller: GC_Hero
                    InstanceId: hero-1
                Regions:
                  - Name: Mud
                    Shape: Sphere
                    Origin: [5, 0, 0]
                    Radius: 2
                    GrantedTags: [Faction.Enemy]
            """, gc=f"""
                $schema: {BASE}gameplay_controller.json
                Name: GC_Hero
                AttributeSets:
                  - Name: Vitals
            """, sets=f"""
                $schema: {BASE}attribute_set.json
                Name: Vitals
                Attributes:
                  - Name: Health
                    DefaultBaseValue: 100
            """),
            "Extends forms a cycle: Base -> Overlay -> Base",
            "Placements.InstanceId 'hero-1' is used twice in the composed scene",
            "Regions.Name 'Mud' is used twice in the composed scene",
        ),
        expect(
            "a scene reached through two parents is composed once",
            run(reg=REGISTRY, scenes=f"""
                $schema: {BASE}scene.json
                Name: Shared
                Placements:
                  - Controller: GC_Hero
                    InstanceId: hero-1
                ---
                $schema: {BASE}scene.json
                Name: Left
                Extends: [Shared]
                Placements: []
                ---
                $schema: {BASE}scene.json
                Name: Right
                Extends: [Shared]
                Placements: []
                ---
                $schema: {BASE}scene.json
                Name: Top
                Extends: [Left, Right]
                Placements: []
            """, gc=f"""
                $schema: {BASE}gameplay_controller.json
                Name: GC_Hero
                AttributeSets:
                  - Name: Vitals
            """, sets=f"""
                $schema: {BASE}attribute_set.json
                Name: Vitals
                Attributes:
                  - Name: Health
                    DefaultBaseValue: 100
            """),
        ),
        expect(
            "scene controllers, parents, region effects and filters are checked",
            run(reg=REGISTRY, scene=f"""
                $schema: {BASE}scene.json
                Name: Level
                Extends: [MissingParent]
                Placements:
                  - Controller: GC_Missing
                    InstanceId: missing-1
                Regions:
                  - Name: Mud
                    Shape: Sphere
                    Origin: [0, 0, 0]
                    Radius: 2
                    AppliedEffects: [GE_MissingRegionEffect]
                    Filter: {{RequireTags: [State.MissingRegionRequire]}}
            """),
            "Extends 'MissingParent' names no scene", "Placements.Controller 'GC_Missing' names no controller",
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
            "a document with an unknown $schema is reported, not skipped",
            run(typo=f"""
                $schema: {BASE}gameplay_efect.json
                Name: GE_Typo
                DurationPolicy: Instant
            """),
            "$schema 'gameplay_efect' is not a UGAS entity schema",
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
