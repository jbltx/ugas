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

An ability’s `effects` list (§8.7) is a list of these tasks: each entry is `ApplyEffectToOwner` (`target: Self`, the default) or `ApplyEffectToTarget` (`target: Target`) with only its `effectClass`, so the defaults above hold for it, and an `ApplyEffectToTarget` entry takes the ability’s `target` as its affiliation (§8.7).

#### Target selection

`ApplyEffectToTarget` and `ApplyEffectToActorsInRadius` filter candidates with their `requireTags`, `excludeTags` and `affiliation` params, the §17.2 `SpatialFilter` fields `RequireTags`, `ExcludeTags` and `Affiliation`. `affiliation` is relative to the owning GC. Affiliation is the task’s `affiliation`, falling back to the ability’s `target` (§8.7); when neither is set it is `ExcludeSelf`. Which affiliations include the owner is §17.2: `Any`, `Allied` and `SelfOnly` do, so with no target named a nearest-candidate search (rule 2) under one of them can select the owner. An effect’s own `area.affiliation` (§17.3) does not fall back to the ability’s `target`. An ability that must only hit enemies says `affiliation: Hostile`; it does not test for an absolute tag such as `Team.Hostile`, which would be wrong the moment the ability is granted to the other team. Who is hostile to the owner follows from the `team` of each GC (§17.2).

A task that applies an effect makes one application to each GC it selects. When the effect declares an `area`, each is an area application (§17.3), made to that GC, so its anchor is the origin: the task says where, the effect says who around there. `ApplyEffectToOwner` and `ApplyEffectToTarget` then make one area application, and `ApplyEffectToActorsInRadius` makes one for each GC it selects, so a GC in reach of several of them is hit once by each. An author who wants one blast around the owner uses `ApplyEffectToOwner` with an effect that declares an `area`, or `ApplyEffectToActorsInRadius` with an effect that declares none.

`ApplyEffectToTarget` selects its single target by the first rule that applies:

1.  **Supplied target.** If the activation carries target data — from `TryActivateAbility` (§4.5), from the activation request (§13.7) or from a preceding `WaitTargetData` task — that target is the only candidate. It is selected when it passes the filter and is within range; otherwise no target is selected, and rule 2 does not apply. A supplied target that no longer exists, destroyed (§4.3) or replaced by a world load (§14.6), is not selected: nothing is applied and the sequence continues, as for a target that fails the filter; the attempt is not cancelled. This holds from the activation on. An activation that names a target that no longer exists is made like any other: with a `maxRange` it fails the Range check (§8.3), since such a target has no anchor (§17.3); with a `target` it fails the Target check (§8.3); with neither it commits, and its tasks select nothing.

2.  **Nearest candidate.** When the activation carries no target data, the target is the first result of `Nearest(ownerAnchor, 1, filter)` (§17.2) that lies within range.

Range is the task’s `maxRange`, falling back to the ability’s `maxRange` (§8.7); when neither is set or the value is `0`, range is unbounded. With an unbounded range no distance is measured: rule 1 selects a supplied target even when it or the owner has no anchor, and rule 2 selects the nearest candidate at any distance. With a range, a missing anchor on either side is out of range (§17.3). Rule 2 is a spatial query, so an owner without an anchor selects nobody. When two candidates are equally near, the one created first is selected (the §17.2 tie-break). Because rule 2 is a deterministic §17.2 query, an ability authored with `ApplyEffectToTarget` behaves the same on a runtime that has no targeting presentation at all.
