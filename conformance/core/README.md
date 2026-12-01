# Core behavioural conformance

Engine-neutral scenarios for the part of UGAS every runtime implements first: what
attributes, effects and tags do on **one Gameplay Controller** over time. Each scenario
gives a world, a timeline of effect applications, and the numbers a conforming runtime
must produce. Every scenario cites the sections of the specification it pins.

This corpus is separate from [`../behavior/`](../behavior/), which covers ability
activation, prediction and persistence protocols, and from `../valid/` and
`../invalid/`, which are schema fixtures.

```sh
python scripts/run_core_conformance.py        # run against the reference implementation
python scripts/test_core_conformance.py       # prove the runner fails when it should
```

## Series

The first letter of a scenario id is its series. Ids are stable: a scenario is never
renumbered, and its file is `<id>.json`.

| Series | Covers | Spec |
|---|---|---|
| **C** | Attribute pipeline: `Add`, `Multiply` channels, `AddPost`, `Override` priority and last-applied tie-break, Instant operations on the Base Value (including `Multiply`) | §5.2, §5.3, §9.4.1 |
| **B** | Clamping and re-clamp: static and attribute-referenced bounds, `Min` wins, the over-cap write (150 → 100 → 70), a bound that drops and returns | §5.2, §5.3, §5.4 |
| **P** | Periodic execution: execution count, execution at expiry, 60 executions in one second, order of opposing periodics at a bound, a non-periodic modifier reverts while a periodic one does not | §9.2, §9.3 |
| **X** | Execution policies and application failure: `RunInParallel`, `RunInSequence`, `RunInMerge`, `MaxInstances`, `CapPolicy`, `RefreshInstances`, instance handles and explicit removal, `ApplicationRequiredTags` / `ApplicationBlockedTags`, immunity and dispel by `EffectTags` | §9.1, §9.6 |
| **T** | Tag reference counts: several grants of one tag, removal order, parent counts (`AllTagCounts`), owned tags | §7.2, §7.3, §9.7 |
| **G** | Genre-pack signature mechanics, built from each pack's real entity files | pack specs |

`manifest.json` lists every scenario id. The runner requires the directory to hold
exactly those files plus `README.md`, `format.schema.json` and `manifest.json`, so a
deleted, unlisted or mis-extensioned scenario is an error rather than a smaller corpus.

## Scenario format

A scenario is one JSON object, validated against [`format.schema.json`](format.schema.json).
The schema is closed: an unknown field anywhere is an error. Duplicate keys and
non-finite numbers are rejected before validation.

```json
{
  "id": "B06-over-cap-hit-is-visible",
  "series": "B",
  "title": "A write re-clamps the stored Base Value first: 150 -> 100 -> 70",
  "spec": ["5.2", "5.4"],
  "comment": "Why the numbers are what they are.",
  "world": {
    "attributes": [
      {"Name": "MaxHealth", "BaseValue": 100},
      {"Name": "Health", "BaseValue": 100, "Clamping": {"Min": 0, "Max": "MaxHealth"}}
    ],
    "effects": [
      {"Name": "Vigor", "DurationPolicy": "HasDuration", "Duration": 5,
       "Modifiers": [{"Attribute": "MaxHealth", "Operation": "Add", "Magnitude": 50}]},
      {"Name": "Heal", "DurationPolicy": "Instant",
       "Modifiers": [{"Attribute": "Health", "Operation": "Add", "Magnitude": 50}]},
      {"Name": "Hit", "DurationPolicy": "Instant",
       "Modifiers": [{"Attribute": "Health", "Operation": "Add", "Magnitude": -30}]}
    ]
  },
  "timeline": [
    {"at": 1, "apply": "Vigor"},
    {"at": 2, "apply": "Heal"},
    {"at": 7, "apply": "Hit"}
  ],
  "duration": 8,
  "expect": [
    {"check": "state", "at": 6, "current": {"Health": 100}, "base": {"Health": 150}},
    {"check": "state", "at": 7, "current": {"Health": 70}, "base": {"Health": 70}}
  ]
}
```

### World

Exactly one of `world` and `pack`.

**`world`** — written inline.

- `attributes`: `Name`, `BaseValue`, optional `Clamping` with `Min` / `Max`. A bound is
  a number or the name of another attribute of the world (§5.4).
- `effects`: Gameplay Effects with the field names of the entity schema — `Name`,
  `DurationPolicy`, `Duration`, `Period` (`Period`, `ExecuteOnApplication`),
  `Modifiers` (`Attribute`, `Operation`, `Magnitude`, `Channel`), `GrantedTags`,
  `ApplicationRequiredTags`, `ApplicationBlockedTags`, `EffectTags`,
  `BlockEffectsWithTags`, `RemoveEffectsWithTags`, `ExecutionPolicy`, `MaxInstances`,
  `CapPolicy`, `RefreshInstances`, `Priority`. Two simplifications: `Duration` and `Magnitude` are
  plain numbers (what a `ScalableFloat` with a static `Value` resolves to), and nothing
  else of the effect schema is present. Defaults are the specification's:
  `ExecuteOnApplication` false, `ExecutionPolicy` `RunInParallel`, `Priority` 0, no
  `MaxInstances`, `CapPolicy` `Reject`, `RefreshInstances` false. Every application is
  self-applied to the one controller, so the instance key is the default one and
  `InstanceScope` does not appear.
- `owned_tags`: tags the controller holds for its whole life (a controller's
  `OwnedTags`). Per §9.7 they are one grant from a generated Infinite effect, applied
  first at `t = 0`.

**`pack`** — loaded from a genre pack's entity files, `genres/<name>/entities/*.yaml`.

- `name`, `controller`: the pack and the `Name` of the controller configuration the
  world is created from. Attributes are those of the attribute sets the controller
  registers, at the set's `DefaultBaseValue` unless the controller gives a `BaseValue`.
  The controller's `OwnedTags` become `owned_tags`, and its `StartupEffects` are applied
  at `t = 0` in declared order, after the owned tags and before the timeline.
- `attributes` (optional): restrict the world to these attributes. Modifiers on other
  attributes are dropped; effects keep their tags and timing. The restriction must be
  closed: an in-scope attribute may not be bounded by an out-of-scope one.
- `base_values` (optional): Base Values that differ from the shipped configuration at
  the start of the scenario ("the shield has been knocked down to 20").
- `startup_effects` (optional, default `true`): `false` skips the controller's
  `StartupEffects`.

A consumer converts a pack effect to the neutral shape above. `EffectTags`,
`GameplayCues` and `Metadata` do not change the attribute or tag state of one
controller and are ignored. The reference adapter refuses everything else it cannot
express — `Executions`, `GrantedAbilities`, `Area`, a curve, a `SetByCaller` or
`CustomCalculation` magnitude — so a scenario never silently drops behaviour. An
`AttributeBased` magnitude is accepted only when it is constant for the whole
scenario: the backing attribute is in scope, has static bounds and is modified by no
effect of the scenario. It then equals
`(clamped Base Value + PreMultiplyAdditive) × Coefficient + PostMultiplyAdditive`.

### Timeline

Applications to the controller, all self-applied, in time order. Entries that share
an instant are applied in file order.

| Field | Meaning |
|---|---|
| `at` | When the effect is applied. |
| `apply` | The effect's `Name`. |
| `id` | Optional handle that expectations refer to. |
| `remove_at` | Optional. When the instance this application refers to is removed explicitly (`RemoveActiveGameplayEffect(handle)`): the instance it started, the existing instance if it merged, or its queue entry if it is still queued. Nothing happens if the application failed or the instance has already ended. |
| `comment` | What the entry stands for. |

A scenario models effects, not abilities. Where a mechanic belongs to an ability, the
ability's task sequence is written out as timeline entries — `ApplyEffectToOwner`
becomes an application, `RemoveEffectFromOwner` a `remove_at`, a held input the
interval between them — and the entry's `comment` names the ability and the tasks.
Engine seams (a threshold reaction, a region entering) appear the same way, as an
application at the time the seam would fire.

`duration` is how far the clock is advanced. Time is in the runtime's tick-time units
(§9.2).

### Expectations

Each entry of `expect` has a `check`:

| `check` | Fields | Asserts |
|---|---|---|
| `state` | one of `at` / `after` / `before`; any of `current`, `base`, `tags`, `all_tags` | Current Values (§5.3, clamped), Base Values (§5.2), `ExplicitTagCounts` and `AllTagCounts` (§7.2) of the named attributes and tags. A tag count of `0` asserts the tag is not held. |
| `executions` | `effect`, `count`, optional `until` | The number of periodic executions of all instances of an effect, including executions on application, due at or before `until` (default: the whole run). |
| `application` | `id`, `outcome` | What a timeline entry's application did: `applied` (an instance became active, or an Instant effect was applied), `merged`, `queued`, or `rejected` (it failed and changed nothing, §9.1). |
| `events` | `effect`, `sequence` | Every event of one effect, in order, each `{event, at}`: `applied`, `executed`, `expired`, `removed`, `merged`, `queued`, `rejected`. A queued instance that starts running is `applied` at that moment. |
| `affordable` | `at`, `cost`, `affordable` | The §8.3 cost check for an Instant cost effect at `at`: each attribute it writes is re-clamped to its bounds as the write would (§5.2 step 1), then its modifiers are applied in authored order with no clamp after them; every result is at or above the attribute's resolved `Min` (0 when it has none) and at or below its resolved `Max` (when it has one). |

The three moments of a `state` check:

- `at: t` — after every event due at or before `t`: applications, executions, expiries
  and removals.
- `after: id` — immediately after that timeline entry was applied, including its
  execution on application, and before anything else due at the same instant.
- `before: id` — immediately before that entry is applied.

`after` and `before` exist because §9.3 rule 4 orders the events of one instant, and
some rules can only be observed between two of them.

### Order within one instant

Events due at the same time are processed in this order (§9.3 rule 4):

1. effect applications, in timeline order (at `t = 0`: owned tags, startup effects, then the timeline);
2. explicit removals (`remove_at`), in timeline order;
3. periodic executions, in the order their instances became active;
4. expiries, in the same order.

Rule 2 is the reference implementation's choice: the specification orders applications,
executions and expiries but does not say where an explicit removal falls. No scenario
depends on it — none places a `remove_at` on an instant at which the same effect has an
execution or expiry due.

## Tolerance

Numbers — attribute values and event times — are equal when they differ by at most
`1e-9` absolutely or `1e-9` relatively, whichever is larger. Every expected value is a
short decimal; the tolerance only absorbs binary floating-point residue
(`1.0 × 0.4 × 1.1` is `0.44000000000000006`). Tag counts, execution counts, outcomes,
event names and booleans are compared exactly, and a boolean is never a number.

A runtime that uses single-precision floats will not meet `1e-9` on every value; it
should compare with its own documented tolerance and say so.

This tolerance is for _comparing results_. Deciding whether two events fall on the same
instant is a rule of the specification itself (§9.3 rule 7), which `P04` and `P13`
exercise: a runtime either keeps time exactly or compares times with a stated tolerance.

## Consuming the corpus

For each scenario:

1. Build one Gameplay Controller from `world`, or from the pack's entity files as
   described under `pack`.
2. Apply the timeline and advance the clock to `duration`. Any update step is valid:
   §9.3 requires the same result for one update of 1.0 as for ten of 0.1 (rules 4 and 7).
3. Evaluate each entry of `expect`.

Compare the results yourself, or write the observations to a file and let the runner
compare them:

```sh
python scripts/run_core_conformance.py --results observed.json
```

`observed.json` is `{scenario id: [observation, …]}` with one observation per entry of
`expect`, in order. An observation carries the asserted keys of its expectation:

| `check` | Observation |
|---|---|
| `state` | `{"current": {attribute: number}, "base": {…}, "tags": {tag: integer}, "all_tags": {…}}` — the keys the expectation has, each with at least the names it lists |
| `executions` | `{"count": integer}` |
| `application` | `{"outcome": "applied" \| "merged" \| "queued" \| "rejected"}` |
| `events` | `{"sequence": [{"event": …, "at": number}, …]}` |
| `affordable` | `{"affordable": boolean}` |

Every scenario must be present; a missing, extra or short entry fails.

## Reference implementation

The runner executes scenarios with the simulator bundled with the `ugas-schema-author`
skill (`.claude/skills/ugas-schema-author/scripts/simulate.py`), imported one way: the
runner reads the skill, the skill never imports from `scripts/`. Expectations are
written by hand from the specification and the runner never generates them. When the
simulator and the specification disagree, the specification wins and the simulator is
fixed.

## Out of scope

- **Abilities.** Activation checks other than the cost check, Commit, cooldown tags,
  tasks, cancellation and instancing. A scenario writes an ability's effect
  applications out by hand; `../behavior/` covers the activation protocol.
- **More than one controller.** Instigator and target are the same GC. Targeting,
  affiliation, areas, regions and `Source` versus `Target` captures are not exercised.
- **Engine seams.** Execution Calculations (`ExecCalc_*`), custom magnitude
  calculators, curve tables, threshold reactions and presentation tasks. A pack whose
  headline number comes out of a calculator is pinned through the inputs the calculator
  reads (see `G08`), not through its output.
- **Live magnitudes.** `AttributeBased` magnitudes that change during a scenario,
  `Snapshot`, `SetByCaller`, `Level` and curves. Only constant magnitudes appear.
- **A periodic effect's `Multiply` in the Current Value.** `P10` pins that a periodic
  execution never writes a `Multiply` to the Base Value; it does not pin how that
  modifier shows in the Current Value while the effect is active.
- **Merges that need two definitions.** An effect has one `Duration`, so a *shorter*
  re-application of a `RunInMerge` effect, and merging an `Infinite` application into a
  timed instance, cannot be written. The corpus pins the end-time rule with equal
  durations (`X05`–`X07`).
- **Order of a queued instance among executions.** §9.3 orders executions at one
  instant by when effects were "applied"; for an instance that waited in a
  `RunInSequence` queue, no scenario depends on whether that means when it was applied
  or when it started running.
- **Events and cues.** `OnAttributeChanged`, `OnTagChanged` dispatch counts and
  Gameplay Cues. Tag *counts* are covered; the events derived from them are not.
- **Granted abilities, replication, prediction and persistence.**
- **Update-step independence** is required of a runtime (step 2 above) but cannot be
  expressed in a scenario; test it by running the corpus at several step sizes.
