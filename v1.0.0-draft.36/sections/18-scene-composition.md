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
