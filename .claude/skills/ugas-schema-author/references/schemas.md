# UGAS Schema Reference

<!-- GENERATED FILE. Do not edit.
     Source: schemas/*.yaml and schemas/examples/ in the UGAS repository.
     Regenerate: python3 scripts/build_skill_schema_reference.py
     Verify:     python3 scripts/build_skill_schema_reference.py --check -->

Every UGAS entity schema, verbatim, with one worked example each. When authoring an
entity, take field names, enums and constraints from here and nowhere else.

How to read it:

- **The schemas are closed.** Objects set `additionalProperties: false`, so a field
  that is not listed below is a validation error, not an extension point. The only
  open objects are the ones that say otherwise: maps keyed by a name (their
  `additionalProperties` gives the value type) and the scene's `Metadata`.
- **Keys are PascalCase** (`DurationPolicy`, `GrantedTags`) and enum values are
  case-sensitive.
- **Every document starts with `$schema`**, the URL of its schema. A document without
  one is invalid.
- **`%%UGAS_VERSION%%`** is the repository's version placeholder, copied through from
  the sources. Inside the UGAS repository it is what a `$schema` URL must contain; in
  any other project replace it with the concrete version being targeted: `latest` in
  `https://ugas.jbltx.com/versions.json`, exactly as spelled there, leading `v` included.
- **`description` fields cite the spec** (`§9.6`, `§10.8`). The schema says what is
  valid; the cited section says what it means at runtime.
- **The entities form one set.** A schema constrains one document; a name used in
  one document must also be declared in another: a tag in a tag registry (a
  `gameplay_tag` document), an attribute in an attribute set, an effect, an ability,
  an input action. That is checked across the whole set, not by a schema.
- **Validate what you write.** Outside the UGAS repository, run
  `python3 <this skill's directory>/scripts/validate_dir.py <directory of the entity files>`.
  It checks every document against these schemas and every name against the set, and
  the set is done when it reports `all_valid: true`. A field that reads as natural can
  still be missing from a schema (a tag registry has no `Metadata`; each tag carries
  its own `Description`): the validator tells.

## Contents

13 schemas:

1. [Attribute Set](#attribute-set) — `schemas/attribute_set.yaml` — §5, §6
2. [Gameplay Tag (tag registry)](#gameplay-tag-tag-registry) — `schemas/gameplay_tag.yaml` — §7
3. [Gameplay Effect](#gameplay-effect) — `schemas/gameplay_effect.yaml` — §9
4. [Curve](#curve) — `schemas/curve.yaml` — §9.4.2
5. [Gameplay Ability](#gameplay-ability) — `schemas/gameplay_ability.yaml` — §8, §10.7–10.8
6. [Gameplay Controller](#gameplay-controller) — `schemas/gameplay_controller.yaml` — §4
7. [Input Action](#input-action) — `schemas/input_action.yaml` — §11
8. [Input Modifier](#input-modifier) — `schemas/input_modifier.yaml` — §11
9. [Input Mapping](#input-mapping) — `schemas/input_mapping.yaml` — §11
10. [Input Action Set](#input-action-set) — `schemas/input_action_set.yaml` — §11
11. [Scene](#scene) — `schemas/scene.yaml` — §18
12. [GC Snapshot (save)](#gc-snapshot-save) — `schemas/gc_snapshot.yaml` — §14.2, §14.3
13. [World Save (save)](#world-save-save) — `schemas/world_save.yaml` — §14.6

---

## Attribute Set

A named group of Attributes that a Gameplay Controller registers together. An Attribute (one numeric gameplay value with a Base Value and a Current Value, §5) is written here, as a member of a set, and nowhere else: there is no attribute document.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/attribute_set.json`. Spec: §5, §6.

### Schema (`schemas/attribute_set.yaml`)

```yaml
# AttributeSet Definition Schema
# Based on UGAS Specification %%UGAS_VERSION%% - Appendix B

type: object
required:
  - Name
  - Attributes
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Name:
    type: string
    description: Unique set identifier
  Dependencies:
    type: array
    items:
      type: string
    description: Required attribute sets
  Attributes:
    type: array
    items:
      $ref: "#/$defs/Attribute"
  Metadata:
    type: object
    additionalProperties: false
    properties:
      DisplayName:
        type: string
      Description:
        type: string

$defs:
  Attribute:
    type: object
    required:
      - Name
      - DefaultBaseValue
    additionalProperties: false
    properties:
      Name:
        type: string
        description: Unique identifier for this attribute
      DefaultBaseValue:
        type: number
        description: Initial base value
      Category:
        type: string
        enum: [Resource, Statistic, Meta]
        default: Statistic
      Clamping:
        type: object
        additionalProperties: false
        properties:
          Min:
            oneOf:
              - type: number
              - type: string
          Max:
            oneOf:
              - type: number
              - type: string
      ReplicationMode:
        type: string
        enum: [None, OwnerOnly, All]
        default: All
      Metadata:
        type: object
        additionalProperties: false
        properties:
          DisplayName:
            type: string
          Description:
            type: string
          UICategory:
            type: string
          Icon:
            type: string
```

### Example (`schemas/examples/combat_stats_attribute_set.yaml`)

```yaml
# Example: Attribute Set
# A small set of combat statistics shared by the example controllers.

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/attribute_set.json
Name: CombatStatsSet
Attributes:
  - Name: AttackPower
    DefaultBaseValue: 10.0
    Category: Statistic
  - Name: Armor
    DefaultBaseValue: 0.0
    Category: Statistic
    Clamping:
      Min: 0.0
Metadata:
  DisplayName: Combat Stats
  Description: Offensive and defensive statistics
```

---

## Gameplay Tag (tag registry)

The registry of hierarchical tags every other entity refers to.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gameplay_tag.json`. Spec: §7.

### Schema (`schemas/gameplay_tag.yaml`)

```yaml
# Tag Registry Schema
# Based on UGAS Specification %%UGAS_VERSION%% - Appendix B

type: object
required:
  - Tags
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Tags:
    type: array
    items:
      type: [object, string]
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
      description: "A string is the short form of {Tag: <string>} (§7)"
      required:
        - Tag
      additionalProperties: false
      properties:
        Tag:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
          description: Hierarchical tag in dot notation (e.g., State.Debuff.Stunned)
        Description:
          type: string
        AllowMultiple:
          type: boolean
          default: false
          description: Authoring hint that several concurrent grants are expected. Never changes reference counting (§7.6).
        DevComment:
          type: string
```

### Example (`schemas/examples/tag_registry.yaml`)

```yaml
# Example: Tag Registry
# Demonstrates hierarchical tag definitions for a game

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gameplay_tag.json
Tags:
  # State tags
  - Tag: State.Alive
    Description: Entity is alive and active
    AllowMultiple: false

  - Tag: State.Dead
    Description: Entity is dead
    AllowMultiple: false

  - Tag: State.Combat
    Description: Entity is in combat
    AllowMultiple: false

  # Debuff tags
  - Tag: State.Debuff.Stunned
    Description: Entity is stunned and cannot act
    AllowMultiple: false

  - Tag: State.Debuff.Silenced
    Description: Entity cannot cast spells
    AllowMultiple: false

  # Buff tags
  - Tag: State.Buff.Regenerating
    Description: Entity is regenerating health over time
    AllowMultiple: false

  # Ability tags
  - Tag: Ability.Magic.Fireball
    Description: Fireball spell ability
    AllowMultiple: false

  - Tag: Ability.Offensive
    Description: Ability that deals damage
    AllowMultiple: true

  # Ability activation tags (fireball_ability.yaml)
  - Tag: State.CanCast
    Description: Entity is able to cast spells
    AllowMultiple: false

  - Tag: State.Silenced
    Description: Entity is silenced and cannot activate magic abilities
    AllowMultiple: false

  - Tag: State.Stunned
    Description: Entity is stunned and cannot activate abilities
    AllowMultiple: false

  - Tag: State.Disarmed.Magic
    Description: Entity cannot use magic abilities
    AllowMultiple: false

  - Tag: State.Casting
    Description: Entity is casting a spell
    AllowMultiple: false

  - Tag: State.Busy
    Description: Entity is performing an action
    AllowMultiple: false

  # Effect tags (damage_effect.yaml)
  - Tag: State.Damaged
    Description: Entity has just taken damage
    AllowMultiple: false

  # Cooldown tags (fireball_cooldown_effect.yaml)
  - Tag: Cooldown.Ability.Fireball
    Description: Fireball is on cooldown
    AllowMultiple: false

  # Event tags
  - Tag: Event.Montage.CastPoint
    Description: Cast animation reached the point where the spell is released
    AllowMultiple: false

  # Gameplay cue tags
  - Tag: GameplayCue.Character.Damage
    Description: Plays hit feedback when a character takes damage
    AllowMultiple: false

  # Input action set tags (onfoot_action_set.yaml)
  - Tag: State.InVehicle
    Description: Entity is driving or riding a vehicle
    AllowMultiple: false

  - Tag: State.Cutscene
    Description: A cutscene has taken control of the entity
    AllowMultiple: false

  # Input action tags (fire_action.yaml, onfoot_actions.yaml)
  - Tag: Input.Type.Combat
    Description: Combat input, disabled in bulk when combat is not allowed
    AllowMultiple: false

  - Tag: Input.Type.Movement
    Description: Movement input
    AllowMultiple: false

  # Scene tags (arena_scene.yaml)
  - Tag: Rank.Runt
    Description: A weaker instance of its kind
    AllowMultiple: false

  - Tag: Zone.Hazard.Fire
    Description: Occupant is standing in a fire hazard
    AllowMultiple: false

  - Tag: Spawn.Player
    Description: Spawn point usable by the player
    AllowMultiple: false

  # Region-applied burn (lava_burn_effect.yaml)
  - Tag: State.Debuff.Burning
    Description: Taking periodic fire damage
    AllowMultiple: true

  - Tag: DamageType.Fire
    Description: Effect-level tag (EffectTags) classifying fire damage; never granted to a target
```

---

## Gameplay Effect

The only way to change Attributes and Tags: modifiers, duration, period, tag and ability grants.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gameplay_effect.json`. Spec: §9.

### Schema (`schemas/gameplay_effect.yaml`)

```yaml
# GameplayEffect Definition Schema
# Based on UGAS Specification %%UGAS_VERSION%% - Appendix B

type: object
required:
  - Name
  - DurationPolicy
allOf:
  - if:
      required:
        - DurationPolicy
      properties:
        DurationPolicy:
          const: HasDuration
    then:
      required:
        - Duration
  - if:
      required:
        - DurationPolicy
      properties:
        DurationPolicy:
          const: Instant
    then:
      not:
        anyOf:
          - required:
              - GrantedTags
          - required:
              - GrantedAbilities
  - if:
      required:
        - OverflowPolicy
    then:
      required:
        - MaxInstances
  - if:
      required:
        - ExpirationEffects
    then:
      properties:
        DurationPolicy:
          const: HasDuration
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Name:
    type: string
    description: Unique effect identifier
  DurationPolicy:
    type: string
    enum:
      - Instant
      - HasDuration
      - Infinite
  Duration:
    description: Duration in tick-time units (§9.2), evaluated once at application. A static Value, or a number, must be positive.
    allOf:
      - $ref: "#/$defs/MagnitudeDefinition"
      - exclusiveMinimum: 0
        properties:
          Value:
            exclusiveMinimum: 0
  Period:
    type: object
    required:
      - Period
    additionalProperties: false
    properties:
      Period:
        type: number
        exclusiveMinimum: 0
        description: Time interval for periodic execution
      ExecuteOnApplication:
        type: boolean
        default: false
        description: Whether to execute immediately on application
  ExecutionPolicy:
    type: string
    enum:
      - RunInParallel
      - RunInSequence
      - RunInMerge
    default: RunInParallel
    description: How instances of this effect on one target interact; instances are keyed by (target GC, effect Name) (§9.6)
  MaxInstances:
    type: integer
    minimum: 1
    description: Cap on concurrent instances (running and queued) on one target. What an application at the cap does is OverflowPolicy. Absent = unbounded; no effect under RunInMerge (§9.6)
  OverflowPolicy:
    type: string
    enum:
      - Reject
      - RefreshDuration
      - ReplaceOldest
    default: Reject
    description: >-
      What an application does when the effect is at its MaxInstances on the target (§9.6).
      Reject - it fails. RefreshDuration - no new instance; every running instance restarts its
      duration. ReplaceOldest - the new instance is made and the oldest one is removed. Requires MaxInstances.
  Priority:
    type: integer
    default: 0
    description: >-
      Override conflict resolution priority. When multiple active effects apply an Override
      modifier to the same Attribute, the effect with the highest Priority value wins.
      On equal Priority, last-applied wins (LIFO). Negative values are valid.
  Modifiers:
    type: array
    items:
      $ref: "#/$defs/Modifier"
  Executions:
    type: array
    items:
      type: object
      additionalProperties: false
      required:
        - CalculatorClass
      properties:
        CalculatorClass:
          type: string
          description: Custom calculation class reference (an engine seam, §15.5)
  GrantedTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Tags granted to the target while this effect is active. Not permitted on an Instant effect (§9.7)
  EffectTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Tags describing the effect itself; never granted to the target (§9.1)
  ApplicationRequiredTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Application fails unless the target has all of these tags when the effect is applied (§9.1)
  ApplicationBlockedTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Application fails if the target has any of these tags when the effect is applied (immunity, §9.1)
  RemoveEffectsWithTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: When this effect is applied to a target, every instance on that target of another effect whose GrantedTags or EffectTags match one of these tags (or a descendant) is removed, after the application (§9.1). Absent = none.
  ExpirationEffects:
    type: array
    items:
      type: string
    description: Names of effects applied to the target when an instance of this effect expires (§9.2). Not applied when the instance is removed. Only on a HasDuration effect. Absent = none.
  GrantedAbilities:
    type: array
    items:
      type: object
      required:
        - AbilityClass
      additionalProperties: false
      properties:
        AbilityClass:
          type: string
          description: Name of the ability to grant
        Level:
          type: integer
          default: 1
          minimum: 1
          description: Level of the grant. The level the effect was applied at plays no part (§9.8)
        InputID:
          type: string
          description: Optional input binding. References an Action Name from the input layer (§11.2)
    description: "Abilities granted to the target while an instance of this effect runs: the running instance holds one grant per entry, and the grants go when the instance ends. Not permitted on an Instant effect (§9.8)"
  GameplayCues:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Visual/audio cues to trigger
  Area:
    type: object
    description: "Optional area application (§17.3). When present, every application of the effect is an area application: the effect is applied to every GC a §17.2 query returns around its origin (a supplied WorldOrigin, otherwise the anchor of the GC it is made to), each as a single-target application. Not allowed on an ability's Cost or Cooldown effect (§8.3) or on an effect a region applies (§17.4)."
    required:
      - Shape
    additionalProperties: false
    properties:
      Shape:
        type: string
        enum:
          - Sphere
          - Cone
        description: "Query shape at the origin of the area application: EffectContext.WorldOrigin (§9.9) when supplied, otherwise the anchor of the GC the application is made to (§17.3). A Cone points along the instigator's facing (§17.1)."
      Radius:
        description: "Sphere radius / cone range, evaluated once per area application, before its query. May be AttributeBased to scale with an attribute (§9.4.2): Source reads the instigator, Target the GC the application is made to. A static Value, or a number, must be positive; when an evaluated one is not finite and positive, the area application is not made."
        allOf:
          - $ref: "#/$defs/MagnitudeDefinition"
          - exclusiveMinimum: 0
            properties:
              Value:
                exclusiveMinimum: 0
      HalfAngleDeg:
        type: number
        minimum: 0
        maximum: 180
        description: "Cone half-angle in degrees (Cone shape only)."
      RequireTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: "Candidate must own all these tags (§7, hierarchical). Empty = no requirement."
      ExcludeTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: "Candidate must own none of these tags."
      Affiliation:
        type: string
        enum:
          - Any
          - Allied
          - Hostile
          - Neutral
          - SelfOnly
          - ExcludeSelf
        default: ExcludeSelf
        description: "Affiliation of candidates relative to the instigator (§17.2, §17.3)."
      MaxTargets:
        type: integer
        minimum: 0
        description: "Cap on affected targets (0 = unbounded), applied after ordering."
    allOf:
      - if:
          properties:
            Shape:
              const: Sphere
        then:
          required:
            - Radius
      - if:
          properties:
            Shape:
              const: Cone
        then:
          required:
            - Radius
            - HalfAngleDeg
  Metadata:
    type: object
    description: "Display data for tools and UI (§9.1). Never changes how the effect applies."
    additionalProperties: false
    properties:
      DisplayName:
        type: string
      Description:
        type: string
      Icon:
        type: string

$defs:
  MagnitudeDefinition:
    type: [object, number]
    description: "A number n is the short form of {Type: ScalableFloat, Value: n} (§9.4.2)"
    required:
      - Type
    additionalProperties: false
    properties:
      Type:
        type: string
        enum:
          - ScalableFloat
          - AttributeBased
          - CustomCalculation
          - SetByCaller
      Value:
        type: number
        description: Static value for ScalableFloat. A ScalableFloat needs Value, Curve, or both; with both the result is Value × Curve(x) (§9.4.2).
      Curve:
        type: string
        description: Curve table reference
      CurveInput:
        type: string
        enum:
          - Level
        default: Level
        description: Input parameter for curve evaluation. Level (the EffectSpec level) is the only defined input (§9.4.2)
      BackingAttribute:
        type: string
        description: Attribute to use for AttributeBased magnitude
      Source:
        type: string
        enum:
          - Source
          - Target
        default: Source
        description: Which GC to read the backing attribute from. Source is the instigator (§9.4.2)
      Snapshot:
        type: boolean
        default: false
        description: AttributeBased only. False (default) keeps a durational modifier live; true captures the value at application (§9.4.2)
      Coefficient:
        type: number
        default: 1
        description: Multiplicative coefficient
      PreMultiplyAdditive:
        type: number
        default: 0
        description: Value added before multiplication
      PostMultiplyAdditive:
        type: number
        default: 0
        description: Value added after multiplication
      CalculatorClass:
        type: string
        description: Custom calculation class for CustomCalculation type
      DataTag:
        type: string
        description: Tag for SetByCaller data lookup
    allOf:
      - if:
          properties:
            Type:
              const: ScalableFloat
        then:
          anyOf:
            - required:
                - Value
            - required:
                - Curve
      - if:
          properties:
            Type:
              const: AttributeBased
        then:
          required:
            - BackingAttribute
      - if:
          properties:
            Type:
              const: CustomCalculation
        then:
          required:
            - CalculatorClass
      - if:
          properties:
            Type:
              const: SetByCaller
        then:
          required:
            - DataTag

  Modifier:
    type: object
    required:
      - Attribute
      - Operation
      - Magnitude
    additionalProperties: false
    properties:
      Attribute:
        type: string
        description: Target attribute to modify
      Operation:
        type: string
        enum:
          - Add
          - AddPost
          - Multiply
          - Override
        description: >-
          Mathematical operation to apply.
          Add: pre-multiply flat additive (pipeline step 2, before the multiply steps).
          Multiply: signed bonus aggregated per Channel at step 4 — the channel factor is
          (1 + sum of magnitudes), so +0.25 means +25% and -0.25 means -25%. There is no Divide
          operation: express a 50% reduction as Multiply with magnitude -0.5.
          AddPost: post-multiply flat additive (pipeline step 5, after all multiply steps; very rare).
          Override: replaces the computed result at step 6.
          Step numbers refer to the Current-Value pipeline (§5.3). On an Instant effect each
          modifier instead writes the Base Value directly in authored order, where Multiply scales
          the base by (1 + magnitude) with no channel grouping — so magnitude 0 is the identity
          (§5.2).
      Magnitude:
        $ref: "#/$defs/MagnitudeDefinition"
      Channel:
        type: string
        description: >-
          Optional named aggregation channel for Multiply modifiers. Modifiers sharing a channel
          sum their magnitudes into a single factor of (1 + sum); distinct channels produce factors
          that multiply against each other. Used for damage-bucket systems (see §5.3 Channel
          Aggregation). Omit to place the modifier in its own implicit singleton channel,
          contributing (1 + magnitude) independently of every other modifier — omission does NOT
          pool modifiers into a shared global channel. Ignored on Add, AddPost, and Override
          modifiers.
```

### Example (`schemas/examples/lava_burn_effect.yaml`)

```yaml
# Example: Region-applied damage over time
# Applied by the arena's LavaPit region while a controller stands in it (§17.4). The Period makes
# the modifier a periodic execution that writes the Base Value (§9.3); the granted tag lasts as
# long as the effect does.

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gameplay_effect.json
Name: LavaBurnEffect
DurationPolicy: Infinite
Period:
  Period: 1.0
  ExecuteOnApplication: true
Modifiers:
  - Attribute: Health
    Operation: Add
    Magnitude:
      Type: ScalableFloat
      Value: -5.0
GrantedTags:
  - State.Debuff.Burning
EffectTags:
  - DamageType.Fire
Metadata:
  DisplayName: Burning
  Description: Standing in lava burns for 5 Health every second
  Icon: ui/icons/burning.png
```

---

## Curve

A named table of points that a ScalableFloat magnitude reads at the effect's level.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/curve.json`. Spec: §9.4.2.

### Schema (`schemas/curve.yaml`)

```yaml
# Curve Definition Schema
# Based on UGAS Specification %%UGAS_VERSION%% - Section 9.4.2

type: object
required:
  - Name
  - Points
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Name:
    type: string
    minLength: 1
    description: Unique identifier for this curve. A ScalableFloat magnitude names it in Curve (§9.4.2)
  Points:
    type: array
    minItems: 1
    description: >-
      The points of the curve, in strictly ascending In. The curve is evaluated by linear
      interpolation between the two neighbouring points, and is the first or last point's Out
      outside their range. One point is a constant (§9.4.2).
    items:
      type: object
      required:
        - In
        - Out
      additionalProperties: false
      properties:
        In:
          type: number
          description: The input value of this point. With CurveInput Level, the level
        Out:
          type: number
          description: The value of the curve at In
  Metadata:
    type: object
    additionalProperties: false
    properties:
      DisplayName:
        type: string
        description: Name shown in tools
      Description:
        type: string
```

### Example (`schemas/examples/damage_by_level_curve.yaml`)

```yaml
# Example: Curve
# The damage of SimpleDamageEffect at each level (§9.4.2). The effect multiplies it by -1, so the
# curve reads as damage: 25 at level 1, 60 at level 5, 42.5 at level 3 (halfway between the two
# points around it) and 90 from level 10 up.

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/curve.json
Name: DamageByLevel
Points:
  - { In: 1, Out: 25 }
  - { In: 5, Out: 60 }
  - { In: 10, Out: 90 }
Metadata:
  DisplayName: Damage by level
  Description: Damage dealt by a spell at each ability level
```

---

## Gameplay Ability

An activatable action: activation tags, cost, cooldown and a task sequence.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gameplay_ability.json`. Spec: §8, §10.7–10.8.

### Schema (`schemas/gameplay_ability.yaml`)

```yaml
# Ability Definition Schema
# Based on UGAS Specification %%UGAS_VERSION%% - Appendix B

type: object
required:
  - Name
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Name:
    type: string
    description: Unique identifier for this ability
  Tags:
    type: object
    additionalProperties: false
    properties:
      AbilityTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: Tags that describe this ability
      BlockAbilitiesWithTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: While this ability is active, abilities on the same GC whose AbilityTags match any of these cannot activate; a grant never blocks its own attempts (§8.4)
      CancelAbilitiesWithTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: On Commit, active abilities on the same GC whose AbilityTags match any of these are cancelled; a grant never cancels its own attempts (§8.4)
      ActivationRequiredTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: Tags required on the GC to activate this ability
      ActivationBlockedTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: Activation fails if the GC has any of these tags (§8.3)
      ActivationOwnedTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: Tags granted to the GC while this ability is active
  Cost:
    type: string
    description: Name of the Instant GameplayEffect applied as the cost on Commit (§8.3 cost check)
  Cooldown:
    type: string
    description: Name of the durational GameplayEffect applied on Commit; the ability is on cooldown while the GC has any tag it grants (§8.3)
  Instancing:
    type: string
    enum:
      - Single
      - Multiple
    default: Single
    description: Single allows one active or pending attempt per grant; Multiple gives every activation its own attempt state (§8.3)
  MaxRange:
    type: number
    minimum: 0
    description: "Maximum targeting range in engine units (§17.3). Absent or 0 means self-targeted / no range gate; a target-requiring activation MUST be within range (§17.2 Distance), validated server-side per §13.7."
  AsyncValidation:
    type: object
    description: Optional asynchronous server-side validation for activation (§8.8). When present and Required is true, an activation that passes the synchronous checks enters PendingConfirmation before Commit instead of committing synchronously.
    additionalProperties: false
    properties:
      Required:
        type: boolean
        description: If true, route activation through the PendingConfirmation state and await server validation before Commit. Absent or false keeps the synchronous Validating -> Commit behaviour.
      Kind:
        type: string
        description: Category of asynchronous validation, e.g. AntiCheat | RemoteInventory | Entitlement | Custom.
      TimeoutMs:
        type: number
        exclusiveMinimum: 0
        description: "Positive server monotonic timeout in milliseconds (§8.8). When omitted the adapter MUST supply a documented finite positive default; expiry fails without commit."
      Predicted:
        type: boolean
        description: "If true, Required MUST be true. Lets the owning client predict an activation that requires asynchronous validation; inability to predict still submits the same authority request (§8.8). An ability without asynchronous validation is predictable without this flag (§13.4)."
    allOf:
      - if:
          required: [Predicted]
          properties:
            Predicted:
              const: true
        then:
          required: [Required]
          properties:
            Required:
              const: true
  Tasks:
    type: array
    description: Task sequence run in declaration order after Commit (§10.7). Core task types and their Params are defined in §10.8.
    items:
      $ref: "#/$defs/Task"
  Metadata:
    type: object
    additionalProperties: false
    properties:
      DisplayName:
        type: string
      Description:
        type: string
      Icon:
        type: string

$defs:
  Task:
    type: object
    description: >-
      One task of an ability's sequence. The core gameplay types (§10.8) have a fixed Params
      shape, validated below. Presentation types (PlayMontage, PlayMontageAndWait,
      SpawnProjectile, WaitTargetData, WaitConfirm) and extension types take engine-defined Params.
    required:
      - Type
    additionalProperties: false
    properties:
      Type:
        type: string
        description: Task type identifier
      Params:
        type: object
        description: Task-specific parameters
      TickInterval:
        type: number
        minimum: 0
        description: Seconds between task ticks; 0 means every frame. Only meaningful for ticking tasks.
      Priority:
        type: integer
        description: Tick scheduling priority when the per-frame tick budget is exhausted; higher ticks first.
    allOf:
      - if:
          required:
            - Type
          properties:
            Type:
              const: WaitDelay
        then:
          required:
            - Params
          properties:
            Params:
              additionalProperties: false
              required:
                - Duration
              properties:
                Duration:
                  type: number
                  minimum: 0
                  description: Tick-time units to wait
      - if:
          required:
            - Type
          properties:
            Type:
              const: WaitInputRelease
        then:
          required:
            - Params
          properties:
            Params:
              additionalProperties: false
              required:
                - InputID
              properties:
                InputID:
                  type: string
                  description: Name of an Input Action
      - if:
          required:
            - Type
          properties:
            Type:
              const: WaitGameplayEvent
        then:
          required:
            - Params
          properties:
            Params:
              additionalProperties: false
              required:
                - EventTag
              properties:
                EventTag:
                  type: string
                  pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
      - if:
          required:
            - Type
          properties:
            Type:
              const: WaitTagAdded
        then:
          required:
            - Params
          properties:
            Params:
              additionalProperties: false
              required:
                - Tag
              properties:
                Tag:
                  type: string
                  pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
      - if:
          required:
            - Type
          properties:
            Type:
              const: WaitTagRemoved
        then:
          required:
            - Params
          properties:
            Params:
              additionalProperties: false
              required:
                - Tag
              properties:
                Tag:
                  type: string
                  pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
      - if:
          required:
            - Type
          properties:
            Type:
              const: ApplyEffectToOwner
        then:
          required:
            - Params
          properties:
            Params:
              additionalProperties: false
              required:
                - EffectClass
              properties:
                EffectClass:
                  type: string
                  description: Name of a Gameplay Effect
      - if:
          required:
            - Type
          properties:
            Type:
              const: RemoveEffectFromOwner
        then:
          required:
            - Params
          properties:
            Params:
              additionalProperties: false
              required:
                - EffectClass
              properties:
                EffectClass:
                  type: string
                  description: Name of a Gameplay Effect
      - if:
          required:
            - Type
          properties:
            Type:
              const: ApplyEffectToTarget
        then:
          required:
            - Params
          properties:
            Params:
              additionalProperties: false
              required:
                - EffectClass
              properties:
                EffectClass:
                  type: string
                  description: Name of a Gameplay Effect
                MaxRange:
                  type: number
                  minimum: 0
                  description: Range limit; falls back to the ability MaxRange, 0 or absent = unbounded
                Affiliation:
                  type: string
                  enum:
                    - Any
                    - Allied
                    - Hostile
                    - Neutral
                    - SelfOnly
                    - ExcludeSelf
                  default: ExcludeSelf
                  description: Relative to the owning GC (§17.2)
                RequireTags:
                  type: array
                  items:
                    type: string
                    pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
                ExcludeTags:
                  type: array
                  items:
                    type: string
                    pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
      - if:
          required:
            - Type
          properties:
            Type:
              const: ApplyEffectToActorsInRadius
        then:
          required:
            - Params
          properties:
            Params:
              additionalProperties: false
              required:
                - EffectClass
                - Radius
              properties:
                EffectClass:
                  type: string
                  description: Name of a Gameplay Effect
                Radius:
                  type: number
                  exclusiveMinimum: 0
                Affiliation:
                  type: string
                  enum:
                    - Any
                    - Allied
                    - Hostile
                    - Neutral
                    - SelfOnly
                    - ExcludeSelf
                  default: ExcludeSelf
                  description: Relative to the owning GC (§17.2)
                RequireTags:
                  type: array
                  items:
                    type: string
                    pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
                ExcludeTags:
                  type: array
                  items:
                    type: string
                    pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
                MaxTargets:
                  type: integer
                  minimum: 0
                  description: Cap after ordering by distance then creation order; 0 = unbounded
      - if:
          required:
            - Type
          properties:
            Type:
              const: WaitAny
        then:
          required:
            - Params
          properties:
            Params:
              additionalProperties: false
              required:
                - Tasks
              properties:
                Tasks:
                  type: array
                  minItems: 1
                  description: Children activated together; the first to complete wins and the rest are cancelled. A child is a task that can wait, never an instantaneous core task (§10.7)
                  items:
                    allOf:
                      - $ref: "#/$defs/Task"
                      - not:
                          required:
                            - Type
                          properties:
                            Type:
                              enum:
                                - ApplyEffectToOwner
                                - RemoveEffectFromOwner
                                - ApplyEffectToTarget
                                - ApplyEffectToActorsInRadius
```

### Example (`schemas/examples/fireball_ability.yaml`)

```yaml
# Example: Fireball Ability
# An offensive magic ability with tag-based requirements. Its Tasks are the whole ability: a
# runtime needs no code for it (§10.7). The two presentation tasks only change how the cast looks,
# and a runtime without them completes them at once. The cast time is a WaitDelay, and the hit is
# an ApplyEffectToTarget on the nearest hostile controller in range (§10.8). Who is hostile is
# answered by the team model (§17.2).

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gameplay_ability.json
Name: FireballAbility
Tags:
  AbilityTags:
    - Ability.Magic.Fireball
    - Ability.Offensive
  ActivationRequiredTags:
    - State.CanCast
  ActivationBlockedTags:
    - State.Dead
    - State.Silenced
    - State.Stunned
    - State.Disarmed.Magic
  ActivationOwnedTags:
    - State.Casting
    - State.Busy
Cost: ManaCostEffect_25
Cooldown: FireballCooldown_5s
Tasks:
  - Type: PlayMontage
    Params:
      MontageToPlay: Anim_CastFireball
      PlayRate: 1.0
  - Type: WaitDelay
    Params:
      Duration: 0.5  # cast time, in tick-time units
  - Type: SpawnProjectile
    Params:
      ProjectileClass: Projectile_Fireball
      Speed: 2000.0
      Gravity: -980.0
  - Type: ApplyEffectToTarget
    Params:
      EffectClass: SimpleDamageEffect
      Affiliation: Hostile
      MaxRange: 20
Metadata:
  DisplayName: Fireball
  Description: Launch a ball of fire at the target, dealing damage on impact
  Icon: ui/icons/fireball.png
```

---

## Gameplay Controller

An actor's configuration: what a GC is created from (§4.6). A save is a gc_snapshot.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gameplay_controller.json`. Spec: §4.

### Schema (`schemas/gameplay_controller.yaml`)

```yaml
# Gameplay Controller Interface Schema Definition
# Based on UGAS Specification %%UGAS_VERSION%% - Section 4

type: object
# A controller CONFIGURATION (§4.6): what a GC is created from. It holds no saved state; a save is
# a gc_snapshot or world_save document (§14).

required:
  - Name
  - AttributeSets
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Name:
    type: string
    description: "Unique identifier of this controller configuration; scene placements reference it (§18.2)"
  OwnerActor:
    type: object
    description: "Logical owner of the GC (responsible for lifecycle, network authority, persistence). Optional: absent is the same as {} (§4.6)"
    additionalProperties: false
    properties:
      ActorID:
        type: string
        description: Unique identifier for the owner actor
      ActorType:
        type: string
        description: Type of the owner actor

  AvatarActor:
    type: object
    description: World spatial representation (optional, can be same as Owner)
    additionalProperties: false
    properties:
      ActorID:
        type: string
        description: Unique identifier for the avatar actor
      ActorType:
        type: string
        description: Type of the avatar actor

  AttributeSets:
    type: array
    items:
      type: [object, string]
      description: "A string is the short form of {Name: <string>} (§4.6)"
      additionalProperties: false
      properties:
        Name:
          type: string
          description: AttributeSet identifier
        Attributes:
          type: array
          items:
            type: object
            additionalProperties: false
            properties:
              Name:
                type: string
              BaseValue:
                type: number
                description: Overrides the attribute's DefaultBaseValue
    minItems: 1
    description: Registered attribute containers

  GrantedAbilities:
    type: array
    items:
      type: [object, string]
      description: "A string is the short form of {AbilityClass: <string>} (§4.6)"
      required:
        - AbilityClass
      additionalProperties: false
      properties:
        AbilityClass:
          type: string
          description: Ability class identifier
        Level:
          type: integer
          default: 1
          minimum: 1
          description: Ability level
        InputID:
          type: string
          description: >-
            Input binding identifier. References an Action Name from the input
            layer. When the bound Action triggers, the GC calls TryActivateAbility
            for this grant.
    description: All abilities granted to this GC

  StartupEffects:
    type: array
    items:
      type: [object, string]
      description: "A string is the short form of {EffectClass: <string>} (§4.6)"
      required:
        - EffectClass
      additionalProperties: false
      properties:
        EffectClass:
          type: string
          description: GameplayEffect class reference
        Level:
          type: integer
          minimum: 1
          default: 1
    description: Startup effects, applied in listed order at initialisation step 6 (§4.3, §4.6); a placement's StartupEffects follow them (§18.2)

  OwnedTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: "Tags this GC always has, granted through one runtime-generated Infinite effect at initialisation (§4.3). Never part of a save (§14)"

  Team:
    type: string
    minLength: 1
    description: "The team every GC created from this configuration is on, unless a scene placement names another (§17.2). Two GCs of one team are Allied, of two teams Hostile; a GC without a team is Neutral to every other. Never part of a save"

  ReplicationMode:
    type: string
    enum: [Minimal, Mixed, Full, None]
    default: Mixed
    description: "Replication strategy: Minimal (only cues & tags for AI), Mixed (full to owner, minimal to others for players), Full (complete to all for single-player/spectators), None (the GC does not replicate at all: server-only or single-player; the §13.2 modes do not apply)"

  Metadata:
    type: object
    description: Optional metadata for display and debugging
    additionalProperties: false
    properties:
      DisplayName:
        type: string
      Description:
        type: string
      Tags:
        type: array
        items:
          type: string
      DebugCategory:
        type: string
```

### Example (`schemas/examples/arena_controllers.yaml`)

```yaml
# Example: Gameplay Controller configurations (§4.6)
# The two controllers the arena scene places (arena_scene.yaml references them by Name).
# These are configurations, not snapshots: no handles, no current values. OwnedTags are tags the
# controller always has; they are granted through a runtime-generated Infinite effect (§4.3).

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gameplay_controller.json
Name: PlayerCharacter
OwnerActor:
  ActorType: PlayerState
AvatarActor:
  ActorType: PlayerCharacter
AttributeSets:
  - Name: VitalStatsSet
  - Name: SpellcastingSet
  - Name: CombatStatsSet
    Attributes:
      - Name: AttackPower
        BaseValue: 15.0
GrantedAbilities:
  - AbilityClass: FireballAbility
    Level: 1
    InputID: Fire
OwnedTags:
  - State.Alive
  - State.CanCast
ReplicationMode: Mixed
Metadata:
  DisplayName: Player Character
---
$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gameplay_controller.json
Name: Goblin
OwnerActor:
  ActorType: Enemy
AttributeSets:
  - Name: VitalStatsSet
  - Name: CombatStatsSet
    Attributes:
      - Name: Armor
        BaseValue: 5.0
OwnedTags:
  - State.Alive
ReplicationMode: Minimal
Metadata:
  DisplayName: Goblin
```

---

## Input Action

A device-independent input verb.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/input_action.json`. Spec: §11.

### Schema (`schemas/input_action.yaml`)

```yaml
# Input Action Definition Schema
# Based on UGAS Specification %%UGAS_VERSION%% - Section 11

type: object
required:
  - Name
  - ValueType
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Name:
    type: string
    description: Unique identifier for this action, referenced by InputID on granted abilities
  ValueType:
    type: string
    enum:
      - Digital
      - Axis1D
      - Axis2D
      - Axis3D
    description: >-
      Semantic value type this action produces. Digital actions emit trigger events
      (Started/Ongoing/Completed). Axis actions emit a continuous value each frame
      while nonzero.
  TriggerBehavior:
    type: string
    enum:
      - OnPressed
      - OnReleased
      - WhileHeld
      - OnTap
      - OnDoubleTap
    default: OnPressed
    description: >-
      When this action fires its trigger event. OnPressed fires once on activation. WhileHeld fires every frame while input is nonzero. OnTap fires at a release at most TapThreshold after its press; OnDoubleTap at the release of a second tap (§11.2).
  TapThreshold:
    type: number
    minimum: 0
    default: 0.2
    description: Maximum seconds of tick time from press to release, inclusive, for a tap of OnTap and OnDoubleTap
  DoubleTapWindow:
    type: number
    minimum: 0
    default: 0.3
    description: Maximum seconds of tick time, inclusive, from the release of the first tap to the press of the second for OnDoubleTap
  ConsumeInput:
    type: boolean
    default: true
    description: Whether an on binding of this action hides each Device Input it uses from the bindings of other actions with a strictly lower binding Priority (§11.2)
  Tags:
    type: object
    additionalProperties: false
    properties:
      ActionTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: Tags describing this action for bulk queries (e.g. disable all combat inputs)
  Metadata:
    type: object
    additionalProperties: false
    properties:
      DisplayName:
        type: string
        description: Localization-friendly name shown in control remapping UI
      Description:
        type: string
      Icon:
        type: string
      Category:
        type: string
        description: UI grouping for settings screens (e.g. Movement, Combat)
```

### Example (`schemas/examples/fire_action.yaml`)

```yaml
# Example: Fire Action (Shooter)
# Demonstrates a digital combat action with press-to-activate trigger behavior

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/input_action.json
Name: Fire
ValueType: Digital
TriggerBehavior: OnPressed
ConsumeInput: true
Tags:
  ActionTags:
    - Input.Type.Combat
Metadata:
  DisplayName: Fire Weapon
  Description: Pull the trigger on the equipped weapon
  Category: Combat
```

---

## Input Modifier

A reusable transformation of an input value (dead zone, scale, curve).

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/input_modifier.json`. Spec: §11.

### Schema (`schemas/input_modifier.yaml`)

```yaml
# Input Modifier Definition Schema
# Based on UGAS Specification %%UGAS_VERSION%% - Section 11

type: object
required:
  - Name
  - Type
allOf:
  - if:
      required:
        - Type
      properties:
        Type:
          const: Custom
    then:
      required:
        - Params
      properties:
        Params:
          required:
            - CalculatorClass
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Name:
    type: string
    description: Unique identifier for this modifier
  Type:
    type: string
    enum:
      - DeadZone
      - Sensitivity
      - ResponseCurve
      - AxisInvert
      - AxisScale
      - AxisSwizzle
      - RadialScaling
      - Normalize
      - TriggerThreshold
      - Clamp
      - Custom
    description: The processing operation this modifier performs
  Params:
    type: object
    description: Type-specific parameters
    additionalProperties: false
    properties:
      InnerThreshold:
        type: number
        minimum: 0
        maximum: 1
        description: "DeadZone: length at or below which the output is zero; between it and OuterThreshold the output is rescaled continuously from 0 to 1 (§11.6)"
      OuterThreshold:
        type: number
        minimum: 0
        maximum: 1
        description: "DeadZone: length at or above which the output is full (sign, or unit vector); the output is continuous (§11.6)"
      DeadZoneShape:
        type: string
        enum:
          - Axial
          - Radial
        description: "DeadZone: Axial rescales each component, Radial rescales the length of the whole vector (§11.6)"
      Multiplier:
        type: number
        description: "Sensitivity: linear multiplier (1.0 = no change)"
      MultiplierX:
        type: number
        description: "Sensitivity: multiplier of the X component (defaults to Multiplier)"
      MultiplierY:
        type: number
        description: "Sensitivity: multiplier of the Y component (defaults to Multiplier)"
      MultiplierZ:
        type: number
        description: "Sensitivity: multiplier of the Z component (defaults to Multiplier)"
      CurveType:
        type: string
        enum:
          - Linear
          - Exponential
          - SCurve
          - Custom
        description: "ResponseCurve: curve shape"
      Exponent:
        type: number
        description: "ResponseCurve: exponent for Exponential curves (1.0 = linear, 2.0 = quadratic)"
      CurvePoints:
        type: array
        items:
          type: object
          additionalProperties: false
          required:
            - In
            - Out
          properties:
            In:
              type: number
            Out:
              type: number
        description: "ResponseCurve: input-to-output points of a Custom curve, read in ascending In whatever their written order. The curve is linear between two points and takes the first or last Out outside them; one point makes it constant. It applies to the length of the value and keeps the direction. Two points with the same In are an authoring error (§11.6)"
      InvertX:
        type: boolean
        default: false
        description: "AxisInvert: invert horizontal axis"
      InvertY:
        type: boolean
        default: false
        description: "AxisInvert: invert vertical axis"
      ScaleX:
        type: number
        description: "AxisScale: horizontal scale factor"
      ScaleY:
        type: number
        description: "AxisScale: vertical scale factor"
      ScaleZ:
        type: number
        description: "AxisScale: depth scale factor (for Axis3D)"
      SwizzleOrder:
        type: string
        enum:
          - XYZ
          - XZY
          - YXZ
          - YZX
          - ZXY
          - ZYX
          - XY
          - YX
        description: "AxisSwizzle: letter i names the input component that output component i takes (e.g. YXZ swaps X and Y)"
      MaxRadius:
        type: number
        description: "RadialScaling: maximum radius for normalization"
      PressThreshold:
        type: number
        minimum: 0
        maximum: 1
        default: 0.5
        description: "TriggerThreshold: analog value above which a trigger counts as pressed"
      Min:
        type: number
        description: "Clamp: minimum value"
      Max:
        type: number
        description: "Clamp: maximum value"
      CalculatorClass:
        type: string
        description: "Custom: engine-specific class implementing the modifier logic"
  UserConfigurable:
    type: boolean
    default: false
    description: >-
      Whether this modifier's params are exposed in the player's settings screen.
      When true, the runtime SHOULD present relevant params (e.g. sensitivity
      slider, invert-Y toggle) in the controls menu.
  Metadata:
    type: object
    additionalProperties: false
    properties:
      DisplayName:
        type: string
        description: Name shown in settings UI when UserConfigurable
      Description:
        type: string
```

### Example (`schemas/examples/stick_deadzone_modifier.yaml`)

```yaml
# Example: Stick Deadzone Modifier
# Demonstrates a user-configurable radial dead zone for gamepad analog sticks

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/input_modifier.json
Name: StickDeadzone
Type: DeadZone
Params:
  InnerThreshold: 0.15
  OuterThreshold: 0.95
  DeadZoneShape: Radial
UserConfigurable: true
Metadata:
  DisplayName: Stick Dead Zone
  Description: Inner dead zone radius for analog sticks
```

---

## Input Mapping

Bindings from physical inputs to Input Actions for one device family.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/input_mapping.json`. Spec: §11.

### Schema (`schemas/input_mapping.yaml`)

```yaml
# Input Mapping Definition Schema
# Based on UGAS Specification %%UGAS_VERSION%% - Section 11

type: object
required:
  - ActionSet
  - Bindings
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  ActionSet:
    type: string
    description: The ActionSet this mapping belongs to
  Platform:
    type: string
    enum:
      - PC
      - Console
      - Mobile
      - VR
    description: >-
      Optional platform filter. When set, these bindings only apply on the
      specified platform. Omit for universal bindings.
  Bindings:
    type: array
    items:
      $ref: "#/$defs/Binding"
    minItems: 1
  Metadata:
    type: object
    additionalProperties: false
    properties:
      DisplayName:
        type: string
      Description:
        type: string

$defs:
  DeviceInput:
    type: object
    required:
      - Device
      - Input
    additionalProperties: false
    properties:
      Device:
        type: string
        enum:
          - Keyboard
          - Mouse
          - Gamepad
          - Touch
          - Gyro
          - Custom
        description: Device family
      Input:
        type: string
        description: "Canonical input identifier (§11.4). For Keyboard, Mouse, Gamepad and Gyro it must be a catalogued name; for Touch it follows the Touch. notation; for Custom it is free."
      CustomDeviceName:
        type: string
        description: When Device is Custom, the specific hardware identifier (e.g. FlightStick, SteeringWheel)
    allOf:
      - if:
          required:
            - Device
          properties:
            Device:
              const: Keyboard
        then:
          properties:
            Input:
              $ref: "#/$defs/KeyboardInput"
      - if:
          required:
            - Device
          properties:
            Device:
              const: Mouse
        then:
          properties:
            Input:
              $ref: "#/$defs/MouseInput"
      - if:
          required:
            - Device
          properties:
            Device:
              const: Gamepad
        then:
          properties:
            Input:
              $ref: "#/$defs/GamepadInput"
      - if:
          required:
            - Device
          properties:
            Device:
              const: Gyro
        then:
          properties:
            Input:
              $ref: "#/$defs/GyroInput"
      - if:
          required:
            - Device
          properties:
            Device:
              const: Touch
        then:
          properties:
            Input:
              pattern: "^Touch\\.[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"

  KeyboardInput:
    type: string
    description: "Keyboard inputs (§11.4). A key is named by its position on a US QWERTY layout, not by the character it types."
    enum:
      - Key.A
      - Key.B
      - Key.C
      - Key.D
      - Key.E
      - Key.F
      - Key.G
      - Key.H
      - Key.I
      - Key.J
      - Key.K
      - Key.L
      - Key.M
      - Key.N
      - Key.O
      - Key.P
      - Key.Q
      - Key.R
      - Key.S
      - Key.T
      - Key.U
      - Key.V
      - Key.W
      - Key.X
      - Key.Y
      - Key.Z
      - Key.0
      - Key.1
      - Key.2
      - Key.3
      - Key.4
      - Key.5
      - Key.6
      - Key.7
      - Key.8
      - Key.9
      - Key.F1
      - Key.F2
      - Key.F3
      - Key.F4
      - Key.F5
      - Key.F6
      - Key.F7
      - Key.F8
      - Key.F9
      - Key.F10
      - Key.F11
      - Key.F12
      - Key.Space
      - Key.Enter
      - Key.Escape
      - Key.Tab
      - Key.Backspace
      - Key.Delete
      - Key.Insert
      - Key.Home
      - Key.End
      - Key.PageUp
      - Key.PageDown
      - Key.CapsLock
      - Key.LeftShift
      - Key.RightShift
      - Key.LeftCtrl
      - Key.RightCtrl
      - Key.LeftAlt
      - Key.RightAlt
      - Key.LeftMeta
      - Key.RightMeta
      - Key.UpArrow
      - Key.DownArrow
      - Key.LeftArrow
      - Key.RightArrow
      - Key.Minus
      - Key.Equals
      - Key.LeftBracket
      - Key.RightBracket
      - Key.Backslash
      - Key.Semicolon
      - Key.Quote
      - Key.Comma
      - Key.Period
      - Key.Slash
      - Key.Backquote
      - Key.Numpad0
      - Key.Numpad1
      - Key.Numpad2
      - Key.Numpad3
      - Key.Numpad4
      - Key.Numpad5
      - Key.Numpad6
      - Key.Numpad7
      - Key.Numpad8
      - Key.Numpad9
      - Key.NumpadAdd
      - Key.NumpadSubtract
      - Key.NumpadMultiply
      - Key.NumpadDivide
      - Key.NumpadDecimal
      - Key.NumpadEnter

  MouseInput:
    type: string
    description: "Mouse inputs (§11.4)"
    enum:
      - Mouse.LeftButton
      - Mouse.RightButton
      - Mouse.MiddleButton
      - Mouse.BackButton
      - Mouse.ForwardButton
      - Mouse.Axis
      - Mouse.Axis.X
      - Mouse.Axis.Y
      - Mouse.Scroll

  GamepadInput:
    type: string
    description: "Gamepad inputs (§11.4)"
    enum:
      - Gamepad.FaceBottom
      - Gamepad.FaceRight
      - Gamepad.FaceLeft
      - Gamepad.FaceTop
      - Gamepad.LeftShoulder
      - Gamepad.RightShoulder
      - Gamepad.LeftTrigger
      - Gamepad.RightTrigger
      - Gamepad.LeftStick
      - Gamepad.LeftStick.X
      - Gamepad.LeftStick.Y
      - Gamepad.RightStick
      - Gamepad.RightStick.X
      - Gamepad.RightStick.Y
      - Gamepad.LeftStickPress
      - Gamepad.RightStickPress
      - Gamepad.DPad.Up
      - Gamepad.DPad.Down
      - Gamepad.DPad.Left
      - Gamepad.DPad.Right
      - Gamepad.Start
      - Gamepad.Select

  GyroInput:
    type: string
    description: "Gyro inputs (§11.4)"
    enum:
      - Gyro.Pitch
      - Gyro.Yaw
      - Gyro.Roll

  CompositeInputs:
    type: object
    description: >-
      Composes digital inputs into an axis value: X is Right - Left, Y is Up - Down, Z is Forward - Backward, scaled to length 1 when longer (§11.5). Forward and Backward are for Axis3D actions only; on an Axis2D action they are an authoring error. Used for WASD-to-2D-vector, arrow-keys-to-axis, etc.
    additionalProperties: false
    properties:
      Up:
        $ref: "#/$defs/DeviceInput"
      Down:
        $ref: "#/$defs/DeviceInput"
      Left:
        $ref: "#/$defs/DeviceInput"
      Right:
        $ref: "#/$defs/DeviceInput"
      Forward:
        $ref: "#/$defs/DeviceInput"
      Backward:
        $ref: "#/$defs/DeviceInput"

  Binding:
    type: object
    required:
      - Action
    oneOf:
      - required:
          - Inputs
      - required:
          - CompositeInputs
    additionalProperties: false
    properties:
      Action:
        type: string
        description: Reference to an Action Name
      Inputs:
        type: array
        items:
          $ref: "#/$defs/DeviceInput"
        minItems: 1
        description: >-
          Device input(s) for this binding. A single entry is a simple binding.
          For a Digital action several entries form a chord (all must be active
          simultaneously); for an Axis2D / Axis3D action they are the value's
          components in declaration order (§11.5).
      CompositeInputs:
        $ref: "#/$defs/CompositeInputs"
      Modifiers:
        type: array
        items:
          type: string
        description: Ordered list of Modifier references applied to the raw input value (pipeline order)
      Priority:
        type: integer
        default: 0
        description: >-
          When several bindings of the same Action are on, the Action takes the value of the one with the highest Priority, on a tie the first in mapping and declaration order (§11.10); values are never summed. An on binding of an Action with ConsumeInput hides its Device Inputs from the bindings of other Actions with a strictly lower Priority (§11.2).
      HoldThreshold:
        type: number
        minimum: 0
        description: >-
          Seconds of tick time the value must stay nonzero, after modifiers and
          without interruption, before the binding turns on (§11.10).
          Useful for distinguishing tap (interact) from hold (pick up).
      bIsRebindable:
        type: boolean
        default: true
        description: Whether the player can change this binding in controls settings
      Tags:
        type: object
        additionalProperties: false
        properties:
          RequiredTags:
            type: array
            items:
              type: string
              pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
            description: Additional tag requirements beyond the ActionSet's ActivationTags
```

### Example (`schemas/examples/onfoot_pc_mapping.yaml`)

```yaml
# Example: OnFoot PC Mapping (Shooter)
# Demonstrates keyboard+mouse bindings with WASD composition and modifier references

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/input_mapping.json
ActionSet: OnFoot
Platform: PC
Bindings:
  - Action: Fire
    Inputs:
      - Device: Mouse
        Input: Mouse.LeftButton

  - Action: Aim
    Inputs:
      - Device: Mouse
        Input: Mouse.RightButton

  - Action: Reload
    Inputs:
      - Device: Keyboard
        Input: Key.R

  - Action: Move
    CompositeInputs:
      Up:
        Device: Keyboard
        Input: Key.W
      Down:
        Device: Keyboard
        Input: Key.S
      Left:
        Device: Keyboard
        Input: Key.A
      Right:
        Device: Keyboard
        Input: Key.D

  - Action: Look
    Inputs:
      - Device: Mouse
        Input: Mouse.Axis.X
      - Device: Mouse
        Input: Mouse.Axis.Y
    Modifiers:
      - MouseSensitivity

  - Action: Jump
    Inputs:
      - Device: Keyboard
        Input: Key.Space

  - Action: Sprint
    Inputs:
      - Device: Keyboard
        Input: Key.LeftShift

  - Action: Interact
    Inputs:
      - Device: Keyboard
        Input: Key.E

  - Action: CycleWeapon
    Inputs:
      - Device: Mouse
        Input: Mouse.Scroll
Metadata:
  DisplayName: On Foot (Keyboard + Mouse)
  Description: Default PC bindings for on-foot shooter gameplay
```

---

## Input Action Set

A group of Input Actions enabled together, gated by tags.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/input_action_set.json`. Spec: §11.

### Schema (`schemas/input_action_set.yaml`)

```yaml
# Input Action Set Definition Schema
# Based on UGAS Specification %%UGAS_VERSION%% - Section 11

type: object
required:
  - Name
  - Actions
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Name:
    type: string
    description: Unique identifier for this action set
  Actions:
    type: array
    items:
      type: string
      description: Reference to an Action Name
    minItems: 1
    description: Actions available when this set is active
  Priority:
    type: integer
    default: 0
    description: >-
      When multiple sets are active and contain the same Action, the highest
      priority wins. Enables layering (e.g. a Dialogue set overlays OnFoot).
  ActivationTags:
    type: object
    additionalProperties: false
    properties:
      RequiredTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: Tags required on the owning GC for this set to be active (AND logic)
      BlockedTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: Tags that deactivate this set if any are present on the GC
  Exclusive:
    type: boolean
    default: false
    description: >-
      If true, activating this set deactivates all other non-exclusive sets at
      the same or lower priority. Useful for modal contexts like vehicles or cutscenes.
  InputBuffer:
    type: object
    description: Input buffering configuration of this set (§11.7). A set without one does not buffer.
    additionalProperties: false
    properties:
      Enabled:
        type: boolean
        default: false
      BufferWindow:
        type: number
        minimum: 0
        default: 0.15
        description: Buffer window in seconds
      MaxBufferSize:
        type: integer
        minimum: 1
        default: 3
  Metadata:
    type: object
    additionalProperties: false
    properties:
      DisplayName:
        type: string
      Description:
        type: string
```

### Example (`schemas/examples/onfoot_action_set.yaml`)

```yaml
# Example: OnFoot Action Set (Shooter)
# Demonstrates tag-driven activation with input buffering

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/input_action_set.json
Name: OnFoot
Actions:
  - Move
  - Look
  - Fire
  - Aim
  - Reload
  - Jump
  - Sprint
  - Interact
  - CycleWeapon
Priority: 0
ActivationTags:
  RequiredTags:
    - State.Alive
  BlockedTags:
    - State.InVehicle
    - State.Cutscene
InputBuffer:
  Enabled: true
  BufferWindow: 0.12
  MaxBufferSize: 2
Metadata:
  DisplayName: On Foot
  Description: Standard FPS controls while on foot
```

---

## Scene

Controller placements, regions and spawn points composed into a world.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/scene.json`. Spec: §18.

### Schema (`schemas/scene.yaml`)

```yaml
# Scene Composition Schema Definition
# Based on UGAS Specification %%UGAS_VERSION%% - Section 18

type: object
required:
  - Name
  - Placements
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Name:
    type: string
    description: Unique scene identifier
  Extends:
    type: array
    description: Names of parent scenes this scene composes on top of, additively
    items:
      type: string
  Placements:
    type: array
    description: Gameplay Controller instances placed into the world
    items:
      type: object
      required:
        - Controller
      additionalProperties: false
      properties:
        Controller:
          type: string
          description: Name of the gameplay_controller configuration to instantiate (§18.2)
        InstanceId:
          type: string
          description: Stable identity for this instance, used as the persistence key
        PlayerIndex:
          type: integer
          minimum: 0
          description: The local player whose input is routed to this instance, numbered from 0 (§11.9). Omitted = the instance receives no input. Unique among the enabled placements of a loaded world
        Position:
          type: array
          description: World position as x, y, z
          items:
            type: number
          minItems: 3
          maxItems: 3
        Rotation:
          type: array
          description: World rotation as a quaternion x, y, z, w
          items:
            type: number
          minItems: 4
          maxItems: 4
        Team:
          type: string
          minLength: 1
          description: The instance's team, in place of the one its controller configuration names (§17.2). Two instances of one team are Allied, of two teams Hostile; without a team, Neutral
        StartupTags:
          type: array
          description: Tags held by the instance for its lifetime, granted through one runtime-generated Infinite effect (§18.2)
          items:
            type: string
            pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        StartupEffects:
          type: array
          description: Effects applied to the instance on spawn, in listed order, after its configuration's startup effects and the placement's StartupTags (§18.2 rule 3); the same entries as a configuration's StartupEffects (§4.6)
          items:
            type: [object, string]
            description: "A string is the short form of {EffectClass: <string>} (§4.6)"
            required:
              - EffectClass
            additionalProperties: false
            properties:
              EffectClass:
                type: string
                description: GameplayEffect class reference
              Level:
                type: integer
                minimum: 1
                default: 1
        AttributeOverrides:
          type: object
          description: Base Values that replace the configuration's, before any effect is applied (§18.2 rule 3); each key names an attribute the controller registers
          additionalProperties:
            type: number
        Enabled:
          type: boolean
          description: Whether the instance spawns active (default true)
  Regions:
    type: array
    description: Standing zones active while the scene is loaded
    items:
      type: object
      required:
        - Name
        - Shape
        - Origin
      anyOf:
        - required:
            - AppliedEffects
        - required:
            - GrantedTags
      additionalProperties: false
      properties:
        Name:
          type: string
          description: Region identifier
        Shape:
          type: string
          description: Volume shape (§17.2)
          enum:
            - Sphere
            - Box
            - Capsule
        Origin:
          type: array
          description: World position as x, y, z. Sphere or box centre; for a capsule, the point P0 and P1 are measured from (§17.4)
          items:
            type: number
          minItems: 3
          maxItems: 3
        Radius:
          type: number
          exclusiveMinimum: 0
          description: Sphere or capsule radius
        HalfExtents:
          type: array
          description: Box half extents as x, y, z
          items:
            type: number
            minimum: 0
          minItems: 3
          maxItems: 3
        Orientation:
          type: array
          description: Box rotation as a quaternion x, y, z, w; identity if absent
          items:
            type: number
          minItems: 4
          maxItems: 4
        P0:
          type: array
          description: First capsule end point, as an x, y, z offset from Origin (§17.4)
          items:
            type: number
          minItems: 3
          maxItems: 3
        P1:
          type: array
          description: Second capsule end point, as an x, y, z offset from Origin (§17.4)
          items:
            type: number
          minItems: 3
          maxItems: 3
        Filter:
          type: object
          description: Which GCs the region acts on (§17.4). Only RequireTags and ExcludeTags, since a region is not a GC and has no Affiliation or result cap; omitted = all spatial GCs
          additionalProperties: false
          properties:
            RequireTags:
              type: array
              description: Candidate must own all these tags (§7, hierarchical)
              items:
                type: string
                pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
            ExcludeTags:
              type: array
              description: Candidate must own none of these tags
              items:
                type: string
                pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        AppliedEffects:
          type: array
          description: Names of effects applied to a GC on entry and removed on exit (§17.4)
          minItems: 1
          items:
            type: string
        GrantedTags:
          type: array
          description: Tags held by occupants while inside the region; shorthand for one runtime-generated Infinite effect (§17.4)
          minItems: 1
          items:
            type: string
            pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
      allOf:
        - if:
            properties:
              Shape:
                const: Sphere
          then:
            required:
              - Radius
        - if:
            properties:
              Shape:
                const: Box
          then:
            required:
              - HalfExtents
        - if:
            properties:
              Shape:
                const: Capsule
          then:
            required:
              - P0
              - P1
              - Radius
  SpawnPoints:
    type: array
    description: Named poses for dynamic spawning at runtime
    items:
      type: object
      required:
        - Name
        - Position
      additionalProperties: false
      properties:
        Name:
          type: string
          description: Spawn point identifier
        Position:
          type: array
          description: Spawn position as x, y, z
          items:
            type: number
          minItems: 3
          maxItems: 3
        Rotation:
          type: array
          description: Spawn rotation as a quaternion x, y, z, w
          items:
            type: number
          minItems: 4
          maxItems: 4
        Tags:
          type: array
          description: Classification tags for spawn selection
          items:
            type: string
            pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
  Metadata:
    type: object
    description: Non-normative authoring metadata
    additionalProperties: true
```

### Example (`schemas/examples/arena_scene.yaml`)

```yaml
# Example: Arena Scene
# A small combat arena — a player, two enemies, a hazard zone, and a respawn point.
# PlayerCharacter and Goblin name the controller configurations in arena_controllers.yaml (§18.2).
# Team puts each instance on a side (§17.2): the goblins are Hostile to the player and Allied with
# each other. StartupTags classify an instance; they do not decide who is hostile.
# The lava pit shows both region forms (§17.4): an effect applied on entry and removed on exit,
# and the GrantedTags shorthand.

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/scene.json
Name: Arena
Placements:
  - Controller: PlayerCharacter
    InstanceId: player-1
    PlayerIndex: 0  # the first local player's input is routed to this instance (§11.9)
    Position: [0, 0, 0]
    Team: Player
  - Controller: Goblin
    InstanceId: goblin-1
    Position: [5, 0, 3]
    Team: Enemy
    StartupTags:
      - Rank.Runt
    AttributeOverrides:
      Health: 60
  - Controller: Goblin
    InstanceId: goblin-2
    Position: [-4, 0, 6]
    Team: Enemy
Regions:
  - Name: LavaPit
    Shape: Sphere
    Origin: [0, 0, 10]
    Radius: 4
    AppliedEffects:
      - LavaBurnEffect
    GrantedTags:
      - Zone.Hazard.Fire
SpawnPoints:
  - Name: PlayerRespawn
    Position: [0, 0, -8]
    Tags:
      - Spawn.Player
```

---

## GC Snapshot (save)

A state document, not an entity: the saved state of one Gameplay Controller. A runtime writes it when it saves and reads it when it loads; an author never writes one.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gc_snapshot.json`. Spec: §14.2, §14.3.

### Schema (`schemas/gc_snapshot.yaml`)

```yaml
# GC Snapshot Schema Definition
# Based on UGAS Specification %%UGAS_VERSION%% - Section 14.2. A state document: a runtime writes it, no author does

type: object
required:
- Version
- OwnerActorID
- AttributeSets
- ActiveEffects
- GrantedAbilities
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Version:
    type: integer
    description: Monotonic snapshot version for forward-compatibility checks. A version the runtime does
      not read refuses the load (unsupported-version, §14.4.1)
  OwnerActorID:
    type: string
    description: 'Reference to the snapshotted GC: in a world save, its InstanceId (§14.6)'
  CaptureTimestamp:
    type: number
    description: 'Title-defined clock reading at capture, when the title keeps one. Not a duration and
      not tick time: only the reference point for §14.5'
  AttributeSets:
    type: array
    description: Base Values, one entry per registered AttributeSet
    items:
      type: object
      required:
      - Name
      - Attributes
      additionalProperties: false
      properties:
        Name:
          type: string
          description: AttributeSet name (§6)
        Attributes:
          type: array
          description: One entry per attribute registered in the set
          items:
            type: object
            required:
            - Name
            - BaseValue
            additionalProperties: false
            properties:
              Name:
                type: string
                description: Attribute name, unique within its set
              BaseValue:
                type: number
                description: Authoritative Base Value at capture, restored verbatim (§14.4)
              CurrentValue:
                type: number
                description: Debug/validation copy of the Current Value at capture. Never restored (§14.4
                  step 6)
  ActiveEffects:
    type: array
    description: 'Every serialized effect instance: running instances in the order they became active,
      then waiting ones grouped by queue (§14.3); a running record after a waiting one is malformed (§14.4.1;
      not checked by the schema)'
    items:
      $ref: '#/$defs/ActiveEffectRecord'
  LastEffectHandle:
    type: string
    pattern: ^[1-9][0-9]*$
    description: 'The greatest effect handle the GC has issued. Absent: the greatest Handle in ActiveEffects'
  LastGrantHandle:
    type: string
    pattern: ^[1-9][0-9]*$
    description: 'The greatest grant handle the GC has issued. Absent: the greatest grant handle in the
      snapshot. Not below any grant handle of the snapshot (§14.4.1; not checked by the schema)'
  GrantedAbilities:
    type: array
    description: The grants no effect instance holds, in grant order (§8.1)
    items:
      type: object
      required:
      - AbilityClass
      - Level
      - Handle
      additionalProperties: false
      properties:
        AbilityClass:
          type: string
          description: Name of the ability definition
        Level:
          type: integer
          minimum: 1
          description: Level of the grant (>= 1)
        InputID:
          type: string
          description: Input Action bound to the grant (§11.2), when it has one
        Handle:
          type: string
          description: "Grant handle (§8.1), written like an effect handle: the decimal digits of a positive integer. Preserved across save and load. Unique within the snapshot, GrantHandles entries included (§14.4.1; not checked by the schema)"
          pattern: ^[1-9][0-9]*$
  Regions:
    type: array
    description: 'The regions the GC is a member of, in the order the regions are declared (§18.3). Absent:
      none. A region listed twice is malformed; a runtime checks it (§14.4.1).'
    items:
      type: object
      description: One region membership (§14.2)
      required:
      - Region
      - AppliedEffects
      additionalProperties: false
      properties:
        Region:
          type: string
          description: Name of the region (§17.4)
        AppliedEffects:
          type: array
          description: Handles of the instances the region applied to this GC that are still running or
            waiting, in the order it applied them
          items:
            type: string
            pattern: ^[1-9][0-9]*$
            description: An effect handle (§9.9), written as the decimal digits of a positive integer
  Stream:
    $ref: '#/$defs/StreamState'
    description: 'The GC''s controller stream (§14.3.6). Absent: a restore of this snapshot alone leaves the controller stream as it is; in a world load the instance has the stream of its Seed with no word drawn (§14.6)'
$defs:
  ActiveEffectRecord:
    type: object
    description: One serialized effect instance (§14.3)
    required:
    - Handle
    - EffectClass
    - DurationPolicy
    - Level
    additionalProperties: false
    properties:
      Handle:
        type: string
        pattern: ^[1-9][0-9]*$
        description: This instance's handle (§9.9), written as the decimal digits of a positive integer.
          Preserved across save and load. Unique within the snapshot (§14.4.1; not checked by the schema)
      EffectClass:
        type: string
        description: Name of the GameplayEffect definition this instance was created from
      DurationPolicy:
        type: string
        enum:
        - HasDuration
        - Infinite
        description: Duration policy of the originating effect. Instant effects leave no record
      Level:
        type: integer
        minimum: 1
        description: 'Effect level at time of application: an integer >= 1 (§9.9)'
      InstigatorGC:
        type: string
        description: 'Stable identity of the instance''s instigator. Absent: the instance has none; never
          read as self-applied (§14.3.2)'
      SourceAbility:
        type: string
        description: Name of the ability that applied this instance, whenever one did (§14.3.2)
      RemainingDuration:
        type: number
        exclusiveMinimum: 0
        description: Remaining duration in tick-time units, greater than zero (§14.3.1). Present if and
          only if DurationPolicy is HasDuration
      PeriodicState:
        type: object
        description: Periodic execution state (§14.3.3). Present if and only if the effect has a Period
        required:
        - PeriodElapsed
        - ExecutionCount
        additionalProperties: false
        properties:
          PeriodElapsed:
            type: number
            minimum: 0
            description: Tick time elapsed since the last periodic execution (or since application, before
              the first); 0 <= PeriodElapsed < Period. 0 on a waiting record
          ExecutionCount:
            type: integer
            minimum: 0
            description: 'Scheduled executions performed: n of §9.3 rule 1. The execution on application
              is not counted. 0 on a waiting record'
      ExecutionPolicyState:
        type: object
        description: Execution policy state (§14.3.4). Present if and only if the effect's policy is RunInSequence
        required:
        - QueueIndex
        additionalProperties: false
        properties:
          QueueIndex:
            type: integer
            minimum: 0
            description: 0-based position in the RunInSequence queue of its instance key. 0 is the running
              instance; higher values are waiting, in order
      ActivationOrder:
        type: integer
        description: Rank among the running instances of the world, in the order they became active; only
          comparisons matter (§14.3.5). Never on a waiting record. In a snapshot, on every running record
          or on none (§14.4.1; not checked by the schema)
      CapturedAttributes:
        type: object
        description: 'Attribute values captured at application (Snapshot: true magnitudes, §9.4.2; OnApplication
          captures, §9.5), keyed by the side the magnitude or capture names, then by attribute name'
        additionalProperties: false
        properties:
          Source:
            type: object
            additionalProperties: &id001
              type: number
            description: Captured values read from the source side, by attribute name
          Target:
            type: object
            additionalProperties: *id001
            description: Captured values read from the target, by attribute name
      SourceLastValues:
        type: object
        additionalProperties: *id001
        description: 'Value of each Attribute the instance reads from an instigator that is another GC by a late Source read (live or execution-time Source magnitude, OnExecution Source capture), keyed by attribute name. Required, for every Attribute those reads read, on a record whose instigator is another GC; a load refuses a record that lacks one (§9.4.2, §14.3.2, §14.4.1). Absent on a record whose effect makes no late Source read; an empty object reads as absent'
      SetByCallerMagnitudes:
        type: object
        additionalProperties: *id001
        description: SetByCaller magnitudes supplied at application time, keyed by data tag
      GrantHandles:
        type: array
        minItems: 1
        description: "Handles of the grants this instance holds (§9.8): one for each entry of its effect's GrantedAbilities that was granted, in declaration order, skipping the entries whose ability the runtime refused. Present if and only if the instance is running and holds at least one grant; a waiting record carries none. Each unique within the snapshot, GrantedAbilities handles included (§14.4.1; not checked by the schema)"
        items:
          type: string
          pattern: ^[1-9][0-9]*$
      Stream:
        $ref: '#/$defs/StreamState'
        description: The instance's effect stream (§14.3.6). Present if and only if the effect has Executions
    allOf:
    - if:
        properties:
          DurationPolicy:
            const: HasDuration
      then:
        required:
        - RemainingDuration
      else:
        not:
          required:
          - RemainingDuration
    - if:
        required:
        - ExecutionPolicyState
        properties:
          ExecutionPolicyState:
            properties:
              QueueIndex:
                minimum: 1
      then:
        not:
          anyOf:
          - required:
            - ActivationOrder
          - required:
            - GrantHandles
        properties:
          PeriodicState:
            properties:
              PeriodElapsed:
                const: 0
              ExecutionCount:
                const: 0
          Stream:
            properties:
              Draws:
                const: 0
  StreamState:
    type: object
    description: One random stream, saved with its holder (§9.5.1, §14.3.6)
    required:
    - Profile
    - State
    - Increment
    - Draws
    additionalProperties: false
    properties:
      Profile:
        type: string
        description: 'RNG profile name (§9.5.1): ugas-pcg32-v1 for the reference profile'
      State:
        type: string
        pattern: ^(0|[1-9][0-9]*)$
        description: 'Generator state: unsigned 64-bit, as a canonical decimal string (no leading zero),
          never a JSON number. A value above 2^64-1 is malformed (§14.4.1); the schema does not check
          the bound'
      Increment:
        type: string
        pattern: ^([1-9][0-9]*)?[13579]$
        description: 'Stream increment: unsigned 64-bit and odd, as a canonical decimal string (no leading
          zero), never a JSON number. A value above 2^64-1 is malformed (§14.4.1); the schema does not
          check the bound'
      Draws:
        type: integer
        minimum: 0
        description: Raw words drawn so far. The two initialization steps are not counted
```

---

## World Save (save)

A state document, not an entity: the saved state of a whole world, one GC snapshot per instance. A runtime writes it; an author never writes one.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/world_save.json`. Spec: §14.6.

### Schema (`schemas/world_save.yaml`)

```yaml
# World Save Schema Definition
# Based on UGAS Specification %%UGAS_VERSION%% - Section 14.6. A state document: a runtime writes it, no author does

type: object
required:
- Version
- Scene
- Time
- Instances
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Version:
    type: integer
    description: Version of the save format, as in GCSnapshot
  ContentVersion:
    type: string
    description: Title-defined name of the data the world was captured against. A runtime does not read
      it
  CaptureTimestamp:
    type: number
    description: 'Title-defined clock reading at capture (§14.5). Not tick time. A world capture given one writes it here and on every snapshot, the same value; a load does not compare them (§14.6)'
  Scene:
    type: string
    description: 'Name of the scene the world was loaded from (§18.3). A world load gives the world the regions of this scene and no other (§14.6)'
  Time:
    type: number
    minimum: 0
    description: The world's tick-time clock at capture (§9.2). Never negative.
  Instances:
    type: array
    description: Every GC of the world, in creation order (§17.2)
    items:
      type: object
      required:
      - InstanceId
      - Snapshot
      dependencies:
        Rotation:
        - Position
      additionalProperties: false
      properties:
        InstanceId:
          type: string
          description: 'The instance''s stable identity: the placement''s InstanceId (§18.2), or the identity
            the title gave a spawned instance. Unique in the save (§14.4.1; not checked by the schema)'
        Controller:
          type: string
          description: Name of the controller configuration. Required when the instance is not a placement
            of the scene
        Team:
          type: string
          description: The instance's team (§17.2). Written when the instance is not a placement of the
            scene and has one
        Position:
          type: array
          description: 'The instance''s anchor position as x, y, z (§17.1), when it has an anchor. Absent: the loaded instance has none; the placement''s Position is not read (§14.6)'
          items:
            type: number
          minItems: 3
          maxItems: 3
        Rotation:
          type: array
          description: 'The anchor''s Orientation as a quaternion x, y, z, w; identity if absent, as for a placement (§18.2). Only with Position (§14.4.1)'
          items:
            type: number
          minItems: 4
          maxItems: 4
        Snapshot:
          description: The instance's state (§14.2). Its OwnerActorID equals InstanceId. Every running
            record carries an ActivationOrder (§14.3.5)
          allOf:
          - $ref: '#/$defs/GCSnapshot'
          - properties:
              ActiveEffects:
                items:
                  if:
                    required:
                    - ExecutionPolicyState
                    properties:
                      ExecutionPolicyState:
                        properties:
                          QueueIndex:
                            minimum: 1
                  else:
                    required:
                    - ActivationOrder
  Extensions:
    type: object
    description: Runtime-specific data, by runtime name. A loader ignores what it does not know
$defs:
  GCSnapshot:
    type: object
    required:
    - Version
    - OwnerActorID
    - AttributeSets
    - ActiveEffects
    - GrantedAbilities
    additionalProperties: false
    properties:
      $schema:
        type: string
        description: Schema URL this document declares; ignored by runtimes
      Version:
        type: integer
        description: Monotonic snapshot version for forward-compatibility checks. A version the runtime
          does not read refuses the load (unsupported-version, §14.4.1)
      OwnerActorID:
        type: string
        description: 'Reference to the snapshotted GC: in a world save, its InstanceId (§14.6)'
      CaptureTimestamp:
        type: number
        description: 'Title-defined clock reading at capture, when the title keeps one. Not a duration
          and not tick time: only the reference point for §14.5'
      AttributeSets:
        type: array
        description: Base Values, one entry per registered AttributeSet
        items:
          type: object
          required:
          - Name
          - Attributes
          additionalProperties: false
          properties:
            Name:
              type: string
              description: AttributeSet name (§6)
            Attributes:
              type: array
              description: One entry per attribute registered in the set
              items:
                type: object
                required:
                - Name
                - BaseValue
                additionalProperties: false
                properties:
                  Name:
                    type: string
                    description: Attribute name, unique within its set
                  BaseValue:
                    type: number
                    description: Authoritative Base Value at capture, restored verbatim (§14.4)
                  CurrentValue:
                    type: number
                    description: Debug/validation copy of the Current Value at capture. Never restored
                      (§14.4 step 6)
      ActiveEffects:
        type: array
        description: 'Every serialized effect instance: running instances in the order they became active,
          then waiting ones grouped by queue (§14.3); a running record after a waiting one is malformed
          (§14.4.1; not checked by the schema)'
        items:
          $ref: '#/$defs/ActiveEffectRecord'
      LastEffectHandle:
        type: string
        pattern: ^[1-9][0-9]*$
        description: 'The greatest effect handle the GC has issued. Absent: the greatest Handle in ActiveEffects'
      LastGrantHandle:
        type: string
        pattern: ^[1-9][0-9]*$
        description: 'The greatest grant handle the GC has issued. Absent: the greatest grant handle in
          the snapshot. Not below any grant handle of the snapshot (§14.4.1; not checked by the schema)'
      GrantedAbilities:
        type: array
        description: The grants no effect instance holds, in grant order (§8.1)
        items:
          type: object
          required:
          - AbilityClass
          - Level
          - Handle
          additionalProperties: false
          properties:
            AbilityClass:
              type: string
              description: Name of the ability definition
            Level:
              type: integer
              minimum: 1
              description: Level of the grant (>= 1)
            InputID:
              type: string
              description: Input Action bound to the grant (§11.2), when it has one
            Handle:
              type: string
              description: "Grant handle (§8.1), written like an effect handle: the decimal digits of a positive integer. Preserved across save and load. Unique within the snapshot, GrantHandles entries included (§14.4.1; not checked by the schema)"
              pattern: ^[1-9][0-9]*$
      Regions:
        type: array
        description: 'The regions the GC is a member of, in the order the regions are declared (§18.3).
          Absent: none. A region listed twice is malformed; a runtime checks it (§14.4.1).'
        items:
          type: object
          description: One region membership (§14.2)
          required:
          - Region
          - AppliedEffects
          additionalProperties: false
          properties:
            Region:
              type: string
              description: Name of the region (§17.4)
            AppliedEffects:
              type: array
              description: Handles of the instances the region applied to this GC that are still running
                or waiting, in the order it applied them
              items:
                type: string
                pattern: ^[1-9][0-9]*$
                description: An effect handle (§9.9), written as the decimal digits of a positive integer
      Stream:
        $ref: '#/$defs/StreamState'
        description: 'The GC''s controller stream (§14.3.6). Absent: a restore of this snapshot alone leaves the controller stream as it is; in a world load the instance has the stream of its Seed with no word drawn (§14.6)'
  ActiveEffectRecord:
    type: object
    description: One serialized effect instance (§14.3)
    required:
    - Handle
    - EffectClass
    - DurationPolicy
    - Level
    additionalProperties: false
    properties:
      Handle:
        type: string
        pattern: ^[1-9][0-9]*$
        description: This instance's handle (§9.9), written as the decimal digits of a positive integer.
          Preserved across save and load. Unique within the snapshot (§14.4.1; not checked by the schema)
      EffectClass:
        type: string
        description: Name of the GameplayEffect definition this instance was created from
      DurationPolicy:
        type: string
        enum:
        - HasDuration
        - Infinite
        description: Duration policy of the originating effect. Instant effects leave no record
      Level:
        type: integer
        minimum: 1
        description: 'Effect level at time of application: an integer >= 1 (§9.9)'
      InstigatorGC:
        type: string
        description: 'Stable identity of the instance''s instigator. Absent: the instance has none; never
          read as self-applied (§14.3.2)'
      SourceAbility:
        type: string
        description: Name of the ability that applied this instance, whenever one did (§14.3.2)
      RemainingDuration:
        type: number
        exclusiveMinimum: 0
        description: Remaining duration in tick-time units, greater than zero (§14.3.1). Present if and
          only if DurationPolicy is HasDuration
      PeriodicState:
        type: object
        description: Periodic execution state (§14.3.3). Present if and only if the effect has a Period
        required:
        - PeriodElapsed
        - ExecutionCount
        additionalProperties: false
        properties:
          PeriodElapsed:
            type: number
            minimum: 0
            description: Tick time elapsed since the last periodic execution (or since application, before
              the first); 0 <= PeriodElapsed < Period. 0 on a waiting record
          ExecutionCount:
            type: integer
            minimum: 0
            description: 'Scheduled executions performed: n of §9.3 rule 1. The execution on application
              is not counted. 0 on a waiting record'
      ExecutionPolicyState:
        type: object
        description: Execution policy state (§14.3.4). Present if and only if the effect's policy is RunInSequence
        required:
        - QueueIndex
        additionalProperties: false
        properties:
          QueueIndex:
            type: integer
            minimum: 0
            description: 0-based position in the RunInSequence queue of its instance key. 0 is the running
              instance; higher values are waiting, in order
      ActivationOrder:
        type: integer
        description: Rank among the running instances of the world, in the order they became active; only
          comparisons matter (§14.3.5). Never on a waiting record. In a snapshot, on every running record
          or on none (§14.4.1; not checked by the schema)
      CapturedAttributes:
        type: object
        description: 'Attribute values captured at application (Snapshot: true magnitudes, §9.4.2; OnApplication
          captures, §9.5), keyed by the side the magnitude or capture names, then by attribute name'
        additionalProperties: false
        properties:
          Source:
            type: object
            additionalProperties: &id001
              type: number
            description: Captured values read from the source side, by attribute name
          Target:
            type: object
            additionalProperties: *id001
            description: Captured values read from the target, by attribute name
      SourceLastValues:
        type: object
        additionalProperties: *id001
        description: 'Value of each Attribute the instance reads from an instigator that is another GC by a late Source read (live or execution-time Source magnitude, OnExecution Source capture), keyed by attribute name. Required, for every Attribute those reads read, on a record whose instigator is another GC; a load refuses a record that lacks one (§9.4.2, §14.3.2, §14.4.1). Absent on a record whose effect makes no late Source read; an empty object reads as absent'
      SetByCallerMagnitudes:
        type: object
        additionalProperties: *id001
        description: SetByCaller magnitudes supplied at application time, keyed by data tag
      GrantHandles:
        type: array
        minItems: 1
        description: "Handles of the grants this instance holds (§9.8): one for each entry of its effect's GrantedAbilities that was granted, in declaration order, skipping the entries whose ability the runtime refused. Present if and only if the instance is running and holds at least one grant; a waiting record carries none. Each unique within the snapshot, GrantedAbilities handles included (§14.4.1; not checked by the schema)"
        items:
          type: string
          pattern: ^[1-9][0-9]*$
      Stream:
        $ref: '#/$defs/StreamState'
        description: The instance's effect stream (§14.3.6). Present if and only if the effect has Executions
    allOf:
    - if:
        properties:
          DurationPolicy:
            const: HasDuration
      then:
        required:
        - RemainingDuration
      else:
        not:
          required:
          - RemainingDuration
    - if:
        required:
        - ExecutionPolicyState
        properties:
          ExecutionPolicyState:
            properties:
              QueueIndex:
                minimum: 1
      then:
        not:
          anyOf:
          - required:
            - ActivationOrder
          - required:
            - GrantHandles
        properties:
          PeriodicState:
            properties:
              PeriodElapsed:
                const: 0
              ExecutionCount:
                const: 0
          Stream:
            properties:
              Draws:
                const: 0
  StreamState:
    type: object
    description: One random stream, saved with its holder (§9.5.1, §14.3.6)
    required:
    - Profile
    - State
    - Increment
    - Draws
    additionalProperties: false
    properties:
      Profile:
        type: string
        description: 'RNG profile name (§9.5.1): ugas-pcg32-v1 for the reference profile'
      State:
        type: string
        pattern: ^(0|[1-9][0-9]*)$
        description: 'Generator state: unsigned 64-bit, as a canonical decimal string (no leading zero),
          never a JSON number. A value above 2^64-1 is malformed (§14.4.1); the schema does not check
          the bound'
      Increment:
        type: string
        pattern: ^([1-9][0-9]*)?[13579]$
        description: 'Stream increment: unsigned 64-bit and odd, as a canonical decimal string (no leading
          zero), never a JSON number. A value above 2^64-1 is malformed (§14.4.1); the schema does not
          check the bound'
      Draws:
        type: integer
        minimum: 0
        description: Raw words drawn so far. The two initialization steps are not counted
```
