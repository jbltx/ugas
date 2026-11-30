## 14. State Persistence

### 14.1 Overview

UGAS defines a persistence protocol so that the runtime state of a Gameplay Controller — attribute Base Values, active effects, and granted abilities — can be captured, serialized, and restored. Everything else on the GC, including Current Values and owned tags, is derived from those three components on restore (§14.2). The primary use cases are:

- *Save / Load* in single-player games ("save anywhere" support)

- *Reconnection* in multiplayer — restoring a player’s GC after a disconnect

- *Server migration* — transferring authoritative GC state between server processes

- *Replay systems* — recording and replaying gameplay state at arbitrary points

Attribute Sets are the serialization boundary for attribute data (§6.1). This section defines the complementary protocol for active effect state, which is the primary source of complexity in GC persistence.

### 14.2 GC State Snapshot

A complete GC snapshot MUST contain these three components, and they are the only authoritative state in it:

| Component | Content | Restoration Order |
|----|----|----|
| Attribute Sets | Base Values for every registered attribute (`SerializedAttributeSet`) | 1 — restore first |
| Active Effects | One `ActiveEffectRecord` per serialized effect instance (see §14.3) | 2 — re-apply after attributes |
| Granted Abilities | Ability class, level, input binding and handle of each grant that is not sourced from an active effect (`SerializedAbilityGrant`) | 3 — after effects (effect-granted abilities return with their effect) |

The following state is *derived*. It is recomputed on restore and is never read from the snapshot:

| Derived state | Rule |
|----|----|
| Current Values | Recomputed when the restored modifiers are aggregated over the restored Base Values (§5). A snapshot MAY carry a `CurrentValue` copy per attribute for debugging and validation; a restore MUST NOT use it as input. |
| Owned tags and their grant counts | Never serialized as independent state. Every owned tag is granted by an effect (§3.1, §9.7), so the tag container is rebuilt by re-applying the serialized effects and regenerating the runtime-generated ones (next row). A snapshot has no tag field. |
| Runtime-generated effects | Never serialized. This covers the Infinite effect an active ability generates for its `ActivationOwnedTags` (§8.1), and the Infinite effects the runtime generates from a controller’s `OwnedTags` (§4), a scene placement’s `StartupTags` (§18.2) and a scene region the GC overlaps (§17.4). On load they are regenerated from their source — the controller config, the placement, and a fresh region-overlap evaluation — never from the snapshot. |
| In-progress ability activations | Not captured. Restored grants are inactive, which is why the `ActivationOwnedTags` effect of an ability that was active at capture is not serialized. Cooldowns survive because a cooldown is an ordinary `HasDuration` effect and is serialized as one. |

``` typescript
struct GCSnapshot {
  /** Monotonic snapshot version for forward-compatibility checks */
  Version: integer;

  /** Reference to the snapshotted GC */
  OwnerActorID: string;

  /**
   * Title-defined clock reading at capture (wall-clock or game time). It is not a duration
   * and is not in tick-time units; it is only the reference point for §14.5.
   */
  CaptureTimestamp: number;

  /** Base Values, one entry per registered AttributeSet */
  AttributeSets: SerializedAttributeSet[];

  /** Every serialized effect instance: active or queued, never Instant, never runtime-generated */
  ActiveEffects: ActiveEffectRecord[];

  /** Granted abilities not sourced from an active effect */
  GrantedAbilities: SerializedAbilityGrant[];
}

struct SerializedAttributeSet {
  /** AttributeSet name (§6) */
  Name: string;

  /** One entry per attribute registered in the set */
  Attributes: SerializedAttribute[];
}

struct SerializedAttribute {
  /** Attribute name, unique within its set */
  Name: string;

  /** Authoritative Base Value at capture */
  BaseValue: number;

  /** Debug/validation copy of the Current Value at capture. Never restored. */
  CurrentValue?: number;
}

struct SerializedAbilityGrant {
  /** `Name` of the ability definition */
  AbilityClass: string;

  /** Level of the grant (>= 1) */
  Level: integer;

  /** Input Action bound to the grant (§11.2), when it has one */
  InputID?: string;

  /** Grant handle — preserved across save/load for external references, when the runtime exposes one */
  Handle?: string;
}
```

### 14.3 Active Effect Record

Each instance of a `HasDuration` or `Infinite` effect is serialized as an `ActiveEffectRecord`, with two exceptions: runtime-generated effects are never serialized (§14.2), and a title MAY strip effects it does not intend to persist (§14.3.2). Instant effects modify Base Values directly and leave no active state; they are captured implicitly via the attribute snapshot.

A record describes *one* effect instance. `InstanceCount` is an optional compaction for identical instances (§14.3.4).

``` typescript
struct ActiveEffectRecord {
  /** Unique handle of this instance — preserved across save/load for external references */
  Handle: string;

  /** `Name` of the GameplayEffect definition this instance was created from */
  EffectClass: string;

  /** Duration policy of the originating effect */
  DurationPolicy: "HasDuration" | "Infinite";

  /** Effect level at time of application */
  Level: integer;

  /** Stable identity of the GC that applied this effect, when there is one (§14.3.2) */
  InstigatorGC?: string;

  /** `Name` of the ability that applied this effect, when there is one (§14.3.2) */
  SourceAbility?: string;

  /** Remaining duration in tick-time units (§14.3.1). Present if and only if DurationPolicy is HasDuration. */
  RemainingDuration?: number;

  /** Periodic execution state. Present if and only if the effect has a `Period` (§14.3.3). */
  PeriodicState?: PeriodicExecutionState;

  /** Execution policy state (§14.3.4). Present if and only if the effect's policy is RunInSequence. */
  ExecutionPolicyState?: ExecutionPolicyState;

  /**
   * Number of identical instances this record stands for (>= 1). Absent means 1 (§14.3.4).
   */
  InstanceCount?: integer;

  /**
   * Attribute values captured at application, keyed by attribute name. Present only when the
   * effect has an `AttributeBased` magnitude declared `Snapshot: true` (§9.4.2). Live
   * magnitudes are recomputed on restore and are never stored.
   */
  CapturedAttributes?: Map<string, number>;

  /** SetByCaller magnitudes supplied at application time, keyed by data tag */
  SetByCallerMagnitudes?: Map<string, number>;
}
```

#### 14.3.1 Duration Encoding

`HasDuration` effects MUST serialize the time they have left as a *remaining duration*, not as an absolute wall-clock or game-time deadline. The value is expressed in the runtime’s tick-time unit — the unit the title advances the runtime by (§9.2 note): seconds for a real-time title, turn-steps for a turn-based one. It is the same unit as the effect’s authored `Duration` and `Period`.

| Field | Semantics |
|----|----|
| `RemainingDuration` | Tick time remaining at the moment of capture, greater than zero. On restore, the effect timer resumes from this value. |

Rationale: absolute timestamps couple serialized state to the clock source. A remaining duration is portable across sessions, servers, and time zones. The `CaptureTimestamp` on the snapshot provides the reference point if an implementation needs to compute how much time has elapsed since capture (e.g., to expire effects during an offline period — see §14.5); converting that gap into tick-time units is the title’s responsibility.

#### 14.3.2 Infinite Effect Intent

Infinite effects have no expiry timer, which raises a cleanup concern: is an Infinite effect *intended to persist indefinitely* (e.g., an equipment passive) or was it *leaked* by a bug?

The serialization protocol addresses this through provenance tracking. `InstigatorGC` and `SourceAbility` are each optional, but every `ActiveEffectRecord` with `DurationPolicy: Infinite` MUST carry at least one of them. On restoration, implementations SHOULD validate that the instigator and/or source ability still exist. If neither reference resolves, the implementation SHOULD log a warning and MAY discard the effect.

Implementations MAY additionally treat an effect whose `EffectTags` contain `Gameplay.Effect.Persistent` as one that is *designed* to survive serialization boundaries. Effects without this tag MAY be stripped during save if the game design requires it (e.g., clearing temporary combat buffs on zone transition or session end). This is a game-design decision, not a spec mandate — the tag provides a declarative mechanism for expressing the intent.

#### 14.3.3 Periodic Execution State

For effects with `Period` settings (§9.3), the serialization record MUST capture where the effect is within its current period cycle, so that the phase of its executions is restored exactly:

``` typescript
struct PeriodicExecutionState {
  /** Tick time elapsed since the last periodic execution (or since application, before the first); 0 <= PeriodElapsed < Period */
  PeriodElapsed: number;

  /** Total number of periodic executions that have fired */
  ExecutionCount: integer;
}
```

On restoration:

1.  The period timer resumes from `PeriodElapsed`, counting toward the next execution at the configured `Period` interval. The next execution is therefore due `Period − PeriodElapsed` after the restore, exactly as it was at capture.

2.  The effect MUST NOT re-execute for the current period on load, and `ExecuteOnApplication` MUST NOT fire again. A periodic tick fires only when the resumed timer reaches the next period boundary; a tick due exactly at expiry fires before the effect is removed (§9.3).

3.  `ExecutionCount` is preserved for effects whose logic depends on how many times they have executed (e.g., escalating damage over time).

#### 14.3.4 Execution Policy State

The execution policy (§9.6) groups instances by their *instance key*: the pair (target GC, effect `Name`). Within one snapshot the target GC is fixed, so records with the same `EffectClass` share an instance key.

`InstanceCount`  
An optional compaction. A record with `InstanceCount: N` stands for `N` instances that are identical in every serialized field — same remaining duration, periodic state, level, provenance and captured values. Restoring it creates `N` instances; the first keeps the record’s `Handle` and the others receive new handles, so an instance that something outside the GC refers to by handle MUST be serialized as its own record. Absent means 1. `RunInSequence` and `RunInMerge` records MUST NOT use a value other than 1.

``` typescript
struct ExecutionPolicyState {
  /**
   * 0-based position of this instance in the RunInSequence queue of its instance key.
   * 0 is the running instance; higher values are waiting, in order.
   */
  QueueIndex: integer;
}
```

##### RunInParallel

Each concurrent instance is serialized as an independent `ActiveEffectRecord` with its own `Handle`, `RemainingDuration` and `PeriodicState`; identical instances MAY be compacted with `InstanceCount`. No `ExecutionPolicyState` is stored. On restore, all instances resume independently with their own timers.

##### RunInSequence

The GC keeps one queue per instance key. Queued instances that are waiting (not yet active) MUST also be serialized, one record each, and every record of the queue MUST carry an `ExecutionPolicyState`. Within one instance key the `QueueIndex` values MUST be `0 .. n−1` without gaps or duplicates.

The running instance (`QueueIndex: 0`) carries its own `RemainingDuration` and `PeriodicState`. Queued instances have their full duration remaining and no period progress (`PeriodElapsed: 0`, `ExecutionCount: 0`) — they have not started — and contribute no modifiers, tags or abilities until they start. On restore, the GC reconstructs the queue in ascending `QueueIndex`, whatever the order of the records in `ActiveEffects`: the running instance resumes with its saved timer state, and queued instances wait in order.

##### RunInMerge

A merged effect is a single logical instance regardless of how many times it was applied: exactly one record per instance key, carrying the merged remaining duration (the time until the latest-ending application expires). No `ExecutionPolicyState` is stored.

### 14.4 Restoration Protocol

Restoring a GC from a snapshot MUST follow this sequence:

1.  **Restore Attribute Base Values.** For each `SerializedAttributeSet`, set each attribute’s stored Base Value to the serialized `BaseValue`, verbatim. The value MUST NOT be clamped on load: bounds can depend on modifiers that are not restored yet, and a stored Base is only ever clamped by the Base Value write rule of §5.4. Do NOT recompute Current Values yet.

2.  **Re-apply Active Effects.** For each `ActiveEffectRecord`, reconstruct the `EffectSpec` from the stored `EffectClass` definition, `Level`, `SetByCallerMagnitudes`, and `CapturedAttributes`, and create `InstanceCount` instances of it on the GC using the restoration overrides (handle from `Handle`, duration from `RemainingDuration`, periodic state from `PeriodicState`, queue position from `ExecutionPolicyState`). Modifiers are added, Tags are granted and Abilities are granted exactly as for a normal application, but timers are initialized from the serialized state rather than from the effect’s configured values, and the application-time side effects listed below are suppressed.

3.  **Restore Granted Abilities.** Re-grant abilities that were not sourced from an active effect. Effect-granted abilities are restored automatically in step 2.

4.  **Regenerate runtime-generated effects.** Generate again, from their source, the effects that are never serialized (§14.2): the controller’s `OwnedTags`, the placement’s `StartupTags`, and the regions the GC’s anchor currently overlaps. No ability is active after a restore, so no `ActivationOwnedTags` effect is regenerated.

5.  **Recompute Current Values.** With all modifiers back in place, trigger a full attribute recalculation. The resulting Current Values SHOULD match the pre-save state.

6.  **Validate.** Implementations SHOULD compare the restored Current Values against any `CurrentValue` debug copies stored in the snapshot. Mismatches indicate a restoration error or a data definition change between save and load.

Restoration is not a new application. As for a prediction checkpoint (§13.8.3), restoring MUST NOT reapply Instant effects, re-consume costs, execute `ExecuteOnApplication` or the current period again, invoke gameplay callbacks, or emit cues: no burst cue is executed and no cue notification is sent for a restored effect. Once restoration completes, a client’s Cue Manager starts the looping cues whose (target GC, cue tag) key is active in the restored state (§12.4); burst cues are never replayed.

``` typescript
function RestoreGC(gc: GameplayController, snapshot: GCSnapshot): void {
  gc.BeginRestore();                           // suppress cues, callbacks and on-application execution

  // 1. Attributes — stored verbatim, no clamping; attr.CurrentValue is ignored
  for (const set of snapshot.AttributeSets) {
    const attrSet = gc.GetAttributeSet(set.Name);
    for (const attr of set.Attributes) {
      attrSet.RestoreBaseValue(attr.Name, attr.BaseValue);
    }
  }

  // 2. Serialized effects — a RunInSequence queue is rebuilt in QueueIndex order
  for (const record of InQueueOrder(snapshot.ActiveEffects)) {
    const spec = ReconstructEffectSpec(record);
    for (let i = 0; i < (record.InstanceCount ?? 1); i++) {
      gc.ApplyGameplayEffect(spec, {
        RestoredHandle: i === 0 ? record.Handle : NewHandle(),
        ResumeRemainingDuration: record.RemainingDuration,
        ResumePeriodicState: record.PeriodicState,
        ResumeExecutionPolicyState: record.ExecutionPolicyState
      });
    }
  }

  // 3. Non-effect-granted Abilities
  for (const grant of snapshot.GrantedAbilities) {
    gc.GrantAbility(grant.AbilityClass, grant.Level, grant.InputID);
  }

  // 4. Runtime-generated effects come from config, placement and region overlap, not the snapshot
  gc.RegenerateRuntimeGeneratedEffects();

  // 5. Recompute
  gc.RecalculateAllAttributes();

  gc.EndRestore();                             // looping cues are then started from the restored state
}
```

`InQueueOrder` yields the records in snapshot order, except that the records of one `RunInSequence` instance key are yielded in ascending `QueueIndex`.

### 14.5 Offline Duration Advancement

For single-player games where real time passes between save and load (e.g., mobile idle games), implementations MAY advance effect timers by the elapsed time before restoring the snapshot. Serialized durations are in tick-time units (§14.3.1), so the title MUST first convert the gap between `CaptureTimestamp` and the current clock reading into that unit; a turn-based title, whose tick time does not follow the wall clock, normally advances by zero.

``` typescript
struct MissedExecution {
  Record: ActiveEffectRecord;  // the instance whose periodic execution fell in the gap
  At: number;                  // tick time after capture at which it was due (0 < At <= elapsed)
}

/** `elapsed` is in tick-time units, already converted by the title. Run before RestoreGC. */
function AdvanceOfflineTime(snapshot: GCSnapshot, elapsed: number): MissedExecution[] {
  const missed: MissedExecution[] = [];
  if (elapsed <= 0) return missed;

  const survivors: ActiveEffectRecord[] = [];
  // Per RunInSequence instance key: the offset after capture at which the next queued instance starts
  const sequenceStart = new Map<string, number>();

  for (const record of InQueueOrder(snapshot.ActiveEffects)) {
    const sequenced = record.ExecutionPolicyState != null;
    const start = sequenced ? (sequenceStart.get(record.EffectClass) ?? 0) : 0;
    const step = elapsed - start;              // how long this instance ran during the gap
    const expires = record.DurationPolicy === "HasDuration" && record.RemainingDuration <= step;
    const ran = expires ? record.RemainingDuration : step;

    // Periodic executions due while it ran. One due exactly at expiry is included (§9.3).
    if (record.PeriodicState && ran > 0) {
      const period = PeriodOf(record);         // the definition's Period at record.Level
      const total = record.PeriodicState.PeriodElapsed + ran;
      const count = Math.floor(total / period);
      for (let n = 1; n <= count; n++) {
        missed.push({ Record: record, At: start + n * period - record.PeriodicState.PeriodElapsed });
      }
      record.PeriodicState.PeriodElapsed = total - count * period;   // stays below Period
    }

    if (expires) {
      // Expired during the gap: the record is dropped, and the next queued instance of a
      // sequence starts at that moment.
      if (sequenced) sequenceStart.set(record.EffectClass, start + record.RemainingDuration);
      continue;
    }
    // Instances queued behind a surviving instance never started: they advance by 0.
    if (sequenced) sequenceStart.set(record.EffectClass, elapsed);
    if (record.DurationPolicy === "HasDuration") record.RemainingDuration -= ran;
    survivors.push(record);
  }

  snapshot.ActiveEffects = RenumberQueues(survivors);   // dropped records shift QueueIndex
  // Chronological; equal times keep application (snapshot) order. An execution due at the
  // same time as an expiry precedes that expiry.
  return StableSortBy(missed, (m) => m.At);
}
```

A record with `InstanceCount: N` contributes each of its missed executions `N` times.

Whether to execute the missed periodic executions (batch-fire the ones that fell in the gap, including those of effects that expired during it) or to discard the returned list and only keep the advanced timers is a game-design decision. The spec does not mandate either behavior; implementations SHOULD document their choice. An implementation that executes them MUST do so in the returned order — chronological, periodic executions before an expiry due at the same time, ties in application order (§9.3) — and adds each one to the instance’s `ExecutionCount`; one that discards them leaves `ExecutionCount` unchanged.
