## 9. Gameplay Effects

### 9.1 Effect Structure

A Gameplay Effect defines a modification to an Actor’s state. Effects are data-only definitions that SHOULD NOT be subclassed.

``` typescript
struct GameplayEffect {
  /** Unique identifier */
  Name: string;

  /** Duration behavior */
  DurationPolicy: DurationPolicy;

  /** Duration value (if applicable) */
  Duration?: MagnitudeDefinition;

  /** Periodic execution settings */
  Period?: PeriodicSettings;

  /** Attribute modifications */
  Modifiers: Modifier[];

  /** Complex calculations */
  Executions: ExecutionCalculation[];

  /**
   * Tags that describe the effect itself. They are never granted to the
   * target; they let rules and tooling classify effects (see below).
   */
  EffectTags: Tag[];

  /** Tags granted to the target while active. Not permitted on an Instant effect. */
  GrantedTags: Tag[];

  /** Application fails unless the target has ALL of these tags when it is applied */
  ApplicationRequiredTags: Tag[];

  /** Application fails if the target has ANY of these tags when it is applied (immunity) */
  ApplicationBlockedTags: Tag[];

  /** Abilities granted while active */
  GrantedAbilities: AbilityGrant[];

  /** Execution policy for multiple instances */
  ExecutionPolicy: ExecutionPolicy;

  /** Optional cap on concurrent instances on one target (§9.6). Absent = unbounded. */
  MaxInstances?: integer;

  /**
   * Override conflict resolution priority.
   * When multiple active effects apply an Override modifier to the same
   * Attribute, the effect with the highest Priority value wins.
   * On equal Priority, last-applied wins (LIFO).
   * Defaults to 0. Negative values are valid.
   */
  Priority: integer;

  /** Gameplay cue tags */
  GameplayCues: Tag[];
}
```

#### Application (normative)

Applying an effect to a target GC either succeeds and returns a valid handle, or fails, returns the invalid handle and changes nothing — no modifier, tag, ability grant, cue or event. An application MUST fail when any of the following holds, tested in this order against the target at the moment of application:

1.  the target does not have all tags in `ApplicationRequiredTags`;

2.  the target has any tag in `ApplicationBlockedTags`;

3.  a magnitude cannot be evaluated (§9.4.2: a missing `SetByCaller` key, an unknown Attribute);

4.  the effect is already at its `MaxInstances` on that target (§9.6).

Tag tests use `MatchesTag` (§7.3). Both tag lists are **application-time** tests only. They are not re-evaluated while the effect is active: an effect that was applied stays applied when the target later loses a required tag or gains a blocked one. Removing an effect in reaction to a tag change is done by whatever applied it — a region on exit (§17.4), an ability’s cleanup task (§10.7), or title logic.

#### Effect-level tags

`EffectTags` describe the effect; `GrantedTags` change the target. The two never mix: an entry in `EffectTags` is not added to the target’s tag container. This specification reserves two effect-level tags, and they are only ever read from `EffectTags`:

- `Gameplay.Effect.AuthoritativeOnly` — the effect is never applied speculatively by a predicting client (§13.7).

- `Gameplay.Effect.Persistent` — the effect is kept by the persistence filters of §14.3.2.

Titles MAY define further effect-level tags for their own classification (a damage type, a dispel category).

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

A durational effect that declares a `Period` (§9.3) is the exception to "Base Value unchanged": its `Add`, `AddPost` and `Override` modifiers are not held as Current-Value modifiers. Each periodic execution writes them to the Base Value like an Instant effect, and those writes do **not** revert when the effect ends. Its `Multiply` modifiers, if any, are never executed: they stay ordinary Current-Value modifiers for as long as the effect is active (§5.2). This is what makes a damage-over-time effect deal damage rather than lend it.

> [!NOTE]
> `HasDuration` timers and periodic intervals (§9.3) advance in the runtime’s **tick time** — the elapsed amount passed to each update — not in any built-in notion of "turn." A **turn- or phase-based title** (a card battler, a tactics grid) represents each turn as a discrete advance: it ticks the system by one fixed turn-step at end-of-turn — so a status authored to last `N` expires after `N` turn-steps — and it does **not** **also** advance those same effects with per-frame time, which would age turn-scoped statuses mid-turn. In other words the **unit** of a duration is whatever unit the title advances the runtime by: real-time titles pass seconds; turn-based titles pass one step per turn. This keeps the effect model usable for both without a separate "turns" concept, but the title MUST drive a single, consistent clock.

### 9.3 Periodic Execution

Effects with duration (HasDuration or Infinite) MAY execute periodically:

``` typescript
struct PeriodicSettings {
  /** Time between executions */
  Period: float;

  /** Execute immediately on application? */
  ExecuteOnApplication: boolean;
}
```

Periodic effects behave like repeated Instant effects within a duration container. A periodic effect’s `Add`, `AddPost` and `Override` modifiers are not Current-Value modifiers: each execution writes them to the Base Value (§5.2), and those writes are permanent.

#### Timing (normative)

Let $`t_0`$ be the time the instance became active, $`P`$ its period and $`D`$ its duration.

1.  **Schedule.** Execution $`n`$ ($`n = 1, 2, \dots`$) is due at exactly $`t_0 + n \times P`$. The schedule is computed from the activation time, not by accumulating frame deltas, so the number of executions does not depend on the update step. `ExecuteOnApplication: true` adds one execution at $`t_0`$.

2.  **Tick at expiry.** An execution due at the instant the effect expires fires **before** the effect is removed. A `HasDuration` effect therefore executes $`\lfloor D / P \rfloor`$ times, plus one with `ExecuteOnApplication`. `GE_Poison` below executes 10 times, at t = 1 … 10, for 50 damage.

3.  **Catch-up.** An update that advances time past several due executions performs each of them; none is dropped or merged.

4.  **Order.** Due executions and expiries are processed in ascending order of due time. At the same due time, every periodic execution precedes every expiry, and within each group effects are processed in the order they were applied to the target. An effect application made at that same instant is processed before both: a re-application landing exactly on a `RunInMerge` instance’s end extends it, and an Instant write landing exactly on a buff’s expiry is still made under the buff. A runtime MUST produce the same result for one update of 1.0 as for ten updates of 0.1.

5.  **Operations.** An execution applies `Add`, `AddPost` and `Override` modifiers to the Base Value; `Multiply` modifiers of a periodic effect are not applied on executions and remain Current-Value modifiers while the effect is active (§5.2).

6.  **Removal.** An explicit removal at the same instant as a due execution or expiry is processed after applications and before executions: an effect removed at an instant does not execute at it.

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.12/schemas/gameplay_effect.json
Name: "GE_Poison"
DurationPolicy: HasDuration
Duration:
  Type: ScalableFloat
  Value: 10.0
Period:
  Period: 1.0
  ExecuteOnApplication: false
Modifiers:
  - Attribute: "Health"
    Operation: Add
    Magnitude:
      Type: ScalableFloat
      Value: -5.0  # 5 damage per second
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
| `Multiply` | Channel-aggregated bonus | Step 4 | Signed bonus: `+0.25` = +25%, `−0.25` = −25%. Modifiers in the same `Channel` add their bonuses; channel effective factors multiply across channels. See §5.3 Channel Aggregation. |
| `Override` | Replace value | Step 6 | Absolute replacement value |

> *Note:* There is no `Divide` operation. A 50% reduction is expressed as `Multiply` with magnitude `−0.5` (i.e., a −50% penalty). This eliminates the divide-by-zero edge case.

``` typescript
struct Modifier {
  /** Target attribute */
  Attribute: AttributeReference;

  /**
   * Modification operation.
   * - Add:      Pre-multiply flat additive (pipeline step 2)
   * - Multiply: Signed bonus, channel-aggregated as (1 + Σm) (pipeline step 4)
   * - AddPost:  Post-multiply flat additive (pipeline step 5; very rare)
   * - Override: Replace the computed value entirely (pipeline step 6)
   */
  Operation: ModifierOperation;

  /** Magnitude calculation */
  Magnitude: MagnitudeDefinition;

  /**
   * Optional aggregation channel name for `Multiply` modifiers.
   *
   * Semantics (see §5.3 Channel Aggregation for the full formula):
   * - Modifiers with the SAME Channel add their bonuses together before
   *   the channel's effective factor (1 + sum) is computed.
   * - Modifiers in DIFFERENT Channels produce independent factors that
   *   multiply against each other.
   * - A modifier with no Channel is in its own implicit singleton channel,
   *   contributing independently.
   *
   * Example — two gear bonuses and one legendary power:
   *   GE_FireDmg:    Multiply +0.20 Channel:"DamageBonuses"
   *   GE_EliteDmg:   Multiply +0.15 Channel:"DamageBonuses"
   *   GE_Legendary:  Multiply +0.50 Channel:"LegendaryPowers"
   *   → effective factor = (1 + 0.20 + 0.15) × (1 + 0.50) = 1.35 × 1.50 = 2.025
   *   vs. naive stacking: 1.20 × 1.15 × 1.50 = 2.07  (higher, causes power creep)
   *
   * Ignored on `Add`, `AddPost`, and `Override` modifiers.
   */
  Channel?: string;
}
```

#### 9.4.2 Magnitude Calculation Types

ScalableFloat  
Static value, curve lookup, or both.

``` yaml
Magnitude:
  Type: ScalableFloat
  Value: 25.0                 # Static value
  Curve: "DamageCurve"        # Optional curve lookup
  CurveInput: "Level"         # Curve x-axis (default: Level)
```

The result is `Value` when only `Value` is present, `Curve(x)` when only `Curve` is present, and `Value × Curve(x)` when both are. `x` is selected by `CurveInput`; `Level` — the `EffectSpec.Level` of the application (§9.9) — is the default and the only input this specification defines. A curve is a named table of `(x, y)` keys provided by the engine or title (§15.5). It MUST be evaluated by linear interpolation between the two neighbouring keys, and clamped to the first or last key’s `y` outside the table’s range. A reference to a curve the runtime cannot resolve fails the application.

AttributeBased  
Derived from another attribute.

``` yaml
Magnitude:
  Type: AttributeBased
  BackingAttribute: "Strength"
  Source: Target              # Source | Target
  Coefficient: 1.5
  PreMultiplyAdditive: 0.0
  PostMultiplyAdditive: 10.0
  Snapshot: false             # Optional; default false (live)
  # Result = (AttributeValue + PreAdd) * Coefficient + PostAdd
```

`AttributeValue` is the backing Attribute’s Current Value. `Source` selects the GC it is read from: `Source` (the default) is the instigator, `Target` is the GC the effect is applied to. When the effect has no instigator (a region-applied effect, §17.4), `Source` reads from the target.

When the value is read depends on how the magnitude is used:

- On an `Instant` effect, and on each periodic execution, the magnitude is evaluated at that execution.

- On a durational, non-periodic modifier the magnitude is **live** by default: it is re-evaluated whenever the backing Attribute’s Current Value changes, and the modified Attribute recalculates. This is how a derived Attribute follows its source (§6.4). If the source GC is destroyed, the last value is kept.

- `Snapshot: true` evaluates the magnitude once, when the effect is applied, and keeps it for the effect’s lifetime. The captured value is part of the effect’s persisted state (§14.3).

A live magnitude creates a dependency from the modified Attribute to the backing Attribute. These dependencies, together with attribute-referenced bounds (§5.4), MUST NOT form a cycle.

An effect’s `Duration` and `Area.Radius` are evaluated once, at application, whatever their type.

CustomCalculation  
Custom Modifier Magnitude Calculator (MMC).

``` yaml
Magnitude:
  Type: CustomCalculation
  CalculatorClass: "MMC_CriticalDamage"
```

SetByCaller  
Runtime-provided value via EffectSpec. If the spec carries no magnitude for `DataTag` when the effect is applied, the application fails (§9.1); a missing key is never read as `0`.

``` yaml
Magnitude:
  Type: SetByCaller
  DataTag: "Damage.Base"      # Lookup key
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
   * the activation that triggers this calculation MUST abort prediction
   * and fall back to server authority (§13.8.2) for the random outcome.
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
```

*Capture vs Snapshot Semantics*

- `OnApplication`: Attribute value is captured when Effect is first applied

- `OnExecution`: Attribute value is captured each time Effect executes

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

*Randomness in Execution Calculations (Normative)*

Execution Calculations frequently make randomized decisions — a critical-hit roll, a random damage spread, a proc chance. Because the same calculation runs on a predicting client (§13.4) and on the authoritative server, naive randomness drawn from an ambient global (e.g. a bare `RandomFloat()`) will diverge: at `CriticalChance = 0.5` the client mispredicts the crit roughly half the time, forcing a visible rollback (§13.5) on every disagreement. The following rules make randomness in Execution Calculations deterministic and reproducible across client and server.

1.  **Seeded, deterministic stream.** Any randomness consumed during a **predicted** Execution Calculation MUST be drawn from the deterministic RNG stream exposed as `context.RNG`. That stream MUST be seeded from the activation’s `PredictionKey.Seed` (§13.8.1) and advanced deterministically, so that the predicting client and the authoritative server, starting from the same server-coordinated seed, produce identical results and no rollback is caused by RNG drift alone.

2.  **No ambient randomness.** Implementations MUST NOT consume gameplay-affecting randomness during prediction from any source other than `context.RNG` (this mirrors the prohibition in §13.8.1). A bare `RandomFloat()`-style global, a thread-local PRNG, wall-clock time, or any other non-seeded source MUST NOT be used for a roll that influences gameplay state.

3.  **Stream positioning (reproducibility).** One runtime-owned stream belongs to each activation Sub. All calculations/effects caused by that activation share its cursor; creating a fresh stream for every `Execute()` is forbidden. Effects retain the stream if they outlive their originating ability. Schedule draws by simulation step, effect application order (or stable handle order for simultaneous periodic ticks), calculation declaration order, and §17.2 target order. Async callback arrival order MUST NOT determine draw order. Snapshot the stream state and raw-draw count; restore them before replay, without allocating a new seed or Sub. The runtime releases a stream only after its last consumer finishes and no retained checkpoint needs it.

4.  **Non-predictable opt-out (escape hatch).** An Execution Calculation that genuinely requires non-reproducible or server-only randomness — for example, a roll that MUST NOT be inferable client-side, or one seeded from a source the client cannot reproduce — MUST declare itself non-predictable by setting `Predictable = false` (equivalently, carrying a `RequiresServerAuthority` marker). When such a calculation participates in an activation, that activation MUST abort prediction and fall back to awaiting server authority for the random outcome, exactly as in the prediction-window fallback of §13.8.2; the authoritative result then replicates normally. Known non-predictable dependencies MUST be checked before speculative commit. A dependency discovered later unwinds speculation using §13.8.5 and preserves the original authoritative request; it MUST NOT lose or duplicate that input.

5.  **Single-player / non-networked.** The same `context.RNG` path is used when there is no server: the stream is seeded from a local source (e.g. a per-session or per-activation seed) instead of `PredictionKey.Seed`. No `RandomFloat()`-style ambient global is permitted for gameplay-affecting rolls even offline, so that calculation behavior is identical in shape across networked and standalone play and remains reproducible for replays and tests.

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

All state/seed arithmetic below wraps modulo 2^64; output arithmetic wraps modulo 2^32. Shifts are unsigned logical shifts. The server group Seed initializes state; Sub selects `increment = (Sub << 1) | 1`. Initialize state to zero, step once, add Seed modulo 2^64, and step again. Initialization’s two steps do not count as gameplay draws. Sub ranges from 0 through 65534; the reserved NONE value is not a stream selector. Encode 64-bit values as unsigned decimal strings in JSON (never lossy JSON numbers); a binary encoding uses eight little-endian bytes. Stream state consists of profile, state, increment, and raw-draw count.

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

With Seed 42 and Sub 54, the first six raw words are `a15c02b7`, `7b47f409`, `ba1d3330`, `83d2f293`, `bfa4784b`, `cbed606e` (hexadecimal). The fixtures in `conformance/behavior/` include these words, float/integer conversion, rejected integer candidates, and checkpoint restoration. Standalone play uses the same interface with an injected local seed/cursor. Matching random draws does not guarantee matching damage if captured attributes differ; ordinary authoritative reconciliation still applies.

### 9.6 Execution Policies

Execution Policies define how multiple instances of the same Effect interact. This model replaces traditional "stacking" concepts with clearer behavioral semantics.

| Policy | Behavior |
|----|----|
| `RunInParallel` (default) | Every application is its own instance; all run simultaneously and their modifiers all contribute |
| `RunInSequence` | Instances queue; one runs at a time, the next starts when it ends |
| `RunInMerge` | One logical instance; a new application extends it |

#### Instances (normative)

1.  **Instance key.** The policy groups instances by **(target GC, effect `Name`)**. The instigator is not part of the key: two casters applying the same effect to one target interact under that effect’s policy exactly as one caster applying it twice would. Different effects never interact through a policy, even when they grant the same tag.

2.  **Instance count.** `InstanceCount` is the number of instances currently held under a key — running and queued. It is the one name this specification uses for that number: there are no "stacks". Each instance has its own handle, and `RemoveActiveGameplayEffect(handle)` removes exactly that instance.

3.  **Cap.** `MaxInstances` (integer ≥ 1) bounds `InstanceCount`. When a key is at its cap, a further application under `RunInParallel` or `RunInSequence` fails and returns the invalid handle (§9.1). `MaxInstances` has no effect under `RunInMerge`, which never holds more than one instance. An effect without `MaxInstances` is unbounded.

4.  **Instant effects** are never active, so they hold no instance and ignore the policy.

#### RunInParallel

Each application creates an independent instance with its own duration, period schedule, level, `SetByCaller` magnitudes and context. With N instances active the effect’s modifiers are present N times in the pipeline (§5.3) and its granted tags are held N times (§7.2).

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

A queued instance is inert: it contributes no modifiers, grants no tags, executes no periods, and its duration does not run down. Its duration, period schedule and `ExecuteOnApplication` execution start when it becomes the running instance. Instances run in the order they were applied.

*Chaining mechanism:* The GC owns the queue for each `RunInSequence` instance key. When the active instance’s duration expires (or it is manually removed), the GC automatically dequeues and begins the next instance, resetting the duration timer. Ability authors do not manage this transition; applying the same effect class while one is already active is sufficient to enqueue. The `OnEffectApplied` / `OnEffectRemoved` delegates fire for each instance individually, so callers can observe the moment one stun ends and the next begins.

#### RunInMerge

Multiple applications merge into a single logical instance. Applying the effect while an instance exists under the key does not create a second one. Instead, on the existing instance:

- the end time becomes `max(current end, now + new duration)` — the instance spans from the earliest start to the latest end, and a shorter re-application never shortens it (an `Infinite` instance stays infinite);

- `Level`, `SetByCaller` magnitudes and the `EffectContext` are replaced by those of the latest application, and magnitudes are re-evaluated from them;

- the periodic schedule is **not** reset, and `ExecuteOnApplication` does not fire again;

- modifiers and granted tags stay present once; no tag event or cue fires for the merge.

The application returns the handle of the existing instance.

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

Effects MAY grant Tags while active. "While active" is literal: only a `HasDuration` or `Infinite` effect can grant tags. An `Instant` effect is never active (§9.2), so `GrantedTags` on an `Instant` effect is invalid and the schema rejects it. A state that should last is granted by a durational effect and ended by removing that effect.

Every tag a GC owns is held by an active effect. The declarative shortcuts elsewhere in this specification are all defined as a runtime-generated `Infinite` effect, so this remains true for them:

| Shortcut | Generated effect |
|----|----|
| Ability `ActivationOwnedTags` (§8.1) | Applied at Commit, removed when the ability ends. |
| Controller `OwnedTags` (§4.3) | Applied at initialisation, held for the GC’s lifetime. |
| Scene placement `StartupTags` (§18.2) | Applied when the placement is instantiated, held for the instance’s lifetime. |
| Region `GrantedTags` (§17.4) | Applied on entry, removed on exit. |

Generated effects have no authored definition, are never serialized (§14) and are re-created from the configuration, placement or region that declares them.

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.12/schemas/gameplay_effect.json
Name: "GE_Burning"
DurationPolicy: HasDuration
Duration:
  Type: ScalableFloat
  Value: 5.0
Period:
  Period: 1.0
GrantedTags:
  - "State.Debuff.Burning"
  - "State.Element.Fire"
Modifiers:
  - Attribute: "Health"
    Operation: Add
    Magnitude:
      Type: ScalableFloat
      Value: -10.0  # 10 damage per period, written to the Base Value (§9.3)
```

The `Period` is what makes this a damage-over-time effect. Without it the `-10` would be a temporary Current-Value modifier (§9.2) and the Health would return when the effect expired.

When the Effect is applied: 1. `AddTag` is called for each Granted Tag — grant counts increment 2. `OnTagChanged` is dispatched *only* for tags (the granted tag or an ancestor) whose `AllTagCounts` entry transitions `0 → 1` (§7.2) 3. Gameplay Cues are triggered only on that same `0 → 1` transition

When the Effect is removed (duration expires or manual removal): 1. `RemoveTag` is called for each Granted Tag — grant counts decrement 2. `OnTagChanged` is dispatched *only* for tags whose `AllTagCounts` entry transitions `1 → 0` 3. Looping Gameplay Cues are stopped only on that same `1 → 0` transition

*Consequence for concurrent Effects:* if two Effects both grant `State.Debuff.Burning`, the tag’s count reaches 2. Removing the first Effect decrements to 1 — no event, no Cue change, the character remains visually on fire. Only removing the second Effect decrements to 0, dispatches `OnTagChanged`, and stops the looping Cue. This is the correct behaviour and falls out automatically from ref-counting.

### 9.8 Ability Grants

Effects MAY grant Abilities while active:

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.12/schemas/gameplay_effect.json
Name: "GE_FireSword_Equipped"
DurationPolicy: Infinite
GrantedAbilities:
  - AbilityClass: "GA_FlameStrike"
    Level: 1
    InputID: "Ability.Weapon.Special"
    RemoveOnEffectRemoval: true
```

This pattern enables equipment-based abilities where unequipping the item removes the Effect and consequently the granted Ability.

### 9.9 EffectSpec and EffectContext

#### EffectSpec Structure

``` typescript
struct EffectSpec {
  /** Reference to effect definition */
  EffectClass: GameplayEffectClass;

  /** Level for magnitude calculations */
  Level: number;

  /** Application context */
  Context: EffectContextHandle;

  /** SetByCaller magnitude overrides */
  SetByCallerMagnitudes: Map<string, float>;

  /** Duration override (if any) */
  DurationOverride?: float;

  /** Period override (if any) */
  PeriodOverride?: float;
}
```

#### EffectContext Structure

``` typescript
struct EffectContext {
  /** GC that created this effect */
  InstigatorGC: GameplayController;

  /** Actor that caused this effect */
  EffectCauser: Actor;

  /** Ability that applied this effect (if any) */
  SourceAbility?: GameplayAbility;

  /** Object that was the origin (projectile, etc.) */
  SourceObject?: Object;

  /** Hit result for physics-based effects */
  HitResult?: HitResult;

  /** World location for positional effects */
  WorldOrigin?: Vector3;

  /**
   * Deterministic, seeded RNG for any randomness consumed by an Execution
   * Calculation (§9.5). During prediction this stream is seeded from
   * `PredictionKey.Seed` (§13.8.1) and positioned per the activation Sub and its shared raw-draw cursor
   * (§9.5.1) so client and server agree; offline it is seeded from a local
   * source. Gameplay-affecting rolls MUST use this rather than an ambient
   * global. See "Randomness in Execution Calculations" in §9.5.
   */
  RNG: DeterministicRNG;
}
```

#### Handle Patterns

Handles provide lightweight references to specs and active effects:

``` typescript
struct EffectSpecHandle {
  /** Shared reference to the spec; the handle is cheap to copy. */
  Spec: EffectSpec;
}

struct ActiveEffectHandle {
  /** Opaque identifier, unique within the target GC. 0 is the invalid handle. */
  Handle: number;
  /** False when the application failed (the handle is invalid). */
  WasApplied: boolean;
}
```

### 9.10 Schema Definition

The normative Gameplay Effect schema is `schemas/gameplay_effect.json` (YAML twin `schemas/gameplay_effect.yaml`), reproduced in Appendix B (Complete Schema Reference). This chapter does not keep a second copy: the published schema is the single definition of the field names, types, defaults and conditional requirements.
