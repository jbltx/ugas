# Complete Schema Reference

## Schema URL Versioning Policy

All `$schema` URLs in UGAS data files use the pattern:

    https://ugas.jbltx.com/{version}/schemas/{schema-name}.json

Where `{version}` is the published UGAS release the data file was authored against (e.g. `v1.0.0-draft.31`). This is the canonical, resolvable URL: it is served by the docs site, and each schema’s own `$id` is set to the same URL, so an authored file’s `$schema` both identifies and (when a network is available) resolves to the exact schema it was validated against. Each released version MUST maintain stable schema URLs — schemas at a given version MUST NOT be modified after release.

Data files SHOULD pin to the exact UGAS version they were authored against. Tooling that processes UGAS data files SHOULD validate against the schema declared in `$schema`; because the `$schema` value is a stable **identifier**, validators MAY resolve it offline (e.g. against the version’s bundled schema set) rather than over the network, and SHOULD fail clearly when the schema cannot be resolved rather than silently skipping validation.

## GameplayController Schema Definition

``` yaml
# Gameplay Controller Interface Schema Definition
# Based on UGAS Specification v1.0.0-draft.31 - Section 4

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

## AttributeSet Schema Definition

``` yaml
# AttributeSet Definition Schema
# Based on UGAS Specification v1.0.0-draft.31 - Appendix B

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

## Ability Schema Definition

``` yaml
# Ability Definition Schema
# Based on UGAS Specification v1.0.0-draft.31 - Appendix B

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

## Effect Schema Definition

``` yaml
# GameplayEffect Definition Schema
# Based on UGAS Specification v1.0.0-draft.31 - Appendix B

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

## Curve Schema Definition

``` yaml
# Curve Definition Schema
# Based on UGAS Specification v1.0.0-draft.31 - Section 9.4.2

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

## Tag Schema Definition

``` yaml
# Tag Registry Schema
# Based on UGAS Specification v1.0.0-draft.31 - Appendix B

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

## Input Action Schema Definition

``` yaml
# Input Action Definition Schema
# Based on UGAS Specification v1.0.0-draft.31 - Section 11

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

## Input Action Set Schema Definition

``` yaml
# Input Action Set Definition Schema
# Based on UGAS Specification v1.0.0-draft.31 - Section 11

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

## Input Mapping Schema Definition

``` yaml
# Input Mapping Definition Schema
# Based on UGAS Specification v1.0.0-draft.31 - Section 11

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

## Input Modifier Schema Definition

``` yaml
# Input Modifier Definition Schema
# Based on UGAS Specification v1.0.0-draft.31 - Section 11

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

## Scene Schema Definition

``` yaml
# Scene Composition Schema Definition
# Based on UGAS Specification v1.0.0-draft.31 - Section 18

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

## GC Snapshot Schema Definition

``` yaml
# GC Snapshot Schema Definition
# Based on UGAS Specification v1.0.0-draft.31 - Section 14.2. A state document: a runtime writes it, no author does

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

## World Save Schema Definition

``` yaml
# World Save Schema Definition
# Based on UGAS Specification v1.0.0-draft.31 - Section 14.6. A state document: a runtime writes it, no author does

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
