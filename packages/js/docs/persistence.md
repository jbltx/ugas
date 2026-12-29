# Persistence

Saving and loading gameplay state (spec §14). A save is plain JSON. Load it into a world created from the same game data and continue: the later events are those of the run that never saved. The exceptions are listed under [Not saved](#not-saved).

## API

```ts
import { createWorld, captureController, restoreController, InvalidSavedStateError } from '@ugas/runtime';

const text = JSON.stringify(world.save());               // or world.save({ captureTimestamp })
const fresh = createWorld(world.game, world.sceneName);
fresh.load(JSON.parse(text));
```

- `world.save({ captureTimestamp? })` returns a `WorldSave` (§14.6). `captureTimestamp` is the host's clock reading; it is written only when given. The runtime reads no clock of its own.
- `world.load(data, { elapsed?, expectedTime? })` replaces the world; with `elapsed`, the save is first advanced by that many seconds of offline time (§14.5, `advanceWorldSave`). `expectedTime` is the host's own count of tick time for the save, such as a world tick it keeps beside it: a save whose `time` is not that time is refused (`clock-mismatch`, §14.6), since the next `advance` would run every execution due in the gap. With `elapsed` it is compared with the save as given. The clock is set to the save's `time`. A load evaluates no region and emits no event and no cue. Every instance is a new controller: take them again with `world.controller(id)`. `world.subscribeLoad(listener)` is called once when a load completes, never for a refused one. A host that shows looping cues drains the cues, then reads `world.activeCues()` (§12.4).
- `WorldOptions.actorId(gc)` names a GC the host keeps outside the world, for `instigatorGC` (as `captureController`'s `actorId`).
- A world holds no scene from the completion of its scene's unload (§18.3) until an accepted world load. A world capture of it throws `capture-refused` and changes nothing; its GCs can be captured one by one. While an unload is only queued the scene is unchanged and a world capture works as usual; while an unload is being carried out a capture throws `capture-refused` and a restore or a world load throws `load-too-early`, as inside an operation. A world load into a world that holds no scene is an ordinary world load: the scene's regions and spawn points come back inside the call, and a refused load leaves the world holding no scene. A world load accepted while an unload is queued drops that unload.
- A world save writes an instance as a placement's entry (no `controller` or `team`) only when it is the instance of that placement, a detached one included; any other instance is written with its `controller` and `team`. A world load reads `controller` first: an entry with one is created from it and its `team`, also when the scene has a placement of its `instanceId`, and that placement is then not instantiated.
- A restore or a world load requested while an operation is open, and a world load of a save of another scene the data has, throw a `UgasError` with code `load-too-early` and change nothing. It is not an `InvalidSavedStateError` and has no reason of §14.4.1: make the call again between operations, or in a world of that scene.
- `captureController(gc, { ownerActorId, attributeSets, captureTimestamp?, actorId?, regions? })` returns one controller's `GCSnapshot` (§14.2). `actorId` gives the identity of another controller, for `instigatorGC`.
- `restoreController(gc, snapshot, { ownerActorId, attributeSets, actor?, regions? })` restores it at the controller's current time. The restored instances rank after every instance already active in the group, in record order (§14.3.5). `attributeSetsOf(game, controller)` gives the `attributeSets` of a configuration.
- Playtests: the `save` and `load` steps, and `ugas-play --save` / `--load` ([playtest.md](playtest.md)).

### Capture

- A capture closes the instant first: events due at the current time are processed (§14.2).
- A capture while an operation is open throws `capture-refused` and changes nothing. That is inside a callback during an application, an execution, a removal or an expiry, inside a wait's continuation, or between a `RunInSequence` instance's end and its successor's start. Capture between calls.
- An active ability is saved as if cancelled at the capture (§14.2). The save has no attempt, no `activationOwnedTags` effect, and no instance of an effect that a later `RemoveEffectFromOwner` task names. The live world is not changed and nothing is emitted. A world save applies it to the whole world at once: every derived copy (`currentValue`, `sourceLastValues`) is of that state, also one read from another controller. A lone `captureController` applies it to its own controller only; when this leaves out an instance with modifiers, that snapshot has no `currentValue` copies.
- A capture throws `capture-unsupported` for state a save cannot name: an effect or ability given as an inline definition.
- A capture throws `instigator-without-identity` when a record's instigator exists and has no identity (§14.3.2): another controller that `actorId` does not name. In a world, that is a controller of the group that is not a world instance and that `WorldOptions.actorId` does not name. It changes nothing.
- A capture throws `capture-outside-window` when the time resolution at the clock (`TIME_RESOLUTION`) is not below the period of a running or waiting instance (§14.2, §14.3.3): its record would be one the load refuses as `clock-mismatch`. It is checked before the instant is closed, and changes nothing. `applyEffect` already rejects a periodic effect whose period that resolution does not exceed at the current clock (§9.1 test 6), so this happens only when an instance runs until the clock outgrows its period.

### Refusals

A load checks the whole document before it changes anything. A refused load throws an `InvalidSavedStateError` and leaves the world or controller as it was, with nothing of what it created: no controller number, ordering key, handle, stream word, event, cue or listener call. Its `reason` (also its `code`) is one of the seven of §14.4.1, checked in this order:

| Reason | When |
| --- | --- |
| `unsupported-version` | `version` is not 1. |
| `malformed` | The document does not validate against the package's `gc_snapshot.json` or `world_save.json`, or breaks a rule of the form: a missing or mistyped field, a handle that is not a positive integer or is used twice, `queueIndex` values that are not `0 .. n−1`, a waiting record with period progress or an `activationOrder`, `activationOrder` values that repeat or do not ascend along the running records, a `regions` handle no record has, a `lastEffectHandle` below a `handle`, a `lastGrantHandle` below a grant handle, a running record listed after a waiting one (a load does not reorder them), `activationOrder` on some running records but not all, a field the schema does not list, a grant handle used twice, a grant without `handle`, an empty `grantHandles`, a `grantHandles` on a waiting record, a `stream` whose `state` or `increment` is not a canonical decimal or is above 2^64−1, an even `increment`, a waiting record whose `stream.draws` is not 0. In a world save also: a running record without `activationOrder`, an `activationOrder` or `instanceId` used twice, an `ownerActorId` that is not its `instanceId`. |
| `unknown-reference` | A name the data does not have, or one the target does not have: scene, instance, a region (also one of another scene than the world's), an attribute set or attribute the target controller does not register (also one the game data has), an attribute listed under a set that does not have it, effect, ability no data defines (also as a `sourceAbility`; one the data defines and the runtime refuses to grant is known there, and the instance keeps the name), an `ownerActorId` that is not the target, a world save entry with no `controller` that is no placement of the scene, or a `stream` profile other than `ugas-pcg32-v1`. |
| `content-mismatch` | A record that disagrees with its definition: `durationPolicy`, `period`, `executionPolicy`, two records of one `RunInMerge` effect, a missing captured value, a record whose `instigatorGC` is another GC lacking a `sourceLastValues` entry for an Attribute its late `Source` reads read (whether or not that GC exists here; extra keys are ignored), an unreadable curve, an attribute with no Base Value, a running record whose `grantHandles` are not as many as the grants its effect makes on this runtime, computed again at the load (an absent `grantHandles` counts as none; a refused entry makes none), a `grantedAbilities` entry whose ability the runtime refuses to grant at its saved `level` and `inputId` (§4.3, §8.3), including one the data has but the runtime cannot read. |
| `clock-mismatch` | Times that do not fit the clock the document is restored onto: a running periodic record whose activation time (`clock − periodElapsed − executionCount × period`, §14.3.3) or the clock itself is so far from zero that the time resolution there (`TIME_RESOLUTION`, 1e-12 relative) is not below its period; or a periodic record an advance would run to a clock (its expiry, or the end of the gap) where that resolution is not below its period (§14.5); or, at a world load given `expectedTime`, a `time` that is not that time, checked before any advance (§14.6). |
| `dependency-cycle` | The restored live magnitudes and attribute bounds form a cycle (§9.4.2), followed through every controller they reach. |
| `value-mismatch` | A recomputed Current Value differs from the save's `currentValue` copy by more than 1e-12 (relative, or absolute near zero). |

### Saves of an earlier format

Saves written by `@ugas/runtime` 0.10 and earlier use the PascalCase keys of `@ugas/spec` draft.31 and before. A load does not read them: it refuses one as `malformed`, since it has no `version`, and for a save with `Version` the message says it is in the format before draft.32 and that `convertDocument` converts it. Convert one first with `convertDocument(document, 'gc_snapshot')` or `convertDocument(document, 'world_save')` from `@ugas/spec/format`. `npx -p @ugas/spec ugas-migrate <folder>` converts a folder of YAML and JSON files in place.

## World save (§14.6)

`ugas-play games/arena - --save save.json` with `{"steps":[{"set":{"Key.S":1}},{"advance":1.6},{"set":{"Key.S":0}},{"advance":0.4}]}` writes this (attribute lists shortened):

```jsonc
{
  "version": 1,
  "scene": "Arena",
  "time": 1.9999999999999978,
  "instances": [
    {
      "instanceId": "player-1",
      "position": [0, 0, 7.9999999999999885],
      "rotation": [0, 0, 0, 1],
      "snapshot": {
        "version": 1,
        "ownerActorId": "player-1",
        "attributeSets": [
          { "name": "VitalStatsSet", "attributes": [{ "name": "MaxHealth", "baseValue": 100, "currentValue": 100 }, { "name": "Health", "baseValue": 95, "currentValue": 95 }] }
          // SpellcastingSet, CombatStatsSet
        ],
        "activeEffects": [
          {
            "handle": "1", "effectClass": "LavaBurnEffect", "durationPolicy": "Infinite", "level": 1,
            "periodicState": { "periodElapsed": 0.7666666666666639, "executionCount": 0 },
            "activationOrder": 0
          }
        ],
        "lastEffectHandle": "1",
        "grantedAbilities": [{ "abilityClass": "FireballAbility", "level": 1, "inputId": "Fire", "handle": "1" }],
        "regions": [{ "region": "LavaPit", "appliedEffects": ["1"] }],
        "lastGrantHandle": "1"
      }
    },
    { "instanceId": "goblin-1", "snapshot": { "version": 1, "ownerActorId": "goblin-1", /* ... */ "activeEffects": [], "grantedAbilities": [] } },
    { "instanceId": "goblin-2", "snapshot": { "version": 1, "ownerActorId": "goblin-2", /* ... */ "activeEffects": [], "grantedAbilities": [] } }
  ],
  "extensions": { "@ugas/runtime": { "Tick": 120 } }
}
```

- `time` is the world clock, the clock of the world's group: also when the host advances the group itself (`WorldOptions.group`, `group.advanceUntil`). A load sets the clock to it, it does not advance to it: nothing executes or expires because of it. Records carry remaining durations.
- `instances` are the instances in creation order, which is also the order of the group's members (`group.controllers`). A load creates them in that order. An instance that is not the instance of a placement of the scene has `controller` (its configuration) and `team`; a placement's entry has neither.
- A load ends with exactly the instances the save lists, each created by the load and given its Seed again (`WorldOptions.seeds`, else the runtime's default, the controller's number in the group), then restored from its snapshot. Every controller the world held ends, whether the save lists its identity or not, as a destroyed controller does not exist (§4.3): no event, no cleanup task, no end handler, no cue; its pending attempts are dropped; it leaves the group. A call on it answers as on a destroyed controller. A placement the save does not list is not in the world after the load. An entry with `controller` is created from it and its `team`, with no placement data, also when the scene has a placement of its `instanceId` (that placement is then not instantiated, and its `playerIndex` gives it no player). An entry with no `controller` is read as a placement: when the scene has no placement of that `instanceId` it is `unknown-reference`; a configuration the game does not have is `unknown-reference`. `position` and `rotation` are the instance's anchor: the pose the host last reported, else a placement's `position` and `rotation` (its anchor from creation, §18.2 rule 2); absent when it has none. An entry with no `position` restores an instance with no anchor: the placement's `position` is not read, and a region it is a member of covers it at the next evaluation: it leaves, with the ordinary exit (§17.4). An entry with a `rotation` and no `position` is `malformed`.
- A created instance gets its configuration's `ownedTags` and no `startupTags`. No instance gets its startup effects or abilities again: it has what its snapshot lists.
- A GC the host keeps in the world's group but outside the world is not restored or ended. An accepted load first closes the instant for it, as a capture does: its events due at the current time are processed, as events of the instant before the load, before any instance is created. A refused load closes nothing: the save is checked first, and those events are still due afterwards (§14.6 rule 10). The loaded instances come after it in creation order (§17.2: queries, ties), and their running instances rank after its. It is on the world's clock before and after the load: the load moves it to `time` with every tick-time deadline on it shifted by the same amount, so each remaining duration, period progress, delay wait and cooldown keeps the time it had left. Nothing executes, expires or is emitted, no application is refused because of the load, and its handles, ordering keys, streams and pending asynchronous attempts (on the monotonic clock) stay as they are. Its event log keeps the times it recorded, so an event before the load can carry a later time than one after it, and `executions(effect, until)` counts by those recorded times. Its effects instigated by a world instance lose their instigator, and their late `Source` reads (live magnitudes, magnitudes evaluated at a periodic execution) keep the value their Attribute had just before the load. They are not linked to the restored instance. An ability in progress on such a GC that targets a world instance keeps a target that no longer exists: its task selects nothing, applies nothing and the sequence continues (§10 "Target selection" rule 1).
- An `instigatorGC` names an instance of the save, else a GC outside the world on its clock that `WorldOptions.actorId` names so; a name of neither is an instigator that no longer exists. When a record whose `instigatorGC` names a GC outside the world makes a late `Source` read (a live `Source` magnitude, or an `OnExecution` `Source` capture), no `currentValue` copy of the save is compared (§14.4 step 6): the values it reads at the load are not those of the capture. `restoreController` does the same when such a record's `instigatorGC` resolves to another existing controller. A record with captured values only, or a name that resolves to nothing, leaves the copies compared.
- Cue notifications sent before a load and not drained yet are kept, in order, with the time they were sent with (which can be later than `time`), ahead of any sent after the load. `snapshot.cues` is empty after a load.
- A pending asynchronous attempt (§8.8.1) is dropped at a restore and at a world load: no outcome, no event, no deadline delivered, and a result for it later applies to nothing. Its ID stays known: on the controller restored into, and on the controller of the same identity a world load creates, a request with it is a known ID.
- The spec's valid world save fixtures name scene `SchemaFixture`, which the arena data does not have: `unknown-reference`.
- `activationOrder` ranks every running record of the world in the order it became active (§14.3.5). A world load orders the restored instances of all controllers by it.
- `regions` is per controller: each region it is a member of, with the instances that region applied and that still run or wait. The region's `grantedTags` effect is generated again. The region's `LavaBurnEffect` has no `instigatorGC`: a region is no instigator.
- `extensions["@ugas/runtime"].Tick` is this runtime's tick count. Another runtime ignores it.
- `LavaBurnEffect` executes on application. `executionCount` counts only the scheduled executions, so it is 0 here.

## Controller snapshot (§14.2, §14.3)

The fields are the spec's. Some notes:

- Records are in activation order: the running instances, then the waiting instances of each `RunInSequence` queue, grouped by queue in the order of their running instance, by `queueIndex`.
- `instigatorGC` is present exactly when the instance has an instigator that exists at capture. Absent means none, never self.
- `sourceAbility` names the ability whose Commit (cost, cooldown) or task applied the instance.
- `capturedAttributes` is keyed by side: `{ "source": { ... }, "target": { ... } }`.
- `sourceLastValues` holds the value of each Attribute a late `Source` read reads on another controller (§9.4.2): a live `Source` magnitude, or one evaluated at a periodic execution. So is each `OnExecution` `Source` capture of an Execution Calculation (§9.5). When that controller does not exist at load, the instance has no instigator and every such read uses this value. The load does not check the map's keys: one no read uses is ignored; a record whose `instigatorGC` is another GC and that lacks one a read needs is refused with `content-mismatch`, whether or not that GC exists in the restoring world, so a document is accepted or refused everywhere alike. A record with no instigator, or instigated by its own GC, needs none.
- `lastEffectHandle` is the greatest handle issued, an Instant application's included (§9.9). After a load, new handles are above it. A restore into the controller the snapshot came from takes the sequence back too: a handle issued between the capture and the restore names nothing after it, and its number is issued again (§14.4 step 2).
- `remainingDuration` and `periodElapsed` are in seconds, the unit of the world's `advance`.
- The form is the package's `gc_snapshot.json` and `world_save.json`. A load validates the document against them first; a failure is `malformed`. The loader then checks in code the rules a schema cannot say: unique handles, queue positions, record order, handle and stream bounds. `test/persistence-schema.test.ts` checks that both agree on the package's save fixtures.
- `grantedAbilities` is in grant order, by ascending `handle`; every grant has one. A load restores them in that order.
- `lastGrantHandle` is the greatest grant handle issued. After a load, new grant handles are above it. A restore into the controller the snapshot came from takes the sequence back, as for effect handles (§14.4 step 3).
- `grantedAbilities` lists only the grants no instance holds. A running record has `grantHandles`, in declaration order, exactly when its instance holds a grant; a waiting record has none. A load gives the instance its grants back under those handles, computed again from the effect. Grant order is by handle, whichever step restored a grant.
- The as-if-cancelled capture keeps the grants of a running instance: cancelling an attempt removes no grant. An instance it leaves out is left out with its grants.
- Canonical decimals: a handle is `^[1-9][0-9]*$`; a stream's `state` and `increment` are `^(0|[1-9][0-9]*)$`, the `increment` odd.

### Streams (§14.3.6)

- An instance of an effect with `executions` writes its effect stream on its record as `stream: { profile, state, increment, draws }`. A load gives the restored instance that stream as is: no seed is drawn, and its next execution draws the word it would have drawn without the save. A waiting record's stream has `draws` 0; a `RunInMerge` record's is the stream of its first application.
- Every snapshot writes the controller stream in `stream`, whether or not anything drew from it, a Seed the runtime picked included. A load installs it. A `restoreController` of a snapshot without `stream` leaves the controller stream as it is; in a world load the created instance keeps the stream of its Seed with no word drawn, so a played world and a fresh one draw the same words when the host gives the Seeds.
- An activation stream is never saved: a save holds no ability in progress, and the as-if-cancelled state draws nothing.
- A `stream` on an effect without `executions`, or none on one with them, is `content-mismatch` (§14.4.1). So is a record that lacks the `capturedAttributes` value of an `OnApplication` capture of its calculations, or, instigated by another GC, the `sourceLastValues` value of an `OnExecution` `Source` capture.
- The calculations' `OnApplication` captures are written in `capturedAttributes`, by side, beside those of `snapshot` magnitudes.

## Offline time (§14.5)

`advanceSnapshot(gc, snapshot, elapsed, options?)` and `advanceWorldSave(game, save, elapsed, options?)` move a save on by `elapsed` tick time (seconds here) before it is loaded. The title converts the gap since `captureTimestamp` into tick time; the runtime reads no clock. Both return a new document and leave the input as it is; `gc` or `game` gives the definitions (a `period`, the grants an effect makes).

The advanced document is what a save would write of a world loaded from the document and run for `elapsed` with no call from the host, except that no periodic execution is performed. Its structure is that of live play: records, timers, queue positions, record order and `activationOrder`, handles, grants and memberships. Its values are not: Base Values, `executionCount` and every `stream` are those of the capture, and no event is emitted. The exact way is to load the save and advance the world by the elapsed time.

- A record that expires in the gap is dropped, with its `grantHandles`, and leaves every `regions` entry. The next waiting instance of a `RunInSequence` queue starts then; instances behind a survivor do not move.
- Expiries of one instant are in the order the instances became active, across the GCs of a world save, so records that start at one instant are in the order their predecessors became active. `instances` order plays no part. A record that starts comes after the records running at capture, and takes grant handles above `lastGrantHandle`, which is written, and an `activationOrder` above every one of the document as given when the record it follows had one. A record that starts and ends in the gap took both.
- An advance by more than 0 writes `lastEffectHandle` and `lastGrantHandle` in every snapshot, also in one that had none: each is the value the snapshot as given has or defaults to (the greatest handle), `lastGrantHandle` moved past the grant handles the advance issued. A value of 0 stays absent. An expiry in the gap can drop the record that held the greatest handle, and a default taken from the advanced document would then issue a used handle again.
- The waiting records follow the running ones, grouped by queue in the new order of their running records, `queueIndex` from 0. A world save adds `elapsed` to `time`.
- Times compare as instants (§9.3 rule 7): a record whose expiry is the instant `elapsed` has expired, and an execution due at its own expiry or at `elapsed` is listed. A record that remains has a `periodElapsed` below its `period`, `0` when an execution was due at `elapsed`.
- Once a record of the document has ended or started, every `currentValue` copy of the document is removed, in every snapshot of a world save. `sourceLastValues` stays.
- `captureTimestamp` becomes `options.captureTimestamp`, on a world save and on each snapshot, and is removed when none is given, so the same gap is not counted twice. The `extensions` stay as saved, the `Tick` extension included: offline time is no tick.
- `elapsed` 0 changes nothing. A negative, non-finite or non-number `elapsed` throws an `Error`. The document is checked as a load checks it (§14.4.1), but for `value-mismatch` and `dependency-cycle`, also for `elapsed` 0: a refusal throws its `InvalidSavedStateError`. A world save is checked against a world of its scene. A snapshot is checked against `gc` with `options.load`, the options of the `restoreController` to come; without them, with the owner, attribute sets and regions the snapshot names. A world save names its target, so its advance makes every check its load makes. A lone snapshot advanced without `options.load` names none: its `ownerActorId`, an attribute set or attribute `gc` does not register, and an attribute `gc` registers with no Base Value in the snapshot are no refusal, and the advance keeps the snapshot as saved for the load to check. The scenario driver's `advance` entry passes no `load` (the format's entry names no target, §14.5). `gc` holds no set definitions, so the caller must pass `options.game` for the data check: with it, a set name the game data does not have, or an Attribute listed under a set whose `attribute_set` definition does not have it, is `unknown-reference`. Without `game` and `load`, neither is checked. An advance never drops or moves an entry.

Missed periodic executions are **discarded**. The functions return them in `missed` and nothing executes them: every `executionCount`, Base Value and `stream` stays as saved. `missed` has one entry per instance with at least one execution in the gap, in the order the instances became active:

```ts
interface MissedExecutions {
  Owner: string;            // the GC: ownerActorId, the instanceId in a world save
  Record: ActiveEffectRecord; // as it was before the advance
  FirstAt: number;          // tick time after capture of the first execution
  Period: number;
  Count: number;            // Count executions, FirstAt, then each Period later
  OnApplication: boolean;   // the first is the execution on application of a record that started in the gap
}
```

A title that performs them does so after the load: ascending time, ties in list order, an execution on application not counted in `executionCount`. Thirty days of a `period` of 1 is one entry.

The applications an expiry makes (`expirationEffects`, §9.2) are not made either. The result's `expirations` (§14.5 `MissedEvents.Expirations`; `missed` is its `Executions`) has one entry per record that expired in the gap and whose effect lists at least one name the game has, a record that started in the gap included, in the order the expiries were processed:

```ts
interface MissedExpiration {
  Owner: string;              // as above
  Record: ActiveEffectRecord; // as it was before the advance
  At: number;                 // tick time after capture of its expiry
  Effects: string[];          // the names its effect's expirationEffects lists that the game has, in listed order
}
```

The advanced document holds none of the instances they would have started. A title that wants them applies each entry's `Effects` after the load, to the GC `Owner` names, at the record's `level`. `Effects` holds only the names the game has, in listed order: an unknown name is left out, and a record all of whose names are unknown is not listed. The playtest `load` step and the CLI take `elapsed` the same way: see [docs/playtest.md](playtest.md). They give no clock reading, so the document they advance has no `captureTimestamp`.

## Not saved

- Runtime-generated effects (§14.2): `<OwnedTags>`, `<StartupTags>`, a region's GrantedTags and an ability's `<ActivationOwnedTags …>`. A load generates them again from the configuration, the placement and the saved memberships.
- Abilities in progress (§14.2): see [Capture](#capture). Restored grants are inactive.
- Input (§14.2): every player's raw input, pending input, pending holds, the input buffer, the router's state and held inputs. A load clears all but the raw input, which is the host's. Binding remaps are the host's to save (§11.8); a load keeps the world's.
- Which GC a player controls. After a world load, each placement in the world with a `playerIndex` is the GC that player controls; any other instance has no player. A player whose placement the save does not hold controls nothing. A host that had given a player another GC gives it again. For every player the load is a change of GC (§11.9): its actions turn off, its buffer is cleared, and an input held across the load stays off until released. The headless host loads in place and keeps its inputs.
- Physics state. A save holds each instance's position and rotation, not its velocity or contacts. After a load in the browser (any completed load, through `subscribeLoad`; `window.ugas.load` is one), each body moves to its loaded pose at rest; a body is created for an instance that exists again and removed for one that no longer exists.
- Asynchronous attempts and event logs. A load drops pending attempts; their IDs stay known (above).
- The rank of the generated effects: they have none (§9.7). The world snapshot lists them in a fixed place, in a world that loaded as in one that never saved: `<OwnedTags>` and `<StartupTags>` first, then the other effects in the order they became active, then each region's GrantedTags in declared order. A destruction removes them last (§4.3 step 3).

Limits of this runtime:


Not designed yet in the spec, so not done:

- `durationOverride` and `periodOverride` on a record.
