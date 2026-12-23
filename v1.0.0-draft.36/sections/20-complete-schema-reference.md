# Complete Schema Reference

## Schema URL Versioning Policy

All `$schema` URLs in UGAS data files use the pattern:

    https://ugas.jbltx.com/{version}/schemas/{schema-name}.json

Where `{version}` is the published UGAS release the data file was authored against (e.g. `v1.0.0-draft.36`). This is the canonical, resolvable URL: it is served by the docs site, and each schema’s own `$id` is set to the same URL, so an authored file’s `$schema` both identifies and (when a network is available) resolves to the exact schema it was validated against. Each released version MUST maintain stable schema URLs — schemas at a given version MUST NOT be modified after release.

Data files SHOULD pin to the exact UGAS version they were authored against. Tooling that processes UGAS data files SHOULD validate against the schema the file names by `kind` or `$schema`; because a `$schema` value is a stable **identifier**, validators MAY resolve it offline (e.g. against the version’s bundled schema set) rather than over the network, and SHOULD fail clearly when the schema cannot be resolved rather than silently skipping validation.

## GameplayController Schema Definition

``` yaml
# Gameplay Controller Interface Schema Definition
# Based on UGAS Specification v1.0.0-draft.36 - Section 4

type: object
# A controller CONFIGURATION (§4.6): what a GC is created from. It holds no saved state; a save is
# a gc_snapshot or world_save document (§14).

required:
  - attributeSets
# A root description is the short form of metadata.description (§1.3): not both.
allOf:
  - if:
      required:
        - description
    then:
      properties:
        metadata:
          not:
            required:
              - description
  # id is another spelling of name (§1.3): exactly one of the two is written.
  - oneOf:
      - required:
          - name
      - required:
          - id
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  kind:
    enum:
      - GameplayController
      - Controller
    description: Type of this document (GameplayController, or its short value Controller); optional when $schema names it, and decides when both are present
  name:
    type: string
    description: "Unique identifier of this controller configuration; scene placements reference it (§18.2)"
  id:
    type: string
    description: "Another spelling of name (§1.3). One of the two is written, not both."
  description:
    type: string
    description: "Short form of metadata.description (§1.3); not written beside it"
  ownerActor:
    type: object
    description: "Logical owner of the GC (responsible for lifecycle, network authority, persistence). Optional: absent is the same as {} (§4.6)"
    additionalProperties: false
    properties:
      actorId:
        type: string
        description: Unique identifier for the owner actor
      actorType:
        type: string
        description: Type of the owner actor

  avatarActor:
    type: object
    description: World spatial representation (optional, can be same as Owner)
    additionalProperties: false
    properties:
      actorId:
        type: string
        description: Unique identifier for the avatar actor
      actorType:
        type: string
        description: Type of the avatar actor

  attributeSets:
    type: array
    items:
      type: [object, string]
      description: "A string is the short form of {name: <string>} (§4.6)"
      # set is another spelling of name; initial is the short form of attributes (§4.6): not both.
      allOf:
        - not:
            type: object
            required:
              - name
              - set
        - not:
            type: object
            required:
              - initial
              - attributes
      additionalProperties: false
      properties:
        name:
          type: string
          description: AttributeSet identifier
        set:
          type: string
          description: "Another spelling of name (§4.6). One of the two is written, not both."
        attributes:
          type: array
          items:
            type: object
            additionalProperties: false
            properties:
              name:
                type: string
              baseValue:
                type: number
                description: Overrides the attribute's defaultBaseValue
        initial:
          type: object
          description: "Short form of attributes: each key names an Attribute, each value is its baseValue (§4.6). Not written beside attributes."
          additionalProperties:
            type: number
    minItems: 1
    description: Registered attribute containers

  abilities:
    type: array
    items:
      type: [object, string]
      description: "A string is the short form of {abilityClass: <string>} (§4.6)"
      required:
        - abilityClass
      additionalProperties: false
      properties:
        abilityClass:
          type: string
          description: Ability class identifier
        level:
          type: integer
          default: 1
          minimum: 1
          description: Ability level
        inputId:
          type: string
          description: >-
            Input binding identifier. References an Action Name from the input
            layer. When the bound Action triggers, the GC calls TryActivateAbility
            for this grant.
    description: All abilities granted to this GC

  startupEffects:
    type: array
    items:
      type: [object, string]
      description: "A string is the short form of {effectClass: <string>} (§4.6)"
      required:
        - effectClass
      additionalProperties: false
      properties:
        effectClass:
          type: string
          description: GameplayEffect class reference
        level:
          type: integer
          minimum: 1
          default: 1
    description: Startup effects, applied in listed order at initialisation step 6 (§4.3, §4.6); a placement's startupEffects follow them (§18.2)

  ownedTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: "Tags this GC always has, granted through one runtime-generated Infinite effect at initialisation (§4.3). Never part of a save (§14)"

  team:
    type: string
    minLength: 1
    description: "The team every GC created from this configuration is on, unless a scene placement names another (§17.2). Two GCs of one team are Allied, of two teams Hostile; a GC without a team is Neutral to every other. Never part of a save"

  replicationMode:
    type: string
    enum: [Minimal, Mixed, Full, None]
    default: Mixed
    description: "Replication strategy: Minimal (only cues & tags for AI), Mixed (full to owner, minimal to others for players), Full (complete to all for single-player/spectators), None (the GC does not replicate at all: server-only or single-player; the §13.2 modes do not apply)"

  metadata:
    type: object
    description: Optional metadata for display and debugging
    additionalProperties: false
    properties:
      displayName:
        type: string
      description:
        type: string
      tags:
        type: array
        items:
          type: string
      debugCategory:
        type: string
```

## AttributeSet Schema Definition

``` yaml
# AttributeSet Definition Schema
# Based on UGAS Specification v1.0.0-draft.36 - Appendix B

type: object
required:
  - attributes
# A root description is the short form of metadata.description (§1.3): not both.
allOf:
  - if:
      required:
        - description
    then:
      properties:
        metadata:
          not:
            required:
              - description
  # id is another spelling of name (§1.3): exactly one of the two is written.
  - oneOf:
      - required:
          - name
      - required:
          - id
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  kind:
    const: AttributeSet
    description: Type of this document (AttributeSet); optional when $schema names it, and decides when both are present
  name:
    type: string
    pattern: "^[^.]*$"
    description: Unique set identifier. It holds no dot, so Set.Attribute names an attribute of the set (§6.5)
  id:
    type: string
    pattern: "^[^.]*$"
    description: "Another spelling of name (§1.3). One of the two is written, not both."
  description:
    type: string
    description: "Short form of metadata.description (§1.3); not written beside it"
  dependencies:
    type: array
    items:
      type: string
    description: Required attribute sets
  # A list of Attributes, or a mapping keyed by each Attribute's name (§6.5).
  attributes:
    type: [array, object]
    description: "A list of Attributes, or a mapping from each Attribute's name to the Attribute without its name (§6.5)"
    items:
      $ref: "#/$defs/Attribute"
    propertyNames:
      pattern: "^[^.]*$"
    additionalProperties:
      allOf:
        - $ref: "#/$defs/AttributeEntry"
      not:
        type: object
        required:
          - name
      description: "The Attribute its key names. The key is its name, so it does not write name (§6.5)"
  metadata:
    type: object
    additionalProperties: false
    properties:
      displayName:
        type: string
      description:
        type: string

$defs:
  Attribute:
    type: object
    required:
      - name
    # default, base and initial are other spellings of defaultBaseValue (§5.7): one of the four is written.
    allOf:
      - oneOf:
          - required:
              - defaultBaseValue
          - required:
              - default
          - required:
              - base
          - required:
              - initial
    additionalProperties: false
    properties:
      name:
        type: string
        pattern: "^[^.]*$"
        description: Unique identifier for this attribute. It holds no dot (§5.7)
      defaultBaseValue:
        type: number
        description: Initial base value
      default:
        type: number
        description: "Another spelling of defaultBaseValue (§5.7). At most one of the four is written."
      base:
        type: number
        description: "Another spelling of defaultBaseValue (§5.7). At most one of the four is written."
      initial:
        type: number
        description: "Another spelling of defaultBaseValue (§5.7). At most one of the four is written."
      category:
        type: string
        enum: [Resource, Statistic, Meta]
        default: Statistic
      min:
        oneOf:
          - type: number
          - type: string
      max:
        oneOf:
          - type: number
          - type: string
      replicationMode:
        type: string
        enum: [None, OwnerOnly, All]
        default: All
      metadata:
        type: object
        additionalProperties: false
        properties:
          displayName:
            type: string
          description:
            type: string
          uiCategory:
            type: string
          icon:
            type: string
  # The properties of Attribute but name, which is its key (§6.5). packages/spec/test/package.test.mjs keeps the two lists equal.
  AttributeEntry:
    type: object
    description: "An Attribute written as a mapping value: the properties of Attribute but name, which is its key (§6.5)"
    # default, base and initial are other spellings of defaultBaseValue (§5.7): one of the four is written.
    allOf:
      - oneOf:
          - required:
              - defaultBaseValue
          - required:
              - default
          - required:
              - base
          - required:
              - initial
    additionalProperties: false
    properties:
      defaultBaseValue:
        type: number
        description: Initial base value
      default:
        type: number
        description: "Another spelling of defaultBaseValue (§5.7). At most one of the four is written."
      base:
        type: number
        description: "Another spelling of defaultBaseValue (§5.7). At most one of the four is written."
      initial:
        type: number
        description: "Another spelling of defaultBaseValue (§5.7). At most one of the four is written."
      category:
        type: string
        enum: [Resource, Statistic, Meta]
        default: Statistic
      min:
        oneOf:
          - type: number
          - type: string
      max:
        oneOf:
          - type: number
          - type: string
      replicationMode:
        type: string
        enum: [None, OwnerOnly, All]
        default: All
      metadata:
        type: object
        additionalProperties: false
        properties:
          displayName:
            type: string
          description:
            type: string
          uiCategory:
            type: string
          icon:
            type: string
```

## Ability Schema Definition

``` yaml
# Ability Definition Schema
# Based on UGAS Specification v1.0.0-draft.36 - Appendix B

type: object
additionalProperties: false
not:
  required:
    - effects
    - tasks
# A root description is the short form of metadata.description (§1.3): not both.
allOf:
  - if:
      required:
        - description
    then:
      properties:
        metadata:
          not:
            required:
              - description
  # id is another spelling of name (§1.3): exactly one of the two is written.
  - oneOf:
      - required:
          - name
      - required:
          - id
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  kind:
    enum:
      - GameplayAbility
      - Ability
    description: Type of this document (GameplayAbility, or its short value Ability); optional when $schema names it, and decides when both are present
  name:
    type: string
    description: Unique identifier for this ability
  id:
    type: string
    description: "Another spelling of name (§1.3). One of the two is written, not both."
  description:
    type: string
    description: "Short form of metadata.description (§1.3); not written beside it"
  abilityTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Tags that describe this ability
  blockAbilitiesWithTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: While this ability is active, abilities on the same GC whose abilityTags match any of these cannot activate; a grant never blocks its own attempts (§8.4)
  cancelAbilitiesWithTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: On Commit, active abilities on the same GC whose abilityTags match any of these are cancelled; a grant never cancels its own attempts (§8.4)
  activationRequiredTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Tags required on the GC to activate this ability
  activationBlockedTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Activation fails if the GC has any of these tags (§8.3)
  activationOwnedTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Tags granted to the GC while this ability is active
  cost:
    type: string
    description: Name of the Instant GameplayEffect applied as the cost on Commit (§8.3 cost check)
  cooldown:
    type: string
    description: Name of the durational GameplayEffect applied on Commit; the ability is on cooldown while the GC has any tag it grants (§8.3)
  instancing:
    type: string
    enum:
      - Single
      - Multiple
    default: Single
    description: Single allows one active or pending attempt per grant; Multiple gives every activation its own attempt state (§8.3)
  maxRange:
    type: number
    minimum: 0
    description: "Maximum targeting range in engine units (§17.3). Absent or 0 means self-targeted / no range gate; a target-requiring activation MUST be within range (§17.2 Distance), validated server-side per §13.7."
  asyncValidation:
    type: object
    description: Optional asynchronous server-side validation for activation (§8.8). When present and required is true, an activation that passes the synchronous checks enters PendingConfirmation before Commit instead of committing synchronously.
    additionalProperties: false
    properties:
      required:
        type: boolean
        description: If true, route activation through the PendingConfirmation state and await server validation before Commit. Absent or false keeps the synchronous Validating -> Commit behaviour.
      kind:
        type: string
        description: Category of asynchronous validation, e.g. AntiCheat | RemoteInventory | Entitlement | Custom.
      timeoutMs:
        type: number
        exclusiveMinimum: 0
        description: "Positive server monotonic timeout in milliseconds (§8.8). When omitted the adapter MUST supply a documented finite positive default; expiry fails without commit."
      predicted:
        type: boolean
        description: "If true, required MUST be true. Lets the owning client predict an activation that requires asynchronous validation; inability to predict still submits the same authority request (§8.8). An ability without asynchronous validation is predictable without this flag (§13.4)."
    allOf:
      - if:
          required: [predicted]
          properties:
            predicted:
              const: true
        then:
          required: [required]
          properties:
            required:
              const: true
  tasks:
    type: array
    description: Task sequence run in declaration order after Commit (§10.7). Core task types and their params are defined in §10.8.
    items:
      $ref: "#/$defs/Task"
  effects:
    type: array
    minItems: 1
    description: "Short form of tasks (§8, §10.8): one task per entry, in listed order; target Self is ApplyEffectToOwner, Target is ApplyEffectToTarget. Not written beside tasks."
    items:
      type:
        - object
        - string
      description: "A string is the short form of {effect: <string>}"
      required:
        - effect
      additionalProperties: false
      properties:
        effect:
          type: string
          description: GameplayEffect class reference
        target:
          type: string
          enum:
            - Self
            - Target
          default: Self
          description: "Self: the GC that owns the ability (ApplyEffectToOwner); Target: the activation's target (ApplyEffectToTarget)"
  metadata:
    type: object
    additionalProperties: false
    properties:
      displayName:
        type: string
      description:
        type: string
      icon:
        type: string

$defs:
  Task:
    type: object
    description: >-
      One task of an ability's sequence. The core gameplay types (§10.8) have a fixed params
      shape, validated below. Presentation types (PlayMontage, PlayMontageAndWait,
      SpawnProjectile, WaitTargetData, WaitConfirm) and extension types take engine-defined params.
    required:
      - type
    additionalProperties: false
    properties:
      type:
        type: string
        description: Task type identifier
      params:
        type: object
        description: Task-specific parameters
      tickInterval:
        type: number
        minimum: 0
        description: Seconds between task ticks; 0 means every frame. Only meaningful for ticking tasks.
      priority:
        type: integer
        description: Tick scheduling priority when the per-frame tick budget is exhausted; higher ticks first.
    allOf:
      - if:
          required:
            - type
          properties:
            type:
              const: WaitDelay
        then:
          required:
            - params
          properties:
            params:
              additionalProperties: false
              required:
                - duration
              properties:
                duration:
                  type: number
                  minimum: 0
                  description: Tick-time units to wait
      - if:
          required:
            - type
          properties:
            type:
              const: WaitInputRelease
        then:
          required:
            - params
          properties:
            params:
              additionalProperties: false
              required:
                - inputId
              properties:
                inputId:
                  type: string
                  description: Name of an Input Action
      - if:
          required:
            - type
          properties:
            type:
              const: WaitGameplayEvent
        then:
          required:
            - params
          properties:
            params:
              additionalProperties: false
              required:
                - eventTag
              properties:
                eventTag:
                  type: string
                  pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
      - if:
          required:
            - type
          properties:
            type:
              const: WaitTagAdded
        then:
          required:
            - params
          properties:
            params:
              additionalProperties: false
              required:
                - tag
              properties:
                tag:
                  type: string
                  pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
      - if:
          required:
            - type
          properties:
            type:
              const: WaitTagRemoved
        then:
          required:
            - params
          properties:
            params:
              additionalProperties: false
              required:
                - tag
              properties:
                tag:
                  type: string
                  pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
      - if:
          required:
            - type
          properties:
            type:
              const: ApplyEffectToOwner
        then:
          required:
            - params
          properties:
            params:
              additionalProperties: false
              required:
                - effectClass
              properties:
                effectClass:
                  type: string
                  description: Name of a Gameplay Effect
      - if:
          required:
            - type
          properties:
            type:
              const: RemoveEffectFromOwner
        then:
          required:
            - params
          properties:
            params:
              additionalProperties: false
              required:
                - effectClass
              properties:
                effectClass:
                  type: string
                  description: Name of a Gameplay Effect
      - if:
          required:
            - type
          properties:
            type:
              const: ApplyEffectToTarget
        then:
          required:
            - params
          properties:
            params:
              additionalProperties: false
              required:
                - effectClass
              properties:
                effectClass:
                  type: string
                  description: Name of a Gameplay Effect
                maxRange:
                  type: number
                  minimum: 0
                  description: Range limit; falls back to the ability maxRange, 0 or absent = unbounded
                affiliation:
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
                requireTags:
                  type: array
                  items:
                    type: string
                    pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
                excludeTags:
                  type: array
                  items:
                    type: string
                    pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
      - if:
          required:
            - type
          properties:
            type:
              const: ApplyEffectToActorsInRadius
        then:
          required:
            - params
          properties:
            params:
              additionalProperties: false
              required:
                - effectClass
                - radius
              properties:
                effectClass:
                  type: string
                  description: Name of a Gameplay Effect
                radius:
                  type: number
                  exclusiveMinimum: 0
                affiliation:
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
                requireTags:
                  type: array
                  items:
                    type: string
                    pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
                excludeTags:
                  type: array
                  items:
                    type: string
                    pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
                maxTargets:
                  type: integer
                  minimum: 0
                  description: Cap after ordering by distance then creation order; 0 = unbounded
      - if:
          required:
            - type
          properties:
            type:
              const: WaitAny
        then:
          required:
            - params
          properties:
            params:
              additionalProperties: false
              required:
                - tasks
              properties:
                tasks:
                  type: array
                  minItems: 1
                  description: Children activated together; the first to complete wins and the rest are cancelled. A child is a task that can wait, never an instantaneous core task (§10.7)
                  items:
                    allOf:
                      - $ref: "#/$defs/Task"
                      - not:
                          required:
                            - type
                          properties:
                            type:
                              enum:
                                - ApplyEffectToOwner
                                - RemoveEffectFromOwner
                                - ApplyEffectToTarget
                                - ApplyEffectToActorsInRadius
```

## Effect Schema Definition

``` yaml
# GameplayEffect Definition Schema
# Based on UGAS Specification v1.0.0-draft.36 - Appendix B

type: object
allOf:
  - if:
      required:
        - durationPolicy
      properties:
        durationPolicy:
          const: HasDuration
    then:
      required:
        - duration
  - if:
      required:
        - durationPolicy
      properties:
        durationPolicy:
          const: Instant
    then:
      not:
        anyOf:
          - required:
              - grantedTags
          - required:
              - grantedAbilities
  - if:
      required:
        - overflowPolicy
    then:
      required:
        - maxInstances
  - if:
      required:
        - expirationEffects
    then:
      properties:
        durationPolicy:
          const: HasDuration
  # Without durationPolicy, the inferred policy (§9.2): Instant when there is no duration,
  # so no granted tags, granted abilities or period; and expirationEffects needs a duration (HasDuration).
  - if:
      not:
        anyOf:
          - required:
              - durationPolicy
          - required:
              - duration
    then:
      not:
        anyOf:
          - required:
              - grantedTags
          - required:
              - grantedAbilities
          - required:
              - period
  - if:
      required:
        - expirationEffects
    then:
      anyOf:
        - required:
            - durationPolicy
        - required:
            - duration
  # The duration group {policy, seconds} (§9.2) is durationPolicy and duration written together:
  # not beside a root durationPolicy, and its policy follows the rules of a written durationPolicy.
  - if:
      required:
        - durationPolicy
        - duration
      properties:
        duration:
          type: object
          not:
            required:
              - type
    then:
      not:
        required:
          - durationPolicy
  - if:
      required:
        - duration
      properties:
        duration:
          type: object
          required:
            - policy
          properties:
            policy:
              const: Instant
    then:
      not:
        anyOf:
          - required:
              - grantedTags
          - required:
              - grantedAbilities
  - if:
      required:
        - expirationEffects
        - duration
      properties:
        duration:
          type: object
          required:
            - policy
    then:
      properties:
        duration:
          properties:
            policy:
              const: HasDuration
  # A root description is the short form of metadata.description (§1.3): not both.
  - if:
      required:
        - description
    then:
      properties:
        metadata:
          not:
            required:
              - description
  # id is another spelling of name (§1.3): exactly one of the two is written.
  - oneOf:
      - required:
          - name
      - required:
          - id
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  kind:
    enum:
      - GameplayEffect
      - Effect
    description: Type of this document (GameplayEffect, or its short value Effect); optional when $schema names it, and decides when both are present
  name:
    type: string
    description: Unique effect identifier
  id:
    type: string
    description: "Another spelling of name (§1.3). One of the two is written, not both."
  description:
    type: string
    description: "Short form of metadata.description (§1.3); not written beside it"
  durationPolicy:
    type: string
    description: "Optional: when absent it is HasDuration if the document has duration, else Instant (§9.2). Infinite is always written."
    enum:
      - Instant
      - HasDuration
      - Infinite
  duration:
    description: "Duration in tick-time units (§9.2), evaluated once at application. A static value, or a number, must be positive. An object without type is the group {policy, seconds}, short for durationPolicy and duration (§9.2)."
    allOf:
      - if:
          type: object
          not:
            required:
              - type
        then:
          $ref: "#/$defs/DurationGroup"
        else:
          $ref: "#/$defs/MagnitudeDefinition"
      - exclusiveMinimum: 0
        properties:
          value:
            exclusiveMinimum: 0
  period:
    type:
      - object
      - number
    description: "Periodic execution (§9.3). A number n is the short form of {period: n}. seconds is another spelling of period: one of the two is written."
    exclusiveMinimum: 0
    if:
      type: object
    then:
      oneOf:
        - required:
            - period
        - required:
            - seconds
    additionalProperties: false
    properties:
      period:
        type: number
        exclusiveMinimum: 0
        description: Time interval for periodic execution
      seconds:
        type: number
        exclusiveMinimum: 0
        description: "Another spelling of period, in the same tick-time units (§9.3)"
      executeOnApplication:
        type: boolean
        default: false
        description: Whether to execute immediately on application
  executionPolicy:
    type: string
    enum:
      - RunInParallel
      - RunInSequence
      - RunInMerge
    default: RunInParallel
    description: How instances of this effect on one target interact; instances are keyed by (target GC, effect name) (§9.6)
  maxInstances:
    type: integer
    minimum: 1
    description: Cap on concurrent instances (running and queued) on one target. What an application at the cap does is overflowPolicy. Absent = unbounded; no effect under RunInMerge (§9.6)
  overflowPolicy:
    type: string
    enum:
      - Reject
      - RefreshDuration
      - ReplaceOldest
    default: Reject
    description: >-
      What an application does when the effect is at its maxInstances on the target (§9.6).
      Reject - it fails. RefreshDuration - no new instance; every running instance restarts its
      duration. ReplaceOldest - the new instance is made and the oldest one is removed. Requires maxInstances.
  priority:
    type: integer
    default: 0
    description: >-
      Override conflict resolution priority. When multiple active effects apply an Override
      modifier to the same Attribute, the effect with the highest priority value wins.
      On equal priority, last-applied wins (LIFO). Negative values are valid.
  modifiers:
    type: array
    items:
      $ref: "#/$defs/Modifier"
  executions:
    type: array
    items:
      type: object
      additionalProperties: false
      required:
        - calculatorClass
      properties:
        calculatorClass:
          type: string
          description: Custom calculation class reference (an engine seam, §15.5)
  grantedTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Tags granted to the target while this effect is active. Not permitted on an Instant effect (§9.7)
  effectTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Tags describing the effect itself; never granted to the target (§9.1)
  applicationRequiredTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Application fails unless the target has all of these tags when the effect is applied (§9.1)
  applicationBlockedTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Application fails if the target has any of these tags when the effect is applied (immunity, §9.1)
  removeEffectsWithTags:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: When this effect is applied to a target, every instance on that target of another effect whose grantedTags or effectTags match one of these tags (or a descendant) is removed, after the application (§9.1). Absent = none.
  expirationEffects:
    type: array
    items:
      type: string
    description: Names of effects applied to the target when an instance of this effect expires (§9.2). Not applied when the instance is removed. Only on a HasDuration effect. Absent = none.
  grantedAbilities:
    type: array
    items:
      type: object
      required:
        - abilityClass
      additionalProperties: false
      properties:
        abilityClass:
          type: string
          description: Name of the ability to grant
        level:
          type: integer
          default: 1
          minimum: 1
          description: Level of the grant. The level the effect was applied at plays no part (§9.8)
        inputId:
          type: string
          description: Optional input binding. References an Action Name from the input layer (§11.2)
    description: "Abilities granted to the target while an instance of this effect runs: the running instance holds one grant per entry, and the grants go when the instance ends. Not permitted on an Instant effect (§9.8)"
  gameplayCues:
    type: array
    items:
      type: string
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
    description: Visual/audio cues to trigger
  area:
    type: object
    description: "Optional area application (§17.3). When present, every application of the effect is an area application: the effect is applied to every GC a §17.2 query returns around its origin (a supplied WorldOrigin, otherwise the anchor of the GC it is made to), each as a single-target application. Not allowed on an ability's cost or cooldown effect (§8.3) or on an effect a region applies (§17.4)."
    required:
      - shape
    additionalProperties: false
    properties:
      shape:
        type: string
        enum:
          - Sphere
          - Cone
        description: "Query shape at the origin of the area application: EffectContext.WorldOrigin (§9.9) when supplied, otherwise the anchor of the GC the application is made to (§17.3). A Cone points along the instigator's facing (§17.1)."
      radius:
        description: "Sphere radius / cone range, evaluated once per area application, before its query. May be AttributeBased to scale with an attribute (§9.4.2): Source reads the instigator, Target the GC the application is made to. A static value, or a number, must be positive; when an evaluated one is not finite and positive, the area application is not made."
        allOf:
          - $ref: "#/$defs/MagnitudeDefinition"
          - exclusiveMinimum: 0
            properties:
              value:
                exclusiveMinimum: 0
      halfAngleDeg:
        type: number
        minimum: 0
        maximum: 180
        description: "Cone half-angle in degrees (Cone shape only)."
      requireTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: "Candidate must own all these tags (§7, hierarchical). Empty = no requirement."
      excludeTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: "Candidate must own none of these tags."
      affiliation:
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
      maxTargets:
        type: integer
        minimum: 0
        description: "Cap on affected targets (0 = unbounded), applied after ordering."
    allOf:
      - if:
          properties:
            shape:
              const: Sphere
        then:
          required:
            - radius
      - if:
          properties:
            shape:
              const: Cone
        then:
          required:
            - radius
            - halfAngleDeg
  metadata:
    type: object
    description: "Display data for tools and UI (§9.1). Never changes how the effect applies."
    additionalProperties: false
    properties:
      displayName:
        type: string
      description:
        type: string
      icon:
        type: string

$defs:
  DurationGroup:
    type: object
    description: "{policy: P, seconds: n} is durationPolicy: P with duration: n (§9.2). seconds is a count of tick-time units. At least one of the two is written."
    minProperties: 1
    additionalProperties: false
    properties:
      policy:
        type: string
        enum:
          - Instant
          - HasDuration
          - Infinite
        description: The durationPolicy
      seconds:
        type: number
        exclusiveMinimum: 0
        description: The duration, a number above 0 in tick-time units
    if:
      required:
        - policy
      properties:
        policy:
          const: HasDuration
    then:
      required:
        - seconds

  MagnitudeDefinition:
    type: [object, number]
    description: "A number n is the short form of {type: ScalableFloat, value: n} (§9.4.2)"
    required:
      - type
    additionalProperties: false
    properties:
      type:
        type: string
        enum:
          - ScalableFloat
          - AttributeBased
          - CustomCalculation
          - SetByCaller
      value:
        type: number
        description: Static value for ScalableFloat. A ScalableFloat needs value, curve, or both; with both the result is value × curve(x) (§9.4.2).
      curve:
        type: string
        description: Curve table reference
      curveInput:
        type: string
        enum:
          - Level
        default: Level
        description: Input parameter for curve evaluation. Level (the EffectSpec level) is the only defined input (§9.4.2)
      backingAttribute:
        type: string
        description: "Attribute to use for AttributeBased magnitude: its name, or Set.Attribute (§6.5)"
      source:
        type: string
        enum:
          - Source
          - Target
        default: Source
        description: Which GC to read the backing attribute from. Source is the instigator (§9.4.2)
      snapshot:
        type: boolean
        default: false
        description: AttributeBased only; beside a CustomCalculation it changes nothing. False (default) keeps a durational modifier live; true captures the value at application (§9.4.2)
      coefficient:
        type: number
        default: 1
        description: Multiplicative coefficient
      preMultiplyAdditive:
        type: number
        default: 0
        description: Value added before multiplication
      postMultiplyAdditive:
        type: number
        default: 0
        description: Value added after multiplication
      calculatorClass:
        type: string
        description: Custom calculation class for CustomCalculation type
      dataTag:
        type: string
        description: Tag for SetByCaller data lookup
    allOf:
      - if:
          properties:
            type:
              const: ScalableFloat
        then:
          anyOf:
            - required:
                - value
            - required:
                - curve
      - if:
          properties:
            type:
              const: AttributeBased
        then:
          required:
            - backingAttribute
      - if:
          properties:
            type:
              const: CustomCalculation
        then:
          required:
            - calculatorClass
      - if:
          properties:
            type:
              const: SetByCaller
        then:
          required:
            - dataTag

  Modifier:
    type: object
    required:
      - attribute
      - magnitude
    allOf:
      - oneOf:
          - required:
              - operation
          - required:
              - op
    additionalProperties: false
    properties:
      attribute:
        type: string
        description: "Target attribute to modify: its name, or Set.Attribute (§6.5)"
      operation:
        type: string
        enum:
          - Add
          - AddPost
          - Multiply
          - Override
          - add
          - addPost
          - multiply
          - override
        description: >-
          Mathematical operation to apply. One of operation and op is written, not both.
          The value may start with a lower-case letter (add is Add); this holds for this
          property only (§9.4).
          Add: pre-multiply flat additive (pipeline step 2, before the multiply steps).
          Multiply: a factor, aggregated per channel at step 4 — 1.25 means +25%, 0.75 means -25%
          and 1 changes nothing; the channel factor is 1 + the sum of (magnitude - 1). There is no
          Divide operation: express a 50% reduction as Multiply with magnitude 0.5.
          AddPost: post-multiply flat additive (pipeline step 5, after all multiply steps; very rare).
          Override: replaces the computed result at step 6.
          Step numbers refer to the Current-Value pipeline (§5.3). On an Instant effect each
          modifier instead writes the Base Value directly in authored order, where Multiply
          multiplies the base by the magnitude with no channel grouping — so magnitude 1 is the
          identity (§5.2).
      op:
        type: string
        enum:
          - Add
          - AddPost
          - Multiply
          - Override
          - add
          - addPost
          - multiply
          - override
        description: Another spelling of operation (§9.4). One of the two is written, not both.
      magnitude:
        $ref: "#/$defs/MagnitudeDefinition"
      channel:
        type: string
        description: >-
          Optional named aggregation channel for Multiply modifiers. Modifiers sharing a channel
          add their bonuses (magnitude - 1) into a single factor of 1 + sum; distinct channels produce factors
          that multiply against each other. Used for damage-bucket systems (see §5.3 Channel
          Aggregation). Omit to place the modifier in its own implicit singleton channel,
          contributing its magnitude as a factor independently of every other modifier — omission does NOT
          pool modifiers into a shared global channel. Ignored on Add, AddPost, and Override
          modifiers.
```

## Curve Schema Definition

``` yaml
# Curve Definition Schema
# Based on UGAS Specification v1.0.0-draft.36 - Section 9.4.2

type: object
required:
  - points
# id is another spelling of name (§1.3): exactly one of the two is written.
allOf:
  - oneOf:
      - required:
          - name
      - required:
          - id
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  kind:
    const: Curve
    description: Type of this document (Curve); optional when $schema names it, and decides when both are present
  name:
    type: string
    minLength: 1
    description: Unique identifier for this curve. A ScalableFloat magnitude names it in curve (§9.4.2)
  id:
    type: string
    minLength: 1
    description: "Another spelling of name (§1.3). One of the two is written, not both."
  points:
    type: array
    minItems: 1
    description: >-
      The points of the curve, in strictly ascending in. The curve is evaluated by linear
      interpolation between the two neighbouring points, and is the first or last point's out
      outside their range. One point is a constant (§9.4.2).
    items:
      type: object
      required:
        - in
        - out
      additionalProperties: false
      properties:
        in:
          type: number
          description: The input value of this point. With curveInput Level, the level
        out:
          type: number
          description: The value of the curve at in
  metadata:
    type: object
    additionalProperties: false
    properties:
      displayName:
        type: string
        description: Name shown in tools
      description:
        type: string
```

## Tag Schema Definition

``` yaml
# Tag Registry Schema
# Based on UGAS Specification v1.0.0-draft.36 - Appendix B

type: object
required:
  - tags
# id is another spelling of name (§1.3): not both.
allOf:
  - not:
      required:
        - name
        - id
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  kind:
    const: TagRegistry
    description: Type of this document (TagRegistry); optional when $schema names it, and decides when both are present
  name:
    type: string
    description: "Optional name of the registry, for tools and people (§7.6). Nothing refers to it, it need not be unique, and it changes no tag."
  id:
    type: string
    description: "Another spelling of name (§1.3). Not written beside it."
  description:
    type: string
    description: "Optional description of the registry, for tools and people (§7.6). It changes no tag."
  tags:
    type: array
    items:
      type: [object, string]
      pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
      description: "A string is the short form of {tag: <string>} (§7)"
      # name is another spelling of tag (§7): an object entry writes exactly one of the two.
      allOf:
        - if:
            type: object
          then:
            oneOf:
              - required:
                  - tag
              - required:
                  - name
      additionalProperties: false
      properties:
        tag:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
          description: Hierarchical tag in dot notation (e.g., State.Debuff.Stunned)
        name:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
          description: "Another spelling of tag (§7). One of the two is written, not both."
        description:
          type: string
        allowMultiple:
          type: boolean
          default: false
          description: Authoring hint that several concurrent grants are expected. Never changes reference counting (§7.6).
        devComment:
          type: string
```

## Input Action Schema Definition

``` yaml
# Input Action Definition Schema
# Based on UGAS Specification v1.0.0-draft.36 - Section 11

type: object
required:
  - valueType
# id is another spelling of name (§1.3): exactly one of the two is written.
allOf:
  - oneOf:
      - required:
          - name
      - required:
          - id
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  kind:
    const: InputAction
    description: Type of this document (InputAction); optional when $schema names it, and decides when both are present
  name:
    type: string
    description: Unique identifier for this action, referenced by inputId on granted abilities
  id:
    type: string
    description: "Another spelling of name (§1.3). One of the two is written, not both."
  valueType:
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
  triggerBehavior:
    type: string
    enum:
      - OnPressed
      - OnReleased
      - WhileHeld
      - OnTap
      - OnDoubleTap
    default: OnPressed
    description: >-
      When this action fires its trigger event. OnPressed fires once on activation. WhileHeld fires every frame while input is nonzero. OnTap fires at a release at most tapThreshold after its press; OnDoubleTap at the release of a second tap (§11.2).
  tapThreshold:
    type: number
    minimum: 0
    default: 0.2
    description: Maximum seconds of tick time from press to release, inclusive, for a tap of OnTap and OnDoubleTap
  doubleTapWindow:
    type: number
    minimum: 0
    default: 0.3
    description: Maximum seconds of tick time, inclusive, from the release of the first tap to the press of the second for OnDoubleTap
  consumeInput:
    type: boolean
    default: true
    description: Whether an on binding of this action hides each Device Input it uses from the bindings of other actions with a strictly lower binding priority (§11.2)
  tags:
    type: object
    additionalProperties: false
    properties:
      actionTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: Tags describing this action for bulk queries (e.g. disable all combat inputs)
  metadata:
    type: object
    additionalProperties: false
    properties:
      displayName:
        type: string
        description: Localization-friendly name shown in control remapping UI
      description:
        type: string
      icon:
        type: string
      category:
        type: string
        description: UI grouping for settings screens (e.g. Movement, Combat)
```

## Input Action Set Schema Definition

``` yaml
# Input Action Set Definition Schema
# Based on UGAS Specification v1.0.0-draft.36 - Section 11

type: object
required:
  - actions
# id is another spelling of name (§1.3): exactly one of the two is written.
allOf:
  - oneOf:
      - required:
          - name
      - required:
          - id
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  kind:
    const: InputActionSet
    description: Type of this document (InputActionSet); optional when $schema names it, and decides when both are present
  name:
    type: string
    description: Unique identifier for this action set
  id:
    type: string
    description: "Another spelling of name (§1.3). One of the two is written, not both."
  actions:
    type: array
    items:
      type: string
      description: Reference to an Action Name
    minItems: 1
    description: Actions available when this set is active
  priority:
    type: integer
    default: 0
    description: >-
      When multiple sets are active and contain the same Action, the highest
      priority wins. Enables layering (e.g. a Dialogue set overlays OnFoot).
  activationTags:
    type: object
    additionalProperties: false
    properties:
      requiredTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: Tags required on the owning GC for this set to be active (AND logic)
      blockedTags:
        type: array
        items:
          type: string
          pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        description: Tags that deactivate this set if any are present on the GC
  exclusive:
    type: boolean
    default: false
    description: >-
      If true, activating this set deactivates all other non-exclusive sets at
      the same or lower priority. Useful for modal contexts like vehicles or cutscenes.
  inputBuffer:
    type: object
    description: Input buffering configuration of this set (§11.7). A set without one does not buffer.
    additionalProperties: false
    properties:
      enabled:
        type: boolean
        default: false
      bufferWindow:
        type: number
        minimum: 0
        default: 0.15
        description: Buffer window in seconds
      maxBufferSize:
        type: integer
        minimum: 1
        default: 3
  metadata:
    type: object
    additionalProperties: false
    properties:
      displayName:
        type: string
      description:
        type: string
```

## Input Mapping Schema Definition

``` yaml
# Input Mapping Definition Schema
# Based on UGAS Specification v1.0.0-draft.36 - Section 11

type: object
required:
  - actionSet
  - bindings
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  kind:
    const: InputMapping
    description: Type of this document (InputMapping); optional when $schema names it, and decides when both are present
  actionSet:
    type: string
    description: The actionSet this mapping belongs to
  platform:
    type: string
    enum:
      - PC
      - Console
      - Mobile
      - VR
    description: >-
      Optional platform filter. When set, these bindings only apply on the
      specified platform. Omit for universal bindings.
  bindings:
    type: array
    items:
      $ref: "#/$defs/Binding"
    minItems: 1
  metadata:
    type: object
    additionalProperties: false
    properties:
      displayName:
        type: string
      description:
        type: string

$defs:
  DeviceInput:
    type: object
    required:
      - device
      - input
    additionalProperties: false
    properties:
      device:
        type: string
        enum:
          - Keyboard
          - Mouse
          - Gamepad
          - Touch
          - Gyro
          - Custom
        description: Device family
      input:
        type: string
        description: "Canonical input identifier (§11.4). For Keyboard, Mouse, Gamepad and Gyro it must be a catalogued name; for Touch it follows the Touch. notation; for Custom it is free."
      customDeviceName:
        type: string
        description: When device is Custom, the specific hardware identifier (e.g. FlightStick, SteeringWheel)
    allOf:
      - if:
          required:
            - device
          properties:
            device:
              const: Keyboard
        then:
          properties:
            input:
              $ref: "#/$defs/KeyboardInput"
      - if:
          required:
            - device
          properties:
            device:
              const: Mouse
        then:
          properties:
            input:
              $ref: "#/$defs/MouseInput"
      - if:
          required:
            - device
          properties:
            device:
              const: Gamepad
        then:
          properties:
            input:
              $ref: "#/$defs/GamepadInput"
      - if:
          required:
            - device
          properties:
            device:
              const: Gyro
        then:
          properties:
            input:
              $ref: "#/$defs/GyroInput"
      - if:
          required:
            - device
          properties:
            device:
              const: Touch
        then:
          properties:
            input:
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
      Composes digital inputs into an axis value: X is right - left, Y is up - down, Z is forward - backward, scaled to length 1 when longer (§11.5). forward and backward are for Axis3D actions only; on an Axis2D action they are an authoring error. Used for WASD-to-2D-vector, arrow-keys-to-axis, etc.
    additionalProperties: false
    properties:
      up:
        $ref: "#/$defs/DeviceInput"
      down:
        $ref: "#/$defs/DeviceInput"
      left:
        $ref: "#/$defs/DeviceInput"
      right:
        $ref: "#/$defs/DeviceInput"
      forward:
        $ref: "#/$defs/DeviceInput"
      backward:
        $ref: "#/$defs/DeviceInput"

  Binding:
    type: object
    required:
      - action
    oneOf:
      - required:
          - inputs
      - required:
          - compositeInputs
    additionalProperties: false
    properties:
      action:
        type: string
        description: Reference to an Action Name
      inputs:
        type: array
        items:
          $ref: "#/$defs/DeviceInput"
        minItems: 1
        description: >-
          Device input(s) for this binding. A single entry is a simple binding.
          For a Digital action several entries form a chord (all must be active
          simultaneously); for an Axis2D / Axis3D action they are the value's
          components in declaration order (§11.5).
      compositeInputs:
        $ref: "#/$defs/CompositeInputs"
      modifiers:
        type: array
        items:
          type: string
        description: Ordered list of Modifier references applied to the raw input value (pipeline order)
      priority:
        type: integer
        default: 0
        description: >-
          When several bindings of the same Action are on, the Action takes the value of the one with the highest priority, on a tie the first in mapping and declaration order (§11.10); values are never summed. An on binding of an Action with consumeInput hides its Device Inputs from the bindings of other Actions with a strictly lower priority (§11.2).
      holdThreshold:
        type: number
        minimum: 0
        description: >-
          Seconds of tick time the value must stay nonzero, after modifiers and
          without interruption, before the binding turns on (§11.10).
          Useful for distinguishing tap (interact) from hold (pick up).
      isRebindable:
        type: boolean
        default: true
        description: Whether the player can change this binding in controls settings
      tags:
        type: object
        additionalProperties: false
        properties:
          requiredTags:
            type: array
            items:
              type: string
              pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
            description: Additional tag requirements beyond the actionSet's activationTags
```

## Input Modifier Schema Definition

``` yaml
# Input Modifier Definition Schema
# Based on UGAS Specification v1.0.0-draft.36 - Section 11

type: object
required:
  - type
allOf:
  - if:
      required:
        - type
      properties:
        type:
          const: Custom
    then:
      required:
        - params
      properties:
        params:
          required:
            - calculatorClass
  # id is another spelling of name (§1.3): exactly one of the two is written.
  - oneOf:
      - required:
          - name
      - required:
          - id
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  kind:
    const: InputModifier
    description: Type of this document (InputModifier); optional when $schema names it, and decides when both are present
  name:
    type: string
    description: Unique identifier for this modifier
  id:
    type: string
    description: "Another spelling of name (§1.3). One of the two is written, not both."
  type:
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
  params:
    type: object
    description: Type-specific parameters
    additionalProperties: false
    properties:
      innerThreshold:
        type: number
        minimum: 0
        maximum: 1
        description: "DeadZone: length at or below which the output is zero; between it and outerThreshold the output is rescaled continuously from 0 to 1 (§11.6)"
      outerThreshold:
        type: number
        minimum: 0
        maximum: 1
        description: "DeadZone: length at or above which the output is full (sign, or unit vector); the output is continuous (§11.6)"
      deadZoneShape:
        type: string
        enum:
          - Axial
          - Radial
        description: "DeadZone: Axial rescales each component, Radial rescales the length of the whole vector (§11.6)"
      multiplier:
        type: number
        description: "Sensitivity: linear multiplier (1.0 = no change)"
      multiplierX:
        type: number
        description: "Sensitivity: multiplier of the X component (defaults to multiplier)"
      multiplierY:
        type: number
        description: "Sensitivity: multiplier of the Y component (defaults to multiplier)"
      multiplierZ:
        type: number
        description: "Sensitivity: multiplier of the Z component (defaults to multiplier)"
      curveType:
        type: string
        enum:
          - Linear
          - Exponential
          - SCurve
          - Custom
        description: "ResponseCurve: curve shape"
      exponent:
        type: number
        description: "ResponseCurve: exponent for Exponential curves (1.0 = linear, 2.0 = quadratic)"
      curvePoints:
        type: array
        items:
          type: object
          additionalProperties: false
          required:
            - in
            - out
          properties:
            in:
              type: number
            out:
              type: number
        description: "ResponseCurve: input-to-output points of a Custom curve, read in ascending in whatever their written order. The curve is linear between two points and takes the first or last out outside them; one point makes it constant. It applies to the length of the value and keeps the direction. Two points with the same in are an authoring error (§11.6)"
      invertX:
        type: boolean
        default: false
        description: "AxisInvert: invert horizontal axis"
      invertY:
        type: boolean
        default: false
        description: "AxisInvert: invert vertical axis"
      scaleX:
        type: number
        description: "AxisScale: horizontal scale factor"
      scaleY:
        type: number
        description: "AxisScale: vertical scale factor"
      scaleZ:
        type: number
        description: "AxisScale: depth scale factor (for Axis3D)"
      swizzleOrder:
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
      maxRadius:
        type: number
        description: "RadialScaling: maximum radius for normalization"
      pressThreshold:
        type: number
        minimum: 0
        maximum: 1
        default: 0.5
        description: "TriggerThreshold: analog value above which a trigger counts as pressed"
      min:
        type: number
        description: "Clamp: minimum value"
      max:
        type: number
        description: "Clamp: maximum value"
      calculatorClass:
        type: string
        description: "Custom: engine-specific class implementing the modifier logic"
  userConfigurable:
    type: boolean
    default: false
    description: >-
      Whether this modifier's params are exposed in the player's settings screen.
      When true, the runtime SHOULD present relevant params (e.g. sensitivity
      slider, invert-Y toggle) in the controls menu.
  metadata:
    type: object
    additionalProperties: false
    properties:
      displayName:
        type: string
        description: Name shown in settings UI when userConfigurable
      description:
        type: string
```

## Scene Schema Definition

``` yaml
# Scene Composition Schema Definition
# Based on UGAS Specification v1.0.0-draft.36 - Section 18

type: object
required:
  - placements
# id is another spelling of name (§1.3): exactly one of the two is written.
allOf:
  - oneOf:
      - required:
          - name
      - required:
          - id
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  kind:
    const: Scene
    description: Type of this document (Scene); optional when $schema names it, and decides when both are present
  name:
    type: string
    description: Unique scene identifier
  id:
    type: string
    description: "Another spelling of name (§1.3). One of the two is written, not both."
  extends:
    type: array
    description: Names of parent scenes this scene composes on top of, additively
    items:
      type: string
  placements:
    type: array
    description: Gameplay Controller instances placed into the world
    items:
      type: object
      required:
        - controller
      additionalProperties: false
      properties:
        controller:
          type: string
          description: Name of the gameplay_controller configuration to instantiate (§18.2)
        instanceId:
          type: string
          description: Stable identity for this instance, used as the persistence key
        playerIndex:
          type: integer
          minimum: 0
          description: The local player whose input is routed to this instance, numbered from 0 (§11.9). Omitted = the instance receives no input. Unique among the enabled placements of a loaded world
        position:
          type: array
          description: World position as x, y, z
          items:
            type: number
          minItems: 3
          maxItems: 3
        rotation:
          type: array
          description: World rotation as a quaternion x, y, z, w
          items:
            type: number
          minItems: 4
          maxItems: 4
        team:
          type: string
          minLength: 1
          description: The instance's team, in place of the one its controller configuration names (§17.2). Two instances of one team are Allied, of two teams Hostile; without a team, Neutral
        startupTags:
          type: array
          description: Tags held by the instance for its lifetime, granted through one runtime-generated Infinite effect (§18.2)
          items:
            type: string
            pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        startupEffects:
          type: array
          description: Effects applied to the instance on spawn, in listed order, after its configuration's startup effects and the placement's startupTags (§18.2 rule 3); the same entries as a configuration's startupEffects (§4.6)
          items:
            type: [object, string]
            description: "A string is the short form of {effectClass: <string>} (§4.6)"
            required:
              - effectClass
            additionalProperties: false
            properties:
              effectClass:
                type: string
                description: GameplayEffect class reference
              level:
                type: integer
                minimum: 1
                default: 1
        attributeOverrides:
          type: object
          description: Base Values that replace the configuration's, before any effect is applied (§18.2 rule 3); each key names an attribute the controller registers
          additionalProperties:
            type: number
        enabled:
          type: boolean
          description: Whether the instance spawns active (default true)
  regions:
    type: array
    description: Standing zones active while the scene is loaded
    items:
      type: object
      required:
        - name
        - shape
        - origin
      anyOf:
        - required:
            - appliedEffects
        - required:
            - grantedTags
      additionalProperties: false
      properties:
        name:
          type: string
          description: Region identifier
        shape:
          type: string
          description: Volume shape (§17.2)
          enum:
            - Sphere
            - Box
            - Capsule
        origin:
          type: array
          description: World position as x, y, z. Sphere or box centre; for a capsule, the point p0 and p1 are measured from (§17.4)
          items:
            type: number
          minItems: 3
          maxItems: 3
        radius:
          type: number
          exclusiveMinimum: 0
          description: Sphere or capsule radius
        halfExtents:
          type: array
          description: Box half extents as x, y, z
          items:
            type: number
            minimum: 0
          minItems: 3
          maxItems: 3
        orientation:
          type: array
          description: Box rotation as a quaternion x, y, z, w; identity if absent
          items:
            type: number
          minItems: 4
          maxItems: 4
        p0:
          type: array
          description: First capsule end point, as an x, y, z offset from origin (§17.4)
          items:
            type: number
          minItems: 3
          maxItems: 3
        p1:
          type: array
          description: Second capsule end point, as an x, y, z offset from origin (§17.4)
          items:
            type: number
          minItems: 3
          maxItems: 3
        filter:
          type: object
          description: Which GCs the region acts on (§17.4). Only requireTags and excludeTags, since a region is not a GC and has no affiliation or result cap; omitted = all spatial GCs
          additionalProperties: false
          properties:
            requireTags:
              type: array
              description: Candidate must own all these tags (§7, hierarchical)
              items:
                type: string
                pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
            excludeTags:
              type: array
              description: Candidate must own none of these tags
              items:
                type: string
                pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
        appliedEffects:
          type: array
          description: Names of effects applied to a GC on entry and removed on exit (§17.4)
          minItems: 1
          items:
            type: string
        grantedTags:
          type: array
          description: Tags held by occupants while inside the region; shorthand for one runtime-generated Infinite effect (§17.4)
          minItems: 1
          items:
            type: string
            pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
      allOf:
        - if:
            properties:
              shape:
                const: Sphere
          then:
            required:
              - radius
        - if:
            properties:
              shape:
                const: Box
          then:
            required:
              - halfExtents
        - if:
            properties:
              shape:
                const: Capsule
          then:
            required:
              - p0
              - p1
              - radius
  spawnPoints:
    type: array
    description: Named poses for dynamic spawning at runtime
    items:
      type: object
      required:
        - name
        - position
      additionalProperties: false
      properties:
        name:
          type: string
          description: Spawn point identifier
        position:
          type: array
          description: Spawn position as x, y, z
          items:
            type: number
          minItems: 3
          maxItems: 3
        rotation:
          type: array
          description: Spawn rotation as a quaternion x, y, z, w
          items:
            type: number
          minItems: 4
          maxItems: 4
        tags:
          type: array
          description: Classification tags for spawn selection
          items:
            type: string
            pattern: "^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$"
  metadata:
    type: object
    description: Non-normative authoring metadata
    additionalProperties: true
```

## GC Snapshot Schema Definition

``` yaml
# GC Snapshot Schema Definition
# Based on UGAS Specification v1.0.0-draft.36 - Section 14.2. A state document: a runtime writes it, no author does

type: object
required:
- version
- ownerActorId
- attributeSets
- activeEffects
- grantedAbilities
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  kind:
    const: GCSnapshot
    description: Type of this document (GCSnapshot); optional when $schema names it, and decides when both are present
  version:
    type: integer
    description: Monotonic snapshot version for forward-compatibility checks. A version the runtime does
      not read refuses the load (unsupported-version, §14.4.1)
  ownerActorId:
    type: string
    description: 'Reference to the snapshotted GC: in a world save, its instanceId (§14.6)'
  captureTimestamp:
    type: number
    description: 'Title-defined clock reading at capture, when the title keeps one. Not a duration and
      not tick time: only the reference point for §14.5'
  attributeSets:
    type: array
    description: Base Values, one entry per registered AttributeSet
    items:
      type: object
      required:
      - name
      - attributes
      additionalProperties: false
      properties:
        name:
          type: string
          description: AttributeSet name (§6)
        attributes:
          type: array
          description: One entry per attribute registered in the set
          items:
            type: object
            required:
            - name
            - baseValue
            additionalProperties: false
            properties:
              name:
                type: string
                description: Attribute name, unique within its set
              baseValue:
                type: number
                description: Authoritative Base Value at capture, restored verbatim (§14.4)
              currentValue:
                type: number
                description: Debug/validation copy of the Current Value at capture. Never restored (§14.4
                  step 6)
  activeEffects:
    type: array
    description: 'Every serialized effect instance: running instances in the order they became active,
      then waiting ones grouped by queue (§14.3); a running record after a waiting one is malformed (§14.4.1;
      not checked by the schema)'
    items:
      $ref: '#/$defs/ActiveEffectRecord'
  lastEffectHandle:
    type: string
    pattern: ^[1-9][0-9]*$
    description: 'The greatest effect handle the GC has issued. Absent: the greatest handle in activeEffects'
  lastGrantHandle:
    type: string
    pattern: ^[1-9][0-9]*$
    description: 'The greatest grant handle the GC has issued. Absent: the greatest grant handle in the
      snapshot. Not below any grant handle of the snapshot (§14.4.1; not checked by the schema)'
  grantedAbilities:
    type: array
    description: The grants no effect instance holds, in grant order (§8.1)
    items:
      type: object
      required:
      - abilityClass
      - level
      - handle
      additionalProperties: false
      properties:
        abilityClass:
          type: string
          description: Name of the ability definition
        level:
          type: integer
          minimum: 1
          description: Level of the grant (>= 1)
        inputId:
          type: string
          description: Input Action bound to the grant (§11.2), when it has one
        handle:
          type: string
          description: "Grant handle (§8.1), written like an effect handle: the decimal digits of a positive integer. Preserved across save and load. Unique within the snapshot, grantHandles entries included (§14.4.1; not checked by the schema)"
          pattern: ^[1-9][0-9]*$
  regions:
    type: array
    description: 'The regions the GC is a member of, in the order the regions are declared (§18.3). Absent:
      none. A region listed twice is malformed; a runtime checks it (§14.4.1).'
    items:
      type: object
      description: One region membership (§14.2)
      required:
      - region
      - appliedEffects
      additionalProperties: false
      properties:
        region:
          type: string
          description: Name of the region (§17.4)
        appliedEffects:
          type: array
          description: Handles of the instances the region applied to this GC that are still running or
            waiting, in the order it applied them
          items:
            type: string
            pattern: ^[1-9][0-9]*$
            description: An effect handle (§9.9), written as the decimal digits of a positive integer
  stream:
    $ref: '#/$defs/StreamState'
    description: 'The GC''s controller stream (§14.3.6). Absent: a restore of this snapshot alone leaves the controller stream as it is; in a world load the instance has the stream of its Seed with no word drawn (§14.6)'
$defs:
  ActiveEffectRecord:
    type: object
    description: One serialized effect instance (§14.3)
    required:
    - handle
    - effectClass
    - durationPolicy
    - level
    additionalProperties: false
    properties:
      handle:
        type: string
        pattern: ^[1-9][0-9]*$
        description: This instance's handle (§9.9), written as the decimal digits of a positive integer.
          Preserved across save and load. Unique within the snapshot (§14.4.1; not checked by the schema)
      effectClass:
        type: string
        description: Name of the GameplayEffect definition this instance was created from
      durationPolicy:
        type: string
        enum:
        - HasDuration
        - Infinite
        description: Duration policy of the originating effect. Instant effects leave no record
      level:
        type: integer
        minimum: 1
        description: 'Effect level at time of application: an integer >= 1 (§9.9)'
      instigatorGC:
        type: string
        description: 'Stable identity of the instance''s instigator. Absent: the instance has none; never
          read as self-applied (§14.3.2)'
      sourceAbility:
        type: string
        description: Name of the ability that applied this instance, whenever one did (§14.3.2)
      remainingDuration:
        type: number
        exclusiveMinimum: 0
        description: Remaining duration in tick-time units, greater than zero (§14.3.1). Present if and
          only if durationPolicy is HasDuration
      periodicState:
        type: object
        description: Periodic execution state (§14.3.3). Present if and only if the effect has a period
        required:
        - periodElapsed
        - executionCount
        additionalProperties: false
        properties:
          periodElapsed:
            type: number
            minimum: 0
            description: Tick time elapsed since the last periodic execution (or since application, before
              the first); 0 <= periodElapsed < period. 0 on a waiting record
          executionCount:
            type: integer
            minimum: 0
            description: 'Scheduled executions performed: n of §9.3 rule 1. The execution on application
              is not counted. 0 on a waiting record'
      executionPolicyState:
        type: object
        description: Execution policy state (§14.3.4). Present if and only if the effect's policy is RunInSequence
        required:
        - queueIndex
        additionalProperties: false
        properties:
          queueIndex:
            type: integer
            minimum: 0
            description: 0-based position in the RunInSequence queue of its instance key. 0 is the running
              instance; higher values are waiting, in order
      activationOrder:
        type: integer
        description: Rank among the running instances of the world, in the order they became active; only
          comparisons matter (§14.3.5). Never on a waiting record. In a snapshot, on every running record
          or on none (§14.4.1; not checked by the schema)
      capturedAttributes:
        type: object
        description: 'Attribute values captured at application (snapshot: true magnitudes, §9.4.2; OnApplication
          captures, §9.5), keyed by the side the magnitude or capture names, then by attribute name'
        additionalProperties: false
        properties:
          source:
            type: object
            additionalProperties: &id001
              type: number
            description: Captured values read from the source side, by attribute name
          target:
            type: object
            additionalProperties: *id001
            description: Captured values read from the target, by attribute name
      sourceLastValues:
        type: object
        additionalProperties: *id001
        description: 'Value of each Attribute the instance reads from an instigator that is another GC by a late Source read (live or execution-time Source magnitude, OnExecution Source capture), keyed by attribute name. Required, for every Attribute those reads read, on a record whose instigator is another GC; a load refuses a record that lacks one (§9.4.2, §14.3.2, §14.4.1). Absent on a record whose effect makes no late Source read; an empty object reads as absent'
      setByCallerMagnitudes:
        type: object
        additionalProperties: *id001
        description: SetByCaller magnitudes supplied at application time, keyed by data tag
      customMagnitudes:
        type: object
        propertyNames:
          pattern: ^(0|[1-9][0-9]*)$
        additionalProperties: *id001
        description: 'Kept value of each modifier whose magnitude is a CustomCalculation, evaluated once at application (§9.4.2), keyed by the modifier''s index in the effect''s modifiers list as decimal digits ("0" is the first). Required, for every such modifier, on a record whose effect has one; a load refuses a record that lacks one (§14.3.2, §14.4.1). Absent on a record whose effect has none; an empty object reads as absent'
      grantHandles:
        type: array
        minItems: 1
        description: "Handles of the grants this instance holds (§9.8): one for each entry of its effect's grantedAbilities that was granted, in declaration order, skipping the entries whose ability the runtime refused. Present if and only if the instance is running and holds at least one grant; a waiting record carries none. Each unique within the snapshot, grantedAbilities handles included (§14.4.1; not checked by the schema)"
        items:
          type: string
          pattern: ^[1-9][0-9]*$
      stream:
        $ref: '#/$defs/StreamState'
        description: The instance's effect stream (§14.3.6). Present if and only if the effect has executions
    allOf:
    - if:
        properties:
          durationPolicy:
            const: HasDuration
      then:
        required:
        - remainingDuration
      else:
        not:
          required:
          - remainingDuration
    - if:
        required:
        - executionPolicyState
        properties:
          executionPolicyState:
            properties:
              queueIndex:
                minimum: 1
      then:
        not:
          anyOf:
          - required:
            - activationOrder
          - required:
            - grantHandles
        properties:
          periodicState:
            properties:
              periodElapsed:
                const: 0
              executionCount:
                const: 0
          stream:
            properties:
              draws:
                const: 0
  StreamState:
    type: object
    description: One random stream, saved with its holder (§9.5.1, §14.3.6)
    required:
    - profile
    - state
    - increment
    - draws
    additionalProperties: false
    properties:
      profile:
        type: string
        description: 'RNG profile name (§9.5.1): ugas-pcg32-v1 for the reference profile'
      state:
        type: string
        pattern: ^(0|[1-9][0-9]*)$
        description: 'Generator state: unsigned 64-bit, as a canonical decimal string (no leading zero),
          never a JSON number. A value above 2^64-1 is malformed (§14.4.1); the schema does not check
          the bound'
      increment:
        type: string
        pattern: ^([1-9][0-9]*)?[13579]$
        description: 'Stream increment: unsigned 64-bit and odd, as a canonical decimal string (no leading
          zero), never a JSON number. A value above 2^64-1 is malformed (§14.4.1); the schema does not
          check the bound'
      draws:
        type: integer
        minimum: 0
        description: Raw words drawn so far. The two initialization steps are not counted
```

## World Save Schema Definition

``` yaml
# World Save Schema Definition
# Based on UGAS Specification v1.0.0-draft.36 - Section 14.6. A state document: a runtime writes it, no author does

type: object
required:
- version
- scene
- time
- instances
additionalProperties: false
properties:
  $schema:
    type: string
    description: Schema URL this document declares; ignored by runtimes
  kind:
    const: WorldSave
    description: Type of this document (WorldSave); optional when $schema names it, and decides when both are present
  version:
    type: integer
    description: Version of the save format, as in GCSnapshot
  contentVersion:
    type: string
    description: Title-defined name of the data the world was captured against. A runtime does not read
      it
  captureTimestamp:
    type: number
    description: 'Title-defined clock reading at capture (§14.5). Not tick time. A world capture given one writes it here and on every snapshot, the same value; a load does not compare them (§14.6)'
  scene:
    type: string
    description: 'Name of the scene the world was loaded from (§18.3). A world load gives the world the regions of this scene and no other (§14.6)'
  time:
    type: number
    minimum: 0
    description: The world's tick-time clock at capture (§9.2). Never negative.
  instances:
    type: array
    description: Every GC of the world, in creation order (§17.2)
    items:
      type: object
      required:
      - instanceId
      - snapshot
      dependencies:
        rotation:
        - position
      additionalProperties: false
      properties:
        instanceId:
          type: string
          description: 'The instance''s stable identity: the placement''s instanceId (§18.2), or the identity
            the title gave a spawned instance. Unique in the save (§14.4.1; not checked by the schema)'
        controller:
          type: string
          description: Name of the controller configuration. Required when the instance is not a placement
            of the scene
        team:
          type: string
          description: The instance's team (§17.2). Written when the instance is not a placement of the
            scene and has one
        position:
          type: array
          description: 'The instance''s anchor position as x, y, z (§17.1), when it has an anchor. Absent: the loaded instance has none; the placement''s position is not read (§14.6)'
          items:
            type: number
          minItems: 3
          maxItems: 3
        rotation:
          type: array
          description: 'The anchor''s orientation as a quaternion x, y, z, w; identity if absent, as for a placement (§18.2). Only with position (§14.4.1)'
          items:
            type: number
          minItems: 4
          maxItems: 4
        snapshot:
          description: The instance's state (§14.2). Its ownerActorId equals instanceId. Every running
            record carries an activationOrder (§14.3.5)
          allOf:
          - $ref: '#/$defs/GCSnapshot'
          - properties:
              activeEffects:
                items:
                  if:
                    required:
                    - executionPolicyState
                    properties:
                      executionPolicyState:
                        properties:
                          queueIndex:
                            minimum: 1
                  else:
                    required:
                    - activationOrder
  extensions:
    type: object
    description: Runtime-specific data, by runtime name. A loader ignores what it does not know
$defs:
  GCSnapshot:
    type: object
    required:
    - version
    - ownerActorId
    - attributeSets
    - activeEffects
    - grantedAbilities
    additionalProperties: false
    properties:
      $schema:
        type: string
        description: Schema URL this document declares; ignored by runtimes
      kind:
        const: GCSnapshot
        description: Type of this document (GCSnapshot); optional when $schema names it, and decides when both are present
      version:
        type: integer
        description: Monotonic snapshot version for forward-compatibility checks. A version the runtime
          does not read refuses the load (unsupported-version, §14.4.1)
      ownerActorId:
        type: string
        description: 'Reference to the snapshotted GC: in a world save, its instanceId (§14.6)'
      captureTimestamp:
        type: number
        description: 'Title-defined clock reading at capture, when the title keeps one. Not a duration
          and not tick time: only the reference point for §14.5'
      attributeSets:
        type: array
        description: Base Values, one entry per registered AttributeSet
        items:
          type: object
          required:
          - name
          - attributes
          additionalProperties: false
          properties:
            name:
              type: string
              description: AttributeSet name (§6)
            attributes:
              type: array
              description: One entry per attribute registered in the set
              items:
                type: object
                required:
                - name
                - baseValue
                additionalProperties: false
                properties:
                  name:
                    type: string
                    description: Attribute name, unique within its set
                  baseValue:
                    type: number
                    description: Authoritative Base Value at capture, restored verbatim (§14.4)
                  currentValue:
                    type: number
                    description: Debug/validation copy of the Current Value at capture. Never restored
                      (§14.4 step 6)
      activeEffects:
        type: array
        description: 'Every serialized effect instance: running instances in the order they became active,
          then waiting ones grouped by queue (§14.3); a running record after a waiting one is malformed
          (§14.4.1; not checked by the schema)'
        items:
          $ref: '#/$defs/ActiveEffectRecord'
      lastEffectHandle:
        type: string
        pattern: ^[1-9][0-9]*$
        description: 'The greatest effect handle the GC has issued. Absent: the greatest handle in activeEffects'
      lastGrantHandle:
        type: string
        pattern: ^[1-9][0-9]*$
        description: 'The greatest grant handle the GC has issued. Absent: the greatest grant handle in
          the snapshot. Not below any grant handle of the snapshot (§14.4.1; not checked by the schema)'
      grantedAbilities:
        type: array
        description: The grants no effect instance holds, in grant order (§8.1)
        items:
          type: object
          required:
          - abilityClass
          - level
          - handle
          additionalProperties: false
          properties:
            abilityClass:
              type: string
              description: Name of the ability definition
            level:
              type: integer
              minimum: 1
              description: Level of the grant (>= 1)
            inputId:
              type: string
              description: Input Action bound to the grant (§11.2), when it has one
            handle:
              type: string
              description: "Grant handle (§8.1), written like an effect handle: the decimal digits of a positive integer. Preserved across save and load. Unique within the snapshot, grantHandles entries included (§14.4.1; not checked by the schema)"
              pattern: ^[1-9][0-9]*$
      regions:
        type: array
        description: 'The regions the GC is a member of, in the order the regions are declared (§18.3).
          Absent: none. A region listed twice is malformed; a runtime checks it (§14.4.1).'
        items:
          type: object
          description: One region membership (§14.2)
          required:
          - region
          - appliedEffects
          additionalProperties: false
          properties:
            region:
              type: string
              description: Name of the region (§17.4)
            appliedEffects:
              type: array
              description: Handles of the instances the region applied to this GC that are still running
                or waiting, in the order it applied them
              items:
                type: string
                pattern: ^[1-9][0-9]*$
                description: An effect handle (§9.9), written as the decimal digits of a positive integer
      stream:
        $ref: '#/$defs/StreamState'
        description: 'The GC''s controller stream (§14.3.6). Absent: a restore of this snapshot alone leaves the controller stream as it is; in a world load the instance has the stream of its Seed with no word drawn (§14.6)'
  ActiveEffectRecord:
    type: object
    description: One serialized effect instance (§14.3)
    required:
    - handle
    - effectClass
    - durationPolicy
    - level
    additionalProperties: false
    properties:
      handle:
        type: string
        pattern: ^[1-9][0-9]*$
        description: This instance's handle (§9.9), written as the decimal digits of a positive integer.
          Preserved across save and load. Unique within the snapshot (§14.4.1; not checked by the schema)
      effectClass:
        type: string
        description: Name of the GameplayEffect definition this instance was created from
      durationPolicy:
        type: string
        enum:
        - HasDuration
        - Infinite
        description: Duration policy of the originating effect. Instant effects leave no record
      level:
        type: integer
        minimum: 1
        description: 'Effect level at time of application: an integer >= 1 (§9.9)'
      instigatorGC:
        type: string
        description: 'Stable identity of the instance''s instigator. Absent: the instance has none; never
          read as self-applied (§14.3.2)'
      sourceAbility:
        type: string
        description: Name of the ability that applied this instance, whenever one did (§14.3.2)
      remainingDuration:
        type: number
        exclusiveMinimum: 0
        description: Remaining duration in tick-time units, greater than zero (§14.3.1). Present if and
          only if durationPolicy is HasDuration
      periodicState:
        type: object
        description: Periodic execution state (§14.3.3). Present if and only if the effect has a period
        required:
        - periodElapsed
        - executionCount
        additionalProperties: false
        properties:
          periodElapsed:
            type: number
            minimum: 0
            description: Tick time elapsed since the last periodic execution (or since application, before
              the first); 0 <= periodElapsed < period. 0 on a waiting record
          executionCount:
            type: integer
            minimum: 0
            description: 'Scheduled executions performed: n of §9.3 rule 1. The execution on application
              is not counted. 0 on a waiting record'
      executionPolicyState:
        type: object
        description: Execution policy state (§14.3.4). Present if and only if the effect's policy is RunInSequence
        required:
        - queueIndex
        additionalProperties: false
        properties:
          queueIndex:
            type: integer
            minimum: 0
            description: 0-based position in the RunInSequence queue of its instance key. 0 is the running
              instance; higher values are waiting, in order
      activationOrder:
        type: integer
        description: Rank among the running instances of the world, in the order they became active; only
          comparisons matter (§14.3.5). Never on a waiting record. In a snapshot, on every running record
          or on none (§14.4.1; not checked by the schema)
      capturedAttributes:
        type: object
        description: 'Attribute values captured at application (snapshot: true magnitudes, §9.4.2; OnApplication
          captures, §9.5), keyed by the side the magnitude or capture names, then by attribute name'
        additionalProperties: false
        properties:
          source:
            type: object
            additionalProperties: &id001
              type: number
            description: Captured values read from the source side, by attribute name
          target:
            type: object
            additionalProperties: *id001
            description: Captured values read from the target, by attribute name
      sourceLastValues:
        type: object
        additionalProperties: *id001
        description: 'Value of each Attribute the instance reads from an instigator that is another GC by a late Source read (live or execution-time Source magnitude, OnExecution Source capture), keyed by attribute name. Required, for every Attribute those reads read, on a record whose instigator is another GC; a load refuses a record that lacks one (§9.4.2, §14.3.2, §14.4.1). Absent on a record whose effect makes no late Source read; an empty object reads as absent'
      setByCallerMagnitudes:
        type: object
        additionalProperties: *id001
        description: SetByCaller magnitudes supplied at application time, keyed by data tag
      customMagnitudes:
        type: object
        propertyNames:
          pattern: ^(0|[1-9][0-9]*)$
        additionalProperties: *id001
        description: 'Kept value of each modifier whose magnitude is a CustomCalculation, evaluated once at application (§9.4.2), keyed by the modifier''s index in the effect''s modifiers list as decimal digits ("0" is the first). Required, for every such modifier, on a record whose effect has one; a load refuses a record that lacks one (§14.3.2, §14.4.1). Absent on a record whose effect has none; an empty object reads as absent'
      grantHandles:
        type: array
        minItems: 1
        description: "Handles of the grants this instance holds (§9.8): one for each entry of its effect's grantedAbilities that was granted, in declaration order, skipping the entries whose ability the runtime refused. Present if and only if the instance is running and holds at least one grant; a waiting record carries none. Each unique within the snapshot, grantedAbilities handles included (§14.4.1; not checked by the schema)"
        items:
          type: string
          pattern: ^[1-9][0-9]*$
      stream:
        $ref: '#/$defs/StreamState'
        description: The instance's effect stream (§14.3.6). Present if and only if the effect has executions
    allOf:
    - if:
        properties:
          durationPolicy:
            const: HasDuration
      then:
        required:
        - remainingDuration
      else:
        not:
          required:
          - remainingDuration
    - if:
        required:
        - executionPolicyState
        properties:
          executionPolicyState:
            properties:
              queueIndex:
                minimum: 1
      then:
        not:
          anyOf:
          - required:
            - activationOrder
          - required:
            - grantHandles
        properties:
          periodicState:
            properties:
              periodElapsed:
                const: 0
              executionCount:
                const: 0
          stream:
            properties:
              draws:
                const: 0
  StreamState:
    type: object
    description: One random stream, saved with its holder (§9.5.1, §14.3.6)
    required:
    - profile
    - state
    - increment
    - draws
    additionalProperties: false
    properties:
      profile:
        type: string
        description: 'RNG profile name (§9.5.1): ugas-pcg32-v1 for the reference profile'
      state:
        type: string
        pattern: ^(0|[1-9][0-9]*)$
        description: 'Generator state: unsigned 64-bit, as a canonical decimal string (no leading zero),
          never a JSON number. A value above 2^64-1 is malformed (§14.4.1); the schema does not check
          the bound'
      increment:
        type: string
        pattern: ^([1-9][0-9]*)?[13579]$
        description: 'Stream increment: unsigned 64-bit and odd, as a canonical decimal string (no leading
          zero), never a JSON number. A value above 2^64-1 is malformed (§14.4.1); the schema does not
          check the bound'
      draws:
        type: integer
        minimum: 0
        description: Raw words drawn so far. The two initialization steps are not counted
```
