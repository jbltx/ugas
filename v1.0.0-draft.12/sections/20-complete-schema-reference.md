# Complete Schema Reference

## Schema URL Versioning Policy

All `$schema` URLs in UGAS data files use the pattern:

    https://ugas.jbltx.com/{version}/schemas/{schema-name}.json

Where `{version}` is the published UGAS release the data file was authored against (e.g. `v1.0.0-draft.12`). This is the canonical, resolvable URL: it is served by the docs site, and each schema’s own `$id` is set to the same URL, so an authored file’s `$schema` both identifies and (when a network is available) resolves to the exact schema it was validated against. Each released version MUST maintain stable schema URLs — schemas at a given version MUST NOT be modified after release.

Data files SHOULD pin to the exact UGAS version they were authored against. Tooling that processes UGAS data files SHOULD validate against the schema declared in `$schema`; because the `$schema` value is a stable **identifier**, validators MAY resolve it offline (e.g. against the version’s bundled schema set) rather than over the network, and SHOULD fail clearly when the schema cannot be resolved rather than silently skipping validation.

## GameplayController Schema Definition

``` yaml
# Gameplay Controller Interface Schema Definition
# Based on UGAS Specification v1.0.0-draft.12 - Section 4

type: object
# One schema serves two roles (§4.6): a controller CONFIGURATION (what a GC is created from)
# and a SNAPSHOT of a running GC (§14). Field descriptions say which role each field belongs to.

required:
  - Name
  - OwnerActor
  - AttributeSets
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  Name:
    type: string
    description: "Config: unique identifier of this controller configuration; scene placements reference it (§18.2)"
  OwnerActor:
    type: object
    description: Logical owner of the GC (responsible for lifecycle, network authority, persistence)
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
      type: object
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
                description: "Config: overrides the attribute's DefaultBaseValue. Snapshot: the persisted Base Value"
              CurrentValue:
                type: number
                description: "Snapshot only, informative: derived by the pipeline (§5.3), never restored"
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
            for this grant.
        Handle:
          type: string
          description: "Snapshot only: unique handle for this granted ability instance"
        bIsActive:
          type: boolean
          default: false
          description: "Snapshot only: whether the ability is currently active"
    description: All abilities granted to this GC

  ActiveEffects:
    type: array
    items:
      type: object
      required:
        - EffectClass
      additionalProperties: false
      properties:
        Handle:
          type: string
          description: "Snapshot only: unique identifier for this effect instance"
        EffectClass:
          type: string
          description: GameplayEffect class reference
        DurationPolicy:
          type: string
          enum: [HasDuration, Infinite]
          description: Duration policy of the originating effect (§14.3)
        RemainingDuration:
          type: number
          exclusiveMinimum: 0
          description: >-
            Snapshot only: remaining duration in tick-time units (§9.2).
            Present only for HasDuration effects (§14.3.1)
        InstanceCount:
          type: integer
          minimum: 1
          default: 1
          description: >-
            Snapshot only: number of identical instances this record stands
            for (§9.6, §14.3)
        ExecutionPolicyState:
          type: object
          additionalProperties: false
          required:
            - QueueIndex
          description: "Snapshot only: present for RunInSequence instances (§14.3)"
          properties:
            QueueIndex:
              type: integer
              minimum: 0
              description: Position in the sequence queue; 0 is the running instance
        Level:
          type: integer
          minimum: 1
          default: 1
        InstigatorGC:
          type: string
          description: Reference to the GC that caused this effect
        SourceAbility:
          type: string
          description: >-
            Ability that applied this effect (for provenance tracking,
            §14.3.2)
        PeriodicState:
          type: object
          description: >-
            Periodic execution state for effects with Period settings
            (§14.3.3)
          additionalProperties: false
          properties:
            PeriodElapsed:
              type: number
              description: Tick-time elapsed since the last periodic execution
            ExecutionCount:
              type: integer
              minimum: 0
              description: Total periodic executions fired
        CapturedAttributes:
          type: object
          additionalProperties:
            type: number
          description: >-
            Attribute values captured OnApplication, keyed by attribute
            name (§14.3)
        SetByCallerMagnitudes:
          type: object
          additionalProperties:
            type: number
          description: >-
            Runtime-provided magnitudes, keyed by data tag (§14.3)
    description: "Config: startup effects, applied at initialisation; an entry needs only EffectClass and optionally Level (§4.6). Snapshot: the active effect instances (serialization protocol §14)"

  ActiveActionSets:
    type: array
    items:
      type: string
    description: "Snapshot only: currently active ActionSet names (derived from tag evaluation at runtime)"

  OwnedTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: "Config: tags this GC always has, granted through one runtime-generated Infinite effect at initialisation (§4.3). Never part of a snapshot (§14)"

  ReplicationMode:
    type: string
    enum: [Minimal, Mixed, Full, None]
    default: Mixed
    description: "Replication strategy: Minimal (only cues & tags for AI), Mixed (full to owner, minimal to others for players), Full (complete to all for single-player/spectators), None (the GC does not replicate at all: server-only or single-player; the §13.2 modes do not apply)"

  bIsActive:
    type: boolean
    default: true
    description: "Snapshot only: whether this GC is currently active"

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

## Attribute Schema Definition

``` yaml
# Attribute Definition Schema
# Based on UGAS Specification v1.0.0-draft.12 - Appendix B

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

## AttributeSet Schema Definition

``` yaml
# AttributeSet Definition Schema
# Based on UGAS Specification v1.0.0-draft.12 - Appendix B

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
# Based on UGAS Specification v1.0.0-draft.12 - Appendix B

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
                  description: Cap after ordering by distance then GC identifier; 0 = unbounded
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

## Effect Schema Definition

``` yaml
# GameplayEffect Definition Schema
# Based on UGAS Specification v1.0.0-draft.12 - Appendix B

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
        required:
          - GrantedTags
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
    description: How instances of this effect on one target interact; instances are keyed by (target GC, effect Name) (§9.6)
  MaxInstances:
    type: integer
    minimum: 1
    description: Cap on concurrent instances (running and queued) on one target. An application at the cap fails. Absent = unbounded; no effect under RunInMerge (§9.6)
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
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Visual/audio cues to trigger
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
        description: "Sphere radius / cone range, evaluated once at application. May be AttributeBased to scale with an attribute (§9.4.2). A static Value must be positive."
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

## Tag Schema Definition

``` yaml
# Tag Registry Schema
# Based on UGAS Specification v1.0.0-draft.12 - Appendix B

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

## Input Action Schema Definition

``` yaml
# Input Action Definition Schema
# Based on UGAS Specification v1.0.0-draft.12 - Section 11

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

## Input Action Set Schema Definition

``` yaml
# Input Action Set Definition Schema
# Based on UGAS Specification v1.0.0-draft.12 - Section 11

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
# Based on UGAS Specification v1.0.0-draft.12 - Section 11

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
# Based on UGAS Specification v1.0.0-draft.12 - Section 11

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

## Scene Schema Definition

``` yaml
# Scene Composition Schema Definition
# Based on UGAS Specification v1.0.0-draft.12 - Section 18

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
          description: Sphere or box centre, or capsule reference point, as x, y, z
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
          description: Which GCs the region acts on (§17.2 SpatialFilter); omitted = all spatial GCs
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
            Affiliation:
              type: string
              enum:
                - Any
                - Allied
                - Hostile
                - Neutral
                - SelfOnly
                - ExcludeSelf
              description: Affiliation of candidates (§17.2)
            MaxResults:
              type: integer
              minimum: 0
              description: Cap on occupants (0 = unbounded)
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
