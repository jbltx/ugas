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
$schema: https://ugas.jbltx.com/v1.0.0-draft.12/schemas/gameplay_effect.json
Name: "GE_FireDamage"
DurationPolicy: Instant
Modifiers:
  - Attribute: "Health"
    Operation: Add
    Magnitude:
      Type: ScalableFloat
      Value: -25.0
GameplayCues:
  - "GameplayCue.Impact.Fire"
```

When the Effect is applied: 1. Server applies the Effect and modifies attributes 2. `GameplayCue.Impact.Fire` tag is communicated to clients 3. Clients' Cue Managers instantiate the fire impact VFX/SFX

### 12.3 Cue Types

*Burst Cues* (Fire-and-Forget) : Triggered once, play to completion, clean themselves up.

``` typescript
class GC_Impact_Fire extends GameplayCueBurst {
  OnExecute(context: CueContext): void {
    SpawnParticleSystem("PS_FireImpact", context.HitLocation);
    PlaySound("SFX_FireImpact", context.HitLocation);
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

  OnRemove(): void {
    this.ParticleComponent.Destroy();
    StopLoopingSound("SFX_BurningLoop");
  }
}
```

### 12.4 Cue Manager

The Cue Manager is a client-side system responsible for:

1.  Receiving cue trigger notifications

2.  Matching tags to Cue implementations

3.  Instantiating and managing Cue resources

4.  Pooling frequently-used Cues for performance

A looping cue is identified by the pair (target GC, cue tag), not by the handle of the effect that triggered it. Cue tags follow the reference-counting rule of §9.7: the runtime counts, per GC, the active effects that carry a given cue tag, sends `Add` only when that count goes `0 → 1` and `Remove` only when it goes `1 → 0`. Two effects that carry the same looping cue on the same target therefore share one cue instance, which stops when the last of them is removed. A burst cue (`Execute`) has no lifetime and is not tracked.

``` typescript
class GameplayCueManager {
  private CueRegistry: Map<Tag, GameplayCueClass>;
  /** One looping cue per (target GC, cue tag) */
  private ActiveLoopingCues: Map<[GCIdentity, Tag], GameplayCue>;

  HandleCueNotify(tag: Tag, context: CueContext, type: CueNotifyType): void {
    const cueClass = this.CueRegistry.get(tag);
    if (!cueClass) return;
    const key = [context.Target, tag];

    switch (type) {
      case Execute:
        const burstCue = this.InstantiateCue(cueClass);
        burstCue.OnExecute(context);
        break;

      case Add:                                   // cue tag count on the target went 0 → 1
        if (this.ActiveLoopingCues.has(key)) break; // already looping: a repeated Add is a no-op
        const loopingCue = this.InstantiateCue(cueClass);
        loopingCue.OnAdd(context);
        this.ActiveLoopingCues.set(key, loopingCue);
        break;

      case Remove:                                // cue tag count on the target went 1 → 0
        const activeCue = this.ActiveLoopingCues.get(key);
        if (!activeCue) break;                    // a repeated Remove is a no-op
        activeCue.OnRemove();
        this.ActiveLoopingCues.delete(key);
        break;
    }
  }
}
```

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
