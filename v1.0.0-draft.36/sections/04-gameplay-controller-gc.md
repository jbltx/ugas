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
