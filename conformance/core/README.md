# Core behavioural conformance

Engine-neutral scenarios for the part of UGAS every runtime implements first: what
attributes, effects, tags and ability grants do on **one Gameplay Controller** over time. Each scenario
gives a world, a timeline of effect applications, and the numbers a conforming runtime
must produce. Every scenario cites the sections of the specification it pins.

This corpus is separate from [`../behavior/`](../behavior/), which covers ability
activation and prediction protocols, and from `../valid/` and `../invalid/`, which are
schema fixtures (the save documents' among them). Saving and restoring one controller
is series S, here.

The scenario format defined here also writes what needs a full runtime: several
controllers, magnitudes read from another controller, ability activation, scenes with
regions and movement. Those
scenarios are series E. They live in [`../engine/`](../engine/), not here, because the
reference implementation does not run them; see [Engine parts](#engine-parts).

```sh
python scripts/run_core_conformance.py        # run against the reference implementation
python scripts/test_core_conformance.py       # prove the runner fails when it should
```

Both need Python with `PyYAML` and `jsonschema` installed, also when the runner only
compares another runtime's observations (`--results`) or traces (`--traces`, see
[Run traces](#run-traces)).

## Series

The first letter of a scenario id is its series. Ids are stable: a scenario is never
renumbered, and its file is `<id>.json`.

| Series | Covers | Spec |
|---|---|---|
| **C** | Attribute pipeline: `Add`, `Multiply` factors and channels, `AddPost`, `Override` priority and last-applied tie-break, Instant operations on the Base Value (including `Multiply`) | §5.2, §5.3, §9.4.1 |
| **B** | Clamping and re-clamp: static and attribute-referenced bounds, `min` wins, the over-cap write (150 → 100 → 70), a bound that drops and returns, an Instant write at the instant a buff expires or is removed | §5.2, §5.3, §5.4, §9.3 |
| **P** | Periodic execution: execution count, execution at expiry, 60 executions in one second, order of opposing periodics at a bound, a non-periodic modifier reverts while a periodic one does not, a removal at the instant of an execution or expiry, an execution on application that precedes a removal at the same instant | §9.2, §9.3 |
| **X** | Execution policies and application failure: `RunInParallel`, `RunInSequence`, `RunInMerge`, `maxInstances`, instance handles and explicit removal, an instance applied and removed at one instant, `applicationRequiredTags` / `applicationBlockedTags`, `overflowPolicy` at the cap (`X24` to `X30`) | §9.1, §9.3, §9.6 |
| **T** | Tag reference counts: several grants of one tag, removal order, parent counts (`AllTagCounts`), owned tags, a tag held whatever its count (`has_tags`) | §7.2, §7.3, §9.7 |
| **M** | Magnitudes at a level: a curve at, between and outside its points, `Value × Curve`, a `duration` read from a curve, each instance at its own level, a merge that changes the level, a queued instance, an unresolved or refused curve, a cost check at a grant's level, and curves between very large points or points one ulp apart (`M16` to `M18`) | §8.3, §9.1, §9.4.2, §9.6, §9.9 |
| **G** | Genre-pack signature mechanics, built from each pack's real entity files; `G17` the grants of a pack controller's configuration, `G18` the grant a startup effect holds (`held_by` null) | pack specs, §4.3, §8.1, §9.8 |
| **S** | Saves and restores: the snapshot a capture writes (record order, remaining duration, period phase, `executionCount`, queue positions, the level of a merge, no generated effect), a capture that closes its instant, and a restore that executes nothing again, keeps the handles, never issues one twice, stores Base Values verbatim and generates the owned tags again; a load of a document written in the scenario, accepted or refused with each reason one controller can show, a refused load that changes nothing, and the snapshot of a pack world. `S45` to `S53` save grants: the grants no instance holds and the grant handles of each record, a waiting record that holds none, grant order and grant handles kept by a restore, and the load refusals about grant handles. `S54` to `S68` advance a document (§14.5): an advance by 0 and a refused one, the copies an expiry removes, starts at one instant in their predecessors' order, a starter's execution on application, a starter that also expires, executions due at an expiry and at the end of the gap, thirty days in one entry, the order of the list, the `activationOrder` of a starter, the clock reading, an advanced save that goes on as live play, the last handles an advance writes, and an advance that does not check the owner a load checks. `S69` to `S76` save random streams (§14.3.6): a restored instance and a restored controller stream that go on where they were, a waiting record that holds its seed with `draws` 0, a written record's stream installed as written and a document without `stream` that leaves the controller stream as it was, the load refusals about streams (a record without its `stream`, a `stream` on an effect that does not draw, an unknown `profile`, a `State` above 64 bits), and an advance that lists the executions of a `Roll` effect and leaves every `stream` as saved. `S77` advances a record whose effect lists `expirationEffects`: the second list names them, and nothing is applied. `S78` and `S79` check the restoring clock's window (§14.3.3): a record whose `executionCount` puts its activation time where the clock cannot hold it is refused as `clock-mismatch`, and one a billion periods old loads and executes once a period. `S80` checks an advance on the clock each periodic record's run ends at: a record that would run to a clock outside its window is refused as `clock-mismatch`, and one that expires first is advanced. `S81` refuses an application whose period the time resolution at its instant does not exceed, so no capture writes a record outside the window, and saves and loads a period that is accepted | §9.9, §14 |
| **H** | Abilities granted by an effect: a grant made when an instance becomes active and removed when it ends, the entry's level, one set of grants per running instance under each execution policy, no grant from a waiting, failed or rejected-at-the-cap application, a grant handed over by `ReplaceOldest` (`H16`), grant order across configuration, title-code and effect grants, a second grant of an ability already held, the order of one instant, and the grant of an instance that executes on application (`H15`) | §4.5, §8.1, §9.3, §9.6, §9.8 |
| **D** | Random draws: a controller stream from `world.seed`, a derived seed taken by each application of an effect with `executions` before the application tests (a rejected, queued or merged application included), one effect stream per instance that every execution continues, one per Instant application, a waiting instance that keeps the seed it took, a merged application whose seed is unused; `D07` and `D08` an execution that writes its `modifiers`, then its results, in one Base Value write clamped once. A save of a world that draws is series S (`S69` to `S76`), and series D takes part in the round-trip and advance passes | §9.1, §9.5, §9.5.1, §9.6 |
| **Q** | Gameplay Cue notifications: `Execute` from an Instant application and from every periodic execution (after the `Add` on application), `Add` and `Remove` by the count of active instances that carry a cue tag (two effects, two parallel instances, a tag listed twice), nothing from a waiting, merged or failed application, a queued instance that sends `Add` when it starts only if the count goes 0 → 1, an explicit removal, `GetActiveCues` (`active_cues`), and cue checks that leave the effect name out | §12.4 |
| **W** | Removal on application, with tags: an application that lists `removeEffectsWithTags` removes the instances of other effects whose `grantedTags` or `effectTags` match (a parent tag included), waiting ones first, after its own write or start; a failed application removes nothing; a generated effect and the applying effect's own instances are left; a step taken only in some state is an `Instant` effect with tag tests, tested against what the step before it left | §9.1, §9.6, §10.7 |
| **F** | Follow-up at expiry: an instance that expires applies its effect's `expirationEffects`, at its level, in listed order, after the execution due at the expiry and after its successor's start, each tested on its own; an instance removed, also at the instant of its expiry, applies none | §9.2, §9.3 |
| **E** | Scenarios that use an [engine part](#engine-parts). Kept in `../engine/`; this corpus holds none. `E62` to `E67` pin the streams of activations and of several controllers, `E68` the clamp order of one Base Value write | §5.2, §8, §9.4.2, §9.5, §10, §17, §18 |

`manifest.json` lists every scenario id once, in order: by series letter, then by
number, so `E69` comes before `E100`. The runner requires the directory to hold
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
      {"name": "MaxHealth", "baseValue": 100},
      {"name": "Health", "baseValue": 100, "min": 0, "max": "MaxHealth"}
    ],
    "effects": [
      {"name": "Vigor", "durationPolicy": "HasDuration", "duration": 5,
       "modifiers": [{"attribute": "MaxHealth", "operation": "Add", "magnitude": 50}]},
      {"name": "Heal", "durationPolicy": "Instant",
       "modifiers": [{"attribute": "Health", "operation": "Add", "magnitude": 50}]},
      {"name": "Hit", "durationPolicy": "Instant",
       "modifiers": [{"attribute": "Health", "operation": "Add", "magnitude": -30}]}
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

- `attributes`: `name`, `baseValue`, optional `min` and `max`. A bound is
  a number or the name of another attribute of the world (§5.4). A `baseValue`
  outside its bounds is stored as given: building the world is not a write (§5.2;
  `B15`, `B16`).
- `effects`: Gameplay Effects with the field names of the entity schema — `name`,
  `durationPolicy`, `duration`, `period` (`period`, `executeOnApplication`),
  `modifiers` (`attribute`, `operation`, `magnitude`, `channel`), `grantedTags`,
  `applicationRequiredTags`, `applicationBlockedTags`, `executionPolicy`,
  `maxInstances`, `overflowPolicy`, `priority`, `gameplayCues` (cue tags, a tag listed twice allowed and
  counted once, §12.4), `effectTags` (never granted, read only to match a removal) and
  `removeEffectsWithTags` (§9.1), `expirationEffects` (names of `effects` of the world, on a
  `HasDuration` effect, §9.2). Two simplifications: a `duration` or `magnitude` with a
  static value is a plain number (what a `ScalableFloat` with a static `value` resolves
  to), and nothing else of the effect schema is present. Defaults are the
  specification's: `executeOnApplication` false, `executionPolicy` `RunInParallel`,
  `priority` 0, no `maxInstances`, `overflowPolicy` `Reject`.

  A `duration` or `magnitude` that reads a curve is written as the entity schema writes
  it: `{"type": "ScalableFloat", "curve": "<name>"}`, with an optional `value`. It is
  `Curve(level)`, or `Value × Curve(level)`, at the level of the application (§9.4.2).
  Either may also be an `AttributeBased` object, an [engine part](#an-attributebased-magnitude-or-duration-written-inline).
- `curves`: the curves a magnitude may name, with the field names of the `curve` entity
  schema — `name` and `points`, each point an `in` and an `out`. The format does not
  require the points to ascend, the names to differ or a named curve to exist: a
  scenario may hold what a runtime refuses, and its expectations then say that the
  application fails (`M11`, `M12`).
- `owned_tags`: tags the controller holds for its whole life (a controller's
  `ownedTags`). Per §9.7 they are one grant from a generated Infinite effect, applied
  first at `t = 0`.
- `grants`: the controller configuration's `abilities` (§4.6), each with
  `abilityClass`, optional `level` (`1` when absent) and optional `inputId`. They are
  made when the controller is created, in listed order, before its owned tags (§4.3
  step 4), so they are part of the trace's `initial` state.
- An effect's `grantedAbilities` has the same entries (§9.8). Each running instance
  makes one grant per entry, in declaration order, at the entry's `level`; an
  `Instant` effect has none (the schema refuses it, as for `grantedTags`).
- `seed`: the Seed the controller is given when it is created (§9.5 rule 5), as
  unsigned 64-bit decimal text. The controller stream is the stream of this Seed and
  Sub 0 (§9.5 rule 3). Required when an effect of the world has `executions`; allowed
  without, and then nothing draws from it. A world without `seed` still has a
  controller stream, of a Seed the runtime picks (§9.5 rule 5): the reference picks
  `0`. No scenario names that stream's state. One controller only: with
  `controllers` or a `scene` each controller has its own `seed`, an
  [engine part](#random-streams-of-several-controllers-and-of-activations).
- An effect's `executions`: a list of `{"roll": {"attribute", "min", "max",
  "scale"}}`. `Roll` is the one calculation the format defines. On each execution it
  draws `NextInt(min, max)` from `context.RNG` (the instance's effect stream; `min`
  inclusive, `max` exclusive, `min` below `max`) and adds `scale × roll` to the Base
  Value of `attribute`. An Instant effect runs it once at application, a periodic
  effect at each execution, the execution on application included; the schema
  allows `executions` on these two only. An adapter supplies `Roll` as a real
  Execution Calculation. This is the format's neutral shape, not pack data: a pack
  effect's `executions` (`calculatorClass`) is still refused by the reference adapter.

  Each application of an effect with `executions` draws a derived seed (§9.5.1: two
  raw words of the controller stream, high then low) before the tests of §9.1 and
  whatever their result: a rejected, queued or merged application has drawn it (an area
  entry that is not made is the exception: see [An area application](#an-area-application)). The
  instance holds the stream of that seed and Sub 0 for its life, the time it waits in
  a queue included; a merged application's seed is unused, and an Instant
  application's stream lives for its one execution. An effect without `executions`
  draws nothing. An execution of an effect with both `modifiers` and `executions` is
  one Base Value write (§5.2, §9.5): re-clamp, the `modifiers` in authored order, then
  each `Roll` result, with no clamp between two operations, then one clamp. `D07` pins
  this for an Instant effect (an `Override` then a result, and the example of §9.5
  clamped once), `D08` for each execution of a periodic effect. `Roll` reads no
  Attribute, so that every calculation runs before anything is written is not
  observable in this format.

A core world defines no ability: an ability is known by its name only. (An engine
scenario may write its abilities in `world.abilities`: see [Ability activation](#ability-activation).) The abilities
a world knows are the names its `grants`, its effects' `grantedAbilities` and its
`grant` entries name, and none is refused (§4.3), so every entry grants. A document a
`load` entry holds that grants another ability names an unknown reference (§14.4.1).

**`pack`** — loaded from a genre pack's entity files, `genres/<name>/entities/*.yaml`.
A file may hold several entities, as YAML documents separated by `---`: read every
document of every file. The attribute sets, effects and controller configurations a
scenario needs are found by their `$schema` and `name`, never by file name.

- `name`, `controller`: the pack and the `name` of the controller configuration the
  world is created from. Attributes are those of the attribute sets the controller
  registers, at the set's `defaultBaseValue` unless the controller gives a `baseValue`.
  The controller's `abilities` become `grants`: they are granted at creation, in
  declaration order, before the owned tags and the startup effects (§4.3 step 4), each
  with the next handle (§8.1), its `level` (`1` when absent) and its `inputId` when
  given. The controller's `ownedTags` become `owned_tags`, and its `startupEffects` are applied
  at `t = 0` in declared order, after the owned tags and before the timeline. An
  entry's `effectClass` is read, and its `level`, `1` when it gives none (§4.6, §9.9);
  any other field is snapshot state, which is ignored when a controller is created
  from a configuration. The pack's `curve` entities are the world's curves.
- `attributes` (optional): restrict the world to these attributes. Modifiers on other
  attributes are dropped; effects keep their tags and timing. The restriction must be
  closed: an in-scope attribute may not be bounded by an out-of-scope one.
- `base_values` (optional): Base Values that differ from the shipped configuration at
  the start of the scenario ("the shield has been knocked down to 20").
- `startup_effects` (optional, default `true`): `false` skips the controller's
  `startupEffects`.

The abilities a pack world knows are the `gameplay_ability` entities of the pack, by
`name`: the configuration's grants, an effect's `grantedAbilities`, a `grant` entry and
a `grants` check name them. The reference grants them and never runs one: an
`activate` or a `trigger` in a pack world is an [engine part](#engine-parts).

A consumer converts a pack effect to the neutral shape above. `metadata` does not
change the attribute or tag state of one controller and is ignored. `gameplayCues`,
`effectTags`, `removeEffectsWithTags` and `expirationEffects` are kept: they are read as an inline
effect's are. The reference adapter refuses everything else it cannot
express — `executions` (except the conformance calculation `Roll`, which is written
inline), `area`, a `SetByCaller` or `CustomCalculation` magnitude —
so a scenario never silently drops behaviour. A pack effect's `grantedAbilities` is
kept: each running instance grants as an inline effect's does (§9.8), after the
configuration's grants in grant order. A
`ScalableFloat` that reads a `curve` is kept as it is. An
`AttributeBased` magnitude is accepted only when it is constant for the whole
scenario: the backing attribute is in scope, has static bounds and is modified by no
effect of the scenario. It then equals
`(clamped Base Value + preMultiplyAdditive) × Coefficient + postMultiplyAdditive`.

### Timeline

Applications to the controller, all self-applied, in time order. Entries that share
an instant are applied in file order.

| Field | Meaning |
|---|---|
| `at` | When the effect is applied. |
| `apply` | The effect's `name`. |
| `id` | Optional handle that expectations refer to. |
| `level` | Optional. The `level` the application is made at (§9.9), which a curve reads. Omitted: `1`. |
| `remove_at` | Optional. When the instance this application refers to is removed explicitly (`RemoveActiveGameplayEffect(handle)`): the instance it started, the existing instance if it merged, the oldest instance if it refreshed (§9.6), or its queue entry if it is still queued. Nothing happens if the application failed or the instance has already ended. |
| `comment` | What the entry stands for. |

### Grants made by title code

A timeline entry `grant` grants an ability the way title code does, with
`GrantAbility` (§4.5). It is processed with the applications of its instant, in file
order, and takes an optional `id` and `comment`.

| Field | Meaning |
|---|---|
| `grant` | The ability's name. |
| `level` | Optional. The grant's `level`. Omitted: `1`. |
| `input` | Optional. The Input Action bound to the grant (`inputId`). |
| `ungrant_at` | Optional. When the grant is removed with `RemoveAbility(handle)`, the handle `GrantAbility` returned. It is processed with the explicit removals of its instant, in timeline order. Nothing happens if the controller no longer holds the grant. |

The harness keeps the handle the call returned, as it keeps an application's, across a
restore too (`S48`). No grant falls between a save and a later restore of it, for the
reason no application does. A grant is a timeline entry of one controller, in an
inline world or a pack world (`G17`): several controllers and a scene write none.

### Saves and restores

Four more timeline entries save the controller, restore it, load a document
written in the scenario (§14), and advance a document offline (§14.5). Each takes an
optional `comment`; `save`, `restore` and `advance` an optional `id`, and `load` a
required one.

| Entry | Meaning |
|---|---|
| `{"at": 2.5, "save": "mid"}` | Capture the controller as a snapshot named `mid`, once every event due at or before `2.5` is processed: the capture closes its instant (§14.2). |
| `{"at": 2.5, "restore": "mid"}` | Replace the controller's state with the snapshot `mid` (§14.4), at `2.5`. The time is the save's or a later one: a snapshot restores onto the clock it is given (§14.3.1, `S05`). |
| `{"at": 5, "id": "written", "load": {…}}` | Load the `GCSnapshot` written as the value into the controller (§14.4), at `5`. The runtime checks it first (§14.4 step 0): it is loaded, or refused with a reason of §14.4.1 and the controller is left exactly as it was. The format does not validate the document, so a scenario can hold one a runtime must refuse. |
| `{"at": 7.5, "advance": "mid", "by": 5, "as": "late"}` | Advance the document named `mid` by `5` tick-time units (`AdvanceOfflineTime`, §14.5) and name the result `late`. The `as` names of `advance` entries and the names of `save` entries are one namespace: a name is used once. `advance` names a save or an earlier advance's `as`, or holds a `GCSnapshot` written in the scenario, as `load` does. Optional `timestamp`: the clock reading an advance by more than `0` writes as `captureTimestamp`; without it such an advance removes `captureTimestamp`. An advance by `0` leaves `captureTimestamp` as saved, with or without `timestamp` (`S64`). The advance changes nothing in the controller and neither does its source document: it is made at `7.5` only so that it has a place in the timeline. It returns the advanced document and the list of §14.5, or is refused: `by` negative (JSON writes no infinity and no NaN), or a document the check of §14.4.1 refuses, `value-mismatch` and `dependency-cycle` aside. As §14.5 says of a lone snapshot, it checks only what the document and the game data decide: not that the document is of the controller (`ownerActorId`), not that its Attribute Sets and Attributes are those the controller registers (a set or an Attribute the data does not have is still `unknown-reference`), not its regions, and not that every registered attribute has a Base Value (`S68`). |

The harness around the runtime is part of what a save means:

- **A save is a document.** The runtime writes a `GCSnapshot` that validates against
  [`schemas/gc_snapshot.json`](../../schemas/gc_snapshot.json). Its `ownerActorId` is
  `controller`, and every application of a scenario is self-applied, so `controller`
  is also each record's `instigatorGC`. An inline world registers one Attribute Set,
  named `attributes`; a pack world registers the sets of its controller.
- **A restore and a load are made in place.** The controller is the same one: its
  clock and its event history go on across them, so a trace is one run and an
  `events` check lists what came before the restore or load and what came after
  (`S01`, `S05`, `S13`). The controller's state comes from the document alone: Base
  Values verbatim, the records with their handles, the owned tags generated again
  (§14.4). Nothing of the state before is kept, nothing executes or is applied, and no
  event but `restored` (or `loaded`) is emitted. A restore is checked as any load is;
  the reference refusing its own snapshot is a corpus error.
- **A refused load changes nothing (§14.4.1).** The state after it is the state before
  it, and the instances it would have replaced go on (`S20` to `S43`). A runtime that
  reports a refusal after it changed anything does not pass. When several checks fail
  any one of their reasons is a correct report, so every refused document of the
  corpus holds exactly one fault. `dependency-cycle` needs live magnitudes, an engine
  part, and has no scenario here.
- **The harness keeps the handles it was given.** A timeline `id` and its `remove_at`
  refer to the handle the application returned, across a restore too: `remove_at`
  after a restore tests that handles are preserved (`S06`, `S09`) and never issued
  again (`S12`). A document written in the scenario holds handles of its own, so no
  `remove_at` of an application made before a load falls after it.
- **A save, a restore and a load end their instant.** A `save` is the last entry of
  its instant, or is followed by advances and restores only, and a `restore` or a
  `load` is the last entry of its instant. A `restore` names a `save` earlier in the timeline, and no `apply`
  falls between a save and a later restore of it: that application's handle belongs to
  a world the restore throws away. The runner enforces all of this.
- **An advance names a document.** `late` is a document like a save: a `saved` check,
  a `restore` and a later `advance` name it. A `restore` of it follows the rules of the
  save it was advanced from (no `apply` or `grant` between that save and the restore),
  and restores onto the clock it is given, as any snapshot does (`S05`): the scenario's
  clock never jumps. A document advanced from one written in the scenario is not
  restored: a `load` loads a written document. An advance, like a save, is the last
  entry of its instant or is followed by advances and restores only. A refused advance
  names no document.
- **Several controllers.** A scenario with a scene saves its world as a world save (§14.6),
  and a scenario with several controllers saves one of them with `controller`: see
  [World saves](#world-saves). A scenario with one controller is as described here.
- **A kept `Source` value.** A document written in the scenario may name an
  `instigatorGC` that is not `controller`: it is no GC of the world, so it is an
  instigator that no longer exists (§14.3.2). A record of it whose effect makes a late
  `Source` read must keep the value it reads in `sourceLastValues`. Such an effect needs
  an `AttributeBased` magnitude written inline, an engine part, so those scenarios are
  of series E (`E59` to `E61`).
- **A pack world registers what it keeps.** A pack world's snapshot holds the
  Attribute Sets its controller registers, in order, each with the attributes the
  scenario keeps (`pack.attributes`) and no other: the world has no other attribute,
  and a snapshot that named one could not be loaded back into it (`unknown-reference`).
  It writes every Attribute Set its controller registers, a set with none of the kept
  attributes included: that set is written with no attributes.
  Its `grantedAbilities` holds the controller's configuration grants with their
  handles, `lastGrantHandle` with them, and a running record that holds grants has
  `grantHandles`, as an inline world's snapshot does; the `saved` check compares them
  as it does for an inline world (`S44`).
- **Grants are saved with their handles.** The grants no instance holds are the
  document's `grantedAbilities`, in grant order, each with its `handle`; each running
  record that holds grants has their handles in `grantHandles`, in declaration order;
  `lastGrantHandle` is the greatest grant handle the controller issued (§14.2, §14.3).
  A restore gives every grant its handle back, lists the grants in grant order by
  handle whichever step restored them, and issues later grant handles above
  `lastGrantHandle` (§14.4, `S46`, `S49`). Grant handle numbers are the runtime's, as
  effect handles are.

A scenario models effects, not abilities. Where a mechanic belongs to an ability, the
ability's task sequence is written out as timeline entries — `ApplyEffectToOwner`
becomes an application, `RemoveEffectFromOwner` a `remove_at`, a held input the
interval between them — and the entry's `comment` names the ability and the tasks.
Engine seams (a threshold reaction, a region entering) appear the same way, as an
application at the time the seam would fire. A scenario of series E can write a region
itself: see [Scenes, regions and movement](#scenes-regions-and-movement).

`duration` is how far the clock is advanced. Time is in the runtime's tick-time units
(§9.2): a scenario time is the amount passed to the runtime's update, so an engine
that ticks in seconds reads `at: 2` as two seconds and passes it unscaled.

### Expectations

Each entry of `expect` has a `check`:

| `check` | Fields | Asserts |
|---|---|---|
| `state` | one of `at` / `after` / `before`; any of `current`, `base`, `tags`, `all_tags`, `has_tags` | Current Values (§5.3, clamped), Base Values (§5.2), `ExplicitTagCounts` and `AllTagCounts` (§7.2) of the named attributes and tags. A tag count of `0` asserts the tag is not held. `has_tags` lists tags that are held whatever their count: each one's `AllTagCounts` entry is at least 1 (`MatchesTag`, §7.3). |
| `executions` | `effect`, `count`, optional `until` | The number of periodic executions of all instances of an effect, including executions on application, due at or before `until` (default: the whole run). An execution due at the instant its effect expires is counted (§9.3 rule 2). |
| `application` | `id`, `outcome`, `targets` with `made` | What a timeline entry's application did: `applied` (an instance became active, or an Instant effect was applied), `merged`, `queued`, `refreshed` (it made no instance and moved the ends of the running ones, §9.6), or `rejected` (it failed and changed nothing, §9.1). For an entry whose effect declares `area` (an [engine part](#an-area-application)): `made`, with `targets`, or `rejected`, the area application was not made and changed nothing. |
| `events` | `effect`, `sequence` | Every event of one effect, in order, each `{event, at}`: `applied`, `executed`, `expired`, `removed`, `merged`, `queued`, `refreshed`, `rejected`. A queued instance that starts running is `applied` at that moment. `executed` is a periodic execution: an execution on application follows its `applied` at the same time, and an Instant application is `applied` only. A cue notification is not an event of the effect here: the `cues` check observes it. |
| `cues` | `sequence`, optional `cue` | The cue notifications of the controller (§12.4), every one in the order they were sent, or only those of the cue tag `cue`, each `{at, cue, type, effect}`: `type` is `Execute`, `Add` or `Remove`, `effect` the `EffectName` of the instance or application that caused it. The list is compared exactly, as an `events` sequence is. `effect` is optional in an expectation entry: when absent it is not compared, so a check can name the cue without the effect. |
| `active_cues` | one of `at` / `after` / `before`; `cues` | What `GetActiveCues` (§12.4) returns at the moment: one entry per cue tag whose count is at least 1, each `{cue, effect, level}`, the `EffectName` and `Level` of the running instance carrying the tag that became active first, in the order those instances became active. Two tags of one instance are in the order its effect lists them. Compared exactly, in order. `effect` and `level` are each optional in an expectation entry and not compared when absent. |
| `affordable` | `at`, `cost`, `affordable`, `level` | The §8.3 cost check for an Instant cost effect at `at`: its modifiers, read at `level` (the level of the ability's grant, §9.9; default 1), applied to each Base Value in authored order without clamping leave it at or above the attribute's resolved `min` (0 when it has none). |
| `saved` | `save`, any of `effects`, `base`, `grants`, `stream` | The snapshot a `save` entry wrote (§14.2, §14.3). It must validate against `schemas/gc_snapshot.json` and break no rule of §14.4.1 that needs no game data: a `handle` used twice, a `lastEffectHandle` below a `handle`, a running record after a waiting one, `queueIndex` values of one effect that are not `0 .. n−1`, a waiting record with period progress or `grantHandles`, `activationOrder` on some but not all running records or not ascending, a grant handle used twice (a `grantedAbilities` `handle` or a `grantHandles` entry), a `lastGrantHandle` below a grant handle. Its `grantedAbilities` is in grant order, ascending `handle`. Its Attribute Sets are named as under [Saves and restores](#saves-and-restores), in that order. `base` compares `baseValue`s. `effects` is the whole `activeEffects` list, in order; each expected record is compared field by field, and a field it leaves out must be absent from the document, except `handle` and `activationOrder`, which it never writes, and `sourceLastValues`, which it may write (compared within the tolerance, exactly its keys) and which left out asserts nothing. `queueIndex` is written flat for `executionPolicyState`, and `grantHandles` is written as a count: how many grants the record holds. `grants` is the whole `grantedAbilities` list, in order, each compared on `abilityClass`, `level` and `inputId` (absent means absent) and not on `handle`. Each Attribute Set holds exactly the attributes the controller registers. Four keys observe what an advance changes (§14.5): `copies` (whether any `currentValue` copy is present), `activation_order` (`true`: every running record carries an `activationOrder`; `false`: none does), `capture_timestamp` (the `captureTimestamp`, `null` for none) and `last_handles` (an object with `effect` for `lastEffectHandle` and `grant` for `lastGrantHandle`, at least one: an integer is the value the document writes, `null` means the member is absent, a key left out asserts nothing). `stream` is the snapshot's `stream`, the controller stream (§14.3.6): `{"state": "11128187739024068158", "draws": 2}`, `state` as decimal text and `draws` as an integer, both compared exactly (`profile` and `increment` are not). Every snapshot has one (§9.5 rule 3, §14.3.6), so `stream` takes no `null`; left out, it asserts nothing. A scenario whose world has no `seed` does not assert it: that Seed is the runtime's choice. A record of `effects` may hold `stream` in the same shape, the instance's effect stream, or `null`, the record has none (an effect without `executions`); unlike the other record fields, a `stream` left out asserts nothing. A `saved` check names a save or an advance's `as`. In a scenario with several controllers the check reads the document it names. For a snapshot of one controller it is as above. For a world save (§14.6) with `controller` it reads that instance's `snapshot` with the keys above and `regions`: the snapshot's memberships in order, each `{"region": name, "appliedEffects": [positions]}`, a position being the index from 0 of the record in `effects` that the membership names. Without `controller` it reads the world save: `time` (`time`, the world's clock), `instances` (the whole list in order, each `id`, and optional `position` as `[x, y, z]` or `null` for none, `controller` and `team`, which a placement's entry must not have), `order` (the running records of every snapshot in ascending `activationOrder`, each `{"controller", "effect"}`), `copies` (a copy in any snapshot) and `capture_timestamp` (the world save's and every snapshot's, the same; `null`: none has one). A world save must validate against `schemas/world_save.json`, name the scenario's scene, list no `instanceId` twice, hold in each snapshot the `ownerActorId` of its entry, carry an `activationOrder` on every running record and use none twice. An expected record may hold `sourceLastValues` and `capturedAttributes` (`{"source": {…}, "target": {…}}`, each side optional, compared within the tolerance), and has no `instigatorGC` for a record without one. |
| `grants` | one of `at` / `after` / `before`; `grants` | Every grant of the controller, in grant order (§8.1): what `GetGrantedAbilities` (§4.5) returns. Each entry has `ability`, `level` and, when the grant has them, `input` (its `inputId`) and `held_by`: the `id` of the timeline entry whose application created the effect instance that holds the grant (§9.8) — the entry that started or queued it, and for a merge the one that started it. A grant held by an instance no timeline entry applied (a startup effect's, a region's in a scene, or one an expiry applied, §9.2) has `"held_by": null`: the key is there, with no entry to name. A grant no instance holds (the configuration's, or a `grant` entry's) has no `held_by`. The list is compared exactly, in order. One controller, in an inline world or a pack world. |
| `advance` | `as`, `outcome`, `reason` when the document was refused, optional `issues_grant_handles` | What an `advance` entry did (§14.5): `advanced`, or `refused` with no list and nothing changed. A refusal of the document has the §14.4.1 reason; a refusal of a negative `by` has none. `issues_grant_handles` asserts whether the advanced document's `lastGrantHandle` is above the greatest grant handle of its source (its `lastGrantHandle`, or its greatest grant handle when it has none): a record that starts in the gap takes grant handles, also when it expires there (`S59`). It reads an absent `lastGrantHandle` as its §14.4 default, the greatest grant handle of the document (0 when none), in both the source and the advanced document. |
| `missed` | `as`, `list` | The list an advance returned (`MissedExecutions`, §14.5), in order: one entry per instance with at least one listed execution, in the order the instances became active. Each entry is `effect` (the `effectClass` of its `Record`), `apply` (the `id` of the `apply` entry whose application made the instance, as `held_by` names one; `null` for an instance no timeline entry applied, a startup effect's, one an expiry applied or a record of a written document), `first_at` (`FirstAt`: tick time after the capture, not scenario time), `period`, `count` (`Count`, the execution on application included) and `on_application`. `first_at` and `period` are compared within the tolerance, the rest exactly. An entry of the timeline whose instance an entry lists has an `id`. In a scenario with a scene each entry also has `owner`, the controller its `Owner` names: the list is one list for the world save, in the order the instances became active across controllers (`E85`). Optional `expirations`: the second list (`MissedExpiration`), in the order the expiries were processed, each entry `effect`, `apply` (as above), `at` (`At`, tick time after the capture, compared within the tolerance) and `effects` (its `expirationEffects`, in order), and `owner` in a scene; without the key, that list is not compared (`S77`). |
| `load` | `id`, `outcome`, `reason` when refused | What a `load` entry did: `loaded` (the document replaced the state), or `refused` with the reason of §14.4.1 the runtime reported: `unsupported-version`, `malformed`, `unknown-reference`, `content-mismatch`, `clock-mismatch`, `dependency-cycle` or `value-mismatch`. |

An `executions`, `saved` or `missed` check may hold `"report": true` in place of its
asserted values (`count`, the keys of `saved`, `list`): it asserts nothing by itself,
and the runner compares its observation with other observations of the run. Only the
advance pass writes it ([The advance pass](#the-advance-pass)). A reported `saved`
document is still checked as any saved document is, and each entry of a reported list
needs its `effect` and a positive `count`.

Handle numbers are the runtime's: an expected record has no `handle`, and a snapshot
is not compared on its numbers, only on what they do. The same holds for grant
handles: a `grants` check never lists one, and only their order is observed.

The three moments of a `state` check:

- `at: t` — after every event due at or before `t`: applications, executions, expiries
  and removals.
- `after: id` — immediately after that timeline entry was applied, including its
  execution on application, the removal of the oldest instance a `ReplaceOldest`
  application makes (§9.6) and the removals its `removeEffectsWithTags` makes (§9.1),
  and before anything else due at the same instant.
- `before: id` — immediately before that entry is applied, and after everything
  ordered ahead of it at the same instant: at `t = 0` that includes the owned tags and
  the startup effects.

For a `restore` entry, `after` is the state once the restore returned, and `before`
the state it replaced. For a `grant` entry, `after` is the state once `GrantAbility`
returned. For an `ungrant` entry, `after` is the state once `RemoveAbility` returned.

`after` and `before` exist because §9.3 rule 4 orders the events of one instant, and
some rules can only be observed between two of them.

### Order within one instant

Events due at the same time are processed in this order (§9.3 rules 4 and 6):

1. effect applications and `grant` entries, in timeline order (at `t = 0`: owned tags, startup effects, then the timeline);
2. explicit removals (`remove_at`) and grant removals (`ungrant_at`), in timeline order;
3. periodic executions, in the order their instances became active;
4. expiries, in the same order, each followed by the applications of its effect's
   `expirationEffects` (§9.2), after its successor's start and before the next expiry;
5. saves, advances and restores, in timeline order.

Step 5 is what makes a capture close its instant (§14.2): `S03` saves at the instant of
an execution and an expiry, and the snapshot holds neither the instance nor the
execution to come.

Step 2 is §9.3 rule 6: an explicit removal is processed after the applications of its
instant and before the executions, so an effect removed at an instant performs none of
the scheduled executions due at it, and an entry whose `remove_at` equals its `at` is
applied and then removed. `P14` and `P15` pin the second half (a removal at the instant
of an execution, and of an expiry); `B14` and `X19` pin the first (a write and an
application made at the instant of a removal still see the instance). An execution on
application is part of step 1, not step 3: `P16` applies and removes an
`executeOnApplication` effect at one instant, and it has executed once. The removals
an application makes with `removeEffectsWithTags` (§9.1) are part of step 1 too, right
after their application and before the next entry of the instant: `W01` to `W08`.
The applications an expiry makes are part of step 4: they come after the execution due
at the expiry (`F04`) and after the start of a `RunInSequence` successor (`F06`), and an
instance they start ranks after every instance already active. No scenario pins that a
chain makes at most one link in an instant (§9.2): whether two times are the same instant
depends on a runtime's time resolution, so that case is not portable.

An instance that waited in a `RunInSequence` queue became active when it started
running, not when it was queued (§9.6). `X20` pins that for steps 3 and 4, and `X21`
for the tie between two `Override` modifiers of equal `priority` (§5.3). It makes its
grants then too (§9.8 rule 2), after the grants of the instance before it are removed:
`H06` grants by title code while it waits, and its grant comes after that one.

The grants an instance makes and removes follow the order of one instant with no rule
of their own (§9.8): an application at the instant an instance expires holds its grant
alongside the expiring one's for that moment (`H11`), and a `RunInMerge` application
at that instant extends the instance and keeps its grant (`H12`). Placing `ungrant_at`
with the explicit removals is this format's choice: §9.3 rule 6 orders explicit
removals of effects, and `RemoveAbility` is the same kind of call from outside.

Whether two events share an instant is §9.3 rule 7: they do when their due times differ
by no more than the runtime's time resolution. The corpus is written so that the answer
does not depend on that resolution. Due times a scenario means as one instant are equal
in exact arithmetic on the written values (`P13`: 3 × 0.1 against 0.3) or within `1e-15`
of each other (`P04`, whose `period` is the double nearest 1/60), and due times it means
as different instants are at least `0.01` apart.

## Engine parts

The parts below are written in the same format and validated by the same schema, and
the reference implementation runs none of them. A scenario that uses one is of series
E, and a scenario of any other series uses none: the runner enforces both. Without
`--results` the runner fails an E scenario with a message that names the parts it
uses; with `--results` it compares a runtime's observations as for any other scenario.

### Several controllers

`world.controllers` replaces `world.attributes` and `world.owned_tags`, and
`pack.controllers` replaces `pack.controller`, `attributes`, `base_values` and
`startup_effects`. Each is a list of two or more entries, and each entry has an `id`
that the rest of the scenario uses.

```json
"world": {
  "controllers": [
    {"id": "mage", "attributes": [{"name": "SpellPower", "baseValue": 30}]},
    {"id": "dummy", "attributes": [{"name": "Health", "baseValue": 100}], "owned_tags": ["State.Alive"]}
  ],
  "effects": [ ... ]
}
```

```json
"pack": {
  "name": "rpg",
  "controllers": [
    {"id": "hero", "controller": "GC_PlayerCharacter", "position": [0, 0, 0], "team": "heroes"},
    {"id": "rival", "controller": "GC_PlayerCharacter", "position": [2, 0, 0], "team": "rivals"}
  ]
}
```

- An inline entry has `attributes` and optional `owned_tags`. Effects stay in
  `world.effects`, shared by every controller.
- A pack entry has `controller` and the optional `attributes`, `base_values` and
  `startup_effects` of the single-controller form. Two entries may name the same
  configuration: they are two controllers. A pack entry also has:
  - `position`: the controller's spatial anchor (§17.1) as `[x, y, z]`. A controller
    without one has no anchor. A pack controller entry has no `rotation`: its anchor has
    the identity `orientation` and faces `[0, 0, 1]` (§17.1). A placement of an inline
    scene may have one (see [An area application](#an-area-application)).
  - `team`: the controller's `team` (§17.2), in place of the one its configuration
    names. Two controllers with the same `team` are `Allied`, with different teams
    `Hostile`, and a controller without one is `Neutral` to every other. This is the
    default team model: a consumer runs the scenarios with it.
- Declared order is also creation order (§17.2): of two candidates
  equally near, a query returns the one declared first. `E08` pins it.
- Controllers are created in declared order, each one completely (its owned tags,
  then its startup effects, applied by itself to itself) before the next, all at
  `t = 0` and before the timeline.
- With several controllers, every place that means a controller names it; with one,
  none does. The schema enforces both.

| Where | Field | Meaning |
|---|---|---|
| `apply` entry | `target` | The controller the effect is applied to. Required. |
| `apply` entry | `source` | The instigator. Omitted: the target, so the effect is self-applied. |
| `state`, `executions`, `events`, `affordable`, `active`, `cues`, `active_cues` | `controller` | The controller observed. Required. `executions` and `events` are those of the effect's instances on that controller, `cues` and `active_cues` the notifications and the cue state of that controller. |

### An area application

An inline effect of `world.effects` may declare `area` (§17.3), with the field names and
defaults of the entity schema: `shape` (`Sphere` or `Cone`) and `radius` are required;
`halfAngleDeg` (0 to 180) is written with `Cone` and not with `Sphere`; `requireTags`,
`excludeTags`, `affiliation` and `maxTargets` are optional. `radius` has the three forms
of a `duration`: a number greater than 0, a `ScalableFloat` or an `AttributeBased`
object, whose `Source: Target` reads the controller the effect is applied to, and
`Source: Source` the instigator. A pack effect with `area` is an area application as
an inline one is, and every rule of this section holds for it. A scenario is
written so that no expected value depends on a tie between two equal distances, on an
anchor on the surface of a sphere, or on an anchor within one degree of the surface of
a cone.

```json
{"name": "Blast", "durationPolicy": "Instant",
 "modifiers": [{"attribute": "Health", "operation": "Add", "magnitude": -10}],
 "area": {"shape": "Sphere", "radius": 10, "affiliation": "Hostile", "maxTargets": 3}}
```

- **An `apply` entry of such an effect is an area application.** The entry's `target`
  is the controller the effect is applied to: it gives the origin, its anchor, when the
  entry supplies none, and it is what a `radius` with `Source: Target` reads. Its
  `source` is the instigator, in whose name each target is hit. The entry may have an
  `id` and has no `remove_at`: there is no one instance to remove. For the same reason
  no `handle` names it with `held_by`: it creates one instance on each target, and none
  is the entry's. The runner refuses both.
- **`origin`** on such an entry, `[x, y, z]`, is the `EffectContext.WorldOrigin` the
  application supplies (§9.9), and the origin of the query. Omitted: none is supplied.
  It is written on an `apply` of an effect with `area` and on no other entry: nothing
  else in the format reads a `WorldOrigin`.
- **Its `application` check** is `made`, with `targets`: the controllers the effect was
  applied to, in the order of §17.3 rule 5, each `{"controller", "outcome"}` with what
  its own application did (`applied`, `merged`, `queued` or `rejected`). Each target is
  a known controller and is listed once; the runner refuses an unknown one and one
  listed twice. Or it is
  `rejected`: the area application was not made and changed nothing (§17.3 rule 1).
  `made` names an entry whose effect has `area`; `applied`, `merged` and `queued` name
  one whose effect has none.
- **Events.** An `apply` entry whose area application is not made has one `rejected`
  event on the controller its `target` names, as any `apply` entry that fails has: it
  is the format's record of the entry, not an event of the runtime (§17.3 rule 1). An
  area application that a task or a startup effect makes and that is not made has no
  event. One that is made has no event of its own: each target's application has its
  events on that target, and an `events` check of the effect on a controller lists
  what that controller's own applications did.
- **Seeds.** An area application draws nothing itself: an area entry that is
  `rejected` has drawn no seed, unlike a rejected application of an effect with no
  `area`. Each target's application draws its seed at its turn, whatever its outcome,
  from the stream §9.5 rule 3 names; a controller cut by `maxTargets` has drawn none.
- **What a runtime refuses.** A region whose `appliedEffects` names an effect with
  `area` makes a scene a runtime refuses to load, and a `cost` or a `cooldown` with
  `area` an ability it refuses to grant. A scenario writes one only to say so. For the
  region, its only expectation is `{"check": "scene", "loaded": false}`. For the
  ability, no activation of it is expected `activated`, and the scenario states the
  refused grant with an activation of it expected `rejected` or with a `grants` check
  that does not list it. The runner enforces both.

A placement of an inline scene may have a `rotation`, the quaternion `[x, y, z, w]` of
its anchor's `orientation` (§17.1, §18.2): where it faces. It needs a
`position`, and a scenario with a `rotation` has no `save`: no check reads the
`rotation` a world save writes ([Out of scope](#out-of-scope)). The two `rotation` rules
are checked on a scene written in the scenario, inline or as `pack.scene`. A written
document of a `load` may hold `rotation` on an entry; the instance then has that
orientation, the identity without one, and not its placement's (§14.6).

`area`, `origin` and `rotation` are engine parts: the reference adapter refuses an
`area`, inline or a pack effect's. Their expected values are derived by hand in each
scenario's `comment` (`../engine/` `E102` to `E116`).

### An `AttributeBased` magnitude or Duration written inline

In `world.effects`, a modifier's `magnitude` or an effect's `duration` is a number, a
`ScalableFloat` object, or an `AttributeBased` object
with the field names and defaults of the entity schema (§9.4.2):

```json
{"type": "AttributeBased", "backingAttribute": "SpellPower", "source": "Source",
 "coefficient": -1, "preMultiplyAdditive": 0, "postMultiplyAdditive": 0, "snapshot": false}
```

`type` and `backingAttribute` are required. `Source` reads the instigator (the entry's
`source`) and is the default; `Target` reads the controller the effect is applied to.
Nothing restricts the backing attribute: it may change during the scenario, which is
how a live magnitude and a `Snapshot` are told apart (`E02`).

A `duration` is evaluated once, at application, whatever its type (§9.4.2), so
`Snapshot` is accepted on it and changes nothing. One that evaluates to a value that
is not finite and greater than zero fails the application (§9.1, `E13`); a queued
instance evaluates it when it is queued (`E14`).

A pack scenario needs nothing new for this: the pack's effects are read as they are.
The limits under `pack` above (an `AttributeBased` magnitude only when it is constant,
no `executions`, `grantedAbilities` or `area`) are limits of the reference adapter,
and they do not apply to a scenario the reference does not run.

### Ability activation

A `pack` scenario activates the abilities of the pack's entity files. The abilities a
controller holds are the `abilities` of its configuration, at their `level`.

An inline world activates abilities when it writes them in **`world.abilities`**, with the
field names of the ability entity (`schemas/gameplay_ability.json`): `name`, the six tag lists
(`abilityTags`, `blockAbilitiesWithTags`, `cancelAbilitiesWithTags`,
`activationRequiredTags`, `activationBlockedTags`, `activationOwnedTags`), `cost`,
`cooldown`, `instancing`, `maxRange`, `target` and `tasks`, each task a `type` and its `params`
(a `WaitAny` holds its children in `params.tasks`). `$schema`, `asyncValidation` and
`metadata` are not written. The abilities are shared by every controller, as the effects
are. With them, every ability that `world.grants`, an effect's `grantedAbilities`, a
`grant`, an `activate` or an `ungrant` names is one of them, and `cost`, `cooldown` and a
task's `effectClass` name effects of the world; the runner checks both, and
`test_core_conformance.py` checks that every inline ability of the corpus is a valid
ability entity. A scenario may hold an ability a runtime must refuse to grant, such as a
`cost` that is not `Instant` (§8.3): the runner does not refuse it, and the scenario
says what the refusal does (§4.3, §9.8 rule 7; `E47`). An inline world without
`abilities` activates nothing.

A timeline entry is an application (`apply`) or an activation (`activate`):

| Field | Meaning |
|---|---|
| `at` | When the activation is attempted. |
| `activate` | The ability's `name`: `TryActivateAbilityByName` (§4.5, §8.3) on the controller. With two grants of the ability it attempts them in grant order and stops at the first that activates (§8.3). |
| `handle` | Optional. One grant of the ability, activated with `TryActivateAbility` (§4.5) in place of the call by name. It is never a handle number: `{"held_by": id, "entry"?: n}` is the grant held by the instance that `apply` entry's application created, `entry` counting that instance's grants of the ability from 0 in declaration order (default 0); `{"grant": id}` is the grant a `grant` entry made; `{"position": n}` counts the controller's grants of the ability from 0 in grant order (§8.1). |
| `controller` | The controller that activates. Required with several controllers. |
| `target` | Optional. The target given to `TryActivateAbilityByName` (§4.5): the supplied target of §10.8, and the target of the §8.3 range check. |
| `id` | Optional handle that expectations refer to. |
| `cancel_at` | Optional. When the attempt this entry started is cancelled (`CancelAbility`). Nothing happens if the attempt was rejected or the ability has already ended. |
| `seed` | Optional. The `PredictionKey.Seed` of the attempt, `Sub` 0: see [Random streams of several controllers and of activations](#random-streams-of-several-controllers-and-of-activations). |
| `comment` | What the entry stands for. |

Two checks:

| `check` | Fields | Asserts |
|---|---|---|
| `activation` | `id`, `outcome` | What an `activate` entry's attempt did (§8.2): `activated` when it committed and the ability became active, even if its tasks all completed at once and it has ended since; `rejected` when a §8.3 check or the Commit failed and nothing changed. |
| `active` | `at`, `ability`, `active`, `controller` | Whether the controller's grant of the ability has an active attempt after every event due at or before `at`. It is false when the controller holds no grant of the ability. |

An attempt has no reason: `TryActivateAbility` answers with a boolean, and the
specification names no failure codes. A scenario that means "rejected because it is on
cooldown" says so with a `state` check `before` the entry, on the cooldown tag and on
the attribute the cost reads.

For an `activate` entry, the `after` moment of a `state` check is the moment the
attempt returns: after Commit (cost, cooldown, owned tags, §8.4) and after every task
that completes during it (§10.7 rule 2), up to the first task that waits.

Two more timeline entries need abilities, and take an optional `id` and `comment`:

| Entry | Meaning |
|---|---|
| `{"at": 2, "trigger": "Fire"}` | The Input Action `Fire` triggers on the controller (§11.9 rule 4): it attempts each of its grants whose `inputId` is `Fire`, in grant order (§8.1), every one whether or not an earlier one activated. No device, no binding and no buffer: the entry is the trigger. It names its `controller` when there are several. Its `after` moment is after every attempt. A trigger names an Input Action that some grant of the scenario binds. |
| `{"at": 1, "ungrant": "Strike", "handle": {"held_by": "s"}}` | `RemoveAbility` (§4.5) on the grant of the ability that an effect instance holds, named by `held_by` (and `entry`) as for `activate`. The call returns false and changes nothing (§9.8 rule 5; `E50`), so it has no event. A grant no instance holds is removed with `ungrant_at` instead. One controller in an inline world only. |

Both are calls from outside an ability, processed with the applications and activations
of their instant, in file order. Neither has an event of its own in a trace: a trigger's
attempts are ability events whose `timeline` is the trigger's, and a refused
`RemoveAbility` changes nothing. With several grants of one ability, a scenario observes
which ones are active through their owned tags and costs, not through an `active` check.

One more check observes an `ungrant` entry by its `id`, as `application` observes an
`apply` entry:

| `check` | Fields | Asserts |
|---|---|---|
| `ungrant` | `id`, `removed` | What an `ungrant` entry's `RemoveAbility` call returned (§4.5): `true` when it removed the grant, `false` when it changed nothing (§9.8 rule 5; `E50`). |

The harness around the runtime is part of what a scenario means:

- **Presentation tasks complete at once.** No animation, projectile or targeting
  presentation exists, so `PlayMontage`, `PlayMontageAndWait`, `SpawnProjectile`,
  `WaitTargetData` and `WaitConfirm` complete immediately (§10.7).
- **Nothing holds an input or sends a gameplay event.** `WaitInputRelease` therefore
  completes at once (§10.8). A scenario does not activate an ability whose sequence
  waits on `WaitGameplayEvent`, nor one that requires asynchronous validation (§8.8;
  `../behavior/` covers that protocol).
- **A wait is due at its own time.** A `WaitDelay` completes at its activation time
  plus `duration`, whatever the update step (§10.7 rule 7). A scenario therefore
  asserts the time of what follows a wait like any other time, and a consumer may
  advance the clock in any steps. `E05` asserts such times as event times: run it in
  one update and in many.

### Scenes, regions and movement

A scenario may state a scene (§18.3) in place of its controllers. The scene is written
with the field names of the `scene` entity, so a runtime feeds it to its own scene
loader. Its placements are the controllers.

```json
"world": {
  "configurations": [
    {"name": "Soldier", "attributes": [{"name": "Health", "baseValue": 100}],
     "owned_tags": ["Unit"], "startup_effects": ["Wound"], "team": "red"}
  ],
  "effects": [ ... ],
  "scene": {
    "name": "S",
    "placements": [{"controller": "Soldier", "instanceId": "elite", "position": [0, 0, 0],
                    "team": "blue", "startupTags": ["Rank.Elite"], "startupEffects": [{"effectClass": "EliteArmor"}],
                    "attributeOverrides": {"Health": 300}}],
    "regions": [{"name": "Swamp", "shape": "Sphere", "origin": [10, 0, 0], "radius": 5,
                 "filter": {"requireTags": ["Unit"]}, "appliedEffects": ["Slow"], "grantedTags": ["Zone.Swamp"]}]
  }
}
```

- **`world.scene`** replaces `attributes`, `owned_tags` and `controllers`, and needs
  `world.configurations`: the controller configurations the placements name, in the
  format's own keys. A configuration has `name`, `attributes`, optional `owned_tags`,
  `startup_effects` (effect names, applied by the controller to itself at level 1, in
  listed order, §4.3 step 6) and `team`.
- **`pack.scene`** replaces `controller` and `controllers`. It is the `name` of a scene
  entity of the pack (`"pack": {"name": "racing", "scene": "TestTrack"}`), or a scene
  written inline whose `controller`, `startupEffects` entries and `appliedEffects` name the
  pack's entities.
- **A scene** has `name`, `placements` (at least one) and optional `regions`. A
  placement has `controller` and `instanceId`, and optional `position`, `rotation`
  ([An area application](#an-area-application)), `team`,
  `startupTags`, `startupEffects` (entries of `effectClass` and optional `level`, as in
  the scene schema) and `attributeOverrides`. A region has the fields of
  §17.4, and its `filter` has only `requireTags` and `excludeTags`. `extends`,
  `spawnPoints`, `metadata`, `playerIndex` and `enabled` are not written:
  the schema refuses them inline, and the runner refuses a pack scene that extends
  another or has a disabled placement.
- **The placements are the controllers.** The `instanceId` is the controller's id
  everywhere else in the scenario, and declared order is creation order (§17.2).
  `position` is the anchor, and a placement without one is a non-spatial controller
  (§17.1). `team` is the controller's team, and `attributeOverrides` are Base Values in
  place of the configuration's.
- A scene scenario is always written in the several-controllers form, even with one
  placement: every `apply` names its `target`, every `state`, `executions` and `events`
  check its `controller`.

Two timeline entries move controllers and evaluate regions:

| Entry | Meaning |
|---|---|
| `{"at": 2, "move": "car", "to": [45, 0, 0]}` | Sets that controller's anchor. Nothing else happens until the next evaluation. |
| `{"at": 2, "evaluate": "regions"}` | One §17.4 evaluation, processed whole at its place in file order: every entry (regions in declared order, controllers in creation order, each region's `appliedEffects` in listed order, then its `grantedTags`), then every exit in the same order. |

Both take an optional `id` and `comment`. The `after` moment of an `evaluate` entry is
after all its entries and exits. A `move` may also name a controller of the
several-controllers form that has a `position`; an `evaluate` needs a scene.

A scene a runtime must refuse to load (§18.2) is checked with
`{"check": "scene", "loaded": false}`. A runtime observes `{"loaded": false}` for a
scene it refuses and `{"loaded": true}` for one that loads. A
scenario with that check has it as its only expectation, an empty timeline and
`duration` 0, and no trace.

The harness around the runtime is part of what a scene scenario means:

- **Load.** At `t = 0` the placements are created in declared order, each one
  completely before the next: its `attributeOverrides` as Base Values, its
  configuration's owned tags, its configuration's startup effects, its `startupTags`,
  then its `startupEffects` in listed order (§18.2 rule 3). Then membership is
  evaluated once, then the timeline runs.
- **Membership is evaluated at load and at each `evaluate` entry, and at no other
  time.** A runtime with an evaluation cadence of its own turns it off for the run. An
  evaluation reads the current positions. Region effects have no instigator and level
  1 (§17.4).
- **A move is followed by an evaluation.** In a scenario whose scene has regions, the
  last `move` of an instant is followed by an `evaluate` at that instant. The runner
  enforces it.
- **Boundaries are exact.** A position on the surface of a region is written only
  where the test is exact in single and double precision: integer coordinates,
  axis-aligned shapes, 3-4-5 triangles (`E34`). A rotated shape (`E35`) has no point
  near its surface.

The runner checks what the schema cannot: that a placement's `controller` names a
configuration (of the world, or of the pack), that `startupEffects`, `appliedEffects`
and `startup_effects` name effects, that a `move` names a controller with a position,
the move-then-evaluate rule, and that a `scene` check stands alone.
`test_core_conformance.py` also checks that every inline scene of the corpus is a valid
`scene` entity (`schemas/scene.yaml`).

### Random streams of several controllers and of activations

Two keys give Seeds where the single-controller `world.seed` cannot (§9.5 rules 3
and 5). Both are written as `world.seed` is, unsigned 64-bit decimal text, and both
are engine parts.

- **A `seed` per controller.** Each entry of `world.controllers`, and each
  configuration of `world.configurations`, may have a `seed`: the Seed the controller is given when it is created. Its controller stream
  is the stream of that Seed and Sub 0. Placements of one configuration share its
  Seed, so a scene whose controllers need different Seeds names one configuration
  for each. In a world whose effects have `executions`, every controller has a
  `seed`: the schema requires it on each `world.controllers` entry and on each
  configuration. A world with `controllers` or a `scene` has no `world.seed`.
  A pack world has no effect with `executions` (they are refused), so it gives no
  Seed: `seed` exists on `world.seed`, on `world.controllers` entries and on
  `world.configurations` entries only.
- **A `seed` on an `activate` entry.** The `PredictionKey.Seed` of the attempt, with
  `Sub` 0: its activation stream is the stream of (Seed, 0). Without it the attempt
  has no `PredictionKey`, and takes a derived seed from its controller's stream at
  the start of Commit (§9.5 rule 3). A `seed` on any other entry is invalid.
  An `activate` entry with a `seed` either has a `handle`, or names an ability its
  controller holds by exactly one grant at that instant; a scenario does not use a
  `seed` otherwise, since the entry would not say which attempt holds the stream.

Which stream gives an effect its seed follows §9.5 rule 3: an application a Commit or
a task of an activation makes takes it from that activation's stream, every other
application (by the host, by a region, by a startup effect) from the target's
controller stream. `E62` to `E67` pin it. The runner refuses a `seed` above
2^64 − 1.

### Destroying a controller

A timeline entry `{"at": 2, "destroy": "goblin"}` is the title destroying that
controller (§4.3): the request made from outside any operation, so it is carried out at
once, inside the call. It takes an optional `id` and `comment`, and nothing else. It
needs several controllers or a scene, and names one of them.

- **The cleanup is the call.** Its `after` moment is once the whole cleanup of §4.3 is
  done; its `before` moment is the state it found. It is processed with the timeline
  entries of its instant, in file order, so an application or an activation written
  before it at the same instant still finds the controller.
- **The id stays in the scenario.** After the entry the controller no longer exists,
  and its id may still be named: by checks, which read its final state (no effect, no
  tag, its Attributes at their Base Values with no modifier, an `active` check false);
  and by an `apply`, as `target` or as `source`, and an `activate`, which are then
  `rejected` and change nothing (§4.3, §9.1). A `move` or a `trigger` does not name it
  afterwards; the runner refuses both. A second `destroy` of it does nothing.
- **What the format observes of the cleanup.** An `events` check of the destroyed
  controller lists the `removed` of every instance it held at the entry's time, and
  nothing that a waiting instance starting would add (§9.6 rule 5). Every instance on
  another controller goes on (§9.9). The order of the removals across instances, and
  of the attempts cancelled before them, shows in a trace only.
- **What it does not observe.** The grants of a controller are observed with a
  `grants` check, which is written with one controller only; a destroyed controller's
  lack of grants shows as a rejected `activate`. A request made from inside an
  operation (§4.3, a threshold reaction that destroys) has no entry.

A runtime's driver calls the runtime's destruction of the GC for the entry, and maps the
id to nothing afterwards: an `apply` or `activate` that names it is made through the
runtime's calls on the destroyed GC (or, for a runtime that frees the object, through
whatever stands for it), and their outcomes are observed as for any other entry.

### Unloading a scene

A timeline entry `{"at": 3, "id": "out", "unload": "Camp"}` is the title unloading the
scenario's scene (§18.3): the request made from outside any operation, so it is carried
out at once, inside the call. It takes an optional `id` and `comment`, and nothing
else. It needs a scene, and names it by its `name`.

- **The unload is the call.** It is processed with the timeline entries of its instant
  in file order, as a `destroy` is. Its `before` moment is the state it found, and its
  `after` moment is once the whole unload is done. It destroys every controller that
  is the instance of one of the scene's placements and exists, then removes the
  scene's regions: a controller that stays and is still a member of one leaves it as
  by an exit (§17.4).
- **Afterwards.** Each controller the unload destroyed is as after a `destroy`: its id
  may be named by checks, which read its final state, and by an `apply` or an
  `activate`, which are then `rejected`. A controller the unload did not destroy (one a
  world save created from a `controller`, also under a placement's id, §14.6 rule 2)
  goes on as before. An `evaluate` is allowed and finds no region.
- **A second `unload`.** An `unload` of a scene that is not loaded does nothing and has
  no event, `unloaded` included.
- **The writing rules.** From an `unload` to the next `restore` or `load` that is
  accepted, no `move` and no `trigger` names the instance of a placement, and there is
  no `save`: a capture is refused then, and the format has no refused save. A `load`
  expected `refused` is not written there either: the format has no refused world load
  into an unloaded world, since a driver that loads the scene first could not undo it
  unobserved. A `restore` or an accepted `load` after an `unload` is a world load, and
  afterwards every id names the instance of the loaded world, as after any world load;
  an id its document lists with `controller` names the instance of no placement. The
  runner enforces these rules.
- **The driver.** For a `restore` or a `load` after an `unload`, a driver whose
  runtime needs the scene in place before a world load loads the scene first, with no
  evaluation of membership, then makes the call. Nothing of that scene load is
  observed: its events (`applied`, `executed`, `entered`, any other) are in no trace,
  no `events` check and no `executions` count. The driver makes the unload call and
  records `unloaded` when the call returns: it is a step of the run, not a
  notification, and an unload carried out inside its call tells its host nothing
  (§18.3).
- **What the format does not write.** A request made from inside an operation has no
  entry, as for `destroy`: an unload deferred inside an operation, its completion
  notice, a second unload while one is queued, a world load that drops a queued unload
  and a detached instance are not written in this format.

An `unload` is an engine part (`../engine/` `E117`, `E118`).

### World saves

A scenario with a scene saves its world, and a scenario with several controllers and no
scene saves one controller at a time. `controller` on a `save` entry tells the two
kinds apart. Nothing else is new in the timeline.

| Entry | In | Meaning |
|---|---|---|
| `{"at": 2, "save": "w"}` | a scene scenario | Capture the world as a `WorldSave` named `w` (§14.6). |
| `{"at": 2, "save": "s", "controller": "ally"}` | several controllers and no scene | Capture that controller alone as a `GCSnapshot` named `s` (§14.2). |
| `{"at": 5, "restore": "w"}` | both | Load the named document. A world save replaces the world (§14.6). A snapshot replaces the state of the controller it was captured from (§14.4). No `controller` key: the document says which. |
| `{"at": 5, "id": "game", "load": {…}}` | a scene scenario | Load the `WorldSave` written as the value: loaded, or refused with a reason of §14.4.1 and the world left as it was. Optional `expected_time`: the expected time the host gives the load, its own count of tick time for the save (§14.6 rule 10); a `time` that is not it refuses the load (`clock-mismatch`, `E134`, `E135`). Without it the load is given none. |
| `{"at": 7, "advance": "w", "by": 5, "as": "late"}` | a scene scenario | Advance the named world save, or a `WorldSave` written as the value, as one document (§14.5). `timestamp` as for one controller. |

A `save` of either kind takes no `timestamp`, as with one controller. In this format
only an advance with `timestamp` gives a document a known `captureTimestamp`, so a
`capture_timestamp` check of a number reads a document an advance made.

- One namespace for the names of saves of both kinds and for `as` names.
- In a scene scenario every `save` is a world save, and a `load` or an `advance` takes a
  world save only: a named one, or a `WorldSave` written as the value.
- A scenario with several controllers and no scene has `save` with `controller` and
  `restore` only: no `load`, no `advance`. `world.controllers` and `pack.controllers`
  have no scene and no configuration names, so they have no world save.

The harness around the runtime is part of what a world save means:

- **A world save is a document.** The runtime writes a `WorldSave` that validates against
  [`schemas/world_save.json`](../../schemas/world_save.json). Its `scene` is the scene's
  `name`, each `instanceId` is a controller's id, and each snapshot's `ownerActorId` is that
  id. In an inline world every controller registers one Attribute Set, named
  `attributes`, with the attributes of its entry or configuration, however many
  configurations the world has. `attributes` is the format's name, not a rule on how a
  runtime names its sets: a driver may map names at the document boundary, in the
  documents it reports and in those it loads. A record another
  controller instigated names that controller's id in `instigatorGC`; one a region applied
  has no `instigatorGC` (§14.3.2). An `apply` without `source` is self-applied: the
  target applies it to itself, and its record's `instigatorGC` is the target's id.
- **Scenario time and the world's clock.** Scenario time never jumps: every `at`,
  `remove_at`, `until` and event time is the sum of what was passed to the runtime's update.
  The world's clock reads 0 at the scene load, and a world restore or load sets it to the
  document's `time` (§14.6). From a restore or load at scenario time `t` of a document with
  `time` `T`, the world's clock is scenario time less `t − T`: a driver whose runtime
  reports times on its clock adds `t − T` to them. Only the `time` of a `saved` check is on
  the world's clock (`E80`, `E81`). A snapshot of one controller has no `time`: restoring
  it moves no clock (`S05`).
- **A world restore or load replaces every controller.** From it on, each id names the
  instance of that `instanceId` the document lists: another GC of the same identity
  (§4.2). An id the document does not list names no controller from then on, and no entry
  and no check names it at a later moment. A controller destroyed before a save is not in
  it; one destroyed after it exists again once the save is restored (`E80`). An `events`
  or `executions` check is by identity: it lists what happened on every GC that held the
  id, before the load and after. A driver that observes the GCs registers again on the new
  ones once the runtime tells its host that the load has completed (§14.6).
- **Nothing happens at a load but the load.** No region is evaluated, no startup effect is
  applied, and no event but `restored` or `loaded` is emitted. The next evaluation is the
  next `evaluate` entry.
- **Seeds.** A world load creates its instances, and the driver gives each, a placement
  or not, the Seed of its configuration, as at the scene load (§14.6). A snapshot with a
  `stream` then replaces that stream; one without leaves it (`E79`).
- **Anchors.** A world save holds the anchor each controller has: the placement's
  `position` until a `move`, then the last `move`. A load gives each instance the anchor of
  its entry, and none without a `position` (§14.6); the driver reports no position
  at a load (`E82`).
- **An instance that is no placement.** A world save written in the scenario may list an
  instance the scene does not place, with `controller`, the name of a configuration of the
  world, and optional `team`. Its `instanceId` is a controller id from the load on, written
  as any id (`E81`).
- **A refused load changes nothing**, in any controller (§14.4.1; `E87` to `E97`). Every
  refused document holds exactly one fault.
- **The writing rules are those of one controller.** A `save` is the last entry of its
  instant or is followed by advances and restores only; a `restore` or a `load` is the last
  entry of its instant; no `apply` falls between a save and a later restore of it. A `move`,
  an `evaluate`, a `destroy` and an `activate` may. A document advanced from one written in
  the scenario is not restored.
- **The list of an advance is one list.** An advance of a world save returns one list
  for the document, in the order the instances became active across controllers. Each
  entry has `owner`, and its handle is read on the controller `owner` names: handles
  repeat across controllers (`E85`).
- **One controller's snapshot.** A `save` with `controller` captures that controller
  alone, and its `restore` replaces that controller's state in place: the same GC, as with
  one controller. The other controllers are not touched. The restored instances rank after
  every instance already active in the world (§14.3.5, `E100`), so such a restore is not a
  round trip of the world.

### Order within one instant, with engine parts

Events due at the same time are processed in this order (§9.3 rules 4 and 6, §10.7
rule 8):

1. timeline entries, in file order: applications, activations, input triggers,
   `ungrant` calls, moves, region evaluations, destructions and unloads alike;
2. explicit removals (`remove_at`) and cancellations (`cancel_at`), in timeline order;
3. the waits due at that instant, in the order they began waiting, each followed at
   once by the tasks after it, up to the next task that waits;
4. periodic executions, in the order their instances became active;
5. expiries, in the same order;
6. saves, advances, restores and loads, in timeline order.

Step 6 is what makes a capture close its instant for the whole world (§14.6).

With several controllers this is one order for all of them, not one per controller
(§9.3 rule 4): every execution due at an instant, on any controller, comes before every
expiry due at it. `E07` pins it with a buff that expires on one controller at the
instant an execution on another reads it.

An evaluation at an instant therefore precedes the waits, executions and expiries due
at it: in `E33` an evaluation at the instant a buff expires still sees the buff's tag.

Steps 1 and 2 are the calls made from outside an ability, and they come before a wait
due at the same instant: in `E05` an application made at the instant a wait is due
still sees the tag that the wait's next task removes. Step 3 comes before steps 4 and
5: in `E06` a meal whose wait is due at the instant of a hunger decay is eaten first.
A wait on a tag completes immediately after the event that meets its condition,
wherever that event is in this order (§10.7 rule 9).

A `destroy` entry is one call of step 1: its whole cleanup is done before the next
entry, so the controller performs none of the waits, executions and expiries due later
at that instant (`E53`). Its instances end as `removed`, not `expired`.

## Tolerance

Numbers — attribute values and event times — are equal when they differ by at most
`1e-9` absolutely or `1e-9` relatively, whichever is larger. Every expected value is a
short decimal; the tolerance only absorbs binary floating-point residue
(`1.0 × 0.4 × 1.1` is `0.44000000000000006`). Tag counts, execution counts, outcomes,
event names and booleans are compared exactly, and a boolean is never a number.

A runtime that uses single-precision floats will not meet `1e-9` on every value; it
compares with its own documented tolerance and says so. The runner takes that
tolerance with `--results`:

```sh
python scripts/run_core_conformance.py --results observed.json --rel-tol 1e-5 --abs-tol 1e-5
```

`--rel-tol` and `--abs-tol` replace the two `1e-9` bounds for attribute values and
event times; everything else is still compared exactly. Neither can go below `1e-9`,
and neither is accepted without `--results`: the reference implementation is always
held to the corpus's own tolerance. A run at a looser tolerance says so in its summary
line (`core conformance (results, rel-tol 1e-05, abs-tol 1e-05): ok — …`), and a
conformance claim quotes that line.

## Consuming the corpus

For each scenario:

1. Build one Gameplay Controller from `world`, or from the pack's entity files as
   described under `pack` (several, or a scene, for a scenario of series E).
2. Apply the timeline and advance the clock to `duration`. Any update step is valid:
   §9.3 requires the same result for one update of 1.0 as for ten of 0.1.
3. Evaluate each entry of `expect`.

For cues an adapter also needs to give the runtime each effect's `gameplayCues`, to
record every cue notification of the controller in the order it was sent, with the
time and the `EffectName` of its `CueContext`, for a `cues` check, and to read
`GetActiveCues` (§12.4) for an `active_cues` check.

For grants an adapter also needs:

- to grant the world's `grants` at creation and each `grant` entry with `GrantAbility`,
  keeping the handle it returned for the entry's `ungrant_at` (`RemoveAbility`);
- to read `GetGrantedAbilities` (§4.5) for a `grants` check, and to map each grant an
  instance holds (`SourceEffect`, §8.1) to the timeline entry whose application
  returned that instance's handle: that entry's `id` is `held_by`. A grant held by an
  instance no timeline entry applied (a startup effect of a pack controller, an
  instance an expiry applied) has
  `held_by` null, and a grant no instance holds has no `held_by` key: the two must not
  be confused;
- to give a runtime's abilities for the names an inline world uses: an inline core
  world has no ability entity, so the adapter makes one per name, with no cost, no
  cooldown and no task, which the runtime grants and never activates here;
- for a pack world, to create the controller from its configuration with the pack's
  real abilities: the runtime makes the configuration's `abilities` itself, at
  creation and before the startup effects, and a pack effect's `grantedAbilities`
  grant as an inline effect's do. Nothing activates them in a core scenario.

For an `advance` entry an adapter also needs:

- the runtime's `AdvanceOfflineTime` (§14.5) on the document the entry names: the
  document a `save` wrote (as the runtime wrote it), an earlier advance's result, or the
  written document, with `by` as `elapsed` and `timestamp` when the entry has one. The
  source document is not changed, and the controller is not touched;
- to keep the result under `as` for a later `restore`, `advance` or `saved` check, and
  to report `{"outcome": "refused"}` (with the §14.4.1 reason when the document check
  refused it) when the advance refused;
- for a `missed` check, to map each entry's `Record.Handle` to the timeline entry whose
  application returned that handle, as for `held_by`: that entry's `id` is `apply`, and
  an instance no timeline entry applied (an instance an expiry applied included) is `null`.

For abilities written inline (`world.abilities`, an engine part) an adapter also needs:

- to give the runtime each ability as written, the same way it reads an ability entity
  file, so that the runtime refuses what it must refuse (§8.3, §10.7) and reports it;
- to activate by name with `TryActivateAbilityByName`, and by grant with
  `TryActivateAbility` on the handle a `handle` names;
- to deliver a `trigger` entry as the Action triggering on the controller (§11.9 rule 4),
  with no device in between, and an `ungrant` entry as `RemoveAbility` on the handle its
  `handle` names.

Compare the results yourself, or write the observations to a file and let the runner
compare them:

```sh
python scripts/run_core_conformance.py --results observed.json
```

`observed.json` is `{scenario id: [observation, …]}` with one observation per entry of
`expect`, in order. A failure names the entry as `expect[n]`, counted from 1. An observation carries the asserted keys of its expectation:

| `check` | Observation |
|---|---|
| `state` | `{"current": {attribute: number}, "base": {…}, "tags": {tag: integer}, "all_tags": {…}}` — the keys the expectation has, each with at least the names it lists; for `has_tags`, `all_tags` also carries the `AllTagCounts` entry of each listed tag |
| `executions` | `{"count": integer}` |
| `application` | `{"outcome": "applied" \| "merged" \| "queued" \| "refreshed" \| "rejected"}`; for an area entry `{"outcome": "made", "targets": [{"controller": id, "outcome": …}, …]}`, the targets in order, or `{"outcome": "rejected"}` |
| `events` | `{"sequence": [{"event": …, "at": number}, …]}` |
| `cues` | `{"sequence": [{"at": number, "cue": …, "type": "Execute" \| "Add" \| "Remove", "effect": …}, …]}`, only the expectation's `cue` when it has one. Always reports `effect`, even when the expectation leaves it out |
| `active_cues` | `{"cues": [{"cue": …, "effect": …, "level": integer}, …]}`. Always reports `effect` and `level`, even when the expectation leaves them out |
| `affordable` | `{"affordable": boolean}` |
| `activation` | `{"outcome": "activated" \| "rejected"}` |
| `active` | `{"active": boolean}` |
| `ungrant` | `{"removed": boolean}` |
| `scene` | `{"loaded": false}` when the runtime refused the scene, `{"loaded": true}` when it loaded it |
| `saved` | `{"document": <the GCSnapshot the save wrote>}`; in a scene scenario the whole `WorldSave`, also when the check has `controller` |
| `grants` | `{"grants": [{"ability": …, "level": integer, "input"?: …, "held_by"?: id \| null}, …]}`, every grant in grant order |
| `load` | `{"outcome": "loaded"}`, or `{"outcome": "refused", "reason": …}` |
| `advance` | `{"outcome": "advanced", "issues_grant_handles": boolean}`, or `{"outcome": "refused"}` with `"reason": …` when the document check refused it |
| `missed` | `{"list": [{"effect": …, "apply": id \| null, "first_at": number, "period": number, "count": integer, "on_application": boolean}, …], "expirations": [{"effect": …, "apply": id \| null, "at": number, "effects": [name, …]}, …]}`; in a scene scenario each entry also has `"owner": id` |

Every scenario must be present; a missing, extra or short entry fails.

## Run traces

A check observes one moment. A _trace_ is the whole run: every event, in the order it
was processed, each with the complete state after it. It is what a viewer replays and
what a grader keeps, and it means the same thing in every runtime.
[`trace.schema.json`](trace.schema.json) defines it.

```json
{
  "scenario": "P01-duration-over-period-executions",
  "duration": 12,
  "initial": {"current": {"Health": 100}, "base": {"Health": 100}, "tags": {}},
  "events": [
    {"at": 0, "event": "applied", "effect": "GE_Poison", "timeline": 0,
     "state": {"current": {"Health": 100}, "base": {"Health": 100}, "tags": {}}},
    {"at": 1, "event": "executed", "effect": "GE_Poison",
     "state": {"current": {"Health": 95}, "base": {"Health": 95}, "tags": {}}}
  ]
}
```

- **State.** `current` and `base` hold every registered attribute; `tags` holds
  `ExplicitTagCounts` (§7.2), every tag held with its count. A state is complete, not a
  difference: a reader can start at any event.
- **`initial`** is the controller once created and before its startup effects: its
  Base Values and its owned tags (§4.3 steps 1 to 5).
- **Events** are in processing order. The specification fixes that order (§9.3 rules 4
  and 6, §10.7 rule 8), and due times are exact, so a trace does not depend on the
  update step: two conforming runtimes produce the same trace.
- **Effect events** carry `effect` and one of the names of the `events` check:
  `applied`, `executed`, `expired`, `removed`, `merged`, `queued`, `refreshed`,
  `rejected`. A queued instance that starts running is `applied` at that moment, so every start and every
  end of an instance is an event. A `rejected` event changes nothing and still carries
  the state.
- **Ability events** carry `ability` and one of `activated`, `rejected`, `ended`,
  `cancelled`. `activated` comes when Commit is done (§8.4): after the `applied` events
  of the cost and the cooldown, and with the activation's owned tags in its state.
  `ended` and `cancelled` come after the owned tags are removed. A wait that completes
  has no event of its own: what its next tasks do has.
- **Grants.** In a scenario whose world can hold a grant (configuration grants, an
  inline world's `grants` or a pack controller's `abilities`, an effect with
  `grantedAbilities` or a `grant` entry), every state,
  `initial` included, has `grants`: the list a `grants` check observes, in grant order,
  except that `held_by` is the timeline position of the holding application, not its
  `id`, so an entry without an `id` can be named, and null, as in a check, for a grant
  held by an instance no timeline entry applied (a startup effect's, one an expiry applied). No other trace has the key. A grant
  an effect makes or removes has no event of its own (§9.8 rule 10): it shows in the
  state of the application's `applied` event and is gone in the state of the
  `expired` or `removed` event. A `grant` entry has one `granted` event and its
  `ungrant_at` one `ungranted` event when it removed the grant; both carry `ability`,
  the grant's ability, and `granted` carries `timeline`.
- **An event is a step.** A trace event is a step of the processing with the state
  after that step, not a notification to the host: an application with an execution
  on application has two steps, `applied` (its grants made, the execution not yet)
  then `executed`, while the host's notifications of it are dispatched after both
  (§9.8 rule 1, `H15`). A runtime produces a trace by recording after each step, not
  from its host notifications.
- **Cue notifications.** Each notification of §12.4 is one `cue` event, immediately
  after the effect event that caused it: an Instant application's `applied`, an
  `executed`, the `applied` of an instance that became active (a queued one when it
  starts), an `expired` or a `removed`. It carries `effect` (the `EffectName`), `cue`
  (the tag), `type` (`Execute`, `Add` or `Remove`), the `timeline` of the event that
  caused it when that event has one, `controller` when there are several, and the
  state of that event. A periodic application with an execution on application is
  `applied`, the `Add` events, `executed`, the `Execute` events. The tags of one event
  come in the order its effect lists them. A `rejected`, `queued`, `merged` or `refreshed`
  event has no `cue` event. No `Level`, instigator or `EffectContext` is written. A restore or a
  load sends no notification: from it on the counts are those of the instances it
  restored, so a restored instance that ends later sends `Remove` when the count goes
  1 → 0. A trace has `cue` events only when an effect of the world lists
  `gameplayCues`.
- **Generated effects have no event.** The effects a runtime generates for a
  controller's owned tags and for an ability's owned tags (§9.7) have no name. Their
  tags show in `initial` and in the state of `activated`.
- **`timeline`** is the position, from 0, of the timeline entry that directly caused
  the event: an application and its execution on application, an activation and its
  Commit, a save, a restore, a load. The removal a `ReplaceOldest` application makes is one
  of them: the `removed` event of the instance it replaces and the cue events of that removal
  carry the entry's index, and under `RunInSequence` so do the successor's `applied` event and
  the execution and cue events of its start. So are the removals an application that lists
  `removeEffectsWithTags` makes (§9.1): each `removed` event and the cue events of those removals
  carry the entry's index. It is absent on everything that follows later and on
  startup effects: the events of the applications an expiry makes (`expirationEffects`, §9.2),
  and of the instances they start, have no `timeline`.
- **Saves and restores.** A `save` entry has one `saved` event and a `restore` entry
  one `restored` event. Each carries `save`, the snapshot's name, not `effect`, and the
  state after it. A restore has no other event: no `applied`, no `executed`. A
  restore at the instant of its save has the state of the `saved` event before it.
- **Loads.** A `load` entry has one event: `loaded` or `refused`. It carries `load`,
  the entry's `id`, not `effect`, and `refused` also carries `reason`. `loaded` is
  the only event of a load, as `restored` is of a restore. The state of `refused` is
  the state of the event before it.
- **Advances.** An `advance` entry has one event: `advanced`, or `refused` when it
  returned no list. It carries `advance`, the entry's `as`, not `effect`, and its
  `timeline`; `refused` carries `reason` when the document check refused it, and no
  `reason` for a negative `by`. The state is the state of the event before it: an
  advance changes nothing in the controller. The list is not in the trace: the `missed`
  check observes it.
- **World saves.** The events are the same: `saved`, `restored`, `loaded`, `refused`,
  `advanced`, each with `save`, `load` or `advance` and its `timeline`. An event of a world
  save has no `controller`: it is of the world. An event of one controller's snapshot has
  that `controller`. Times are scenario time, also after a load that set the world's clock.
  `states` after a `restored` or `loaded` event of a world save holds exactly the instances
  the document lists, each with its `position` when it has an anchor and its `regions`; an
  instance that is no placement has no `initial_states` entry and appears there. An
  identity the load ended and the document does not list is absent from that event's
  `states` and from every later one. A world restore or load has no other event: no
  `applied`, no `removed`, no `entered`, no `left`, no `moved`.
- **Several controllers.** `initial_states` replaces `initial`, and every event has
  `controller` (the controller the effect is on, or that owns the ability) and
  `states`, the state of every controller after the event, in place of `state`. With
  one controller no key names one, as in a scenario. Controllers are created in
  declared order, each with its startup effects before the next, so a startup event of
  one controller comes before a later controller exists. `states` holds every
  controller all the same: one that is not created yet shows its `initial_states`
  entry.
- **Scenes.** A scene scenario has `initial_states`, one entry per placement, also when
  there is one. A state has `position` when the controller has an anchor, in every
  scenario with a scene or without one, and no `position` key when it has none. In a
  scene scenario it also has `regions`: the names of the regions it is a member of, in declared
  order. `initial_states` shows the `attributeOverrides` as Base Values, the
  configuration's owned tags, `position` and `regions: []`. A placement's `startupTags`
  have no event; they show in the state of the next event.
- **Destruction.** A `destroy` entry has the events of its cleanup (§4.3), in its
  order: the cancellation of each of the controller's active attempts, in attempt
  order (§8.6), each with the events of its cleanup tasks and then its `cancelled`;
  the `removed` events of the effect instances left on it, the waiting ones first in the
  order they were applied, then the running ones in the order they became active (§9.6
  rule 5); then the `ungranted` event of each remaining grant that had a `granted`
  event, in grant order (none today: a `grant` entry is written with one controller
  only); then one `destroyed` event, which carries no `effect`, `ability` or `region`.
  Every one of them has the entry's `timeline` and the destroyed controller as
  `controller`. From `destroyed` on, the controller's entry in `states` is its
  final state: its Base Values as `current` and `base`, no tags, `grants: []` where
  states have grants, no `position` (it has no anchor, §4.3 step 5) and `regions: []`
  in a scene. An `apply` naming it afterwards, as target or source, has one `rejected`
  event on the controller it names as target, and an `activate` one `rejected` event
  on the controller that activates, as any application or activation that fails: a
  trace event is a step of the run, not a notification to the host.
- **Unload.** An `unload` entry of a loaded scene has the `destroyed` events of the
  scene's placed instances that exist, in creation order (after a world load, the
  order of the document's `instances`), each after the events of its own cleanup as
  for a `destroy`; then the `removed` and `left` events of the exits of the
  controllers that stay from the regions the unload removed, in the order of an
  evaluation's exits; then one `unloaded` event, which carries no `controller`,
  `effect`, `ability` or `region`. Every one of them has the entry's `timeline`, and
  they are contiguous. `unloaded` is the step at which the call returns, not a
  notification: an unload carried out inside its call tells its host nothing (§18.3).
  An `unload` of a scene that is not loaded has no event. The runner checks this order
  in every trace, with no reference run.
- **Area applications.** An area entry has the events of its targets' applications,
  in target order, each with the entry's `timeline` and its target as `controller`;
  one that is not made has the one `rejected` event. The area application has no
  event of its own. When a target's effect is `ReplaceOldest` at its cap, the events
  of the removal that target's application makes have the entry's `timeline` too, and so do
  those of the removals its `removeEffectsWithTags` makes on that target.
- **Region events.** A `move` entry has one `moved` event, with the new `position` in
  its state. An evaluation has, for each entry, the effect events of the region's
  `appliedEffects` (`applied`, `rejected`, `merged`, `queued`, `refreshed`, each with its execution
  on application), then `entered` with the region's `grantedTags` in its state; for
  each exit, the `removed` events in the order the region applied them, then `left`.
  `entered` and `left` carry `region`, not `effect`. `entered` comes even when every
  application was rejected. Their `timeline` is the index of the `evaluate` entry, and
  is absent for the evaluation at load. The events of the removal a `ReplaceOldest`
  application of the region makes, and of the removals its `removeEffectsWithTags` makes, have
  the same `timeline`. A state's `regions` changes at these events:
  `entered` is the first event whose state lists the region, so the effect events of the
  entry before it do not list it yet; `left` is the first whose state no longer lists
  it, so the `removed` events of the exit before it still list it.

The runner writes the reference implementation's traces, and compares a runtime's
traces with them:

```sh
python scripts/run_core_conformance.py --trace traces/          # write <id>.trace.json
python scripts/run_core_conformance.py --traces observed/       # compare a runtime's
```

Two traces are the same run when they have the same events in the same order, each
with the same names and `timeline`, and when every time and every attribute value is
equal within the [tolerance](#tolerance); tag counts are compared exactly. The
reference implementation runs no scenario with engine parts, so a trace of series E is
validated against the schema and not compared: two runtimes compare theirs with each
other. Reference traces are generated, never written by hand and never stored here.
The expectations of a scenario stay the authority, and a trace adds nothing to them.

A draw has no event of its own. A `Roll` runs inside an execution: a periodic one is
its `executed` event, with the Base Value after the roll in its state, and an Instant
application's is its `applied` event. A trace of series D therefore holds the usual
`applied`, `queued`, `merged`, `rejected`, `executed` and `expired` events; the
streams themselves are not in it.

Not in a trace today: when an instance will expire, random streams, cue handlers and
presentation tasks.

## The round-trip pass

A save is faithful (§14.1): a world captured at an instant and restored from the
capture produces, from the same later calls, the same later events as the world that
was never saved. So every scenario is also a test of §14.1. The round-trip pass runs it
again with a save and an immediate restore of that save inserted, and requires what
the plain run gives. It adds no expected value.

- **Where.** At every distinct `at` of a `state` or `grants` check below the
  scenario's `duration`, all in one run: `{"at": t, "save": "round-trip-<n>"}` and
  `{"at": t, "restore": "round-trip-<n>"}`, numbered from 1 in time order, after the
  last timeline entry of that instant (before the first entry of a later one). They
  follow the [writing rules](#saves-and-restores) of saves and restores: a save and its
  restore close their instant. Ids, expectations and `duration` are unchanged.
- **What is compared.** Every expectation of the scenario, as in the plain run. On the
  reference, also the trace: at each instant one `saved` event of the inserted save,
  then its `restored` event, the restore changing nothing in the state; with these two
  events taken out and every `timeline` position (and `held_by`) read back in the
  plain timeline, the trace is the plain run's, compared as [run traces](#run-traces)
  are. Handle numbers are never observed, so a runtime numbers them as it likes.
- **Which scenarios.** A scenario that already saves, restores or loads is skipped
  (series S and the world-save scenarios of series E pin those cases themselves). A
  scenario with several controllers and no scene is skipped too: it has no world
  save, and saving its controllers one at a time is not a round trip of the world
  (`E100`). A scenario with a scene takes part: the save inserted is a world save and
  its restore a world load (§14.6). Every rule of the pass holds there as for one
  controller. Series D takes part: a save and a restore
  inserted at an instant leave every later roll as it was, so a runtime that saves
  its streams wrongly fails there (§14.3.6, §14.4). No insertion is made at an instant at or
  after the scenario's first `activate` or `trigger` entry (an input trigger attempts
  abilities): a save holds no ability in progress
  (§14.2, as if cancelled at capture), so the continuation rule does not cover an
  attempt that is active there, and dedicated scenarios pin that case. No insertion is
  made at an instant at or after an `unload`: a capture is refused until the next world
  load. A scenario whose scene has a placement `rotation` is skipped: the format's world
  saves do not write one. A scenario left
  with no instant is skipped. The runner prints how many scenarios ran, how many
  insertions it made, and how many scenarios and instants it skipped, by reason.
  The reference implementation runs no scenario with engine parts, a scene included:
  on such a corpus `--round-trip` reports each scenario of the pass as a failure that
  names the part, and `--round-trip-corpus` writes them for a runtime's adapter.

```sh
python scripts/run_core_conformance.py --round-trip                           # the reference
python scripts/run_core_conformance.py --round-trip-corpus rewritten/         # what an adapter runs
python scripts/run_core_conformance.py --results observed.json --round-trip   # a runtime's observations
python scripts/run_core_conformance.py --traces observed/ --round-trip        # a runtime's traces
```

A runtime's adapter takes part as it does for the plain run, on the rewritten
scenarios: `--round-trip-corpus DIR` writes `DIR/<id>.json` for every scenario of the
pass, and the adapter runs them as any scenario with saves and restores. Its
observations are `{scenario id: [observation, …]}`, one per entry of `expect`, for
exactly the scenarios of the pass; its traces are `<id>.trace.json`, the trace of the
rewritten scenario with its `saved` and `restored` events and `timeline` positions in
the rewritten timeline. `--rel-tol` and `--abs-tol` apply as in the plain run. A
conformance claim for §14 quotes the summary lines of both the plain run and the pass.

## The advance pass

An advanced document is exact in its structure (§14.5): it is the capture of a world
loaded from the document and run for `elapsed` with no call, but for the Base Values,
their copies, `executionCount` and the record streams. So a scenario with a quiet
stretch is also a test of §14.5. The advance pass saves the scenario at the start and
at the end of such a stretch, advances the first save by its length, and requires the
second, live, save. It adds no expected value.

- **Where.** For every distinct `at` of a `state` check below the scenario's
  `duration`, `t2`: `t1` is the time of the last call at or before it (a timeline entry,
  a `remove_at` or an `ungrant_at`), or `0`. Saves are inserted at every `t1` and `t2`,
  after the last timeline entry of the instant, all in one run.
- **What is compared.** The document advanced from the save at `t1` by `t2 − t1` and
  the save at `t2`, on every field but `baseValue`, `currentValue`, `executionCount`,
  record `stream`s and `captureTimestamp`: records, order, `remainingDuration`,
  `periodElapsed`, `queueIndex`, handles, grant handles, `lastEffectHandle`,
  `lastGrantHandle`, `grantedAbilities`, and the snapshot's own `stream` (an advance
  draws nothing, and nothing draws in the gap). A runtime's documents may carry
  `stream`s (§14.3.6): they are checked for form as §14.4.1 says, not refused. Handle numbers are compared too: one
  implementation numbers both. The advanced document must pass the load check, and its
  list must hold, effect by effect, as many executions as the live run made in
  `(t1, t2]`.
- **Which scenarios.** A scenario that already saves, restores, loads or advances is
  skipped, and so is one with engine parts, and one whose world has an effect that lists
  `expirationEffects`: an advance lists those applications and makes none (§14.5), so
  its records are not those of live play. Series D takes part: its record `stream`s
  are left out of the comparison (live play draws in the gap, an advance does not), its
  snapshot `stream` is compared. A `t2` with a call at it is skipped (the
  advance makes no call), and so is `t2 = 0`. A scenario left with no `t2` is skipped.
  The runner prints how many scenarios ran, how many comparisons it made, and how many
  scenarios and instants it skipped, by reason.

```sh
python scripts/run_core_conformance.py --advance                            # the reference
python scripts/run_core_conformance.py --advance-corpus rewritten/          # what an adapter runs
python scripts/run_core_conformance.py --results observed.json --advance    # a runtime's observations
```

A runtime's adapter takes part on rewritten scenarios, as in the round-trip pass, and
the runner compares the runtime's documents with each other. `--advance-corpus DIR`
writes `DIR/<id>.json` for every scenario of the pass: an ordinary scenario with the
saves above and, at each `t2` right after its save, `{"advance": <save at t1>, "by":
t2 − t1, "as": "<save at t2>-advanced"}`. An `apply` entry with no `id` gets one
(`advance-pass-apply-<position>`, the entry's position counted from 1 in the timeline
with the saves inserted and before the advances are), so that a list can name it; ids, expectations and
`duration` are otherwise unchanged. Appended to `expect`, for each pair: a `saved`
check of the save at `t2` and one of the advanced document, an `advance` check
(`advanced`) and a `missed` check of it; and, for every effect of the world, an
`executions` check `until` each instant of the pairs. Every added check but the
`advance` one has `"report": true`: it asserts no value of its own, and its
observation is the usual one (`{"document": …}`, `{"list": […]}`, `{"count": …}`).
The saves are `advance-pass-<n>`, `n` counting the saved instants from 1 in time order.
Ids, save names and `as` names that start with `advance-pass-` are reserved for the
pass: it refuses a scenario that already uses one, and finds its own entries by them.

The adapter runs them as any scenario that saves and advances, and reports
`{scenario id: [observation, …]}` for exactly the scenarios of the pass. The runner
compares every expectation as in the plain run, then makes each comparison above on
the runtime's own observations: its advanced document against its save at `t2`, the
load check of its advanced document, and its list against the executions it reports,
`executions` `until` `t2` less `until` `t1`, effect by effect. No count comes from
the reference. `--rel-tol` and `--abs-tol` apply as in the plain run. A trace form of
the pass does not exist: the comparison is of documents, which a trace does not hold.

## Reference implementation

The runner executes scenarios with the simulator bundled with the `ugas-schema-author`
skill (`.claude/skills/ugas-schema-author/scripts/simulate.py`), imported one way: the
runner reads the skill, the skill never imports from `scripts/`. Expectations are
written by hand from the specification and the runner never generates them. When the
simulator and the specification disagree, the specification wins and the simulator is
fixed.

## Out of scope

The first two entries, and live magnitudes below, are out of scope for this corpus and
for the reference implementation, not for the format: see [Engine parts](#engine-parts).

- **Abilities.** Activation checks other than the cost check, Commit, cooldown tags,
  tasks, cancellation and instancing. A scenario writes an ability's effect
  applications out by hand; `../behavior/` covers the activation protocol.
- **More than one controller.** Instigator and target are the same GC. Targeting,
  affiliation, areas, scenes, regions and `Source` versus `Target` captures are not
  exercised. Line of sight, continuous motion and scene composition (`extends`)
  are not written by the format at all.
- **Engine seams.** Execution Calculations (`ExecCalc_*`), except the conformance
  calculation `Roll` (series D), custom magnitude
  calculators, threshold reactions and presentation tasks. A pack whose
  headline number comes out of a calculator is pinned through the inputs the calculator
  reads (see `G08`), not through its output.
- **Live magnitudes.** `AttributeBased` magnitudes that change during a scenario,
  `Snapshot` and `SetByCaller`. A magnitude is a constant or a curve read at the level
  of its application (series M).
- **Levels that come from an ability.** A scenario gives the level of each application
  itself, and an `affordable` check the level of the grant whose cost it checks
  (`M15`). That an activation applies its cost, cooldown and task effects at the level
  of its grant (§9.9) is not exercised here: the reference does not activate abilities.
  `../engine/` `E37` (a grant an effect holds) and `E119` to `E121` (a cooldown, a
  configuration grant and a `grant` entry) pin it.
- **A periodic effect's `Multiply` in the Current Value.** `P10` pins that a periodic
  execution never writes a `Multiply` to the Base Value; it does not pin how that
  modifier shows in the Current Value while the effect is active.
- **A shorter re-application of a merge.** An effect has one `duration`, so a *shorter*
  re-application of a `RunInMerge` effect cannot be written. The corpus pins the
  end-time rule with equal durations (`X05`–`X07`). Merging an `Infinite` application
  into a timed instance is not a missing case: one effect has one `durationPolicy`
  (§9.6).
- **Events.** `OnAttributeChanged` and `OnTagChanged` dispatch counts. Tag *counts* are
  covered; the events derived from them are not.
- **Cues beyond the notifications of one run.** Series Q observes the notifications
  (`cues`) and `GetActiveCues` (`active_cues`) on the tag, type, effect and level.
  Not written: the other `CueContext` fields (`Target`, `EffectContext`, the
  instigator, `time` beyond the event's `at`), cue handlers and the Cue Manager,
  `SyncFromState` and the cues a Cue Manager starts or stops across a save, a restore
  or a world load (§12.4, §14.4, §14.6), the notifications of prediction and replay
  (§13.8.5), and those of an area application's targets beyond what a single-target
  application of each gives.
- **Granted abilities beyond the list of grants.** The format observes which grants
  the controller holds, in which order and held by which instance. Activating them,
  by name or by input, cancelling an attempt when its grant is removed (§9.8 rule 4),
  `RemoveAbility` on a grant an instance holds (rule 5), a removal reached from the
  removal (rule 6) and a refused grant (rule 7) need abilities and are engine parts:
  `../engine/` `E37` to `E52`.
- **The destruction of a controller** (§4.3) needs several controllers, and is an
  engine part: `../engine/` `E53` to `E58`.
- **Replication and prediction.** Also not written: that a client applies none of the
  `expirationEffects` of an instance it ends by an expiry (§13.7).
- **An area follow-up at expiry.** An `expirationEffects` entry that declares an `area`
  needs an instigator and an anchor (§17.3). The instigator carried, and its loss, are
  `../engine/` `E124`.
- **Persistence beyond what the format writes.** A world save is written for a scene
  and one controller of several is saved alone: see [World saves](#world-saves), and
  `../engine/` `E70` to `E99` and `E118` (world saves) and `E100`, `E101` (one controller of several). Not
  written: a GC the host keeps outside the world (§14.6), a load requested inside an
  operation, a snapshot written in the scenario and loaded into one controller of
  several, `rotation`, `extensions`, and Gameplay Cues across a load. Random streams of one
  controller are in the format (`S69` to `S76`); the streams of several controllers and the
  activation streams of abilities are engine parts (`../engine/` `E62` to `E67`; in a world save
  `E78`, `E79`).
- **Update-step independence** is required of a runtime (step 2 above) but cannot be
  expressed in a scenario; test it by running the corpus at several step sizes.
