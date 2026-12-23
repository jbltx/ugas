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
