# Simulation Config Format

The simulator (`scripts/simulate.py`) takes a YAML file describing the starting state of
one Gameplay Controller's attributes and a timeline of effect applications, and reports
how the attributes evolve. It is a model of the core rules — the modifier pipeline
(§5.3), Base Value writes and clamping (§5.2, §5.4), duration policies and periodic
execution (§9.2, §9.3), execution policies (§9.6), tag grants (§7.2, §9.7) and the
application-time tag tests (§9.1) — not of abilities, targeting or engine seams.

## Config Schema

```yaml
# Initial Base Values: attribute name -> number.
attributes:
  Health: 100.0
  MaxHealth: 100.0
  Armor: 20.0

# Clamping rules (optional). A bound is a number or the name of another attribute.
clamping:
  Health:
    min: 0
    max: MaxHealth

# Effects, in the order they are applied when several share an `apply_at`.
effects:
  - name: PoisonDOT
    apply_at: 0.0                # when the effect is applied (default 0)
    duration_policy: HasDuration # required: Instant | HasDuration | Infinite
    duration: 10.0               # required for HasDuration
    period: 1.0                  # optional: makes the effect periodic
    execute_on_application: false
    execution_policy: RunInParallel   # RunInParallel | RunInSequence | RunInMerge
    granted_tags: [State.Debuff.Poisoned]
    modifiers:
      - attribute: Health
        operation: Add
        value: -5.0              # written to the Base Value on each execution

  - name: ArmorBuff
    apply_at: 0.0
    duration_policy: HasDuration
    duration: 15.0
    modifiers:
      - attribute: Armor
        operation: Multiply
        value: 1.5               # a factor: +50%
        channel: Buffs           # optional; omit for an isolated singleton channel

  - name: BigHit
    apply_at: 5.0
    duration_policy: Instant
    modifiers:
      - attribute: Health
        operation: Add
        value: -40.0

# Optional; both can also be given as CLI flags.
simulation:
  duration: 20.0     # how far to simulate (default 20)
  timestep: 0.1      # spacing of the sampled rows (default 0.1)
```

With this config Health reads 35 at `t = 5` — four poison executions leave 80, the hit
applied at `t = 5` is processed before the execution due at that instant (40), then the
fifth execution lands — and 10 from `t = 10` on, after all ten executions. Armor reads
30 until `t = 15` and 20 afterwards.

### Effect keys

| Key | Required | Meaning |
|---|---|---|
| `name` | yes | The effect's name. Instances are grouped by it (§9.6 instance key). |
| `duration_policy` | yes | `Instant`, `HasDuration` or `Infinite`. Never defaulted. |
| `duration` | for `HasDuration` | Lifetime, `>= 0`. Never defaulted. Unused on the other policies, but still has to be a number if present. |
| `apply_at` | no (0) | When the effect is applied. `null`: never by the timeline, the entry only defines an effect an `expiration_effects` list names. |
| `period` | no | Time between executions, `> 0`. Not allowed on `Instant`. |
| `execute_on_application` | no (`false`) | Adds one execution at the moment the instance starts. Must be a real boolean. |
| `modifiers` | no | List of `attribute`, `operation`, `value`, optional `channel`. |
| `execution_policy` | no (`RunInParallel`) | How applications of the same `name` interact (§9.6). |
| `max_instances` | no (unbounded) | Integer `>= 1`: cap on running plus queued instances of this `name`. |
| `overflow_policy` | no (`Reject`) | What an application at `max_instances` does (§9.6): `Reject`, `RefreshDuration` or `ReplaceOldest`. Needs `max_instances`. |
| `granted_tags` | no | Tags held while an instance is active. Not allowed on `Instant` (§9.7). |
| `priority` | no (0) | Integer. Decides between competing `Override` modifiers (§5.3). |
| `application_required_tags` | no | The application fails unless every tag is held (§9.1). |
| `application_blocked_tags` | no | The application fails if any tag is held (§9.1). |
| `effect_tags` | no | Tags that describe the effect (§9.1). Never granted; read only to match `remove_effects_with_tags`. |
| `remove_effects_with_tags` | no | Each successful application removes the instances of other effects whose `granted_tags` or `effect_tags` match one of these tags or a descendant (§9.1). |
| `expiration_effects` | no | Names of effects applied to the target, in order, when an instance of this one expires, not when it is removed (§9.2). Only on `HasDuration`. Each name is the first entry of `effects` with that `name`, applied as written there at the expired instance's level; a name no entry has is a config error. |
| `remove_at` | no | When the instance this application refers to is removed explicitly. Not allowed on `Instant`; must not precede `apply_at`. |
| `granted_abilities` | no | Abilities a running instance grants (§9.8): a list of `{ability, level, input}`, `level` 1 when absent, `input` optional. One grant per entry, in order, made when the instance starts and removed when it ends; a merge or a waiting instance makes none. Not allowed on `Instant`. The CLI does not print grants; `run_trace` records them on each event. |

Every key is lowercase snake_case and the modifier magnitude key is `value`. The full
`GameplayEffect` schema and the genre packs use camelCase (`durationPolicy`,
`grantedTags`, `magnitude`) and a magnitude *object*; copying one in is an error with a
hint naming the difference. Fields of the full schema that this format does not model
(`executions`, `effectTags`, `gameplayCues`, `area`) are reported as
unsupported rather than as typos.

## Operations

- **Add** — flat, applied before the multiply step.
- **Multiply** — a factor, aggregated per `channel` as `1 + Σ (value − 1)`: `1.5` is
  +50%, `0.5` is −50%. Modifiers sharing a channel add what each changes; distinct
  channels multiply; a modifier with no channel is its own singleton.
- **AddPost** — flat, applied after the multiply step.
- **Override** — replaces the computed value. When several are active the one from the
  effect with the highest `priority` wins; among equal priorities the most recently
  applied wins.

`operation` is required and matched case-sensitively. There is no `Divide`.

What an operation does depends on the kind of effect:

- A **non-periodic `HasDuration` / `Infinite`** effect holds its modifiers as temporary
  Current-Value modifiers. They go away when the instance ends; the Base Value never
  changes. A −10 `Add` on such an effect is a debuff that returns, not damage.
- An **`Instant`** effect writes each modifier to the Base Value, in authored order:
  `Add` and `AddPost` add, `Override` sets, `Multiply` multiplies by `value` (so `1` is
  the identity and `0.5` halves). Channel grouping does not apply to a Base Value
  write: two `1.5` Multiply modifiers in one Instant effect give ×2.25, not the ×2.0
  the same two give as duration modifiers sharing a channel.
- A **periodic** effect (`period` set) writes its `Add`, `AddPost` and `Override`
  modifiers to the Base Value on each execution, and those writes stay when it ends.
  Its `Multiply` modifiers are never written to the base — that would compound every
  execution — and are held as Current-Value modifiers for the instance's lifetime.

## Timing

Time is event-driven. Every application, execution, removal and expiry is an event at
an absolute time, and `timestep` only chooses the instants at which rows are sampled —
the same config gives the same numbers at any timestep, and whatever order the
`effects` list is in for entries with different `apply_at`.

- **Execution `n`** of an instance fires at exactly `start + n × period`
  (`n = 1, 2, …`), where `start` is the time the instance became active — its
  `apply_at`, or for a queued `RunInSequence` instance the moment its turn came.
  `execute_on_application: true` adds one execution at `start`. The schedule is
  computed, not accumulated: a period of `1/60` over a duration of 1 executes exactly
  60 times.
- **An execution due at expiry fires.** A `HasDuration` effect executes
  `floor(duration / period)` times, plus one with `execute_on_application`: 10 s with a
  1 s period is 10 executions, at `t = 1 … 10`.
- **Time resolution (§9.3 rule 7).** Two due times are the same instant when they differ
  by at most `5e-11`, or by `1e-12` of their magnitude if that is larger. An execution
  due at its own effect's expiry is put on exactly the expiry time, so a period of `0.1`
  over a duration of `0.3` executes three times. A period too short to advance the
  schedule at that resolution is a config error.
- **Events at one instant** run in a fixed order:
  1. applications, in config order;
  2. explicit removals (`remove_at`), in config order;
  3. periodic executions, in the order their instances started;
  4. expiries, in the same order, each followed by the applications of its
     `expiration_effects` (after a `RunInSequence` successor has started).

  So an Instant write landing exactly on a buff's expiry is still made under the buff,
  a re-application landing exactly on a `RunInMerge` instance's end extends it, and an
  instance removed at an instant performs none of the scheduled executions due at it.
  An execution on application is part of the application, so an effect applied and
  removed at one instant has executed once. Steps 1, 3 and 4 are §9.3 rule 4 and
  step 2 is §9.3 rule 6.
- When several effects execute at one instant against a clamped attribute, each
  execution is clamped on its own, so the result depends on that order (§9.3 note).

## Clamping

A displayed value is the Current Value: the pipeline result clamped to the attribute's
bounds. A bound that names another attribute resolves to that attribute's *clamped*
Current Value (§5.4), so a dependent attribute can never exceed the bound it
references. Where a resolved `min` exceeds a resolved `max`, `min` wins.

A bound that moves does not by itself change a Base Value. Base Values change only
through writes (Instant applications and periodic executions), and **every write is
three steps: clamp the stored Base Value to the bounds as they are now, apply the
operation, clamp the result** (§5.2). Two consequences:

- *A bound that drops and comes back costs nothing.* `Health` 100 with
  `max: MaxHealth`; a debuff takes `MaxHealth` to 60 for a while. Health reads 60, its
  base is still 100, and it reads 100 again when the debuff ends.
- *A write re-clamps first.* Under a +50 `MaxHealth` buff a +50 heal leaves the Health
  base at 150. After the buff ends Health reads 100, and a −30 hit gives
  150 → 100 → 70: the hit shows. Likewise a write made while a bound is temporarily
  reduced is clamped to the reduced bound, and that result is permanent.

An attribute whose initial value is outside its declared bounds keeps that value as
its base: building the world is not a write. It reads clamped, and the first write
re-clamps it. Bound references may chain to any depth and several attributes may share a
reference; only cycles are rejected.

## Execution policies, instances and tags

Applications of effects that share a `name` interact under that effect's
`execution_policy`; effects with different names never do, even when they grant the
same tag. `Instant` effects hold no instance and ignore the policy and the cap.

- **`RunInParallel`** (default): every application is its own instance. With N active
  the modifiers are present N times and each granted tag is held N times.
- **`RunInSequence`**: one instance runs; later applications queue and start, in the
  order applied, when the running one expires or is removed. A queued instance is
  inert: no modifiers, no tags, no executions, and its duration does not run down.
- **`RunInMerge`**: one logical instance. A re-application sets its end to
  `max(current end, now + duration)` (merging an `Infinite` application makes it
  infinite). The period schedule is not reset, `execute_on_application` does not fire
  again, and modifiers and tags stay present once.
- **`max_instances`**: when running plus queued instances of the name have reached the
  cap, a further `RunInParallel` or `RunInSequence` application does what
  `overflow_policy` says. `Reject` fails it. `RefreshDuration` makes no instance and moves
  the end of each running instance to the later of its end and now + `duration`.
  `ReplaceOldest` makes the new instance, then removes the oldest one (the first running
  one). It has no effect under `RunInMerge`.

`granted_tags` are reference-counted: each active instance holds each of its tags once,
and a tag stays held until every instance granting it has ended.

`application_required_tags` and `application_blocked_tags` are tested when the effect is
applied — before anything else, for every policy including `Instant` — against the tags
held at that moment, hierarchically: a held `State.Debuff.Burning` satisfies a test for
`State.Debuff`. A failed application changes nothing. The tests are not repeated while
the effect is active.

`remove_effects_with_tags` acts after a successful application, Instant, started, queued,
merged or refreshed: the application is made first (an `Instant` write included), then
every instance of another effect whose `granted_tags` or `effect_tags` match a listed tag
(hierarchically) is removed, waiting ones first, then running ones in the order they
became active. The applying effect's own instances and runtime-generated effects are
never removed. A failed application removes nothing. The removals belong to the
application: `after_application` reads the state after them.

`remove_at` removes whatever the application refers to at that time: the instance it
started, the existing instance if the application merged, or its queue entry if it is
still waiting. Removal ends an instance exactly as expiry does. Nothing happens if the
application failed or the instance has already ended.

## Output

By default the script prints a table; `--output` writes a CSV. Either way the columns
are

```
time, <attribute>, <attribute>, ..., events
```

with one row per sample instant (`0, timestep, 2 × timestep, …`), attributes in
alphabetical order and values rounded to 4 decimal places. A row holds the state after
every event at or before its time. `events` lists the events since the previous row, in
the order they ran, as `kind:effect` separated by `; `. The table shows only rows that
have events, whole-number times, and the first and last rows; the CSV has every row.

| Kind | Meaning |
|---|---|
| `apply` | An instance became active, or an Instant effect was applied. |
| `tick` | A periodic execution (including the one on application). |
| `expire` | A `HasDuration` instance reached its end. |
| `remove` | An instance or queue entry was removed by `remove_at`. |
| `merge` | An application merged into the existing `RunInMerge` instance. |
| `queued` | An application joined a `RunInSequence` queue. |
| `refreshed` | An application at the cap moved the ends of the running instances (`RefreshDuration`). |
| `rejected` | An application failed: a tag test, or `max_instances` with `Reject`. |

## Usage

```bash
# Print a table
python .claude/skills/ugas-schema-author/scripts/simulate.py --config path/to/config.yaml

# Override the run length and sampling step
python .claude/skills/ugas-schema-author/scripts/simulate.py \
  --config path/to/config.yaml --duration 20 --timestep 0.1

# Write a CSV
python .claude/skills/ugas-schema-author/scripts/simulate.py \
  --config path/to/config.yaml --output results.csv
```

Exit status is `0` on success and `2`, with a single `error: …` line on stderr and no
output, for anything wrong with the input.

### As a library

```python
import simulate

rows = simulate.simulate(config, duration=20.0, timestep=0.1)   # the sampled rows
trace = simulate.run_trace(config, duration=20.0)               # every event
```

`run_trace(config, duration)` takes the config as a mapping, does not depend on a
timestep and does not modify the config. It returns a `Trace` whose `events` list holds
every event in the order it ran, each with the `time`, `kind`, `effect` and the state
right after it (`attributes` — clamped Current Values, unrounded — `base_values` and
`tags`). Helpers:

| Call | Returns |
|---|---|
| `trace.values_at(t)` / `trace.value_at(name, t)` | Current Values after every event at or before `t`. |
| `trace.base_values_at(t)` | Base Values at `t`. |
| `trace.tag_counts_at(t)` / `trace.tag_count(tag, t)` | Reference count of each held tag (absent = 0). |
| `trace.count(kind, effect=None, until=None)` | Number of events of a kind. |
| `trace.tick_count(effect=None, until=None)` | Number of executions, including those on application. |
| `trace.after_application(index)` | The event, with its state, right after `effects[index]` was applied — before anything else due at that instant. `None` if the run ended first. |

An event's `application` is the index of the `effects` entry whose application produced
it, and `None` for everything that happens later (executions, expiries, removals, a
queued instance starting). Both functions raise `simulate.ConfigError` for a malformed
config.

## What is rejected

The simulator validates everything it reads and rejects what it cannot interpret,
rather than substituting a default: a dropped modifier or a defaulted flag gives a
plausible-looking but wrong curve.

- **Unknown keys at every level** — top level, an effect, a modifier, a clamp rule and
  `simulation`. `execute_on_aplication:` is an error, not `false`. Annotations belong in
  YAML comments.
- **Missing required fields** — an effect's `name` or `duration_policy`; `duration` on
  `HasDuration`; a modifier's `attribute`, `operation` or `value`.
- **Values outside their vocabulary** — an `operation`, `duration_policy` or
  `execution_policy` that is not one of the listed spellings (case-sensitive).
- **Non-numbers and non-finite numbers** — `period`, `duration`, `apply_at`,
  `remove_at`, a modifier `value`, an initial attribute value, a numeric bound,
  `simulation.duration` and `simulation.timestep` must be finite numbers. `.nan` and
  `.inf` are rejected, and so is a YAML boolean where a number is expected (`yes` is
  not `1.0`). YAML parses `1.0e16` as a *string* — its float pattern needs a signed
  exponent — so write `1.0e+16`.
- **Non-boolean flags** — `execute_on_application: "true"` (a string) or `1` is an
  error.
- **Values out of range** — a `period` that is zero, negative or too small to advance
  the schedule; a negative `duration`; a `timestep` of zero or less; a negative
  simulation `duration`; a `max_instances` below 1 or not an integer; an `overflow_policy`
  that is not one of its three values, or without `max_instances`; a non-integer
  `priority`; a `remove_at` before `apply_at`. `--duration` and `--timestep` are checked
  the same way, and an explicit `0` is honoured. A positive `period` that the time
  resolution at its application time does not exceed (`1e-12` relative, `5e-11` near
  zero) is not a config error: the application is `rejected`, as §9.1 test 6 says.
- **Combinations that mean nothing** — `period`, `granted_tags` or `remove_at` on an
  `Instant` effect; `expiration_effects` on an effect that is not `HasDuration`;
  `remove_at` on an entry whose `apply_at` is `null`.
- **Bad references** — a modifier or clamp rule naming an undeclared attribute; an
  `expiration_effects` name that no entry of `effects` has; a bound
  that is neither a number nor an attribute name; a circular set of bounds (reported
  with the full cycle).
- **Malformed shapes** — an `effects` or `modifiers` block that is not a list; an
  effect, modifier, clamp rule or `simulation` block that is not a mapping; a tag list
  that is not a list of names; an `attributes` block that is not a mapping, including a
  present-but-empty `attributes:`; an empty config file; a file that is missing or not
  valid YAML.
- **Runs too large to be a request** — more than 5,000,000 events or rows.

Bound keys are lowercase `min` / `max`. The spec's §5.4 entity examples write `Min:` /
`Max:`; copying that form is an error with a hint, not an unbounded attribute.
