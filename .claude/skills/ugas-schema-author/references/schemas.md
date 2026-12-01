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
- **`%%UGAS_VERSION%%`** is the repository's version placeholder, copied through from
  the sources. Inside the UGAS repository it is what a `$schema` URL must contain; in
  any other project replace it with the concrete version being targeted.
- **`description` fields cite the spec** (`§9.6`, `§10.8`). The schema says what is
  valid; the cited section says what it means at runtime.
- A schema constrains one document. Whether a name used in one document (an effect
  in an ability's `Cost`, a tag, an attribute) exists in another is checked across
  the whole entity set, not here.

## Contents

12 schemas:

1. [Attribute](#attribute) — `schemas/attribute.yaml` — §5
2. [Attribute Set](#attribute-set) — `schemas/attribute_set.yaml` — §6
3. [Gameplay Tag (tag registry)](#gameplay-tag-tag-registry) — `schemas/gameplay_tag.yaml` — §7
4. [Gameplay Effect](#gameplay-effect) — `schemas/gameplay_effect.yaml` — §9
5. [Gameplay Ability](#gameplay-ability) — `schemas/gameplay_ability.yaml` — §8, §10.7–10.8
6. [Gameplay Controller](#gameplay-controller) — `schemas/gameplay_controller.yaml` — §4
7. [Input Action](#input-action) — `schemas/input_action.yaml` — §11
8. [Input Modifier](#input-modifier) — `schemas/input_modifier.yaml` — §11
9. [Input Mapping](#input-mapping) — `schemas/input_mapping.yaml` — §11
10. [Input Action Set](#input-action-set) — `schemas/input_action_set.yaml` — §11
11. [Scene](#scene) — `schemas/scene.yaml` — §18
12. [Snapshot](#snapshot) — `schemas/snapshot.yaml` — §14

---

## Attribute

One numeric gameplay value with a Base Value and a Current Value.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/attribute.json`. Spec: §5.

### Schema (`schemas/attribute.yaml`)

```yaml
# Attribute Definition Schema
# Based on UGAS Specification %%UGAS_VERSION%% - Appendix B

type: object
required:
  - Name
  - DefaultBaseValue
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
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
            description: Attribute reference
      Max:
        oneOf:
          - type: number
          - type: string
            description: Attribute reference
  ReplicationMode:
    type: string
    enum: [None, OwnerOnly, All]
    description: Who this attribute replicates to (§5.5). Absent - follow the Gameplay Controller's replication mode (§13.2). Present - overrides it for this attribute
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

### Example (`schemas/examples/health_attribute.yaml`)

```yaml
# Example: Health Attribute
# Demonstrates a Resource type attribute with clamping

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/attribute.json
Name: Health
DefaultBaseValue: 100.0
Category: Resource
Clamping:
  Min: 0
  Max: MaxHealth  # Reference to MaxHealth attribute
ReplicationMode: All
Metadata:
  DisplayName: Health Points
  Description: Character's current life force
  UICategory: Vital Stats
  Icon: ui/icons/health.png
```

---

## Attribute Set

A named group of Attributes that a Gameplay Controller registers together.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/attribute_set.json`. Spec: §6.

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
        description: Who this attribute replicates to (§5.5). Absent - follow the Gameplay Controller's replication mode (§13.2). Present - overrides it for this attribute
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
      type: object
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
  - Tag: Event.Projectile.Hit
    Description: A projectile hit something; the event names what it hit as its Target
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
  - Tag: Faction.Player
    Description: Entity is on the player's side
    AllowMultiple: false

  - Tag: Faction.Enemy
    Description: Entity is hostile to the player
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
              - BlockEffectsWithTags
  - if:
      required:
        - Executions
    then:
      anyOf:
        - required:
            - DurationPolicy
          properties:
            DurationPolicy:
              const: Instant
        - required:
            - Period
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
    description: Duration in tick-time units (§9.2), evaluated once at application. A static Value must be positive.
    allOf:
      - $ref: "#/$defs/MagnitudeDefinition"
      - properties:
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
    description: How instances of this effect on one target interact; instances are keyed by (target GC, effect Name), or per instigator with InstanceScope (§9.6)
  InstanceScope:
    type: string
    enum:
      - Target
      - TargetAndInstigator
    default: Target
    description: What the instance key is made of. Target - (target GC, effect Name), so every source shares one policy and one cap. TargetAndInstigator - the instigator is part of the key, so each source's instances are counted, queued and merged separately (§9.6)
  MaxInstances:
    type: integer
    minimum: 1
    description: Cap on concurrent instances (running and queued) under one instance key. What an application at the cap does is CapPolicy. Absent = unbounded; no effect under RunInMerge (§9.6)
  CapPolicy:
    type: string
    enum:
      - Reject
      - ReplaceOldest
    default: Reject
    description: What an application does when the key is at MaxInstances. Reject - it fails. ReplaceOldest - the oldest instance under the key is removed and the application proceeds (§9.6)
  RefreshInstances:
    type: boolean
    default: false
    description: RunInParallel only. When true, a new instance also extends every running instance under the key to its own end time, never shortening one (§9.6)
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
  BlockEffectsWithTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: While this effect is active on a target, applying to that target any effect whose EffectTags match one of these fails (target-side immunity, §9.1). Not permitted on an Instant effect
  RemoveEffectsWithTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: When this effect is applied, every active or queued instance on the target of another effect whose EffectTags match one of these is removed first (dispel, §9.1)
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
          description: Ability class to grant
        Level:
          type: integer
          default: 1
          description: Level of the granted ability
        InputID:
          type: string
          description: Optional input binding
        RemoveOnEffectRemoval:
          type: boolean
          default: true
          description: Remove ability when effect expires
  GameplayCues:
    type: array
    items:
      type: string
      pattern: "^GameplayCue(\\.[A-Z][a-zA-Z0-9]*)+$"
    description: Cue tags, under the reserved GameplayCue. prefix, that this effect notifies clients of - Execute for an Instant application and each periodic execution, Add and Remove while a durational instance runs (§12.2). Never granted to the target
  Area:
    type: object
    description: "Optional area application (§17.3). When present, the effect applies to every anchor matching the filter within the shape (via the §17.2 spatial queries) instead of a single target; the execution policy (§9.6) governs per-target combination."
    required:
      - Shape
    additionalProperties: false
    properties:
      Shape:
        type: string
        enum:
          - Sphere
          - Cone
        description: "Query shape centered at the application origin (EffectContext.WorldOrigin, §9.9)."
      Radius:
        description: "Sphere radius / cone range in metres, evaluated once at application. May be AttributeBased to scale with an attribute (§9.4.2). A static Value must be positive."
        allOf:
          - $ref: "#/$defs/MagnitudeDefinition"
          - properties:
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
        description: "Affiliation of candidates relative to the applying GC (§17.2)."
      IncludeSelf:
        type: boolean
        description: "Whether the applying GC itself is a candidate; absent = decided by Affiliation (§17.2)."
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

$defs:
  MagnitudeDefinition:
    type: object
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
          max(0, 1 + sum of magnitudes), so +0.25 means +25% and -0.25 means -25%. There is no Divide
          operation: express a 50% reduction as Multiply with magnitude -0.5.
          AddPost: post-multiply flat additive (pipeline step 5, after all multiply steps; very rare).
          Override: replaces the computed result at step 6.
          Step numbers refer to the Current-Value pipeline (§5.3). On an Instant effect each
          modifier instead writes the Base Value directly in authored order, where Multiply scales
          the base by max(0, 1 + magnitude) with no channel grouping — so magnitude 0 is the identity
          (§5.2).
      Magnitude:
        $ref: "#/$defs/MagnitudeDefinition"
      Channel:
        type: string
        description: >-
          Optional named aggregation channel for Multiply modifiers. Modifiers sharing a channel
          sum their magnitudes into a single factor of max(0, 1 + sum); distinct channels produce factors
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
allOf:
  # Deferred commit (§8.4): CommitTiming Task needs exactly the CommitAbility task, at the top
  # level of the sequence, and does not combine with asynchronous validation.
  - if:
      required:
        - CommitTiming
      properties:
        CommitTiming:
          const: Task
    then:
      required:
        - Tasks
      properties:
        Tasks:
          contains:
            required:
              - Type
            properties:
              Type:
                const: CommitAbility
        AsyncValidation:
          properties:
            Required:
              const: false
    else:
      properties:
        Tasks:
          not:
            contains:
              required:
                - Type
              properties:
                Type:
                  const: CommitAbility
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
        description: While this ability is active, abilities on the same GC whose AbilityTags match any of these cannot activate (§8.3)
      CancelAbilitiesWithTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: On Commit, active abilities on the same GC whose AbilityTags match any of these are cancelled (§8.4)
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
    description: Name of the durational GameplayEffect applied on Commit; the ability is on cooldown while the GC has any Cooldown.* tag it grants (§8.3)
  Instancing:
    type: string
    enum:
      - Single
      - Multiple
    default: Single
    description: Single allows one active or pending attempt per grant; Multiple gives every activation its own attempt state (§8.3)
  CommitTiming:
    type: string
    enum:
      - OnActivation
      - Task
    default: OnActivation
    description: When cost and cooldown are applied. OnActivation - by the runtime, before any task runs. Task - at the CommitAbility task of the sequence, so the ability can aim, charge or wait before it pays (§8.4)
  CodeDefined:
    type: boolean
    default: false
    description: True when the ability's behaviour after activation is supplied by code bound to its Name instead of by Tasks (§8.9). A runtime without that implementation MUST refuse to grant the ability
  MaxRange:
    type: number
    minimum: 0
    description: "Maximum targeting range in metres (§17.3). Absent or 0 means self-targeted / no range gate; a target-requiring activation MUST be within range (§17.2 Distance), validated server-side per §13.7."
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
        description: "If true, Required MUST be true. The owning client MAY predict while authority validates; inability to predict still submits the same authority request (§8.8)."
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
      SpawnProjectile), targeting types (WaitTargetData, WaitConfirm) and extension types take
      engine-defined Params (§10.7).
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
                Id:
                  type: string
                  minLength: 1
                  description: Names the instance this attempt creates, unique within the ability, so RemoveEffectFromOwner can remove exactly that instance (§10.8)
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
              oneOf:
                - required:
                    - EffectClass
                - required:
                    - Id
              properties:
                EffectClass:
                  type: string
                  description: Name of a Gameplay Effect; removes every instance of it on the owner, whoever applied it
                Id:
                  type: string
                  minLength: 1
                  description: Id of an ApplyEffectToOwner task of this ability; removes only the instance this attempt applied (§10.8)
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
                TargetSource:
                  type: string
                  enum:
                    - Auto
                    - Event
                  default: Auto
                  description: Auto - the supplied target, else the nearest candidate. Event - the Target of the gameplay event that completed the preceding WaitGameplayEvent, with no fallback (§10.8)
                MaxRange:
                  type: number
                  minimum: 0
                  description: Range limit in metres; falls back to the ability MaxRange, 0 or absent = unbounded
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
                IncludeSelf:
                  type: boolean
                  description: Whether the owning GC itself is a candidate; absent = decided by Affiliation (§17.2)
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
                  description: Radius in metres around the owner's anchor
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
                IncludeSelf:
                  type: boolean
                  description: Whether the owning GC itself is a candidate; absent = decided by Affiliation (§17.2)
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
                  description: Cap after ordering by distance then GC identity; 0 = unbounded
      - if:
          required:
            - Type
          properties:
            Type:
              const: CommitAbility
        then:
          properties:
            Params:
              additionalProperties: false
              maxProperties: 0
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
                  description: Children activated together; the first to complete wins and the rest are cancelled
                  items:
                    $ref: "#/$defs/Task"
```

### Example (`schemas/examples/fireball_ability.yaml`)

```yaml
# Example: Fireball Ability
# Demonstrates an offensive magic ability with tag-based requirements, and a delayed hit.
# The projectile is presentation: the engine flies it. The damage is gameplay: the engine reports
# the hit as a gameplay event naming what was hit (§10.9), and ApplyEffectToTarget applies the
# damage to that target. If the projectile's lifetime runs out first, nothing is applied. The
# ability stays active until then, so the damage is applied inside the activation (§13.7).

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
  - Type: WaitGameplayEvent
    Params:
      EventTag: Event.Montage.CastPoint
  - Type: SpawnProjectile
    Params:
      ProjectileClass: Projectile_Fireball
      Speed: 20.0
      Gravity: -9.8
  - Type: WaitAny
    Params:
      Tasks:
        - Type: WaitGameplayEvent
          Params:
            EventTag: Event.Projectile.Hit
        - Type: WaitDelay
          Params:
            Duration: 5.0
  - Type: ApplyEffectToTarget
    Params:
      EffectClass: SimpleDamageEffect
      TargetSource: Event
      Affiliation: Hostile
Metadata:
  DisplayName: Fireball
  Description: Launch a ball of fire at the target, dealing damage on impact
  Icon: ui/icons/fireball.png
```

---

## Gameplay Controller

An actor's configuration: what a Gameplay Controller is created from (§4.6).

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gameplay_controller.json`. Spec: §4.

### Schema (`schemas/gameplay_controller.yaml`)

```yaml
# Gameplay Controller Interface Schema Definition
# Based on UGAS Specification %%UGAS_VERSION%% - Section 4

type: object
# A controller CONFIGURATION: what a GC is created from (§4.6). The state of a running GC is
# captured by the separate `snapshot` schema (§14), never by this one.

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
    description: Unique identifier of this controller configuration; scene placements (§18.2) and snapshot instance records (§14.2) reference it
  OwnerActor:
    type: object
    description: Logical owner of the GC (responsible for lifecycle, network authority, persistence). A configuration names the kind of actor only; an instance is identified by its InstanceId (§18.2)
    additionalProperties: false
    properties:
      ActorType:
        type: string
        description: Type of the owner actor

  AvatarActor:
    type: object
    description: World spatial representation (optional, can be same as Owner)
    additionalProperties: false
    properties:
      ActorType:
        type: string
        description: Type of the avatar actor

  AttributeSets:
    type: array
    items:
      type: object
      required:
        - Name
      additionalProperties: false
      properties:
        Name:
          type: string
          description: AttributeSet identifier
        Attributes:
          type: array
          items:
            type: object
            required:
              - Name
              - BaseValue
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
      type: object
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
            for this grant (§11.9).
    description: Abilities granted at initialisation, in grant order (§4.3)

  StartupEffects:
    type: array
    items:
      type: object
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
    description: Effects applied to a fresh GC at initialisation, in listed order (§4.3). Not applied to a GC restored from a snapshot (§14.4)

  OwnedTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: "Tags this GC always has, granted through one runtime-generated Infinite effect at initialisation (§4.3). Never part of a snapshot (§14)"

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
# These are configurations: what each controller is created from. The state of the running arena
# is a snapshot (arena_snapshot.yaml, §14). OwnedTags are tags the controller always has; they are granted through a runtime-generated Infinite effect (§4.3).

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gameplay_controller.json
Name: PlayerCharacter
OwnerActor:
  ActorType: PlayerState
AvatarActor:
  ActorType: PlayerCharacter
AttributeSets:
  - Name: CombatStatsSet
    Attributes:
      - Name: AttackPower
        BaseValue: 15.0
GrantedAbilities:
  - AbilityClass: FireballAbility
    Level: 1
OwnedTags:
  - State.Alive
ReplicationMode: Mixed
Metadata:
  DisplayName: Player Character
---
$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gameplay_controller.json
Name: Goblin
OwnerActor:
  ActorType: Enemy
AttributeSets:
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
      When this action fires its trigger event. OnPressed fires once on activation.
      WhileHeld fires every frame while input is nonzero. OnTap requires
      press-then-release within TapThreshold.
  TapThreshold:
    type: number
    minimum: 0
    default: 0.2
    description: Maximum hold duration (seconds) for OnTap and OnDoubleTap
  DoubleTapWindow:
    type: number
    minimum: 0
    default: 0.3
    description: Maximum gap (seconds) between two taps for OnDoubleTap
  ConsumeInput:
    type: boolean
    default: true
    description: Whether this action consumes the input event, preventing lower-priority actions from receiving it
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
        description: "DeadZone: values below this threshold are clamped to zero"
      OuterThreshold:
        type: number
        minimum: 0
        maximum: 1
        description: "DeadZone: values above this threshold are clamped to 1.0"
      DeadZoneShape:
        type: string
        enum:
          - Axial
          - Radial
        description: "DeadZone: Axial applies per-axis, Radial applies to magnitude of 2D vector"
      Multiplier:
        type: number
        description: "Sensitivity: linear multiplier (1.0 = no change)"
      MultiplierX:
        type: number
        description: "Sensitivity: per-axis X multiplier for 2D actions"
      MultiplierY:
        type: number
        description: "Sensitivity: per-axis Y multiplier for 2D actions"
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
          properties:
            In:
              type: number
            Out:
              type: number
        description: "ResponseCurve: explicit input-to-output mapping points for Custom curves"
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
        description: "AxisSwizzle: axis reordering (e.g. YXZ to swap X and Y)"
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
        description: >-
          Canonical input identifier within the device family, using a
          standardized naming convention independent of any engine
          (e.g. Key.Space, Mouse.LeftButton, Gamepad.FaceBottom)
      CustomDeviceName:
        type: string
        description: When Device is Custom, the specific hardware identifier (e.g. FlightStick, SteeringWheel)

  CompositeInputs:
    type: object
    description: >-
      Composes multiple digital inputs into an axis value.
      Used for WASD-to-2D-vector, arrow-keys-to-axis, etc.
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
          When multiple bindings map to the same Action within the same
          ActionSet, the highest priority binding that is satisfiable wins.
      HoldThreshold:
        type: number
        minimum: 0
        description: >-
          Seconds the input must be held before the binding activates.
          Useful for distinguishing tap (interact) from hold (pick up).
      IsRebindable:
        type: boolean
        default: true
        description: Whether the remapping interface may change this binding; false bindings are refused by RemapBinding (§11.8)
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
      If true, every non-exclusive set at the same or a lower priority is suppressed
      (treated as inactive) for as long as this set is eligible, and is active again when
      it is not (§11.3). Useful for modal contexts like vehicles or cutscenes.
  InputBuffer:
    type: object
    description: Per-set input buffering configuration, overrides the global InputBufferConfig
    additionalProperties: false
    properties:
      Enabled:
        type: boolean
        default: false
      BufferWindow:
        type: number
        minimum: 0
        default: 0.15
        description: How long a buffered trigger stays eligible, in tick-time units (§11.7)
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
        - InstanceId
      additionalProperties: false
      properties:
        Controller:
          type: string
          description: Name of the gameplay_controller configuration to instantiate (§18.2)
        InstanceId:
          type: string
          description: Stable identity for this instance, unique within the composed scene; the key a snapshot records it under (§14.2)
        Position:
          type: array
          description: World position as x, y, z, in metres, +Y up (§17)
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
        StartupTags:
          type: array
          description: Tags held by the instance for its lifetime, granted through one runtime-generated Infinite effect (§18.2)
          items:
            type: string
            pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        StartupEffects:
          type: array
          description: Effects applied to the instance on spawn
          items:
            type: string
        AttributeOverrides:
          type: object
          description: Base value overrides applied after the controller defaults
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
          description: Region identifier, unique within the composed scene; a snapshot records occupancy by it (§17.4)
        Shape:
          type: string
          description: Volume shape (§17.2)
          enum:
            - Sphere
            - Box
            - Capsule
        Origin:
          type: array
          description: Sphere or box centre, or capsule reference point, as x, y, z, in metres
          items:
            type: number
          minItems: 3
          maxItems: 3
        Radius:
          type: number
          exclusiveMinimum: 0
          description: Sphere or capsule radius, in metres
        HalfExtents:
          type: array
          description: Box half extents as x, y, z, in metres
          items:
            type: number
          minItems: 3
          maxItems: 3
        Orientation:
          type: array
          description: Box rotation as a quaternion x, y, z, w
          items:
            type: number
          minItems: 4
          maxItems: 4
        P0:
          type: array
          description: First capsule endpoint as x, y, z
          items:
            type: number
          minItems: 3
          maxItems: 3
        P1:
          type: array
          description: Second capsule endpoint as x, y, z
          items:
            type: number
          minItems: 3
          maxItems: 3
        Filter:
          type: object
          description: Which GCs the region acts on, by their owned tags; omitted = all spatial GCs. A region is not a GC, so it has no Affiliation (§17.4)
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
          description: Spawn position as x, y, z, in metres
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
# The lava pit shows both region forms (§17.4): an effect applied on entry and removed on exit,
# and the GrantedTags shorthand.

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/scene.json
Name: Arena
Placements:
  - Controller: PlayerCharacter
    InstanceId: player-1
    Position: [0, 0, 0]
    StartupTags:
      - Faction.Player
  - Controller: Goblin
    InstanceId: goblin-1
    Position: [5, 0, 3]
    StartupTags:
      - Faction.Enemy
    AttributeOverrides:
      Health: 60
  - Controller: Goblin
    InstanceId: goblin-2
    Position: [-4, 0, 6]
    StartupTags:
      - Faction.Enemy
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

## Snapshot

The saved state of running Gameplay Controllers: base values, active effects, grants, region occupancy.

Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/snapshot.json`. Spec: §14.

### Schema (`schemas/snapshot.yaml`)

```yaml
# Snapshot Schema Definition
# Based on UGAS Specification %%UGAS_VERSION%% - Section 14

type: object
# The saved state of one or more running Gameplay Controllers (§14). A snapshot is never a
# configuration: a GC is created from a `gameplay_controller` configuration and, when a snapshot
# holds a record for it, takes its state from that record instead of from its startup data (§14.4).

required:
  - Version
  - Instances
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Version:
    type: integer
    minimum: 1
    description: Snapshot format version. This specification defines version 1; a loader MUST refuse a version it does not support (§14.2)
  CaptureTimestamp:
    type: number
    description: Title-defined clock reading at capture (wall-clock or game time). Not a duration and not in tick-time units; only the reference point for offline advancement (§14.5)
  Scene:
    type: string
    description: Name of the scene the snapshot was captured from, when it was captured from one (§18.6)
  Instances:
    type: array
    items:
      $ref: "#/$defs/Instance"
    description: One record per saved Gameplay Controller. A single-controller save has exactly one
  Destroyed:
    type: array
    uniqueItems: true
    items:
      type: string
    description: InstanceId of every placement of the scene that no longer exists; it is not instantiated on restore (§14.4)

$defs:
  Instance:
    type: object
    required:
      - InstanceId
      - Controller
    additionalProperties: false
    properties:
      InstanceId:
        type: string
        description: Stable identity of the controller instance; unique within the snapshot. For a placed instance, the placement's InstanceId (§18.2)
      Controller:
        type: string
        description: Name of the gameplay_controller configuration the instance was created from
      Origin:
        type: string
        enum: [Placed, Spawned]
        default: Placed
        description: Placed - instantiated by a scene placement. Spawned - created at runtime; the record is its only source (§14.4)
      Enabled:
        type: boolean
        default: true
        description: Whether the instance is active (§18.2 Enabled)
      Position:
        type: array
        description: World position of the instance's anchor at capture as x, y, z (§17.1)
        items:
          type: number
        minItems: 3
        maxItems: 3
      Rotation:
        type: array
        description: World rotation at capture as a quaternion x, y, z, w
        items:
          type: number
        minItems: 4
        maxItems: 4
      StartupTags:
        type: array
        description: Spawned instances only - the tags the instance holds for its lifetime, regenerated on restore as one runtime-generated Infinite effect (§18.2). A placed instance takes them from its placement
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
      AttributeSets:
        type: array
        description: Base Values, one entry per registered attribute set (§14.2)
        items:
          type: object
          required:
            - Name
            - Attributes
          additionalProperties: false
          properties:
            Name:
              type: string
              description: AttributeSet identifier
            Attributes:
              type: array
              items:
                type: object
                required:
                  - Name
                  - BaseValue
                additionalProperties: false
                properties:
                  Name:
                    type: string
                  BaseValue:
                    type: number
                    description: The stored Base Value at capture, restored verbatim and unclamped (§14.4)
                  CurrentValue:
                    type: number
                    description: Informative copy of the Current Value at capture, for validation only; never restored
      GrantedAbilities:
        type: array
        description: Every ability grant not sourced from an active effect, in grant order (§14.2)
        items:
          type: object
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
              description: Input Action bound to the grant (§11.2)
            Handle:
              type: integer
              minimum: 1
              description: Grant handle, preserved across save and load when the runtime exposes one
      ActiveEffects:
        type: array
        description: Every serialized effect instance, running or queued, in application order (§14.3). Never an Instant effect, never a runtime-generated one
        items:
          $ref: "#/$defs/ActiveEffectRecord"
      Regions:
        type: array
        uniqueItems: true
        description: Name of every region the instance had entered and not left at capture (§17.4)
        items:
          type: string
    allOf:
      - if:
          required:
            - Origin
          properties:
            Origin:
              const: Spawned
        else:
          not:
            required:
              - StartupTags

  ActiveEffectRecord:
    type: object
    required:
      - Handle
      - EffectClass
      - DurationPolicy
    additionalProperties: false
    properties:
      Handle:
        type: integer
        minimum: 1
        description: Handle of this instance, unique within its controller (§9.9); preserved across save and load
      EffectClass:
        type: string
        description: Name of the GameplayEffect definition the instance was created from
      DurationPolicy:
        type: string
        enum: [HasDuration, Infinite]
        description: Duration policy of the originating effect (§14.3)
      Level:
        type: integer
        minimum: 1
        default: 1
        description: Effect level at application
      InstigatorGC:
        type: string
        description: InstanceId of the GC that applied the effect, when there is one (§14.3.2)
      SourceAbility:
        type: string
        description: Name of the ability that applied the effect, when there is one (§14.3.2)
      Region:
        type: string
        description: Name of the region that applied the effect, when a region did (§17.4). The region removes exactly these instances on exit
      RemainingDuration:
        type: number
        exclusiveMinimum: 0
        description: Remaining duration in tick-time units (§14.3.1). Present if and only if DurationPolicy is HasDuration
      PeriodOverride:
        type: number
        exclusiveMinimum: 0
        description: The period the instance runs at, when its EffectSpec overrode the definition's (§9.9)
      PeriodicState:
        type: object
        description: Periodic execution state. Present if and only if the instance has a period (§14.3.3)
        required:
          - PeriodElapsed
          - ExecutionCount
        additionalProperties: false
        properties:
          PeriodElapsed:
            type: number
            minimum: 0
            description: Tick time elapsed since the last periodic execution, or since the instance started
          ExecutionCount:
            type: integer
            minimum: 0
            description: Total periodic executions fired
      CapturedAttributes:
        type: object
        propertyNames:
          pattern: "^(Source|Target)\\.[A-Za-z0-9_]+$"
        additionalProperties:
          type: number
        description: Attribute values the instance holds, keyed Source.<Attribute> or Target.<Attribute> - values captured at application by a Snapshot magnitude, and the last value read by a live magnitude from another GC (§14.3)
      SetByCallerMagnitudes:
        type: object
        additionalProperties:
          type: number
        description: Runtime-provided magnitudes, keyed by data tag (§14.3)
    allOf:
      - if:
          required:
            - DurationPolicy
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
```

### Example (`schemas/examples/arena_snapshot.yaml`)

```yaml
# Example: Snapshot of the running arena (§14)
# A save of arena_scene.yaml some time into the fight. The scene supplies what does not change
# (which controllers are placed, the regions, startup tags); the snapshot supplies the state.
#   - player-1 stands in the LavaPit: the record lists the region and the LavaBurnEffect instance
#     the region applied, so loading does not treat the player as entering again (§17.4).
#   - goblin-1 has had its armor permanently sundered; goblin-2 was killed and is listed under Destroyed, so the scene's
#     placement is not instantiated on load.
#   - goblin-reinforcement-1 was spawned at runtime: its record is its only source, so it carries
#     its own pose and startup tags.
# Base Values are restored verbatim; Current Values and owned tags are recomputed (§14.4).

$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/snapshot.json
Version: 1
CaptureTimestamp: 1764547200
Scene: Arena
Instances:
  - InstanceId: player-1
    Controller: PlayerCharacter
    Position: [1, 0, 9]
    AttributeSets:
      - Name: CombatStatsSet
        Attributes:
          - Name: AttackPower
            BaseValue: 15.0
            CurrentValue: 15.0
    GrantedAbilities:
      - AbilityClass: FireballAbility
        Level: 1
    Regions:
      - LavaPit
    ActiveEffects:
      - Handle: 3
        EffectClass: LavaBurnEffect
        DurationPolicy: Infinite
        Region: LavaPit
        PeriodicState:
          PeriodElapsed: 0.4
          ExecutionCount: 4
      - Handle: 4
        EffectClass: FireballCooldown_5s
        DurationPolicy: HasDuration
        RemainingDuration: 2.5
        InstigatorGC: player-1
        SourceAbility: FireballAbility
  - InstanceId: goblin-1
    Controller: Goblin
    Position: [4, 0, 5]
    AttributeSets:
      - Name: CombatStatsSet
        Attributes:
          - Name: Armor
            BaseValue: 2.0
  - InstanceId: goblin-reinforcement-1
    Controller: Goblin
    Origin: Spawned
    Position: [-6, 0, 2]
    StartupTags:
      - Faction.Enemy
    AttributeSets:
      - Name: CombatStatsSet
        Attributes:
          - Name: Armor
            BaseValue: 5.0
Destroyed:
  - goblin-2
```
