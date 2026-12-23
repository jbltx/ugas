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
