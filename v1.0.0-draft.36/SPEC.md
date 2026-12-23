# Preamble

Copyright 2026 Mickael Bonfill

This Specification is released under the [MIT License](https://opensource.org/licenses/MIT). Permission is hereby granted, free of charge, to any person obtaining a copy of this Specification and associated documentation files, to deal in the Specification without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Specification, and to permit persons to whom the Specification is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Specification.

The author makes no, and expressly disclaims any, representations or warranties, express or implied, regarding this Specification, including, without limitation: merchantability, fitness for a particular purpose, non-infringement of any intellectual property, correctness, accuracy, completeness, timeliness, and reliability. Under no circumstances will the author or contributors be liable for any damages, whether direct, indirect, special or consequential damages for lost revenues, lost profits, or otherwise, arising from or in connection with this Specification or the use or other dealings in this Specification.

All product names, game titles, engine names, and company names mentioned in this Specification are trademarks or registered trademarks of their respective owners. They are used for identification and illustration only. Their use does not imply any affiliation with, sponsorship by, or endorsement from their owners. This Specification is an independent work and is not affiliated with any of the companies named in it.

Some parts of this Specification are purely informative and so are EXCLUDED from the normative scope of this Specification. The [1.3 Document Conventions](#introduction-conventions) section of the [1. Introduction](#introduction) defines how these parts of the Specification are identified.

Where this Specification uses technical terminology, defined in the [Glossary](#glossary) or otherwise, that refers to enabling technologies not expressly set forth in this Specification, those enabling technologies are EXCLUDED from the normative scope of this Specification.

Where this Specification identifies specific sections of external references, only those specifically identified sections define normative functionality.

The full text of the MIT License can be found in the [LICENSE](https://github.com/jbltx/ugas/blob/main/LICENSE) file at the root of the repository.

# Part I: Foundations

## 1. Introduction

### 1.1 Purpose and Scope

The Universal Gameplay Ability System (UGAS) is an open, engine-agnostic specification designed to standardize gameplay logic across game engines and runtime environments. This specification defines the architecture, data structures, and behavioral contracts required to implement a consistent ability system that can be deployed on any game engine or custom runtime, including Unreal Engine, Unity, and Godot.

The scope of this specification includes:

- Numeric gameplay state representation (Attributes)

- Semantic state labeling (Gameplay Tags)

- Action definition and execution (Gameplay Abilities)

- State mutation mechanisms (Gameplay Effects)

- Asynchronous execution patterns (Ability Tasks)

- Input integration: actions, action sets, mappings and modifiers (§11)

- Client feedback systems (Gameplay Cues)

- Network synchronization protocols

- State persistence: snapshot and restoration of a Gameplay Controller (§14)

- World and spatial model: positions, range, areas, regions and perception (§17)

- Scene composition: placements, spawn points and regions (§18)

This specification does NOT define:

- Rendering or audio implementation details

- Physics engine integration specifics

- Platform-specific memory management

- User interface implementation

### 1.2 Design Philosophy

The UGAS specification is founded on three core principles:

*Decoupled Gameplay Logic*

Traditional gameplay programming relies on imperative state changes within character classes, leading to tightly coupled code where a single modification to a health variable must manually notify UI elements, sound systems, and networking layers. UGAS shifts this paradigm toward a reactive, data-driven architecture where the Actor is merely an avatar—a spatial representation—while the Gameplay Controller (GC) serves as the authoritative state container.

*Reactive, Data-Driven Architecture*

All state changes flow through a single mutation layer (Gameplay Effects), ensuring that every modification to the game state is tracked, predicted, and synchronized. This approach eliminates expensive per-frame polling of UI elements or AI state machines in favor of event-driven notifications.

*Cross-Platform Interoperability*

By defining gameplay rules as deterministic, replicable operations on abstract data structures, UGAS enables a unified framework that can be implemented across diverse execution environments. A GC can exist as a C++ component in Unreal Engine, a Data-Oriented Technology Stack (DOTS) entity in Unity, or a scripted component in Godot.

### 1.3 Document Conventions

#### Notation

This specification uses the following notational conventions:

- *Mathematical Notation*: Standard mathematical symbols for summation (Σ), product (Π), and set operations (∈, ⊆, ∩, ∪)

- *Pseudocode*: Language-agnostic pseudocode for algorithm descriptions

- *Interface Definitions*: Abstract interface declarations using TypeScript-like syntax

#### Requirement Levels

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in RFC 2119.

| Keyword | Meaning |
|----|----|
| MUST / REQUIRED / SHALL | Absolute requirement of the specification |
| MUST NOT / SHALL NOT | Absolute prohibition |
| SHOULD / RECOMMENDED | Valid reasons may exist to ignore, but implications must be understood |
| SHOULD NOT / NOT RECOMMENDED | Valid reasons may exist to implement, but implications must be understood |
| MAY / OPTIONAL | Truly optional; interoperability must be ensured |

#### Data Formats

UGAS entities are authored as JSON or YAML and validated against the JSON Schemas in `schemas/`. Names of document properties are lowerCamelCase (`durationPolicy`, `grantedTags`); enum values, tag segments, attribute names and entity names are PascalCase (`HasDuration`, `State.Stunned`, `Health`, `GE_Burn`), with one exception: a modifier’s operation MAY be written with its first letter in lower case (§9.4); names of runtime state and operations in pseudo-code are PascalCase and are not part of the data format. Tools read YAML under either YAML 1.1 or YAML 1.2, and the two versions read some plain (unquoted) scalars differently without any error. A UGAS YAML document MUST therefore read the same under YAML 1.1 and the YAML 1.2 core schema. A plain scalar, as a value or as a key, MUST NOT be one of these:

- a YAML 1.1 boolean word that YAML 1.2 reads as a string: `yes`, `no`, `on`, `off`, `y`, `n`, in any case (`Y` is `true` in some 1.1 parsers, which is why curve points are `{in, out}`, see §9.4.2);

- an integer with a leading zero (`010` is 8 in 1.1 and 10 in 1.2) or with an underscore (`1_0`), or a sexagesimal number (`1:30`);

- a binary (`0b1`), octal (`0o17`) or signed hexadecimal (`-0x1F`) integer;

- a float whose exponent has no sign (`1e3`) or that starts with a sign and a dot (`+.5`);

- a date or timestamp (`2001-12-14`);

- `=`, or a merge key `<<`.

A string that looks like one of these is written in quotes (`'010'`, `"yes"`). Plain decimal integers, decimal floats, `0x` hexadecimal, `true`/`false`, `null`/`~`, `.inf` and `.nan` read the same in both versions. JSON documents are unaffected. `scripts/check_yaml_portability.py` checks a YAML document against this rule.

#### Document Type

Each document names its type with the root property `kind`, whose value is fixed per type: `AttributeSet` (`attribute_set`), `TagRegistry` (`gameplay_tag`), `GameplayEffect` (`gameplay_effect`), `GameplayAbility` (`gameplay_ability`), `GameplayController` (`gameplay_controller`), `Curve` (`curve`), `Scene` (`scene`), `InputAction` (`input_action`), `InputActionSet` (`input_action_set`), `InputMapping` (`input_mapping`), `InputModifier` (`input_modifier`), `GCSnapshot` (`gc_snapshot`) and `WorldSave` (`world_save`). Three types also take a short value: `Effect` is `GameplayEffect`, `Ability` is `GameplayAbility` and `Controller` is `GameplayController`; a short value is the same document as the long one, so a runtime MUST read them alike. No other type has one. `kind` is optional. When it is present, it decides the type. A document with no `kind` is typed by its `$schema`, the URL of its schema. A runtime does not validate a document against the URL in `$schema`. When a document has both, the document is read as its `kind`; when its `$schema` is not the canonical URL of that `` kind’s schema (`https://ugas.jbltx.com/<version>/schemas/<type>.json ``, any version), because it names another type or is not a canonical URL at all, a tool SHOULD report the mismatch as a note and MUST NOT refuse the document for it. A `kind` that is no known type, or that names another type than the one the document’s place expects, is refused, even with a valid `$schema`; a standalone file has no such place, so its `kind` is its type. A document embedded in another (a configuration in a scenario’s world, a snapshot in a world save) is read as the type its place expects; a file that has neither `kind` nor `$schema` is refused. `$schema` is what pins the spec version of a file; a file typed only by `kind` pins none.

An Attribute Set, a Gameplay Effect, a Gameplay Ability and a Gameplay Controller MAY write `description` at their root: it is the short form of `metadata.description`, and a document does not write both. It is the same document as that long form, so a runtime MUST read them alike. A tag registry MAY write a `name` and a `description` (§7.6). Other types take no root `description`.

A document whose root has a `name` MAY write `id` in its place: `id` is another spelling of the root `name`, with the same rules, and a document does not write both. It is the same document, so a runtime MUST read them alike. Only the root takes `id`: the entries inside a document do not take `id`.

### 1.4 Normative References

- RFC 2119: Key words for use in RFCs to Indicate Requirement Levels

- IEEE 754: Standard for Floating-Point Arithmetic

- JSON Schema: Draft-07 (the dialect the published UGAS schemas declare in their `$schema`)

- YAML 1.2 Specification, and YAML 1.1 for the portable subset in §1.3

## 2. Terminology

This section provides formal definitions for terms used throughout this specification.

Actor  
An entity within the game world that can possess a Gameplay Controller. Actors MAY have spatial representation, AI behavior, or player control.

Avatar  
The world representation (visual, physical) associated with a Gameplay Controller. The Avatar is the entity that exists in game space and interacts with the physics and rendering systems.

Owner  
The logical owner of a Gameplay Controller. The Owner is responsible for the persistence and lifecycle of the GC. In networked games, the Owner typically corresponds to the authoritative controller of the entity.

Attribute  
A named, typed value representing a quantitative aspect of an Actor’s state. Attributes implement the dual-value pattern with Base Value and Current Value.

AttributeSet  
A logical container that groups related Attributes. AttributeSets provide modular composition of Actor capabilities.

Modifier  
A temporary or permanent adjustment to an Attribute’s value. Modifiers define an operation (Add, AddPost, Multiply, Override) and a magnitude.

Tag  
A hierarchical, unique identifier serving as a conceptual label for Actors, Abilities, and Effects. Tags use dot-notation (e.g., `State.Debuff.Stunned.Magic`).

TagContainer  
A collection of Tags associated with an entity. TagContainers support efficient query operations.

TagQuery  
A predicate expression evaluated against a TagContainer to determine matches.

Ability  
A self-contained unit of logic defining an action an Actor can perform. Abilities are asynchronous, stateful objects with defined lifecycles.

AbilitySpec  
Instance data for a granted Ability, including level, input binding, and runtime parameters.

AbilityTask  
An asynchronous operation within an Ability that pauses execution until a specific trigger condition is met.

Effect  
The mechanism by which Attributes and Tags are modified. Effects are the ONLY authorized mechanism for mutating gameplay state.

EffectSpec  
Lightweight application data for applying an Effect, containing magnitude, level, and context information.

EffectContext  
Runtime context for Effect application, including source Actor, target Actor, hit location, and causal chain information.

Cue  
A client-side feedback element (VFX, SFX, camera effects) triggered by Tags or Effects. Cues are purely cosmetic and do not affect gameplay logic.

CueManager  
Client-side system responsible for instantiating and managing Cue resources.

GC (Gameplay Controller)  
The central component managing an Actor’s Attributes, Tags, Abilities, and Effects. The GC is the authoritative state container for gameplay logic.

## 3. Architectural Overview

### 3.1 Four-Pillar Model

The UGAS architecture is predicated on the interaction between four distinct pillars:

``` mermaid
flowchart TB
    accTitle: The four UGAS pillars
    accDescr: Inside the Gameplay Controller, the data, semantic, and logic layers connect to the mutation layer.
    subgraph GC[Gameplay Controller]
        Data["Data layer<br/>Attributes<br/>Attribute Sets"]
        Semantic["Semantic layer<br/>Gameplay Tags<br/>Tag Containers"]
        Logic["Logic layer<br/>Gameplay Abilities<br/>Ability Tasks"]
        Mutation["Mutation layer<br/>Gameplay Effects<br/>Modifiers<br/>Execution Calcs"]
        Data --> Mutation
        Semantic --> Mutation
        Logic --> Mutation
    end
```

Data Layer (Attributes)  
Numeric state representation. Attributes store quantitative values such as Health, Mana, Strength, and Speed. All numeric gameplay state MUST be represented through Attributes.

Semantic Layer (Tags)  
Qualitative state representation. Tags describe "what kind" or "in what state" an Actor exists. Tags enable logic gating, ability requirements, and state queries without coupling to specific implementations.

Logic Layer (Abilities)  
Behavioral definitions. Abilities encapsulate the asynchronous, stateful logic of actions Actors can perform. Abilities coordinate with Tasks for complex, multi-stage execution.

Mutation Layer (Effects)  
State change mechanism. Effects are the ONLY authorized mechanism for modifying Attributes or Tags. This restriction ensures all state changes are tracked, predicted, and synchronized. Ability implementations MUST NOT call `Tags.AddTag()`, `Tags.RemoveTag()`, or any equivalent direct tag mutation API. All tag state changes MUST flow through a `GameplayEffect` applied via the GC’s effect application pipeline. This is a deliberate departure from UE4 GAS (which permits "loose tags") and is the property that makes replication of tag state tractable. The declarative tag fields outside Effects — an ability’s `activationOwnedTags` (§8.1), a controller’s `ownedTags` (§4.3) and a scene placement’s `startupTags` (§18.2), and a region’s `grantedTags` (§17.4) — are not exceptions: each is defined as a runtime-generated `Infinite` Effect (§9.7), so every tag a GC owns is held by an active Effect.

### 3.2 Component Relationships

``` mermaid
flowchart TB
    accTitle: UGAS component relationships
    accDescr: The owner owns the Gameplay Controller and the avatar possesses it. The controller contains attribute sets, ability specs, a tag container, and active effects. Abilities use tasks and effects carry modifiers.
    Avatar["Actor (Avatar)"] -->|possesses| GC[Gameplay Controller]
    Owner[Owner Actor] ---|owns| GC
    GC ---|contains| Attributes[Attribute Sets]
    GC --> Abilities["Abilities (Specs)"]
    GC --> Tags["Tags (Container)"]
    GC --> Effects["Effects (Active)"]
    Abilities --> Tasks
    Effects --> Modifiers
```

### 3.3 Execution Model

The UGAS execution model follows a deterministic sequence for processing gameplay logic:

1.  *Input Processing*: Hardware inputs are mapped to Input Actions, which trigger Ability activation attempts.

2.  *Ability Activation*: The GC validates activation requirements (Tags, Costs, Cooldowns) before committing the Ability.

3.  *Effect Application*: Abilities apply Effects to Targets. Effects create Modifiers on Attributes and grant/remove Tags.

4.  *Attribute Recalculation*: Affected Attributes recalculate their Current Values based on active Modifiers.

5.  *Event Dispatch*: OnAttributeChanged events propagate to registered observers.

6.  *Cue Triggering*: Tag changes trigger appropriate Gameplay Cues on clients.

7.  *Replication*: State changes are replicated to networked clients according to the configured replication mode.

### 3.4 Threading Considerations

Implementations SHOULD consider the following threading guidelines:

- *Main Thread*: Ability activation, Effect application, and Attribute modification SHOULD occur on the main game thread to ensure deterministic ordering.

- *Async Tasks*: AbilityTasks MAY spawn background work but MUST return results to the main thread for state modification.

- *Replication*: Network replication MAY occur on dedicated networking threads but MUST synchronize with the main thread for state application.

- *Cues*: Gameplay Cue instantiation MAY occur on rendering threads but MUST NOT modify gameplay state.

# Part II: Core Components

## 4. Gameplay Controller (GC)

### 4.1 Responsibilities

The Gameplay Controller is the central hub for all gameplay ability logic. A GC implementation MUST:

1.  Maintain collections of granted Abilities, active Effects, and owned Tags

2.  Manage one or more AttributeSets

3.  Process Ability activation requests

4.  Apply and remove Gameplay Effects

5.  Dispatch events for state changes

6.  Support network replication (if applicable)

### 4.2 Ownership Model

The GC implements a dual-actor ownership model:

Owner Actor  
The logical owner of the GC. The Owner is responsible for:

- GC lifecycle management

- Network authority

- Persistence across possession changes

Avatar Actor  
The world representation associated with the GC. The Avatar provides:

- Spatial position for targeting

- Animation and physics integration

- Visual representation

#### Same-Actor Configuration

For simple entities (AI-controlled enemies, destructible objects), the Owner and Avatar MAY be the same Actor:

``` mermaid
flowchart TB
    accTitle: Shared owner and avatar
    accDescr: An AI enemy contains a Gameplay Controller whose owner and avatar both reference that same enemy.
    subgraph Enemy[AI Enemy]
        GC["Gameplay Controller<br/>Owner: this<br/>Avatar: this"]
    end
```

#### Split-Actor Configuration

For player-controlled characters in networked games, the Owner and Avatar SHOULD be separate to ensure GC persistence across respawns:

``` mermaid
flowchart LR
    accTitle: Separate owner and avatar
    accDescr: The Player State persists for the entire session and owns the Gameplay Controller. Its avatar reference points to the Player Character, which is destroyed on death.
    subgraph Owner[Player State]
        GC["Gameplay Controller<br/>Owner: this<br/>Persists entire session"]
    end
    GC -->|Avatar reference| Avatar["Player Character<br/>(destroyed on death)"]
```

#### Identity

A GC that a document or a message names has an *identity*: a non-empty string, given when the GC is created. For a scene placement it is the `instanceId` (§18.2); for a GC created by code it is the identity that code gives. It is what `ownerActorId`, `instanceId` and `instigatorGC` hold in a save (§14) and what `GCIdentity` is on the wire (§13.8.1).

1.  Among the GCs that exist in one world, an identity names at most one.

2.  An identity is not the GC. When a GC is destroyed (§4.3) its identity is free. A GC created later with it, by a respawn, a chunk loaded again (§18.5) or a world load (§14.6), is another GC.

3.  State refers to the GC. An instigator (§9.9), a supplied target (§10.8), the source of a live magnitude (§9.4.2) and the GC a player controls (§11.9) each refer to one GC. When that GC no longer exists they refer to none, and they are never linked to a later GC of the same identity.

4.  A document refers to the identity. A save, and a State sent by the authority, name another GC by its identity. The name is resolved when the document is loaded, against the GCs that exist then (§14.3.2, §13.8.6).

5.  An identity is not an order. The order of the GCs of a world is their creation order (§17.2).

### 4.3 Lifecycle

#### Initialization Sequence

1.  GC is instantiated on Owner Actor

2.  AttributeSets are registered with GC

3.  Owner and Avatar references are set

4.  Initial Abilities are granted

5.  The configuration’s `ownedTags`, if any, are granted through one runtime-generated `Infinite` Effect (§9.7) that lasts for the GC’s lifetime

6.  Initial Effects are applied

7.  Replication is configured (if networked)

A GC has its anchor, when it has one, its team and its place in creation order (§17.2) before step 6.

A grant the runtime refuses at step 4 — an ability with an extension task the runtime does not implement (§10.7), or with a cost or cooldown effect that §8.3 does not allow (the wrong duration policy, or an `area`) — does not stop the initialisation. The GC is created without that ability, the runtime reports the ability and the reason, and an attempt to activate it fails the Granted check (§8.3 check 1). Everything that does not involve the ability behaves as if the configuration had not listed it. The same holds for a grant made later with `GrantAbility`: it returns an invalid handle and changes nothing.

`ownedTags` in a controller configuration therefore means "tags this GC always has". They are re-created from the configuration every time the GC is initialised and are never part of a saved snapshot (§14).

#### Possession Handling

When Avatar possession changes:

1.  Previous Avatar reference is cleared

2.  Active Effects targeting Avatar location are re-evaluated. An `area` is not queried again: it is read only when its effect is applied (§17.3 rule 2)

3.  New Avatar reference is set

4.  Avatar-dependent Abilities are re-validated

#### Destruction Cleanup

Destroying a GC is a call the title makes (§8.6 case 4, §15.5). A destruction is carried out between operations (§14.2), like a capture. Requested while an operation is open, inside a task, an end handler, a calculation, or an event or cue handler, it is carried out when the outermost open operation completes: the call from outside, or the wait with what it leads to, the periodic execution or the expiry being processed. It comes before the next event of the instant (§9.3 rule 4, §10.7 rule 8). Until then the GC is unchanged. Several requests are carried out in the order they were made. While queued requests are being carried out, a request is queued as inside an operation: it takes its place after them. A request for a GC that is destroyed, or whose destruction is requested or under way, does nothing.

The request is the call made on the runtime. A host that tears down its own object for a GC (an engine object destroyed at the end of a frame) does not make the request by that: a teardown of a GC already destroyed does nothing, and a teardown of a GC not yet destroyed is a request made at that moment. A title that wants the destruction before the next event of the instant makes the call itself.

A call of the runtime that destroys several GCs, such as a scene unload (§18.3), carries the destructions out in creation order (§17.2), one whole cleanup after another. Such a call is one request: made while an operation is open, it takes one place in the order of the requests, and no other request is carried out between two of its cleanups. When a host tears down several GCs at once without such a call, each teardown is a request at the moment the runtime learns of it, and the order of that batch is the host’s; a runtime that can see the batch as one SHOULD carry it out in creation order.

From the start of the cleanup the GC accepts nothing: an application to it fails (§9.1), a grant is refused, an activation fails, no task selects it (§10.8), and no area application returns it as a target (§17.3). An area application made to it is not an application to it: it is made at a supplied `WorldOrigin`, or at its anchor while it has one (§17.3 rule 4). The cleanup is, in this order:

1.  Every active attempt is cancelled and every pending attempt is retired, in attempt order (§8.6, §8.8.1). Cleanup tasks and end handlers run (§8.6).

2.  Every reference another GC holds to it ends. An effect instance it instigated on another GC, running or waiting, has no instigator from now on (§9.9), and every late `Source` read of such an instance keeps, for each Attribute of this GC it reads, the Current Value it has now (§9.4.2). A supplied target that is this GC no longer exists (§10.8). This reaches every GC that holds such a reference, in the world or outside it (§14.6).

3.  Every effect instance on it is removed, as instances removed together (§9.6): the waiting ones first, then the running ones in the order they became active, then the generated ones (§9.7). The generated ones have no rank a save could keep (§14.2), so their order is fixed: the `grantedTags` effect of each region the GC is a member of, in the order the regions are declared (§17.4), then its placement’s `startupTags` effect, then its configuration’s `ownedTags` effect. No `activationOwnedTags` effect is left: step 1 removed it with each cancelled attempt (§8.6), and a pending attempt has none (§8.8.5). Each is an ordinary removal, with its events and cue notifications (§9.8 rule 4).

4.  The grants that remain are removed, in grant order (§8.1).

5.  The GC leaves its world. It has no anchor and no place in creation order (§17.2). It is a member of no region, and no exit is processed (§17.4). The local player that controlled it controls no GC, as when title code takes its GC away (§11.9). Its identity is free (§4.2).

6.  The observers registered on it have received the events of steps 1 to 4, in order. No event is dispatched for it afterwards, and they are released.

7.  Network replication is terminated.

A destroyed GC no longer exists. It holds no effect, no grant and no tag, and its Attributes read as their Base Values with no modifier. Each call on it answers as on a GC that holds nothing: an activation fails the Granted check (§8.3), a removal removes nothing. Three calls would change it, and fail instead and change nothing: an application to it, or with it as instigator (§9.1); `GrantAbility`, which returns the invalid handle; a restore into it, which is refused (`unknown-reference`, §14.4.1). None of them is an error of the runtime.

### 4.4 Interface Specification

Implementations SHOULD provide an interface for GC discovery:

``` typescript
interface GameplayControllerProvider {
  /**
   * Returns the Gameplay Controller associated with this entity.
   * @returns The GC instance, or null if not available
   */
  GetGameplayController(): GameplayController | null;
}
```

Actors participating in the ability system MUST implement this interface or provide an equivalent discovery mechanism.

### 4.5 Public API

The following methods define the core GC interface:

#### Effect Context Creation

``` typescript
/**
 * Creates a new Effect Context for outgoing effects.
 * @returns A handle to the new context
 */
MakeEffectContext(): EffectContextHandle;
```

#### Effect Spec Creation

``` typescript
/**
 * Creates an Effect Spec for application.
 * @param effectClass - The Effect definition to instantiate
 * @param level - The level at which to apply the effect
 * @param context - The effect context handle
 * @returns A handle to the new spec
 */
MakeOutgoingSpec(
  effectClass: GameplayEffectClass,
  level: number,
  context: EffectContextHandle
): EffectSpecHandle;
```

#### Effect Application

``` typescript
/**
 * Applies an effect to this GC's owner.
 * @param spec - The effect spec to apply
 * @param predictionKey - Optional prediction key for client-side prediction
 * @returns Handle to the active effect, or invalid handle if application failed; always the
 *   invalid handle for an effect that declares an `area` (see below)
 */
ApplyGameplayEffectToSelf(
  spec: EffectSpecHandle,
  predictionKey?: PredictionKey
): ActiveEffectHandle;

/**
 * Applies an effect to a target GC.
 *
 * NETWORKED ENVIRONMENTS: A call originating on a client is speculative.
 * The server MUST validate instigator authority, ability ownership, target
 * reachability, and effect-class whitelist before executing the authoritative
 * application. See §13.7 for the full validation pipeline.
 *
 * @param target - The target GC
 * @param spec - The effect spec to apply
 * @param predictionKey - Optional prediction key for client-side prediction
 * @returns Handle to the active effect, or invalid handle if application failed; always the
 *   invalid handle for an effect that declares an `area` (see below)
 */
ApplyGameplayEffectToTarget(
  target: GameplayController,
  spec: EffectSpecHandle,
  predictionKey?: PredictionKey
): ActiveEffectHandle;
```

An effect that declares an `area` is applied by the same two calls, and each such call is an area application (§17.3): `ApplyGameplayEffectToSelf` makes it to this GC, `ApplyGameplayEffectToTarget` to `target`. An area application has no handle of its own, so both return the invalid handle for it, made or not made. Its result is what `ApplyGameplayEffectInArea` returns:

``` typescript
/** The result of an area application (§17.3). */
interface AreaApplicationResult {
  /** False when the area application was not made: it changed nothing, and Targets is empty. */
  Made: boolean;
  /** The targets, in the order of §17.3 rule 5, each with the handle its application returned. */
  Targets: { Target: GameplayController; Handle: ActiveEffectHandle }[];
}

/**
 * Makes the area application of an effect that declares an `area`, to `target`, and returns its
 * result. It is the same application as `ApplyGameplayEffectToTarget` makes for such an effect.
 * For an effect with no `area` it makes one ordinary application to `target`. Its result is
 * `Made: true` with that one target and the handle the application returned, the invalid handle
 * when it failed. When §9.1 says no application is made, the result is `Made: false` with no target.
 */
ApplyGameplayEffectInArea(
  target: GameplayController,
  spec: EffectSpecHandle,
  predictionKey?: PredictionKey
): AreaApplicationResult;
```

#### Effect Removal

``` typescript
/**
 * Removes one active (or queued) effect instance. Each instance has its
 * own handle (§9.6); to remove every instance of an effect, remove each
 * handle or use RemoveActiveEffectsByName.
 * @param handle - Handle to the effect instance
 * @returns True if removal succeeded
 */
RemoveActiveGameplayEffect(handle: ActiveEffectHandle): boolean;

/**
 * Removes every active and queued instance of the named effect on this GC.
 * @returns The number of instances removed
 */
RemoveActiveEffectsByName(effectName: string): number;

/**
 * Number of instances (running and queued) of the named effect on this GC (§9.6).
 */
GetEffectInstanceCount(effectName: string): number;
```

#### Ability Management

``` typescript
/**
 * Grants an ability to this GC.
 * @param abilityClass - The ability class to grant
 * @param level - Initial ability level
 * @param inputID - Optional input binding
 * @returns Handle to the granted ability spec
 */
GrantAbility(
  abilityClass: GameplayAbilityClass,
  level: number = 1,
  inputID?: InputID
): AbilitySpecHandle;

/**
 * Attempts to activate an ability.
 * @param handle - Handle to the ability spec
 * @param target - Optional target data the activation carries: the target of the
 *                 range check (§8.3) and the supplied target of its tasks (§10.8)
 * @returns True if activation succeeded
 */
TryActivateAbility(handle: AbilitySpecHandle, target?: GameplayController): boolean;

/**
 * Attempts to activate one grant of the named ability: its grants in grant order
 * (§8.1), stopping at the first that activates (§8.3).
 * @param abilityName - The ability's `name`
 * @param target - As for TryActivateAbility
 * @returns True if one grant activated
 */
TryActivateAbilityByName(abilityName: string, target?: GameplayController): boolean;

/**
 * Removes a grant. Its active attempts are cancelled and its pending attempts
 * retired first (§8.6 case 5, §8.8.1). A grant an effect instance holds is not
 * removed this way: the call returns false and changes nothing (§9.8).
 * @param handle - Handle to the ability spec
 * @returns True if the grant was removed; false for a handle the GC does not hold
 *   or a grant an effect instance holds
 */
RemoveAbility(handle: AbilitySpecHandle): boolean;

/**
 * The grants of this GC, in grant order (§8.1). Reading them changes nothing.
 */
GetGrantedAbilities(): AbilitySpec[];
```

### 4.6 Configuration

The schema `gameplay_controller` describes a GC *configuration*: `name`, `ownerActor`, `avatarActor`, `attributeSets` (set names and Base Values), `abilities` (`abilityClass`, `level`, `inputId`), `startupEffects` (the *startup effects*), `ownedTags`, `team`, `replicationMode` and `metadata`. It is what a GC is created from: what a genre pack ships and what a scene placement (§18.2) references by `name`.

`abilities` is the configuration’s key for the abilities it grants. Elsewhere the key is `grantedAbilities`: an effect grants abilities with `grantedAbilities` (§9), and a snapshot records the grants of a GC in `grantedAbilities` (§14).

A controller configuration holds no saved state: the state of a running GC is saved as a `gc_snapshot` document, and that of a world as a `world_save` document (§14).

`name` is required and identifies the configuration. A `startupEffects` entry names an `effectClass` and optionally a `level` (`1` when absent): the effect is applied at initialisation step 6, in listed order. A scene placement’s `startupEffects` take the same entries and are applied after these, once the placement’s `startupTags` are granted (§18.2, rule "Startup state order").

`ownerActor` is optional: a configuration without it is the same as one with `ownerActor: {}`. An `attributeSets`, `abilities` or `startupEffects` entry, a placement’s included, MAY be written as a string, the short form of an entry with only `name`, `abilityClass` or `effectClass`: `- GE_Regen` is `- effectClass: GE_Regen`. A short form is the same document as its long form, so a runtime MUST read them alike.

An `attributeSets` entry MAY write `set` in place of `name`: it is another spelling of the entry’s `name`, and an entry does not write both. It MAY write `initial` in place of `attributes`: a mapping from an Attribute name to a number, the short form of one `{name, baseValue}` per key, in the order written. `}` is `{name: Vitals, attributes: [{name: Health, baseValue: 100}]}`. An entry does not write both `initial` and `attributes`. A key of `initial` names an Attribute like a `name` of `attributes`, so it MAY be written `Set.Attribute` (§6.5).

`team` is the team every GC created from the configuration is on, unless a scene placement or the creating code names another (§17.2). It decides who is `Allied`, `Hostile` and `Neutral` to the GC in spatial queries, and it is never part of a save (§14).

`replicationMode: None` declares a GC that is never replicated — a server-only or single-player GC. The replication modes of §13.2 apply only to GCs that replicate; `None` is the absence of one.

## 5. Attributes

### 5.1 Attribute Data Structure

An Attribute MUST implement the following data structure:

``` typescript
struct Attribute {
  /** Permanent value, modified only by Instant effects and periodic executions */
  BaseValue: float;

  /** Dynamically calculated value including all active modifiers */
  CurrentValue: float;

  /** Collection of active modifiers affecting this attribute */
  Modifiers: ModifierStack;

  /** Static configuration for this attribute */
  Metadata: AttributeMetadata;
}

struct AttributeMetadata {
  /** Unique identifier for this attribute */
  Name: string;

  /** Attribute category */
  Category: AttributeCategory;

  /** Minimum allowed value (optional) */
  MinValue?: float | AttributeReference;

  /** Maximum allowed value (optional) */
  MaxValue?: float | AttributeReference;

  /** Replication configuration */
  ReplicationMode: AttributeReplicationMode;
}

enum AttributeCategory {
  /** Consumable values (Health, Mana, Stamina) */
  Resource,

  /** Derived statistics (Damage, Defense, Speed) */
  Statistic,

  /** Meta-attributes used for calculations only */
  Meta
}
```

### 5.2 Dual-Value Pattern

Every Attribute MUST implement the dual-value pattern consisting of Base Value and Current Value. This distinction is the primary mechanism for handling temporary modifications.

Base Value  
The permanent, persistent value of the Attribute. Base Values are modified ONLY by Instant effects and by the periodic executions of durational effects (§9.3), and represent permanent changes such as leveling, permanent upgrades, damage, or healing.

Current Value  
The dynamically calculated result of the Base Value plus all active temporary Modifiers. Current Values are ephemeral and automatically recalculated when Modifiers are added or removed.

| Component | Modification Source | Persistence |
|----|----|----|
| Base Value | Instant Effects and periodic executions (§9.3) | Persistent (saved) |
| Current Value | All Modifier types | Ephemeral (calculated) |

#### Instant Modifiers on the Base Value

An Instant effect applies each of its Modifiers **directly to the Base Value**, in authored order, according to the operation:

- `Add` / `AddPost` — add the (signed) magnitude to the Base Value.

- `Override` — set the Base Value to the magnitude.

- `Multiply` — multiply the Base Value by the magnitude, a factor as in the Current-Value pipeline (§5.3): a magnitude of `2` doubles the Base Value, `0.75` removes 25%. Channel grouping is a Current-Value concept and does not apply to a Base-Value write — each Instant `Multiply` scales the Base Value independently, in authored order.

One execution — an Instant application or one periodic execution (§9.3) — is one Base Value write, and a Base Value write is always three steps, in this order:

1.  **Re-clamp.** Clamp the stored Base Value of every Attribute the execution writes to its bounds as they resolve now (§5.4).

2.  **Operate.** Apply every operation of the execution, in order, with no clamp between two operations: the effect’s Modifiers in authored order, then the results of its Execution Calculations (§9.5).

3.  **Clamp.** Clamp each Attribute written to its bounds and store it.

Steps 1 and 3 clamp the Attributes in the order of their dependencies (§9.4.2): an Attribute is clamped after every Attribute written by the execution that it depends on, whether through a bound that references it (§5.4), through a live magnitude, or through a chain of these. Among Attributes that do not depend on one another, the order is that of their first write in step 2. So when `A` has `max: "B"`, `B` holds a live modifier backed by `C`, and one execution writes `A` then `C`, `C` is clamped before `A`. Step 1 matters when a bound has dropped since the Base Value was last written (§5.4). These per-operation rules are **total**: an implementation MUST NOT silently drop any operation (a `Multiply` on an Instant effect is a Base-Value scale, not a no-op). An Instant `Multiply` with magnitude `1` changes nothing, and one with magnitude `0` writes `0`.

Giving an Attribute the Base Value it starts with is **not** a write. That value — the Attribute’s `defaultBaseValue`, a Base Value set by a controller configuration (§4.2) or a scene placement (§18.2), or one restored from a snapshot (§14) — is stored as given, even when it lies outside the bounds. The Current Value reads clamped (§5.3), and the first write re-clamps (step 1). A `Health` that starts at `100` under a `MaxHealth` of `80` therefore reads `80`, and reads `100` once a startup effect raises `MaxHealth` by `20`: the result does not depend on whether bounds are examined before or after the startup effects are applied.

This applies only to **Instant** effects. A durational (Infinite / HasDuration) effect’s `Multiply` modifiers are Current-Value modifiers (§5.3) and are never written to the Base Value — including on the periodic ticks of a periodic durational effect, whose executions apply only `Add` / `AddPost` / `Override` to the Base Value (a periodic `Multiply`-to-base would double-count against the effect’s own Current-Value contribution and compound every tick). A percentage change that must be **permanent** is authored as an Instant `Multiply`; a percentage change that lasts **while an effect is active** is a durational `Multiply` in the Current-Value pipeline.

### 5.3 Modifier Pipeline

The Current Value calculation MUST follow a standardized pipeline to ensure mathematical consistency across implementations.

#### Formula

The Current Value $`V_{current}`$ is calculated as:

<div class="informalequation">

``` math
V_{current} = \max\left( V_{min},\ \min\left( V_{max},\ \left( V_{base} + \sum a_i \right) \times \prod_{c \in C} \left(1 + \sum_{k \in c} (f_k - 1)\right) + \sum b_l \right) \right)
```

</div>

Where: - $`V_{base}`$ = Base Value - $`a_i`$ = Pre-multiply flat additive modifiers (`Add` operations) - $`C`$ = the set of distinct Channel values among active `Multiply` modifiers; each modifier without a `channel` belongs to its own unique implicit singleton channel, whose factor is its magnitude - $`f_k`$ = magnitude of each `Multiply` modifier, a factor: `1.25` multiplies by 1.25 (+25%), `0.75` by 0.75 (a 25% penalty), `1` changes nothing. $`f_k - 1`$ is the modifier’s *bonus*: what it adds to, or takes from, a factor of 1 - $`b_l`$ = Post-multiply flat additive modifiers (`AddPost` operations; very rare) - $`V_{min}`$, $`V_{max}`$ = clamping constraints

Note that clamping is not mandatory; the simplified form is:

<div class="informalequation">

``` math
V_{current} = \left( V_{base} + \sum a_i \right) \times \prod_{c \in C} \left(1 + \sum_{k \in c} (f_k - 1)\right) + \sum b_l
```

</div>

#### Channel Aggregation

The channel product $`\prod_{c \in C}\!\left(1 + \sum_{k \in c} (f_k - 1)\right)`$ is how the "damage bucket" design is expressed at the pipeline level:

- *Same channel → bonuses ADD.* All `Multiply` modifiers sharing a `channel` value add their bonuses. The channel’s effective factor is `1 + sum of (magnitude − 1)`. Two modifiers of `1.20` in the same channel yield ×1.40, not ×1.44.

- *Different channels → factors MULTIPLY.* Each channel produces one effective factor; those factors are multiplied together. A ×1.40 channel and a ×1.30 channel yield ×1.82.

- *No channel → isolated singleton.* A `Multiply` modifier without a `channel` is in its own implicit channel, so its contribution is its magnitude — independent of all other modifiers. Two such modifiers of `1.20` yield ×1.44.

This is the primary tool for preventing linear power creep: bonuses from the same source category (e.g., "damage bonuses from gear") are additive within a channel, while bonuses from categorically different sources (e.g., "gear bonuses" vs. "legendary powers") are multiplicative across channels.

#### Order of Operations

The order of operations is CRITICAL for deterministic results:

1.  Sum all flat additive modifiers (`Add`): `flat = ΣAdd`

2.  Apply flat additions to Base Value: `value = Base + flat`

3.  Group `Multiply` modifiers by `channel`. For each channel, add the bonuses: `channel_factor = 1 + Σ(f_k − 1)`. A modifier without a `channel` is its own channel: `channel_factor = f_k`

4.  Multiply all channel factors together and apply: `value *= Π channel_factor`

5.  Add sum of all post-multiply flat additive modifiers (`AddPost`): `value += ΣAddPost`

6.  Apply `Override` modifiers (if any, replacing the result) — see conflict resolution below

7.  Apply clamping constraints

#### Override Conflict Resolution

When multiple active Override modifiers target the same Attribute simultaneously, implementations MUST resolve the conflict deterministically using the following ordered rules:

1.  *Priority wins*: The Override modifier from the `GameplayEffect` with the highest `priority` value replaces the result. Lower-priority Overrides are ignored for that Attribute.

2.  *Last-applied wins on tie*: If two or more competing Override modifiers share the same `priority`, the one from the most recently applied effect wins (LIFO order, determined by application timestamp). An instance that waited in a `RunInSequence` queue counts from when it started running (§9.6).

`priority` defaults to `0`. Effects intended to be overrideable by other effects should use lower priority values (e.g. `-10`); effects that must always dominate should use higher values (e.g. `100`).

> *Example:* A "Freeze" effect sets `MoveSpeed` Override to `0` at Priority `10`. A "Slow\` effect also sets an Override to `50` at Priority `5`. The Freeze wins because `10 > 5`. If a "Root" effect then sets an Override to `0` at Priority `10`, it ties with Freeze — the more recently applied effect’s Override is used, but the end result is identical.

#### Example Calculation

Given: - Base Value: 100 - `Add` Modifier 1: +20 - `Add` Modifier 2: +10 - `Multiply` Modifier 1: 1.10, `channel: "Gear"` - `Multiply` Modifier 2: 1.15, `channel: "Gear"` - `Multiply` Modifier 3: 1.50, `channel: "Legendary"` - `Multiply` Modifier 4: 2.00, no `channel` (implicit singleton) - No `AddPost`, no `Override`

Calculation:

    Step 1:   flat = 20 + 10 = 30
    Step 2:   value = 100 + 30 = 130
    Step 3:   channels → "Gear" = 1 + (1.10 − 1) + (1.15 − 1) = 1.25
                         "Legendary" = 1.50
                         <singleton> = 2.00
    Step 4:   value = 130 × 1.25 × 1.50 × 2.00 = 487.5
    Step 5:   value += 0  (no AddPost)
    Step 6:   no Override
    Step 7:   clamp to the attribute's bounds

Current Value = 487.5

Note that the two `Gear` modifiers **add** their bonuses into a single ×1.25 factor rather than compounding as `1.10 × 1.15`, while the separate channels multiply — this is the power-creep control described above. A modifier with no `channel` is its own singleton, not a member of a shared global channel.

### 5.4 Clamping and Bounds

Attributes MAY define minimum and maximum constraints. Constraints can be:

Static Values  
Fixed numeric bounds that do not change.

``` yaml
min: 0.0
max: 100.0
```

Dependent Attribute References  
Bounds referencing other Attributes, enabling dynamic constraints.

``` yaml
min: 0.0
max: "MaxHealth"  # References another attribute
```

When a constraint references another Attribute: 1. The referenced Attribute’s Current Value is used as the bound 2. Changes to the referenced Attribute trigger recalculation of dependent Attributes 3. Circular dependencies MUST NOT be created

Rule 1 means the **clamped** Current Value — §5.3 places clamping inside the definition of the Current Value (step 7 of the pipeline), so a bound resolves to the value a reader of the referenced Attribute would observe, not to its unclamped pipeline result. Resolving against the unclamped result would let a dependent Attribute exceed the very bound it references: if `MaxHealth` is itself capped at `200` and carries a `+500` buff, `Health` bounded by `max: "MaxHealth"` MUST be limited to `200`, not to `700`.

Because a Current Value includes the referenced Attribute’s active modifiers, a bound is **temporary** when they are. A bound that moves does not by itself rewrite a stored Base Value: the Base Value is only ever changed by a write (§5.2), while the Current Value is clamped to the bound as it resolves at each recalculation. Two consequences follow, and implementations MUST exhibit both:

- **A bound that drops and comes back costs nothing.** `Health` is `100` with `max: "MaxHealth"`, and a debuff lowers `MaxHealth` to `60`. The Current Value reads `60`; the Base Value is still `100`. When the debuff expires with no write in between, `Health` reads `100` again.

- **A write re-clamps first.** Every Base Value write starts by clamping the stored Base Value to the bounds as they resolve at that moment (§5.2 step 1). With a `+50` `MaxHealth` buff and a `+50` heal, `Health` has Base Value `150`. After the buff expires the Current Value reads `100`, and a `−30` hit gives `150 → 100 → 70`: the hit is visible, not absorbed by the stale excess. Likewise a write made while the bound is temporarily reduced is clamped to the reduced bound, and that result is permanent — the Base Value does not recover when the modifier expires. Implementations SHOULD surface this in tooling, as it is a common source of surprise.

> *Note:* When a resolved `min` exceeds a resolved `max`, `min` wins. This follows from the §5.3 formula $`max(V_{min}, min(V_{max}, x))`$, in which the `min` clamp is applied last. Dynamic bounds make the case reachable, so implementations MUST NOT reverse the order.

### 5.5 Attribute Metadata

Attribute Metadata defines static configuration:

*Category* - `Resource`: Consumable values that are spent and recovered (Health, Mana, Stamina) - `Statistic`: Derived values used in calculations (Damage, Defense, CritChance) - `Meta`: Internal values used only for calculations, not displayed to players

*Replication Flags* - `None`: Not replicated - `OwnerOnly`: Replicated only to owning client - `All`: Replicated to all clients

### 5.6 OnAttributeChanged Event

Any change to an Attribute—whether to Base Value or Current Value—MUST trigger an OnAttributeChanged event.

#### Event Payload

``` typescript
struct AttributeChangedEvent {
  /** The attribute that changed */
  Attribute: AttributeReference;

  /** Previous current value */
  OldValue: float;

  /** New current value */
  NewValue: float;

  /** The effect that caused the change (if any) */
  CausalEffect?: ActiveEffectHandle;

  /** Source of the change */
  Source?: GameplayController;

  /** Target of the change */
  Target: GameplayController;
}
```

#### Subscription Model

Observers SHOULD register for attribute change notifications:

``` typescript
interface IAttributeChangeObserver {
  OnAttributeChanged(event: AttributeChangedEvent): void;
}

// Registration
GC.RegisterAttributeChangeObserver(
  attribute: AttributeReference,
  observer: IAttributeChangeObserver
): void;

// Unregistration
GC.UnregisterAttributeChangeObserver(
  attribute: AttributeReference,
  observer: IAttributeChangeObserver
): void;
```

### 5.7 Schema Definition

An Attribute is written as an entry of an Attribute Set’s `attributes` (§6.2), in this shape. It is not a document of its own.

``` yaml
Attribute:
  name: string              # Required: Unique identifier; holds no dot
  defaultBaseValue: float   # Required: Initial base value (or default, base, initial)
  category: enum            # Optional: Resource | Statistic | Meta
  min: float | string       # Optional: Static value or attribute reference
  max: float | string       # Optional: Static value or attribute reference (§6.5)
  replicationMode: enum     # Optional: None | OwnerOnly | All
  metadata:                 # Optional: Additional configuration
    displayName: string     # Human-readable name
    description: string     # Tooltip description
    uiCategory: string      # UI grouping
```

`default`, `base` and `initial` are other spellings of `defaultBaseValue`. An Attribute writes exactly one of the four, and a runtime MUST read them alike.

## 6. Attribute Sets

### 6.1 Purpose and Composition

An Attribute Set is a logical container grouping related Attributes. Attribute Sets provide:

- *Modularity*: Actors can mix and match sets based on capabilities

- *Organization*: Related Attributes are defined together

- *Reusability*: Common sets can be shared across Actor types

- *Serialization Boundary*: Sets define units for save/load operations

### 6.2 Set Registration with GC

Attribute Sets MUST be registered with an GC before use:

``` typescript
/**
 * Registers an attribute set with this GC.
 * @param attributeSet - The set to register
 */
GC.RegisterAttributeSet(attributeSet: AttributeSet): void;

/**
 * Unregisters an attribute set from this GC.
 * @param attributeSet - The set to unregister
 */
GC.UnregisterAttributeSet(attributeSet: AttributeSet): void;

/**
 * Retrieves a registered attribute set by type.
 * @returns The attribute set, or null if not registered
 */
GC.GetAttributeSet<T extends AttributeSet>(): T | null;
```

A GC holds an Attribute only as a member of a registered set. A controller configuration lists the sets it registers (§4.2), and nothing else gives it an Attribute. An Attribute is therefore authored inside the set that owns it: there is no schema for an Attribute as a document of its own, and the `attributes` of the Attribute Set schema are the definition of §5.7.

### 6.3 Modular Design Patterns

#### Combat Attribute Set

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "CombatAttributeSet"
attributes:
  - name: "Health"
    defaultBaseValue: 100.0
    category: Resource
    min: 0.0
    max: "MaxHealth"

  - name: "MaxHealth"
    defaultBaseValue: 100.0
    category: Statistic
    min: 1.0

  - name: "Mana"
    defaultBaseValue: 50.0
    category: Resource
    min: 0.0
    max: "MaxMana"

  - name: "MaxMana"
    defaultBaseValue: 50.0
    category: Statistic
    min: 0.0

  - name: "AttackPower"
    defaultBaseValue: 10.0
    category: Statistic

  - name: "Defense"
    defaultBaseValue: 5.0
    category: Statistic
```

#### Movement Attribute Set

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "MovementAttributeSet"
attributes:
  - name: "MoveSpeed"
    defaultBaseValue: 600.0
    category: Statistic
    min: 0.0

  - name: "JumpVelocity"
    defaultBaseValue: 800.0
    category: Statistic

  - name: "GravityScale"
    defaultBaseValue: 1.0
    category: Statistic

  - name: "AirControl"
    defaultBaseValue: 0.5
    category: Statistic
    min: 0.0
    max: 1.0
```

#### Vehicle Attribute Set

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "VehicleAttributeSet"
attributes:
  - name: "EngineTorque"
    defaultBaseValue: 500.0
    category: Statistic

  - name: "MaxSpeed"
    defaultBaseValue: 200.0
    category: Statistic

  - name: "TireGrip"
    defaultBaseValue: 1.0
    category: Statistic

  - name: "Fuel"
    defaultBaseValue: 100.0
    category: Resource
    min: 0.0
    max: "MaxFuel"

  - name: "MaxFuel"
    defaultBaseValue: 100.0
    category: Statistic
```

### 6.4 Cross-Set Dependencies

Attributes MAY reference Attributes from other registered sets:

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "DerivedStatsSet"
dependencies:
  - "CombatAttributeSet"
attributes:
  - name: "MaxHealth"
    defaultBaseValue: 100.0
    category: Statistic
```

There is no expression language for derived Attributes. An Attribute that follows another is expressed with the existing pieces: an `Infinite` effect whose modifier is `AttributeBased` (§9.4.2). Such a magnitude is live, so the derived Attribute recalculates whenever its source changes.

``` yaml
# MaxHealth = 100 + 10 per point of Vitality (Vitality is declared in CombatAttributeSet)
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_Derived_MaxHealth"
durationPolicy: Infinite
modifiers:
  - attribute: "MaxHealth"
    operation: Add
    magnitude:
      type: AttributeBased
      backingAttribute: "Vitality"
      source: Target
      coefficient: 10.0
```

The effect is applied once, at initialisation (a controller’s startup effects, §4.3). A derivation that is not linear in one Attribute — a product of two Attributes, a lookup — uses a `CustomCalculation` magnitude, whose calculator is an engine seam (§15.5).

Cross-set references are resolved at runtime. Implementations MUST:

1.  Validate all dependencies exist before registration

2.  Ensure proper recalculation order when dependencies change

3.  Prevent circular dependency chains

### 6.5 Schema Definition

``` yaml
AttributeSet:
  name: string                    # Required: Unique set identifier; holds no dot
  id: string                      # Another spelling of name; not both (§1.3)
  description: string             # Optional: short form of metadata.description; not both
  dependencies: [string]          # Optional: Required attribute sets
  attributes: [Attribute]         # Required: List of attributes, or a mapping by name
  metadata:                       # Optional: Additional configuration
    displayName: string
    description: string
```

The name of an Attribute Set and the name of an Attribute hold no dot (`.`). An Attribute is named by its name alone: Attribute names are one namespace over a content set, so no two sets declare the same one. A reference to an Attribute MAY also be written `SetName.AttributeName`. It names the Attribute `AttributeName` and claims that the set `SetName` declares it; it is the same Attribute as the bare name, so a runtime MUST read them alike. A reference check refuses one whose set is not defined or does not declare the Attribute, and one with more than one dot. This holds wherever a document names an Attribute: a modifier’s `attribute`, a `backingAttribute`, an Attribute’s `min` or `max` written as a name, an Attribute listed under a controller’s `attributeSets` (§4.6) and a key of a placement’s `attributeOverrides` (§18.2). Saves, snapshots and reports name an Attribute by its name alone.

`attributes` MAY be written as a mapping: each key is the name of an Attribute, and each value is that Attribute without `name` (§5.7). `Health: {default: 100}` is `- {name: Health, default: 100}`. A value is an object, not a number, and it does not write `name`. A key holds no dot, like the name it is. It is the same document as the list, so a runtime MUST read them alike. The order of the Attributes of a set carries no meaning.

## 7. Gameplay Tags

### 7.1 Hierarchical Naming Convention

Gameplay Tags use hierarchical dot-notation to represent semantic categories:

    Category.Subcategory.Leaf

Examples: - `State.Debuff.Stunned.Magic` - `Ability.Type.Melee.Slash` - `DamageType.Physical.Blunt` - `Cooldown.Ability.Fireball` - `GameplayCue.Impact.Fire`

#### Naming Rules

1.  Each segment MUST use PascalCase

2.  Hierarchies SHOULD NOT exceed 5 levels

3.  Leaf tags SHOULD be specific; parent tags SHOULD be categorical

4.  Reserved prefixes:

    - `GameplayCue.*` - Cue trigger tags

    - `Cooldown.*` - Cooldown tracking tags

    - `State.*` - Actor state tags

    - `Ability.*` - Ability classification tags

    - `DamageType.*` - Damage classification tags

### 7.2 Tag Container

A Tag Container is a collection of tags associated with an entity.

#### Internal Representation

A `TagContainer` MUST maintain *reference counts* per tag, not a simple set. Multiple concurrent Effects can grant the same tag; each grant increments the count; each removal decrements it. The tag is considered present only while its count is greater than zero.

There is exactly one rule for `OnTagChanged`, used everywhere in this specification (§9.7, §12.4): it fires once for each tag whose `AllTagCounts` entry crosses between `0` and `1`. Because `AllTagCounts` includes ancestors, granting `State.Debuff.Stunned.Magic` to a GC with no other `State` tag dispatches four events (the leaf and its three ancestors), and granting a second, different `State.Debuff.*` tag afterwards dispatches only for the tags that were not yet matched. `ExplicitTagCounts` never drives events on its own: it answers `MatchesTagExact` and `GetTagCount`.

``` typescript
struct TagContainer {
  /**
   * Grant counts for every explicitly-held tag.
   * A tag is "explicitly present" when its count > 0.
   * Managed exclusively by the GC Effect application pipeline.
   */
  ExplicitTagCounts: Map<Tag, number>;

  /**
   * Cumulative grant counts for all explicit tags AND their ancestor tags.
   * Automatically maintained by AddTag/RemoveTag: adding tag T also
   * increments the count of every ancestor of T; removing T decrements them.
   * Used to answer MatchesTag queries in O(1).
   */
  AllTagCounts: Map<Tag, number>;
}
```

#### Operations

``` typescript
interface TagContainer {
  /**
   * @internal Reserved for the GC Effect application pipeline.
   * Ability implementations MUST NOT call this directly.
   * Grant tags via a GameplayEffect with GrantedTags instead.
   *
   * Increments the grant count of `tag` in ExplicitTagCounts, and the count
   * of `tag` and of every ancestor of `tag` in AllTagCounts.
   * Dispatches OnTagChanged(T, added = true) once for EACH tag T — `tag`
   * itself or an ancestor — whose AllTagCounts entry transitions 0 → 1.
   * A tag whose AllTagCounts entry was already > 0 produces no event, so
   * further grants by additional Effects increment the counts silently.
   */
  AddTag(tag: Tag): void;

  /**
   * @internal Reserved for the GC Effect application pipeline.
   * Ability implementations MUST NOT call this directly.
   * Remove tags by removing the GameplayEffect that granted them.
   *
   * Decrements the grant count of `tag` in ExplicitTagCounts and the grant
   * count of every ancestor of `tag` in AllTagCounts.
   * MUST NOT decrement below 0; implementations MUST treat an underflow as
   * a logic error (assert / log error and skip).
   * Dispatches OnTagChanged(T, added = false) once for EACH tag T — `tag`
   * itself or an ancestor — whose AllTagCounts entry transitions 1 → 0.
   * While an entry remains > 0, no event is dispatched for that tag.
   */
  RemoveTag(tag: Tag): void;

  /**
   * Returns the current grant count for `tag` in ExplicitTagCounts.
   * Useful for "how many stacks of Burning are active?" queries.
   * Returns 0 if the tag is not present.
   */
  GetTagCount(tag: Tag): number;

  /** Returns true if no explicit tags have a count > 0. */
  IsEmpty(): boolean;

  /** Returns the number of distinct explicit tags with count > 0. */
  Count(): number;

  /**
   * @internal Reserved for the GC Effect application pipeline.
   * Sets all counts to 0 and dispatches no event. Releases the container of
   * a GC that no longer exists, after the destruction cleanup of §4.3. It is
   * not a step of that cleanup: tags leave through the removals of the
   * effects that granted them, each with its tag changes and events.
   */
  Clear(): void;
}
```

### 7.3 Query Operations

| Operation | Map queried | Semantics | Example |
|----|----|----|----|
| `MatchesTag(T)` | `AllTagCounts` | True if `AllTagCounts[T] > 0` — matches T itself or any descendant of T that is present | Checking for any type of "Stunned" status |
| `MatchesTagExact(T)` | `ExplicitTagCounts` | True if `ExplicitTagCounts[T] > 0` — exact tag only, no hierarchy | Immunity to "Stunned.Magic" but not "Stunned.Physical" |
| `GetTagCount(T)` | `ExplicitTagCounts` | Returns `ExplicitTagCounts[T]` (0 if absent) | "How many stacks of Burning?" |
| `HasAny(Container)` | `AllTagCounts` | True if any tag in Container has `AllTagCounts > 0` | Spell that affects "Undead" OR "Demon" |
| `HasAll(Container)` | `AllTagCounts` | True if every tag in Container has `AllTagCounts > 0` | Combo requiring "Chilled" AND "Vulnerable" |
| `HasNone(Container)` | `AllTagCounts` | True if no tag in Container has `AllTagCounts > 0` | Ability blocked by any "Immunity" tag |

#### Query Examples

``` typescript
// Container has: State.Debuff.Stunned.Magic, Status.Burning

container.MatchesTag("State.Debuff.Stunned")     // true (parent match)
container.MatchesTag("State.Debuff.Stunned.Magic") // true (exact match)
container.MatchesTag("State.Debuff.Stunned.Physical") // false

container.MatchesTagExact("State.Debuff.Stunned") // false (not exact)
container.MatchesTagExact("State.Debuff.Stunned.Magic") // true

container.HasAny(["Status.Frozen", "Status.Burning"]) // true
container.HasAll(["State.Debuff.Stunned.Magic", "Status.Burning"]) // true
container.HasAll(["Status.Burning", "Status.Frozen"]) // false
```

### 7.4 Tag Inheritance and Implicit Tags

When a tag is added to a container, the grant counts of all ancestor tags in `AllTagCounts` are incremented by the same amount. When a tag is removed, ancestor counts are decremented symmetrically. This means `MatchesTag` on a parent tag is always consistent with the sum of grants on its descendants:

    AddTag("State.Debuff.Stunned.Magic")
      ExplicitTagCounts["State.Debuff.Stunned.Magic"] = 1
      AllTagCounts["State.Debuff.Stunned.Magic"]      = 1
      AllTagCounts["State.Debuff.Stunned"]             = 1  ← propagated
      AllTagCounts["State.Debuff"]                     = 1  ← propagated
      AllTagCounts["State"]                            = 1  ← propagated

    AddTag("State.Debuff.Stunned.Magic")  # second effect grants same tag
      ExplicitTagCounts["State.Debuff.Stunned.Magic"] = 2
      AllTagCounts["State.Debuff.Stunned.Magic"]      = 2
      AllTagCounts["State.Debuff.Stunned"]             = 2
      AllTagCounts["State.Debuff"]                     = 2
      AllTagCounts["State"]                            = 2

    RemoveTag("State.Debuff.Stunned.Magic")  # first effect expires
      ExplicitTagCounts["State.Debuff.Stunned.Magic"] = 1  # still present!
      AllTagCounts["State.Debuff.Stunned.Magic"]      = 1
      AllTagCounts["State.Debuff.Stunned"]             = 1
      ...
      # MatchesTag("State.Debuff.Stunned") → still true, no event dispatched

    RemoveTag("State.Debuff.Stunned.Magic")  # second effect expires
      ExplicitTagCounts["State.Debuff.Stunned.Magic"] = 0  # now absent
      AllTagCounts["State.Debuff.Stunned.Magic"]      = 0
      AllTagCounts["State.Debuff.Stunned"]             = 0
      ...
      # OnTagChanged dispatched for the leaf and each ancestor whose
      # AllTagCounts entry hit 0 (here all four; an ancestor still held up by
      # another descendant would stay > 0 and dispatch nothing)

This enables hierarchical queries where `MatchesTag("State.Debuff")` matches any active debuff, and the match remains valid as long as any descendant tag has a count \> 0.

### 7.5 State Representation via Tags

Tags are the primary method for representing Actor states. Instead of boolean flags:

``` typescript
// Avoid this pattern
if (actor.isStunned && !actor.isImmune) { ... }

// Use tag queries
if (actor.Tags.MatchesTag("State.Debuff.Stunned") &&
    !actor.Tags.MatchesTag("Status.Immune.Stun")) { ... }
```

This decouples the "How" of a state (animation, logic freeze) from the "What" of the state (the Tag).

### 7.6 Schema Definition

``` yaml
TagDefinition:
  tag: string                     # Full hierarchical tag name (or name; not both, §7)
  description: string             # Human-readable description
  allowMultiple: boolean          # Authoring hint only, see below (default: false)
  devComment: string              # Developer notes
```

`allowMultiple` is an **authoring hint**: it documents that designers expect several concurrent grants of the tag (a stacking debuff counted with `GetTagCount`, say), so that tooling can flag an unexpected second source of a tag declared `false`. It MUST NOT change runtime behaviour. Every tag is reference-counted as described in §7.2 whatever the value, and a runtime MUST NOT reject, coalesce or cap grants because of it.

Tag definitions MAY be collected in a tag registry:

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_tag.json
tags:
  - tag: "State.Debuff.Stunned"
    description: "Actor is unable to perform actions"

  - tag: "State.Debuff.Stunned.Magic"
    description: "Stun caused by magical effect"

  - tag: "State.Debuff.Stunned.Physical"
    description: "Stun caused by physical impact"

  - tag: "Status.Immune.Stun"
    description: "Actor is immune to stun effects"
```

A registry MAY also write a `name` and a `description` at its root, for tools and people: `name: BoardTags`. Nothing refers to a registry by its name, the name need not be unique, and neither key changes a tag.

A `tags` entry MAY be written as a string that follows the naming rules (§7.1): `- "State.Debuff.Stunned"` is the short form of `- tag: "State.Debuff.Stunned"`. It is the same document as that long form, so a runtime MUST read them alike.

A `tags` entry written as an object MAY write `name` in place of `tag`: it is another spelling of `tag`, with the same rules, and an entry writes exactly one of the two.

## 8. Gameplay Abilities

### 8.1 Ability Definition

A Gameplay Ability is a self-contained unit of logic defining an action an Actor can perform. Unlike simple function calls, Abilities are asynchronous, stateful objects with defined lifecycles.

#### Ability Class Structure

``` typescript
abstract class GameplayAbility {
  /** Tags describing this ability */
  abilityTags: TagContainer;

  /**
   * While this ability is active, no ability on the same GC whose abilityTags
   * match any of these tags can activate (§8.3 check 5).
   */
  blockAbilitiesWithTags: TagContainer;

  /**
   * On Commit, every other active ability on the same GC whose abilityTags
   * match any of these tags is cancelled (§8.4, §8.6).
   */
  cancelAbilitiesWithTags: TagContainer;

  /** Tags the owner must ALL have for activation */
  activationRequiredTags: TagContainer;

  /** Tags that prevent activation if the owner has ANY of them */
  activationBlockedTags: TagContainer;

  /**
   * Tags applied to the owner while this ability is active.
   * Implementations MUST apply these as an auto-generated Infinite GameplayEffect
   * on CommitAbility and remove that effect on EndAbility/CancelAbility.
   * Direct tag mutation is prohibited (see §3.1).
   */
  activationOwnedTags: TagContainer;

  /** Cost effect applied on commit */
  CostEffect?: GameplayEffectClass;

  /** Cooldown effect applied on commit */
  CooldownEffect?: GameplayEffectClass;

  /** Single (default): one attempt at a time per grant. Multiple: concurrent attempts (§8.3). */
  instancing: "Single" | "Multiple";

  /** Data-authored task sequence run after Commit (§10.7). Empty: the ability ends right after Commit. */
  tasks: TaskDefinition[];

  /** Called when ability is activated */
  abstract ActivateAbility(context: AbilityContext): void;

  /** Called when ability ends */
  abstract EndAbility(wasCancelled: boolean): void;
}
```

#### AbilitySpec (Instance Data)

``` typescript
struct AbilitySpec {
  /** Reference to the ability class */
  AbilityClass: GameplayAbilityClass;

  /** Current level of this ability instance */
  Level: number;

  /** Input action binding (if any) */
  InputID?: InputID;

  /**
   * The grant's handle: a positive integer, never used again along the timeline the GC
   * is on (§14.4). 0 is the invalid handle. See "Grant handles and grant order" below.
   */
  Handle: AbilitySpecHandle;

  /** Handle of the effect instance that holds this grant (§9.8). Absent: no instance holds it. */
  SourceEffect?: ActiveEffectHandle;

  /** Runtime parameters */
  Parameters: Map<string, any>;

  /** Runtime attempt identity is separate from the reusable grant Handle. */
  AttemptId?: uint64;
  State: AbilityState;
  ValidationDeadline?: number; // server monotonic milliseconds
  TerminalOutcome?: "Accepted" | "Rejected" | "Cancelled";

  /** Is currently active? PendingConfirmation is false. */
  IsActive: boolean;

  /** Index into AbilityClass.tasks of the task currently waiting (§10.7); undefined when not active. */
  TaskCursor?: number;

  /**
   * Reference to the auto-generated Infinite Effect that grants activationOwnedTags.
   * A generated effect has no handle (§9.9): GeneratedEffectRef is internal to the runtime,
   * never an ActiveEffectHandle, never saved, never sent.
   * Set by CommitAbility; cleared by EndAbility/CancelAbility.
   * Undefined when the ability is not active.
   */
  ActiveOwnedTagsEffect?: GeneratedEffectRef;
}
```

#### Grant handles and grant order

Every grant the GC makes takes a handle above every grant handle the GC issued before, whatever made the grant: the controller configuration (§4.3 step 4, in listed order), a call to `GrantAbility` (§4.5) or an effect instance (§9.8, in declaration order within one instance). A handle is never used again along the timeline the GC is on, not even after the grant is removed; what a restore does to that timeline is in §14.4. A grant the runtime refuses (§4.3) is not made and takes no handle. The numbers themselves are the runtime’s: only their order and which grants take one are fixed, as for effect handles (§9.9).

*Grant order* is the order in which the GC’s grants were made, which is the ascending order of their handles. It is the order in which `GetGrantedAbilities` lists them (§4.5), a trigger of an Input Action attempts them (§11.9) and an activation by ability name tries them (§8.3).

### 8.2 Lifecycle State Machine

The base lifecycle assumes the `Activating (Validating)` checks of §8.3 are synchronous: an ability that passes them proceeds straight to Commit (§8.4). Some activations, however, require **asynchronous** server-side validation (anti-cheat, remote inventory, entitlement/auth) whose result is not known synchronously. The `PendingConfirmation` state models that unresolved authoritative outcome; its full normative treatment, including the client-side prediction path, is in §8.8.

`PendingConfirmation` sits between `Activating (Validating)` and `Commit`. Synchronous-only abilities skip it and go `Validating → Commit` exactly as before; abilities that require asynchronous validation (§8.8) route through it. Under client-side prediction (§13.8) the predicting client may instead **speculatively** enter Active while the authoritative side holds the activation in `PendingConfirmation` until the server confirms or rejects the prediction key — the reject edge rolls the speculative activation back to `Granted` via §13.5.

``` mermaid
flowchart TB
    accTitle: Gameplay Ability lifecycle
    accDescr: Granting enables activation. Synchronous checks may fail or route to asynchronous confirmation or commit. Failed validation or commit returns to Granted. Successful commit enters Active; ending or cancellation returns through Ending to Granted.
    NotGranted -->|Grant| Granted
    Granted -->|TryActivate| Validating["Validating<br/>Synchronous checks"]
    Validating -->|Fail| Granted
    Validating -->|Pass| AsyncRequired{"Async required?"}
    AsyncRequired -->|Yes| PendingConfirmation
    AsyncRequired -->|No| Commit[Recheck + Commit]
    PendingConfirmation -->|Fail / cancel| Granted
    PendingConfirmation -->|Success| Commit
    Commit -->|Fail| Granted
    Commit -->|Success| Active
    Active -->|End / Cancel| Ending
    Ending --> Granted
```

- Predicting client: capture first, then speculative Commit/Active.

- Server: remain PendingConfirmation until validation and recheck succeed.

- Success AND failure: reconcile authoritative state and replay eligible later inputs (§13.5).

- Cancelled/ended local presentation is never resurrected by a late response.

### 8.3 Activation Requirements

Before an Ability can activate, the following checks MUST pass, in this order:

1.  *Granted Check*: The ability must be granted to the GC.

2.  *No Conflicting Activation*: With `instancing: Single` (the default) the grant must be neither active nor pending validation. With `instancing: Multiple` each activation is a separate attempt with its own attempt state, task cursor and owned-tags effect, and this check always passes.

3.  *Required Tags*: The owner must have all tags in `activationRequiredTags`.

4.  *Blocked Tags*: The owner must NOT have any tag in `activationBlockedTags`.

5.  *Not Blocked by an Active Ability*: No other grant currently active on the same GC lists, in its `blockAbilitiesWithTags`, a tag that matches one of this ability’s `abilityTags`.

6.  *Cooldown Verification*: The ability must not be on cooldown.

7.  *Cost Verification*: The cost must be affordable.

8.  *Range*: When the ability declares `maxRange` and the activation names a target, the target must be within range (§17.3).

Tag tests in checks 3–6 use the hierarchical `MatchesTag` semantics of §7.3. "Matches" in check 5 (and in `cancelAbilitiesWithTags`, §8.4) is between an ability’s own `abilityTags` and the listed tags: an ability tagged `Ability.Type.Spell.Fire` is matched by a listed `Ability.Type.Spell`.

`blockAbilitiesWithTags` and `cancelAbilitiesWithTags` act on *other* grants. A grant never blocks or cancels its own attempts, even when its own `abilityTags` match: whether a grant may run several attempts at once is decided by `instancing` alone (check 2). Two grants of the same ability on one GC are two grants, and do block or cancel each other.

An activation names one grant, by its handle (`TryActivateAbility`, §4.5), or an ability, by its name (`TryActivateAbilityByName`). An activation by name attempts the GC’s grants of that ability in grant order (§8.1) and stops at the first one that activates; it succeeds when one did. Each attempt that fails reports its own failure, as any attempt does. When the GC holds no grant of the ability, the activation fails the Granted check (check 1) once. It differs from a trigger of an Input Action (§11.9), which attempts every grant bound to the Action, because a call by name asks for one activation.

The four tag fields that gate or interrupt abilities are distinct and MUST NOT be conflated:

| Field | Tested against | Meaning |
|----|----|----|
| `activationRequiredTags` | Owner’s tags | Activation fails unless the owner has all of them. |
| `activationBlockedTags` | Owner’s tags | Activation fails if the owner has any of them. |
| `blockAbilitiesWithTags` | Other abilities' `abilityTags` | While this ability is active, matching abilities cannot activate. |
| `cancelAbilitiesWithTags` | Other abilities' `abilityTags` | When this ability commits, matching active abilities are cancelled. |

None of them is re-evaluated against the owner while the ability runs: an ability is not cancelled because a tag in its own `activationBlockedTags` appears mid-execution. Interrupting a running ability from a tag change is done by a task that waits on that tag (§10.8) or by title logic calling `CancelAbility`.

#### Cooldown check

An ability is *on cooldown* when it declares a `cooldown` effect and the owner matches **any** tag in that effect’s `grantedTags`. There is no separate cooldown timer: the cooldown lasts exactly as long as an active effect grants one of those tags. A Cooldown effect MUST be durational and MUST grant at least one tag under the reserved `Cooldown.*` prefix (§7.1). Two abilities whose Cooldown effects grant the same tag share a cooldown.

An ability whose `Cooldown` effect breaks that rule, or whose `Cost` effect is not `Instant`, is an authoring error. A runtime MUST refuse to grant it and report the reason, as it does for an unknown task type (§10.7); it MUST NOT grant it and fail at the first Commit.

A `Cost` and a `Cooldown` effect are applied to the owner. An ability whose `Cost` or `Cooldown` effect declares an `area` (§17.3) is an authoring error of the same kind: a runtime MUST refuse to grant it and report the reason. An ability whose `Cost` or `Cooldown` effect lists `removeEffectsWithTags` (§9.1) is an authoring error of the same kind: a Commit cannot stage the removals it would make (§8.4). A runtime MUST refuse to grant it and report the reason.

#### Cost check

A Cost effect MUST be `Instant`. The cost is *affordable* when, for every Attribute the Cost effect modifies, applying the effect’s Modifiers for that Attribute to its Base Value in authored order **without clamping** (§5.2) leaves a value greater than or equal to the Attribute’s resolved `min` — or greater than or equal to `0` when the Attribute declares no `min`. Magnitudes are evaluated exactly as they would be on application (§9.4.2), so an `AttributeBased` cost is checked at its current value. An ability with no `cost` is always affordable.

A cost that cannot be worked out is not affordable. That is the case when a magnitude of the Cost effect cannot be evaluated (§9.1 test 3: a missing `SetByCaller` key, a backing Attribute the GC it is read from does not register), and when a Modifier of the Cost effect names an Attribute the owner does not register: a resource the owner does not have cannot be spent. The second case differs from an ordinary application, where such a Modifier is skipped (§9.1): a cost is always paid by the owner of the ability, so a missing Attribute is a mistake in the data and not a target the author could not foresee. The check answers `false` in both cases and raises no error.

``` typescript
function CanActivateAbility(spec: AbilitySpec, target?: GameplayController): boolean {
  const ability = spec.AbilityClass;
  if (!IsStillGranted(spec)) return false;
  if (ability.instancing === "Single" && HasActiveOrPendingAttempt(spec)) return false;
  const ownerTags = GC.GetOwnedTags();

  if (!ownerTags.HasAll(ability.activationRequiredTags)) return false;
  if (ownerTags.HasAny(ability.activationBlockedTags)) return false;

  // Blocked by another active ability on this GC
  for (const other of GC.GetActiveAbilities()) {
    if (ability.abilityTags.HasAny(other.AbilityClass.blockAbilitiesWithTags)) return false;
  }

  // Cooldown: any tag granted by the Cooldown effect is present
  if (ability.CooldownEffect && ownerTags.HasAny(ability.CooldownEffect.grantedTags)) return false;

  // Cost: unclamped result stays at or above the floor
  if (ability.CostEffect && !CanAffordCost(spec)) return false;

  if (target && ability.maxRange > 0 && !WithinRange(GC, target, ability.maxRange)) return false;
  return true;
}

function CanAffordCost(spec: AbilitySpec): boolean {
  const cost = MakeOutgoingSpec(spec.AbilityClass.CostEffect, spec.Level);
  const scratch = new Map<AttributeReference, float>();
  for (const modifier of cost.EffectClass.modifiers) {
    if (!GC.HasAttribute(modifier.attribute)) return false;       // a resource the owner lacks
    if (!CanEvaluateMagnitude(modifier, cost)) return false;      // §9.1 test 3
    const base = scratch.get(modifier.attribute) ?? GC.GetBaseValue(modifier.attribute);
    scratch.set(modifier.attribute, ApplyOperationUnclamped(base, modifier, cost)); // §5.2
  }
  for (const [attribute, value] of scratch) {
    if (value < (GC.ResolveMin(attribute) ?? 0)) return false;
  }
  return true;
}
```

### 8.4 Commit Phase

Commit is the serialized point at which authoritative resources are consumed and cooldowns begin. Recheck mutable activation requirements immediately before it, excluding only the current attempt from the pending-conflict check. Check and commit MUST run on the same GC mutation executor, without a yield between them. A failed commit MUST leave no partial cost, cooldown, or activation-tag effects and MUST NOT enter Active. Speculative client commit is reversible through §13.5. A `Cost` or `Cooldown` effect a predicting client refuses as `AuthoritativeOnly` does not fail the speculative commit (§13.7). Once authoritative commit succeeds:

1.  Cost Effect is applied (resources consumed)

2.  Cooldown Effect is applied (cooldown tag granted)

3.  Activation Owned Tags are granted

4.  Every other active ability on the same GC whose `abilityTags` match a tag in this ability’s `cancelAbilitiesWithTags` is cancelled (§8.6): every active attempt of every matching grant, in attempt order (§8.6)

5.  Ability proceeds to execution: its `tasks` start (§10.7)

Commit is performed by the runtime, once, before any ability logic runs. An ability does not commit itself: there is no point in an ability’s own execution at which cost and cooldown are still unpaid. An ability ends when its task sequence completes (§10.7), when its own logic calls `EndAbility`, or when it is cancelled (§8.6). Ending removes the owned-tags effect and nothing else: Effects the ability applied keep their own duration unless a task removes them.

``` typescript
function CommitAbility(spec: AbilitySpec): boolean {
  // Internal GC transaction: defer callbacks until the attempt is terminal (§8.8).
  // On any failure roll back staged effects and return false.
  const transaction = BeginCommitTransaction(spec);
  if (!RecheckMutableRequirements(spec, spec.AttemptId)) return transaction.Fail();
  // Apply cost
  if (spec.AbilityClass.CostEffect) {
    const costSpec = MakeOutgoingSpec(spec.AbilityClass.CostEffect, spec.Level);
    if (!transaction.StageEffect(costSpec)) return transaction.Fail();
  }

  // Apply cooldown
  if (spec.AbilityClass.CooldownEffect) {
    const cooldownSpec = MakeOutgoingSpec(spec.AbilityClass.CooldownEffect, spec.Level);
    if (!transaction.StageEffect(cooldownSpec)) return transaction.Fail();
  }

  // Grant activation tags via an auto-generated Infinite Effect.
  // Direct tag mutation is prohibited (§3.1); all tag state flows through Effects.
  if (!spec.AbilityClass.activationOwnedTags.IsEmpty()) {
    const ownedTagsSpec = MakeOwnedTagsEffect(spec.AbilityClass.activationOwnedTags, spec.Level);
    // On commit the runtime keeps a reference to it as spec.ActiveOwnedTagsEffect.
    if (!transaction.StageOwnedTagsEffect(ownedTagsSpec)) return transaction.Fail();
  }

  if (!transaction.Commit()) return false;

  // After the commit is durable: interrupt the abilities this one cancels.
  for (const other of GC.GetActiveAbilities()) {
    if (other !== spec && other.AbilityClass.abilityTags.HasAny(spec.AbilityClass.cancelAbilitiesWithTags)) {
      CancelAbility(other.Handle);
    }
  }
  return true;
}
```

### 8.5 Costs and Cooldowns as Effects

Costs and Cooldowns are NOT separate variables but are implemented as specialized Gameplay Effects.

#### Cost Effect Pattern

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_Fireball_Cost"
durationPolicy: Instant
modifiers:
  - attribute: "Mana"
    operation: Add
    magnitude:
      type: AttributeBased
      backingAttribute: "ManaCostMultiplier"  # 1.0 by default
      source: Source
      coefficient: -50.0  # Negative to subtract: 50 Mana × the caster's multiplier
```

#### Cooldown Effect Pattern

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_Fireball_Cooldown"
durationPolicy: HasDuration
duration:
  type: ScalableFloat
  value: 5.0  # 5 second cooldown
grantedTags:
  - "Cooldown.Ability.Fireball"
```

This pattern enables external modification of costs and cooldowns. Because the cost above reads the caster’s `ManaCostMultiplier` attribute (default Base Value `1.0`), a "Mana Efficiency" buff lowers every cost authored this way by modifying that one attribute:

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_ManaEfficiency_Buff"
durationPolicy: HasDuration
duration:
  type: ScalableFloat
  value: 30.0
modifiers:
  - attribute: "ManaCostMultiplier"
    operation: Multiply
    magnitude:
      type: ScalableFloat
      value: 0.75  # -25%: ManaCostMultiplier 1.0 -> 0.75, Fireball costs 37.5
```

A cost authored as a constant `ScalableFloat` is not affected by such a buff: an Effect only ever modifies Attributes, so a cost is adjustable exactly when its magnitude is derived from one.

### 8.6 Cancellation and Interruption

An active Ability is cancelled by:

1.  *Self-Cancellation*: Ability logic calls EndAbility(true)

2.  *External Cancel*: Another system calls CancelAbility on the GC

3.  *Cancel Tags*: Another ability on the same GC commits, and its `cancelAbilitiesWithTags` matches this ability’s `abilityTags` (§8.4)

4.  *Owner Teardown*: The owning GC is destroyed or deactivated (§4.3). Deciding *when* that happens — for example that an Actor dies when `Health` reaches zero — is title logic, not something the GC infers from an Attribute value (§15.5)

5.  *Ungrant*: The ability is removed from the GC while active

Cancelling an active ability MUST, in this order:

1.  cancel the task that is currently waiting, and skip every task after it — except *cleanup tasks*, which still run, in declaration order (§10.7);

2.  remove the owned-tags effect;

3.  call the ability’s end handler with `wasCancelled = true`.

*Attempt order* is the order in which the attempts of a GC were started. An attempt starts when it passes the checks of §8.3: it commits at once, or it enters `PendingConfirmation` (§8.8.1), and then it keeps the place it took when it commits later. Wherever several attempts are ended together they are ended in attempt order, each in its own way: an active attempt is cancelled, a pending one is retired with outcome `Cancelled` (§8.8.2). A restore and a world load are the exception: they end the active attempts with no event and no task, and drop the pending ones (§8.8.1, §14.4, §14.6). On a predicting client, an attempt stopped by §13.4 rule 5 is ended without its cleanup tasks.

`CancelAbility` names a grant. With `instancing: Multiple` it cancels every active attempt of that grant, in attempt order.

Removing a grant (case 5) cancels its active attempts the same way and retires its pending attempts (§8.8.1), then removes the grant. When several grants are removed together, such as the grants an effect instance holds (§9.8), their attempts are ended in attempt order, across those grants.

Cancellation after Commit refunds nothing. The cost stays spent and the cooldown keeps running, because both are ordinary Effects that were applied at Commit and are not owned by the activation. Effects the ability applied through its tasks likewise keep their own duration unless a cleanup task removes them. An attempt cancelled *before* Commit (while `PendingConfirmation`, §8.8.5) has consumed nothing and has nothing to clean up.

``` typescript
function CancelAbility(handle: AbilitySpecHandle): void {
  const spec = GetAbilitySpec(handle);
  if (!spec.IsActive) return;

  // Stop the waiting task, then run the remaining cleanup tasks in order (§10.7).
  CancelCurrentTask(handle);
  RunRemainingCleanupTasks(handle);

  // Remove activation tags by removing the Effect that granted them.
  // Direct tag mutation is prohibited (§3.1).
  if (spec.ActiveOwnedTagsEffect) {
    RemoveGeneratedEffect(spec.ActiveOwnedTagsEffect);
    spec.ActiveOwnedTagsEffect = undefined;
  }

  // Call ability's end handler
  spec.AbilityInstance.EndAbility(true /* wasCancelled */);

  spec.IsActive = false;
}
```

### 8.7 Schema Definition

``` yaml
Ability:
  name: string                    # Required: Unique identifier
  id: string                      # Another spelling of name; not both (§1.3)
  description: string             # Short form of metadata.description; not both (§1.3)

  abilityTags: [string]           # Tags describing this ability
  blockAbilitiesWithTags: [string]  # Abilities with these tags cannot activate while this is active
  cancelAbilitiesWithTags: [string] # Active abilities with these tags are cancelled on Commit
  activationRequiredTags: [string]  # Owner tags required for activation
  activationBlockedTags: [string]   # Owner tags that block activation
  activationOwnedTags: [string]     # Granted to the owner while active

  cost: string                    # Instant effect name for cost
  cooldown: string                # Durational effect name granting a Cooldown.* tag
  instancing: enum                # Single (default) | Multiple
  maxRange: number                # Targeting range (§17.3); absent or 0 = no range gate

  asyncValidation:                # Optional: async server validation (§8.8)
    required: boolean             # If true, route through PendingConfirmation
    kind: string                  # AntiCheat | RemoteInventory | Entitlement | Custom
    timeoutMs: number             # Positive monotonic ms; omitted uses finite adapter default
    predicted: boolean            # Async-validated abilities only: the client may predict (§8.8.4). Others need no flag (§13.4)

  tasks:                          # Sequential task definitions (§10.7)
    - type: string                # Task type name (§10.8)
      params: object              # Task-specific parameters

  effects:                        # Short form of tasks; not written beside them
    - effect: string              # Effect name; a string entry is {effect: <string>}
      target: enum                # Self (default) | Target

  metadata:
    displayName: string
    description: string
    icon: string
```

An ability whose tasks only apply effects MAY write `effects` instead of `tasks`, a list of at least one entry. Each entry is an effect name, or `{effect, target}` with `target` `Self` (the default: the GC that owns the ability) or `Target`. The list is the short form of a `tasks` list with one task per entry, in listed order: `ApplyEffectToOwner` for `Self` and `ApplyEffectToTarget` for `Target`, each with `params: {effectClass: <effect>}` and nothing else (§10.8). `effects: [GE_ManaSurge, {effect: GE_FireballDamage, target: Target}]` is the same document as that `tasks` list, so a runtime MUST read them alike. A document does not write both `effects` and `tasks`.

### 8.8 Asynchronous Validation and Predicted Activation

An activation may require an asynchronous server-side decision (anti-cheat, remote inventory, or entitlement). The optional `asyncValidation` marker selects this path. When `required` is absent or false, activation retains the synchronous §8.3 → §8.4 path. `predicted` concerns only abilities that require asynchronous validation: it defaults to false, and true requires `required: true`. An ability with no asynchronous validation needs no marker. The owning client MAY predict its activation under §13.4, because the server decides it with the same synchronous checks the client runs. `kind` remains an extensible adapter-defined string.

#### 8.8.1 The PendingConfirmation State

An activation passing §8.3 with `asyncValidation.required == true` MUST enter `PendingConfirmation` before authoritative Commit. While pending it MUST NOT consume cost, start cooldown, grant `activationOwnedTags`, or execute authoritative gameplay Tasks. `IsActive` is false, but the pending attempt blocks another activation of a single-instance ability. Presentation-only wind-up is permitted. Multiple-instance abilities require distinct attempt records; one shared `spec.State` cannot represent several concurrent validations.

A request names the grant it activates, by its handle (§4.5): a GC that holds two grants of one ability has two targets, and nothing in this section chooses between them. A request always carries a grant handle, never only a name. A client that activates by name (§8.3) chooses the grant before it makes the request: when it predicts, the grant whose attempt activated in its prediction; otherwise the first grant in grant order (§8.1) whose checks (§8.3) pass on its own state, without committing anything; when none passes, the first grant in grant order. The request is sent in every case (§13.4); a GC that holds no grant of the ability fails the Granted check locally and sends none. The server attempts the named grant only; it does not try the other grants of that ability.

Every activation has an immutable attempt ID distinct from its grant handle, even without client prediction. Callbacks, timeout/cancel messages, and prediction keys identify that attempt. For an activation a client requested, the attempt ID on the wire is the `(Base, Sub)` of its `PredictionKey` in that epoch (§13.8.1), and the request for a Base is one message (§13.4). IDs MUST NOT be reused within an epoch; stale messages cannot apply to a new attempt on the same grant. Ungrant, owner death/destruction, or disconnect MUST retire affected pending attempts and release their timers/reservations according to the adapter contract. A restore of the owner (§14.4) and a world load that ends it (§14.6) do not retire its pending attempts: they drop them, with no outcome reported and no event. Their timers and reservations are released, and a result that arrives later for one of their IDs applies to nothing. A drop is not an exit of §8.8.2 and has no terminal result. The IDs stay used: a GC created later with the same identity does not issue one of them in that epoch, or, for an ID the runtime allocated itself (§13.4), for as long as a result for it can arrive. An authority that restores a GC or loads a world retires the epoch of each client with a request pending on it, as a disconnect does, and the client predicts again only from a new epoch and a fresh checkpoint (§13.8.6).

An explicit `timeoutMs` MUST be finite and greater than zero. If omitted, the adapter MUST supply and document a finite positive default. The server sets the deadline from its own monotonic clock at entry to pending. Timeout is elapsed real time, unaffected by gameplay pause or time scale. Async success at or after the deadline is failure, even if the timeout callback has not yet run. Client prediction has its separate, usually shorter, §13.8.2 window.

The default timeout is a real-time duration in milliseconds, as `timeoutMs` is. Neither is tick time (§9.2), which pauses and scales. A runtime with no clock of its own — a headless runtime, a test, a replay — takes the monotonic clock from its host.

Timeouts are delivered in a fixed order (normative):

1.  Several timeouts that are due are delivered in deadline order, and for equal deadlines in the order their attempts entered `PendingConfirmation`.

2.  A timeout is not an event of the tick-time clock, so §9.3 rule 4 and §10.7 rule 8 do not place it. Where one call advances both clocks — a host that drives the monotonic clock from its update, a replay — the runtime first processes every tick-time event that call makes due, then delivers the timeouts due at the new monotonic time.

#### 8.8.2 Transition Table

| From | To | Trigger |
|----|----|----|
| Validating | Commit → Active | Synchronous-only checks and commit succeed. |
| Validating | PendingConfirmation | Async required; synchronous checks pass; reserve an attempt ID. |
| Validating | Granted | Check/commit fails; no partial mutation survives. |
| PendingConfirmation | Commit → Active | Matching attempt succeeds before deadline, mutable requirements still pass, and commit succeeds. |
| PendingConfirmation | Granted (Fail) | Validation failure, deadline expiry, failed recheck, or failed commit. |
| PendingConfirmation | Granted (Cancel) | Cancellation, interruption, ungrant, or owner teardown wins before commit. |
| Speculative Active | Reconciled state | Authoritative success or failure via §13.5; local cost/timing may differ. |

Pending failure/cancellation consumes no authoritative resources. All exits terminalize the attempt exactly once. A terminal result cannot change merely because another callback arrives. A rejected parent attempt rejects dependent predicted children per §13.8.4.

#### 8.8.3 Path A — Server-Authoritative Async Validation (No Prediction)

Validation completion, timeout, cancellation, and commit MUST be serialized on the GC mutation executor. Checking an ID/state on a worker thread and committing later is not sufficient. After the wait, recheck grant/owner validity, tags, cost, cooldown, target eligibility, and any validation-result expiry. Ignore only the current attempt in the pending-conflict check. The recheck and §8.4 transaction cannot yield; two abilities cannot spend the same last resource.

``` typescript
function StartAsyncActivation(spec: AbilitySpec, request: ActivationRequest): void {
  // Runs on the GC mutation executor; SubmitOnce retransmits share request identity.
  if (ReturnExistingOutcomeIfDuplicate(request)) return;
  if (!CanActivateAbility(spec)) { RejectOnce(request); return; }
  const attempt = RegisterPendingAttempt(spec, request, EffectiveTimeout(spec));
  // Register pending state and timer BEFORE invoking a possibly synchronous callback.
  BeginAsyncValidation(attempt.Id, result =>
    GC.EnqueueMutation(() => ResolveValidation(spec, attempt.Id, result)));
}

function ResolveValidation(spec: AbilitySpec, id: AttemptId, result: ValidationResult): void {
  const attempt = GetPendingAttempt(spec, id);
  if (!attempt) return; // A cancelled, B pending: A's result cannot act on B.
  if (!result.ok || MonotonicMillis() >= attempt.Deadline ||
      !RecheckMutableRequirements(spec, id) || !CommitAbility(spec)) {
    TerminalizeBeforeCallbacks(attempt, Rejected); // invalidate ID; cancel timer; cleanup
    PublishOutcomeOnce(attempt);
    return;
  }
  TerminalizeBeforeCallbacks(attempt, Accepted);
  ActivateAbility(spec);
  PublishOutcomeOnce(attempt); // complete group update, including authoritative state
}
```

Commit stages effects and defers reentrant callbacks until terminalization. Cancellation processed before commit invalidates the attempt first, then attempts to abort the remote validation. Aborting is best effort: late results MUST be discarded. Cancellation processed after successful commit follows §8.6’s active-ability cancellation policy, including its cost/cooldown rules (nothing is refunded); it cannot retroactively turn success into an uncommitted attempt.

Remote inventory reservations or purchases require an adapter-defined idempotent reserve/commit/release protocol using the attempt ID. A local gameplay rollback cannot undo an external service transaction. The adapter MUST not treat an irreversible remote operation as speculative client work.

#### 8.8.4 Path B — Client-Side Prediction

Predicting an activation that requires asynchronous validation is an authoring decision, because the client cannot evaluate the validation. When `asyncValidation.predicted == true`, the owning client MAY speculatively commit while the server holds PendingConfirmation. Use exactly the §13.4 request/prediction procedure: capture before any mutation, check eligibility and finite limits, then submit once whether or not prediction was possible. A window guard MUST NOT return before authority submission. The authoritative server commits only after successful validation and rechecking requirements.

Both success and rejection feed the §13.5 reconciliation procedure, using the attempt’s group and authoritative state revision. Success does not mean “no change”: cooldown timing, cost, targets, or intervening server state may differ. Rejection removes the speculative cost, cooldown, tags, and dependent effects. Do not restore an old attempt snapshot over later confirmed changes; rebuild the eligible replay suffix instead.

A group result includes all Sub outcomes (§13.8.4). Parent success with child failure is permitted, but accepted children require accepted ancestors. Pending validation prevents a terminal group result and cannot advance the resolved-input watermark.

#### 8.8.5 Interaction with Cancellation, Interruption, and the Prediction Window

Cancel a pending authoritative attempt by matching ID, invalidate it before cleanup, stop its timer, and emit at most one terminal result. It has no committed cost/cooldown to reverse and no ActivationOwnedTags effect to remove. Stale success, cancellation, and timer callbacks MUST NOT affect a later attempt on the same grant.

Client cancellation of a predicted attempt ends the local activation as §8.6 ends an active ability, inside the speculation: its waiting task is cancelled and its cleanup tasks run, its owned-tags effect is removed, and its presentation stops. The speculative cost and cooldown stay, because the server may already have committed and a cancellation after Commit refunds nothing (§8.6). The client sends an idempotent cancel that names the attempt. The server determines whether cancel or commit won. If cancel won, the attempt’s outcome is Rejected and reconciliation removes the speculative cost and cooldown. If commit won, State carries them.

The cancellation is recorded with the attempt’s identity and is not undone by rollback. Whenever the attempt is replayed, and whenever an installed State still holds it active (State names its attempts, §13.8.6), the client ends it again without cues. A replay ends it immediately after the attempt’s nodes are re-activated, not at the frame where the cancel was first made: the nodes pay their cost and cooldown and keep no owned tags. Ending it again, by replay or in an installed State, is the full local end of §8.6 inside the client’s state: the waiting task is cancelled, the remaining cleanup tasks run and the owned-tags effect is removed; only cues are suppressed. When an installed State holds a pending asynchronous validation request (§8.8) for such an attempt, the client treats that request locally as terminal with outcome `Cancelled` and does not wait for it. A late confirmation therefore MUST NOT resurrect an ended/cancelled local activation or emit its cues again. The record is retired when the attempt’s request has passed the resolved-input watermark and an installed State no longer holds the attempt active, or when the epoch is retired. Terminal information survives local rollback until safe to retire under §13.8.5.

Prediction expiry restores authoritative state and retires speculation; it does not cancel the remote request. Late authority may update state once but cannot execute the activation a second time. An ability whose expected validation delay exceeds the prediction window SHOULD use Path A to avoid routine visual correction.

## 9. Gameplay Effects

### 9.1 Effect Structure

A Gameplay Effect defines a modification to an Actor’s state. Effects are data-only definitions that SHOULD NOT be subclassed.

``` typescript
struct GameplayEffect {
  /** Unique identifier */
  name: string;

  /** Duration behavior */
  durationPolicy: DurationPolicy;

  /** Duration value (if applicable) */
  duration?: MagnitudeDefinition;

  /** Periodic execution settings */
  period?: PeriodicSettings;

  /** Attribute modifications */
  modifiers: Modifier[];

  /** Complex calculations */
  executions: ExecutionCalculation[];

  /**
   * Tags that describe the effect itself. They are never granted to the
   * target; they let rules and tooling classify effects (see below).
   */
  effectTags: Tag[];

  /** Tags granted to the target while active. Not permitted on an Instant effect. */
  grantedTags: Tag[];

  /** Application fails unless the target has ALL of these tags when it is applied */
  applicationRequiredTags: Tag[];

  /** Application fails if the target has ANY of these tags when it is applied (immunity) */
  applicationBlockedTags: Tag[];

  /** Each application removes the target's instances of other effects with these tags (§9.1). Absent = none. */
  removeEffectsWithTags?: Tag[];

  /** Effects applied to the target when an instance expires, not when it is removed (§9.2). HasDuration only. */
  expirationEffects?: string[];

  /** Abilities granted while active */
  grantedAbilities: AbilityGrant[];

  /** Execution policy for multiple instances */
  executionPolicy: ExecutionPolicy;

  /** Optional cap on concurrent instances on one target (§9.6). Absent = unbounded. */
  maxInstances?: integer;

  /** What an application at `maxInstances` does (§9.6). Defaults to Reject. */
  overflowPolicy: OverflowPolicy;

  /**
   * Override conflict resolution priority.
   * When multiple active effects apply an Override modifier to the same
   * Attribute, the effect with the highest `priority` value wins.
   * On equal `priority`, last-applied wins (LIFO).
   * Defaults to 0. Negative values are valid.
   */
  priority: integer;

  /** Gameplay cue tags */
  gameplayCues: Tag[];

  /** Display data for tools and UI. Never changes how the effect applies (see below). */
  metadata?: EffectMetadata;

  /** Short form of metadata.description (§1.3); not written beside it. */
  description?: string;

  /** Another spelling of name (§1.3); not written beside it. */
  id?: string;
}

struct EffectMetadata {
  displayName?: string;
  description?: string;
  icon?: string;
}
```

#### Application (normative)

Applying an effect to a target GC either succeeds and returns a valid handle, or fails, returns the invalid handle and changes nothing — no modifier, tag, ability grant, cue or event. One thing is not undone: the derived seed drawn for the application, when the effect has `executions` (§9.5 rule 3). An effect that declares an `area` is the exception: `ApplyGameplayEffectToSelf` and `ApplyGameplayEffectToTarget` (§4.5) make an area application of it (§17.3), which has no handle of its own. They return the invalid handle though the area application may be made and change its targets; `ApplyGameplayEffectInArea` (§4.5) gives its result.

An application is made to a GC that exists, in the name of an instigator that exists. When the target no longer exists (§4.3), or the instigator the application names no longer exists, no application is made: the call returns the invalid handle, changes nothing, takes no handle (§9.9) and draws no seed (§9.5 rule 3). The same holds for an application that names a GC on another clock (§9.3 rule 4).

An application MUST fail when any of the following holds, tested in this order against the target at the moment of application:

1.  the target does not have all tags in `applicationRequiredTags`;

2.  the target has any tag in `applicationBlockedTags`;

3.  a magnitude cannot be evaluated (§9.4.2: a missing `SetByCaller` key, an unknown Attribute, an Attribute a calculation captures that its side does not register), or the `duration` of a `HasDuration` effect evaluates to a value that is not finite and greater than zero;

4.  a live magnitude of the effect would close a dependency cycle (§9.4.2);

5.  the effect is already at its `maxInstances` on that target and its `overflowPolicy` is `Reject` (§9.6).

An area application (§17.3) is not one application but one per target, and each of them is tested as above against its own target. The GC an area application is made to is not tested unless it is one of the targets. When an area application is made, and when it is not, is §17.3 rule 1.

Tag tests use `MatchesTag` (§7.3). Both tag lists are **application-time** tests only. They are not re-evaluated while the effect is active: an effect that was applied stays applied when the target later loses a required tag or gains a blocked one. Removing an effect in reaction to a tag change is done by whatever applied it — a region on exit (§17.4), an ability’s cleanup task (§10.7), or title logic.

A Modifier whose `attribute` the target GC does not register is **skipped**, and that is not a failure. The Modifier contributes nothing, its magnitude is not evaluated (so it cannot fail test 3), and no error is raised; every other part of the effect — its other Modifiers, granted tags and abilities, cues, duration and period — applies as usual, on the application and on each periodic execution. An area or region effect meets targets its author cannot list: a lava region that burns `Health` and grants `State.Debuff.Burning` gives a crate with no `Health` the tag and nothing else. An effect that must not land on such a target says so with `applicationRequiredTags`.

#### Removal on application (normative)

An effect MAY list `removeEffectsWithTags`. Each successful application of it to a target then removes effects from that target.

1.  **Which instances.** An instance *matches* when its effect lists, in `grantedTags` or in `effectTags`, a tag that is one of the listed tags or a descendant of one (the hierarchy of §7.3, whole segments). Matching reads the effect’s definition, so a waiting instance (§9.6) matches as a running one does. Three things never match: an instance of the applying effect itself, whose instances its execution policy governs (§9.6); a runtime-generated effect (§9.7), which ends with its source; and an instance on another GC.

2.  **When.** The removal follows the application. The application is made first and is complete, with its events dispatched (§9.8 rule 1): an `Instant` effect has made its write, and a durational effect is active, or queued, or has merged, with its execution on application made. What those events run comes first too: a handler of them, and a `WaitTagAdded` or `WaitTagRemoved` the application completes (§10.7) with the tasks after it, with whatever they apply. Then the matching instances the target holds at that moment are removed, before anything else of the instant is processed. The application and its removals are one operation (§14.2).

3.  **Every successful application.** A merge (§9.6), an application that is queued and one that refreshes at the cap remove as an application that starts an instance does. The removal is made when the application is made, not when a waiting instance starts, and not at a restore (§14.4). A periodic execution removes nothing: it is not an application.

4.  **A failed application removes nothing** (§9.1: it changes nothing). So an immune target keeps its effects.

5.  **Order.** The instances are removed together (§9.6 rule 5): the waiting ones first, in the order they were applied, then the running ones, in the order they became active, whatever their effects. Every instance of a matching effect that the target held when the removal began is removed, so none of those waiting instances starts. Each removal is an ordinary one (§9.8 rule 4), with its events and cue notifications. An instance of the set that has already ended when its turn comes, removed by an earlier removal of the set (a cleanup task, say), is skipped: it is not removed twice and sends nothing more. An instance applied while the removal is in progress is not part of it; one that waits behind a removed instance starts as §9.6 says.

6.  **A removal is not an expiry.** An instance removed this way ended by removal.

7.  **Area.** Each application of an area application (§17.3 rule 6) removes on its own target, at its turn, before the next target’s application begins. The GC an area application is made to loses nothing unless it is a target.

#### Effect-level tags

`effectTags` describe the effect; `grantedTags` change the target. The two never mix: an entry in `effectTags` is not added to the target’s tag container. This specification reserves two effect-level tags, and they are only ever read from `effectTags`:

- `Gameplay.Effect.AuthoritativeOnly` — the effect is never applied speculatively by a predicting client (§13.7).

- `Gameplay.Effect.Persistent` — a mark for a title’s own persistence filter (§14.3.2).

Titles MAY define further effect-level tags for their own classification (a damage type, a dispel category).

#### Metadata

`metadata` is display data: the name, description and icon a status bar, a tooltip or an editor shows for the effect. It is optional, and a runtime MUST NOT let it change application, timing, modifiers, tags or events: two effects that differ only in `metadata` behave the same.

### 9.2 Duration Policies

| Policy | Base Value | Current Value | Persistence |
|----|----|----|----|
| `Instant` | Modified | Recalculated | Permanent change |
| `HasDuration` | Unchanged by its modifiers; modified by its periodic executions (§9.3) | Modified | Temporary (until expiry); periodic executions are permanent |
| `Infinite` | Unchanged by its modifiers; modified by its periodic executions (§9.3) | Modified | Temporary (until removed); periodic executions are permanent |

Instant Effects  
Modify the Base Value immediately and permanently. The Effect does not remain "active" after application. Classic examples: damage, healing, permanent stat increases.

HasDuration Effects  
Modify the Current Value for a specified duration. When the timer expires, the modifier is removed and the attribute reverts. Classic examples: buffs, debuffs, temporary bonuses.

Infinite Effects  
Modify the Current Value indefinitely until explicitly removed. Classic examples: passive auras, equipment bonuses, persistent status effects.

`durationPolicy` MAY be left out: an effect without it is `HasDuration` when it has a `duration`, and `Instant` when it has none. `Infinite` is always written. Such an effect is the same document as the one with the inferred policy written, so a runtime MUST read them alike, and every rule for that policy holds for it. An effect with a `period` writes a `duration` or `durationPolicy: Infinite`; one with a `period` and neither `duration` nor `durationPolicy` is invalid.

`duration` MAY also be written as a group, an object without `type` that holds `policy`, `seconds` or both: `duration: {policy: HasDuration, seconds: 5}` is `durationPolicy: HasDuration` with `duration: 5`, `{policy: Infinite}` is `durationPolicy: Infinite`, and `{seconds: 3}` is `duration: 3` with the policy inferred as above. `policy` takes the values of `durationPolicy`, and `seconds` is a number above 0; a magnitude object stays in the long form. The group is the same document as that long form, so a runtime MUST read them alike, and every rule of the long form holds for it: a group is not written beside `durationPolicy`, an empty group is invalid, and `policy: HasDuration` needs `seconds`. Time in a document is in tick-time units (see the note below). The key is named `seconds` because a real-time title passes seconds; the number it holds is a count of tick-time units like every other duration. A turn-based title writes the number forms (`duration: 3`, `period: 1`), so that no key says seconds.

A durational effect that declares a `period` (§9.3) is the exception to "Base Value unchanged": its `Add`, `AddPost` and `Override` modifiers are not held as Current-Value modifiers. Each periodic execution writes them to the Base Value like an Instant effect, and those writes do **not** revert when the effect ends. Its `Multiply` modifiers, if any, are never executed: they stay ordinary Current-Value modifiers for as long as the effect is active (§5.2). This is what makes a damage-over-time effect deal damage rather than lend it.

> [!NOTE]
> `HasDuration` timers and periodic intervals (§9.3) advance in the runtime’s **tick time** — the elapsed amount passed to each update — not in any built-in notion of "turn." A **turn- or phase-based title** (a card battler, a tactics grid) represents each turn as a discrete advance: it ticks the system by one fixed turn-step at end-of-turn — so a status authored to last `N` expires after `N` turn-steps — and it does **not** **also** advance those same effects with per-frame time, which would age turn-scoped statuses mid-turn. In other words the **unit** of a duration is whatever unit the title advances the runtime by: real-time titles pass seconds; turn-based titles pass one step per turn. This keeps the effect model usable for both without a separate "turns" concept, but the title MUST drive a single, consistent clock.

#### Expiration effects (normative)

A `HasDuration` effect MAY list `expirationEffects`: the names of effects applied to its target when one of its instances expires. "When the stun expires, apply a short immunity": `GE_Stun` lists `GE_StunImmunity`, which grants the tag `GE_Stun` names in `applicationBlockedTags`.

1.  **Expiry only.** The applications are made when an instance ends because its duration ran out (§9.3). They are not made when it ends by removal: an explicit removal, also one processed at the instant of the expiry (§9.3 rule 6); the removal of §9.6 at the cap; a removal on application (§9.1); a region exit (§17.4); the destruction of its GC (§4.3). An instance removed while it waits in a queue never ran and applies nothing. A `RunInMerge` instance expires once, at its latest end.

2.  **When.** The expiry is processed first and is complete: the execution due at it has fired (§9.3 rule 2), the instance is removed with its grants, modifiers and tags, its events and cue notifications are dispatched (§9.8 rule 4), and under `RunInSequence` its successor has started (§9.6). Then the effects are applied, in listed order, each application complete before the next. Then the next expiry of the instant is processed. The expiry and its applications are one operation (§14.2).

3.  **Each is an ordinary application** to the GC the instance was on, at the instant of the expiry: the tests of §9.1, the execution policy of the applied effect, its own events and cues. An instance it starts became active at that instant and ranks after every instance already active (§9.3 rule 4). One that fails changes nothing and stops no other. An effect listed twice is applied twice. An effect that declares an `area` is applied as an area application made to that GC (§17.3).

4.  **What it carries.** The application is made with what the expired instance held: its `Level`, its `SetByCaller` magnitudes, its instigator and its source ability (§9.9). It supplies no `WorldOrigin`, `EffectCauser`, `SourceObject` or `HitResult`. When the instance has no instigator (a region applied it, §17.4, or its instigator no longer exists, §4.3), the application is made with no instigator, as a region’s is: a `Source` read reads the target (§9.4.2), and an area application is not made (§17.3 rule 1).

5.  **The seed.** When the applied effect has `executions`, its seed comes from the target GC’s controller stream (§9.5 rule 3).

6.  **No caller.** The handle of each application is returned to no caller. The host learns of the instance from the application’s events, and removes it by its name (§4.5) or by a tag (§9.1).

7.  **Chains.** An applied effect may itself list `expirationEffects`, and may be the effect that expired. An instance that an expiry applied, whether it started at once or waited first under `RunInSequence`, and that expires at the same instant as that expiry (§9.3 rule 7), applies none of its `expirationEffects`. So a chain makes at most one link in an instant, and ends there: the applications that were not made are not made later. Two effects that list each other, with durations longer than the time resolution, alternate for as long as nothing removes them. Content whose chain depends on a duration at or below the time resolution is not portable.

8.  **An unknown name.** An entry that names no effect the runtime has is an authoring error. The runtime reports the effect and the entry, and that entry applies nothing; the effect behaves as if the entry were absent.

The expired instance is gone before anything is applied. So an applied effect that grants a tag the expired one granted, when no other instance holds that tag, takes its count from `0` back to `1`: `OnTagChanged` is dispatched twice, removed then added (§7.2), and a cue tag the two share sends `Remove`, then `Add` (§12.4).

### 9.3 Periodic Execution

Effects with duration (HasDuration or Infinite) MAY execute periodically:

``` typescript
struct PeriodicSettings {
  /** Time between executions */
  period: float;

  /** Execute immediately on application? */
  executeOnApplication: boolean;
}
```

A `period` MAY be written as a number: `period: 1.0` is the short form of `period: { period: 1.0 }`. It is the same document as that long form, so a runtime MUST read them alike. In the object, `seconds` is another spelling of `period`, in the same tick-time units (§9.2): `period: {seconds: 1.0, executeOnApplication: true}` is `period: {period: 1.0, executeOnApplication: true}`. Exactly one of the two is written.

Periodic effects behave like repeated Instant effects within a duration container. A periodic effect’s `Add`, `AddPost` and `Override` modifiers are not Current-Value modifiers: each execution writes them to the Base Value (§5.2), and those writes are permanent.

#### Timing (normative)

Let $`t_0`$ be the time the instance became active, $`P`$ its period and $`D`$ its duration.

1.  **Schedule.** Execution $`n`$ ($`n = 1, 2, \dots`$) is due at exactly $`t_0 + n \times P`$. The schedule is computed from the activation time, not by accumulating frame deltas, so the number of executions does not depend on the update step. `executeOnApplication: true` adds one execution at $`t_0`$, performed as part of the application itself.

2.  **Tick at expiry.** An execution due at the instant the effect expires fires **before** the effect is removed. A `HasDuration` effect therefore executes $`\lfloor D / P \rfloor`$ times, plus one with `executeOnApplication`. `GE_Poison` below executes 10 times, at t = 1 … 10, for 50 damage.

3.  **Catch-up.** An update that advances time past several due executions performs each of them; none is dropped or merged.

4.  **Order.** Due executions and expiries are processed in ascending order of due time. At the same due time, every periodic execution precedes every expiry, and within each group effects are processed in the order they were applied to the target — for an instance that waited in a `RunInSequence` queue, the order in which it started running (§9.6). The applications an expiry makes (§9.2) are made as part of it, before the next expiry. An effect application made at that same instant is processed before both: a re-application landing exactly on a `RunInMerge` instance’s end extends it, and an Instant write landing exactly on a buff’s expiry is still made under the buff. An ability task whose wait is due at that instant completes after such applications and before the executions and expiries (§10.7). A runtime MUST produce the same result for one update of 1.0 as for ten updates of 0.1. Where regions exist, this holds for given region evaluation instants: those instants are inputs of a run, and an evaluation’s applications and removals are calls made at its instant (§17.4).

    GCs that can affect one another share one tick-time clock, and this rule orders the events of all of them together, not GC by GC. A GC names as instigator, as supplied target or as the source of a magnitude only a GC on its own clock: an application or an activation that names another fails and changes nothing (an application is not made, §9.1). At one due time every periodic execution, on whichever GC, precedes every expiry, on whichever GC; within each group the instances are processed in the order they became active, across all the GCs. The order in which the GCs were created plays no part. So a buff that expires on one GC at the instant a periodic execution on another GC reads it (a live magnitude, §9.4.2) still counts for that execution, as it does when both are on one GC.

5.  **Operations.** An execution applies `Add`, `AddPost` and `Override` modifiers to the Base Value; `Multiply` modifiers of a periodic effect are not applied on executions and remain Current-Value modifiers while the effect is active (§5.2). The results of the effect’s Execution Calculations are written in the same Base Value write, after the Modifiers (§5.2, §9.5).

6.  **Removal.** An explicit removal at the same instant as a due execution or expiry is processed after applications and before executions: an effect removed at an instant performs none of the scheduled executions due at it. The execution added by `executeOnApplication` is not one of them: it is part of the application (rule 1), so an effect applied and removed at the same instant has executed once.

7.  **Same instant.** The rules above compare due times that are exact, given the `period` and `duration` an effect resolves to, while a runtime computes them in finite precision. Two due times are **the same instant** when they differ by no more than the runtime’s **time resolution**; further apart, they are different instants and are processed in ascending order (rule 4). A runtime MUST document its time resolution, and:

    - an execution that rule 1 places on its own effect’s expiry ($`n \times P = D`$) MUST be the same instant as that expiry, whatever residue the runtime’s arithmetic leaves. `period: { period: 0.1 }` with `duration: 0.3` executes three times (rule 2), although $`3 \times 0.1`$ is greater than $`0.3`$ in binary floating point;

    - the time resolution MUST be less than the shortest `period` the runtime accepts, so that two executions of one instance are never the same instant, and SHOULD NOT exceed $`10^{-6}`$ of the shortest `period` or `duration` among the effects whose due times are compared;

    - the time resolution MUST NOT depend on how long an effect has been active or on how many times it has executed. It MAY scale with the magnitude of the clock, as the precision of the clock does.

> [!NOTE]
> The time resolution absorbs the residue of arithmetic, not the loss of an authored value. A runtime that stores a `period` of 0.1 in single precision holds 0.100000001…, so execution $`n`$ is due $`n \times 1.5 \times 10^{-9}`$ late. By the hundredth execution that is more than a millionth of the period, and widening the time resolution to hide it would make the resolution grow with the age of the effect. Store `period` and `duration` in double precision, or recover the decimal the author wrote.
>
> Two runtimes with different time resolutions can order differently two events that are closer together than the larger of the two. Content whose outcome depends on the order of such events is not portable.

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_Poison"
durationPolicy: HasDuration
duration:
  type: ScalableFloat
  value: 10.0
period:
  period: 1.0
  executeOnApplication: false
modifiers:
  - attribute: "Health"
    operation: Add
    magnitude:
      type: ScalableFloat
      value: -5.0  # 5 damage per second
```

> [!NOTE]
> Each periodic execution is an independent Instant application to the Base Value (§5.2) and is therefore subject to the Attribute’s bounds (§5.4) **on its own**. When more than one periodic (or Instant) Effect modifies the same clamped Attribute, the bound is applied **after each execution** — never once over their net sum. At a bound the result is consequently order-sensitive and generally differs from summing the deltas and clamping once.
>
> *Example:* `Health` is clamped to `[0, 100]` and currently `100`. In one tick a `+10` regeneration and a `−30` poison both execute. Regen first: `min(100, 100+10)=100`, then `100−30=70`. Poison first: `100−30=70`, then `min(100, 70+10)=80`. Summing-then-clamping would give `min(100, 100+10−30)=80`. The three disagree only because a bound is reached mid-sequence.
>
> The order is fixed by rule 4 above — application order — so the outcome is reproducible across runtimes. To make opposing periodics commute at a bound, model them as a single net-magnitude periodic Effect, or leave the Attribute unclamped and clamp on read.

### 9.4 Modifier Specification

#### 9.4.1 Operations

| Operation | Semantics | Pipeline Step | Magnitude convention |
|----|----|----|----|
| `Add` | Pre-multiply flat additive | Step 2 | Absolute delta (e.g., `+10` adds 10) |
| `AddPost` | Post-multiply flat additive | Step 5 (very rare) | Absolute delta |
| `Multiply` | Channel-aggregated factor | Step 4 | Factor: `1.25` = +25%, `0.75` = −25%, `1` = no change. Modifiers in the same `channel` add their bonuses (magnitude − 1); channel effective factors multiply across channels. See §5.3 Channel Aggregation. |
| `Override` | Replace value | Step 6 | Absolute replacement value |

> *Note:* There is no `Divide` operation. A 50% reduction is expressed as `Multiply` with magnitude `0.5`. This eliminates the divide-by-zero edge case.

`op` is another spelling of `operation`: a Modifier writes exactly one of the two, and a runtime MUST read them alike. The operation MAY be written with its first letter in lower case (`add`, `addPost`, `multiply`, `override` are `Add`, `AddPost`, `Multiply`, `Override`); this holds for this property only, not for other enumerated values.

The magnitude of a `Multiply` modifier is the factor whatever its type (§9.4.2): a static `value`, what a curve gives, the result of an `AttributeBased` formula or of a `CustomCalculation`, the value a caller sets. An `AttributeBased` magnitude that gives +1% for each point of `Strength` is `coefficient: 0.01` with `postMultiplyAdditive: 1`.

``` typescript
struct Modifier {
  /** Target attribute */
  attribute: AttributeReference;

  /**
   * Modification operation.
   * - Add:      Pre-multiply flat additive (pipeline step 2)
   * - Multiply: Factor, channel-aggregated as 1 + Σ(f − 1) (pipeline step 4)
   * - AddPost:  Post-multiply flat additive (pipeline step 5; very rare)
   * - Override: Replace the computed value entirely (pipeline step 6)
   */
  operation: ModifierOperation;

  /** Another spelling of operation; not written beside it. */
  op?: ModifierOperation;

  /** Magnitude calculation */
  magnitude: MagnitudeDefinition;

  /**
   * Optional aggregation channel name for `Multiply` modifiers.
   *
   * Semantics (see §5.3 Channel Aggregation for the full formula):
   * - Modifiers with the SAME channel add their bonuses (magnitude − 1) together before
   *   the channel's effective factor (1 + sum) is computed.
   * - Modifiers in DIFFERENT channels produce independent factors that
   *   multiply against each other.
   * - A modifier with no channel is in its own implicit singleton channel:
   *   its factor is its magnitude.
   *
   * Example — two gear bonuses and one legendary power:
   *   GE_FireDmg:    Multiply 1.20 channel:"DamageBonuses"
   *   GE_EliteDmg:   Multiply 1.15 channel:"DamageBonuses"
   *   GE_Legendary:  Multiply 1.50 channel:"LegendaryPowers"
   *   → effective factor = (1 + 0.20 + 0.15) × 1.50 = 1.35 × 1.50 = 2.025
   *   vs. each in a channel of its own: 1.20 × 1.15 × 1.50 = 2.07  (higher, causes power creep)
   *
   * Ignored on `Add`, `AddPost`, and `Override` modifiers.
   */
  channel?: string;
}
```

#### 9.4.2 Magnitude Calculation Types

ScalableFloat  
Static value, curve lookup, or both.

``` yaml
magnitude:
  type: ScalableFloat
  value: 25.0                 # Static value
  curve: "DamageCurve"        # Optional curve lookup
  curveInput: "Level"         # Curve x-axis (default: Level)
```

The result is `value` when only `value` is present, `Curve(x)` when only `curve` is present, and `value × Curve(x)` when both are. `x` is selected by `curveInput`; `Level` — the `EffectSpec.Level` of the application (§9.9) — is the default and the only input this specification defines.

A magnitude MAY be written as a number, a `duration` included: `magnitude: 25.0` is the short form of `magnitude: { type: ScalableFloat, value: 25.0 }`. It is the same document as that long form, so a runtime MUST read them alike, and every rule for a static `value` holds for the number.

A curve is a named table of points, each an input `in` and the output `out` the curve has there. It is data, written as a `curve` entity (§9.10):

``` yaml
name: DamageCurve
points:
  - { in: 1,  out: 25 }
  - { in: 5,  out: 60 }
  - { in: 10, out: 90 }
```

The rules for curves (normative):

1.  `curve` names a curve by its `name`, wherever a magnitude is written: on a Modifier, on `duration` and on `area.radius`. A `period` is a plain number and reads no curve.

2.  Curve names are unique within a data set. A runtime MUST refuse every curve of a repeated name: it does not choose one.

3.  `points` are in strictly ascending `in`: no two points share an `in`, and none comes before a smaller one. The schema cannot express this. A runtime MUST refuse a curve whose points are not.

4.  A refused curve does not stop the data set from loading. The runtime reports the curve and the reason when it loads the data, and a magnitude that names the curve then names a curve the runtime cannot resolve.

5.  `Curve(x)` is the first point’s `out` when `x` is at or below the first point’s `in`, and the last point’s `out` when `x` is at or above the last point’s `in`. Between two neighbouring points `(In0, Out0)` and `(In1, Out1)` it is the linear interpolation `Out0 + (Out1 - Out0) × (x - In0) / (In1 - In0)`. A curve with one point is that point’s `out` for every `x`.

6.  A reference to a curve the runtime cannot resolve fails the application (§9.1).

With the curve above, `Curve(1)` is `25`, `Curve(3)` is `42.5`, `Curve(10)` and `Curve(40)` are `90`, and `Curve(0)` is `25`. A curve depends only on `x`, so a magnitude that uses one changes only when the `Level` of its application does (§9.6).

AttributeBased  
Derived from another attribute.

``` yaml
magnitude:
  type: AttributeBased
  backingAttribute: "Strength"
  source: Target              # Source | Target
  coefficient: 1.5
  preMultiplyAdditive: 0.0
  postMultiplyAdditive: 10.0
  snapshot: false             # Optional; default false (live)
  # Result = (AttributeValue + PreAdd) * Coefficient + PostAdd
```

`AttributeValue` is the backing Attribute’s Current Value. `source` selects the GC it is read from: `Source` (the default) is the instigator, `Target` is the GC the effect is applied to. When the effect never had an instigator (a region-applied effect, §17.4, or one applied at the expiry of an instance that has none, §9.2), `Source` reads from the target. An instance whose instigator no longer exists does not: its late `Source` reads keep their last value (below).

When the value is read depends on how the magnitude is used:

- On an `Instant` effect, and on the `Add`, `AddPost` and `Override` modifiers that each periodic execution writes (§9.3), the magnitude is evaluated at that execution, unless it is `snapshot: true` (below). A `CustomCalculation` magnitude is evaluated at application only (below).

- On a modifier held as a Current-Value modifier — that of a durational, non-periodic effect, or a `Multiply` modifier of a periodic effect (§9.2) — the magnitude is **live** by default: it is re-evaluated whenever the backing Attribute’s Current Value changes, and the modified Attribute recalculates. This is how a derived Attribute follows its source (§6.4). When the source GC no longer exists, the magnitude keeps the value it had at that moment and is no longer live: it creates no dependency. For a destroyed GC that moment is step 2 of the cleanup (§4.3), after its attempts are cancelled and before its own effects are removed. Removing the effects of a GC that is being destroyed therefore changes no value on another GC.

- `snapshot: true` evaluates the magnitude once, when the effect is applied, and keeps it for the effect’s lifetime; a `RunInMerge` re-application captures it again (§9.6). The captured value is part of the effect’s persisted state (§14.3).

A **late `Source` read** is a read of an instigator’s Attribute that an instance makes other than once at application: a live `Source` magnitude, a `Source` magnitude without `snapshot` evaluated at a periodic execution, and a `Source` capture with `CaptureTime: OnExecution` (§9.5). A `CustomCalculation` magnitude never makes one, whatever its calculator read (below). When the instigator GC no longer exists, every late `Source` read of the instance keeps a last value: for each Attribute of the instigator the instance can still read, its Current Value at the moment the instigator stopped existing (for a destroyed GC, step 2 of the cleanup, §4.3). There is one value per Attribute, and every later read of that Attribute by that instance uses it: a magnitude evaluated at a later execution uses it, an `OnExecution` capture returns it. A poison whose damage reads its caster’s `AttackPower` at each tick goes on dealing the damage of the caster’s last `AttackPower`, and never reads its victim’s.

A live magnitude creates a dependency from the modified Attribute to the backing Attribute. These dependencies, together with attribute-referenced bounds (§5.4), MUST NOT form a cycle.

A runtime checks this when an effect is applied. It adds the dependencies of the effect’s live magnitudes to those that stand already, from other live magnitudes and from attribute-referenced bounds, on every GC involved: a backing Attribute read from another GC links the two GCs. If they would form a cycle, the application fails (§9.1). A live magnitude whose backing Attribute is the Attribute it modifies, on the same GC, is a cycle by itself. Only live magnitudes create dependencies: a `snapshot` magnitude, a `CustomCalculation` magnitude, an `Instant` effect and the `Add`, `AddPost` and `Override` modifiers of a periodic effect, which its executions write (§9.3), read the backing Attribute once and create none. The `Multiply` modifiers of a periodic effect stay Current-Value modifiers (§9.2), so a live magnitude on one is a dependency like any other. A `RunInMerge` re-application is checked the same way, against the dependencies the instance would have after the merge (§9.6). An instance that waits in a `RunInSequence` queue contributes no modifiers yet (§9.6), but the dependencies of its live magnitudes stand from the moment it is queued until it ends or is removed from the queue. The check made at application is therefore final: nothing can fail when the instance starts running. A load checks a restored state the same way, once, over all its running and waiting instances (§14.4).

An effect’s `duration` and `area.radius` are evaluated once, at application, whatever their type. `snapshot` therefore changes nothing on them. An `area.radius` is evaluated once for the whole area application, before its query (§17.3 rule 2): `source: Target` reads the GC the application is made to, since its targets are not known yet. Like a `duration`, it has to come out finite and greater than zero; when it does not, the area application is not made. A `duration` has to come out finite and greater than zero: the schema requires it of a static `value`, and an evaluated one that is not — a backing Attribute at `0`, say — fails the application (§9.1) and never yields an instance that ends at once.

Two rules fix the moment of evaluation where it could otherwise be read two ways:

- **Evaluate, then write.** All the magnitudes of one execution — an `Instant` application or one periodic execution — are evaluated before any of its Modifiers is written; a `snapshot` or `CustomCalculation` magnitude uses the value kept at application. Its Execution Calculations run in that same step, and their results are written after the Modifiers (§9.5). A Modifier whose magnitude reads an Attribute that another Modifier of the same effect writes sees the value from before the execution, whatever the authored order. This is also what lets an application that fails test 3 of §9.1 change nothing.

- **A queued instance is evaluated when it is queued.** Everything this section evaluates "at application" — a `snapshot` magnitude, a `CustomCalculation` magnitude, `duration` — is evaluated when the application is made, together with the `Level`, `SetByCaller` magnitudes and context it carries (§9.9), also when the instance then waits in a `RunInSequence` queue (§9.6). Only its clocks wait: the duration starts to run down, and the period schedule starts, when it becomes the running instance. It keeps the values evaluated when it was queued: nothing is evaluated again when it starts running. A queued instance therefore never depends on a source GC that may be gone by the time it starts. Its live magnitudes are checked for cycles when it is queued, too (see above).

  CustomCalculation  
  Custom Modifier Magnitude Calculator (MMC).

``` yaml
magnitude:
  type: CustomCalculation
  calculatorClass: "MMC_CriticalDamage"
```

A `CustomCalculation` magnitude is evaluated once, when the effect is applied, and the instance keeps the value for its life. Every periodic execution and every recalculation uses the kept value: the calculator is not run again. The evaluation comes before any execution made on application, so on a periodic effect with `executeOnApplication` that execution and every later one use the same value. On an `Instant` effect that one evaluation is its execution. A `RunInMerge` re-application evaluates it again, like a `snapshot` magnitude (§9.6). The magnitude is never live: it creates no dependency and is not part of the cycle check. `snapshot` beside it changes nothing. What the calculator may read when it runs is an engine seam (§15.5). The kept value is part of the effect’s persisted state (§14.3.2).

SetByCaller  
Runtime-provided value via EffectSpec. If the spec carries no magnitude for `dataTag` when the effect is applied, the application fails (§9.1); a missing key is never read as `0`.

``` yaml
magnitude:
  type: SetByCaller
  dataTag: "Damage.Base"      # Lookup key
```

Usage:

``` typescript
const spec = MakeOutgoingSpec(damageEffect, level);
spec.SetByCallerMagnitude("Damage.Base", calculatedDamage);
ApplyGameplayEffectToTarget(target, spec);
```

### 9.5 Execution Calculations

Execution Calculations provide full access to source and target attributes for complex, multi-attribute logic.

``` typescript
abstract class ExecutionCalculation {
  /** Attributes to capture from source */
  SourceCaptureDefinitions: AttributeCapture[];

  /** Attributes to capture from target */
  TargetCaptureDefinitions: AttributeCapture[];

  /**
   * Whether this calculation may run inside a client-side prediction
   * (§13.4). Defaults to `true`. A calculation that consumes randomness
   * MUST either draw it from `context.RNG` (the deterministic, seeded
   * stream — see "Randomness in Execution Calculations" below) so it
   * stays predictable, or set this to `false` to declare that it
   * requires server authority and cannot be predicted. When `false`,
   * the activation that applies this calculation's effect is not
   * predicted: the client awaits the authority's result (§13.4).
   */
  Predictable: boolean;  // default: true

  /** Perform the calculation */
  abstract Execute(
    source: CapturedAttributes,
    target: CapturedAttributes,
    context: EffectContext
  ): ModifierResult[];
}

struct AttributeCapture {
  Attribute: AttributeReference;
  CaptureTime: CaptureTime;  // OnApplication | OnExecution
}

struct ModifierResult {
  Attribute: AttributeReference;
  Operation: ModifierOperation;  // Add | Multiply | AddPost | Override
  Magnitude: float;
}
```

*Capture vs Snapshot Semantics*

- `OnApplication`: Attribute value is captured when Effect is first applied

- `OnExecution`: Attribute value is captured each time Effect executes. A `Source` capture of this kind is a late `Source` read: once the instigator no longer exists it returns the last value (§9.4.2)

Whatever its `CaptureTime`, a capture of an Attribute that the side it names does not register fails the application under test 3 of §9.1, and a `Source` capture of an effect that never had an instigator (a region-applied effect, §17.4, or one applied at the expiry of an instance that has none, §9.2) reads the target, as a `Source` magnitude does (§9.4.2). A `RunInMerge` merge takes the `OnApplication` captures again, and the instance keeps the stream of its first application (§9.6, rule 3 below).

Example: Armor Penetration Calculation

``` typescript
class ExecCalc_PhysicalDamage extends ExecutionCalculation {
  SourceCaptureDefinitions = [
    { Attribute: "AttackPower", CaptureTime: OnExecution },
    { Attribute: "ArmorPenetration", CaptureTime: OnExecution }
  ];

  TargetCaptureDefinitions = [
    { Attribute: "Armor", CaptureTime: OnExecution }
  ];

  Execute(source, target, context): ModifierResult[] {
    const attackPower = source.Get("AttackPower");
    const armorPen = source.Get("ArmorPenetration");
    const targetArmor = target.Get("Armor");

    const effectiveArmor = Math.max(0, targetArmor - armorPen);
    const damageReduction = effectiveArmor / (effectiveArmor + 100);
    const finalDamage = attackPower * (1 - damageReduction);

    return [{
      Attribute: "Health",
      Operation: Add,
      Magnitude: -finalDamage
    }];
  }
}
```

*When a calculation runs and how its results are written (Normative)*

1.  **Execute before any write.** In one execution (an `Instant` application or one periodic execution), every magnitude of the effect’s `modifiers` is evaluated (a `snapshot` or `CustomCalculation` magnitude uses the value kept at application), every `OnExecution` capture is read and every `Execute` is called before anything of that execution is written (§9.4.2). The calculations run in declaration order, which is also their draw order (rule 3 of "Randomness in Execution Calculations" below). A calculation therefore sees the values from before the execution, also for an Attribute the effect’s own `modifiers` write. A Modifier’s magnitude does not see what a calculation returns.

2.  **Order of the writes.** Then the execution makes its one Base Value write (§5.2). Its operations are applied in this order, with no clamp between two of them: first the effect’s `modifiers` in authored order, then the results of each calculation, calculations in declaration order, the results of one calculation in the order `Execute` returned them.

3.  **How a result is written.** A result is written to the Base Value as an Instant Modifier is (§5.2), whatever the effect’s duration policy: `Add` and `AddPost` add, `Override` sets, and `Multiply` multiplies the Base Value by the result’s `Magnitude`. A result is made by one execution and is never held as a Current-Value modifier. The rule of §9.3 rule 5 that keeps a periodic effect’s `Multiply` off its executions is about the effect’s `modifiers`, not about results. A result whose `Attribute` the target GC does not register is skipped, as a Modifier is (§9.1).

4.  **Same rule for every effect.** An effect with `executions` and no `modifiers` follows these rules, and so does one with both. An execution with no calculation is unchanged.

For example, an `Instant` effect has a Modifier `Override Health 50` and a calculation that reads the target’s `Health` and returns `Add Health -Health/10`. With `Health` at 100 before the execution, the calculation reads 100 and returns `Add Health -10`. The operations give 50, then 40.

For another example, `Health` is at 100 with a maximum of 100. An `Instant` effect has a Modifier `Add Health 50` and a calculation that returns `Add Health -60`. The operations give 150, then 90, and the write clamps once: `Health` is 90, not 40.

*Randomness in Execution Calculations (Normative)*

Execution Calculations frequently make randomized decisions — a critical-hit roll, a random damage spread, a proc chance. Because the same calculation runs on a predicting client (§13.4) and on the authoritative server, naive randomness drawn from an ambient global (e.g. a bare `RandomFloat()`) will diverge: at `CriticalChance = 0.5` the client mispredicts the crit roughly half the time, forcing a visible rollback (§13.5) on every disagreement. The following rules make randomness in Execution Calculations deterministic and reproducible across client and server.

1.  **Seeded, deterministic stream.** Any randomness consumed during a **predicted** Execution Calculation MUST be drawn from the deterministic RNG stream exposed as `context.RNG`. That stream is the effect stream of rule 3. Under prediction it descends from the activation’s `PredictionKey.Seed` (§13.8.1) by the steps of rule 3 alone, so that the predicting client and the authoritative server, starting from the same server-coordinated seed, produce identical results and no rollback is caused by RNG drift alone.

2.  **No ambient randomness.** Implementations MUST NOT consume gameplay-affecting randomness during prediction from any source other than `context.RNG` (this mirrors the prohibition in §13.8.1). A bare `RandomFloat()`-style global, a thread-local PRNG, wall-clock time, or any other non-seeded source MUST NOT be used for a roll that influences gameplay state.

3.  **Streams and their holders (reproducibility).** A stream is one position in one sequence of the profile (§9.5.1). The runtime owns every stream. Each stream has exactly one holder and is part of that holder’s state: it is created with the holder, checkpointed with it, saved with it (§14.3.6), and released when the holder ends. A stream has no name of its own; where one is needed it is named by its holder. There are three kinds:

    - The *controller stream*. Each GC holds one. It is the stream of the Seed the GC is given when it is created, and Sub 0. On a network the authority gives the Seed; in standalone play the host does (rule 5).

    - The *activation stream*. Each attempt that commits holds one. For an attempt with a `PredictionKey` it is the stream of (`Seed`, `Sub`) (§13.8.1). An attempt with no `PredictionKey` (standalone play, an activation the authority starts, a request whose seed is missing, §13.4) takes a derived seed (§9.5.1) from its GC’s controller stream at the start of Commit; its stream is the stream of that seed and Sub 0. An attempt that does not commit draws nothing.

    - The *effect stream*. Each application of an effect that has `executions` is given one: the stream of a derived seed and Sub 0. The applier draws that seed. When a Commit or a task of an activation makes the application, the seed comes from that activation’s stream. Every other application (by the host, by a region, by a controller’s startup effects) takes it from the target GC’s controller stream. The seed is drawn before the application tests of §9.1 and whatever their result: an application that fails, is queued or is merged has drawn its seed. An area application (§17.3) draws nothing of its own. Each of its applications draws its seed as any application does, at its turn, in the order of §17.3 rule 5; a target cut by `maxTargets` has no application and draws nothing. An area application that is not made has made no application and has drawn nothing. An effect without `executions` draws no seed and has no stream. A durational effect with `executions` and no `period` never executes, so its calculations never run; its application still draws a seed, and its instance holds a stream. An `AuthoritativeOnly` effect that a predicting client refuses to apply (§13.7) has drawn its seed on that client all the same, since the seed is drawn before every test, so client and authority stay at the same position of the stream.

    `context.RNG` is the effect stream of the application being executed. A calculation never reads a controller stream or an activation stream: those give derived seeds and nothing else. An Instant effect’s stream lives for its one execution. A `HasDuration` or `Infinite` instance holds its stream for as long as it exists, the time it waits in a queue included (§9.6), and every execution it makes continues it. A `RunInMerge` instance keeps the stream of its first application; the seed of a merged application is drawn and unused. Creating a fresh stream for every `Execute()` is forbidden, and so is one stream drawn by two holders.

    A stream’s position is state like any other of its holder, so whatever undoes the holder’s state undoes its draws. When a commit transaction fails and rolls back its staged effects (§8.3, §8.8), the draws it made are rolled back with it: the controller stream returns to the position it had before the Commit (the derived seed the attempt took is given back), the activation stream ends with the attempt, and the effect streams of the staged applications go with those effects. Such an attempt has not committed, so it has drawn nothing. A failed application inside a Commit that stands is different: its seed was drawn and stays drawn.

    Inside one stream the draws are in execution order: the instance’s executions in the order of §9.3, and within one execution the calculations in declaration order. The seeds a stream gives are drawn in the order its holder makes the applications. No order is defined between two streams, and none is needed. Async callback arrival order MUST NOT determine draw order.

    A checkpoint snapshots every stream of its GC with its holder: state, increment and raw-draw count (§13.8.3). Restoring puts them back before replay, without allocating a new seed or Sub. The position restored is the one the stream had at the point the replay resumes from. An activation that the replay runs again from its start therefore draws from the start of its activation stream: the stream of (Seed, Sub) with no word drawn, and the effects it applies take their seeds from it again. This is what the behaviour corpus pins. An activation that began at or before the checkpoint and is not run again from its start keeps the position its activation stream had at the checkpoint the replay resumes from, or after an authoritative update the position State carries when it carries one (§13.8.6); a draw it makes in a replayed step continues from that position. It is not restarted. The same holds for every effect stream and for the controller stream. A stream is released when its holder ends; a checkpoint keeps its own copy for as long as it is retained.

4.  **Non-predictable opt-out (escape hatch).** An Execution Calculation that genuinely requires non-reproducible or server-only randomness — for example, a roll that MUST NOT be inferable client-side, or one seeded from a source the client cannot reproduce — MUST declare itself non-predictable by setting `Predictable = false` (equivalently, carrying a `RequiresServerAuthority` marker). A calculation participates in the activation whose Commit or task applies its effect; when the activation has a stream, it is the one that gives that application its seed (rule 3). The application counts whatever its result: one that fails its tests (§9.1) and one the client shows only as an overlay (§13.8.4) are applications here. One the client refuses as `AuthoritativeOnly` (§13.7) is not: the client runs none of that effect’s calculations and takes its result from replication, so an ability whose `Predictable = false` calculations are all on `AuthoritativeOnly` effects may be predicted, and is not a late find. Its seed is drawn all the same (rule 3). The refusal is read from the effect’s `effectTags` alone, so the check of known dependencies before speculative commit applies the same definition as a late find. A `Cost` or `Cooldown` effect is no exception: when it is `AuthoritativeOnly` and has a `Predictable = false` calculation, its Commit makes no find; the client may predict the ability, makes the cost check of §8.3, does not apply the effect and takes it from replication. When such a calculation participates in an activation, the client MUST NOT predict that activation: it awaits the authority’s result, which then replicates normally (§13.4). This is not a window expiry (§13.8.2): the speculation of no other request is discarded (§13.4). Known non-predictable dependencies MUST be checked before speculative commit. A dependency found later unwinds that activation and its dependent descendants, as §13.4 says; the request is neither lost nor sent twice. A client runs no calculation of an instance it holds from the authority’s State whose effect has a `Predictable = false` calculation: it takes the results from a later update (§13.8.6).

5.  **Single-player / non-networked.** The same `context.RNG` path is used when there is no server. The host gives each GC a Seed when it creates it, and every stream of that GC descends from it: the controller stream directly, the activation and effect streams through derived seeds (rule 3). No `PredictionKey.Seed` is involved. The host SHOULD give the Seeds. When it gives none, the runtime picks one by a method it documents, and from then on that Seed is state of the GC like any other. Two runtimes draw the same words only when the host gives the Seeds. No `RandomFloat()`-style ambient global is permitted for gameplay-affecting rolls even offline, so that calculation behavior is identical in shape across networked and standalone play and remains reproducible for replays and tests.

`context.RNG` is a small `DeterministicRNG` interface that conforming implementations MUST provide on the Execution Calculation `context`:

``` typescript
interface DeterministicRNG {
  /** Next uniform float in [0, 1). Advances the stream by one draw. */
  NextFloat(): float;

  /**
   * Next integer in [minInclusive, maxExclusive). Rejection sampling can
   * consume multiple raw draws; all of them advance the stored cursor.
   * Bounds are signed 32-bit integers, with maxExclusive also allowing 2^31.
   * Invalid bounds fail before consuming a draw.
   */
  NextInt(minInclusive: int, maxExclusive: int): int;
}
```

> [!NOTE]
> The seed itself is owned by the networking layer, not by the Execution Calculation: §13.8.1 defines `PredictionKey.Seed` as server-coordinated and forbids client-chosen seeds (this prevents seed substitution, not selective timing using known seeds). §9.5 only defines the *consumption* contract — how a calculation draws from that seed via `context.RNG`. A calculation MUST NOT read `PredictionKey.Seed` directly or reconstruct its own RNG; it MUST go through `context.RNG` so stream positioning stays consistent with §13.8.1.

#### 9.5.1 Deterministic RNG Profile

Predicting peers MUST agree on a versioned profile covering seed derivation, initialization, integer widths, output conversion, and execution ordering. The reference profile is `ugas-pcg32-v1` (PCG XSH-RR 64/32). An unsupported/mismatched profile disables prediction; server authority remains available. Alternative profiles require explicit agreement.

All state/seed arithmetic below wraps modulo 2^64; output arithmetic wraps modulo 2^32. Shifts are unsigned logical shifts. The server group Seed initializes state; Sub selects `increment = (Sub << 1) | 1`. Initialize state to zero, step once, add Seed modulo 2^64, and step again. Initialization’s two steps do not count as gameplay draws. Sub ranges from 0 through 65534; the reserved NONE value is not a stream selector. Encode 64-bit values as unsigned decimal strings in JSON (never lossy JSON numbers); a binary encoding uses eight little-endian bytes. Stream state consists of profile, state, increment, and raw-draw count. In JSON it is the object `{"profile", "state", "increment", "draws"}`: `profile` the profile name, `state` and `increment` unsigned decimal strings, `draws` the number of raw words drawn. A save holds a stream in this shape (§14.3.6).

A *derived seed* is how one stream starts another (§9.5 rule 3). It is an operation of this profile. Draw two raw words from the parent stream, `high` then `low`. The seed is `high × 2^32 + low`. Both words count as draws of the parent. The new stream is the stream of that seed and Sub 0, with no word drawn.

``` python
MASK64 = (1 << 64) - 1
MASK32 = (1 << 32) - 1

def step(state, increment):
    old = state
    state = (old * 6364136223846793005 + increment) & MASK64
    x = (((old >> 18) ^ old) >> 27) & MASK32
    rotation = old >> 59
    word = ((x >> rotation) | (x << ((-rotation) & 31))) & MASK32
    return state, word
```

`NextFloat()` consumes one word and returns `(word >> 8) / 16777216`, exactly representable as a binary32 value in \[0, 1). `NextInt(min, max)` requires integer bounds with -2^31 ⇐ min \< max ⇐ 2^31. Compute span = max - min using at least 64 bits and threshold = 2^32 modulo span. Draw words until word \>= threshold, then return min + (word modulo span). Every rejected candidate advances the raw-draw count. Invalid bounds fail without drawing. Adapters MAY bound RNG work; exhausting that budget MUST fail/fall back, never bias a result by replacing rejection sampling with a modulo-only draw.

With Seed 42 and Sub 54, the first six raw words are `a15c02b7`, `7b47f409`, `ba1d3330`, `83d2f293`, `bfa4784b`, `cbed606e` (hexadecimal). The fixtures in `conformance/behavior/` include these words, float/integer conversion, rejected integer candidates, and checkpoint restoration. The derived seed of that stream’s first two words is `11627171325034361865` (`a15c02b77b47f409`). The stream of that seed and Sub 0 has state `17821600792126741443` before its first draw, and its first two raw words are `a99b55cf`, `c0f40d60`. Standalone play uses the same interface: the host gives the Seed of each controller stream (§9.5 rule 5). Matching random draws does not guarantee matching damage if captured attributes differ; ordinary authoritative reconciliation still applies.

### 9.6 Execution Policies

Execution Policies define how multiple instances of the same Effect interact. This model replaces traditional "stacking" concepts with clearer behavioral semantics.

| Policy | Behavior |
|----|----|
| `RunInParallel` (default) | Every application is its own instance; all run simultaneously and their modifiers all contribute |
| `RunInSequence` | Instances queue; one runs at a time, the next starts when it ends |
| `RunInMerge` | One logical instance; a new application extends it |

#### Instances (normative)

1.  **Instance key.** The policy groups instances by **(target GC, effect `name`)**. The instigator is not part of the key: two casters applying the same effect to one target interact under that effect’s policy exactly as one caster applying it twice would. Different effects never interact through a policy, even when they grant the same tag.

2.  **Instance count.** `InstanceCount` is the number of instances currently held under a key — running and queued. It is the one name this specification uses for that number: there are no "stacks". Each instance has its own handle, and `RemoveActiveGameplayEffect(handle)` removes exactly that instance.

3.  **Cap.** `maxInstances` (integer ≥ 1) bounds `InstanceCount`. A key is *at its cap* when its `InstanceCount` is at least `maxInstances`. What a further application does then is the effect’s `overflowPolicy`: `Reject` (the default) fails it (§9.1 test 5); `RefreshDuration` and `ReplaceOldest` are defined under "At the cap" below. `maxInstances` and `overflowPolicy` have no effect under `RunInMerge`, which never holds more than one instance. An effect without `maxInstances` is unbounded.

4.  **Instant effects** are never active, so they hold no instance and ignore the policy.

5.  **Instances removed together.** When one operation removes several instances of a GC, every instance of an effect (`RemoveActiveEffectsByName`, §4.5; `RemoveEffectFromOwner`, §10.8), every instance an application removes (`removeEffectsWithTags`, §9.1) or every instance of the GC (§4.3), it removes the waiting ones first, in the order they were applied, then the running ones, in the order they became active. No waiting instance starts: it makes no grant, executes nothing and sends no cue (§12.4). Each removal is otherwise an ordinary one (§9.8 rule 4). A destruction removes the generated effects after these, in the order §4.3 gives.

#### At the cap (normative)

1.  **The tests come first.** An application to a key at its cap is tested as any other, tests 1 to 4 of §9.1 in order. One that fails them fails whatever the `overflowPolicy`: nothing is refreshed and nothing is replaced. Its seed is drawn as for any application (§9.5 rule 3).

2.  **The oldest instance** of a key is the first of its instances in this order: the running ones in the order they became active, then the waiting ones in the order they were applied. Under `RunInParallel` it is the instance that became active first; under `RunInSequence` it is the running instance. After a restore it is the first record of the effect (§14.3). An instance whose removal has begun is no longer an instance of its effect (§9.8 rule 6): for an application made from inside its removal it is not counted for the cap and is not the oldest.

3.  **`RefreshDuration`.** The application succeeds and creates no instance. Each running instance of the key has its end time set to `max(current end, now + D)`, where `D` is the `duration` evaluated for this application (§9.1 test 3). A shorter application never shortens an instance, and an `Infinite` instance stays infinite. Nothing else changes: each instance keeps its `Level`, its `SetByCaller` magnitudes, its `EffectContext`, its captured values, its stream, its periodic schedule (`executeOnApplication` does not fire again), its place wherever effects are ordered, its modifiers, its granted tags and its grants. A waiting instance is not changed: its duration has not begun. No tag event and no cue is sent. The application returns the handle of the oldest instance and takes no number of the handle sequence (§9.9); when the effect has `executions`, the seed it drew is unused.

4.  **`ReplaceOldest`.** The application is made as if the key were below its cap: under `RunInParallel` a new instance becomes active, under `RunInSequence` a new instance is queued, with a new handle, its grants, its execution on application and its events (§9.8 rule 1). Then the instance that was the oldest before the application is removed, as `RemoveActiveGameplayEffect` on its handle removes it (§9.8 rule 4). Under `RunInSequence` that is the running instance, and its successor starts (§9.6). The application and the removal are one operation (§14.2). The application returns the handle of the new instance.

5.  **What is observed.** Under `RunInParallel` the new instance holds its granted tags and counts for its cues before the oldest one stops: no tag count and no cue count reaches `0`, so no `OnTagChanged` and no `Remove` or `Add` is sent for the replacement, with `maxInstances: 1` too. A handler of the application’s events reads the key one above its cap. The instance that was replaced ended by removal, not by expiry.

6.  **Who holds the handle.** A `RefreshDuration` application refers to the oldest instance, as a merge refers to the merged one: a caller that removes what it applied (§10.7, §17.4) removes that instance. An effect that several callers apply and remove independently SHOULD NOT use `RefreshDuration`.

#### RunInParallel

Each application creates an independent instance with its own duration, period schedule, level, `SetByCaller` magnitudes and context. With N instances active the effect’s modifiers are present N times in the pipeline (§5.3), its granted tags are held N times (§7.2), and each instance holds its own ability grants (§9.8).

``` mermaid
gantt
    accTitle: Effects running in parallel
    accDescr: Three eight-second instances start at seconds zero, two, and four. At second five, all three are active and the combined magnitude is three times the base.
    title RunInParallel — illustrative time in seconds
    dateFormat HH:mm:ss
    axisFormat %S
    tickInterval 2second
    todayMarker off
    Instance 1 : 00:00:00, 8s
    Instance 2 : 00:00:02, 8s
    Instance 3 : 00:00:04, 8s
```

Combined magnitude at t=5: 3× base

Use case: Stackable damage-over-time effects, multiple buff sources

#### RunInSequence

Instances queue and execute one after another.

``` mermaid
gantt
    accTitle: Effects running in sequence
    accDescr: Three eight-second instances execute one after another, with each starting when the preceding instance ends.
    title RunInSequence — illustrative time in seconds
    dateFormat HH:mm:ss
    axisFormat %S
    tickInterval 4second
    todayMarker off
    Instance 1 : first, 00:00:00, 8s
    Instance 2 : second, after first, 8s
    Instance 3 : after second, 8s
```

Use case: Channeled effects, crowd control chains

A queued instance is inert: it contributes no modifiers, grants no tags and no abilities, executes no periods, and its duration does not run down. It makes its ability grants when it starts running, after the grants of the instance before it are removed (§9.8). Its duration, period schedule and `executeOnApplication` execution start when it becomes the running instance. Instances run in the order they were applied. When a running instance ends, its successor starts at that instant, before the next expiry of that instant is processed: the removal and the start are one operation (§14.2). The successor’s `executeOnApplication` execution is part of that start. So successors that start at one instant start in the order of the expiries that ended their predecessors (§9.3 rule 4).

Wherever this specification orders effects by when they were applied — executions and expiries at one instant (§9.3 rule 4), an `Override` tie (§5.3) — a queued instance counts from the moment it becomes the running instance, not from the moment it was queued. Until then it has nothing in the pipeline and nothing scheduled to order.

*Chaining mechanism:* The GC owns the queue for each `RunInSequence` instance key. When the active instance’s duration expires (or it is manually removed), the GC automatically dequeues and begins the next instance, resetting the duration timer. Ability authors do not manage this transition; applying the same effect class while one is already active is sufficient to enqueue. The `OnEffectApplied` / `OnEffectRemoved` delegates fire for each instance individually, so callers can observe the moment one stun ends and the next begins.

#### RunInMerge

Multiple applications merge into a single logical instance. Applying the effect while an instance exists under the key does not create a second one. Instead, on the existing instance:

- the end time becomes `max(current end, now + new duration)` — the instance spans from the earliest start to the latest end, and a shorter re-application never shortens it (an `Infinite` instance stays infinite);

- `Level`, `SetByCaller` magnitudes and the `EffectContext` are replaced by those of the latest application, and magnitudes are re-evaluated from them;

- a merge is an application, so every magnitude is evaluated again as for a new one (§9.4.2): a `snapshot` magnitude is captured again from the latest application’s context, a `CustomCalculation` magnitude is evaluated again, and the new value replaces the old one; a live `AttributeBased` magnitude follows the latest application’s source;

- a merge whose live magnitudes, following the latest application’s source, would close a dependency cycle fails (§9.1, §9.4.2), and the instance stays exactly as it was: its end time, `Level`, `EffectContext`, source and captured values do not change;

- the periodic schedule is **not** reset, and `executeOnApplication` does not fire again;

- the instance keeps its place wherever effects are ordered by when they were applied (§5.3, §9.3 rule 4): a merge does not make it the last applied;

- modifiers and granted tags stay present once; no tag event or cue fires for the merge;

- the instance’s ability grants stay as they are: a merge makes, removes and changes no grant (§9.8).

The application returns the handle of the existing instance.

Every application that merged refers to the same instance, and nothing counts them: removing the instance through any one of those handles removes it for all. A caller that removes what it applied — a region on exit (§17.4), an ability’s cleanup task (§10.7) — therefore ends a `RunInMerge` effect that another caller still relies on. An effect that several callers apply and remove independently SHOULD use `RunInParallel`, under which each application is its own instance.

Every application under a key is of the same effect, so all of them share one `durationPolicy`: an `Infinite` application never meets a timed instance, and no rule is needed for that case.

``` mermaid
gantt
    accTitle: Effects merged into one duration
    accDescr: Three eight-second applications start at seconds zero, two, and four. The merged logical instance spans the earliest start at zero through the latest end at twelve seconds.
    title RunInMerge — illustrative time in seconds
    dateFormat HH:mm:ss
    axisFormat %S
    tickInterval 2second
    todayMarker off
    section Applications
    Instance 1 : 00:00:00, 8s
    Instance 2 : 00:00:02, 8s
    Instance 3 : 00:00:04, 8s
    section Logical instance
    Merged : 00:00:00, 12s
```

Use case: Buff refreshing, grace periods

### 9.7 Tag Grants

Effects MAY grant Tags while active. "While active" is literal: only a `HasDuration` or `Infinite` effect can grant tags. An `Instant` effect is never active (§9.2), so `grantedTags` on an `Instant` effect is invalid and the schema rejects it. A state that should last is granted by a durational effect and ended by removing that effect.

Every tag a GC owns is held by an active effect. The declarative shortcuts elsewhere in this specification are all defined as a runtime-generated `Infinite` effect, so this remains true for them:

| Shortcut | Generated effect |
|----|----|
| Ability `activationOwnedTags` (§8.1) | Applied at Commit, removed when the ability ends. |
| Controller `ownedTags` (§4.3) | Applied at initialisation, held for the GC’s lifetime. |
| Scene placement `startupTags` (§18.2) | Applied when the placement is instantiated, held for the instance’s lifetime. |
| Region `grantedTags` (§17.4) | Applied on entry, removed on exit. |

Generated effects have no authored definition, are never serialized (§14) and are re-created from the configuration, placement or region that declares them.

A generated effect has no rank among the running instances (§9.3 rule 4). It has no Modifier, no execution and no expiry, so no rule reads one, and a save holds none for it (§14.3.5). Where generated effects are removed with others, the rule that removes them fixes their place: a region’s exit (§17.4), a destruction (§4.3).

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_Burning"
durationPolicy: HasDuration
duration:
  type: ScalableFloat
  value: 5.0
period:
  period: 1.0
grantedTags:
  - "State.Debuff.Burning"
  - "State.Element.Fire"
modifiers:
  - attribute: "Health"
    operation: Add
    magnitude:
      type: ScalableFloat
      value: -10.0  # 10 damage per period, written to the Base Value (§9.3)
```

The `period` is what makes this a damage-over-time effect. Without it the `-10` would be a temporary Current-Value modifier (§9.2) and the Health would return when the effect expired.

When the Effect is applied: 1. `AddTag` is called for each Granted Tag — grant counts increment 2. `OnTagChanged` is dispatched *only* for tags (the granted tag or an ancestor) whose `AllTagCounts` entry transitions `0 → 1` (§7.2) 3. Gameplay Cues do not follow the granted tag’s count. They use the same counting rule on their own count: the active effect instances that carry the cue tag (§12.4)

When the Effect is removed (duration expires or manual removal): 1. `RemoveTag` is called for each Granted Tag — grant counts decrement 2. `OnTagChanged` is dispatched *only* for tags whose `AllTagCounts` entry transitions `1 → 0` 3. Looping Gameplay Cues stop when their own count goes `1 → 0` (§12.4), not on the granted tag’s transition

*Consequence for concurrent Effects:* if two Effects both grant `State.Debuff.Burning` and carry the cue `GameplayCue.Status.Burning`, the tag’s count and the cue’s count both reach 2. Removing the first Effect decrements both to 1 — no event, no Cue change, the character remains visually on fire. Only removing the second Effect decrements both to 0, dispatches `OnTagChanged`, and stops the looping Cue. This is the correct behaviour and falls out automatically from ref-counting.

### 9.8 Ability Grants

Effects MAY grant Abilities while active. Each entry of `grantedAbilities` is an `AbilityGrant`, written like an `abilities` entry of a controller configuration (§4.6):

``` typescript
struct AbilityGrant {
  /** `name` of the ability to grant */
  abilityClass: string;

  /** Level of the grant: an integer >= 1. Absent: 1. */
  level?: integer;

  /** Input Action bound to the grant (§11.2), when it has one */
  inputId?: string;
}
```

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_FireSword_Equipped"
durationPolicy: Infinite
grantedAbilities:
  - abilityClass: "GA_FlameStrike"
    level: 1
    inputId: "Ability.Weapon.Special"
```

This pattern enables equipment-based abilities: unequipping the item removes the Effect, and the granted Ability goes with it.

An **Instant** effect is never active, so it cannot grant an Ability: `grantedAbilities` on an `Instant` effect is invalid and the schema rejects it. A grant meant to last comes from an `Infinite` effect, which is the permanent grant.

#### Effect grants (normative)

1.  **One grant per entry, at application.** When an instance becomes active it makes one grant on its target GC for each entry of `grantedAbilities`, in declaration order. Each is an ordinary grant (§8.1) with its own handle and its own attempts; the instance *holds* it. An application is made in this order: its tests pass (§9.1); the instance becomes active, with its modifiers and granted tags, then its grants; its execution on application runs (§9.3 rule 1). The events and cue notifications (§9.7, §12.4) are dispatched after the whole application, in the order of its steps: the notification of the application first, then that of its execution on application. A handler of any of them reads the state after the whole application: the applied handler of a periodic effect with `executeOnApplication: true` already sees the Base Value its first execution wrote, and a host that reads `GetGrantedAbilities` (§4.5) there sees the grants. A failed application makes no grant (§9.1).

2.  **One set of grants per running instance.** Under `RunInParallel` every instance holds its own grants: N instances of an effect that grants one ability are N grants of it. A `RunInMerge` re-application makes, removes and changes no grant: the grants keep their handles, their levels and their attempts in progress. Under `RunInSequence` only the running instance holds grants: a waiting instance makes its grants when it starts, after the grants of the instance before it are removed (rule 4). This hand-over is intended: the next instance’s grants are new grants with new handles, so an attempt in progress is cancelled at the hand-over even when the next instance grants the same ability. An author who wants one continuous grant uses one instance (`RunInMerge`, or a longer effect).

3.  **Level.** The level of a grant is its entry’s `level`, and `1` when the entry gives none. The `Level` of the effect instance plays no part, so a merge that changes it (§9.6) changes no grant. What the granted ability applies is applied at the level of the grant (§9.9, Level).

4.  **Removal.** A grant an instance holds lasts exactly as long as the instance runs. When the instance ends, by expiry or by removal, the runtime, in this order:

    1.  cancels every active attempt of the instance’s grants and retires their pending attempts (§8.6 case 5, §8.8.1);

    2.  removes the instance’s grants;

    3.  removes the instance’s modifiers and granted tags, then dispatches the events and cue notifications of the removal, as for any instance (§9.7, §12.4).

        So an ability granted by an effect is never active without that effect. Nothing is refunded (§8.6). The cooldown is a tag on the owner (§8.3), so removing the effect and applying it again does not reset it.

5.  **Only the instance removes its grants.** `RemoveAbility` (§4.5) returns false for a grant an instance holds and changes nothing. To take the ability away, remove the instance.

6.  **A removal reached from the removal.** An instance whose removal has begun is no longer an instance of its effect for anything that runs during the removal, such as a cleanup task or an end handler of a cancelled attempt. Removing it again does nothing and returns false. An application of the same effect made then does not merge into it under `RunInMerge`: it starts a new instance. Under `RunInSequence` it goes behind the instances already waiting, or runs at once when none waits; the instance that waited first still starts after the removal completes (§9.6). An ability whose own task removes the instance that holds its grant, by `RemoveEffectFromOwner` or by applying an effect that removes it (§9.1), is cancelled at that task: the tasks after it are skipped, except cleanup tasks (§8.6).

7.  **A refused grant.** An entry whose ability the runtime refuses to grant (§4.3) makes no grant and takes no handle. The effect is applied without it, the runtime reports the ability and the reason, and the other entries are granted.

8.  **The same ability, granted again.** A grant of an ability the GC already holds, from its configuration, title code or another instance, is never refused and never merged: it is a second grant (§8.3). Grant order (§8.1) decides how input and activation by name choose among them.

9.  **No other state.** A running instance always holds its grants. The tag tests of §9.1 are made at application only, so nothing suspends an instance, or its grants, while it runs.

10. **No event of its own.** A grant made or removed by an effect has no notification and no cue of its own. It is part of the application or of the removal (rules 1 and 4).

The order of one instant (§9.3 rules 4 and 6, §10.7 rule 8) applies to granted abilities with no new rule. For example, a wait of a granted ability that is due at the instant its instance expires completes first, and the tasks after it run before the expiry.

> [!NOTE]
> Under `RunInParallel`, N instances that bind their grant to one Input Action are N grants on that input. A trigger attempts all N (§11.9): an ability with no cooldown and no blocking tag activates N times.

An effect that grants an ability SHOULD NOT be applied twice to one target under `RunInParallel` unless two grants are wanted. `RunInMerge`, or `maxInstances: 1`, keeps one grant.

### 9.9 EffectSpec and EffectContext

#### EffectSpec Structure

``` typescript
struct EffectSpec {
  /** Reference to effect definition */
  EffectClass: GameplayEffectClass;

  /** Level for magnitude calculations: an integer >= 1 (see Level below) */
  Level: integer;

  /** Application context */
  Context: EffectContextHandle;

  /** SetByCaller magnitude overrides */
  SetByCallerMagnitudes: Map<string, float>;
}
```

The duration and the period of an application are those of the effect’s definition: its `duration` is evaluated once, at application, as §9.2 and §9.4.2 say (a `SetByCaller` `duration` reads its key from `SetByCallerMagnitudes`), and its `period` schedules executions as §9.3 says. A spec carries no override of either.

#### Level (normative)

`Level` is an integer of at least `1`. It is fixed when the application is made (§9.6 says what a `RunInMerge` re-application does to it) and it is what a curve reads (§9.4.2). It comes from where the application comes from:

- An effect an ability applies is applied at the level of the grant: its `Cost` and `Cooldown` (§8.3) and every effect one of its tasks applies (§10.8).

- A startup effect of a controller configuration (§4.6) or of a scene placement (§18.2) is applied at its entry’s `level`, and at `1` when the entry gives none.

- An effect a region applies (§17.4) is applied at `1`.

- An application the title makes through the runtime’s interface is applied at the level the call gives, and at `1` when it gives none.

#### EffectContext Structure

``` typescript
struct EffectContext {
  /** GC that created this effect */
  InstigatorGC: GameplayController;

  /** Actor that caused this effect */
  EffectCauser: Actor;

  /** Ability that applied this effect (if any); for an application an expiry makes, the expired instance's (§9.2) */
  SourceAbility?: GameplayAbility;

  /** Object that was the origin (projectile, etc.) */
  SourceObject?: Object;

  /** Hit result for physics-based effects */
  HitResult?: HitResult;

  /** World location for positional effects */
  WorldOrigin?: Vector3;

  /**
   * Deterministic, seeded RNG for any randomness consumed by an Execution
   * Calculation (§9.5). It is the effect stream of the application being
   * executed (§9.5 rule 3): under prediction it descends from
   * `PredictionKey.Seed` (§13.8.1), offline from the Seed of a controller
   * stream. Gameplay-affecting rolls MUST use this rather than an ambient
   * global. See "Randomness in Execution Calculations" in §9.5.
   */
  RNG: DeterministicRNG;
}
```

An application made with no instigator named is self-applied: the target GC is its instigator, as for a scene instance’s startup effects (§18.2). Only a region-applied effect (§17.4) and an effect applied at the expiry of an instance that has none (§9.2) are applied with no instigator; an instance can also lose its instigator later, when that GC no longer exists (§4.3 step 2). When the instigator GC no longer exists, every late `Source` read keeps its last value (§9.4.2; §4.3 step 2 says when) and a cue notification has no instigator (§12.4).

#### Handle Patterns

Handles provide lightweight references to specs and active effects:

``` typescript
struct EffectSpecHandle {
  /** Shared reference to the spec; the handle is cheap to copy. */
  Spec: EffectSpec;
}

struct ActiveEffectHandle {
  /** A positive integer, never used again in the target GC along the timeline the GC is on (§14.4). 0 is the invalid handle. A runtime-generated effect (§9.7) takes no handle from this sequence and is not addressable by handle. */
  Handle: number;
  /**
   * False when the application failed (the handle is invalid). Also false in the handle
   * `ApplyGameplayEffectToSelf` and `ApplyGameplayEffectToTarget` return for an effect that
   * declares an `area`, made or not: an area application has no handle of its own (§17.3 rule 7).
   * The handle of each of its targets is an ordinary one.
   */
  WasApplied: boolean;
}
```

Every successful application takes the next number of the GC’s sequence, an Instant one included. An application that merges into a running instance returns that instance’s handle and takes no number (§9.6, `RunInMerge`); a failed application takes none. An Instant application leaves no instance, so its handle names nothing once the application has returned: removing by it removes nothing, like any handle whose instance is gone. `lastEffectHandle` (§14.2) therefore counts Instant applications too.

### 9.10 Schema Definition

The normative Gameplay Effect schema is `schemas/gameplay_effect.json` (YAML twin `schemas/gameplay_effect.yaml`), reproduced in Appendix B (Complete Schema Reference). This chapter does not keep a second copy: the published schema is the single definition of the field names, types, defaults and conditional requirements.

The normative Curve schema (§9.4.2) is `schemas/curve.json` (YAML twin `schemas/curve.yaml`), also reproduced in Appendix B.

# Part III: Asynchronous Execution

## 10. Ability Tasks

### 10.1 Purpose and Design

Ability Tasks are specialized asynchronous nodes that pause ability execution until a specific trigger condition is met. Tasks enable complex, multi-stage abilities to be written in a linear, readable fashion while executing asynchronously across frames or network ticks.

Tasks leverage the Observer design pattern for efficiency. Instead of polling a condition every frame, the ability registers a task and goes dormant. When the trigger condition is met, the task "wakes up" the ability and execution continues.

### 10.2 Task Lifecycle

``` mermaid
stateDiagram-v2
    accTitle: Ability Task lifecycle
    accDescr: A task is instantiated from Inactive to Ready, then activated. Active tasks may tick, complete when triggered, or be cancelled when the ability is cancelled or the owner dies.
    Inactive --> Ready: Instantiate
    Ready --> Active: Activate
    Active --> Active: Tick (if needed)
    Active --> Completed: Trigger / Complete
    Active --> Cancelled: Cancel
```

*Instantiation*: Task is created with configuration parameters *Activation*: Task registers with relevant systems (timers, events, physics) *Tick* (optional): Some tasks require per-frame updates (see §10.6) *Completion*: Trigger condition met; ability execution resumes *Cancellation*: Task is aborted (ability cancelled, owner died)

### 10.3 Predefined Task Categories

| Category    | Trigger            | Example Tasks                        |
|-------------|--------------------|--------------------------------------|
| Temporal    | Timer expiry       | WaitDelay, WaitGameTime              |
| Event-Based | Gameplay event     | WaitGameplayEvent, WaitTagChanged    |
| Input-Based | Input state change | WaitInputRelease, WaitInputPressed   |
| State-Based | Tag change         | WaitTagAdded, WaitTagRemoved         |
| Spatial     | Collision/overlap  | WaitOverlap, WaitForTarget           |
| Animation   | Montage notify     | WaitAnimationEvent, WaitMontageEnded |

#### WaitDelay

Waits for a specified duration. The wait is due at the task’s activation time plus `Duration` and completes at that time, whatever the update step (§10.7).

``` typescript
class WaitDelay extends AbilityTask {
  Duration: float;

  OnActivate(): void {
    this.StartTimer(this.Duration);
  }

  OnTimerComplete(): void {
    this.Completed.Broadcast();
    this.EndTask();
  }
}
```

#### WaitGameplayEvent

Waits for a gameplay event with a matching tag.

``` typescript
class WaitGameplayEvent extends AbilityTask {
  EventTag: Tag;
  OnlyTriggerOnce: boolean;

  OnActivate(): void {
    this.Owner.OnGameplayEvent.Subscribe(this.EventTag, this.OnEvent);
  }

  OnEvent(payload: GameplayEventData): void {
    this.EventReceived.Broadcast(payload);
    if (this.OnlyTriggerOnce) {
      this.EndTask();
    }
  }
}
```

#### WaitInputRelease

Waits for an input action to be released.

``` typescript
class WaitInputRelease extends AbilityTask {
  InputID: InputID;

  OnActivate(): void {
    this.InputSystem.OnInputReleased.Subscribe(this.InputID, this.OnRelease);
  }

  OnRelease(heldDuration: float): void {
    this.Released.Broadcast(heldDuration);
    this.EndTask();
  }
}
```

#### WaitTagAdded

Waits for a specific tag to be added to the owner.

``` typescript
class WaitTagAdded extends AbilityTask {
  WaitTag: Tag;

  OnActivate(): void {
    if (this.Owner.Tags.MatchesTag(this.WaitTag)) {
      this.TagFound.Broadcast();
      this.EndTask();
      return;
    }
    this.Owner.OnTagChanged.Subscribe(this.OnTagChanged);
  }

  OnTagChanged(tag: Tag, added: boolean): void {
    if (added && this.WaitTag.Matches(tag)) {
      this.TagFound.Broadcast();
      this.EndTask();
    }
  }
}
```

### 10.4 Custom Task Implementation

Custom tasks MUST:

1.  Extend the base AbilityTask class

2.  Implement OnActivate() for setup

3.  Implement cleanup in OnEndTask()

4.  Provide delegate/event outputs for ability continuation

5.  Handle cancellation gracefully

``` typescript
class WaitForHealthThreshold extends AbilityTask {
  Threshold: float;
  Comparison: ComparisonType;  // LessThan | LessEqual | Greater | GreaterEqual

  OnActivate(): void {
    // Check immediately
    if (this.CheckThreshold()) {
      this.ThresholdReached.Broadcast();
      this.EndTask();
      return;
    }

    // Subscribe to attribute changes
    this.Owner.OnAttributeChanged.Subscribe("Health", this.OnHealthChanged);
  }

  OnHealthChanged(event: AttributeChangedEvent): void {
    if (this.CheckThreshold()) {
      this.ThresholdReached.Broadcast();
      this.EndTask();
    }
  }

  CheckThreshold(): boolean {
    const health = this.Owner.GetAttributeValue("Health");
    switch (this.Comparison) {
      case LessThan: return health < this.Threshold;
      case LessEqual: return health <= this.Threshold;
      case Greater: return health > this.Threshold;
      case GreaterEqual: return health >= this.Threshold;
    }
  }

  OnEndTask(): void {
    this.Owner.OnAttributeChanged.Unsubscribe("Health", this.OnHealthChanged);
  }
}
```

### 10.5 Task Ownership and Cleanup

Tasks are owned by the Ability that created them. When an Ability ends:

1.  All active Tasks are cancelled

2.  Task event subscriptions are cleared

3.  Task resources are released

``` typescript
function EndAbility(wasCancelled: boolean): void {
  // Cancel all active tasks
  for (const task of this.ActiveTasks) {
    task.Cancel();
  }
  this.ActiveTasks.Clear();

  // Remove activation-owned tags by removing the Effect that granted them.
  // This is the normal (non-cancelled) end path; CancelAbility handles the cancel path.
  const spec = GC.GetAbilitySpec(this.Handle);
  if (spec?.ActiveOwnedTagsEffect) {
    GC.RemoveGeneratedEffect(spec.ActiveOwnedTagsEffect);
    spec.ActiveOwnedTagsEffect = undefined;
  }

  // Continue with ability end logic...
}
```

For a data-authored ability the same end path additionally runs any remaining cleanup tasks before the owned-tags effect is removed (§10.7, §8.6).

### 10.6 Tick Budgeting and Performance

Most tasks are event-driven and impose no per-frame cost: as described in §10.1, an ability registers a task, goes dormant, and is woken only when the trigger fires. A subset of tasks, however, cannot be expressed as a single subscription and require periodic re-evaluation. The clearest example is the *Spatial* category (§10.3): `WaitOverlap` and `WaitForTarget` poll physics queries to detect overlaps or acquire targets.

Ticking tasks scale multiplicatively with both ability complexity and actor count. An ability running five concurrent spatial tasks across 100 simultaneous actors performs 500 physics queries per frame. Without throttling, prioritisation, or visibility into per-task cost, this class of task becomes the dominant performance hazard of the system on large-scale titles, while remaining negligible on small ones.

This section defines RECOMMENDED mechanisms for bounding that cost. The base `AbilityTask` SHOULD expose the controls described below, and the runtime SHOULD honour them when scheduling task ticks. Event-, state-, and input-driven tasks are never ticked and are unaffected.

#### Per-Task Tick Throttling

A ticking task SHOULD support a configurable tick interval rather than ticking every frame. Implementations SHOULD expose a `TickInterval` on the base task, expressed in seconds, where `0` means "tick every frame". When `TickInterval > 0`, the runtime MUST NOT tick the task more frequently than the interval; it SHOULD accumulate elapsed time and evaluate once per elapsed interval.

``` typescript
abstract class AbilityTask {
  // Seconds between Tick() evaluations. 0 = every frame (default).
  TickInterval: float = 0;
  // Higher values tick first when the per-frame budget is exhausted. Default 0.
  Priority: int = 0;

  private accumulated: float = 0;

  // Called by the runtime each frame for tasks that require ticking.
  InternalTick(deltaTime: float): void {
    if (this.TickInterval <= 0) {
      this.Tick(deltaTime);
      return;
    }
    this.accumulated += deltaTime;
    if (this.accumulated >= this.TickInterval) {
      this.Tick(this.accumulated);  // pass real elapsed time, not the nominal interval
      this.accumulated = 0;
    }
  }

  protected abstract Tick(deltaTime: float): void;
}
```

Throttling trades responsiveness for cost. The interval SHOULD be chosen per task according to how quickly the observed condition changes and how tolerant the gameplay is to latency:

| Category | Recommended Interval | Rationale |
|----|----|----|
| Spatial (gameplay-critical) | Every frame (0) | Hit detection and targeting where a missed frame is player-visible |
| Spatial (ambient) | 50-100 ms | Regions (§17.4), auras and perception; sub-frame precision is unnecessary |
| Temporal | Every frame (0) | Driven by the timer subsystem; cost is already O(1) per task |
| Animation | Every frame (0) | Must align with notify windows; no polling cost beyond the montage system |
| Event / State / Input | n/a (no tick) | Observer-driven; never ticked (see §10.1) |

#### Task Tick Budget and Priority

Throttling bounds the cost of an individual task but not the aggregate cost across many actors. Implementations SHOULD additionally support a *per-frame tick budget*: an upper bound on the number of task ticks, or on accumulated tick time, that the runtime executes in a single frame.

When the budget is exhausted in a given frame, the runtime SHOULD defer the remaining ticking tasks to a subsequent frame rather than exceeding the budget. Tasks SHOULD declare a `priority`; when deferring, the runtime SHOULD tick higher-priority tasks first and SHOULD avoid starving any task indefinitely (for example, by ageing deferred tasks toward a higher effective priority). Gameplay-critical tasks, such as player hit detection and targeting, SHOULD be assigned a higher priority than ambient ones.

`tickInterval` and `priority` are conventional, optional parameters applicable to any task; they appear on the Ability schema’s task entries (see Appendix B, Ability Schema Definition).

#### Profiling Hooks

To make expensive tasks identifiable in production, implementations SHOULD expose profiling hooks around task ticking. At minimum, the runtime SHOULD make the following available per task type:

- Number of active instances

- Aggregate and per-instance tick time

- Effective tick frequency (after throttling)

These metrics SHOULD be surfaced through the host engine’s profiler or an equivalent instrumentation channel, so that integrators can attribute frame cost to specific task types and tune `tickInterval`, `priority`, and the per-frame budget accordingly.

### 10.7 Data-Authored Task Sequences

An ability definition (§8.7) carries a `tasks` array. It is the complete, portable description of what the ability does after Commit (§8.4): a runtime needs no per-ability code to execute it. This section defines how the array runs; §10.8 defines the task types every runtime understands.

#### Sequence (normative)

1.  **Declaration order.** Tasks run one at a time, in declaration order. A task *activates* when its predecessor *completes*; the first task activates immediately after Commit.

2.  **Instantaneous and waiting tasks.** An instantaneous task (it applies or removes an Effect) completes during its own activation, so the next task activates in the same update step. A waiting task completes when its condition is met; if the condition already holds when the task activates, it completes immediately.

3.  **End.** When the last task completes the runtime ends the ability with `EndAbility(false)`. An ability with no `tasks` ends immediately after Commit: it is a pure cost / cooldown / owned-tags pulse.

4.  **No implicit cleanup.** Ending removes only the owned-tags effect (§8.4). An Effect applied by a task stays active for its own duration unless a later task removes it.

5.  **Cancel.** When the ability is cancelled (§8.6) the waiting task is cancelled and every task after it is skipped, except **cleanup tasks**: each remaining cleanup task still runs, in declaration order, before the owned-tags effect is removed. `RemoveEffectFromOwner` is the only cleanup task in the core vocabulary. A cancelled ability therefore never leaves behind an Effect that its own sequence was going to remove.

6.  **Per-attempt state.** The position in the sequence (`TaskCursor`, §8.1) belongs to the activation attempt. With `instancing: Multiple` each attempt advances independently.

7.  **Time.** Task durations are measured in the runtime’s tick time, the same clock as Effect durations (§9.2). A task activates at a time: the time of the activation attempt for the first task, and otherwise the time at which the task before it completed. A `WaitDelay` of duration $`D`$ that activates at $`t_a`$ is *due* at exactly $`t_a + D`$ and completes at that time, not at the end of the update that reaches it. The tasks after it activate at the due time: an Effect one of them applies becomes active then (its $`t_0`$, §9.3), and a later `WaitDelay` is due from then. An update that advances time past several due waits, executions and expiries processes each at its due time, in ascending order (§9.3 rules 3 and 4). An ability MUST therefore produce the same result for one update of 1.0 as for ten updates of 0.1, as an Effect does. Whether two due times are the same instant is decided as in §9.3 rule 7.

8.  **Order at one instant.** A wait that is due at an instant completes after every call made at that instant from outside the sequence — an Effect application or removal, an activation, a cancellation — and before the periodic executions and expiries due at it (§9.3 rules 4 and 6). Waits due at the same instant complete in the order they began waiting, whichever GCs own them (§9.3 rule 4 orders the events of every GC together). What a completed wait leads to, the tasks after it up to the next task that waits, runs before the next wait, execution or expiry is processed. Three consequences:

    - an ability that applies a buff lasting 2, waits 2 and then hits, hits under the buff;

    - an ability cancelled at the instant its wait is due is cancelled, and the tasks after the wait are skipped (rule 5);

    - a `RemoveEffectFromOwner` reached at the instant of a periodic execution of the Effect it removes prevents that execution, as any explicit removal does (§9.3 rule 6).

9.  **Waits on a condition.** `WaitTagAdded` and `WaitTagRemoved` complete immediately after the event that meets their condition (an application, an execution, an expiry or a removal) and before the next event is processed; several waits met by one event complete in the order they began waiting. An event made while another event is being processed counts like any other: the waits it meets complete, and the tasks after them run, immediately after it, before the event in progress goes on. For example, a removal that a cleanup task makes while an effect instance is being removed (§9.8 rule 4, during its first step) completes the waits it meets before that instance’s own modifiers and granted tags are removed. `WaitInputRelease` and `WaitGameplayEvent` complete within the call that delivers the release or the event.

``` typescript
// Called after Commit, and again whenever the waiting task completes.
function AdvanceTasks(attempt: AbilityAttempt): void {
  const tasks = attempt.Spec.AbilityClass.tasks;
  while (attempt.TaskCursor < tasks.length) {
    const task = Instantiate(tasks[attempt.TaskCursor], attempt);
    task.Activate();
    if (!task.IsCompleted) return;       // waiting: resume here on completion
    attempt.TaskCursor++;
  }
  EndAbility(attempt, /* wasCancelled */ false);
}

function RunRemainingCleanupTasks(attempt: AbilityAttempt): void {
  const tasks = attempt.Spec.AbilityClass.tasks;
  for (let i = attempt.TaskCursor + 1; i < tasks.length; i++) {
    if (IsCleanupTask(tasks[i].type)) Instantiate(tasks[i], attempt).Activate();
  }
}
```

#### Concurrency

A sequence is linear. The one construct for waiting on alternatives is `WaitAny` (§10.8): it activates all of its child tasks together, completes when the **first** child completes, and cancels the others. When several children complete in the same update step, the first in declaration order is the one considered complete. There is no parallel "wait for all" construct and no branching: an ability whose control flow cannot be written as a sequence with `WaitAny` is implemented in code (§10.4) and registered as an extension task or a code-defined ability.

> [!NOTE]
> A step that is taken only in some state needs no branch. It is an `Instant` effect whose `applicationRequiredTags` and `applicationBlockedTags` say when it applies (§9.1), applied by an ordinary task: a failed application does not stop the sequence (§10.8). To remove something only in some state, that effect lists `removeEffectsWithTags` (§9.1, "Removal on application"). Each such step is tested against the state the steps before it left. Steps that exclude one another are therefore ordered so that none leaves a state a later one accepts: for levels lost one at a time, the step of the lowest level comes first.

A child of `WaitAny` is a task that can wait: a core waiting task, a nested `WaitAny`, a presentation task or an extension task. An instantaneous core task (`ApplyEffectToOwner`, `RemoveEffectFromOwner`, `ApplyEffectToTarget`, `ApplyEffectToActorsInRadius`) is not a valid child: it would complete at once and always win. The schema rejects it. Children are activated in declaration order, and when one completes during its own activation the `WaitAny` completes with it: the children after it are not activated.

#### Task classes and unknown types

Every task `type` falls in exactly one class:

| Class | Types | Runtime obligation |
|----|----|----|
| Core gameplay | The §10.8 vocabulary | MUST be implemented with exactly the semantics of §10.8. They are deterministic and replayable under prediction (§13.8), given the journalled inputs. |
| Presentation | `PlayMontage`, `PlayMontageAndWait`, `SpawnProjectile`, `WaitTargetData`, `WaitConfirm` | Engine-bound (§15.5). `params` are engine-defined. A runtime that does not support one — a headless server, a simulator, a test harness — MUST complete it immediately and continue the sequence. A presentation task MUST NOT mutate Attributes or Tags; gameplay consequences are expressed by the core tasks around it. |
| Extension | Any other `type` | Title- or engine-defined (§10.4). A runtime that does not implement an extension task used by an ability MUST refuse to grant that ability and report the unknown type. It MUST NOT grant it and silently skip the task. |

The distinction is deliberate: skipping a presentation task changes how an ability looks, while skipping an unknown gameplay task changes what it does.

Refusing a grant refuses that ability only: the GC is still created, without it (§4.3). A runtime cannot tell an extension task it does not implement from a mistyped name; to it both are an unknown type. An authoring tool that knows which extension tasks a title provides SHOULD report every other type that is neither core nor presentation.

### 10.8 Core Task Vocabulary

Each task is authored as `{ type, params }`. The table lists every `params` key; keys marked *required* MUST be present, and no other keys are permitted on a core task. `effectClass` is the `name` of a Gameplay Effect. Effects are applied at the ability’s level, with the owning GC as instigator and the ability as `SourceAbility` (§9.9).

| Type | Params | Semantics |
|----|----|----|
| `WaitDelay` | `duration` (required, number ≥ 0) | Waits `duration` tick-time units: due at the task’s activation time plus `duration` (§10.7). A `duration` of `0` is no wait: the task completes during its own activation (§10.7 rule 2), before any other event of that instant. |
| `WaitInputRelease` | `inputId` (required) | Waits until the Input Action named `inputId` (§11) is not held. Completes immediately if it is not held when the task activates. |
| `WaitGameplayEvent` | `eventTag` (required) | Waits for the next gameplay event delivered to the owner whose tag matches `eventTag` (hierarchically). Events are transient signals sent by title or engine logic (§15.5); one that arrived before the task activated does not count. |
| `WaitTagAdded` | `tag` (required) | Waits until the owner matches `tag` (§7.3 `MatchesTag`). Completes immediately if it already does. |
| `WaitTagRemoved` | `tag` (required) | Waits until the owner no longer matches `tag`. Completes immediately if it does not. |
| `ApplyEffectToOwner` | `effectClass` (required) | Instantaneous. Applies the effect to the owning GC. A failed application (§9.1) does not stop the sequence. |
| `RemoveEffectFromOwner` | `effectClass` (required) | Instantaneous, **cleanup task**. Removes every active and queued instance of the effect from the owning GC, whatever their instigator (the instigator is not part of the §9.6 instance key), in the order of §9.6 rule 5. No-op when there is none. |
| `ApplyEffectToTarget` | `effectClass` (required), `maxRange`, `affiliation`, `requireTags`, `excludeTags` | Instantaneous. Applies the effect to one target, selected as described below. If no target is selected, nothing is applied and the sequence continues. |
| `ApplyEffectToActorsInRadius` | `effectClass` (required), `radius` (required, number \> 0), `affiliation`, `requireTags`, `excludeTags`, `maxTargets` | Instantaneous. Applies the effect to every GC returned by `OverlapSphere` (§17.2) around the owner’s anchor, ordered by distance then creation order and truncated to `maxTargets` when it is greater than `0` (the §17.3 order). An owner without an anchor affects nobody. |
| `WaitAny` | `tasks` (required, one or more task definitions) | Activates every child, completes when the first one completes, cancels the rest (§10.7). |

An ability’s `effects` list (§8.7) is a list of these tasks: each entry is `ApplyEffectToOwner` (`target: Self`, the default) or `ApplyEffectToTarget` (`target: Target`) with only its `effectClass`, so the defaults above hold for it.

#### Target selection

`ApplyEffectToTarget` and `ApplyEffectToActorsInRadius` filter candidates with their `requireTags`, `excludeTags` and `affiliation` params, the §17.2 `SpatialFilter` fields `RequireTags`, `ExcludeTags` and `Affiliation`. `affiliation` is relative to the owning GC and defaults to `ExcludeSelf`. An ability that must only hit enemies says `affiliation: Hostile`; it does not test for an absolute tag such as `Team.Hostile`, which would be wrong the moment the ability is granted to the other team. Who is hostile to the owner follows from the `team` of each GC (§17.2).

A task that applies an effect makes one application to each GC it selects. When the effect declares an `area`, each is an area application (§17.3), made to that GC, so its anchor is the origin: the task says where, the effect says who around there. `ApplyEffectToOwner` and `ApplyEffectToTarget` then make one area application, and `ApplyEffectToActorsInRadius` makes one for each GC it selects, so a GC in reach of several of them is hit once by each. An author who wants one blast around the owner uses `ApplyEffectToOwner` with an effect that declares an `area`, or `ApplyEffectToActorsInRadius` with an effect that declares none.

`ApplyEffectToTarget` selects its single target by the first rule that applies:

1.  **Supplied target.** If the activation carries target data — from `TryActivateAbility` (§4.5), from the activation request (§13.7) or from a preceding `WaitTargetData` task — that target is the only candidate. It is selected when it passes the filter and is within range; otherwise no target is selected, and rule 2 does not apply. A supplied target that no longer exists, destroyed (§4.3) or replaced by a world load (§14.6), is not selected: nothing is applied and the sequence continues, as for a target that fails the filter; the attempt is not cancelled. This holds from the activation on. An activation that names a target that no longer exists is made like any other: with a `maxRange` it fails the Range check (§8.3), since such a target has no anchor (§17.3); without one it commits, and its tasks select nothing.

2.  **Nearest candidate.** When the activation carries no target data, the target is the first result of `Nearest(ownerAnchor, 1, filter)` (§17.2) that lies within range.

Range is the task’s `maxRange`, falling back to the ability’s `maxRange` (§8.7); when neither is set or the value is `0`, range is unbounded. With an unbounded range no distance is measured: rule 1 selects a supplied target even when it or the owner has no anchor, and rule 2 selects the nearest candidate at any distance. With a range, a missing anchor on either side is out of range (§17.3). Rule 2 is a spatial query, so an owner without an anchor selects nobody. When two candidates are equally near, the one created first is selected (the §17.2 tie-break). Because rule 2 is a deterministic §17.2 query, an ability authored with `ApplyEffectToTarget` behaves the same on a runtime that has no targeting presentation at all.

## 11. Input Integration

### 11.1 Command Pattern Overview

The UGAS input system implements the Command pattern to decouple hardware inputs from ability execution. This separation enables:

- Controller remapping without code changes

- Platform-specific input schemes

- Input buffering and queuing

- Context-driven input switching via Gameplay Tags

The input layer defines four formal entity schemas that sit between raw hardware and the ability system:

``` mermaid
flowchart TB
    accTitle: Input integration pipeline
    accDescr: Device input passes through a modifier pipeline to an action identified by inputId, then through an action set context to ability activation.
    Device[Device Input] --> Modifiers[Modifier Pipeline]
    Modifiers --> Action["Action (inputId)"]
    Action --> ActionSet["Action Set (context)"]
    ActionSet --> Ability[Ability Activation]
```

The *Mapping* entity connects Device Inputs to Actions, applying Modifiers along the way. Action Sets group Actions into switchable contexts driven by Gameplay Tags on the owning GC.

### 11.2 Input Actions

An Input Action is a named, semantic input intent — the logical "what", not the physical "how". Actions decouple gameplay logic from hardware: an ability binds to the Action `Fire`, never to `Mouse.LeftButton`.

Each Action declares a value type and a trigger behavior:

| Value Type | Description |
|----|----|
| Digital | Boolean on/off. Emits Started/Ongoing/Completed trigger events. |
| Axis1D | Single float axis (e.g. throttle, steering). Emits a continuous value each frame while nonzero. |
| Axis2D | Two-component vector (e.g. movement direction, camera look). |
| Axis3D | Three-component vector (e.g. VR hand position, gyroscope orientation). |

| Trigger Behavior | Description |
|----|----|
| OnPressed | Fire once when input goes from zero to nonzero (default). |
| OnReleased | Fire once when input returns to zero. |
| WhileHeld | Fire every frame while input is nonzero. |
| OnTap | Fire once at a release that comes at most `tapThreshold` seconds after its press. |
| OnDoubleTap | Fire once at the release that completes a second tap, pressed at most `doubleTapWindow` seconds after the first tap’s release. |

#### Taps

Press and release are the Action turning on and off (§11.10 rule *When an Action is on*). Their times are the tick times of the input calls that make them (§11.10 rule *An input change is an outside call*). A *tap* is a press and the next release with `release time ⇐ press time + tapThreshold`.

1.  **`OnTap`.** The Action triggers at the release call that completes a tap. It is decided at that call; nothing is scheduled. A press held longer than `tapThreshold` triggers nothing.

2.  **`OnDoubleTap`.** The Action triggers at the release call that completes a second tap with `second press time ⇐ first release time + doubleTapWindow`. After it triggers, the count starts again: a third tap is the first tap of a new pair and does not pair with the second. A press that comes after the window is the press of a new first tap. A press held longer than `tapThreshold` is no tap and clears the pending first tap at its release, since nothing is scheduled.

``` yaml
name: Fire
valueType: Digital
triggerBehavior: OnPressed
consumeInput: true
tags:
  actionTags:
    - Input.Type.Combat
metadata:
  displayName: Fire Weapon
  category: Combat
```

The `name` field is the value that `inputId` fields on `abilities` (§4) and `WaitInputRelease` tasks (§10.3) resolve to. Implementations MUST use exact string matching between `Action.name` and `inputId`.

`consumeInput` controls whether this Action hides the Device Inputs it uses from other Actions. When it is `true` (the default), a binding of this Action that is on hides each Device Input it uses from the bindings of other Actions that have a strictly lower binding `priority` (§11.5). Only binding `priority` counts; the Action Set’s `priority` decides which set owns an Action (§11.3), not what is hidden. Equal priorities hide nothing. A binding that is itself hidden consumes nothing. When `consumeInput` is `false`, the binding hides nothing. A hidden binding is treated as off (§11.10).

`tags.actionTags` are metadata for title logic and tools. This specification defines no behaviour for them. To block an ability while a tag is present, put the tag in the ability’s `activationBlockedTags` (§8).

### 11.3 Action Sets

An Action Set is a context-based group of Actions that are active together. When a player enters a vehicle, the `OnFoot` set deactivates and the `InVehicle` set activates — driven by the same tag-based activation rules that govern abilities.

``` yaml
name: OnFoot
actions:
  - Move
  - Look
  - Fire
  - Aim
  - Reload
  - Jump
  - Sprint
priority: 0
activationTags:
  requiredTags:
    - State.Alive
  blockedTags:
    - State.InVehicle
    - State.Cutscene
inputBuffer:
  enabled: true
  bufferWindow: 0.12
  maxBufferSize: 2
```

#### Activation Rules

Action Sets activate and deactivate based on the owning GC’s tag state, evaluated whenever owned tags change:

1.  ALL tags in `activationTags.requiredTags` MUST be present on the GC (AND logic).

2.  NONE of the tags in `activationTags.blockedTags` MAY be present (OR logic to block).

3.  Multiple Action Sets MAY be active simultaneously. When two active sets contain the same Action, the set with the highest `priority` wins for that Action.

4.  When `exclusive` is `true`, activating this set deactivates all other non-exclusive sets at the same or lower priority. This is appropriate for modal contexts (vehicle controls, cutscenes, menu navigation).

The runtime SHOULD store the list of currently active Action Set names on the GC’s `ActiveActionSets` field for debugging and serialization.

#### Per-Set Input Buffering

Each Action Set MAY carry its own `inputBuffer` configuration (see §11.7). A set without one does not buffer. This enables per-context tuning:

- Fighting games: aggressive buffering (0.1s window, 5 buffer size)

- Platformers: moderate buffering (0.15s window, 3 buffer size)

- Menus: no buffering (avoid accidental double-confirms)

- Driving: no buffering (analog inputs are continuous, not event-based)

### 11.4 Device Inputs

A Device Input is a canonical, engine-agnostic identifier for a physical input on a hardware device. Device Inputs are referenced inline within Mappings using a `device` + `input` pair — they are not standalone entity files, since hardware is a finite catalogue, not game-specific authored data.

Identifiers use hierarchical dot notation, `{Category}.{Identifier}`. For the `Keyboard`, `Mouse`, `Gamepad` and `Gyro` devices the catalogue below is closed: a Mapping that names any other identifier for one of these devices is invalid, so that a Mapping written for one implementation binds the same inputs in every other. The schema (`schemas/input_mapping.json`) carries the same lists.

<table style="width:99%;">
<colgroup>
<col style="width: 16%" />
<col style="width: 16%" />
<col style="width: 66%" />
</colgroup>
<thead>
<tr>
<th style="text-align: left;">Device</th>
<th style="text-align: left;">Reports</th>
<th style="text-align: left;">Inputs</th>
</tr>
</thead>
<tbody>
<tr>
<td style="text-align: left;"><p>Keyboard</p></td>
<td style="text-align: left;"><p>Button</p></td>
<td style="text-align: left;"><p><code>Key.A</code> to <code>Key.Z</code>, <code>Key.0</code> to <code>Key.9</code>, <code>Key.F1</code> to <code>Key.F12</code></p>
<p><code>Key.Space</code>, <code>Key.Enter</code>, <code>Key.Escape</code>, <code>Key.Tab</code>, <code>Key.Backspace</code>, <code>Key.Delete</code>, <code>Key.Insert</code>, <code>Key.Home</code>, <code>Key.End</code>, <code>Key.PageUp</code>, <code>Key.PageDown</code>, <code>Key.CapsLock</code></p>
<p><code>Key.LeftShift</code>, <code>Key.RightShift</code>, <code>Key.LeftCtrl</code>, <code>Key.RightCtrl</code>, <code>Key.LeftAlt</code>, <code>Key.RightAlt</code>, <code>Key.LeftMeta</code>, <code>Key.RightMeta</code></p>
<p><code>Key.UpArrow</code>, <code>Key.DownArrow</code>, <code>Key.LeftArrow</code>, <code>Key.RightArrow</code></p>
<p><code>Key.Minus</code>, <code>Key.Equals</code>, <code>Key.LeftBracket</code>, <code>Key.RightBracket</code>, <code>Key.Backslash</code>, <code>Key.Semicolon</code>, <code>Key.Quote</code>, <code>Key.Comma</code>, <code>Key.Period</code>, <code>Key.Slash</code>, <code>Key.Backquote</code></p>
<p><code>Key.Numpad0</code> to <code>Key.Numpad9</code>, <code>Key.NumpadAdd</code>, <code>Key.NumpadSubtract</code>, <code>Key.NumpadMultiply</code>, <code>Key.NumpadDivide</code>, <code>Key.NumpadDecimal</code>, <code>Key.NumpadEnter</code></p></td>
</tr>
<tr>
<td style="text-align: left;"><p>Mouse</p></td>
<td style="text-align: left;"><p>Button</p></td>
<td style="text-align: left;"><p><code>Mouse.LeftButton</code>, <code>Mouse.RightButton</code>, <code>Mouse.MiddleButton</code>, <code>Mouse.BackButton</code>, <code>Mouse.ForwardButton</code></p></td>
</tr>
<tr>
<td style="text-align: left;"><p>Mouse</p></td>
<td style="text-align: left;"><p>Axis</p></td>
<td style="text-align: left;"><p><code>Mouse.Axis</code> (2D motion), <code>Mouse.Axis.X</code>, <code>Mouse.Axis.Y</code>, <code>Mouse.Scroll</code></p></td>
</tr>
<tr>
<td style="text-align: left;"><p>Gamepad</p></td>
<td style="text-align: left;"><p>Button</p></td>
<td style="text-align: left;"><p><code>Gamepad.FaceBottom</code> (A/Cross), <code>Gamepad.FaceRight</code> (B/Circle), <code>Gamepad.FaceLeft</code> (X/Square), <code>Gamepad.FaceTop</code> (Y/Triangle), <code>Gamepad.LeftShoulder</code>, <code>Gamepad.RightShoulder</code>, <code>Gamepad.LeftStickPress</code>, <code>Gamepad.RightStickPress</code>, <code>Gamepad.DPad.Up</code>, <code>Gamepad.DPad.Down</code>, <code>Gamepad.DPad.Left</code>, <code>Gamepad.DPad.Right</code>, <code>Gamepad.Start</code>, <code>Gamepad.Select</code></p></td>
</tr>
<tr>
<td style="text-align: left;"><p>Gamepad</p></td>
<td style="text-align: left;"><p>Axis</p></td>
<td style="text-align: left;"><p><code>Gamepad.LeftTrigger</code>, <code>Gamepad.RightTrigger</code>, <code>Gamepad.LeftStick</code> (2D), <code>Gamepad.LeftStick.X</code>, <code>Gamepad.LeftStick.Y</code>, <code>Gamepad.RightStick</code> (2D), <code>Gamepad.RightStick.X</code>, <code>Gamepad.RightStick.Y</code></p></td>
</tr>
<tr>
<td style="text-align: left;"><p>Gyro</p></td>
<td style="text-align: left;"><p>Axis</p></td>
<td style="text-align: left;"><p><code>Gyro.Pitch</code>, <code>Gyro.Yaw</code>, <code>Gyro.Roll</code></p></td>
</tr>
</tbody>
</table>

1.  **Keys are positions, not characters.** A `Key.*` identifier names the key at that position on a US QWERTY layout, whatever the player’s layout prints on it: `Key.W`, `Key.A`, `Key.S`, `Key.D` are the same four keys on an AZERTY keyboard. `Key.0` to `Key.9` are the digit row; the numeric keypad has its own identifiers.

2.  **On these devices a gesture is not an input.** A double click, a tap or a hold is the `triggerBehavior` of the Action (§11.2) or the `holdThreshold` of the binding (§11.5), applied to a catalogued input. There is no identifier such as `Mouse.LeftButton.Double`.

3.  **Touch is not catalogued in this version.** A `Touch` identifier follows the same notation and starts with `Touch.`: for example `Touch.Tap`, `Touch.Swipe`, and on-screen controls the title defines, such as `Touch.Button.Hint` or `Touch.Region.Left`.

4.  **Other hardware uses `Custom`.** VR controllers, flight sticks, steering wheels and keys outside the catalogue use `device: Custom` with a `customDeviceName`; their identifiers are the title’s own.

5.  **An uncatalogued input reports what the host declares.** For a `Touch` or `Custom` input, the host declares, when it bridges the input, how many components it reports; an input for which it declares nothing reports one. A runtime MUST NOT guess the count from the identifier: `Custom.Stick` is not a stick unless the host says so.

Implementations MUST bridge canonical Device Input identifiers to their engine-specific equivalents at runtime.

### 11.5 Input Mappings

A Mapping binds one or more Device Inputs to an Action, within an Action Set and optional platform context. This is the core data file that designers author to define "what button does what."

``` yaml
actionSet: OnFoot
platform: PC
bindings:
  - action: Fire
    inputs:
      - device: Mouse
        input: Mouse.LeftButton

  - action: Move
    compositeInputs:
      up:
        device: Keyboard
        input: Key.W
      down:
        device: Keyboard
        input: Key.S
      left:
        device: Keyboard
        input: Key.A
      right:
        device: Keyboard
        input: Key.D

  - action: Look
    inputs:
      - device: Mouse
        input: Mouse.Axis.X
      - device: Mouse
        input: Mouse.Axis.Y
    modifiers:
      - MouseSensitivity
```

#### Binding Types

*Simple binding*: A single Device Input maps to an Action. The most common case.

*Chord binding*: When the bound Action’s value type is `Digital`, multiple Device Inputs in the `inputs` array must all be active simultaneously for the binding to fire. Used for modifier keys (Shift+1 for an alternate ability slot). When a chord and a simple binding of another Action share an input, the chord SHOULD have a higher `priority` and its Action `consumeInput: true`, so that the simple binding is hidden while the chord is on (§11.2).

#### Hold Bindings

A binding with a `holdThreshold` turns on when its value has been nonzero, after its modifiers, without interruption for `holdThreshold` seconds of tick time. Released earlier, the binding never turns on. The timing is fixed in §11.10.

*Axis binding*: When the bound Action’s value type is `Axis2D` or `Axis3D`, the `inputs` array is not a chord. Its entries supply the components of the Action’s value in declaration order — the first entry is X, the second Y, the third Z — and each component is read independently every frame, so an entry at rest contributes zero and does not prevent the binding from producing a value. The array MUST contain either one entry per component (two for `Axis2D`, three for `Axis3D`), each naming a single-axis input such as `Mouse.Axis.X` or `Gamepad.LeftStick.Y`, or exactly one entry naming an input that already reports a vector of that size, such as `Gamepad.RightStick`. This is what makes the `Look` binding above a 2D look vector and not a chord. A `Digital` or `Axis1D` binding takes one-component Device Inputs only: an entry that names a vector Device Input, such as `Gamepad.LeftStick` (§11.4), is an authoring error, and the binding does not read its length. The composed vector is the raw value that enters the binding’s `modifiers` pipeline (§11.6). An `Axis1D` Action takes its value from a single entry.

*Composite binding*: The `compositeInputs` object composes multiple digital inputs into an axis value. This is how WASD keys produce a 2D movement vector on keyboard. Each slot is `1` while its input is held and `0` otherwise; an unset slot is `0`. Held means the slot’s input has a nonzero raw value, so an analog input at `0.25` in a slot counts as `1`: slots are meant for digital inputs. The value is X `= right - left`, Y `= up - down`, Z `= forward - backward`, scaled to length 1 when its length is above 1. An `Axis2D` Action uses X and Y, an `Axis3D` Action all three. `forward` and `backward` are for `Axis3D` only: on an `Axis2D` Action they are an authoring error. Opposite inputs held together cancel: W and S give the zero vector, so the binding is off (§11.10 rule *When an Action is on*).

#### Platform Filtering

When `platform` is set, the mapping only applies on that platform. Implementations SHOULD resolve platform at load time and discard non-matching mappings. When `platform` is omitted, the mapping applies universally.

A data set has at most one mapping for a given pair of `actionSet` and `platform`, a mapping with no `platform` counting as its own value. A runtime MUST refuse every mapping of a repeated pair: it does not choose one. A refused mapping does not stop the data set from loading: the runtime reports the mapping and the reason when it loads the data, and uses none of the mappings of that pair.

Multiple mapping files MAY target the same Action Set with different platforms, providing platform-specific defaults:

- `input_mapping_onfoot_pc.yaml` — keyboard + mouse bindings

- `input_mapping_onfoot_gamepad.yaml` — gamepad bindings

#### Rebinding

Bindings with `isRebindable: true` (the default) can be changed at runtime, per local player, through the remapping interface (§11.8). Bindings with `isRebindable: false` are fixed: `RemapBinding` never changes them, and they MUST NOT appear in the player’s controls settings screen.

### 11.6 Input Modifiers

An Input Modifier is a reusable processing step applied to raw input values as they flow through the mapping pipeline. Modifiers are standalone entities referenced by name — not inline configuration — enabling sharing across mappings and integration with player settings screens.

| Modifier Type | Description |
|----|----|
| DeadZone | Rescales values between `innerThreshold` and `outerThreshold` to the range 0 to 1, with `0` at or below `innerThreshold` and full value at or above `outerThreshold`; the output is continuous. Shape is `Axial` (per component) or `Radial` (length of the whole vector). See *Vector Values*. |
| Sensitivity | Linear multiplier applied to the value. Per-component multipliers `multiplierX`, `multiplierY`, `multiplierZ`. |
| ResponseCurve | Non-linear response curve. Types: `Linear`, `Exponential` (with `exponent`), `SCurve`, `Custom` (with explicit `curvePoints`). |
| AxisInvert | Inverts one or more axes (`invertX`, `invertY`). |
| AxisScale | Scales axes by arbitrary factors (`scaleX`, `scaleY`, `scaleZ`). |
| AxisSwizzle | Reorders axes (e.g. `swizzleOrder: "YXZ"` swaps X and Y). See *Vector Values*. |
| RadialScaling | Normalizes input to a maximum radius, clamping to the unit circle. |
| Normalize | Normalizes the input vector to unit length. |
| TriggerThreshold | Converts an analog value to digital, per component: `sign(c)` when `|c|` is strictly above `pressThreshold`, `0` otherwise. |
| Clamp | Clamps each component between `min` and `max`. |
| Custom | Engine-specific implementation via `calculatorClass`. |

``` yaml
name: StickDeadzone
type: DeadZone
params:
  innerThreshold: 0.15
  outerThreshold: 0.95
  deadZoneShape: Radial
userConfigurable: true
metadata:
  displayName: Stick Dead Zone
```

#### Parameter Defaults

A parameter that a modifier leaves out takes its default. `invertX` and `invertY` default to `false`, and `pressThreshold` to `0.5`. The other defaults change nothing (`innerThreshold` `0` and `outerThreshold` `1` change no value of length at most 1): `innerThreshold` `0`, `outerThreshold` `1`, `deadZoneShape` `Axial`, `multiplier` `1`, `multiplierX`, `multiplierY` and `multiplierZ` the value of `multiplier`, `curveType` `Linear`, `exponent` `1`, `scaleX`, `scaleY` and `scaleZ` `1`, `swizzleOrder` `XYZ`, `maxRadius` `1`; `min` and `max` bound nothing. A `Custom` curve without `curvePoints` is linear.

#### One-Component Values

A `Digital` or `Axis1D` binding carries a value of one component. Each modifier applies to it as follows:

- `DeadZone`, `Sensitivity`, `ResponseCurve`, `TriggerThreshold` and `Clamp` apply to the single value. `Sensitivity` uses `multiplier`.

- `AxisInvert` reads `invertX`; `AxisScale` reads `scaleX`.

- `AxisSwizzle` keeps the value when `swizzleOrder` starts with `X`, and gives `0` otherwise.

- `RadialScaling` clamps the value to the range from `-maxRadius` to `maxRadius`.

- `Normalize` gives the sign of the value: `-1`, `0` or `1`.

#### Vector Values

These formulas cover values of one, two and three components. `c` is one component, `v` the whole value, and `m` the Euclidean length of `v` over all its components (two for `Axis2D`, three for `Axis3D`). `sign(0)` is `0`.

- **`DeadZone`.** With `I = innerThreshold` and `O = outerThreshold`:

  - `Axial`, for each component, with `a = |c|`: `0` when `a ⇐ I`; `sign(c)` when `a >= O`; otherwise `sign(c) × (a - I) / (O - I)`.

  - `Radial`, on the whole value: the zero vector when `m ⇐ I`; `v / m` when `m >= O`; otherwise `(v / m) × (m - I) / (O - I)`. On a one-component value `Radial` is the same as `Axial`.

  - When `I >= O` there is no middle band: `0` (or the zero vector) when the length is at or below `I`, `sign(c)` (or `v / m`) above it.

- **`Sensitivity`.** X is multiplied by `multiplierX`, Y by `multiplierY`, Z by `multiplierZ`.

- **`ResponseCurve`.** The curve `f` applies to the length and keeps the direction: the output is `v × f(m) / m`, and the zero vector stays zero. On one component this is `sign(c) × f(|c|)`. `Linear`: `f(t) = t`. `Exponential`: `f(t) = t^exponent`. `SCurve`: `f(t) = u² × (3 - 2u)` with `u = min(t, 1)`; it has no parameter. `Custom`: `curvePoints` are read in ascending `in`, whatever order they are written in. `f(t)` is the linear interpolation between the two points whose `in` values surround `t`; at or below the first `in` it is the first `out`, and at or above the last `in` it is the last `out`. One point makes `f` constant. Each point has both `in` and `out`, and two points with the same `in` are an authoring error.

- **`Clamp`.** For each component: `min(max(c, min), max)`.

- **`TriggerThreshold`.** For each component: `sign(c)` when `|c| > pressThreshold`, otherwise `0`. A stick becomes an eight-way digital pad, and a trigger gives `0` or `1`.

- **`AxisSwizzle`.** Letter `i` of `swizzleOrder` names the input component that output component `i` takes: `YXZ` gives `(in.Y, in.X, in.Z)`. A letter that names a component the value does not have gives `0`, and a letter beyond the value’s size is ignored. The valid strings are the six orders of `XYZ`, and `XY` and `YX`, the same as `XYZ` and `YXZ`.

#### Pipeline Processing

Modifiers in a binding’s `modifiers` array are processed in order — the output of each modifier feeds into the next. The pipeline runs every frame for axis-type actions and on input events for digital actions.

A typical gamepad stick pipeline:

1.  Raw stick position → `DeadZone` (eliminate drift) → `RadialScaling` (normalize to unit circle) → processed value reaches the Action.

A typical mouse look pipeline:

1.  Raw mouse delta → `Sensitivity` (user-configurable multiplier) → processed value reaches the Action.

#### User-Configurable Modifiers

When `userConfigurable` is `true`, the runtime SHOULD expose the modifier’s parameters in the player’s settings screen (e.g. a sensitivity slider, an invert-Y toggle, a dead zone adjustment). The modifier’s `metadata.displayName` provides the label for the settings UI.

### 11.7 Input Buffering

Input buffering allows players to queue inputs during animations or recovery frames. Each local player (§11.9) has one buffer, ordered by arrival. An entry is governed by the `inputBuffer` field of the Action Set its trigger came through: the set that provided the Action when the trigger was made (§11.3). The entry records that set when it is buffered. An Action Set without one, or with `enabled: false`, does not buffer:

``` typescript
struct InputBufferConfig {
  /** Enable input buffering */
  enabled: boolean;

  /** Buffer window in seconds */
  bufferWindow: float;

  /** Maximum buffered entries of this set's Actions */
  maxBufferSize: number;
}
```

When input buffering is enabled for the Action Set that provides an Action:

1.  **What enters the buffer.** A trigger of the Action that comes from an input call, attempts at least one grant (§11.9), and activates none, is buffered, stamped with the tick time of the call and recording the set that provided the Action. A trigger made when a hold completes (§11.10 rule *Hold thresholds*) counts as coming from an input call, the press: it is buffered under the same conditions, stamped with the instant the hold completed. A `WhileHeld` repeat is not buffered. A trigger that matches no grant is not buffered. A trigger that activated something is not buffered.

2.  **Size.** A set’s `maxBufferSize` bounds the number of entries of that set’s Actions. When an entry would exceed it, the oldest entry of that set is dropped.

3.  **When it drains.** The buffer is drained at each update of the runtime, before the input calls of that update.

4.  **What is kept.** An entry is kept while `now - at < bufferWindow`, with the `bufferWindow` of its recorded set, and while that set is active. Other entries are discarded. An entry whose recorded set stops being active is discarded even if another active set also contains its Action.

5.  **Order and clearing.** Entries are tried in order, oldest first. The first that activates something clears the whole buffer, the entries of every set. Entries that fail stay until they expire.

6.  **A retry is an ordinary attempt.** Trying an entry attempts its grants like the trigger did. It goes through §8.3 like any activation, so a failed retry is a rejected activation, as a failed `WhileHeld` repeat is.

``` typescript
// Called at each update, before the input calls of that update.
// this.InputBuffer: the local player's buffer, ordered by arrival.
function DrainInputBuffer(): void {
  const now = GetTickTime();

  // Keep live entries only
  this.InputBuffer = this.InputBuffer.filter(entry => {
    const set = entry.ActionSet; // recorded when the entry was buffered
    return set.IsActive && now - entry.At < set.inputBuffer.bufferWindow;
  });

  // Oldest first; the first success clears every set's entries
  for (const entry of this.InputBuffer) {
    if (TryActivateAbilitiesByInputID(entry.ActionName)) {
      this.InputBuffer = [];
      return;
    }
  }
  // Failed entries stay until they expire
}
```

Buffered inputs MUST only be processed if the Action Set recorded in their entry is still active when the buffer is drained.

### 11.8 Remapping Support

Input mappings SHOULD be externalizable and modifiable at runtime. Each local player (§11.9) has its own mapper, so two players on one machine can bind differently:

``` typescript
/** How RemapBinding treats bindings of other Actions that use the new input */
enum RemapConflictMode {
  /** Apply the remap and list the conflicts (default) */
  Report,
  /** Each conflicting binding takes the old input in the slot that held the new one */
  Swap,
}

/** Names one binding of one mapping */
struct BindingRef {
  ActionSet: ActionSetName;
  /** The mapping's platform; absent for the mapping that names no platform */
  Platform?: string;
  /** Position of the binding in the mapping's bindings as loaded now; not meant to be stored */
  BindingIndex: number;
  /** The slot: an index into inputs, or a compositeInputs key */
  Slot: number | "up" | "down" | "left" | "right" | "forward" | "backward";
}

struct RemapResult {
  /** False when the call was refused or matched no rebindable binding */
  Applied: boolean;
  /** Why the call changed nothing, when Applied is false */
  Reason?: "NoMatch" | "ComponentMismatch" | "InvalidInput" | "SwapNotRebindable" | "DuplicateInput";
  /** Slots whose input this call replaced, swapped slots included */
  Changed: BindingRef[];
  /** Slots of other Actions that use the new input (Report), or that were swapped (Swap) */
  Conflicts: BindingRef[];
}

/** One per local player; every call reads and changes that player's bindings only */
interface IInputMapper {
  readonly PlayerIndex: number;

  /** The player's current bindings for an action, remaps included, among the mappings that apply to the current platform */
  GetBindingsForAction(action: ActionName, actionSet?: ActionSetName): Binding[];

  /** Replace oldInput with newInput in every rebindable binding of the action that uses it */
  RemapBinding(
    action: ActionName,
    oldInput: DeviceInput,
    newInput: DeviceInput,
    mode?: RemapConflictMode,   // default Report
    actionSet?: ActionSetName,  // default: every Action Set
  ): RemapResult;

  /** Drop this player's remaps for an action set, in the mappings of every platform */
  ResetToDefaults(actionSet: ActionSetName): void;

  /** Save this player's remaps; where is the title's concern */
  SaveMappings(): void;

  /** Load this player's remaps, replacing the current ones */
  LoadMappings(): void;
}
```

1.  **What a remap changes.** `RemapBinding` replaces `oldInput` with `newInput` in every rebindable binding of the Action that uses `oldInput`, in any slot: an entry of `inputs` or a slot of `compositeInputs`. It looks at the mappings that apply to the current platform, the platform’s mapping and the mapping that names no platform (§11.5), in every Action Set, or only in `actionSet` when it is given. A binding with `isRebindable: false` that uses `oldInput` is not a match. A call that matches several bindings changes them all: the player means "wherever this Action used this input". A call that matches no rebindable binding changes nothing and returns `Applied: false` with `Reason: "NoMatch"`, and so does a call that names an Action or Action Set the data does not define.

2.  **What `newInput` may be.** `newInput` is a whole `DeviceInput`: a remap may change the `device`, and `customDeviceName` with it, so a keyboard key may become a gamepad button. It MUST be a valid Device Input (§11.4), or the call is refused with `"InvalidInput"`. It MUST report as many components as `oldInput`: a button or a single axis reports one, a stick two, an uncatalogued input what the host declares (§11.4 rule *An uncatalogued input reports what the host declares*). Otherwise the call is refused with `"ComponentMismatch"`. A remap or a swap that would make one binding use the same Device Input in two slots, such as a chord that lists an input twice or a composite with one input in two slots, is refused with `"DuplicateInput"`. A refused call changes nothing.

3.  **One reason.** When several reasons apply, `Reason` is the first of `InvalidInput`, `NoMatch`, `ComponentMismatch`, `SwapNotRebindable`, `DuplicateInput`. `ComponentMismatch` comes after `NoMatch` because only a matched `oldInput` sits in a binding, where its component count is defined.

4.  **Conflicts.** A conflict is a binding of another Action, in the same Action Set and among the same applying mappings, that uses `newInput` in any slot. A chord or axis binding that uses it in one slot counts. A binding of the same Action that already uses `newInput` is not a conflict: it is `"DuplicateInput"` only when the remap would make one binding hold `newInput` twice. With `Report`, the default, the remap applies and `Conflicts` lists them; the title decides whether to warn the player. With `Swap`, each conflicting binding takes `oldInput` in the slot that held `newInput`. With `Swap`, `Conflicts` lists the swapped slots, and they are also in `Changed`. If any conflicting binding has `isRebindable: false`, the whole call is refused with `"SwapNotRebindable"` and changes nothing.

5.  **Fixed bindings.** A binding with `isRebindable: false` is never changed by `RemapBinding`, and SHOULD NOT be presented in the controls settings UI.

6.  **A changed binding is released, then new.** A binding changed by `RemapBinding`, `ResetToDefaults` or `LoadMappings` turns off, as in rule *A set that stops being active* (§11.10): if it was the last binding of its Action that was on, the Action turns off, `OnReleased` and taps do not trigger, and a `WaitInputRelease` on it completes (§10.8). A hold in progress on that binding is dropped. If its new input is already held, the binding stays off until that input is released, as in rule *A set that becomes active under a held input*; the next press turns it on. Buffered entries are kept (§11.7). A binding of another Action that a `Swap` changes follows this rule like any other changed binding. A binding the call does not change is not affected.

7.  **A saved remap names its slot by content.** A saved remap names its slot by the Action Set, the mapping’s platform (or none), the Action and the authored Device Input of the slot, with the input it was given; it does not name a position. `LoadMappings` applies each saved remap whose slot still exists in the authored mappings, is rebindable, and whose new input is still valid. It drops the others silently and does not fail, and it drops a saved remap that `RemapBinding` would refuse, such as one with `"ComponentMismatch"` or `"DuplicateInput"`. A saved remap for a mapping that does not apply on this platform is kept: it changes nothing here, the next `SaveMappings` writes it back, and `ResetToDefaults` for its set drops it. `BindingRef.BindingIndex` is a position in the mappings as loaded now and is not meant to be stored.

8.  **Remaps belong to the player.** `SaveMappings` and `LoadMappings` save and load the remaps of the mapper’s player. Where they are stored is the title’s concern; they are not GC state and are not saved with it (§14). `ResetToDefaults(actionSet)` drops that player’s remaps for the set, in the mappings of every platform; it takes no platform. `ResetToDefaults` on an Action Set the data does not define does nothing and is not an error, since no remap can exist for it. A title that wants one table for everyone makes the same calls for each player.

### 11.9 Input Routing

The sections above say what a device input becomes. This one says which GC receives it: the "owning GC" of §11.3.

1.  **Local players.** A runtime has zero or more *local players*, numbered from `0`. The number is the player’s `PlayerIndex`. Each device feeds one local player; how devices are assigned to players is the runtime’s concern.

2.  **Controlled GC.** A local player controls at most one GC at a time, and a GC is controlled by at most one local player. A scene placement with `playerIndex: n` (§18.2) is the GC that player `n` controls once the scene is loaded. Title code MAY give a player another GC at any time: a respawn, a vehicle, a possessed creature. A world load sets control the same way as a scene load, and it is a change of GC for every player (§14.6). A GC that is destroyed is controlled by nobody: at step 5 of its cleanup (§4.3) its player controls no GC, and rule *A player changes GC* applies. Nothing gives that player another GC; that is title code. Giving a player a GC that no longer exists changes nothing.

3.  **A player changes GC.** When title code gives a player another GC, or takes its GC away, every Action of that player that is on turns off: `OnReleased` and taps do not trigger, and a `WaitInputRelease` on the old GC completes (§10.8). Holds in progress are dropped. The player’s input buffer is cleared, since its entries were meant for the old GC (§11.7). Then the player’s Action Sets are activated from the new GC’s tags (§11.3), and an input already held stays off until it is released (§11.10 rule *A set that becomes active under a held input*). Abilities already active on the old GC are not cancelled: the old GC just receives no more input. Giving a player the GC it already controls changes nothing. A player with no GC still has held inputs: when it gains a GC, they stay off until released, by the same rule.

4.  **What control means.** The Action Sets of a player are activated from the tags of the GC it controls (§11.3). When one of the player’s Actions triggers, that GC attempts to activate each of its grants whose `inputId` names the Action (§4.6), in grant order (§8.1). Every such grant is attempted, whether or not an earlier one activated: an earlier activation can make a later one fail its checks (§8.3), with a cost it can no longer afford or a cooldown tag it now meets. The grants a trigger attempts are fixed when the Action triggers: the GC’s grants bound to the Action at that moment, in grant order. A grant that an earlier attempt of the same trigger removed is still attempted and fails the Granted check (§8.3), and a grant made during the trigger is not attempted by it.

5.  **GCs nobody controls.** A GC that no local player controls receives no input. Its grants MAY still carry an `inputId`: its abilities are activated by code (AI, title logic), so one controller configuration serves a player and a bot.

6.  **Not state.** Which GC a player controls is not GC state. It is not saved (§14), and it says nothing about affiliation (§17.2): a bot on the player’s side is not controlled by the player.

7.  **Networked titles.** `PlayerIndex` numbers the players of one machine. Which machine’s player controls which GC is decided by the title’s session logic; a placement’s `playerIndex` is then the default for a single machine.

### 11.10 Input and Time

The sections above describe input per frame. This one fixes how input meets tick time (§9.2), so that two runtimes given the same input calls at the same times reach the same state.

1.  **An input change is an outside call.** A change of a Device Input reaches the runtime as a call, made at the current tick time. Changes are processed in the order of the calls. They are calls made from outside an ability: at one instant they come before the waits, periodic executions and expiries due at it (§9.3 rule 4, §10.7 rule 8).

2.  **When an Action is on.** A binding is on when its value is nonzero after its modifier pipeline (§11.6), or, for a chord, when all of its inputs are, and it is not hidden by a consuming binding (§11.2). A binding with a `holdThreshold` is on only once its hold has completed (rule *Hold thresholds*). An Action is on when at least one of its bindings is on, among the mappings that apply to its Action Set: the mappings of the current platform together with the mappings that name no platform (§11.5). Several bindings of one Action are alternatives; several `inputs` of one `Digital` binding are a chord.

3.  **One value per Action.** When several bindings of an Action are on, the Action’s value is the value of one of them: the binding with the highest binding `priority`, and on a tie the first in the order of rule *One call, several Actions* (the platform’s mapping first, then the mapping that names no platform, bindings in declaration order). Values are never summed. Only bindings of the set that owns the Action count (§11.3). A binding that is off gives no value, whatever its raw input: one that is hidden (§11.2), one still waiting for its release (rules *A set that becomes active under a held input* and *A hidden Action*, and §11.8 rule *A changed binding is released, then new*), and one whose hold has not completed. The Action’s value is the value of a binding that is on, and zero when none is. This holds for axis Actions too.

4.  **Vector inputs.** A change of a Device Input that reports a vector, such as `Gamepad.LeftStick` or `Mouse.Axis`, is one input call that carries all its components. Its component inputs, such as `Gamepad.LeftStick.X` and `Gamepad.LeftStick.Y`, are views of the same value: they change with it, in that one call, so a diagonal move makes no intermediate value and no extra edge. A call may also name a component input; it then changes that component alone.

5.  **Edges.** `OnPressed` triggers when the Action turns on, and `OnReleased` when it turns off. Every edge triggers, in call order: a press and a release delivered between two updates are a press and a release, not nothing.

6.  **One call, several Actions.** When one input call changes several Actions, their edges trigger, and their holds start, in this order: Action Sets in descending `priority`, then by `name` in ordinal string order (rule *Equal priority*), and within a set, the mapping of the current platform first, then the mapping that names no platform (§11.5), the bindings of each in their declaration order. A set has at most one mapping of each kind (§11.5), so this order has no tie.

7.  **`WhileHeld`.** A `WhileHeld` Action triggers when it turns on, and then once at each later update of the runtime while it is still on, after the input calls of that update. It and buffered retries (§11.7) are the two triggers whose count depends on the update rate. An ability bound to it is paced by its own cooldown or duration, and it activates again at the first update at or after the instant its requirements pass.

8.  **A set that becomes active under a held input.** When an Action Set becomes active while an input bound to one of its Actions is already held, that Action stays off until the input is released: nothing is triggered, and the next press turns it on. This holds for a binding with a `holdThreshold` too: the held input starts no hold in that set, since the set never saw its press, and the next press starts one. A player who holds Fire while leaving a vehicle does not fire on foot.

9.  **A set that stops being active.** When an Action Set stops being active, each of its Actions that is on turns off, unless another active set still provides it. `OnReleased` does not trigger, since the player released nothing, but the Action is no longer held: a `WaitInputRelease` on it completes (§10.8).

10. **Buffered retries.** Buffered entries are tried at updates, like `WhileHeld` repeats (§11.7). The update instants are inputs of a run in this respect: a buffered entry activates at the first update at or after the instant its requirements pass, if it has not expired by then.

11. **Hold thresholds.** A binding with a `holdThreshold` turns on at its press time plus the threshold, if its value stays nonzero after modifiers without interruption until then. The press time is the tick time of the input call that delivered the press (rule *An input change is an outside call*): there is no earlier press instant, so a host that delivers input once per update presses at that update’s tick time. The completion instant is exact: it is processed like a wait due at that instant (§10.7), whatever the update step. Outside calls made at that instant come first (rule *An input change is an outside call*; §17.4 rule *An evaluation is one instant* for a region evaluation’s applications and removals), and the hold completes after them, with the other waits due at that instant. So an input call at that exact instant is processed before the hold: a release in it stops the hold and nothing triggers. A change of the active Action Sets made at that instant is settled before any hold due at it may complete: a hold whose set has stopped being active does not complete. A hold is ordered like a wait that began waiting at its press: among waits and holds due at one instant, it completes in the order they began, two holds in the order of their presses, and holds started by one call in the order of rule *One call, several Actions*. A hold that completes is an edge: the binding turns on at that instant and `OnPressed` triggers then. A binding released earlier never turns on. The hold counts only while the binding is not hidden: being hidden interrupts it, and once hiding ends the input must return to zero first (rule *A hidden Action*).

12. **A hidden Action.** An Action that is on turns off because of hiding when its last binding that was on becomes hidden (§11.2). `OnReleased` does not trigger, since the player released nothing, but the Action is no longer held: a `WaitInputRelease` on it completes (§10.8). A binding that has been hidden stays off after it stops being hidden, until its own value after modifiers, or for a chord the value of every input, has returned to zero; the next press turns it on. So a binding whose input is pressed while it is hidden never turns on for that press. With `Shift+1` consuming: `1` then Shift turns plain `1` off without `OnReleased`; Shift+1 then releasing Shift first does not fire plain `1`.

13. **Several local players.** The input calls of all players keep one order, the order of the calls. Inside one update, what the runtime does per player, the buffer drain and the `WhileHeld` repeats, is done in ascending `PlayerIndex`, each step for all players before the next step. Holds of all players are ordered together, like waits: by due time, then in the order they began (§10.7).

14. **Equal priority.** When two active sets of equal `priority` contain the same Action, the set whose `name` comes first in ordinal string order wins for that Action (§11.3 rule 3). Authors SHOULD give such sets different priorities.

# Part IV: Feedback, Networking, and Persistence

## 12. Gameplay Cues

### 12.1 Design Philosophy

Gameplay Cues enforce strict separation between Mechanics and Aesthetics. This separation provides:

- *Server Optimization*: Headless servers load no visual/audio resources

- *Client Customization*: Visual settings don’t affect gameplay

- *Network Efficiency*: Cues are not replicated; only trigger tags are

- *Platform Adaptation*: Different platforms can have different cue implementations

### 12.2 Cue Trigger Mechanism

Cues are triggered by Tags following the `GameplayCue.*` convention:

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_FireDamage"
durationPolicy: Instant
modifiers:
  - attribute: "Health"
    operation: Add
    magnitude:
      type: ScalableFloat
      value: -25.0
gameplayCues:
  - "GameplayCue.Impact.Fire"
```

When the Effect is applied: 1. Server applies the Effect and modifies attributes 2. `GameplayCue.Impact.Fire` tag is communicated to clients 3. Clients' Cue Managers instantiate the fire impact VFX/SFX

### 12.3 Cue Types

*Burst Cues* (Fire-and-Forget) : Triggered once, play to completion, clean themselves up.

``` typescript
class GC_Impact_Fire extends GameplayCueBurst {
  OnExecute(context: CueContext): void {
    const location = context.EffectContext.HitResult?.Location ?? context.EffectContext.WorldOrigin;
    SpawnParticleSystem("PS_FireImpact", location);
    PlaySound("SFX_FireImpact", location);
  }
}
```

*Looping Cues* (Duration-Bound) : Persist while at least one triggering Effect is active on the target (§12.4).

``` typescript
class GC_Status_Burning extends GameplayCueLooping {
  private ParticleComponent: ParticleSystem;

  OnAdd(context: CueContext): void {
    this.ParticleComponent = SpawnLoopingParticle("PS_BurningLoop", context.Target);
    StartLoopingSound("SFX_BurningLoop", context.Target);
  }

  /** context is absent when the state, not a `Remove`, stops the cue (SyncFromState, StopLoopingCuesOf) */
  OnRemove(context?: CueContext): void {
    this.ParticleComponent.Destroy();
    StopLoopingSound("SFX_BurningLoop");
  }
}
```

#### CueContext (normative)

Every cue notification carries a `CueContext`:

``` typescript
enum CueNotifyType { Execute, Add, Remove }

struct CueContext {
  /** The cue tag, as listed in the effect's gameplayCues */
  CueTag: Tag;

  /** The notification type */
  NotifyType: CueNotifyType;

  /** The GC the effect instance is active on */
  Target: GameplayController;

  /** The effect definition's name */
  EffectName: string;

  /** The Level of the effect instance (§9.9) */
  Level: integer;

  /** The EffectContext of the effect instance (§9.9) */
  EffectContext: EffectContext;

  /** The tick time of the notification */
  Time: number;
}
```

The instigator travels in `EffectContext.InstigatorGC`. Engine-specific data, such as a hit location, travels in the `EffectContext` (`HitResult`, `WorldOrigin`). Anything else, such as a magnitude or a location computed by the cue, is engine- or title-specific and not required.

### 12.4 Cue Manager

The Cue Manager is a client-side system responsible for:

1.  Receiving cue trigger notifications

2.  Matching tags to Cue implementations

3.  Instantiating and managing Cue resources

4.  Pooling frequently-used Cues for performance

A looping cue is identified by the pair (target GC, cue tag), not by the handle of the effect that triggered it. Cue tags use the reference-counting rule of §9.7 on their own count: the runtime counts, per GC, the active effect instances that carry a given cue tag in their `gameplayCues`, sends `Add` only when that count goes `0 → 1` and `Remove` only when it goes `1 → 0`. That count is not the count of any granted tag. Two effects that carry the same looping cue on the same target therefore share one cue instance, which stops when the last of them is removed. A burst cue (`Execute`) has no lifetime and is not tracked.

``` typescript
class GameplayCueManager {
  private CueRegistry: Map<Tag, GameplayCueClass>;
  /** One looping cue per (target GC, cue tag) */
  private ActiveLoopingCues: Map<[GCIdentity, Tag], GameplayCue>;

  HandleCueNotify(tag: Tag, context: CueContext, type: CueNotifyType): void {
    const cueClass = this.CueRegistry.get(tag);
    if (!cueClass) return;
    const key = [IdentityOf(context.Target), tag];

    switch (type) {
      case Execute:
        if (!cueClass.HandlesExecute) break;      // a looping-only cue ignores Execute
        const burstCue = this.InstantiateCue(cueClass);
        burstCue.OnExecute(context);
        break;

      case Add:                                   // cue tag count on the target went 0 → 1
        if (!cueClass.HandlesAdd) break;          // a burst-only cue ignores Add and Remove
        if (this.ActiveLoopingCues.has(key)) break; // already looping: a repeated Add is a no-op
        const loopingCue = this.InstantiateCue(cueClass);
        loopingCue.OnAdd(context);
        this.ActiveLoopingCues.set(key, loopingCue);
        break;

      case Remove:                                // cue tag count on the target went 1 → 0
        const activeCue = this.ActiveLoopingCues.get(key);
        if (!activeCue) break;                    // a repeated Remove is a no-op
        activeCue.OnRemove(context);
        this.ActiveLoopingCues.delete(key);
        break;
    }
  }

  /** Bring the looping cues of a GC to its state: after a restore, a world load, a reconnection, a late start */
  SyncFromState(gc: GameplayController): void {
    const contexts = gc.GetActiveCues();
    for (const [key, cue] of this.ActiveLoopingCues) {
      const [target, tag] = key;
      if (target !== IdentityOf(gc) || contexts.some(c => c.CueTag === tag)) continue;
      cue.OnRemove();                             // the state no longer has it, and no Remove was sent
      this.ActiveLoopingCues.delete(key);
    }
    for (const context of contexts) this.HandleCueNotify(context.CueTag, context, Add);
  }

  /** Stop the looping cues of a GC a world load ended, whose identity no instance of the world has */
  StopLoopingCuesOf(identity: GCIdentity): void {
    for (const [key, cue] of this.ActiveLoopingCues) {
      if (key[0] !== identity) continue;
      cue.OnRemove();                             // no Remove was sent
      this.ActiveLoopingCues.delete(key);
    }
  }
}
```

#### Cue Notifications (normative)

The runtime sends three notifications: `Execute`, `Add` and `Remove`.

*Counting.* For each GC and each cue tag, the runtime counts the active effect instances on that GC that carry the cue tag in their `gameplayCues`. `Add` is sent when the count goes `0 → 1`. `Remove` is sent when it goes `1 → 0`. No notification is sent for other changes of the count. A cue tag listed twice in one effect’s `gameplayCues` counts once and is notified once: an Instant effect that lists it twice sends one `Execute`.

*Which notification an effect produces.*

- An `Instant` effect sends `Execute` once, on application.

- A `HasDuration` or `Infinite` effect sends `Add` and `Remove` by the count above.

- A periodic effect sends `Add` and `Remove` for its lifetime like any durational effect. In addition it sends `Execute` at every periodic execution. This includes the execution on application when `executeOnApplication` applies; that `Execute` is sent after the `Add`.

A cue implementation handles the notifications it has a handler for and ignores the others. A looping-only cue ignores `Execute`. A burst-only cue ignores `Add` and `Remove`.

*Queue and merge.* An instance waiting in a `RunInSequence` queue (§9.6) is not active and counts for no cue. It sends nothing while queued, and nothing if it is removed while queued. When it starts running, it sends `Add` if its start takes the count `0 → 1`. A `RunInMerge` re-application sends nothing (§9.6). A `RefreshDuration` application sends nothing (§9.6).

*Context.* Every notification carries the context of the effect instance that caused it: the application, the periodic execution, or the start of a queued instance. A `Remove` carries the context of the instance whose end took the count to `0`. The instigator is that instance’s instigator (§9.9). When the instance has no instigator (a region-applied effect, §17.4), or the instigator GC no longer exists, the notification has no instigator. A `RunInMerge` re-application replaces the instance’s `EffectContext` (§9.6), so a notification sent after it, an `Execute` at a later execution or the `Remove`, carries the latest application’s context and instigator.

*Order.* A cue notification is emitted immediately after the effect event that causes it: the application, a periodic execution, an expiry, or a removal. Notifications follow processing order. When one effect event causes several notifications, they are sent in the order the effect’s `gameplayCues` lists the cue tags.

*State.* The runtime MUST let its host read the cue state of a GC without a notification. `GetActiveCues(gc)` returns one `CueContext` for each cue tag whose count on the GC is at least `1`. Each has `NotifyType: Add`, the current tick time as `Time`, and the `EffectName`, `Level` and `EffectContext` of one instance: among the running instances that carry the tag, the one that became active first. For a restored instance, that context is the one its record holds (§14.3.2). The entries are in the order those instances became active; two cue tags of one instance are in the order its effect’s `gameplayCues` lists them. Reading the state sends nothing and changes no count. A Cue Manager that starts to follow a GC whose applications it did not see, after a restore (§14.4), a reconnection or its own late creation, starts its looping cues from this list. After a restore (§14.4) or a world load (§14.6) it first handles every notification sent before it, then reads the list. It also stops the looping cues it runs for that GC that the list does not have, and after a world load, with `StopLoopingCuesOf`, those of every GC the load ended whose identity no instance of the world has: neither sent a `Remove`.

*Prediction replay.* A client’s rollback and replay (§13.8.5) send no notification of their own: `Execute` from replayed frames is dropped, and `Add`/`Remove` follow the net change of the count across the rollback and replay.

### 12.5 Server Optimization

On headless servers:

1.  Cue Manager is NOT instantiated

2.  Cue assets are NOT loaded

3.  Cue trigger tags are still processed for replication

4.  Memory footprint is significantly reduced

Implementations SHOULD support a headless mode flag:

``` typescript
if (!IsHeadlessServer()) {
  this.CueManager = new GameplayCueManager();
  this.CueManager.LoadCueAssets();
}
```

## 13. Network Replication

### 13.1 Replication Architecture

UGAS defines a client-server replication model where:

- The server is authoritative for all gameplay state

- Clients receive replicated state updates

- Clients may predict state changes locally

- Server reconciles predicted state with authoritative state

``` mermaid
sequenceDiagram
    accTitle: Server authority and client prediction
    accDescr: The server replicates its authoritative Gameplay Controller to the client proxy. The client predicts from local input and sends it to the server, which reconciles the client with authoritative state.
    participant Server as Server GC (Authority)
    participant Client as Client GC (Proxy)
    Server->>Client: Replicate
    Note over Client: Local input / prediction
    Client->>Server: Predicted input
    Server->>Client: Reconcile
```

### 13.2 Replication Modes

| Mode      | Effects    | Cues | Tags | Attributes | Use Case                    |
|-----------|------------|------|------|------------|-----------------------------|
| `Minimal` | None       | All  | All  | None       | AI entities, distant actors |
| `Mixed`   | Owner only | All  | All  | Owner only | Player characters           |
| `Full`    | All        | All  | All  | All        | Single-player, debugging    |

Minimal Mode  
Only Cue triggers and Tag changes are replicated. Effects and Attributes are server-only. Suitable for AI entities where clients don’t need full state.

Mixed Mode  
Full replication to the owning client; minimal replication to others. The standard mode for player characters in multiplayer games.

Full Mode  
Complete replication to all clients. Used for single-player games or debugging. Higher bandwidth cost.

### 13.3 Bandwidth Optimization

#### Delta Compression

Only changed values are transmitted:

``` typescript
struct ReplicatedAttributeSet {
  /** Bitmask of changed attributes since last update */
  DirtyMask: uint32;

  /** Only changed attribute values */
  ChangedValues: float[];
}
```

#### Dirty Bit Tracking

Attributes track their dirty state:

``` typescript
function SetBaseValue(attribute: Attribute, newValue: float): void {
  if (attribute.BaseValue !== newValue) {
    attribute.BaseValue = newValue;
    attribute.IsDirty = true;
    this.DirtyAttributes.add(attribute);
  }
}
```

#### Quantization

For bandwidth-critical scenarios, attribute values MAY be quantized:

``` typescript
struct QuantizedHealth {
  /** 0-255 representing 0-100% health */
  HealthPercent: uint8;
}
```

### 13.4 Client-Side Prediction

A client MAY predict an owned GC’s ability activation when it has the replayable state, server-assigned seed, and capacity required by §13.8. An ability with `asyncValidation.required: true` is predicted only when it also sets `predicted: true` (§8.8.4). Any other owned activation may be predicted. Prediction is optional; submitting an otherwise valid input to authority MUST NOT depend on being able to predict it.

``` typescript
function TryActivateAbility_Predicted(handle: AbilitySpecHandle): void {
  const request = NewActivationRequest(handle); // next Base; the root is node (Base, Sub 0), even without prediction
  if (CanPredict(request)) {
    const before = CaptureState();             // BEFORE cost, tags, tasks, or effects
    RegisterPrediction(request, before);
    if (!TryActivateAbility_Local(handle, request.Key)) {
      RestorePredictionState(before);          // undo partial speculative work
      RetireLocalSpeculation(request);
    }
  }
  SubmitOnce(request); // one message per Base with all its nodes; authority fallback also submits; retransmits reuse the Base
}
```

An *activation request* is the unit a client sends. There is one per independent input, identified by its `Base` (§13.8.1). It names the root activation as node `Sub 0` and lists every dependent activation the client made in the same frame as a further node `(Sub, ParentSub)`, each with the grant it activates and the client input it consumes (a by-name activation names one grant, §8.8.1). A client that does not predict sends the root node alone. A dependent activation made while a root executes adds a node to that root’s request; it does not allocate a Base and is not sent on its own. It is a node whether or not it passes its checks on the client: a node that fails a check, at the first prediction or at a replay, stays listed with its Sub and is ineligible (§13.8.5), and Subs are not renumbered, because as for a root the client’s state may be stale and the node gives the server’s own activation an identity. A dependent by-name activation (§8.3) of an ability the GC holds no grant of adds no node and takes no Sub: it fails the Granted check locally (§8.8.1) and there is no grant to name. The request is sent once, after the root’s same-frame execution has finished or its prediction has been unwound, so its node list is complete. A retransmission repeats the same Base and the same nodes.

The server executes the root. It MUST NOT activate a dependent node because the request lists it: a dependent activation happens on the server only when the server’s own execution causes it (§13.7). The server gives each such activation the Sub of the listed node that has the same ParentSub and grant, in Sub order. A listed node with no such activation is Rejected. An activation with no listed node has no outcome and appears only in State.

On the wire, the attempt ID of §8.8.1 for a client-requested activation is `(Base, Sub)`, within the Epoch and OwnerGC of the message that carries it. A runtime MAY keep its own attempt handle; it maps to that pair one to one. Outcomes, cancel messages and the attempts recorded in a `PredictionSnapshot` use the pair. An attempt the server started on its own has a server-allocated ID, which is never a `(Base, Sub)` pair of the epoch and never appears in `Outcomes` or `IncludedBases`.

`CanPredict` includes the window/capacity checks, synchronous activation requirements, replayable tasks and external inputs, and the predictability of known calculations, counted by the participation of §9.5 rule 4. A non-predictable dependency may be found after the root’s execution starts: a dependent activation is found, before its Commit, to apply an effect that has a `Predictable = false` calculation, a predicted activation applies such an effect (§9.5 rule 4), or a predicted activation runs a query marked non-predictable (§17.7). The client then acts as follows:

1.  **What is unwound.** For an activation of a request the journal holds, the client MUST unwind the activation in which the dependency is found and its dependent descendants (§13.8.5). It MAY unwind the other activations of the same request. It MUST NOT unwind an activation of any other request. An unwound activation loses every change it made to the owning GC, every draw it made (§9.5 rule 3) and every presentation overlay it created (§13.8.4): the client is left in the state a replay of its journal gives with the unwound activations ineligible (§13.8.5). What that replay refuses or cannot rebuild follows §13.8.5 and is not a discard under this rule. The cue notifications the unwind sends are those of a rollback (§13.8.5): by the net result.

2.  **The request.** The request keeps its Base and its nodes: an unwound activation stays listed with its Sub, as a node that fails a check does. A request not yet sent is sent once, as any request. A request already sent is not sent again, and nothing is sent about the find: a retransmission repeats the same message. The client MUST NOT submit a second logical activation.

3.  **Afterwards.** The unwound activations leave the replay journal and MUST NOT be predicted again: no replay runs them, including a replay from a State that does not yet represent their Base (§13.8.6). Their result reaches the client as the result of any activation it did not predict, by the outcomes of the Base and by replication.

4.  **The authority.** The core protocol sends nothing about the find, and the authority does nothing different. It handles the request as any request: each activation it gives a listed Sub draws from the stream of (`Seed`, `Sub`).

5.  **An activation that is not in the journal.** When the activation is one State gives the client (a Base already incorporated whose attempt goes on from State, or an attempt the authority started), rule 1 does not apply and nothing is unwound. The client does not make that application or run that query, and runs no further task of that attempt, cleanup tasks included. What the attempt did before stands, in the same step too, and the attempt stays stopped until an update’s State replaces it. It stops, where an instance State gives goes on without its calculations (§13.8.6), because what the attempt does next may depend on the result the client cannot have. The task that makes the find stops where it is: when it applies the effect to several GCs, the applications it already made stand and it makes no other. No cleanup task of a stopped attempt runs on the client, whoever ends the attempt: a local cancel, a cancel by another predicted ability (§8.6) or the destruction of the GC. The attempt otherwise ends as any attempt does, and what it owns is removed; the authority runs its cleanup tasks and their result replicates. That an attempt is stopped is client-local and no part of State. It holds through the client’s own restores of a checkpoint (§13.8.5).

The same holds for a dependency found during a replay, in an activation it runs again or in a replayed step. This is not a window expiry (§13.8.2): the client discards nothing the rules above do not name.

### 13.5 Server Reconciliation

Confirmation does not imply identical state: costs, targets, cooldown timing, or intervening server effects can differ. Success and failure both use the authoritative update protocol of §13.8.6. Restoring an old per-ability snapshot over current state is insufficient when predictions overlap.

``` typescript
function OnAuthoritativeUpdate(update: PredictionUpdate): void {
  // Foreign epoch/owner, or a revision that is not newer: ignore (idempotent, §13.8.6).
  if (!MatchesEpochAndOwner(update) || !IsNewerRevision(update)) return;
  // Malformed, partial or dependency-violating outcome set, or an invalid watermark:
  // resynchronize; never reconcile partially (§13.8.4, §13.8.6).
  if (!ValidateOutcomesAndWatermark(update)) {
    DiscardSpeculationAndPresentation();       // back to the last confirmed baseline
    AwaitResynchronization();                  // update.State is NOT installed; revision, request
    return;                                    // identities and input allocation are unchanged
  }
  AcceptTerminalOutcomes(update);              // once; receipt is not resolution
  const suffix = FindCompleteReplaySuffix(update);
  InstallAuthoritativeState(update.State);     // includes unrelated server-originated effects
  if (suffix == null || !WithinReplayBudget(suffix)) {
    DiscardSpeculationAndPresentation();
    AwaitResynchronization();                  // never replay a truncated history
    return;
  }
  for (const frame of suffix) {
    ReplayOwningGC(frame, update.Outcomes);    // original IDs; no RPCs or duplicate cues
  }
}
```

An update is handled in one of three ways. One from a foreign epoch or owner, or whose revision is not newer, is ignored. One whose outcome set is malformed, partial, or accepts a child of a rejected parent, or whose watermark is invalid, MUST trigger resynchronization (§13.8.4, §13.8.6): the client discards speculation, keeps its last confirmed baseline, and installs nothing from that update. Only a valid update is installed and replayed over.

Replay MUST exclude inputs already incorporated in the checkpoint, rejected attempts and all their dependent descendants, and activations unwound for a non-predictable dependency (§13.4). A Base with a terminal outcome in the update is incorporated (§13.8.6). Applying a newer update MUST NOT erase unrelated confirmed state. Old/duplicate revisions cannot overwrite newer state. Visual blending MAY hide corrections, but cannot change the authoritative gameplay result.

### 13.6 Replication Frequency Recommendations

| Actor Type | Update Rate | Notes |
|----|----|----|
| Player Character (LAN / low-latency) | 60-100 Hz | High frequency for responsive feel |
| Player Character (mobile / high-latency) | 20-30 Hz | Reduce to manage bandwidth; compensate with aggressive client-side prediction |
| Important AI | 30-60 Hz | Moderate frequency |
| Distant Actors | 10-20 Hz | Lower frequency acceptable |
| Static Objects | On Change | Event-based only |

> *High-latency guidance:* On connections with RTT \> 150 ms (common on mobile or cross-region play), implementations SHOULD lower the player-character replication rate to 20-30 Hz and increase prediction window depth accordingly. Attribute and Tag state SHOULD be sent at a lower rate than position to prioritise movement responsiveness. Dead-reckoning or interpolation SHOULD be applied on the receiving end.

### 13.7 Effect Application Authorization

`ApplyGameplayEffectToTarget` is the primary mutation surface of the GC pipeline and therefore a critical security boundary in networked environments.

#### Core requirement

Clients do not send effect applications. The only gameplay request a client sends is an ability activation request (§13.4): its `PredictionKey`, which is its attempt identity on the wire (§13.4), the granted ability it names, and any client-supplied input that ability consumes (for example target data). The server runs the ability on authoritative state and *derives* every effect application from that execution. It MUST NOT accept an effect class, effect spec, level, magnitude or `SetByCaller` value from a client as the content of an application, and clients MUST NOT be permitted to mutate server-authoritative GC state directly.

#### Validation pipeline

Before an effect application derived from a client-originated activation is executed on authoritative state, the server MUST have checked, at minimum:

1.  *Instigator authority* — the instigating GC is owned by the requesting client (or is a server-controlled entity). The owner is bound to the authenticated connection, never read from the payload (§13.8.1).

2.  *Ability ownership* — the request names an ability that the instigator has been granted (i.e., the ability spec exists in the instigator’s granted-ability list).

3.  *Ability is active* — the application is produced by an activation of that ability which the server itself accepted (§8.3) and which has not ended or been cancelled. A request cannot cause an application outside such an activation.

4.  *Target reachability* — the target GC is a legitimate target for the instigator at the time of application (range, line-of-sight, or game-rule checks as appropriate to the title; §17.3).

5.  *Effect class* — the effect is one that the ability’s own definition applies. The request carries no effect class, so there is no client-supplied value to trust.

6.  *Server-recomputed magnitudes* — level, modifier magnitudes, `SetByCaller` values and captured attributes are computed by the server from authoritative state. Values the client computed while predicting are never used.

7.  *Rate* — the activation passed the cooldown and cost checks on server state (§8.3), and the client’s requests stay within the limits the adapter advertises for actions per frame and pending requests (§13.8.2). Requests beyond those limits receive explicit backpressure; they are neither executed nor silently dropped.

If any check fails, the server MUST NOT apply the effect. The client learns the authoritative result — a rejected attempt, or state that does not contain the effect — from the update protocol of §13.8.6 and reconciles any prediction it has already applied locally through §13.5. There is no per-effect reply.

#### Predicted applications

When a client applies an effect locally as part of a predicted activation (under that activation’s `PredictionKey`), the local application is speculative only. Nothing about it is transmitted: the server reaches its own application, or none, by executing the same activation request. Implementations MUST treat predicted effect applications as unconfirmed until the server resolves the prediction key. When the predicted effect targets a GC the predicting client does not own, the additional cross-GC rules of §13.8.4 apply.

Only the authority makes grants. A predicted application of an effect that has `grantedAbilities` applies the effect’s modifiers and tags and makes no grant (§9.8). The grants arrive with the State that holds the instance (§13.8.6), under the handles the authority gave them. The reason is that an activation request names its grant by handle (§8.8.1), so a handle the client invented could name another grant on the authority.

This has a cost. Between a predicted application and the State that carries its grants, the ability is not granted on the client: a trigger of its Input Action finds no grant, and nothing is sent. A runtime MUST NOT predict the grant to hide this.

Only the authority makes the applications of `expirationEffects` (§9.2). A client, predicting or not, that ends an instance by an expiry in a simulated step removes it and applies none of its `expirationEffects`. The instances they start and the writes they make arrive with State (§13.8.6). The reason is that their seeds come from the controller stream, which State does not carry and a client never draws from (§9.5 rule 3, §13.8.6), and that the client may not hold the instigator. These applications are the authority’s own, as a periodic execution is: the validation of this section does not apply to them. A predicting client therefore shows the effect that follows an expiry when that State arrives.

A predicted removal does remove grants, because their handles are known. When the client’s own simulation ends an instance that holds grants, by a task or by an expiry in a simulated step, it removes those grants and cancels their attempts inside the speculation, in the order §9.8 gives. This is not a client cancellation of §8.8.5: nothing is recorded and nothing is sent. A rollback gives the instance, its grants and their attempts back with the checkpoint (§13.8.3).

An application that lists `removeEffectsWithTags` (§9.1) is predicted as any other. On a GC the client owns, its removals are part of the predicted application and are predicted removals, as above. On a GC the client does not own, the application is an overlay and removes nothing (§13.8.4): the result arrives by replication. A client that does not predict the applying effect because it is `AuthoritativeOnly` removes nothing.

``` typescript
// Client: the activation request is the only thing sent (§13.4). Effects the predicted
// ability applies locally stay local; for a non-owned target they create only a
// presentation overlay (§13.8.4).

// Server: validates the request, then executes the ability itself
function Server_OnActivationRequest(connection: Connection, request: ActivationRequest): void {
  const instigatorGC = ResolveOwnedGC(connection, request.Key.OwnerGC);   // 1. instigator authority
  if (!instigatorGC) { RejectOnce(request); return; }
  if (!WithinRequestLimits(connection)) { ReportBackpressure(request); return; }   // 7. rate
  const spec = instigatorGC.FindGrantedAbility(request.Handle);           // 2. ability ownership
  if (!spec) { RejectOnce(request); return; }
  if (!CanActivateAbility(spec)) { RejectOnce(request); return; }         // 7. cooldown, cost; tags
  ExecuteAbility(spec, request);   // tasks run on the server; applications go through the function below
}

// Server: every effect application the executing ability produces
function Server_ApplyDerivedEffect(
  activation: AbilityActivation,
  effectClass: GameplayEffectClass,
  targetGC: GameplayController
): void {
  if (!activation.IsActive) return;                                       // 3. ability is active
  if (!AbilityDefinitionApplies(activation.Ability, effectClass)) return; // 5. effect class
  if (!ValidateTarget(activation.InstigatorGC, targetGC, effectClass)) return; // 4. target reachability
  // 6. Level and magnitudes come from server state, never from the request
  const specHandle = MakeOutgoingSpec(effectClass, activation.Level);
  ApplyGameplayEffectToTarget(targetGC, specHandle);   // authoritative; replicates per §13.2
}
// The attempt's terminal outcome is published with the complete group result (§13.8.6).
```

#### Authoritative-only effects

Some effects MUST only ever be applied by the server (e.g., spawn effects, death effects, anti-cheat corrections). Such an effect SHOULD be marked by listing `Gameplay.Effect.AuthoritativeOnly` in its `effectTags`, and implementations MUST refuse to apply an effect whose `effectTags` contain `Gameplay.Effect.AuthoritativeOnly` on a client, even speculatively under a prediction key. A `Cost` or `Cooldown` effect refused this way does not fail the speculative Commit (§8.4). A client that refuses such an effect has still drawn its seed when the effect has `executions` (§9.5 rule 3).

### 13.8 Prediction Model (Normative)

This section defines the contract used by §13.4–§13.7 and §8.8. An adapter MUST document its finite limits, supported replay state and negotiated RNG profile. Unsupported prediction falls back to authority; it does not authorize dropping the activation request.

#### 13.8.1 PredictionKey

``` typescript
struct PredictionKey {
  ClientId: uint32;        // bound to the authenticated connection, never trusted from payload
  Epoch: uint64;           // server-issued connection generation
  OwnerGC: GCIdentity;     // stable identity, not a recycled object address
  Base: uint32;            // monotonic per connection epoch, one per independent input
  Sub: uint16;             // 0 for root; 1..65534 for dependent activations
  ParentSub: uint16;       // NONE (65535) only for root
  Seed: uint64;            // server-assigned seed for Base
}
const NONE = 65535;
```

The correlation identity is `(ClientId, Epoch, OwnerGC, Base, Sub)`. `Seed` is validated against the server’s assignment, not used to make a substituted key a new identity. Base values are allocated 1, 2, 3, … in each epoch: one per activation request, predicted or not, with no gaps, and every allocated Base is sent. Zero is not a Base. `ResolvedThrough` (§13.8.6) counts Bases, which is why the allocation has no gaps. The server MUST reject wrong owners/epochs, unknown parents, cycles, duplicate Sub values with different payloads, and values outside negotiated limits. Identical retransmissions MUST return the existing outcome without committing again. Renew the epoch before Base wrap; never allocate `NONE` as a Sub. An exhausted group falls back to authority without reusing keys. Retire old epochs so delayed packets cannot refer to a new activation.

Independent inputs, including two in one simulation frame, obtain distinct Base values. Same-frame activations caused by a root’s attribute/tag/event changes share its Base and Seed, allocate increasing Sub values, and record the actual parent. A later-frame activation depending on an unresolved earlier group MUST run authoritatively unless the adapter supplies an explicit, bounded causal-dependency extension; the core ParentSub field only names a parent within the same Base.

Seed derivation  
The server MUST supply seeds before prediction, either by distributing upcoming seeds or by sharing a root seed and an agreed derivation function. The server MUST validate the assigned seed and RNG profile on each request. Missing or mismatched seed/profile disables prediction. A seed that is not a valid value of its type (on the wire or in a request, anything that is not an unsigned 64-bit integer) is a missing seed. The client does not predict that request, whether or not anything in the activation would draw from the stream; the request goes to the authority as any non-predicted request does. A client MUST NOT predict with such a seed and fail only when the stream is first read. Calculations MUST consume the runtime stream specified in §9.5, never create their own stream. Knowing future seeds can permit selective input timing; server-originated seeds do not prevent this. Hidden or reward-sensitive randomness MUST use server authority.

#### 13.8.2 Prediction Window (Maximum Depth)

| Limit | Recommended default | Measurement |
|----|----|----|
| `MaxPredictionMillis` | 250 ms | Local monotonic time elapsed since the window origin. |
| `MaxPredictionFrames` | 16 | Simulated steps since the window origin, counting the step about to be simulated. Empty-input steps count. |

The *window origin* is the boundary at which the oldest action still in the replay journal (§13.8.5) began: the local monotonic time and frame count just before the oldest retained step, or those at which the oldest retained activation was made. It is the confirmed checkpoint while the journal continues from that checkpoint without a gap, and it moves forward when an update retires the records before its checkpoint. An empty journal has no window.

Both limits MUST be finite and positive. A limit is reached at equality, and reaching either one is expiry. Before simulating a step the client measures both: the local time now elapsed since the origin, and the steps since the origin including this one. If either has reached its limit, the step MUST NOT be simulated. Speculation therefore exists for less than `MaxPredictionMillis` and for at most `MaxPredictionFrames - 1` simulated steps (15 by default), and the journal never holds more than `MaxPredictionFrames` records. Check the limits before each step and activation, and check the time limit even when no step runs and no input arrives. A title MAY configure other limits (including for §13.6’s high latency guidance), but MUST retain finite bounds. Wall-clock adjustments and game-time pause/scale MUST NOT extend the real-time limit.

At expiry the client MUST discard speculative gameplay and presentation, restore the latest confirmed baseline, and await authoritative state. Expiry is not a server rejection or a cancellation. A delayed success may still update replicated cost/cooldown/state; it MUST NOT execute the request twice or resurrect an ended local presentation. Ordinary authority-only requests continue within finite transport/pending-request limits. If those are exhausted, report backpressure explicitly; never silently drop an accepted input or allocate indefinitely.

Adapters MUST also bound actions per frame, children per group, bytes per journal record, pending requests, and snapshot storage. Frames alone do not bound arbitrarily many actions. Limits MUST be advertised/documented; overflow uses authority or explicit backpressure. Clock-only expiry checks MUST NOT append simulation steps to replay history. An adapter that simulates multiple substeps within one frame MUST include those substeps in a finite replay-work budget; a frame limit alone does not bound them.

#### 13.8.3 CaptureState() Scope

Capture the owning GC before the first mutation of each speculative root. Child activations share that root checkpoint. A snapshot MUST be a deep copy or an equivalent immutable checkpoint/undo journal; references to mutable live state are insufficient.

| State | Required contents |
|----|----|
| Attributes | Base and Current values for registered Attribute Sets. |
| Effects | Active and queued effect instances, captured magnitudes, handles, remaining duration, periodic phase/count, execution-policy state, and grant provenance: the handles of the grants each instance holds (§14.3). |
| Abilities | Grants with their handles, active/pending phases, attempt IDs, the reference to each attempt’s `activationOwnedTags` effect (`ActiveOwnedTagsEffect`, §8), cooldown/charge state, and resumable task state. |
| Tags | Owned-tag counts and the effects and abilities responsible for those counts, generated effects included. |
| Random streams | Every stream the GC and its attempts and instances hold on this runtime: the activation stream of each active attempt, the effect stream of each instance that has one, and the controller stream when the runtime has one (§9.5 rule 3). Each is state, increment and raw-draw count, kept with its holder. |
| Replay context | Simulation frame, simulation time, and deterministic scheduler state necessary to resume the above. |

A prediction snapshot is a runtime checkpoint, not a §14 save. It is made and restored by one runtime, in one session, against one data set, and it has no exchange format. It holds everything a save holds for the GC (§14.2), in a form of the runtime’s choice, including the order instances became active, their handles and their captured values. It also holds what a save leaves out: Current values, active attempts, their waiting tasks and their activation streams (§9.5 rule 3). Restoring a checkpoint and restoring a save of the same instant give the same Attributes, effects and tags only when no ability is active; with abilities active, only the checkpoint gives them back, and a save holds the state they would leave if cancelled (§14.2). Pending remote operations are identified by attempt ID; restoring a snapshot MUST NOT restart a remote validation or undo an authoritative cancellation/outcome.

Restoration MUST NOT reapply Instant effects, re-consume costs, send RPCs, invoke gameplay callbacks, or emit cues. Replayable task implementations MUST supply capture/restore behavior; otherwise the dependent activation is non-predictable. Replayed gameplay events needed to rebuild local state run in a replay context that suppresses external side effects and duplicate presentation. Cancellation/ended-presentation records survive rollback.

World/physics state and other GCs are excluded. Spatial query inputs/results belong in the journal (§17.7); they do not expand the GC checkpoint into a world snapshot. Snapshot cost scales with the owning GC’s state size, not just the number of activations. An adapter MAY use delta checkpoints, but MUST preserve these semantics and its declared memory bound.

A checkpoint refers to another GC, as an instigator, a supplied target or the source of a live magnitude, by a reference that still means that GC when the checkpoint is restored. It never refers to it by its position in creation order (§17.2), which is not a name. Restoring a checkpoint does not bring back a GC destroyed since it was taken (§4.3). The restored references to that GC are references to a GC that no longer exists: the instance has no instigator and each of its late `Source` reads keeps the value the checkpoint holds for its Attribute (§9.4.2, §9.9), and the supplied target is not selected (§10.8). They are not linked to a GC created since with the same identity (§4.2).

#### 13.8.4 Multi-Ability and Cross-GC Prediction

A Base resolves with one complete set of terminal outcomes for its Sub keys. A parent may succeed while a child fails, but a child MUST NOT succeed if any ancestor failed. Parent rejection rejects its descendants. The client applies the complete group result atomically; this does not require reversing already committed server effects on unrelated GCs. A group with pending async validation is not terminal. Receipt acknowledgements are not confirmation. Malformed/partial outcome sets MUST trigger resynchronization, not partial reconciliation.

A client predicting an effect on a GC it does not own MAY create a presentation overlay keyed by the prediction identity. It MUST NOT mutate that target’s gameplay Attributes/Tags, run target gameplay callbacks, or use the overlay to trigger another gameplay prediction. Confirm replaces the overlay with replicated presentation; reject, local cancellation, expiry, or the unwind of its activation (§13.4) removes it. Repeated results cannot remove or emit presentation twice. Corrections to the target GC arrive by ordinary replication, never the owner’s rollback. Effects marked `Gameplay.Effect.AuthoritativeOnly` are excluded even from speculative application (§13.7).

A predicted application to a GC the client does not own still draws its derived seed from the activation stream (§9.5 rule 3). The overlay runs no calculation and holds no stream.

#### 13.8.5 Input History, Rollback Retention, and Replay Bounds

``` typescript
struct PredictedInputRecord {
  Frame: uint64;           // the client's count of simulated steps: the record's position in the journal
  SampledAt: number;       // LOCAL monotonic milliseconds at which the record began; never compared to server time
  DeltaTime: number;       // simulation seconds advanced by this record's step; absent when the record has no step
  Actions: OrderedInput[]; // made after the step: action values plus activation requests and original keys
  ExternalInputs: ReplayInputs; // recorded query inputs/results or other reproducible inputs
}
```

Keep one record per simulated step, including idle steps that advance effects/tasks. A record is opened by its step and then collects, in the order they are made, the actions made before the next step. An action made when the current frame has no record (before the first step after a checkpoint, or after recovery) opens a record that has no step. Replay preserves this order: a record’s step, then its actions. The per-frame action limit of §13.8.2 counts the actions of one record.

Retain a complete suffix after the restore checkpoint within BOTH window limits and the configured record/action/byte limits. Replaying MUST use the recorded DeltaTime, input order, keys, seeds, and RNG positions (§9.5 rule 3 says which stream position is restored); allocating new identities or reading current wall-clock time changes the simulation. No RPCs, remote validation calls, or duplicate presentation may escape replay. Before each replayed activation, run every activation check of §8.3 against the corrected state, as `RecheckMutableRequirements` does before Commit (§8.4). The attempt being replayed is excluded from the conflicting-activation check: an attempt that State holds as pending under the same `(Base, Sub)` is that attempt, not a conflict. The first prediction runs the same checks. An activation refused by any of them (grant, conflicting activation, required or blocking tag, a block by an active ability, cooldown, cost, range) is ineligible. An ineligible activation and its dependent descendants MUST NOT spend resources or grant tags/cooldowns; remove their speculation while retaining the original authoritative request. Other eligible branches may still replay. An activation unwound for a non-predictable dependency found late (§13.4) is ineligible from then on, at every replay.

A replay emits no cue notification of its own (§12.4). Every `Execute` caused by a replayed frame is dropped, including one the first prediction did not emit. Looping cues follow the net result: once the rollback and replay are complete, for each GC and cue tag the client compares the cue count of §12.4 with the count before the rollback. It sends `Add` if the count went from 0 to at least 1, with the context of the instance that now carries the tag and became active first, and `Remove` if it went from at least 1 to 0, with the context of the instance that carried the tag before the rollback and became active first. No other change of the count sends anything.

If the required suffix is absent, exceeds either limit, depends on non-replayable external state, or cannot resume its tasks, install authoritative state and await a fresh checkpoint. Do not replay a truncated suffix or invent missing steps. A locally failed/aborted prediction is unwound before later independent speculation is rebuilt; its dependent children are dropped.

The replay ring is separate from bounded unresolved-request metadata. A request may remain unresolved longer than the prediction window, but its speculative state may not. Discard expired replay data while retaining request identity until resolution or epoch retirement. Keep terminal outcomes through a contiguous resolved-input watermark; receipt of a request or resolution of a later input cannot advance past an earlier pending input. If retaining identities would exceed the finite request budget, apply backpressure/resynchronize the epoch.

Replay is owning-GC-only: it never advances physics, the world, other GCs, or external services. An adapter MUST bound total replay work by the window and per-step action limits.

#### 13.8.6 Authoritative Updates and Recovery

``` typescript
struct PredictionUpdate {
  Epoch: uint64;
  OwnerGC: GCIdentity;
  Revision: uint64;             // monotonically increasing authoritative state revision
  CheckpointFrame: uint64;      // Frame of the last client step State represents; 0 when it represents none
  ResolvedThrough: uint32;      // highest Base B such that every Base <= B of this epoch is terminal; 0: none. NOT packet receipt
  Outcomes: GroupOutcome[];     // complete per-Base sets of (Sub, ParentSub, Accepted/Rejected)
  IncludedBases: uint32[];      // Bases State represents that have no terminal outcome in this update
  State: PredictionSnapshot;    // owning GC only, including server-originated changes
}
```

An adapter MUST map the checkpoint to the client’s input journal without comparing clocks. `CheckpointFrame` is that mapping: the client does not replay the steps of records with `Frame ⇐ CheckpointFrame` and replays the later ones. Whether an activation is represented is never read from `CheckpointFrame`. It is said by `Outcomes` and `IncludedBases` alone: an activation made in a frame after the checkpoint can be incorporated, and one made before it can still have to be replayed.

A Base with a terminal outcome in the update is incorporated in that update’s State: its Accepted nodes are in State and its Rejected nodes contributed nothing. `IncludedBases` lists every other Base that State represents, including commits beyond a still-pending input and a Base whose root has committed while one of its nodes still awaits validation. The client replays no node of an incorporated Base, so replay never charges it again. A Base on which the server has executed nothing is not listed, and the client keeps replaying it unless it was unwound (§13.4).

The State of an update sent to the owning client lists every attempt that is active or pending on the GC; an attempt that was client-requested is listed with its `(Base, Sub)` identity (§13.4).

State lists every grant of the GC with its handle, and on each effect instance the handles of the grants it holds. When an installed State no longer holds an instance, the instance’s grants and their attempts go with the installation: no cancellation, no cleanup task and no cue of their own, because an installation replaces state and runs nothing. A replayed activation of such a grant then fails the Granted check and is ineligible (§13.8.5).

State names another GC by its identity (§4.2): the instigator of an instance, the supplied target of an attempt. For an instigator that no longer exists on the authority it names none, and carries the last value of each Attribute its late `Source` reads read (§9.4.2), as a save does (§14.3.2). For a supplied target that no longer exists it says so: that is not the same as an attempt with no supplied target (§10.8). A name that matches no GC the client has is a GC that no longer exists.

State also carries random streams, each as a stream state (§9.5.1) on its holder: the activation stream of each active attempt it lists and the effect stream of each instance it lists, and nothing else. A pending attempt has drawn nothing and carries none. State does not carry the controller stream: a client never draws from it under prediction, and it would reveal the seeds of effects the server starts later. A stream is named by its holder (the attempt, the instance’s handle), never by a name of its own. Installing State installs the positions it carries: they replace the client’s own for the attempts and instances State lists. A draw the client then makes, in a replayed step or later, continues from the authority’s position. An effect that a replayed Base applies is not in State; the replay draws its seed again from the activation stream (§9.5 rule 3).

The authority MAY leave a stream out of State (§9.5 rule 4). The client then does not run the Execution Calculations of that stream’s holder; it takes their results from a later update. The same holds, stream or no stream, for an instance State gives the client whose effect has a `Predictable = false` calculation: the client runs none of that instance’s calculations.

Outcomes/identities omitted because they precede the acknowledged resolved watermark need not be repeated. A fresh checkpoint plus watermark must suffice to recover after packet loss; a delta requires its declared base revision.

Only accept a matching epoch/owner and a newer revision with valid, dependency-closed outcomes and nondecreasing watermarks. A duplicate result is idempotent; an older state cannot overwrite newer state. If an unresolved attempt predates the supplied replay boundary and cannot be reconstructed from that checkpoint, use authority recovery rather than replay it against an incompatible state. Lost results are retransmitted under the same request ID or recovered from a fresh authoritative checkpoint. Disconnect retires the epoch and clears local speculation; reconnect requires a new epoch/checkpoint before predicting. `ResolvedThrough` MUST NOT exceed the highest Base allocated in that epoch. An invalid watermark triggers resynchronization without retiring request identities or advancing input allocation.

Example: the input with Base 10 predicts cost 10 from Mana 100, then Base 11 predicts cost 20. Authority rejects input 10 and includes an unrelated Mana +5 effect in its checkpoint (Mana 105). Replaying still-eligible input 11 once yields Mana 85, not 80 or 100. If input 11 is already included, use the authoritative Mana directly without charging it again. If input 11’s child fails, discard only that child’s branch. If the checkpoint’s replay suffix is missing or the window expires, show the authoritative baseline and wait; do not keep the old speculative cost.

The portable examples under `conformance/behavior/` exercise this protocol’s bounded reference model. They do not substitute for engine-specific task/physics/transport integration tests.

## 14. State Persistence

### 14.1 Overview

UGAS defines a persistence protocol so that the runtime state of a Gameplay Controller — attribute Base Values, active effects, granted abilities and region memberships — can be captured, serialized, and restored. Everything else on the GC, including Current Values and owned tags, is derived from those four components on restore (§14.2). The primary use cases are:

- *Save / Load* in single-player games ("save anywhere" support)

- *Reconnection* in multiplayer — restoring a player’s GC after a disconnect

- *Server migration* — transferring authoritative GC state between server processes

- *Replay systems* — recording and replaying gameplay state at arbitrary points

A save is faithful. Take a world, capture it at an instant, restore the capture into a world created from the same data, and give both worlds the same later calls. Both MUST then produce the same later events: the same events in the same order, at the same times and with the same values, to the runtime’s time resolution (§9.3 rule 7). Three things are outside this rule: an ability that is active at the capture (§14.2), state that belongs to the host (held input, a position the host has not reported), and, in a world save, the instance of a placement of another scene than the one the save names, detached or not: its placement’s `startupTags` effect and `playerIndex` are not restored (§14.6 rule 2). Random draws are inside it for a snapshot that holds its streams: a save holds the streams the later draws come from (§14.3.6). When a GC that draws is saved without its controller stream, the draws after a load are not covered.

A capture is a call made at its instant, like a region evaluation (§17.4). It closes the instant (§14.2). That is its only effect on the captured world.

Attribute Sets are the serialization boundary for attribute data (§6.1). This section defines the complementary protocol for active effect state, which is the primary source of complexity in GC persistence.

### 14.2 GC State Snapshot

A complete GC snapshot MUST contain the first three of these components, and the region memberships whenever the GC is a member of a region (absent, it is a member of none); they are the only authoritative state in it:

| Component | Content | Restoration Order |
|----|----|----|
| Attribute Sets | Base Values for every registered attribute (`SerializedAttributeSet`) | 1 — restore first |
| Active Effects | One `ActiveEffectRecord` per serialized effect instance (see §14.3) | 2 — re-apply after attributes |
| Granted Abilities | Ability class, level, input binding and handle of each grant that no effect instance holds (`SerializedAbilityGrant`) | 3 — after effects (effect-granted abilities return with their effect) |
| Region memberships | The regions the GC is a member of, and the instances each applied to it (`RegionMembership`) | 4 — after abilities |

A random stream is not a fifth component. It is part of its holder (§9.5 rule 3) and is saved on it: the controller stream on the snapshot, an effect stream on its record (§14.3.6).

The following state is *derived*. It is recomputed on restore and is never read from the snapshot:

| Derived state | Rule |
|----|----|
| Current Values | Recomputed when the restored modifiers are aggregated over the restored Base Values (§5). A snapshot MAY carry a `currentValue` copy per attribute for debugging and validation; a restore MUST NOT use it as input. A copy is a value of the saved state: when the capture leaves instances out (in-progress ability activations, below), it is the Current Value computed without them. A runtime that does not compute that value writes no copy in that snapshot. |
| Owned tags and their grant counts | Never serialized as independent state. Every owned tag is granted by an effect (§3.1, §9.7), so the tag container is rebuilt by re-applying the serialized effects and regenerating the runtime-generated ones (next row). A snapshot has no tag field. |
| Runtime-generated effects | Never serialized. This covers the Infinite effect an active ability generates for its `activationOwnedTags` (§8.1), and the Infinite effects the runtime generates from a controller’s `ownedTags` (§4), a scene placement’s `startupTags` (§18.2) and a region’s `grantedTags` (§17.4). On load they are regenerated from their source: the controller configuration, the placement, and each region the snapshot lists in `regions`. No region is evaluated at load. The effects a region applies through `appliedEffects` are not generated: they are records like any other (§14.3). A generated effect takes no handle (§9.9), so regenerating it issues none. |
| Team | Not captured. A GC’s `team` is part of what it is created from (§17.2): a restored GC takes it from its configuration or placement again. A world save names the team of an instance that is not a placement of its scene (§14.6). |
| In-progress ability activations | Not captured. A snapshot holds no ability in progress. It holds the state the GC would have if every active attempt had been cancelled at the capture instant (§8.6). The capture computes that state without changing the GC: the captured GC goes on with its abilities active. No attempt and no task state is written, and every grant is restored inactive. For each active attempt the snapshot leaves out its `activationOwnedTags` effect, and every running and waiting instance of each effect named by a `RemoveEffectFromOwner` task after the attempt’s waiting task. Those are the cleanup tasks a cancel runs (§10.7 rule 5): `RemoveEffectFromOwner` is the only one in the core vocabulary. Everything else is captured as it stands: the cost and cooldown effects applied at Commit, and every effect a task applied that no remaining cleanup task removes (§10.7 rule 4). Cancelling an attempt removes no grant, so the grants of a running instance stay; an instance that is left out is left out with the grants it holds (§9.8). An attempt that has not committed (§8.8.5) has applied nothing and leaves nothing out. End handlers and the cleanup of extension tasks are code and do not run at the capture: a title whose own code must run when an ability stops cancels the ability before it captures. No activation stream is written: it ends with its attempt, and every effect the attempt applied holds its own stream (§9.5 rule 3). Computing the state as if cancelled draws nothing. This is the exception of §14.1: after a load the GC continues as if its abilities had been cancelled at the capture, with no event. A world capture computes this state for the whole world at once, and every derived copy in the save (`currentValue`, `sourceLastValues`) is of that state (§14.6). A lone snapshot computes it for its own GC only. |
| Input | Not captured. Held inputs, the input buffer and which GC a player controls belong to the host (§11.9). After a load every input is released. |

A snapshot captures a *closed instant*: every application, removal, periodic execution and expiry due at or before the capture time has been processed, in the order of §9.3 rule 4. A runtime that holds the events of the current instant pending MUST process them before it captures, so capturing can execute effects. An effect due to expire at the capture time has therefore expired and is not in the snapshot, and an execution due at it has fired and is counted; this is why a record’s `remainingDuration` is greater than zero and its `periodElapsed` is less than its `period` (§14.3).

A capture is made between operations, never inside one. A capture requested while the runtime has an operation open MUST be refused: it returns no snapshot and changes nothing. An operation is open inside a callback the runtime makes while it processes an application, an execution, a removal or an expiry, inside a wait’s continuation (§10.7), between the removal of a `RunInSequence` running instance and the start of its successor (§9.6), between an application and the removals it makes (§9.1, §9.6), between an expiry and the applications it makes (§9.2), and from the first cleanup to the last exit of a scene unload (§18.3). The runtime MUST NOT finish the open work early in order to capture: that would run the rest of the instant out of order (§10.7 rule 8). A host captures between its calls, or from a notification the runtime delivers after the operation has committed. The two rules do not conflict: a capture requested inside an open operation is refused, and one requested between operations first closes the instant, so it is not a pure read.

A capture is also refused, and changes nothing, when a record’s instigator exists but has no stable identity to write (§14.3.2).

A world capture (§14.6) is also refused, and changes nothing, while the world holds no scene (§18.3): a world save names its scene. It returns no document and does not close the instant. The GCs such a world still holds may be captured one by one.

Numbers are written so that reading them gives back the same binary64 value. Not-a-number and the infinities never appear, and negative zero is written as zero. Integers written as decimal strings (handles and the `state` and `increment` of a stream) are canonical: no leading zero, and `0` only for zero.

``` typescript
struct GCSnapshot {
  /** Monotonic snapshot version for forward-compatibility checks */
  version: integer;

  /** Reference to the snapshotted GC */
  ownerActorId: string;

  /**
   * Title-defined clock reading at capture (wall-clock or game time). Written only when the host gives one.
   * It is not a duration and is not in tick-time units; it is only the reference point for §14.5.
   * An advance replaces or removes it (§14.5).
   */
  captureTimestamp?: number;

  /** Base Values, one entry per registered AttributeSet */
  attributeSets: SerializedAttributeSet[];

  /** Every serialized effect instance: active or queued, never Instant, never runtime-generated */
  activeEffects: ActiveEffectRecord[];

  /** The greatest effect handle the GC has issued. Absent: the greatest `handle` in `activeEffects`. */
  lastEffectHandle?: string;

  /** The greatest grant handle the GC has issued. Absent: the greatest grant handle in the snapshot. */
  lastGrantHandle?: string;

  /** The grants no effect instance holds, in grant order (§8.1) */
  grantedAbilities: SerializedAbilityGrant[];

  /** The regions the GC is a member of, in the order the regions are declared (§18.3). Absent: none. */
  regions?: RegionMembership[];

  /**
   * The GC's controller stream (§14.3.6). Absent: a restore of this snapshot alone leaves the controller
   * stream as it is; in a world load the instance has the stream of its Seed with no word drawn (§14.6).
   */
  stream?: StreamState;
}

struct SerializedAttributeSet {
  /** AttributeSet name (§6) */
  name: string;

  /** One entry per attribute registered in the set */
  attributes: SerializedAttribute[];
}

struct StreamState {
  /** RNG profile name (§9.5.1): `ugas-pcg32-v1` for the reference profile */
  profile: string;

  /** Generator state: unsigned 64-bit, as a decimal string */
  state: string;

  /** Stream increment: unsigned 64-bit and odd, as a decimal string */
  increment: string;

  /** Raw words drawn so far. The two initialization steps are not counted. */
  draws: integer;
}

struct SerializedAttribute {
  /** Attribute name, unique within its set */
  name: string;

  /** Authoritative Base Value at capture */
  baseValue: number;

  /** Debug/validation copy of the Current Value at capture. Never restored. */
  currentValue?: number;
}

struct SerializedAbilityGrant {
  /** `name` of the ability definition */
  abilityClass: string;

  /** Level of the grant (>= 1) */
  level: integer;

  /** Input Action bound to the grant (§11.2), when it has one */
  inputId?: string;

  /** Grant handle (§8.1), written like an effect handle. Preserved across save and load. */
  handle: string;
}

struct RegionMembership {
  /** `name` of the region (§17.4) */
  region: string;

  /**
   * Handles of the instances the region applied to this GC that are still running or waiting,
   * in the order it applied them. An instance that has ended is not listed.
   */
  appliedEffects: string[];
}
```

The normative form of a snapshot is `schemas/gc_snapshot.json`, and of a world save (§14.6) `schemas/world_save.json`, with their YAML twins beside them, reproduced in Appendix B. They are state documents: a runtime writes them and no author does. A runtime that can save MUST be able to write and read this form. It MAY keep another form for its own use. A document that does not validate against its schema is `malformed` (§14.4.1); the checks that need game data or compare records are the runtime’s.

### 14.3 Active Effect Record

Each instance of a `HasDuration` or `Infinite` effect is serialized as an `ActiveEffectRecord`, with two exceptions: runtime-generated effects are never serialized (§14.2), and a title MAY strip effects it does not intend to persist (§14.3.2). Instant effects modify Base Values directly and leave no active state; they are captured implicitly via the attribute snapshot.

A record describes *one* effect instance, and each instance has its own record.

Records appear in `activeEffects` in this order: first the running instances, in the order they became active on the GC; then the waiting instances of `RunInSequence` queues. An instance that waited in a queue became active when it started running, not when it was applied (§9.6), and a `RunInMerge` instance keeps the place of its first application. This is the order that §9.3 rule 4 and the `Override` tie of §5.3 use. A restore that keeps it makes the restored instances execute, expire and override in the order the originals would have. The waiting records are grouped by queue: the queues in the order of their running instances in `activeEffects`, and inside a queue in ascending `queueIndex` (§14.3.4). A queue with waiting instances always has a running one at a closed instant, since the next instance starts when the running one ends (§9.6).

``` typescript
struct ActiveEffectRecord {
  /** This instance's handle (§9.9), written as the decimal digits of a positive integer. Preserved across save and load. */
  handle: string;

  /** `name` of the GameplayEffect definition this instance was created from */
  effectClass: string;

  /** Duration policy of the originating effect */
  durationPolicy: "HasDuration" | "Infinite";

  /** Effect level at time of application */
  level: integer;

  /** Stable identity of the instance's instigator. Absent: the instance has none (§14.3.2). */
  instigatorGC?: string;

  /** `name` of the ability that applied this instance, whenever one did (§14.3.2) */
  sourceAbility?: string;

  /** Remaining duration in tick-time units (§14.3.1). Present if and only if durationPolicy is HasDuration. */
  remainingDuration?: number;

  /** Periodic execution state. Present if and only if the effect has a `period` (§14.3.3). */
  periodicState?: PeriodicExecutionState;

  /** Execution policy state (§14.3.4). Present if and only if the effect's policy is RunInSequence. */
  executionPolicyState?: ExecutionPolicyState;

  /** Rank among the running instances of the world, in the order they became active (§14.3.5). Never on a waiting record. */
  activationOrder?: integer;

  /**
   * Attribute values captured at application: the Current Value each `snapshot: true` magnitude
   * read (§9.4.2), and each `OnApplication` capture of an Execution Calculation (§9.5). Keyed by
   * the side the magnitude or capture names, then by attribute name. A `source` entry of an
   * instance that never had an instigator was read from the target (§9.4.2). Live magnitudes are
   * recomputed on restore and are never stored here.
   */
  capturedAttributes?: { source?: Map<string, number>; target?: Map<string, number> };

  /**
   * Value of each Attribute the instance's late `Source` reads read (§9.4.2) when its instigator
   * is another GC, keyed by attribute name (§14.3.2)
   */
  sourceLastValues?: Map<string, number>;

  /** SetByCaller magnitudes supplied at application time, keyed by data tag */
  setByCallerMagnitudes?: Map<string, number>;

  /**
   * The kept value of each modifier whose magnitude is a `CustomCalculation` (§9.4.2), keyed by
   * the modifier's index in the effect's `modifiers` list as decimal digits ("0" is the first)
   * (§14.3.2)
   */
  customMagnitudes?: Map<string, number>;

  /**
   * Handles of the grants this instance holds (§9.8): one for each entry of its effect's
   * `grantedAbilities` that was granted, in declaration order, skipping the entries whose ability
   * the runtime refused (§9.8, "A refused grant"), written like `handle`. Present if and only if
   * the instance is running and holds at least one grant.
   */
  grantHandles?: string[];

  /** The instance's effect stream (§14.3.6). Present if and only if the effect has `executions`. */
  stream?: StreamState;
}
```

#### 14.3.1 Duration Encoding

`HasDuration` effects MUST serialize the time they have left as a *remaining duration*, not as an absolute wall-clock or game-time deadline. The value is expressed in the runtime’s tick-time unit — the unit the title advances the runtime by (§9.2 note): seconds for a real-time title, turn-steps for a turn-based one. It is the same unit as the effect’s authored `duration` and `period`.

| Field | Semantics |
|----|----|
| `remainingDuration` | Tick time remaining at the moment of capture, greater than zero. On restore, the effect timer resumes from this value. |

This rule constrains the serialized form, not a runtime’s memory. A runtime MAY hold absolute due times internally; what it serializes is the fields of §14.3, and it MUST be able to restore from those fields alone, onto a clock other than the one the snapshot was captured on.

Rationale: absolute timestamps couple serialized state to the clock source. A remaining duration is portable across sessions, servers, and time zones. The `captureTimestamp` on the snapshot provides the reference point if an implementation needs to compute how much time has elapsed since capture (e.g., to expire effects during an offline period — see §14.5); converting that gap into tick-time units is the title’s responsibility.

#### 14.3.2 Provenance

`instigatorGC` is the stable identity of the instance’s instigator (§9.9). It is written whenever the instance has an instigator that exists at capture: the GC’s own `ownerActorId` for a self-applied instance, the other GC’s identity otherwise. It is absent in two cases only: the instance has no instigator (a region applied it, §17.4, or it was applied at the expiry of an instance that had none, §9.2), or its instigator no longer exists. A record without `instigatorGC` restores an instance with no instigator. A loader MUST NOT read it as self-applied. A title gives a stable identity to every GC that can instigate. A capture that would write a record whose instigator exists but has no `ownerActorId` is refused and changes nothing (§14.2).

`sourceAbility` is the `name` of the ability whose Commit or task applied the instance (§8.4, §10.8); for an instance an expiry applied, it is that of the expired instance (§9.2). It is written whenever there is one. After a `RunInMerge` re-application both fields describe the latest application (§9.6).

`sourceLastValues` holds, for each Attribute the instance reads from an instigator that is another GC by a late `Source` read (a live `Source` magnitude, a `Source` magnitude evaluated at a periodic execution, an `OnExecution` `Source` capture, §9.4.2), its Current Value at the capture, or the kept value when the instigator no longer exists. It is written when the instigator is another GC and the effect makes such a read, whether that GC still exists or not. It is then required: it holds every Attribute those reads read, on the effect as the restoring runtime defines it, and a load refuses a record that lacks one (`content-mismatch`, §14.4.1). A key the effect does not read is ignored. A record whose instigator is the GC itself, or that has no instigator, needs none. A record whose effect makes no late `Source` read has no `sourceLastValues`, and a loader reads an empty one (`{}`) as absent. An `instigatorGC` that names no GC of the restoring world is an instigator that no longer exists: the instance is restored with no instigator, and every late `Source` read uses the value in `sourceLastValues` for its Attribute (§9.4.2). The value stays for the rest of the instance’s life: a later capture writes the same `sourceLastValues` again, with no `instigatorGC`.

`customMagnitudes` holds the kept value of each modifier whose magnitude is a `CustomCalculation` (§9.4.2), keyed by the modifier’s index in the effect’s `modifiers` list, written as decimal digits (`"0"` is the first): for example `customMagnitudes: {"0": 12.5}`. It is written when the effect has at least one such modifier, and it then holds every such index. A waiting record holds it too: the value was evaluated when the instance was queued (§9.4.2). It is required: on the effect as the restoring runtime defines it, a load refuses a record that lacks the value of one of its `CustomCalculation` modifiers (`content-mismatch`, §14.4.1). A key that names no `CustomCalculation` modifier of the effect is ignored. A record whose effect has no such modifier has no `customMagnitudes`, and a loader reads an empty one (`{}`) as absent. A restore does not run the calculator: the instance uses the kept value. A capture writes the kept value and never runs the calculator, whatever the instigator’s values are at the capture.

Of the `EffectContext` (§9.9) a record holds these fields and no other. A restored instance has no `EffectCauser`, `SourceObject` or `HitResult`. The `WorldOrigin` of an instance a region applied is again that region’s `origin`.

No record is required to carry provenance, and a load never discards a record. A title that does not want an effect to outlive a save leaves its record out when it captures, or removes it from the document before the load. `Gameplay.Effect.Persistent` in `effectTags` is the mark such a filter reads: this specification gives it no other meaning. A filter is title logic, and a snapshot it has changed is no longer covered by the rule of §14.1.

#### 14.3.3 Periodic Execution State

For effects with `period` settings (§9.3), the serialization record MUST capture where the effect is within its current period cycle, so that the phase of its executions is restored exactly:

``` typescript
struct PeriodicExecutionState {
  /** Tick time elapsed since the last periodic execution (or since application, before the first); 0 <= periodElapsed < period */
  periodElapsed: number;

  /** Scheduled executions performed: `n` of §9.3 rule 1. The execution on application is not counted. */
  executionCount: integer;
}
```

On restoration:

1.  The period timer resumes from `periodElapsed`, counting toward the next execution at the configured `period` interval. The next execution is therefore due `period − periodElapsed` after the restore, exactly as it was at capture, and each later execution a whole number of `period` after that one. Due times are computed from the restore time, not accumulated (§9.3 rule 1).

2.  The effect MUST NOT re-execute for the current period on load, and `executeOnApplication` MUST NOT fire again. A periodic tick fires only when the resumed timer reaches the next period boundary; a tick due exactly at expiry fires before the effect is removed (§9.3).

3.  `executionCount` is the `n` of §9.3 rule 1: the scheduled executions the instance has performed. The execution that `executeOnApplication` adds is not counted. It needs no field: a running instance of an effect that executes on application has made it, and a waiting one has not. The activation time of the restored instance is `restore time − periodElapsed − executionCount × period`, on the restoring clock.

"Exactly" is to the restoring runtime’s time resolution (§9.3 rule 7), with one case the record itself MUST settle. When, at capture, the effect’s expiry is the same instant as one of its own executions, the serialized numbers MUST agree on it: `remainingDuration` equals `(period − periodElapsed) + n × period` for that execution ($`n \ge 0`$), to the precision of the serialized numbers. A time resolution may scale with the magnitude of the clock, so a snapshot captured on an old clock can be restored onto a younger one whose resolution is finer. Two fields that agreed only within the capturing runtime’s resolution would then restore as two instants, and a final execution that fell after the expiry would be lost.

The capturing runtime obtains that equality by adjusting `remainingDuration`. It MUST NOT adjust `periodElapsed`: that field sets the phase of every later execution, and moving it can reorder them against the executions of other effects.

> [!NOTE]
> This is the only coincidence a snapshot guarantees. An event of *another* effect that lies within one time resolution of such an instant, without being the same instant by that effect’s own resolution, can be ordered differently after a restore than it would have been without one. As with §9.3 rule 7, content whose outcome depends on the order of events that close together is not portable.

#### 14.3.4 Execution Policy State

The execution policy (§9.6) groups instances by their *instance key*: the pair (target GC, effect `name`). Within one snapshot the target GC is fixed, so records with the same `effectClass` share an instance key.

``` typescript
struct ExecutionPolicyState {
  /**
   * 0-based position of this instance in the RunInSequence queue of its instance key.
   * 0 is the running instance; higher values are waiting, in order.
   */
  queueIndex: integer;
}
```

##### RunInParallel

Each concurrent instance is serialized as an independent `ActiveEffectRecord` with its own `handle`, `remainingDuration` and `periodicState`. No `executionPolicyState` is stored. On restore, all instances resume independently with their own timers.

##### RunInSequence

The GC keeps one queue per instance key. Queued instances that are waiting (not yet active) MUST also be serialized, one record each, and every record of the queue MUST carry an `executionPolicyState`. Within one instance key the `queueIndex` values MUST be `0 .. n−1` without gaps or duplicates.

The running instance (`queueIndex: 0`) carries its own `remainingDuration` and `periodicState`. Queued instances have their full duration remaining and no period progress (`periodElapsed: 0`, `executionCount: 0`) — they have not started — and contribute no modifiers, tags or abilities until they start. On restore, the GC reconstructs the queue in ascending `queueIndex`, whatever the order of the records in `activeEffects`: the running instance resumes with its saved timer state, and queued instances wait in order.

##### RunInMerge

A merged effect is a single logical instance regardless of how many times it was applied: exactly one record per instance key, carrying the merged remaining duration (the time until the latest-ending application expires). No `executionPolicyState` is stored.

#### 14.3.5 Order Across Controllers

`activationOrder` ranks a running instance among the instances of its world, in the order they became active: §9.3 rule 4 and the `Override` tie of §5.3 order the instances of every GC together. Only comparisons matter: the values need not be consecutive. In a world save (§14.6) every running record carries one, and no two records of the save share a value. In a snapshot captured alone it is optional, for all its running records or none. Within one snapshot the running records are in ascending `activationOrder`, so record order and `activationOrder` never disagree. A waiting record carries none: it takes its rank when it starts.

A world load ranks the restored instances by `activationOrder`, across all its controllers. A restore of one snapshot into a world that already runs, and not as part of a world load, does not read `activationOrder`: the restored instances rank after every instance already active in that world, in record order.

#### 14.3.6 Random Stream

A stream is saved with its holder, as a `StreamState` (§9.5.1): the profile, the state, the increment and the number of raw words drawn. A snapshot has no table of streams and no stream has a name. `GCSnapshot.stream` is the GC’s controller stream. A record’s `stream` is the effect stream of that instance (§9.5 rule 3).

A runtime whose GC has a controller stream MUST write it in `stream`, whether or not anything has drawn from it. That includes a Seed the runtime picked because the host gave none (§9.5 rule 5): from then on it is state like any other. A snapshot without `stream` says nothing about the controller stream: a restore leaves the controller stream of the GC it is made into as it is. In a world load that GC is one the load has just created: its controller stream is the stream of its Seed with no word drawn (§14.6).

A record carries `stream` exactly when its effect has `executions`. A waiting record carries the stream it was given when it was applied, with `draws` `0`: it took its seed then and has executed nothing. A `RunInMerge` record carries the stream of its first application.

A snapshot holds no activation stream. No ability is in progress in a save (§14.2), an activation stream ends with its attempt, and every effect an attempt applied holds its own stream.

The next word depends on `state` and `increment` alone. `draws` is a count for checks and reports. `state` and `increment` are unsigned 64-bit values written as canonical decimal strings (§14.2), never as JSON numbers (§9.5.1).

### 14.4 Restoration Protocol

Restoring a GC from a snapshot MUST follow this sequence:

0.  **Check.** Check the document as a whole (§14.4.1). A document that is refused leaves the GC exactly as it was, whatever of the steps below ran to find the fault.

1.  **Restore Attribute Base Values.** For each `SerializedAttributeSet`, set each attribute’s stored Base Value to the serialized `baseValue`, verbatim. The value MUST NOT be clamped on load: bounds can depend on modifiers that are not restored yet, and a stored Base is only ever clamped by the Base Value write rule of §5.4. Do NOT recompute Current Values yet. Install the controller stream from `stream`, when the snapshot has one (§14.3.6).

2.  **Re-apply Active Effects.** For each `ActiveEffectRecord`, reconstruct the `EffectSpec` from the stored `effectClass` definition, `level`, `setByCallerMagnitudes`, `capturedAttributes` and `customMagnitudes`, and create its instance on the GC using the restoration overrides (handle from `handle`, duration from `remainingDuration`, periodic state from `periodicState`, queue position from `executionPolicyState`, stream from `stream`, grant handles from `grantHandles`). Modifiers are added, Tags are granted and Abilities are granted exactly as for a normal application, but timers are initialized from the serialized state rather than from the effect’s configured values, and the application-time side effects listed below are suppressed. A running record’s grants take the handles of its `grantHandles`, in declaration order; which entries grant is computed again from the content, as at an application (§9.8). A waiting record makes no grant (§9.8). After a restore the GC issues handles above `lastEffectHandle`. Handles the GC issued between the capture and a restore of it into the same GC belong to the state the restore replaces: the title drops them, like every other reference into that state. The GC may issue those numbers again, since a save, then a restore, then an application must write what a fresh process loading that save would write (§14.1): a restore puts the GC back on the timeline of its save, and effect and grant handles are unique along the timeline the GC is on (§8.1, §9.9). No seed is drawn for a restored instance: a restore is not an application (§9.5 rule 3).

3.  **Restore Granted Abilities.** Re-grant the grants no effect instance holds (`grantedAbilities`). Effect-granted abilities are restored automatically in step 2. Each grant takes its `handle` again. The grants of the restored GC are in grant order by their handles (§8.1), whichever step restored them. After a restore the GC issues grant handles above `lastGrantHandle`, and may issue again, as in step 2, the grant handles issued between the capture and a restore of it into the same GC.

4.  **Regenerate runtime-generated effects and restore memberships.** Generate again, from their source, the effects that are never serialized (§14.2): the controller’s `ownedTags` and the placement’s `startupTags`. They take no rank among the restored instances (§9.7). For each entry of `regions`, make the GC a member of that region again: generate the region’s `grantedTags` effect, and take the instances named by `appliedEffects` as the instances that region applied, in that order. No region is evaluated and nothing is applied: the next evaluation is the next one the host or the runtime’s cadence makes (§17.4). No ability is active after a restore, so no `activationOwnedTags` effect is regenerated. A generated effect takes no handle (§9.9): regenerating it issues none and leaves `lastEffectHandle` where step 2 set it, so a run that saved and loaded issues the same handles as one that never did.

5.  **Recompute Current Values.** With all modifiers back in place, trigger a full attribute recalculation. The resulting Current Values SHOULD match the pre-save state.

6.  **Validate.** Compare each restored Current Value with the snapshot’s `currentValue` copy, where it has one. A difference above the runtime’s documented value tolerance refuses the load (`value-mismatch`, §14.4.1). This check belongs to the check of step 0: the GC is left exactly as it was before the restore began. A copy can be checked only when the document restores everything its value reads. In a load where a record makes a late `Source` read (a live `Source` magnitude, a `Source` magnitude evaluated at a periodic execution, an `OnExecution` `Source` capture, §14.3.2) and its `instigatorGC` resolves to a GC that exists and that the document does not restore (another GC at a restore of one snapshot, a GC outside the world at a world load, §14.6), no `currentValue` copy of the document is compared. The values of such a GC at the load are not those of the capture, and the rule of §14.1 does not cover what reads it. An `instigatorGC` that names no existing GC (§14.3.2) leaves the copies compared, and so does a record whose instigator is the GC itself, and a record whose values were all captured at application: it reads nothing of its instigator later.

A restore replaces the state of the GC it is made into: its Base Values, every running and waiting instance, its grants and its region memberships. Activations in progress on that GC end with no event and run no task. Its pending attempts (§8.8.1) are dropped with no outcome reported and no event: their timers and reservations are released, and a result that arrives later applies to nothing. A destroyed GC is not restored into. A title that brings an instance back creates a GC with that identity and restores into it; it is another GC (§4.2).

A restore and a world load are made between operations, like a capture (§14.2). Requested while the runtime has an operation open, the call is refused and changes nothing. A runtime MAY also refuse a world load requested while the scene the save names is not in place (§14.6). The scene is in place when the world has the regions of the scene the save names. A `scene` the data does not have is `unknown-reference` (§14.4.1), never a call made too early. Neither refusal is an invalid saved state, and neither has a reason of §14.4.1: the call was made too early, and the caller makes it again once the operation has completed or the scene is in place. An advance (§14.5) changes no GC and may be made at any time.

Restoration is not a new application. As for a prediction checkpoint (§13.8.3), restoring MUST NOT reapply Instant effects, re-consume costs, execute `executeOnApplication` or the current period again, invoke gameplay callbacks, or emit cues: no burst cue is executed and no cue notification is sent for a restored effect. A restore sends no notification afterwards either. The cue counts are those of the restored instances, so a `Remove` is sent as usual when a count later goes `1 → 0`. A host that shows cues brings its looping cues to the restored state itself, from `GetActiveCues` (§12.4). It handles every notification sent before the restore before it reads `GetActiveCues`. It then starts the ones the list has, and stops the ones it runs for that GC that the list does not have, since the restore sent no `Remove` for them. Burst cues are never replayed.

Restoring active and queued effect instances restores the dependencies of their live magnitudes as they stood at capture, a queued instance’s included (§9.4.2). The application tests of §9.1, the cycle check among them, are not run again on restore: no record is tested on its own as it is re-applied. The restored state as a whole is checked once instead, at step 0: if the live magnitudes of the restored running and waiting instances, with the attribute-referenced bounds (§5.4), form a cycle (§9.4.2), the document is an invalid saved state and the load is refused (`dependency-cycle`, §14.4.1). A world load checks across all its controllers. A restore of one snapshot checks the dependencies of the world as it would be after the restore, transitively, not only the restored GC and the GCs its magnitudes read directly. A faithful save never fails this check, since every application it holds was checked; an edited document, or one loaded against data whose bounds changed, can.

``` typescript
function RestoreGC(gc: GameplayController, snapshot: GCSnapshot): void {
  gc.BeginRestore();                           // suppress cues, callbacks and on-application execution

  // 1. attributes — stored verbatim, no clamping; attr.currentValue is ignored
  for (const set of snapshot.attributeSets) {
    const attrSet = gc.GetAttributeSet(set.name);
    for (const attr of set.attributes) {
      attrSet.RestoreBaseValue(attr.name, attr.baseValue);
    }
  }
  if (snapshot.stream) gc.RestoreControllerStream(snapshot.stream);   // §14.3.6

  // 2. Serialized effects — a RunInSequence queue is rebuilt in queueIndex order
  for (const record of InQueueOrder(snapshot.activeEffects)) {
    const spec = ReconstructEffectSpec(record);
    gc.ApplyGameplayEffect(spec, {
      RestoredHandle: record.handle,
      ResumeRemainingDuration: record.remainingDuration,
      ResumePeriodicState: record.periodicState,
      ResumeExecutionPolicyState: record.executionPolicyState,
      ResumeStream: record.stream,               // installed as is; no seed is drawn
      RestoredGrantHandles: record.grantHandles  // the grants of its grantedAbilities, in order
    });
  }
  gc.SetLastEffectHandle(snapshot.lastEffectHandle ?? GreatestHandle(snapshot.activeEffects));

  // 3. The grants no effect instance holds
  for (const grant of snapshot.grantedAbilities) {
    gc.RestoreGrant(grant.abilityClass, grant.level, grant.inputId, grant.handle);
  }
  gc.SetLastGrantHandle(snapshot.lastGrantHandle ?? GreatestGrantHandle(snapshot));

  // 4. Runtime-generated effects come from config and placement; memberships from the snapshot, no evaluation
  gc.RegenerateRuntimeGeneratedEffects();
  for (const membership of snapshot.regions ?? []) {
    gc.RestoreRegionMembership(membership.region, membership.appliedEffects);  // also generates its grantedTags effect
  }

  // 5. Recompute
  gc.RecalculateAllAttributes();

  gc.EndRestore();                             // nothing is sent; the host reads GetActiveCues (§12.4)
}
```

`InQueueOrder` yields the running records in snapshot order, then the waiting records of each `RunInSequence` instance key in ascending `queueIndex`.

#### 14.4.1 Invalid Saved State

A load is all or nothing. A refused load leaves the target exactly as it was, whatever the runtime did to find the fault, and nothing of it can be observed: no event, no notification, no handle or stream word consumed. A document that fails a check is an *invalid saved state*. The load is refused, the target is left exactly as it was, and the runtime reports a reason from the table below that applies to the document. A world load (§14.6) is refused as a whole when any part of it is. A runtime SHOULD make the checks in the order of the table and report the first that fails; when several fail, any one of their reasons is a correct report. For a world save the order of the table is over the whole document, not instance by instance.

| Reason | When |
|----|----|
| `unsupported-version` | `version` is not one the runtime reads. |
| `malformed` | The document breaks a rule of its form that needs no game data: a required field is missing or has the wrong type; a `handle` is used twice in one snapshot; the `queueIndex` values of one `effectClass` are not `0 .. n−1`; a waiting record has a `periodElapsed` or an `executionCount` that is not `0`; a `regions` entry names a handle that no record has; a region is listed twice in one snapshot’s `regions`; a `lastEffectHandle` is below a `handle`; a grant handle (a `grantedAbilities` `handle` or a `grantHandles` entry) is used twice in one snapshot; a `lastGrantHandle` is below a grant handle of the snapshot, one in a `grantHandles` included; a waiting record carries `grantHandles`; a running record is listed after a waiting record (§14.3); a waiting record carries an `activationOrder`; some but not all running records of one snapshot carry an `activationOrder`; the `activationOrder` values of one snapshot repeat or do not ascend along its running records (§14.3.5); a `stream` whose `state` or `increment` is above 2^64−1, or whose `increment` is even; a waiting record whose `stream.draws` is not `0` (§14.3.6). In a world save, also: a `time` below 0; an `instances` entry with `rotation` and no `position`; a running record without an `activationOrder`; an `activationOrder` used twice in the save; an `instanceId` used twice; a snapshot whose `ownerActorId` is not its `instanceId`. |
| `unknown-reference` | The document names something the restoring data does not have: an Attribute Set, an Attribute (also one listed under a set whose definition does not have it), an effect, an ability, a region, a scene, a controller configuration, a placement (a world save `instances` entry without `controller` names a placement of the scene, §14.6). Also an Attribute Set, or an Attribute of a set, that the data has but the GC restored into does not register, and a region that the data has but that is not a region of the world loaded into: for a world load, of the scene the save names. Also an `ownerActorId` that is not the identity of the GC restored into, and a `stream` whose `profile` the runtime does not implement. Also a restore into a GC that no longer exists (§4.3). |
| `content-mismatch` | A record disagrees with the definition it names: another `durationPolicy`; a `periodicState` on an effect without a `period`, or none on an effect with one; a `periodElapsed` that is not below the `period`; an `executionPolicyState` on an effect that is not `RunInSequence`, or none on one that is; two records of one `RunInMerge` effect; a `stream` on an effect without `executions`, or none on one that has (§14.3.6); a running record whose `grantHandles` are not as many as the grants its effect makes on the restoring runtime, computed again at the load (§9.8), an absent `grantHandles` counting as none; a `grantedAbilities` entry whose ability the restoring runtime refuses to grant (§4.3, §8.3). Also a magnitude that cannot be evaluated from the record (a missing `SetByCaller` key, a missing captured value, a curve the runtime cannot resolve, §9.4.2), a record whose `instigatorGC` is another GC and whose `sourceLastValues` lacks an Attribute its effect reads by a late `Source` read (§14.3.2), whether that GC exists or not, a record whose `customMagnitudes` lacks the value of a modifier of its effect whose magnitude is a `CustomCalculation` (§14.3.2), and a registered Attribute for which the snapshot has no Base Value. |
| `dependency-cycle` | The live magnitudes of the restored running and waiting instances, with the attribute-referenced bounds (§5.4), form a cycle (§9.4.2). |
| `value-mismatch` | A recomputed Current Value differs from the snapshot’s `currentValue` copy by more than the runtime’s documented value tolerance (step 6). A load in which step 6 compares no copy, because a record makes a late `Source` read of a GC the document does not restore, has none to differ. |

Three things are not invalid. A Modifier on an Attribute the GC does not register is skipped, as on application (§9.1). An `instigatorGC` that names no GC of the restoring world is an instigator that no longer exists (§14.3.2). An effect whose `maxInstances` is now below the number of its records is restored whole: the tests of §9.1 are not run again.

Nor is the scene the world holds, or its holding none, an invalid saved state: a runtime that needs the scene in place first refuses the call as made too early (§14.4), with no reason of this table.

A change of data that these checks cannot see, such as another magnitude or another `period` value, is not detected: the restored instance follows the data it is loaded with. A title that loads saves made against other data changes the document before the load. An advance (§14.5) removes the copies it makes stale itself. `currentValue` copies are optional in a snapshot (§14.2). A title that patches balance between save and load therefore leaves them out when it captures, or removes them from the document before the load; otherwise a patched magnitude on an active instance refuses the load (`value-mismatch`).

### 14.5 Offline Duration Advancement

Real time can pass between a save and a load (a mobile idle game). A title has two ways to account for it.

It can load the save and advance the world by the elapsed time. Every execution and expiry is then made at its time, in the order of §9.3, and every event is emitted (§9.3 rule 3). This is live play (§14.1).

Or it can advance the document before the load. This section defines that. An advance performs no periodic execution and makes no application: it lists them. The advanced document is the document a capture would write (§14.2) of a world loaded from the document and run for `elapsed` with no call from the host, at the end of that time, with those two differences. No call means no application, no removal, no activation, no input and no region evaluation (§17.4).

Executions write Base Values and nothing else (§9.3 rule 5, §9.5), and nothing that starts or ends an instance reads an Attribute after its application (§9.1, §9.4.2). So an advanced document is exact in its structure, but for the instances the listed applications would have started and what follows from them: its records, their timers, queue positions and order, the handles, the grants and the memberships are those of live play. It is not exact in its values:

- Base Values are those of the capture. The writes of the listed executions are not made.

- Current Values are computed from those Base Values at the load, under the instances that remain.

- `executionCount` counts no listed execution, and every `stream` of a record is as saved.

- An advance emits no event. No handler of the title runs for an expiry, a start or a tag change of the gap.

Serialized durations are in tick-time units (§14.3.1), so the title first converts the gap between `captureTimestamp` and the current clock reading into that unit. That clock is one that goes on between sessions, such as a wall clock: the title gives its reading at the capture and reads it again at the advance. A clock that restarts with the process cannot measure the gap. A turn-based title, whose tick time does not follow the wall clock, normally advances by zero.

An advance reads the game data: `period`, `executeOnApplication`, `grantedAbilities` and `expirationEffects`. It is made by the runtime that loads the document, against the data the document is loaded with.

`elapsed` is finite and not negative. An advance by `0` changes nothing and returns two empty lists. An advance by a negative `elapsed`, or by one that is not finite, is refused: it returns neither list and changes nothing. A clock that went backwards gives a negative gap. What that means is the title’s decision; a title that wants no change passes `0`.

An advance checks the document as a load does (§14.4.1), except `value-mismatch` and `dependency-cycle`, which need a restored world. A document that fails is refused with the same reason: the advance returns neither list and changes nothing. An advance refuses only what can be checked against the document and the game data. A lone snapshot does not say which GC or world it is for. Its advance does not check that it is of the GC it is restored into, that its Attribute Sets and their Attributes are those that GC registers, that every Attribute that GC registers has a Base Value, or that its regions are regions of the loading world: the load checks them (§14.4.1). A world save names its scene and, for each instance, its controller configuration or its placement (§14.6). Its advance makes those checks as the world load does, with the same reasons: an Attribute Set or an Attribute that the configuration of the instance does not register (`unknown-reference`), an Attribute it registers for which the snapshot has no Base Value (`content-mismatch`), and a `regions` entry that names a region that is not of the save’s scene (`unknown-reference`). That each snapshot is of its instance needs no data: a snapshot whose `ownerActorId` is not its `instanceId` is `malformed`.

An advance compares times as the runtime does in live play (§9.3 rule 7): a time at offset `t` into the gap is compared at the time resolution the runtime has at a clock of `t` for a lone snapshot, whose gap starts at clock `0`, and at a clock of `time + t` for a world save. A runtime whose resolution does not scale with the clock has one resolution for the whole advance; either way, this is what makes the advance agree with the run it stands for.

``` typescript
struct MissedExecutions {
  Owner: string;               // `ownerActorId` of the snapshot that holds the instance
  Record: ActiveEffectRecord;  // the instance, as its record was in the document before the advance
  FirstAt: number;             // tick time after capture of the first listed execution (0 < FirstAt <= elapsed)
  Period: number;              // the instance's Period
  Count: integer;              // the listed executions: Count executions of the instance's schedule (§9.3 rule 1),
                               // the first at FirstAt, each next one Period later (Count >= 1)
  OnApplication: boolean;      // true: the first of them is the execution on application of a record
                               // that started in the gap (§9.6), at its start time
}

struct MissedExpiration {
  Owner: string;               // `ownerActorId` of the snapshot that held the instance
  Record: ActiveEffectRecord;  // the instance, as its record was in the document before the advance
  At: number;                  // tick time after capture of its expiry (0 < At <= elapsed)
  Effects: string[];           // the names its effect's `expirationEffects` (§9.2) lists that the game data has, in listed order
}

struct MissedEvents {
  Executions: MissedExecutions[];
  Expirations: MissedExpiration[];
}

/**
 * `document` is a lone GCSnapshot or a WorldSave. `elapsed` is in tick-time units, already converted
 * by the title: finite and not negative. `timestamp` is the title's clock reading for the advanced
 * document, when it gives one. Run before the load.
 * `AtOrBefore` and `SameInstant` compare offsets to the time resolution (§9.3 rule 7).
 */
function AdvanceOfflineTime(document, elapsed: number, timestamp?: number): MissedEvents {
  if (!IsFinite(elapsed) || elapsed < 0) return Refuse();     // nothing is changed
  CheckDocument(document);                                    // refused as a load refuses it (§14.4.1)
  const missed: MissedExecutions[] = [];
  const expirations: MissedExpiration[] = [];
  if (elapsed === 0) return { Executions: missed, Expirations: expirations };   // nothing is changed

  // Every instance that runs during the gap, in the order it became active (§14.3.5):
  // by activationOrder in a world save, in record order in a lone snapshot.
  const runs: Run[] = RunningInActivationOrder(document).map((r) => NewRun(r, 0));
  let nextOrder = GreatestActivationOrder(document) + 1;      // of the document as given
  let changed = false;

  // 1. Expiries and starts, in the order of §9.3 rule 4.
  for (;;) {
    const due = runs.filter((x) => !x.ended && AtOrBefore(x.end, elapsed));   // one due at `elapsed` expires
    if (due.length === 0) break;
    const t = Min(due.map((x) => x.end));
    for (const x of due.filter((d) => SameInstant(d.end, t))) {               // in activation order
      x.ended = true; changed = true;
      RemoveRecord(x.snapshot, x.record);                     // with its grantHandles: those grants are gone (§9.8)
      for (const m of x.snapshot.regions ?? []) {
        m.appliedEffects = m.appliedEffects.filter((h) => h !== x.record.handle);
      }
      const next = FirstWaiting(x.snapshot, x.record.effectClass);
      if (next) {                                             // the hand-over (§9.6): it starts at x.end
        const y = NewRun(next, x.end); y.started = true;
        MoveBehindRunning(y.snapshot, next);                  // behind every record that runs
        if (x.record.activationOrder != null) next.activationOrder = nextOrder++;
        GiveGrantHandles(y.snapshot, next);                   // above lastGrantHandle, which moves and is written
        runs.push(y);                                         // it ranks last
      }
      const effects = ExpirationEffectsOf(x.record);          // the definition's, in listed order
      if (effects.length > 0) {                               // listed, not applied (§9.2)
        expirations.push({ Owner: x.owner, Record: x.saved, At: x.end, Effects: effects });
      }
    }
  }

  // 2. The executions of the gap, one entry per instance, and the timers of the records that remain.
  for (const x of runs) {                                     // activation order: the order of the list
    const stop = x.ended ? x.end : elapsed;
    const state = x.record.periodicState;
    if (state) {
      const period = PeriodOf(x.record);                      // the definition's period
      const onApplication = x.started && ExecutesOnApplication(x.record);
      // Due times come from the schedule and are compared as instants, never a quotient.
      // A runtime may count them otherwise; Count is the number of these comparisons that hold.
      let n = 0;
      while (AtOrBefore(x.start + (n + 1) * period - state.periodElapsed, stop)) n++;
      const count = n + (onApplication ? 1 : 0);
      if (count > 0) {
        missed.push({
          Owner: x.owner, Record: x.saved, Period: period, Count: count, OnApplication: onApplication,
          FirstAt: onApplication ? x.start : x.start + period - state.periodElapsed,
        });
      }
      if (!x.ended) {                                         // 0 <= periodElapsed < period
        const last = x.start + n * period - state.periodElapsed;
        state.periodElapsed = SameInstant(last, elapsed) ? 0 : elapsed - last;
      }
    }
    if (!x.ended && x.record.durationPolicy === "HasDuration") {
      x.record.remainingDuration = x.end - elapsed;           // greater than zero: it did not expire
    }                                                         // agrees with periodElapsed as §14.3.3 requires
  }

  // 3. The document.
  for (const s of SnapshotsOf(document)) {
    s.activeEffects = InRecordOrder(s);                       // §14.3: running, then waiting by queue; queueIndex from 0
    if (changed) RemoveCurrentValueCopies(s);                 // every snapshot of the document
    WriteLastHandles(s);                                      // as given or defaulted, past the grant handles issued
    SetOrRemove(s, "captureTimestamp", timestamp);
  }
  if (IsWorldSave(document)) {
    document.time += elapsed;
    SetOrRemove(document, "captureTimestamp", timestamp);
  }
  return { Executions: missed, Expirations: expirations };    // see below for the order of each
}
```

`NewRun(record, start)` holds the record, a copy of it as saved (`saved`), its snapshot and `owner`, `start`, and `end`: `start + remainingDuration` for a `HasDuration` record, never for an `Infinite` one. `FirstWaiting` is the waiting record of that `effectClass` with the lowest `queueIndex` left in the snapshot.

An instance that starts during the gap becomes active then, as it would have (§9.6). Records that start are ordered by start time. Those that start at the same instant are in the order of the instances they follow: the order in which those became active (§9.3 rule 4), across the GCs of a world save. Neither the order of `instances` nor the place of a waiting record in its snapshot plays a part. In its snapshot, a record that starts moves behind the records that run, in that order.

A record that starts during the gap and whose effect has `executeOnApplication: true` makes that execution when it starts (§9.6). It is the first listed execution of its entry, at its start time, and the entry has `OnApplication: true`. It is not counted in `executionCount` (§14.3.3), by an implementation that performs it either. After the load it is not made again: the record is running, so it has made it (§14.3.3 rule 3). `OnApplication` is written on every entry, `false` when the first listed execution is a scheduled one.

A record that starts gets an `activationOrder` when the record it follows had one, and none when it had none. In a world save every running record has one (§14.3.5), so every record that starts gets one. The values are above every `activationOrder` of the document as it was given, and ascend in the order the records start, across the snapshots of a world save. Only that order is fixed (§14.3.5). A world save is advanced as one document: its snapshots are not advanced one by one.

A record that expires during the gap is dropped, and its handle is removed from the `appliedEffects` of every `regions` entry. It is dropped with its `grantHandles`: those grants are gone (§9.8).

A record that starts during the gap makes its grants then: it gets `grantHandles`, one for each entry of its effect’s `grantedAbilities` that the runtime grants, with handles above `lastGrantHandle` (or, when it is absent, above the greatest grant handle of the snapshot), ascending in declaration order, and `lastGrantHandle` moves to the greatest of them. Records that start during the gap take their grant handles in the order they start. A record that grants nothing gets no `grantHandles`. A record that starts and expires during the gap did both. It took its grant handles when it started, so `lastGrantHandle` is above them, and it is dropped with them. Its executions are in the list. An advance by more than 0 writes `lastEffectHandle` and `lastGrantHandle` in every snapshot, also in one that had none: each is the value the snapshot as given has or defaults to (§14.4), `lastGrantHandle` moved past the grant handles the advance issued, and a value of 0 stays absent. An expiry in the gap can remove the record or grant that held the greatest handle, and a default computed from the advanced document would then issue a used handle again (§9.9).

A `currentValue` copy is a value of the saved state (§14.2). When a record of the document ended or started during the gap, the copies are no longer values of the advanced state: the advance removes every `currentValue` of the document, in a world save from every snapshot, since a live `Source` magnitude reads another GC (§9.4.2). When no record ended or started, the copies are still right and are kept. `sourceLastValues` is left as saved. For an instigator the load restores it is not read (§14.3.2).

The advanced document is of a closed instant (§14.2): a record whose expiry is the same instant as `elapsed` has expired, the record that waited behind it has started, and an execution due at that instant is listed. An execution due at the instant its own instance expires is listed (§9.3 rule 2). Due times come from the schedule (§9.3 rule 1), not from a division. A record that remains has a `remainingDuration` greater than zero and a `periodElapsed` of at least `0` and below its `period`: it is `0` when an execution was due at `elapsed`. Where its expiry falls on one of its own executions, its numbers agree as §14.3.3 requires.

After an advance the records are in the order of §14.3: the running records, then the waiting records by queue, the queues in the order of their running records after the advance, with `queueIndex` from `0`. A world save’s `time` is increased by `elapsed`.

The advanced document is of a later clock reading than its `captureTimestamp`. The caller gives the new reading with the advance. The advance writes it, on a world save and on each of its snapshots, where the host would have given one (§14.2). When the caller gives none, the advance removes `captureTimestamp`: a reading left as saved would have the same gap counted again. `extensions` entries the runtime does not know are left as they are (§14.6).

An advance returns two lists, `Executions` and `Expirations`. Each is one list for the document, a world save included.

The list of executions has one entry per instance that has at least one listed execution, so its size does not grow with the elapsed time: an `Infinite` effect with a `period` of `1` advanced by thirty days is one entry. The listed executions of an entry are `Count` executions of its instance’s schedule (§9.3 rule 1), the first at `FirstAt`, each next one `Period` later. `FirstAt` is a tick time after the capture, as `elapsed` is. For an instance that ran at capture it is `period − periodElapsed`. For one that started at `s` during the gap it is `s` when `OnApplication` is true, and `s + period` otherwise. `Count` is the number of due times of that schedule that are at or before the end of the instance’s run in the gap (its expiry, or `elapsed` when it remains), each compared as an instant (§9.3 rule 7), plus one for an execution on application. It is not a quotient of a time by `period`. The entries are in the order their instances became active (§9.3 rule 4): the records that ran at capture in their order (§14.3.5), then the records that started, in the order they started. Each entry names its GC in `Owner`: a handle is unique in one GC only (§9.9).

The list of expirations has one entry per record that expired in the gap and whose effect lists at least one name in `expirationEffects` (§9.2) that the game data has, a record that started in the gap included. Its `Effects` are the names its effect lists that the game data has, in listed order: an unknown name applies nothing (§9.2), and a record all of whose entries are unknown is not listed. `At` is the tick time of the expiry after the capture. The entries are in the order the expiries were processed (§9.3 rule 4): by time, then in the order the instances became active. The advance makes none of these applications, and it does not follow what the instances they would have started would have done: their own expiries, their grants, their executions.

What to do with the lists is a game-design decision. A title can ignore them and keep the advanced timers, compute its own reward from them, or perform the executions and the applications. The specification does not mandate one; implementations SHOULD document their choice.

An implementation that performs them does so after the load: the executions of every entry in ascending time, and those of one instant in the order of the list. Each is one execution (§9.3 rule 5) of the instance its entry’s `Record` describes, on the GC `Owner` names. Its magnitudes are evaluated, and its bounds applied, in the state of the loaded world (a `CustomCalculation` magnitude uses the value its `Record` keeps in `customMagnitudes`), not in the state the world had at its due time. The result is the Base Values of live play only when no listed execution reads a value that changed during the gap: a magnitude that reads an Attribute at the execution (§9.4.2), a capture `OnExecution` (§9.5), a bound (§5.4). A scheduled execution of an instance that survived is added to its `executionCount` and draws from its stream. An execution of an instance that ended draws from the `stream` of its `Record`, the executions of one instance in their order. An implementation that performs none leaves every `executionCount` and every `stream` as the advance left them.

An implementation that performs the applications does so after the load and after the listed executions due at or before `At`: for each entry, each of its `Effects`, in order, applied to the GC `Owner` names, at the `level` of its `Record`, with its `setByCallerMagnitudes`, and with the instigator its `instigatorGC` names when that GC exists, with none otherwise. They are applications made at the load, in the state of the loaded world, not at `At`: their tests (§9.1), their seeds (§9.5 rule 3) and their timers are those of an application made then.

### 14.6 World Save

A world save is the state of every GC of a world, and what they share. A world save holds no stream of its own: every stream is in the snapshot of the GC that holds it (§14.3.6).

``` typescript
struct WorldSave {
  /** Version of the save format, as in GCSnapshot */
  version: integer;

  /** Title-defined name of the data the world was captured against. A runtime does not read it. */
  contentVersion?: string;

  /**
   * Title-defined clock reading at capture (§14.5). Not tick time. A world capture given one writes it
   * here and on every snapshot of the save, the same value; given none, it writes none anywhere.
   * A load checks its form only: a snapshot whose value differs from this one is not refused.
   */
  captureTimestamp?: number;

  /** `name` of the scene the world was loaded from (§18.3). A world load gives the world the regions of this scene and no other (§14.6). */
  scene: string;

  /** The world's tick-time clock at capture (§9.2). Never negative. */
  time: number;

  /** Every GC of the world, in creation order (§17.2) */
  instances: SavedInstance[];

  /** Runtime-specific data, by runtime name. A loader ignores what it does not know. */
  extensions?: Map<string, any>;
}

struct SavedInstance {
  /** The instance's stable identity: the placement's `instanceId` (§18.2), or the identity the title gave a spawned instance */
  instanceId: string;

  /** `name` of the controller configuration. Required when the instance is not a placement of the scene. */
  controller?: string;

  /** The instance's team (§17.2). Written when the instance is not a placement of the scene and has one. */
  team?: string;

  /**
   * The instance's anchor (§17.1), when it has one. Absent: the loaded instance has no anchor,
   * also when it is a placement with a `position` (rule 9). `rotation` is the anchor's `orientation`,
   * a quaternion [x, y, z, w]; identity if absent, as for a placement (§18.2). No `rotation` without `position`.
   */
  position?: Vector3;
  rotation?: Quaternion;

  /** The instance's state. Its `ownerActorId` equals `instanceId`. */
  snapshot: GCSnapshot;
}
```

Normative:

1.  **One instant.** A world capture closes the instant once, for the whole world, then captures every GC. Every snapshot of a world save is of that instant. It computes the state as if every active attempt of the world had been cancelled, all at once (§14.2): every `currentValue` and `sourceLastValues` of the save is of that state.

2.  **Instances.** `instances` lists every GC of the world, in the order they were created. That order is the creation order of the restored world (§17.2). A placement of the scene that `instances` does not list is not instantiated by the load: it was destroyed, or never enabled. An entry that is not a placement of the scene is created from its `controller` and `team`. An instance is a placement of the scene when it is the instance of one of the placements of the scene the save names, also when the host detached it (§18.3); any other instance, a detached instance of another scene included, is written with its `controller` and `team`. An entry without `controller` is read as a placement: when the scene has no placement of that `instanceId`, the load is refused (`unknown-reference`, §14.4.1). A writer does not write `controller` or `team` on an entry that is a placement. A loader ignores a `team` on an entry without `controller`. An entry with `controller` is created from it and its `team`, also when the scene has a placement of its `instanceId`; that placement is then not instantiated (§18.2 rule 9). A runtime MUST support both: a placement that is not listed, and an entry that is not a placement. An instance the load creates from `controller` and `team` gets the configuration’s `ownedTags` effect and no `startupTags` effect, since it is the instance of no placement of the scene the save names. For the instance of a placement of another scene than the one the save names, detached or not, this is a difference from the saved world (§14.1): its placement’s `startupTags` effect and `playerIndex` are not restored. No instance, placement or not, has its startup effects applied or its startup abilities granted again by a load.

3.  **Order.** Every running record carries an `activationOrder` (§14.3.5). The load ranks the restored instances of all the controllers by it.

4.  **Offline time.** A world save may be advanced before it is loaded, every snapshot by the same time (§14.5).

5.  **Load.** A world load is accepted or refused as a whole (§14.4.1). A refused load changes nothing: no instance it created remains, and nothing a creation consumes is consumed. An accepted load replaces the world. Every GC the world held ends, whether the save lists its identity or not: it no longer exists, as a destroyed GC does not (§4.3): a call on it answers as that section says. It ends with no event, no cleanup task, no end handler and no cue notification, its pending attempts are dropped with no outcome (§8.8.1), and the observers registered on it are released. The world then has the regions of the scene the save names and no other, whatever scene it held before, and also when it held none. How the objects of that scene come to be there is the host’s business: where an engine loads a scene over several frames, the host loads it first and makes the world load once it is there (§14.4), and a runtime that can bring the scene inside the call may. What the earlier scene held plays no part. A scene the runtime brings inside the call makes no first evaluation (§18.3). One the host loaded before is an ordinary scene load, and every GC it created ends at the world load like any other the world held. The world’s clock is set to `time` (rule 10). The load creates the instances in the order of `instances` (rule 8), gives each its anchor (rule 9) and restores each from its snapshot (§14.4); memberships come from the snapshots. No region is evaluated and no event is emitted (§18.3). Once an accepted load has completed, and before any later operation, the runtime MUST tell its host, once for that load, that a world load has completed. A refused load tells nothing. That is not a GC event and not a cue notification: code that observes GCs registers again from it. What the world held before the load plays no part in the result: a load into a world that has been played gives the same world as the same load into a process that has just started, except for the stream rule 8 leaves to the runtime.

6.  **Not in a world save.** Input, and which GC a player controls (§11.9). Abilities in progress (§14.2). `team` and `playerIndex` of a placement, which come from the scene again.

7.  **Control after a load.** A world load sets which GC each local player controls as a scene load does (§11.9): a placement the load instantiates with `playerIndex: n` is the GC player `n` controls, and a player whose placement the load does not instantiate controls no GC. What each player controlled before the load plays no part in the result. For every local player this is a change of GC, even when the instance has the same `instanceId` as before, and rule *A player changes GC* of §11.9 applies. A host that had given a player another GC, such as a vehicle or a possessed creature, gives it again after the load: that is host state, not saved (§11.9).

8.  **Created, then restored.** A world load creates each instance it lists, as a scene load creates a placement and as the title creates a spawned instance, and the instance is given its Seed then, as at any creation (§9.5 rule 5). The host gives at a world load the Seeds it gave at creation. The instance is another GC than any the world held before, also with the same `instanceId` (§4.2). A runtime that keeps its objects across a load MUST give the same result as one that does not: nothing of the earlier GC is kept, except that the attempt IDs it used stay used (§8.8.1). A snapshot without `stream` therefore leaves its instance the controller stream of its Seed with no word drawn (§14.3.6). Where the runtime picked the Seed because the host gave none (§9.5 rule 5), the stream of an instance whose snapshot has no `stream` is the runtime’s choice. An `instigatorGC` is resolved once every instance is created (§4.2): against the instances of the save, wherever they stand in `instances`, and the GCs the host keeps outside the world (rule 11). When a GC outside the world has the identity of an instance of the save, the name is that instance of the save. Only a GC outside the world that is on the world’s clock can be the instigator a name resolves to (§9.3 rule 4); a name of another is an instigator that no longer exists (§14.3.2). When a name resolves to a GC outside the world and its record makes a late `Source` read, no `currentValue` copy of the save is compared (§14.4 step 6).

9.  **Anchors.** A world capture writes, for each instance, the anchor it has at the capture, whoever gave it: a placement the host never moved has the anchor its `position` gave it (§18.2), and the save holds that. A load gives each instance the anchor of its entry, and no anchor when the entry has no `position`, placement or not. It reads neither the `position` nor the `rotation` of the placement. An entry with `rotation` and no `position` is `malformed` (§14.4.1). An entry with no `position` whose snapshot has `regions` is accepted: the instance is a member with no anchor, so it is inside no region at the next evaluation and leaves, with the ordinary exit (§17.4). These anchors are what the next region evaluation reads, until the host reports others; the host moves what it shows to them.

10. **The clock.** `time` is set, not reached. No time passes at a load: nothing executes, expires or completes because the clock moved, forward or back. The clock is the one clock of §9.3 rule 4: a GC the host keeps outside the world (rule 11) on the world’s clock is on it before and after the load, and one on a clock of its own is not moved by a world load. Every tick-time deadline on a GC outside the world keeps its time left: each remaining duration, cooldowns included, each progress in a period, and each wait, as an instance restored onto another clock does (§14.3.1). No application is refused because of a load. Before an accepted world load replaces anything, the runtime closes the instant for the GCs outside the world on the world’s clock, as a capture does (§14.2). The events this makes are events of those GCs at the instant before the load, not events of the load. A refused load closes nothing. The monotonic clock of §8.8.1 is not tick time: a load neither reads nor sets it.

11. **Outside the world.** A host may keep a GC out of the world: one that lives across scenes, such as the state of a player’s account. A world capture does not write it, and a world load neither ends nor restores it: its own state stays as it is. Seen from it, every GC the load ended no longer exists, and what this specification says of a GC that no longer exists applies (§9.9 for an instigator, §10 "Target selection" for a supplied target). An effect on it that one of them instigated has no instigator (§9.9), and each of its late `Source` reads keeps the value its Attribute had just before the load (§9.4.2), not a value of the capture. It is not linked to the restored instance of the same identity. The instances a load creates come after it in creation order (§17.2), and their running instances rank after every instance active on it at the load, among themselves by `activationOrder` (§14.3.5). Where the saved world ordered them otherwise, this is a difference from the saved world, as for a restore of one snapshot (§14.3.5), and the rule of §14.1 does not cover it.

12. **Cue notifications.** A world load sends no cue notification: none for a restored effect (§14.4), and no `Remove` for what the GCs it ended held. It takes none back either: a notification sent before the load stands, with the time it was sent with, which may be later than `time`, and a runtime that holds notifications for its host to collect keeps them, in order, ahead of any sent after the load. Whether a host still shows a burst cue of the world it has just replaced is the host’s business. A host handles every notification sent before the load before it reads `GetActiveCues`. After the load the looping cues of the world are those `GetActiveCues` lists for its instances (§12.4): the host stops every other looping cue it runs for a GC of the world.

# Part V: Reference Implementation

## 15. Implementation Examples

### 15.1 Basic Damage Application

#### Effect Definition

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_BasicDamage"
durationPolicy: Instant
modifiers:
  - attribute: "Health"
    operation: Add
    magnitude:
      type: SetByCaller
      dataTag: "Damage.Amount"
gameplayCues:
  - "GameplayCue.Impact.Generic"
```

#### Application Flow

``` typescript
function ApplyDamage(target: GameplayController, damage: float): void {
  // 1. Create context
  const context = this.GC.MakeEffectContext();
  context.SetEffectCauser(this.Owner);

  // 2. Create spec
  const spec = this.GC.MakeOutgoingSpec(GE_BasicDamage, 1, context);

  // 3. Set damage amount
  spec.SetByCallerMagnitude("Damage.Amount", -damage);  // Negative for subtraction

  // 4. Apply to target
  const handle = this.GC.ApplyGameplayEffectToTarget(target, spec);

  // 5. Check success
  if (handle.IsValid()) {
    OnDamageApplied(target, damage);
  }
}
```

#### Attribute Change Handling

``` typescript
class HealthObserver implements IAttributeChangeObserver {
  OnAttributeChanged(event: AttributeChangedEvent): void {
    const oldValue = event.OldValue;
    const newValue = event.NewValue;

    // Update health bar UI
    this.HealthBar.SetPercent(newValue / this.MaxHealth);

    // Show damage number
    const damage = oldValue - newValue;
    if (damage > 0) {
      SpawnDamageNumber(damage, event.Target.GetLocation());
    }

    // Check for death
    if (newValue <= 0) {
      OnDeath(event.CausalEffect);
    }
  }
}
```

### 15.2 Buff/Debuff with Duration

#### Temporary Modifier

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_StrengthBuff"
durationPolicy: HasDuration
duration:
  type: ScalableFloat
  value: 30.0
executionPolicy: RunInMerge  # Refresh duration on reapplication
modifiers:
  - attribute: "AttackPower"
    operation: Multiply
    magnitude:
      type: ScalableFloat
      value: 1.25  # +25% damage
grantedTags:
  - "Status.Buff.Strength"
gameplayCues:
  - "GameplayCue.Status.StrengthBuff"
```

#### Visual Cue Integration

``` typescript
class GC_Status_StrengthBuff extends GameplayCueLooping {
  private AuraEffect: ParticleSystem;
  private BuffIcon: UIWidget;

  OnAdd(context: CueContext): void {
    // Spawn visual aura
    this.AuraEffect = SpawnAttached(
      "PS_StrengthAura",
      context.Target,
      "Spine"
    );

    // Show buff icon in UI
    this.BuffIcon = ShowBuffIcon("Icon_Strength", context.Duration);

    // Play activation sound
    PlaySound("SFX_BuffActivate");
  }

  OnRemove(): void {
    this.AuraEffect.Destroy();
    this.BuffIcon.Remove();
    PlaySound("SFX_BuffExpire");
  }
}
```

### 15.3 Ability with Cast Time

``` yaml
Ability:
  name: "GA_Fireball"

  abilityTags:
    - "Ability.Type.Spell"
    - "Ability.Element.Fire"
  activationOwnedTags:
    - "State.Casting"
  activationBlockedTags:
    - "State.Silenced"

  cost: "GE_Fireball_Cost"
  cooldown: "GE_Fireball_Cooldown"
```

#### Task-Based Implementation

``` typescript
class GA_Fireball extends GameplayAbility {
  CastTime: float = 1.5;
  ProjectileClass: ProjectileClass;

  ActivateAbility(context: AbilityContext): void {
    // The runtime has already committed (§8.4): the cost is paid, the cooldown
    // is running and State.Casting is granted before ActivateAbility is called.
    // An ability never commits itself.

    // 1. Play cast animation
    PlayAnimation("Anim_CastFireball");

    // 2. Wait for cast time
    const waitTask = WaitDelay(this.CastTime);
    waitTask.OnComplete.Subscribe(this.OnCastComplete);

    // 3. Listen for interruption (a stun cancels the cast; the cost stays spent, §8.6)
    const interruptTask = WaitTagAdded("State.Stunned");
    interruptTask.OnTagFound.Subscribe(this.OnInterrupted);
  }

  OnCastComplete(): void {
    // Spawn and launch projectile
    const projectile = SpawnProjectile(
      this.ProjectileClass,
      this.GetAvatarLocation(),
      this.GetAimDirection()
    );
    projectile.SetDamageEffect(GE_FireballDamage);

    EndAbility(false);
  }

  OnInterrupted(): void {
    // Play fizzle effect
    TriggerCue("GameplayCue.Ability.Interrupted");
    EndAbility(true);
  }
}
```

### 15.4 Complex Calculation (Armor Penetration)

``` typescript
class ExecCalc_ArmorPenetration extends ExecutionCalculation {
  SourceCaptureDefinitions = [
    { Attribute: "AttackPower", CaptureTime: OnExecution },
    { Attribute: "ArmorPenetrationFlat", CaptureTime: OnExecution },
    { Attribute: "ArmorPenetrationPercent", CaptureTime: OnExecution },
    { Attribute: "CriticalChance", CaptureTime: OnExecution },
    { Attribute: "CriticalDamage", CaptureTime: OnExecution }
  ];

  TargetCaptureDefinitions = [
    { Attribute: "Armor", CaptureTime: OnExecution },
    { Attribute: "DamageReduction", CaptureTime: OnExecution }
  ];

  Execute(source, target, context): ModifierResult[] {
    // Get source stats
    const attackPower = source.Get("AttackPower");
    const armorPenFlat = source.Get("ArmorPenetrationFlat");
    const armorPenPercent = source.Get("ArmorPenetrationPercent");
    const critChance = source.Get("CriticalChance");
    const critDamage = source.Get("CriticalDamage");

    // Get target stats
    const targetArmor = target.Get("Armor");
    const damageReduction = target.Get("DamageReduction");

    // Calculate effective armor
    const armorAfterFlat = Math.max(0, targetArmor - armorPenFlat);
    const effectiveArmor = armorAfterFlat * (1 - armorPenPercent);

    // Armor damage reduction formula
    const armorDR = effectiveArmor / (effectiveArmor + 100);

    // Base damage
    let damage = attackPower * (1 - armorDR);

    // Apply critical hit.
    // Draw from the deterministic, seeded stream (context.RNG) rather than a
    // bare RandomFloat(), so a predicting client and the server roll the same
    // crit and avoid a rollback. The stream is the effect stream of this
    // application: it descends from PredictionKey.Seed (§13.8.1) through a
    // derived seed (§9.5.1); see the
    // "Randomness in Execution Calculations" rule in §9.5. (This calculation
    // stays Predictable; a roll that must be server-only would instead set
    // Predictable = false: check before speculative commit, or unwind and
    // await the SAME authoritative request if discovered later (§13.4).)
    if (context.RNG.NextFloat() < critChance) {
      damage *= critDamage;
      context.SetTag("Hit.Critical");
    }

    // Apply flat damage reduction
    damage *= (1 - damageReduction);

    return [{
      Attribute: "Health",
      Operation: Add,
      Magnitude: -damage
    }];
  }
}
```

### 15.5 Engine Seams

UGAS data is portable, but a game is not made of data alone. An *engine seam* is a point where this specification deliberately stops and names what the engine or title must supply. Seams are part of the contract: a data set that depends on one is complete only together with its implementation, and the dependency must be visible rather than implied.

| Seam | What the engine or title supplies | Referenced from data as |
|----|----|----|
| Attribute thresholds | Detecting that an Attribute crossed a value and reacting: death at `Health` 0, exhaustion at `Stamina` 0, a level-up at an XP total. The reaction is expressed through the pillars (apply an Effect, cancel abilities, tear down the GC, send a gameplay event). | Not referenced; listed by the pack |
| Execution calculations | The `Execute` body of each calculation (§9.5). | `executions[].calculatorClass` (`ExecCalc_*`) |
| Magnitude calculators | The body of each custom magnitude calculation (§9.4.2). | `magnitude.calculatorClass` (`MMC_*`) |
| Input-modifier calculators | The body of a `Custom` input modifier (§11). | `calculatorClass` on the modifier |
| Presentation tasks | Montages, projectiles, targeting reticles and confirmation UI (§10.7). | `tasks[].type` |
| Extension tasks | The implementation of any task type outside §10.8. | `tasks[].type` |
| Gameplay events | Sending the transient events that `WaitGameplayEvent` waits for (a landing, an animation notify, a match-state change). | `params.eventTag` |
| Spatial queries and affiliation | The spatial index that answers §17.2, and a team model when the title replaces the default one (§17.2). | `area`, `maxRange`, `affiliation`, regions |
| Physics-owned state | Effects the engine applies and removes from simulation state it alone knows — grounded, in water, colliding. | Not referenced; listed by the pack |

There is intentionally no declarative trigger of the form "when Attribute X reaches V, do Y" in this version. Threshold reactions are a seam, so that a runtime never has to guess one from an attribute’s name.

#### Listing seams (normative)

A distributed data set — a genre pack, a sample, a title’s exported definitions — MUST list the engine seams it depends on, in an "Engine seams" section of its documentation. Each entry names the seam, the identifier the data uses for it (a calculator class, a task type, an event tag) where there is one, and what a runtime must do for the data to play as intended. A data set that uses none says so. A reader must be able to tell from that list alone what has to be written in engine code before the data set is playable.

## 16. Case Studies

### 16.1 Platformer (Mario-style)

#### Movement Attributes

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "PlatformerMovementSet"
attributes:
  - name: "GravityScale"
    defaultBaseValue: 1.0
    category: Statistic

  - name: "JumpVelocity"
    defaultBaseValue: 1200.0
    category: Statistic

  - name: "AirControl"
    defaultBaseValue: 0.65
    category: Statistic
    min: 0.0
    max: 1.0

  - name: "CoyoteTimeDuration"
    defaultBaseValue: 0.15
    category: Statistic

  - name: "JumpBufferDuration"
    defaultBaseValue: 0.1
    category: Statistic

  - name: "VerticalVelocity"
    defaultBaseValue: 0.0
    category: Meta

  - name: "HorizontalSpeed"
    defaultBaseValue: 600.0
    category: Statistic
```

#### Jump Ability with Variable Height

``` typescript
class GA_Jump extends GameplayAbility {
  // Handle to the Infinite Effect that grants State.InAir while airborne.
  // State.Grounded is managed by the physics subsystem via its own Effect,
  // not by this ability — tag ownership follows responsibility.
  private inAirHandle: ActiveEffectHandle;

  ActivateAbility(context: AbilityContext): void {
    // Check grounded OR coyote time
    if (!this.Owner.Tags.MatchesTag("State.Grounded") &&
        !this.Owner.Tags.MatchesTag("Status.CoyoteTime")) {
      EndAbility(true);
      return;
    }

    // Grant State.InAir via an Effect — direct tag mutation is prohibited (§3.1).
    // GE_InAir is an Infinite Effect with grantedTags: ["State.InAir"].
    // The physics subsystem independently removes its GE_Grounded effect
    // when it detects the character is no longer on the ground.
    const inAirSpec = MakeOutgoingSpec(GE_InAir, 1);
    this.inAirHandle = ApplyGameplayEffectToSelf(inAirSpec);

    const jumpVelocity = this.Owner.GetAttribute("JumpVelocity");
    ApplyImpulse(Vector3.Up * jumpVelocity);

    // Variable height: wait for button release
    const releaseTask = WaitInputRelease("Jump");
    releaseTask.OnReleased.Subscribe(this.OnJumpReleased);

    // Wait for landing
    const landTask = WaitGameplayEvent("Event.Landed");
    landTask.OnEvent.Subscribe(this.OnLanded);
  }

  OnJumpReleased(heldDuration: float): void {
    // Short press = cut jump short.
    // VerticalVelocity is a GAS Attribute kept in sync by the physics Avatar,
    // so this remains a pure GAS query — no direct physics coupling here.
    if (this.Owner.GetAttribute("VerticalVelocity") > 0) {
      // Apply gravity multiplier for shorter jump
      const cutSpec = MakeOutgoingSpec(GE_JumpCut, 1);
      ApplyGameplayEffectToSelf(cutSpec);
    }
  }

  OnLanded(): void {
    // Remove State.InAir by removing the Effect that granted it.
    // The physics subsystem re-applies its GE_Grounded effect on landing.
    RemoveActiveGameplayEffect(this.inAirHandle);
    EndAbility(false);
  }
}
```

The class above is a code-defined ability. The same jump can be authored as data with the core task vocabulary (§10.8), provided it waits on *state* rather than on a one-shot landing event: own `State.InAir` through `activationOwnedTags`, then `WaitAny[WaitTagRemoved{State.Grounded}, WaitDelay]` (lift-off), `WaitAny[WaitInputRelease{Jump}, WaitTagAdded{State.Grounded}]`, `ApplyEffectToOwner{GE_JumpCut}`, `WaitTagAdded{State.Grounded}`, `RemoveEffectFromOwner{GE_JumpCut}`. A sequence that waited for an `Event.Landed` after the release would hang whenever the landing came first. The `action` genre pack ships this form; the impulse and the grounded effect remain engine seams (§15.5).

#### Power-Up Effects

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_SuperMushroom"
durationPolicy: Infinite
grantedTags:
  - "State.PowerUp.Super"
modifiers:
  - attribute: "Scale"
    operation: Multiply
    magnitude:
      type: ScalableFloat
      value: 2.0  # doubles size
gameplayCues:
  - "GameplayCue.PowerUp.Super"
---
# The extra hit point is a separate Instant effect. As a modifier on the Infinite
# effect above it would be a permanent +1 on the Current Value, and Health could
# never be reduced below 1 while the power-up lasted.
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_SuperMushroom_Heal"
durationPolicy: Instant
modifiers:
  - attribute: "Health"
    operation: Add
    magnitude:
      type: ScalableFloat
      value: 1.0  # Gain 1 hit point
```

### 16.2 Racing (Forza-style)

#### Vehicle Attribute Sets

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "VehiclePerformanceSet"
attributes:
  - name: "EngineTorque"
    defaultBaseValue: 400.0
    metadata:
      description: "Base torque in Nm"

  - name: "EngineRPM"
    defaultBaseValue: 0.0
    category: Meta

  - name: "MaxSpeed"
    defaultBaseValue: 250.0
    metadata:
      description: "Top speed in km/h"

  - name: "TireGripMultiplier"
    defaultBaseValue: 1.0
    category: Statistic

  - name: "AeroDownforce"
    defaultBaseValue: 100.0
    metadata:
      description: "Downforce coefficient"

  - name: "TireTemperature"
    defaultBaseValue: 80.0
    min: 20.0
    max: 150.0
```

#### Biome-Based Area Effects

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_Biome_Mud"
durationPolicy: Infinite
applicationRequiredTags:
  - "Vehicle"
modifiers:
  - attribute: "TireGripMultiplier"
    operation: Multiply
    magnitude:
      type: ScalableFloat
      value: 0.4  # 40% of normal grip (-60%)
  - attribute: "MaxSpeed"
    operation: Add
    magnitude:
      type: ScalableFloat
      value: -30.0  # Reduce top speed
grantedTags:
  - "Surface.Mud"
---
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_Biome_Asphalt"
durationPolicy: Infinite
applicationRequiredTags:
  - "Vehicle"
# No modifier: asphalt is the baseline grip. An Override to 1.0 here would replace
# the whole computed value (§5.3 step 6) and erase every tuning upgrade.
grantedTags:
  - "Surface.Asphalt"
```

Each biome is a region of the track (§17.4) that lists its effect under `appliedEffects`: the effect is applied when the vehicle’s anchor enters the region and removed when it leaves.

#### Physics Integration

``` typescript
class ExecCalc_VehicleTraction extends ExecutionCalculation {
  SourceCaptureDefinitions = [
    { Attribute: "TireGripMultiplier", CaptureTime: OnExecution },
    { Attribute: "AeroDownforce", CaptureTime: OnExecution },
    { Attribute: "TireTemperature", CaptureTime: OnExecution },
    { Attribute: "CurrentSpeed", CaptureTime: OnExecution }
  ];

  Execute(source, target, context): ModifierResult[] {
    const baseGrip = source.Get("TireGripMultiplier");
    const downforce = source.Get("AeroDownforce");
    const tireTemp = source.Get("TireTemperature");
    const speed = source.Get("CurrentSpeed");

    // Downforce increases with speed squared
    const downforceBonus = (downforce * speed * speed) / 100000;

    // Tire temperature optimal range: 80-100
    let tempMultiplier = 1.0;
    if (tireTemp < 80) {
      tempMultiplier = 0.7 + (tireTemp / 80) * 0.3;
    } else if (tireTemp > 100) {
      tempMultiplier = 1.0 - ((tireTemp - 100) / 50) * 0.3;
    }

    const effectiveTraction = baseGrip * (1 + downforceBonus) * tempMultiplier;

    return [{
      Attribute: "AvailableTraction",
      Operation: Override,
      Magnitude: effectiveTraction
    }];
  }
}
```

### 16.3 ARPG (Diablo-style)

#### Damage Bucket Architecture

The "Damage Bucket" system prevents linear power creep by organizing `Multiply` modifiers into named channels. Modifiers in the same channel add their bonuses; channels multiply against each other. Because the `channel` mechanism is built into the modifier pipeline (§5.3), the bucket design is expressed *declaratively* in Effect YAML — no custom calculation code required for the stacking logic itself.

Three canonical buckets:

| Channel | What goes in it | Stacking |
|----|----|----|
| `"MainStat"` | Stat-derived scaling (e.g. Strength → +damage) | Additive |
| `"DamageBonuses"` | Conditional damage bonuses (fire, vs. elites, while healthy …) | Additive |
| `"LegendaryPowers"` | Item set / legendary power multipliers | Additive within, ×MainStat ×DamageBonuses across |

``` yaml
# GE_Weapon_FireSword.yaml — item that grants a fire damage bonus
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_Weapon_FireSword"
durationPolicy: Infinite
modifiers:
  - attribute: "WeaponDamage"
    operation: Multiply
    magnitude:
      type: ScalableFloat
      value: 1.20        # +20% fire damage
    channel: "DamageBonuses"
```

``` yaml
# GE_Set_LegendaryPower.yaml — set bonus: +50% damage (its own channel)
name: "GE_Set_LegendaryPower"
durationPolicy: Infinite
modifiers:
  - attribute: "WeaponDamage"
    operation: Multiply
    magnitude:
      type: ScalableFloat
      value: 1.50        # +50% legendary multiplier
    channel: "LegendaryPowers"
```

``` yaml
# GE_MainStat_Strength.yaml — applied by the attribute system per point of Strength
name: "GE_MainStat_Strength"
durationPolicy: Infinite
modifiers:
  - attribute: "WeaponDamage"
    operation: Multiply
    magnitude:
      type: AttributeBased
      backingAttribute: "Strength"
      source: Source
      coefficient: 0.01  # +1% per Strength point
      postMultiplyAdditive: 1.0  # the result is the factor: 1 + 1% per point
    channel: "MainStat"
```

``` yaml
# GE_Gem_Ruby.yaml — socketed gem: a second bonus in the same bucket as the sword
name: "GE_Gem_Ruby"
durationPolicy: Infinite
modifiers:
  - attribute: "WeaponDamage"
    operation: Multiply
    magnitude:
      type: ScalableFloat
      value: 1.15        # +15% damage
    channel: "DamageBonuses"
```

With all four effects active (Strength 50, fire sword, ruby, legendary set): - `MainStat` channel factor: `1 + (0.01 × 50)` = *×1.50* - `DamageBonuses` channel factor: `1 + 0.20 + 0.15` = *×1.35* - `LegendaryPowers` channel factor: `1 + 0.50` = *×1.50* - Final `WeaponDamage` multiplier: `1.50 × 1.35 × 1.50` = *×3.04*

vs. the same four with no channel: `1.50 × 1.20 × 1.15 × 1.50` = *×3.11* — a modest difference at low item counts that compounds severely at higher counts.

*Conditional modifiers* that depend on the **target’s** state at hit-time — the Vulnerability bonus, or a passive such as "Elite Hunter: +15% damage vs. elites" — cannot be authored as a modifier on the attacker’s `WeaponDamage`: `applicationRequiredTags` is tested once, against the GC the effect is applied to, when it is applied (§9.1), so it cannot make an attacker-side bonus follow whichever enemy is being hit. They belong in an `ExecutionCalculation`, but only for the conditional logic — the stacking math is already handled by the pipeline:

``` typescript
class ExecCalc_ARPGDamage extends ExecutionCalculation {
  Execute(source, target, context): ModifierResult[] {
    // All bucket stacking is already resolved in WeaponDamage's Current Value.
    const weaponDamage = source.Get("WeaponDamage");

    // Only conditional logic needs to live here. Both bonuses are conditions on
    // the target, so they share one additive "vs. target" bucket.
    const vulnerabilityBonus = target.Tags.MatchesTag("Status.Vulnerable") ? 0.20 : 0.0;
    // Elite Hunter: the attacker owns the passive's tag; the target is an elite.
    const eliteHunterBonus =
      source.Tags.MatchesTag("Passive.EliteHunter") && target.Tags.MatchesTag("Enemy.Elite") ? 0.15 : 0.0;

    return [{
      Attribute: "Health",
      Operation: Add,
      Magnitude: -weaponDamage * (1 + vulnerabilityBonus + eliteHunterBonus)
    }];
  }
}
```

#### Combat Tag Queries

``` typescript
class GA_Whirlwind extends GameplayAbility {
  ActivateAbility(context: AbilityContext): void {
    // This ability tags
    this.AbilityTags = ["Ability.Type.Melee", "DamageType.Physical"];

    // Find targets in radius
    const targets = GetActorsInRadius(this.Owner.Location, 500);

    for (const target of targets) {
      // Check immunities
      if (target.Tags.MatchesTag("Immunity.Physical")) {
        // Show immune text
        SpawnFloatingText(target, "IMMUNE");
        continue;
      }

      // Apply damage effect
      const spec = MakeOutgoingSpec(GE_WhirlwindDamage, this.Level);

      // Check for vulnerability bonus
      if (target.Tags.MatchesTag("Status.Vulnerable")) {
        spec.SetByCallerMagnitude("VulnerabilityBonus", 0.2);
      }

      ApplyGameplayEffectToTarget(target.GC, spec);
    }
  }
}
```

#### Procedural Item Effects

``` typescript
class ItemEquipSystem {
  EquipItem(item: Item): void {
    // Create infinite effect for item stats
    const itemEffect = GenerateItemEffect(item);

    // Apply effect
    const handle = this.GC.ApplyGameplayEffectToSelf(itemEffect);

    // Store handle for unequip
    this.EquippedItemEffects.set(item.ID, handle);

    // Grant item abilities
    for (const ability of item.GrantedAbilities) {
      this.GC.GrantAbility(ability.Class, ability.Level, ability.InputID);
    }
  }

  GenerateItemEffect(item: Item): EffectSpec {
    const effect = new GameplayEffect();
    effect.durationPolicy = Infinite;

    // Add modifiers for each stat roll
    for (const stat of item.Stats) {
      effect.modifiers.push({
        attribute: stat.AttributeName,
        operation: stat.Operation,
        magnitude: { type: ScalableFloat, value: stat.Value }
      });
    }

    // Add item tag
    effect.grantedTags.push(`Item.Equipped.${item.Slot}`);
    effect.grantedTags.push(`Item.Type.${item.Type}`);

    return MakeOutgoingSpec(effect, 1, MakeEffectContext());
  }
}
```

### 16.4 Puzzle (2048-style)

#### Grid Cell Attributes

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "PuzzleCellSet"
attributes:
  - name: "CellValue"
    defaultBaseValue: 0.0
    category: Statistic

  - name: "GridX"
    defaultBaseValue: 0.0
    category: Meta

  - name: "GridY"
    defaultBaseValue: 0.0
    category: Meta

  - name: "MergePriority"
    defaultBaseValue: 0.0
    category: Meta
```

#### Move Ability with Tasks

``` typescript
class GA_GridMove extends GameplayAbility {
  Direction: Vector2;

  ActivateAbility(context: AbilityContext): void {
    // Task 1: Scan grid
    const cells = ScanOccupiedCells();

    // Sort by direction (front to back)
    cells.sort((a, b) => GetDirectionPriority(a, b, this.Direction));

    // Calculate movements
    const movements: CellMovement[] = [];
    const merges: CellMerge[] = [];

    for (const cell of cells) {
      const result = CalculateDestination(cell, this.Direction);
      if (result.CanMove) {
        movements.push(result);
        if (result.WillMerge) {
          merges.push(result.MergeInfo);
        }
      }
    }

    // Apply movement effects
    for (const move of movements) {
      const moveSpec = MakeOutgoingSpec(GE_CellMove, 1);
      moveSpec.SetByCallerMagnitude("NewX", move.DestX);
      moveSpec.SetByCallerMagnitude("NewY", move.DestY);
      ApplyGameplayEffectToTarget(move.Cell.GC, moveSpec);
    }

    // Apply merge effects
    for (const merge of merges) {
      const mergeSpec = MakeOutgoingSpec(GE_CellMerge, 1);
      ApplyGameplayEffectToTarget(merge.TargetCell.GC, mergeSpec);

      // Mark source for destruction via an Effect — direct tag mutation is prohibited (§3.1).
      // GE_PendingDestroy is an Infinite Effect with grantedTags: ["Status.PendingDestroy"].
      const destroySpec = MakeOutgoingSpec(GE_PendingDestroy, 1);
      ApplyGameplayEffectToTarget(merge.SourceCell.GC, destroySpec);
    }

    // Wait for animations
    const animTask = WaitDelay(0.2);
    animTask.OnComplete.Subscribe(this.OnMoveComplete);
  }

  OnMoveComplete(): void {
    // Destroy merged sources
    DestroyTaggedCells("Status.PendingDestroy");

    // Spawn new tile
    SpawnRandomTile();

    // Check win/lose conditions
    CheckGameState();

    EndAbility(false);
  }
}
```

#### Undo via Effect Audit Trail

Rather than snapshotting raw cell values, the undo system hooks into the GC Effect application pipeline via `OnBeforeEffectApplied`. Each effect applied during a turn is recorded alongside the pre-apply attribute values it will overwrite. Undoing a turn replays those pre-apply values back through Instant Effects — the undo state is derived entirely from the Effect layer, not from bespoke value captures.

``` typescript
interface EffectRecord {
  TargetGC: GameplayController;
  Spec: EffectSpec;
  /** Attribute values captured immediately before this Effect was applied. */
  PreApplyValues: Map<string, number>;
}

interface TurnRecord {
  EffectsApplied: EffectRecord[];
}

class UndoSystem {
  private TurnHistory: TurnRecord[] = [];
  private CurrentTurn: TurnRecord | null = null;

  /** Called by GA_Move at the start of each player turn. */
  BeginTurn(): void {
    this.CurrentTurn = { EffectsApplied: [] };
  }

  /**
   * Hook registered on each cell GC as OnBeforeEffectApplied.
   * The GC pipeline calls this immediately before applying an Effect,
   * giving us a chance to snapshot the attribute values that will change.
   */
  OnBeforeEffectApplied(targetGC: GameplayController, spec: EffectSpec): void {
    if (!this.CurrentTurn) return;
    const preApplyValues = new Map<string, number>();
    for (const modifier of spec.EffectClass.modifiers) {
      preApplyValues.set(modifier.attribute, targetGC.GetAttribute(modifier.attribute));
    }
    this.CurrentTurn.EffectsApplied.push({ TargetGC: targetGC, Spec: spec, PreApplyValues: preApplyValues });
  }

  /** Called by GA_Move after all effects for the turn have been applied. */
  CommitTurn(): void {
    if (this.CurrentTurn) {
      this.TurnHistory.push(this.CurrentTurn);
      this.CurrentTurn = null;
    }
  }

  Undo(): void {
    if (this.TurnHistory.length === 0) return;
    const lastTurn = this.TurnHistory.pop()!;

    // Restore pre-apply values in reverse Effect order.
    // Each restore is itself an Instant Override Effect — undo flows through
    // the same pipeline as every other state change.
    for (const record of [...lastTurn.EffectsApplied].reverse()) {
      const restoreSpec = MakeOutgoingSpec(GE_RestoreValues, 1);
      for (const [attr, value] of record.PreApplyValues) {
        restoreSpec.SetByCallerMagnitude(attr, value);
      }
      ApplyGameplayEffectToTarget(record.TargetGC, restoreSpec);
    }
  }
}
```

`GE_RestoreValues` is an Instant Effect with one `Override` modifier per restored attribute, driven by `SetByCaller` magnitudes. Every undo operation passes through the standard Effect pipeline: it is observable, replicable, and appears in the Effect audit trail exactly like any other state change.

# Part VI: World & Spatial Model

## 17. World & Spatial Model

UGAS is otherwise position-agnostic: Attributes, Tags, Effects, and Abilities describe *what* an entity is and *what happens to it*, not *where* it is. Yet most genres need spatial reasoning — an area-of-effect blast, a weapon’s range, a perception radius, a capture zone. Until now the specification only *gestured* at space: `EffectContext.WorldOrigin` and `HitResult` (§9.9), the `WaitOverlap` / `WaitForTarget` tasks categorised "Spatial" with their tick budgets (§10.3, §10.6), the Avatar’s "spatial position for targeting" (§4.2), and the "range, line-of-sight" reachability check delegated to the title (§13.7). This section makes the spatial model **first-class and normative**.

Like Execution Calculations (§9.5), the spatial model is an **engine seam**: this specification defines the *data model* and the *query contract*; the implementing engine provides the spatial index (uniform grid, BVH, physics scene, tilemap, …) that answers the queries. UGAS does not mandate a partitioning structure — that is the subject of §17.6 — only that the queries defined here are answerable and behave as specified.

> [!NOTE]
> This pillar is appended at §17 (rather than inserted among the Part II pillars) to avoid renumbering §4–§16 and the many cross-references to them, including those in the genre packs. It is nonetheless a core gameplay concept and is intended to be read alongside the Part II pillars.

### 17.1 Spatial Anchors

A **spatial anchor** is the position — and optional orientation — at which a Gameplay Controller exists in the world. Spatial queries operate over anchors, not over GCs directly, so a purely non-spatial GC (an inventory, a party roster, a global rules controller) simply has no anchor and is invisible to spatial queries.

``` typescript
struct SpatialAnchor {
  /**
   * The world position. Units, the up axis and handedness are not fixed by this specification:
   * they are those of the data, and a title fixes them. One thing is fixed: +Z is forward (the
   * facing below).
   */
  Position: Vector3;

  /**
   * Optional orientation, which gives the anchor's facing (below). Identity if absent. A runtime
   * normalises one that is not of unit length; a zero one is the identity (an anchor's orientation
   * can come from a host at run time, where there is no data to refuse; a region's box is data,
   * §17.4).
   */
  Orientation?: Quaternion;

  /** The GC this anchor represents. */
  Owner: GameplayController;
}
```

The Avatar (§4.2) is the canonical source of a GC’s anchor: a spatially-present GC’s anchor position is its Avatar’s world position. A GC MAY also expose an anchor without an Avatar — for example a placement given a `position` (§18.2). `EffectContext.WorldOrigin` (§9.9) is the position of a positional effect application: an area application supplied with one takes it as its origin (§17.3).

The *facing* of an anchor is the vector `[0, 0, 1]` rotated by its `Orientation` ($`q v q^{*}`$, as for a region’s box, §17.4); with no `Orientation` it is `[0, 0, 1]`. Directional queries read it: the cone of an area application (§17.3) and a forward field of view (§17.5). A GC with no anchor has no facing. Data, such as a scene (§18), is written in the data’s frame, in which an identity `Orientation` faces `[0, 0, 1]`. A host converts positions and orientations between its engine’s frame and the data’s, so a placement with no `rotation` faces `[0, 0, 1]` of the data whatever axis its engine calls forward.

- A GC’s anchor, when it has one, MUST reflect its Avatar’s current world position and orientation at the time a query is evaluated.

- An implementation MUST treat a GC with neither an Avatar nor an explicit position as **non-spatial**: it is never returned by a spatial query and never participates in range, zone, or perception checks.

### 17.2 Spatial Query Model

All spatial gameplay reduces to a small set of **queries** over anchors. An implementation MUST provide a query provider satisfying the contract below; how it indexes anchors to answer them efficiently is its own concern (§17.6).

``` typescript
/** Restricts a query's candidate set before distance/shape tests are applied. */
struct SpatialFilter {
  /** Candidate must own ALL of these tags (§7, hierarchical). Empty = no tag requirement. */
  RequireTags?: GameplayTag[];

  /** Candidate must own NONE of these tags. */
  ExcludeTags?: GameplayTag[];

  /**
   * Affiliation of the candidate relative to the querying GC, resolved by the team model below:
   * Any | Allied | Hostile | Neutral | SelfOnly | ExcludeSelf.
   */
  Affiliation?: Affiliation;

  /** Hard cap on the number of results (0 = unbounded), combined with a query's own ordering. */
  MaxResults?: int;
}

interface SpatialQuery {
  /** Distance between two anchors (or anchor and point), in engine units. */
  Distance(a: SpatialAnchor | Vector3, b: SpatialAnchor | Vector3): float;

  /** Anchors whose position lies within `radius` of `center`, matching `filter`. */
  OverlapSphere(center: Vector3, radius: float, filter: SpatialFilter): SpatialAnchor[];

  /** Anchors within an oriented box, a capsule, or a forward cone (directional shapes use Orientation). */
  OverlapBox(center: Vector3, halfExtents: Vector3, orientation: Quaternion, filter: SpatialFilter): SpatialAnchor[];
  OverlapCapsule(p0: Vector3, p1: Vector3, radius: float, filter: SpatialFilter): SpatialAnchor[];
  OverlapCone(apex: Vector3, direction: Vector3, range: float, halfAngleDeg: float, filter: SpatialFilter): SpatialAnchor[];

  /** Whether `b` is visible from `a` with no occluder between them. Occlusion is engine-defined. */
  LineOfSight(a: Vector3, b: Vector3): boolean;

  /** The `count` nearest anchors to `center` matching `filter`, ordered nearest-first. */
  Nearest(center: Vector3, count: int, filter: SpatialFilter): SpatialAnchor[];
}
```

#### Query semantics (normative)

1.  **Filter, then test.** `SpatialFilter` MUST be applied so only matching anchors are considered. Tag tests use the hierarchical semantics of §7 (a `RequireTags` of `Creature.Undead` matches `Creature.Undead.Skeleton`). `Affiliation` is resolved relative to the querying GC by the team model below.

2.  **Self handling.** A query MUST exclude the querying GC’s own anchor unless `Affiliation` includes self: `Any`, `Allied` and `SelfOnly` do (a GC is allied with itself); `Hostile`, `Neutral` and `ExcludeSelf` do not. `ExcludeSelf` matches every other GC regardless of team and is the appropriate default for area effects.

3.  **Determinism.** For a fixed world state and identical inputs, a query MUST return the same set, and ordered queries (`Nearest`) MUST return a stable order, with ties broken by *creation order*: of two GCs, the one created first comes first. A scene creates its placements in declaration order (§18.3), so among placed instances it is placement order. Creation order is an order, not a name: no GC has a position that anything keeps. Destroying a GC (§4.3) takes it out of the order and changes the relative order of no other. A GC created later comes after every GC that exists then, whatever its identity (§4.2): a placement instantiated late (§18.2), a respawn, an instance of a chunk loaded again (§18.5). On a networked title the order is the authority’s, not the order in which replicas reached a client, and a restored world keeps the order its GCs had at capture (§14.6). This is required for the predicted spatial queries of §17.7.

4.  **Non-spatial GCs** (§17.1) are never returned.

5.  **Cost.** Queries are not free. Their tick cadence is governed by the §10.6 spatial task budgets (gameplay-critical hit/target detection every frame; ambient/aura acquisition every 50–100 ms). Implementations SHOULD answer queries from a spatial partition (§17.6) rather than scanning all GCs.

6.  **Boundary.** The surface of a shape belongs to it. An anchor exactly on the surface of a sphere, a box, a capsule or a cone is returned by the query, and a distance equal to a range is within that range: a target at exactly `maxRange` can be targeted (§17.3), and an anchor on the surface of a region is inside it (§17.4). Like the time resolution of §9.3 rule 7, this rule is exact while a runtime computes in finite precision: content whose outcome depends on an anchor lying exactly on a surface is portable only where the positions and the test are exact in every runtime’s arithmetic.

#### Team model (normative)

`Allied`, `Hostile` and `Neutral` are answered by a *team model*. Every implementation MUST provide the one below as its default, so that data which says `affiliation: Hostile` selects the same targets on every runtime.

1.  **Team.** A GC has at most one `Team`: a non-empty string, compared exactly. It comes from the controller configuration’s `team` (§4.6); a scene placement’s `team` replaces it for that instance (§18.2), and so does a team given by the code that creates a GC outside a scene.

2.  **Relation.** For two different GCs: they are `Allied` when both have a `Team` and the two are equal, `Hostile` when both have a `Team` and the two differ, and `Neutral` when at least one has none. A GC is `Allied` with itself (*Self handling* above).

3.  **Fixed for the GC’s lifetime.** `Team` is part of what a GC is created from, like its `ownedTags`: it is not Attribute or Tag state, no Effect changes it, and it is not saved (§14.2). A restored GC, and the copy of a GC on a client, take it from the same configuration or placement again, and code that created a GC with a team of its own names that team again.

4.  **Replacing the model.** A title whose relations are not a partition into teams (reputation between factions, free-for-all with parties, sides that change during play) MAY install its own team model through the §15.5 seam. Its model answers `Allied`, `Hostile` and `Neutral` in place of the *Relation* rule and MAY ignore `Team`; *Self handling* is unchanged. Data that relies on a replaced model is not portable.

> [!NOTE]
> The remaining subsections build directly on this contract: range and area effects (§17.3) combine `OverlapSphere`/`OverlapCone` with a `maxRange`; zones (§17.4) are standing region queries that apply effects on entry and remove them on exit; perception (§17.5) composes `OverlapSphere` with `LineOfSight`; partitioning (§17.6) is how an engine answers all of the above efficiently; and predicted spatial queries (§17.7) rely on the determinism of semantic rule 3.

### 17.3 Range and Area Application

The two most common spatial needs are expressed directly on the existing pillars via the §17.2 query model: an ability’s **range** and an effect’s **area** application.

#### Targeting range

An ability MAY declare a `maxRange` (schema §8.7). When it targets another GC, the activation is valid only while the target’s anchor is within `maxRange` of the instigator’s anchor (`SpatialQuery.Distance`, §17.2):

- A range-gated activation whose target is out of range MUST fail activation — it does not commit (§8.3). Under prediction the client MAY predict the range check, but the server’s reachability validation (§13.7) is authoritative.

- `maxRange` absent or `0` means the ability is self-targeted or imposes no range gate.

- Range is measured between anchors (§17.1); an instigator or target without an anchor is, by definition, out of range for a range-gated ability.

#### Area application

By default an application of an effect is made to one GC and applies the effect to that GC (`ApplyGameplayEffectToTarget`, §4.5). An effect MAY instead declare an `area` (schema §9). Every application of such an effect is an *area application*: the GC it is made to gives the place, one §17.2 query runs there, and the effect is applied to every GC the query returns. Those GCs are its *targets*. The GC the application is made to is a target only when the query returns it.

``` typescript
// One query, then one ordinary application per target, in order.
function ApplyAreaEffect(appliedTo: GC, instigator: GC, spec: EffectSpec, area: Area): AreaApplicationResult {
  const notMade: AreaApplicationResult = { Made: false, Targets: [] };
  // The GC made to: until its cleanup is complete. The instigator: until step 2 of its cleanup.
  if (!ExistsOnThisClock(appliedTo) || !NamedAsInstigator(instigator)) return notMade; // rule 1
  const origin = WorldOriginOf(spec) ?? AnchorOf(appliedTo)?.Position;   // rule 3
  if (origin == null) return notMade;
  const facing = area.shape === "Cone" ? FacingOf(instigator) : null;    // §17.1; none without an anchor
  if (area.shape === "Cone" && facing == null) return notMade;
  const radius = Evaluate(area.radius, instigator, appliedTo);           // once, last, rule 2
  if (radius == null || !IsFinite(radius) || radius <= 0) return notMade;
  // `area` carries its filter as flat fields; there is no nested `filter` object.
  const filter: SpatialFilter = {
    RequireTags: area.requireTags,
    ExcludeTags: area.excludeTags,
    Affiliation: area.affiliation ?? "ExcludeSelf",                      // relative to the instigator
  };
  let hits: SpatialAnchor[];
  if (area.shape === "Cone") {
    hits = query.OverlapCone(origin, facing, radius, area.halfAngleDeg, filter);
  } else {
    hits = query.OverlapSphere(origin, radius, filter);
  }
  hits = hits.filter(a => !CleanupHasBegun(a.Owner));                    // rule 4
  hits = SortByDistanceThenCreationOrder(hits, origin);                  // total order, rule 5
  if (area.maxTargets > 0) hits = hits.slice(0, area.maxTargets);
  const targets: { Target: GC; Handle: ActiveEffectHandle }[] = [];
  for (const anchor of hits)                                             // each whole before the next
    targets.push({ Target: anchor.Owner, Handle: ApplyToOne(anchor.Owner, spec, origin) }); // rule 6
  return { Made: true, Targets: targets };
}
```

Normative:

1.  **Made or not made.** An area application is *made* when its origin and its radius are resolved (rules 2 and 3) and its query has run. It is made when the query returns no anchor, and when every one of its targets fails its own application. It is *not made* when it has no instigator (rule 8): an application made with no instigator named is self-applied and has one (§9.9); when the GC it is made to is destroyed, its cleanup complete (§4.3); when its instigator is destroyed or has reached step 2 of its cleanup, which ends every reference to it (§4.3, §9.9); when the instigator and the GC it is made to are not on one clock (§9.1); when it has no origin; when it is a `Cone` whose instigator has no anchor; and when its radius cannot be evaluated or is not finite and greater than zero. The radius is evaluated last: it is not evaluated for an area application that is not made for another reason. A target on another clock than the instigator’s is still a target: its application is not made (§9.1), so it is counted by `maxTargets`, its handle is invalid and it draws no seed. An area application that is not made leaves nothing: it runs no query, makes no application, takes no handle, draws no seed (§9.5 rule 3) and causes no event and no cue.

2.  **One query, one radius.** The target set MUST be resolved by a single query at the moment of the application: an area effect *snapshots* who is in the area then, and anchors entering the shape afterwards are not affected. `area` is read when the effect is applied and at no other time: not at a periodic execution, not when a waiting instance starts (§9.6), not at a restore (§14.4), not when an Avatar changes (§4.3). The query of an area application is not ambient: it runs at the application, on current positions (§17.6). `area.radius` is evaluated once, before the query (§9.4.2). It MAY be `AttributeBased`, so an upgrade or a stat can scale the radius: `source: Source` reads the instigator, and `source: Target` reads the GC the application is made to.

3.  **Origin and direction.** The origin is `EffectContext.WorldOrigin` (§9.9) when the application supplies one (a ground-targeted cast, a projectile impact). Otherwise it is the anchor of the GC the application is made to; for a GC that applies the effect to itself, that is its own anchor. When neither gives a position, the area application is not made. Nothing else stands in for the origin: the anchor of the instigator is the origin only when the application is made to the instigator. A `Cone` points along the facing of the instigator’s anchor (§17.1), whatever the origin; a `Cone` whose instigator has no anchor is not made. `halfAngleDeg` is not read for a `Sphere`.

4.  **Filter and self-inclusion.** `area` carries its filter as the flat fields `requireTags`, `excludeTags` and `affiliation`, which map onto a §17.2 `SpatialFilter`; affiliation is resolved relative to the instigator. The instigator’s own anchor is a candidate only when `affiliation` is `Any`, `Allied` or `SelfOnly`; `ExcludeSelf` (the default), `Hostile` and `Neutral` never include it. The GC the application is made to takes no part beyond rules 1 to 3: it exists and is on the instigator’s clock, it gives the origin when none is supplied, and it is what a `source: Target` radius reads. Unless the query returns it, the effect is not applied to it, its tags are not tested (§9.1) and it holds nothing of the application. When the query returns it, it is a target like any other. A GC whose cleanup has begun (§4.3) is returned to no area application. An area application made to such a GC is made all the same, by rules 1 to 3: it is a query, not an application to that GC. Its anchor gives the origin until step 5 of the cleanup, when it leaves its world (§4.3); with a supplied `WorldOrigin` it needs no anchor. As instigator, such a GC is named until step 2 of its cleanup, which ends every reference to it (§4.3, §9.9): an end handler of step 1 can make an area application to it in its own name and blast around it. From step 2 an area application that names it as instigator is not made (rule 1). One that another GC makes to it is made until step 5 takes its anchor, or with a supplied `WorldOrigin` until its cleanup is complete; after that it is not made, even with a supplied `WorldOrigin`.

5.  **Order and truncation.** The resolved set is ordered by ascending distance from the origin, ties broken by creation order (§17.2 rule 3). `maxTargets`, when greater than `0`, keeps the first `maxTargets` of them. This order is total, so every conforming runtime truncates to the same subset. A target whose application fails is still one of the targets: `maxTargets` counted it, and no other anchor takes its place.

6.  **One application per target.** The effect is applied to each target in that order, each as an application to a single target: with the tests of §9.1, the execution policy (§9.6) and, on a network, the §13.7 checks. Each is made in the name of the area application’s instigator, with its spec: the same Level, the same `SetByCaller` values, the same source ability. The `WorldOrigin` of each is the origin of the area application. Such an application applies the effect to its one target; it does not read `area` again. Each application is complete, with its events dispatched (§9.8 rule 1), before the next begins, and reads its magnitudes at its own turn. One that fails changes nothing on its target (§9.1) and stops no other. On a network the §13.7 checks are made for each target’s application, not for the GC the area application is made to. A predicting client that refuses an `AuthoritativeOnly` effect makes the area application, runs its query, and refuses each target’s application, which has drawn its seed (§9.5 rule 3).

7.  **What is told.** The caller of an area application is given its result by `ApplyGameplayEffectInArea` (§4.5): whether it was made and, when it was, its targets in order, each with the handle its application returned, the invalid handle for one that failed. An area application has no handle of its own: `ApplyGameplayEffectToSelf` and `ApplyGameplayEffectToTarget` return the invalid handle for it, made or not. It has no event and no cue of its own, made or not made: what is observed is what each of its applications does on its target (§9.8, §12.4). Its instigator and the GC it was made to are told nothing else.

8.  **Who makes one.** An area application needs an instigator. A region applies its effects with none (§17.4), so a region’s `appliedEffects` entry that names an effect with an `area` is an authoring error (§18.2). A `cost` and a `cooldown` effect are applied to the owner of their ability, so an ability whose `cost` or `cooldown` effect declares an `area` is an authoring error too (§8.3). A startup effect that declares an `area` is an area application like any other, made by the GC to itself at the point of its initialisation that §4.3 and §18.2 give. Its query returns the GCs that exist at that moment: in a scene, the instances created before it, and itself when the `affiliation` includes it.

9.  Under client-side prediction an area application is predicted only if its query is deterministic (§17.2 rule 3, §17.7); otherwise it defers to server authority.

### 17.4 Zones and Regions

A **zone** (region) is a standing volume in the world that applies Gameplay Effects to the GCs whose anchor is inside it, and removes them on exit. Zones formalise a pattern the specification previously only illustrated — the biome effects of §16.2 (mud/asphalt applied by vehicle position) — as a first-class, query-driven construct.

``` typescript
struct Region {
  /** Region identity: unique among the regions of its loaded scene (§18.5), and the name a snapshot's `regions` uses (§14.2). */
  name: string;

  /** The volume, as a §17.2 shape anchored in the world. */
  shape: "Sphere" | "Box" | "Capsule";
  origin: Vector3;             // sphere / box centre, or the point a capsule's end points are measured from
  radius?: float;              // Sphere and Capsule
  halfExtents?: Vector3;       // Box
  orientation?: Quaternion;    // Box; identity if absent
  p0?: Vector3; p1?: Vector3;  // Capsule end points, as offsets from origin

  /** Which GCs the region acts on: requireTags and excludeTags only; empty = all spatial GCs. */
  filter?: { requireTags?: GameplayTag[]; excludeTags?: GameplayTag[] };

  /** Effects (by name) applied to a GC when its anchor enters the region; removed on exit. */
  appliedEffects?: string[];

  /**
   * Tags held by a GC while its anchor is inside the region. Shorthand for one
   * runtime-generated Infinite effect that grants exactly these tags (§9.7).
   */
  grantedTags?: GameplayTag[];
}
```

A region MUST declare at least one of `appliedEffects` and `grantedTags`.

#### Shape placement (normative)

`origin` is a world position, and it is the only field that places a region: moving a region means changing `origin` and nothing else. Every other shape field is relative to it.

- `Sphere` — occupancy is `OverlapSphere(origin, radius)`.

- `Box` — occupancy is `OverlapBox(origin, halfExtents, orientation)`. An absent `orientation` is the identity. A point is inside a `Box` when the vector from `origin` to it, rotated by the inverse of `orientation`, has on each axis an absolute value of at most the matching `halfExtents` component. `orientation` is a quaternion `[x, y, z, w]` that rotates a vector $`v`$ as $`q v q^{*}`$, whatever the engine’s handedness. A runtime normalises a quaternion that is not of unit length; the zero quaternion is an authoring error. `halfExtents` components are not negative.

- `Capsule` — `p0` and `p1` are offsets from `origin`, not world positions. Occupancy is `OverlapCapsule(origin + p0, origin + p1, radius)`: the anchors within `radius` of the segment between those two points. `origin` need not lie on the segment.

#### Membership semantics (normative)

A region’s occupancy is a standing §17.2 query: the anchors inside `shape` matching `filter`. Since a region is not a GC, an `affiliation` would have nothing to be relative to, and a cap on occupants would make membership depend on who else is inside. A region’s `filter` therefore carries only `requireTags` and `excludeTags`: an `affiliation` or a `maxResults` on it is an authoring error, and the scene schema refuses both.

1.  **Apply on entry, remove on exit.** When a GC’s anchor enters a region, the region MUST apply each of its `appliedEffects` to that GC, in listed order, then the generated effect for `grantedTags`. When the anchor leaves, the region MUST remove exactly the instances it applied to that GC — not other instances of the same effects that an ability or another region applied. Tags follow from the reference-counted container of §7.2: a GC inside two overlapping regions that grant the same tag holds it once per region and keeps it until it leaves both.

    The instance a region applied is the one its application refers to (§9.6). Under `RunInMerge` that is the single merged instance, which another region or an ability may also refer to, and leaving the region removes it for all of them: a GC inside two overlapping regions that list the same `RunInMerge` effect loses the effect when it leaves the first. An effect listed by regions that can overlap, or that an ability also applies, SHOULD keep the default `RunInParallel`, so that each region owns its instance. `grantedTags` are never affected: each region’s generated effect is its own.

    An applied effect that grants an ability (§9.8) follows the same rule: the instance the region applied holds the grant, and leaving the region removes that instance, cancels the ability if it is active and removes the grant. The grant’s level is its entry’s, not the effect’s level of `1`. A GC that steps from one region into another that lists the same effect gets the second instance and its grant before it loses the first (rule 6): it holds the ability throughout, but an activation in progress belongs to the first grant and is cancelled.

2.  **Effects, not direct mutation.** A region changes its occupants only by applying Effects (§3.1). This is the §16.2 pattern: a mud region lists `GE_Biome_Mud`, whose modifiers and granted tags hold while the vehicle is in the mud and end when it drives out. A region does not "trigger" anything else. There is no general rule by which a tag appearing on a GC applies or removes an unrelated Effect: `applicationRequiredTags` is tested once, when something applies the effect (§9.1).

3.  **Application details.** Region-applied effects have no instigator; their `EffectContext.WorldOrigin` is the region’s `origin`, and their level is `1`. Having no instigator, a region cannot make an area application (§17.3 rule 8): an `appliedEffects` entry that names an effect with an `area` is an authoring error, and the scene is not loaded (§18.2). An application that fails (§9.1) is not retried while the GC stays inside; it is attempted again on the next entry. A `HasDuration` effect may expire while its target is still inside and is likewise not re-applied until re-entry. An `Instant` effect is applied once per entry and has nothing to remove on exit. A region-applied instance that expires applies its `expirationEffects` (§9.2) with no instigator, at level `1`. The instances they start are not instances the region applied: an exit does not remove them, and the membership’s `appliedEffects` does not list them.

4.  **Evaluation cadence.** Region membership is re-evaluated on the ambient §10.6 spatial budget (50–100 ms is sufficient for entry/exit). An implementation MAY instead use engine trigger-volume callbacks, provided the observable apply/remove semantics match. Membership is occupancy at evaluation time: a GC that stops matching `filter` while inside is treated as having left. A member that has no anchor is in no occupancy: the next evaluation covers it and it leaves, with the ordinary exit. A region a scene unload removes (§18.3) is not evaluated: each GC still a member of it leaves it as by an exit, in creation order, the detached instances of the scene included.

5.  **An evaluation is one instant.** An evaluation takes place at one instant of the tick-time clock and covers every region, every spatial GC of the world, and every member of a region. A runtime that uses trigger callbacks processes those of one update as one evaluation. Which instants are evaluation instants is the runtime’s choice within the budget, and they are inputs of a run, like the calls a title makes: the rule of §9.3 that a result does not depend on the update step holds for given evaluation instants. The applications and removals of an evaluation are calls made at its instant from outside any ability (§9.3 rules 4 and 6, §10.7 rule 8): they are processed before the waits, periodic executions and expiries due at that instant. An effect a region applies becomes active at the evaluation instant (its $`t_0`$, §9.3). A runtime MUST let its host run an evaluation at the current instant, and MUST be able to run with no evaluation other than those its host requests.

6.  **Several changes at one evaluation.** When one evaluation finds several entries and exits, every entry is processed before any exit. This is the order §9.3 gives the events of one instant: applications, then explicit removals (rules 4 and 6). Entries are processed region by region, in the order the regions are declared (§18.3; composed scenes in load order, §18.5), and within a region GC by GC, in the order the GCs were instantiated. Exits follow in the same order. Each region is evaluated once per evaluation, at its turn in that order: its occupancy at that moment decides who enters it, processed at once, and who leaves it, processed after the entries of every region. Occupancy is not computed again for the exits. On exit, a region removes the instances it applied to that GC in the order it applied them. A GC that steps out of one region into another that grants the same tag therefore holds the tag throughout, and no `OnTagChanged` event reports a loss.

7.  **The filter reads the tags the GC holds.** `requireTags` and `excludeTags` are tested against every tag the GC holds when the region is evaluated, whatever granted it. That includes a tag another region granted earlier in the same evaluation, and a tag granted by a region the GC is leaving in it, since exits come last. When one region’s `filter` names a tag another region grants, the order in which the regions are declared is therefore observable. A region SHOULD NOT name in its own `filter` a tag it grants: its occupants would stop matching once inside.

8.  **Persistence.** Membership is state. It is what the last evaluation found, less the effects that have ended since, and it cannot be found again from the positions at load. A save holds, for each GC, the regions it is a member of and the instances each applied to it (§14.2). The instances a region applied through `appliedEffects` are ordinary effects and are saved as records (§14.3). The `grantedTags` effect is generated and is not saved: a load generates it again for each saved membership. A load evaluates no region and so applies nothing: an effect that expired while its target stayed inside is not applied again, a failed application is not retried, and an execution on application does not run again (rule 3).

> [!NOTE]
> A region is authored world content — the engine typically owns its placement (a trigger volume, a tilemap cell, a nav area). This section defines the *membership → effect* contract; the portable authored representation of regions is the `regions` array of a Scene (§18.3).

### 17.5 Perception and Awareness

Perception composes a range query with line-of-sight: an observer becomes *aware* of a target when the target is within the observer’s sense range AND visible to it. It is the basis of aggro, stealth detection, and AI target acquisition.

``` typescript
struct PerceptionConfig {
  /** Maximum sense range; MAY be AttributeBased (§9.4.2), e.g. reduced while blinded. */
  Range: float;

  /** Forward field-of-view half-angle in degrees; omitted = omnidirectional. */
  FovHalfAngleDeg?: float;

  /** Require unobstructed line-of-sight (§17.2) to sense the target. */
  RequireLineOfSight: boolean;

  /** Which GCs are sensed (§17.2 SpatialFilter) — typically Hostile. */
  Filter: SpatialFilter;
}
```

#### Semantics (normative)

Perception is a §17.2 query from the observer’s anchor:

1.  **Composition.** A target is perceived iff it is returned by `OverlapSphere(observerPos, Range, Filter)` — narrowed to `OverlapCone` when `FovHalfAngleDeg` is set — AND, when `RequireLineOfSight`, `LineOfSight(observerPos, targetPos)` is true.

2.  **Awareness as tags.** Perception state MUST be expressed as tags (or an Effect) on the observer, never as hidden state — e.g. acquiring a target grants `State.Perceiving` / triggers an aggro Effect; losing it removes that Effect. This is the §17.4 zone pattern with the "region" being the observer’s own dynamic sense volume. Which Effect a title applies on acquisition is title logic (§15.5).

3.  **Cadence.** Perception is an ambient acquisition query and MUST honour the §10.6 budget (50–100 ms); it is not a per-frame gameplay-critical query unless a title requires it.

4.  **No implied symmetry.** A perceiving B does not imply B perceives A; each observer evaluates its own `PerceptionConfig`.

5.  **Determinism.** Like all §17.2 queries, perception is deterministic (for §17.7), though it is typically server-authoritative (AI runs on the server).

### 17.6 Spatial Partitioning

§17.2 defines the query contract; this section governs how an implementation answers it at scale. UGAS does not mandate a structure, but it bounds the cost.

#### Requirements

1.  **Sub-linear queries.** An implementation SHOULD answer `OverlapSphere` / `OverlapCone` / `Nearest` in better than O(n) over all GCs — via a spatial partition (uniform or hierarchical grid, BVH, k-d tree) or the host engine’s physics broadphase. A full scan is permitted only for small worlds.

2.  **Budget alignment.** Query cadence MUST respect the §10.6 spatial tick budgets: hit detection and targeting are gameplay-critical (evaluated the frame they are needed); regions (§17.4), auras and perception are ambient (50–100 ms). The partition exists so the ambient set can be re-queried at that cadence without a per-frame full scan.

3.  **Result bounds.** `SpatialFilter.MaxResults` (and `area.maxTargets`, `Nearest.count`) bound worst-case result size; an implementation MUST NOT allocate unboundedly per query (the reference implementation aggregates into reusable buffers, as the §5 attribute kernel does).

4.  **Staleness.** A partition MAY be rebuilt or incrementally updated; between updates an *ambient* query MAY reflect positions up to one ambient tick stale, but a gameplay-critical query MUST use current positions.

#### Non-normative guidance

For most titles a *uniform grid* keyed by `floor(position / cellSize)` (with `cellSize` ≈ the largest common query radius) gives near-O(1) neighbourhood queries and cheap incremental updates — this is what the reference implementation’s optional DOTS backend uses (a parallel spatial hash). Large open worlds benefit from a hierarchical grid or the engine’s broadphase; tile/grid games (§16.4) already *are* a partition — adjacency is a cell-index lookup, not a distance query.

### 17.7 Prediction of Spatial Queries

Client-side prediction (§13.4, §13.8) extends to spatial gameplay only under the determinism guarantee of §17.2 (semantic rule 3). A predicted ability whose activation depends on a spatial query — a range check (§17.3), an area target set (§17.3), a perceived target (§17.5) — MUST resolve that query identically on the predicting client and the authoritative server, or reconcile.

#### Semantics (normative)

1.  **Deterministic inputs.** A predicted query MUST run against state both ends agree on: positions in the recorded query inputs/results in the prediction journal (§13.8.5), including sampled owner and replicated target positions. World/physics positions are NOT part of the GC snapshot (§13.8.3). Replay MUST use the recorded inputs, not resample the current world. Missing/non-replayable inputs disable prediction. Where sampled positions differ across the wire the query may mispredict and MUST reconcile via §13.5 against the server’s authoritative result.

2.  **Stable ordering.** Ordered results (`Nearest`, and any `maxTargets` / `MaxResults` truncation) MUST use the deterministic tie-break of §17.2 rule 3 so client and server select the same subset; an ambiguous order MUST NOT pick different targets on each end.

3.  **Cross-GC targets.** A predicted area or targeted effect hitting GCs the client does not own is speculative / local-visual only, reconciled from the server (§13.8.4) — the client MAY show the blast, but non-owned GCs change only on server confirmation.

4.  **Non-predictable queries.** A query depending on state the client cannot reproduce (server-only perception, hidden actors) MUST be marked non-predictable so the dependent activation aborts to server authority — the same escape hatch as §9.5 (randomised ExecutionCalculations). A query found non-predictable after the activation’s execution starts is a late find (§13.4).

This closes the World & Spatial Model: §17.1–17.2 define anchors and queries; §17.3 range and area; §17.4 zones; §17.5 perception; §17.6 how queries scale; §17.7 how they behave under prediction — the whole pillar resting on the single determinism guarantee of §17.2.

# Part VII: Scene Composition

## 18. Scene Composition

### 18.1 Overview

The pillars so far define gameplay *entities* — attributes (§5), tags (§7), effects (§9), abilities (§8), controllers (§4) — and the world model they act in (§17). They do not define how those entities are *instanced into a running world*: which controllers exist, where they stand, and with what initial state. That is the **content layer**, and it is the seam between an authored gameplay definition and a playable level.

Scene Composition is a portable, engine-agnostic description of that content. A **Scene** declares a set of **Placements** (controller instances at world poses, with startup state), the **Regions** (§17.4) that govern them, and the **Spawn Points** used for dynamic spawning. It composes from the existing pillars rather than introducing new gameplay mechanics: a placement references a §4 controller config, its startup state is expressed as §7 tags and §9 effects, its regions are §17.4 zones, and its runtime state persists through §14.

> [!NOTE]
> Scene Composition is deliberately **not** a level-geometry or rendering format. It carries no meshes, materials, lighting, navigation meshes, or audio — those remain the engine’s scene representation. It is the **gameplay overlay**: the minimal, portable statement of *what gameplay entities exist, where, and in what starting state*, which an engine binding reifies against its own scene. An engine MAY store the overlay inside its native scene format; the contract is the model below, not a file format.

### 18.2 Placements

A **Placement** instantiates one `GameplayControllerConfig` (§4) at a world pose with optional startup overrides.

``` typescript
struct Placement {
  /** The GameplayControllerConfig to instantiate (§4), by name. */
  controller: string;

  /** Stable identity for this instance — the key for persistence (§14) and cross-references. */
  instanceId?: string;

  /** The local player whose input this instance receives (§11.9), numbered from 0. Absent = none. */
  playerIndex?: integer;

  /** Spawn pose. The position becomes the instance's spatial anchor (§17.1). */
  position?: Vector3;
  rotation?: Quaternion;

  /**
   * The instance's team (§17.2): replaces the controller configuration's team when present.
   * Two instances of one team are Allied, of two teams Hostile; without a team, Neutral.
   */
  team?: string;

  /**
   * Tags held by the instance for its lifetime (§7) — role, wave, difficulty band, etc.
   * Granted through one runtime-generated Infinite effect (§9.7).
   */
  startupTags?: GameplayTag[];

  /**
   * Effects applied to the instance on spawn (§9) — starting buffs, passives, loadout. The same
   * entries as a configuration's `startupEffects` (§4.6): an `effectClass` and a `level`, `1` when absent,
   * or the string short form.
   */
  startupEffects?: (string | { effectClass: string; level?: number })[];

  /**
   * Base Values that replace the configuration's, before any effect is applied (rule 3) — e.g. an
   * elite's Health. Every key names an Attribute the controller registers; an override cannot add one.
   */
  attributeOverrides?: Map<string, number>;

  /** Whether the placement is instantiated when the scene loads (rule 10). Default true. */
  enabled?: boolean;
}
```

Normative:

1.  **Instancing.** Loading a Placement MUST create a Gameplay Controller from the named config (§4), fully initialised (its attribute sets, granted abilities, and startup effects from the config applied) exactly as if spawned at runtime, with the two additions of rule 3.

2.  **Anchor.** If a `position` is given, it becomes the instance’s spatial anchor (§17.1); the instance is registered with the spatial system (§17.2) so queries, areas, zones, and perception see it. Its `rotation`, if given, is the anchor’s `Orientation`, which gives its facing (§17.1). A Placement without a `position` is a non-spatial controller (§17.1) — valid for pure logic actors. An instance has its anchor, its team and its place in creation order (§17.2) before its first effect is applied, so a startup effect that declares an `area` (§17.3) has its origin and finds the instances created before it.

3.  **Startup state order.** A placement adds to the initialisation sequence of §4.3 at two points. `attributeOverrides` are Base Values, not writes (§5.2): they replace the configuration’s Base Values as soon as the attribute sets are registered, before any effect is applied, including the configuration’s own `ownedTags` effect and startup effects. An Instant startup effect therefore writes over an override, and is never overwritten by one. `startupTags` (§7), then `startupEffects` (§9) in listed order, each at its entry’s `level`, are applied once the §4.3 sequence has finished, after the configuration’s own tags and effects. Base Values first and effects after is also the persistence restore order (§14.4), so a placed instance and a restored instance reach the same state.

4.  **Overrides name registered Attributes.** An `attributeOverrides` key that names an Attribute the placement’s controller does not register is an authoring error. The scene is invalid: a runtime MUST report it when the scene is loaded and MUST NOT create the Attribute. This is unlike a Modifier on an Attribute its target lacks, which is skipped (§9.1): a placement names its controller, so the mistake can always be seen in the data.

5.  **Startup tags are an effect.** `startupTags` are granted by one runtime-generated `Infinite` effect (§9.7), in addition to the effect generated for the controller configuration’s own `ownedTags` (§4.3). Neither is serialized: both are re-created, from the placement and from the configuration, when the instance is restored (§14.4).

6.  **Team.** A placement’s `team`, when present, is the instance’s team in place of the one its controller configuration names (§17.2). This is how one configuration is placed on two sides. A side is written as a `team`, not as a startup tag: `affiliation` does not read tags.

7.  **Player control.** `playerIndex`, when present, makes the instance the GC that local player controls (§11.9): the player’s input is routed to it. A placement without one receives no input. Two enabled placements of one loaded world MUST NOT name the same `playerIndex`: that is an authoring error, which a runtime MUST report when the scene is loaded.

8.  **Name resolution.** `controller` MUST equal the `name` of a controller configuration (§4.6) available to the scene. A Placement naming an unknown controller is an authoring error, and so is a `startupEffects` entry whose `effectClass`, or region `appliedEffects` entry (§17.4), names no effect available to the scene. A region `appliedEffects` entry that names an effect with an `area` is an authoring error too (§17.3 rule 8). An instance applies its startup effects to itself: it is their instigator.

9.  **Identity.** `instanceId`, when present, names at most one GC of the loaded world and is the key under which §14 captures and restores this instance. Two Placements with the same `instanceId` within one scene load (a scene and the scenes it composes, §18.5) are an authoring error, which a runtime MUST report. A scene load does not instantiate a placement whose `instanceId` is the identity of a GC that exists in the world, whoever that GC is (a detached instance, §18.3, the instance of a placement of another loaded scene, or a spawned one): an identity names at most one GC of a world (§4.2). The existing GC keeps it. That is not an authoring error, and the rest of the scene loads. The placement creates no GC and takes no place in the creation order. A placement that is not instantiated gives nothing: its `playerIndex` is not counted by rule 7, and which GC each player controls is not changed by it. The runtime MUST tell its host which placements a scene load did not instantiate. A world load tells nothing of the placements it does not instantiate: those its `instances` does not list, and one an entry with `controller` displaces (§14.6 rule 2).

10. **Disabled placements.** A placement with `enabled: false` is not instantiated when the scene loads: it creates no GC, takes no place in the creation order (§17.2), and is never an occupant of a region. Its `instanceId` stays reserved. Instantiating it later is title logic, and follows rule 1 then.

11. **A scene with an authoring error is not loaded.** A scene with an authoring error named in this section, in §17.4 or in §18.5 is not loaded: the runtime reports the error and instantiates no placement and no region of it. A partly loaded scene would hide the mistake from its author. This is unlike a refused ability grant, which leaves the rest of a controller’s initialisation in place (§4.3).

### 18.3 Scenes

A **Scene** is the composable, loadable unit of content.

``` typescript
struct Scene {
  /** Unique scene identifier. */
  name: string;

  /** Parent scenes this one composes on top of, additively (§18.5). */
  extends?: string[];

  /** Controller instances placed into the world. */
  placements: Placement[];

  /** Standing zones active while the scene is loaded (§17.4). */
  regions?: Region[];

  /** Named poses for dynamic spawning at runtime (§18.4). */
  spawnPoints?: SpawnPoint[];
}
```

#### Load semantics (normative)

Loading a Scene MUST follow this order so that dependencies are satisfied as each step runs:

1.  **Regions first.** Instantiate every `Region` (§17.4); no occupancy is evaluated yet.

2.  **Placements next.** Instantiate each Placement in declaration order (§18.2). Declaration order is the tie-break for any order-dependent effect, so scene load is reproducible (§18.6).

3.  **Spawn points.** Register each `SpawnPoint` (§18.4); they instantiate nothing at load.

4.  **First evaluation.** Evaluate region membership once (§17.4), at the load instant, after the last placement is instantiated. An instance placed inside a region has the region’s effects before the world first advances, applied after its own startup state (§18.2 rule 3). A scene a world load brings inside its call (§14.6) makes no first evaluation: each restored instance takes its memberships from its snapshot (§14.4).

#### Unload semantics (normative)

Unloading a Scene is a call the title makes. It takes out of the world what loading the Scene put there, and nothing else, in this order:

1.  **Spawn points.** The scene’s spawn points are unregistered (§18.4). No selection returns them afterwards.

2.  **Placed instances.** Every GC that exists, is the instance of one of the scene’s placements and has not been detached from it (below) is destroyed as §4.3 says, in creation order (§17.2), one whole cleanup after another. That is the instance created when the scene loaded, the instance of a disabled placement that title code instantiated later (§18.2 rule 10), and the instance a world load created for an entry that names one of the scene’s placements (§14.6 rule 2). The unload destroys no other GC: not one that a spawn or other title code created, not one that a world load created from a `controller`, not one the host detached, not an instance of another scene, not a GC the host keeps outside the world (§14.6 rule 11). A title that wants those gone destroys them itself.

3.  **Regions.** The scene’s regions are then removed, in declared order. A GC that is still a member of one of them leaves it as by an exit (§17.4), the members of a region in creation order: the effects the region applied to it are removed, and the tags it granted with them. An instance the unload destroyed left its regions with no exit (§4.3 step 5).

Afterwards the world holds no region or spawn point of the scene, and no GC that is the instance of one of its placements except a detached one. An `instanceId` of the scene that no detached instance holds is free (§4.2): it names no GC until one is created with it. A world holds no scene when no scene is loaded in it: before its first scene load, and from the unload of its last loaded scene until a scene load or an accepted world load (§14.6). Loading a scene that is loaded does nothing. Unloading a scene that is not loaded does nothing and tells nothing.

An unload is carried out between operations, like the destructions it makes (§4.3). Requested between operations, it is carried out inside the call. It then tells nothing: the return of the call is its completion. Requested while an operation is open, it is one request in the queue of destruction requests: the call returns at once, and the unload is carried out, whole, when the outermost open operation completes, in the order the requests were made. A destruction requested before it is carried out before it. One requested after it is carried out after all of it, and does nothing when the unload destroyed that GC. One requested while the unload is being carried out, by an end handler of an instance it destroys, is carried out after the whole unload. While queued requests are being carried out, a request is queued as inside an operation (§4.3): an unload requested then takes its place after them and is a deferred one. A second unload of the scene requested while one is queued or being carried out does nothing and tells nothing. Until the unload is carried out the scene is unchanged. From its first cleanup to its last exit an unload is one open operation for a capture, a restore and a world load (§14.2, §14.4).

A world load accepted while an unload is queued drops that unload: it is not carried out and tells nothing. The load ended everything the world held and replaced its scene (§14.6 rule 5), as it drops pending attempts and makes a queued destruction of a GC it ended do nothing. A refused load drops nothing.

The unload has no GC event of its own: the events are those of the cleanups (§4.3) and of the exits (§17.4) it is made of. Once a deferred unload has completed, and before any later operation, the runtime MUST tell its host, once for that unload, that the unload has completed. That is not a GC event and not a cue notification, as for a world load (§14.6 rule 5).

**Detaching.** A host MAY detach a placed instance from its scene, so that it lives across the scene’s unload (a player or a manager placed in a bootstrap scene). The instance keeps its identity (§4.2) and is still the instance of its placement. From then on the scene’s unload does not destroy it: when the unload removes a region it is a member of, it leaves that region as by an exit, as any other GC that survives the unload. A world save writes a detached instance as it writes any other instance (§14.6 rule 2): as a placement’s entry when the save names its scene, with its `controller` and `team` otherwise. Which instances the unload destroys is read when it starts to be carried out: an instance detached while the unload is queued is not destroyed; one detached during it is. Detachment is not saved: the instance a world load creates is not detached, and the host detaches it again, as it gives a player its GC again (§14.6 rule 7). Detaching a GC that is the instance of no placement does nothing: no unload destroys it.

The unload captures nothing. A title that wants the state back saves the world (§14.6), or the GCs it wants (§14.2), before it unloads. Loading the scene again creates its placements as new, each from its configuration (§18.2); the title then restores what it saved (§14.4). A world load made into a world that holds no scene is an ordinary world load (§14.6 rule 5): it brings the scene the save names, or is refused as made too early by a runtime that needs the scene in place first (§14.4).

### 18.4 Spawn Points

A **Spawn Point** is a named pose the running game spawns dynamic entities at — respawns, reinforcement waves, summoned minions, loot. Unlike a Placement it instantiates nothing at load; it is a labelled location gameplay selects at runtime.

``` typescript
struct SpawnPoint {
  /** Spawn point identifier, referenced by spawning logic. */
  name: string;

  position: Vector3;
  rotation?: Quaternion;

  /** Classification tags for selection — team, wave, encounter (§7). */
  tags?: GameplayTag[];
}
```

Selection is a §17.2 concern: "the nearest friendly spawn to the player" or "a random spawn tagged `` Spawn.Wave.Second`" is an ordinary spatial/tag query over the registered spawn points. The GC a spawn produces is created as any GC is (§4.3), at runtime rather than at load, and it is the instance of no placement: a world save writes it with its `controller `` and `team` (§14.6 rule 2), and unloading the scene does not destroy it (§18.3).

### 18.5 Composition and Streaming

**Composition.** A Scene MAY `extends` one or more parent scenes; the result is the additive union of their placements, regions, and spawn points — a base level plus an encounter overlay, or a shared arena plus a mode-specific ruleset. Merge is additive and order-preserving (parents first, in listed order, then this scene). The regions of a scene have distinct `` name`s. An `instanceId `` or region `name` that collides within one scene or across composed scenes is an authoring error; an implementation MUST report it rather than silently pick a winner.

**Streaming.** Large worlds load and unload scenes as chunks. What is *active* is governed by the spatial partition (§17.6) and the ambient budget (§10.6); what *persists* across a load/unload cycle is governed by §14: neither the unload nor the reload keeps anything by itself (§18.3). A title saves an instance, keyed by its `instanceId`, before its chunk unloads, and restores it into the instance the reload creates. Region memberships and region-applied effects are part of an instance’s saved state (§14.2). Perception state is derived (§17.5): it is re-evaluated on load, never streamed.

### 18.6 Determinism and Persistence

Scene load MUST be deterministic: placements instantiate in declaration order (§18.3) and any randomised startup draws from the streams of §9.5 rule 3: each placed GC is given its Seed when it is instantiated, the same Seed on every machine, so a given scene loads identically across machines and across a save/reload. This is what lets a replay (§14) or a predicted spawn (§13.8) reach the same world state the authoritative load produced.

Persistence composes directly: a loaded scene’s runtime state is a world save (§14.6): one §14 snapshot per instance, the clock, and the order the instances were created in. Capturing the scene captures each instance’s base values, active effects, granted abilities and region memberships; restoring creates the listed instances and applies each snapshot (§14.6). Derived state — current values, region-granted tags (§17.4), startup tags (§18.2), perception (§17.5) — is recomputed, never serialised (§14.2), so a scene reloaded from a save is indistinguishable from one freshly composed and advanced to the same point.

# Mathematical Notation

## Variable Naming Conventions

| Symbol | Meaning |
|----|----|
| $`V`$ | Value (generic) |
| $`V_{base}`$ | Base Value of an Attribute |
| $`V_{current}`$ | Current Value of an Attribute |
| $`V_{min}`$, $`V_{max}`$ | Minimum/Maximum bounds |
| $`a`$ | Pre-multiply additive modifier magnitude (`Add`) |
| $`b`$ | Post-multiply additive modifier magnitude (`AddPost`) |
| $`f`$ | Magnitude of a `Multiply` modifier, a factor (`1.25` = +25%) |
| $`t`$ | Time variable |
| $`\Delta_t`$ | Time delta |
| $`n`$ | Count/index variable |

## Summation and Product Notation

*Summation* ($`\sum`$): Sum of values over an index range

<div class="informalequation">

``` math
\sum_{i=1}^{n} a_i = a_1 + a_2 + \cdots + a_n
```

</div>

*Product* ($`\prod`$): Product of values over an index range

<div class="informalequation">

``` math
\prod_{k=1}^{n} m_k = m_1 \times m_2 \times \cdots \times m_n
```

</div>

## Set Theory Notation for Tags

| Notation    | Meaning                                     |
|-------------|---------------------------------------------|
| T           | A single Tag                                |
| C           | A TagContainer (set of Tags)                |
| T ∈ C       | Tag T is a member of Container C            |
| C₁ ⊆ C₂     | Container C₁ is a subset of C₂              |
| C₁ ∩ C₂     | Intersection of two containers              |
| C₁ ∪ C₂     | Union of two containers                     |
| C₁ ∩ C₂ ≠ ∅ | Containers have at least one common element |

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

# References and Citations

## BibTeX Entries

``` bibtex
@online{epicgames_gas,
  author = {{Epic Games}},
  title = {Understanding the Unreal Engine Gameplay Ability System},
  year = {2024},
  url = {https://dev.epicgames.com/documentation/en-us/unreal-engine/understanding-the-unreal-engine-gameplay-ability-system},
  urldate = {2026-02-03}
}

@online{tranek_gasdoc,
  author = {Dan Tranek},
  title = {GASDocumentation: Understanding Unreal Engine's GameplayAbilitySystem},
  year = {2024},
  url = {https://github.com/tranek/GASDocumentation},
  urldate = {2026-02-03}
}

@online{unity_gas,
  author = {{Unity Technologies}},
  title = {Unity Gameplay Ability System},
  year = {2024},
  url = {https://github.com/sjai013/unity-gameplay-ability-system},
  urldate = {2026-02-03}
}

@online{godot_attributes,
  author = {{OctoD}},
  title = {Godot Gameplay Attributes},
  year = {2024},
  url = {https://github.com/OctoD/godot_gameplay_attributes},
  urldate = {2026-02-03}
}


@book{gregory_engine,
  author = {Jason Gregory},
  title = {Game Engine Architecture},
  edition = {3rd},
  publisher = {A K Peters/CRC Press},
  year = {2018},
  isbn = {978-1138035454}
}

@online{gambetta_prediction,
  author = {Gabriel Gambetta},
  title = {Client-Side Prediction and Server Reconciliation},
  year = {2021},
  url = {https://www.gabrielgambetta.com/client-side-prediction-server-reconciliation.html},
  urldate = {2026-02-03}
}

@online{gaffer_sync,
  author = {Glenn Fiedler},
  title = {State Synchronization},
  year = {2019},
  url = {https://gafferongames.com/post/state_synchronization/},
  urldate = {2026-02-03}
}
```

# Document History

| Version | Date          | Author          | Changes               |
|---------|---------------|-----------------|-----------------------|
| 1.0     | February 2026 | Mickael Bonfill | Initial specification |

*End of Specification*
