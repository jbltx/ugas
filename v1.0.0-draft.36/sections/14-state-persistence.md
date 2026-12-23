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
