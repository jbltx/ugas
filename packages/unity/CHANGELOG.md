# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- The scene loader composes a scene with the scenes it `extends` (§18.5). Parents load first, in listed order, then the scene. A duplicate instance id or region name across them is reported; spawn points sharing a name are all kept, and so are a cycle, a parent reached twice and a parent that is not bound. The importer binds parents defined in the same file. ([#377](https://github.com/jbltx/ugas/issues/377))
- Pinned to UGAS spec 1.0.0-draft.42, the spec release whose conformance corpus the package now runs.
- Pinned to UGAS spec 1.0.0-draft.37. An ability's root `target` is read with a fallback when it is absent, and
  check 9 refuses an invalid one. The normalization corpus runs against the importer, which reads every short form in
  a single rewrite pass, and a tolerated spelling is reported with its marker. The four core scenarios the spec moved
  to the normalization corpus are gone, so core conformance is 243 scenarios. `UgasSpecImporter` is version 16, so
  imported assets are rebuilt.
- The importer reads the draft.36 spellings like their long forms: a root `id` is the root `name`; an Attribute's
  `default`, `base` and `initial` are `defaultBaseValue`; a set's `attributes` may be a mapping by name; a controller
  `attributeSets` entry's `set` is its `name` and `initial: {A: n}` is `attributes: [{name: A, baseValue: n}]`; a tag
  entry's `name` is its `tag`; a modifier's `op` is its `operation`, whose first letter may be lower case. Writing both
  spellings, or an invalid short form, is refused. `UgasSpecImporter` is version 15, so imported assets are rebuilt.
- Pinned to UGAS spec 1.0.0-draft.35 (additive). The importer reads its new short forms like their long forms: a root
  `description` of an attribute set, effect, ability or controller is `metadata.description` (a document with both is
  refused); a tag registry may have a root `name` and `description`; an effect's `duration` group `{policy, seconds}`
  is `durationPolicy` with `duration` (beside `durationPolicy`, empty, `seconds` not above 0, or `HasDuration` without
  `seconds` is refused); a period's `seconds` is its `period` (not both); and `SetName.AttributeName` is the attribute
  `AttributeName` in a modifier's `attribute`, a `backingAttribute`, an attribute's `min` / `max` and a controller's
  `attributeSets` (more than one dot, a dot in a set or attribute name, or a controller entry naming another set is
  refused). `UgasSpecImporter` is version 13, so imported assets are rebuilt.
- The importer reads an effect's `area` (§17.3), a number `radius` included, and refuses a static radius of 0 or less,
  an area with no radius, and a Cone with no `halfAngleDeg`. `UgasSpecImporter` is version 14, so imported assets are
  rebuilt.
- The importer reads a controller's `abilities` (§4.6) into its granted abilities, with level and input ID. An ability
  in the same file is bound at import; `GameplayControllerConfig.BindGrantedAbilities` binds the others by name. A bad
  entry is refused. `UgasSpecImporter` is version 18, so imported assets are rebuilt.
- The importer binds names across the files of a folder, so a pack imported with **Import Spec Pack…** needs no bind
  code. A controller's attribute sets, startup effects and abilities, a scene's controllers, effects and parent scenes,
  an effect's granted abilities and an ability's Cost and Cooldown are bound to the definition of another
  `.ugasentity` file of the same folder. An ability's Cost and Cooldown, which no import bound before, are also bound
  in its own file. The binding follows a file that is changed, added, removed or moved. A name two files define is
  not bound and is reported as an import error. A name no file defines stays a name for the Bind methods.
  `UgasSpecImporter` is version 23, so imported assets are rebuilt.
  ([#379](https://github.com/jbltx/ugas/issues/379))
- The importer builds a scene document (§18) into a `SceneDefinition`, with its placements, regions and spawn points.
  Controllers and effects in the same file are bound at import; `SceneDefinition.BindNames` binds the others by name.
  What the scene schema refuses is refused. `extends` is recorded and bound; the loader composes it (§18.5). `UgasSpecImporter` is version 20,
  so imported assets are rebuilt.

### Fixed

- `PredictionClient.ApplyUpdate` refuses an update whose `Included` names a Base the client never allocated
  (`UnknownRequest`) or whose `CheckpointFrame` is above the client's `Frame` (the new `CheckpointBeyondClientFrame`),
  and resynchronizes (§13.8.6). An outcome or an included Base at or below the watermark is ignored, whatever its
  result. Validation timeouts are still delivered per controller; §8.8.1 now orders equal deadlines across GCs.
  ([jbltx/kepler#575](https://github.com/jbltx/kepler/pull/575))
- A restore refuses a running periodic record outside the restoring clock's window (§14.3.3): the time resolution at
  its activation time or at the clock is not below its period. It is reported as `clock-mismatch` (§14.4.1). The
  offline advance checks it on the clock its gap starts at, and each periodic record on the clock its run ends at.
  `SceneLoader.LoadWorld` takes an optional `expectedTime`, the host's own count of tick time for the save, and
  refuses a save whose `Time` is not it (§14.6), before any instance is created. Core scenario `S78` is a known
  failure: `ExecutionCount` is a 32-bit int and cannot hold its count of 10^18.
  An application of a periodic effect whose `Period` the time resolution at its instant does not exceed fails
  (§9.1 test 6), and a capture is refused, before its instant closes, while the clock has outgrown the `Period` of a
  running or waiting instance (§14.2), so `CaptureSnapshot` and `CaptureWorld` never write a record the load refuses.
  ([jbltx/kepler#412](https://github.com/jbltx/kepler/issues/412))
- The cost check runs the cost effect's execution after its modifiers (§8.3), on copies of the streams the Commit
  would draw from: the attempt's `PredictionKey` stream when it has one, else the controller stream. The check draws
  nothing. A capture or a result on an Attribute the controller lacks is not affordable. The check changes nothing
  either: the execution sees a read-only view of the controller, and one that reaches for it beyond its reads is left
  to the Commit, where a failure rolls back.
- The offline advance counts dense periodic effects of unequal periods in batches. Periods near the spacing of the
  clock's floats, with an expiry in the gap, ran one instant at a time: millions of instants. The work now follows the
  number of expiries, not of executions. Counts, event order and timers are those of live play, as before: a
  differential test compares the advance with an instant-by-instant run and with live play.
  ([#360](https://github.com/jbltx/ugas/issues/360))
- `UgasSpecImporter.Build` reads a document's short forms first, like `BuildAll`, so an `effects` list gives tasks and
  a number magnitude is kept.
- An ability `target` must be one of the six names exactly. A combined value such as `"Allied, Any"` is refused.
- A document with `target` and `name` is detected as an ability.
- The Import Spec Pack menu reads input files in their long form, so an `input_modifiers.yaml` that writes `id` for
  `name` is copied.
- `UgasSpecImporter` is version 17, so imported assets are rebuilt.
- An area application made from an Add cue callback keeps the order of each instance's effect events and of each tag's
  changes: a nested removal's Removed and tag-removed events no longer come before that instance's Applied and
  tag-added events (§17.3 rule 6).
- A scene unload destroys a placement's GameObject even when a callback of its §4.3 cleanup throws.
- The instances a scene unload keeps (§18.3) are held by the next scene loaded into the same world, so a world capture
  writes them and a world load ends them (§14.6).
- An input mapping file now imports. `InputMappingDefinition` sits in a file of its own name, as Unity needs for a saved asset. A new test imports one file of each kind through the real importer.
- An ability stays Granted when a team model throws during its Target check, instead of staying Activating.
- A CustomCalculation evaluated when its Attribute is registered reads a destroyed instigator through its kept values.
- A calculator that throws while an attribute set is registered leaves the controller as it was: the set is not
  installed and no magnitude is kept.
- `SetBaseValue`, `AddToBaseValue` and `MultiplyBaseValue` called from outside an effect execution now recalculate at
  once, so a Current Value read right after the write returns the new value (#387). A write made during an execution
  or a recalculation still waits for that execution's recalculation, so calculators read what they read before.
- A scene load does not instantiate a placement whose InstanceId an instance kept by an unload holds; the
  placement is listed in `LoadedScene.NotInstantiated` (§18.2 rule 9). A world capture no longer writes duplicate IDs.
- Instances kept by several unloads join the next scene in creation order, not unload order (§17.2).
- An area radius is checked on the value the runtime uses. `{value: -2, curve: null}` and a ScalableFloat with
  no value (0) are now refused (§17.3).
- A scene load also skips a placement whose InstanceId a GC of another loaded scene holds, placed or spawned
  (§18.2 rule 9).
- The importer now binds a controller's attribute sets and startup effects by name, as it binds its abilities.
  A definition in the same file is bound at import. Others are bound with `GameplayControllerConfig.BindNames`,
  which returns the names it could not resolve.
- A world load compares the `CurrentValue` copies of the save with the whole restored world. A save whose values
  were changed is refused as `value-mismatch` and the world is left as it was (§14.4 step 6, §14.6).
- A snapshot that lists regions has its `CurrentValue` copies compared at a restore, like any other snapshot.
- A capture made while an ability is active writes the values of a controller in a region as if the ability were
  cancelled. It kept the live values before (§14.2, §14.6 rule 1).
- A world load that is refused ends the instances it created silently before it destroys them.
- A restore compares no `CurrentValue` copy when a record lacks a Snapshot capture and takes it at the load.
- A capture right after `SetBaseValue`, `AddToBaseValue` or `MultiplyBaseValue` records the recalculated Current Value. It
  recorded the old one before, and the load refused that save as `value-mismatch`.
- The test project moved to `ci/UnityProject~`, so Unity no longer imports it as part of the package. This
  stops the "infinite import loop" error and the duplicate asset GUIDs in the test project.

### Changed (breaking)

- Pinned to UGAS spec 1.0.0-draft.36. A `CustomCalculation` magnitude is evaluated once, when the effect is applied (when
  it is queued, for a `RunInSequence` instance; again on a `RunInMerge` merge), and the instance keeps the value: its
  periodic executions and recalculations no longer run the calculator, and it is never live (#109). A snapshot record
  holds the kept values in `ActiveEffectRecord.CustomMagnitudes`, by modifier index; a load refuses a record that lacks
  one (`content-mismatch`) or holds a value that is not finite (`malformed`), and a restore never runs the calculator.
- Pinned to UGAS spec 1.0.0-draft.34. A `Multiply` magnitude is now a factor: `1.5` multiplies by 1.5, `0.75` takes
  25% off, `1` changes nothing and `0` writes 0. Before, it was the change (`0.5` was +50%, `0` changed nothing).
  Modifiers that share a `channel` add their bonuses, `1 + Σ(f − 1)`; a channel that holds one modifier, and a modifier
  with no channel, is `f` exactly; channel factors multiply. The Current-Value aggregator (also the DOTS one), the
  Instant write, Execution Calculation `Multiply` results and the ability cost check all multiply by `f`.
  `UgasSpecImporter` is version 12, so imported assets are rebuilt. Data written for an earlier draft still imports
  but gives other results until it is converted. To migrate:
  - Run `npx -p @ugas/spec@next ugas-migrate multiply --from v1.0.0-draft.33 --check <data folders>` and read the
    list, then run it again without `--check`. It adds 1 to every `Multiply` magnitude (`postMultiplyAdditive + 1` on
    an `AttributeBased` one). Convert by hand the files it leaves for a person (curves, `SetByCaller`,
    `CustomCalculation`, YAML anchors), then prove the result with `--verify <tree before> <data folders>`.
  - Add 1 in code: a `ModifierDefinition` or DOTS `ModifierSample` built with a `Multiply` magnitude, an
    `IExecutionCalculation` that returns a `Multiply` result (`MultiplyTarget`), a custom calculation that feeds a
    `Multiply`, and a `SetByCaller` value passed for a `Multiply`.
  - Saves: the save format and its version do not change. A `Snapshot` `AttributeBased` `Multiply` restored from a
    `GCSnapshot` that kept the value its capture read (`CapturedValues`) takes its factor again from that value with
    the converted effect, so it restores the same result. A title that loads an older save must add 1 itself to each
    `setByCallerMagnitudes` (`GCSnapshot` `SetByCaller`) entry that feeds a `Multiply`, and to each
    `CapturedMagnitudes` entry of a `Multiply` that has no `CapturedValues` entry (a live magnitude frozen when its
    source was destroyed, or a save written before `CapturedValues` was kept).

### Added

- Pinned to UGAS spec 1.0.0-draft.33 (additive). The importer reads its new short forms like their long forms:
  an ability's `effects` list (each entry an effect name or `{effect, target}`, `target` `Self` or `Target`) is its
  `ApplyEffectToOwner` / `ApplyEffectToTarget` tasks, and a document with both `effects` and `tasks` is refused;
  an effect's `durationPolicy` may be left out (`HasDuration` with a `duration`, else `Instant`; a `period` with
  neither is refused); `period: n` is `period: {period: n}`; and `kind` takes the short values `Effect`,
  `Ability` and `Controller`. `UgasSpecImporter` is version 11, so imported assets are rebuilt.
- Execution Calculation captures (§9.5): `IExecutionCalculation` declares `SourceCaptureDefinitions` and
  `TargetCaptureDefinitions` (`AttributeCapture`, `CaptureTime.OnApplication` or `OnExecution`; both default to
  none). An `OnApplication` capture is read when the effect is applied (again on a `RunInMerge` merge), kept with the
  instance, returned by `ExecutionContext.SourceAttribute` / `TargetAttribute`, and saved and restored through
  `CapturedAttributes` by side (§14.3.2). A capture of an Attribute its side does not register fails the application
  (§9.1 test 3).

### Changed (breaking)

- Pinned to UGAS spec 1.0.0-draft.32, whose document format is lowerCamelCase. The importer reads only the new
  property names: every key is lowerCamelCase (`ActorID` is `actorId`, `InputID` is `inputId`, `OwnerActorID` is
  `ownerActorId`, `bIsRebindable` is `isRebindable`, `UICategory` is `uiCategory`), an attribute's bounds are its own
  `min` and `max` (no `Clamping` block), an ability's six tag lists are top-level keys (no `Tags` block), and a
  controller's granted abilities are `abilities` (an effect's stay `grantedAbilities`). Enum values, task `type`
  values and names do not change; the core task params are lowerCamelCase too (`duration`, `effectClass`, ...).
  Migrate existing files with `npx -p @ugas/spec@next ugas-migrate <folder>` (`--check` only reports); it keeps
  comments, adds no `kind` and does not change `$schema` URLs. `UgasSpecImporter` is version 10, so imported assets
  are rebuilt.
- A document's optional root `kind` (`AttributeSet`, `TagRegistry`, `GameplayEffect`, `GameplayAbility`,
  `GameplayController`, `Curve`, `InputMapping`, ...) decides its type before `$schema` and the keys
  (`SpecEntityMapper.Detect`); an unknown `kind` is refused (`SpecEntityMapper.ValidateKind`), and a spec type the
  importer does not build (`Scene`, `InputAction`, ...) is reported as such. Input packs read `kind: InputModifier`
  and `kind: InputAction` (`InputPackContext.IsAction`).

- §9.5, §9.5.1: random streams follow their holders. Each controller holds a controller stream, the stream of its
  Seed and Sub 0 (`RandomSeed`, `HasSeed`, `ControllerStream`; without a Seed the runtime picks 0, not the instance id).
  Each application of an effect with an execution draws a derived seed (`UgasRandom.DeriveSeed`) before the tests of
  §9.1, whatever their result, from the stream of the activation that makes it, else from the target's controller
  stream; its instance holds that stream (`ActiveGameplayEffect.Stream`) and every execution continues it.
  `NextExecutionRandom` is removed. An area application draws nothing of its own: each target draws at its turn.
- §9.5 rule 3: an activation holds an activation stream (`GameplayAbility.ActivationStream`): the stream of the
  attempt's `PredictionKey` seed (new `TryActivateAbility(handle, target, ActivationSeed)` and
  `TryActivateAbilityByName(name, target, ActivationSeed)`), or of a derived seed its controller stream gives at the
  start of Commit. A failed Commit gives its draws back.
- §8.4: a synchronous activation whose Cost or Cooldown is refused by its application tests now fails and rolls its
  Commit back, as an asynchronous one does.
- §9.5 rule 2: an execution evaluates every magnitude and runs its calculation before anything is written, then makes
  one Base Value write: the Modifiers, then the results (`ExecutionContext.AddToTarget`, `SetTarget`, new
  `MultiplyTarget`), clamped once.
- §14.3.6: `GCSnapshot.Stream` (the controller stream) and `ActiveEffectRecord.Stream` / `HasStream` (the effect stream)
  are captured and restored as is; new `StreamState`. A load refuses a record of an effect with an execution without
  its stream, or a stream on an effect without one (`content-mismatch`), an unknown profile (`unknown-reference`), and an
  even increment (`malformed`). A world load creates each instance with its configuration's Seed
  (`GameplayControllerConfig.Seed`, `SetSeed`).
- §14.4: a restore ends the activations in progress on the controller with no event and runs no task, and drops its
  pending attempts.

- §14.4.1: `RestoreSnapshot` refuses, before anything changes, a snapshot whose `OwnerActorId` is set and is not the
  controller's name, an Attribute Set or Attribute the controller does not register (`unknown-reference`), a
  registered attribute with no Base Value, and a record whose modifier reads a curve the controller cannot resolve
  (`content-mismatch`). A load into another controller sets `OwnerActorId` to it. A world load is not affected.
- §14.3.3: a document's records state `ActiveEffectRecord.HasPeriodicState`; a load or advance refuses a
  `PeriodicState` on an effect without a Period, and a running record of a periodic effect without one
  (`content-mismatch`). Null, as for a record built in code, is not checked. New `GCSnapshot.AttributeSets` lists the
  document's sets, an empty one included.
- §14.5: `OfflineAdvance.Advance` returns `MissedEvents { Executions, Expirations }` in place of the list of
  `MissedExecutions`. Each `MissedExpiration` is a record that expired in the gap and whose effect lists
  `ExpirationEffects`: `Owner`, `Record`, `At` and `Effects`. The advance applies none of them. The required
  `knownEffect` is the game data's effect lookup: `Effects` keeps only the names it has, and a record whose names are
  all unknown is not listed. A null lookup throws `ArgumentNullException`.
- §14.5: `GCSnapshot.CaptureTimestamp` is now `double?` (null: none), and `AttributeState` has a `CurrentValue` copy
  that a capture fills. A world capture given no reading writes none on its snapshots instead of `0`.
- §14.4.1: a restore also refuses a running record after a waiting one, a waiting record with period progress or an
  `ActivationOrder`, `ActivationOrder` on some but not all running records or not ascending (`malformed`), and a
  record whose `DurationPolicy` differs from its effect, a `PeriodElapsed` not below the `Period`, or two records of
  one `RunInMerge` effect (`content-mismatch`).
- §12.4: cue `Add` and `Remove` follow, per GC and cue tag, the count of running instances that carry the tag: `Add`
  when it goes 0 → 1 (handle of the instance that started), `Remove` when it goes 1 → 0 (handle of the instance
  whose end took it to 0). Two effects, or two parallel instances, with one looping cue now share one loop, so a
  host should key its loops by (target, cue tag), not by handle. A tag listed twice in one effect is notified once.
  A periodic effect's execution on application now sends its `Execute` after the instance's `Add`.
  `GetActiveCues()` lists each tag once, naming the first-active running instance that carries it. After a restore
  the count is the restored state's, with no notification.
- §14.4: a restore sends no cue notification. The replaced instances get no `Remove`, the restored ones no `Add`,
  and an instance moved to another handle gets neither. New `GameplayEffectsSystem.GetActiveCues()` (§12.4) lists
  the looping cues of the running instances, so a host brings its loops to the restored state from it.
- §14.3.3: a record's `ExecutionCount` leaves out the execution on application; a restore adds it back for a running
  instance of an effect that executes on application.
- §14.4.1: an unsupported `Version` (`unsupported-version`), a `QueueIndex` gap or repeat (`malformed`), and an
  `ExecutionPolicyState` on a non-sequence effect or none on a sequence one (`content-mismatch`) now throw
  `SnapshotRefusedException` with that reason.
- §14.2-§14.4: a restore keeps effect handles. Each record saves its `Handle` (new `ActiveEffectRecord.Handle`) and
  the restore makes the running and waiting instances under it again; new handles are issued above the save's
  `LastEffectHandle` (new `GCSnapshot.LastEffectHandle`; 0 means absent: the greatest saved handle), and handles
  issued after the capture may be issued again. A retained generated or region-applied instance on a saved handle
  moves to a new one (its region follows it). A repeated handle, or a `LastEffectHandle` below a handle, is refused
  (§14.4.1). A restore no longer emits `Removed` for the instances it replaces.
- §4.5/§8: grants have handles. `GrantAbility(definition, level, inputId)` now returns an `AbilitySpecHandle` (was
  the `GameplayAbility`; use `GetAbility(handle)`). Handles come from the controller's grant sequence, ascend in
  grant order and are never reissued, except that a restore puts the controller back on its save's timeline: handles
  issued after the capture are dropped and may be issued again (§14.4). Granting the same ability twice makes two
  independent grants (it used to replace the first).
- §14.4 step 3: a restore replaces the grants. Each saved grant takes its saved handle again, a live grant not in the
  save is removed (a startup grant included), and new handles are issued above the save's `LastGrantHandle` (new
  `GCSnapshot.LastGrantHandle`; 0 means absent: the greatest saved handle). A snapshot with a grant handle used twice,
  or a `LastGrantHandle` below a grant handle, is refused (§14.4.1). Snapshots without handles still load.
- `UngrantAbility(string)` ungrants every grant of that ability, in handle order. It and `TryActivateAbility(string)`
  are now obsolete: use `RemoveAbility(handle)` and `TryActivateAbilityByName`.
- `ActivationAttempt` exposes the grant it is for as `Handle`.
- `UgasInputRouter.SendInput` attempts every grant whose `InputID` names the action, in handle order, whether or not
  an earlier one activated (§11.9), before any `BindAction` binding.

### Changed

- Pinned to UGAS spec 1.0.0-draft.31 (draft.20 changes below). A controller's `ActiveEffects` are now `StartupEffects`
  (`GameplayControllerConfig.StartupEffects` / `SetStartupEffects`; serialized data migrates). The importer reads
  `StartupEffects` and no saved state from a `gameplay_controller` (`CurrentValue`, grant `Handle`, `bIsActive`,
  `ActiveActionSets`). A scene placement's `StartupEffects` entries carry a `Level` (`ScenePlacement.StartupEffectLevels`).
- The importer refuses an Instant effect that has `GrantedAbilities` (§9.8).
- Conformance driver: scenario key `startup_effects`, placement `StartupEffects` objects, and core series S
  (`save`, `restore` and `load` timeline entries, `saved` and `load` checks). An inline world's set is named
  `attributes`. `sync.sh` also vendors `schemas/gc_snapshot.json`. New runtime gaps are listed in `KnownFailures`.
- Conformance driver (draft.21): `world.grants`, inline `world.abilities`, `grant` entries with `ungrant_at`,
  `trigger` and `ungrant` entries, `activate` with a `handle`, and the `grants` and `ungrant` checks. A `saved` check
  compares `grants`. Pack and inline configurations now make their `GrantedAbilities` through the runtime at creation
  (§4.3). Effect grants, grant handles and InputID fan-out are not in the runtime yet: series H, `G17`/`G18`,
  `S44`–`S53` and `E37`–`E52` are listed in `KnownFailures`.
- `ci/conformance~/run.sh`: `UGAS_ROUNDTRIP=1` also runs the core round-trip pass (§14.1) through the new
  `RoundTrip` test category.
- Conformance driver (draft.22, draft.23): `destroy` and `advance` timeline entries (with `by`, `as`, `timestamp`),
  `world.seed`, and inline `Executions` with the conformance calculation `Roll` (one per effect, run as its
  ExecutionClass). Controller destruction (§4.3), offline advance (§14.5), saved streams (§14.3.6), per-instance effect
  streams (§9.5) and SourceLastValues (§14.3.2) are not in the runtime yet: series D, `S54`–`S76` and `E53`–`E61` are
  listed in `KnownFailures`.
- Conformance driver (draft.24): a `save` with `controller` captures that controller alone and its `restore`
  goes back to it. World saves (§14.6) are not in the runtime: in a scene scenario a `save`, `restore`, `load` or
  `advance` is not made, and the scenarios that need one are listed in `KnownFailures`.
- Conformance driver (draft.25): area applications (§17.3, `ApplyGameplayEffectInArea`), the new `Area` authoring
  errors and scene unload (§18.3) are not in the runtime: `E102`–`E118` are listed in `KnownFailures`.
- Conformance driver (draft.26): inline `GameplayCues`, the `cues` and `active_cues` checks, and an `affordable`
  check's `level`. The runtime sends cue `Add`/`Remove` per instance rather than by the count of a cue tag, sends a
  periodic effect's `Execute` on application before its `Add`, and lists `GetActiveCues` per instance (§12.4):
  `Q03`–`Q06`, `Q08` and `Q10` are listed in `KnownFailures`.
- `SceneLoader.Load` refuses a scene with two regions of one `Name` as an authoring error (§18.5).
- Conformance driver (draft.27, draft.28): a `state` check's `has_tags`, `cues` and `active_cues` entries that
  leave out `effect` or `level`, and the effect fields `OverflowPolicy`, `EffectTags`, `RemoveEffectsWithTags` and
  `ExpirationEffects`, and the `expirations` of a `missed` check. A `destroy` entry destroys the controller's
  GameObject, so `E55`, `E57` and `E124` pass. A configuration grant whose `Cost` or `Cooldown` lists
  `RemoveEffectsWithTags` is not refused yet: `E123` is listed in `KnownFailures`.

### Added

- draft.31 short forms in the importer (§4.6, §7.6, §9.4.2, §18.2): a controller needs no `OwnerActor`; a number
  where a magnitude is taken reads as `{Type: ScalableFloat, Value: n}` (a number `Duration` must still be > 0); string
  entries in a controller's `AttributeSets` and `StartupEffects` and a tag registry's `Tags`. An effect's
  `GrantedAbilities` entry that is a string is refused. `SpecEntityMapper.EntryMapping` reads a string entry.
- §10.7, §10.8: the `WaitAny` task (`WaitAnyTask`). It activates its `Params.Tasks` children in declaration order,
  completes when the first one completes and cancels the others; a child that completes during its own activation
  leaves the later ones unactivated, and children that complete in one tick are taken in declaration order. Cancelling
  the ability cancels every child. The importer reads nested children, kept in the `Tasks` param as encoded by
  `AbilityTaskDefinition.EncodeTasks` (`DecodeTasks` reads them back). Engine scenario E38 passes.
- §9.2: `ExpirationEffects` are applied. When an instance expires (never on a removal), each listed effect is applied
  to its target in order, once the expiry is complete (the execution due at it, a `RunInSequence` successor's start),
  with the instance's Level, SetByCaller magnitudes, instigator and source ability, or with no instigator when it had
  none or its instigator no longer exists (read again for each entry). The expiry's tag notifications run before the
  list. An area entry is centred on the target's anchor and is not made with no instigator or no anchor. An instance an
  expiry made (also by an area application) that expires at that same instant applies none of its list; it is marked as
  it is inserted, and a refresh at the cap changes no instance's instigator. A name the target has not registered
  (`RegisterEffect`) is reported and applies nothing.
- §9.9, §14.3.2: `ActiveGameplayEffect.SourceAbility` is the `Name` of the ability whose Commit or task applied the
  instance. A capture writes it as `ActiveEffectRecord.SourceAbility` and a restore keeps it. `UgasController.HasAnchor`
  is false for a loaded-world instance placed or spawned with no anchor until `SetAnchor` gives it one.
- §9.6: `OverflowPolicy` on a Gameplay Effect. At `MaxInstances`, `RefreshDuration` makes no instance and moves the
  end of every running instance to the later of its end and now plus the new duration (a `Refreshed` event), and
  `ReplaceOldest` makes the new instance, then removes the oldest one. `Reject` stays the default.
- §9.1: `EffectTags` and `RemoveEffectsWithTags` on a Gameplay Effect. Each successful application removes, from its
  target, the instances of other effects whose `GrantedTags` or `EffectTags` match a listed tag, waiting ones first.
  An effect grant of an ability whose `Cost` or `Cooldown` lists it is refused (§8.3).
- §14.5: offline duration advancement. `OfflineAdvance.Advance` advances a lone `GCSnapshot`, or a `WorldSave` as one
  document, by an elapsed tick time before the load: records expire and waiting records start as in live play (in
  activation order across controllers, with grant handles and `ActivationOrder`), and the scheduled executions of the
  gap are returned as `MissedExecutions`, one entry per instance, not performed. Base Values, `ExecutionCount` and
  streams stay as saved; `CurrentValue` copies are removed when a record ended or started; the last handles and the
  given clock reading are written. The document is checked as a load checks it.
- §14.6 world saves. `LoadedScene.CaptureWorld()` writes a `WorldSave`: the world's clock, every instance in creation
  order with its anchor, and each snapshot, whose running records carry their `ActivationOrder` (new
  `ActiveEffectRecord.ActivationOrder`) and name their instigator by `InstanceId` (new
  `ActiveEffectRecord.InstigatorInstanceId`). `SceneLoader.LoadWorld(...)` loads one into the scene the host has
  loaded: it checks the whole save first (§14.4.1), creates and restores every instance apart from the world, then
  ends every GC the world held with no event, sets the clock to `Time`, ranks the running instances of all controllers
  by their saved order, binds the region memberships by region `Name` (§14.2; two regions of one name in the scene
  are an authoring error, an `InvalidOperationException`) and raises the new `UgasWorld.WorldLoaded` once (a throwing
  listener is logged; the others are still told). A load made
  before the host loaded the scene is refused with an `InvalidOperationException`. `LoadedScene.AddSpawned` puts a
  title-spawned instance in the world (an anchored one is registered with the spatial world), and `LoadedScene.SetAnchor` reports an anchor. A world load does not restore
  tags granted with `GrantTag`. Not yet: abilities cancelled for the capture, streams, offline advance of a world
  save, GCs kept outside the world on its clock (§14.6 rules 10 and 11: such a load is refused with an
  `InvalidOperationException`, not a §14.4.1 reason, where the spec loads it and keeps their deadlines' time left), and a silent end of the old GCs in Play mode (their `OnDestroy` still retires
  attempts and abilities with outcomes).

- §9.8: effect grants. `GameplayEffectDefinition.GrantedAbilities` (`EffectAbilityGrant`: ability, level, input); a
  running instance holds one grant per entry at the entry's level (`GameplayAbility.HeldByEffect`,
  `ActiveGameplayEffect.GrantHandles`). Grants are made after the tags and before the execution on application, and
  go when the instance ends, after its attempts are cancelled and before its tags leave. A merge or a waiting
  instance makes none. `RemoveAbility` returns false for a held grant. An entry whose ability breaks §8.3 (Cost not
  Instant, bad Cooldown) is refused and reported (`OnGrantRefused`, a warning). The importer reads the entries.
- §14: a record lists the grant handles it holds (`ActiveEffectRecord.GrantHandles`); held grants are not in
  `GrantedAbilities`, and a restore makes them again under their handles. A load is refused with a
  `SnapshotRefusedException` carrying its §14.4.1 reason for a waiting record with handles, a handle count that
  disagrees with the effect, a handle used twice, or a `LastGrantHandle` below one.
- `TryActivateAbility(handle, target)`, `BeginActivation(attemptId, handle, ...)`, `RemoveAbility(handle)` (cancels
  the grant's pending or active attempt, §8.6 case 5), `GetAbility(handle)`, `GetAbilityHandles(name)`,
  `GrantedAbilities` / `GetGrantedAbilities()`, `GameplayAbility.Handle` / `InputID`, `TryActivateAbilitiesByInputID`, and
  `GameplayControllerConfig.SetGrantedAbilities`. Startup grants get handles in declaration order with their `InputID`.
- §8.3 activation by name (`TryActivateAbilityByName(name, target)`, `BeginActivation(id, name)`) attempts the ability's grants in
  ascending handle order and stops at the first that activates; with no grant it fails the Granted check once.
- §11.5: axis bindings. `BindingKind.Axis` reads `Inputs` as independent X/Y/Z components, or one 2D input
  (`Gamepad.LeftStick`, `Mouse.Axis`) as a vector through the new `IInputSource.GetVector`. The importer picks
  chord or axis from the Action's `ValueType` in the pack, or from the inputs when the pack does not declare it.
  `UgasInputSystem.GetActionValue` returns the action's vector.
- §11.5/§11.6: binding `Modifiers` are resolved by name from the pack's modifier files and applied. New modifier
  types `AxisScale`, `AxisSwizzle`, `RadialScaling`, `Custom` (via `InputModifiers.RegisterCustom`; passes through
  when nothing is registered), per-axis `Sensitivity` and `Custom` response curves. Omitted params take the spec
  main (draft.19) defaults, and one-component values follow its rules.
- §11.5: `HoldThreshold` (the binding turns on once its value after modifiers has stayed nonzero that long) and
  `Tags.RequiredTags` (the binding applies only while the controlled GC has every tag).
- The pack import menu copies modifier and action files as plain `.yaml` next to the mappings, which read them.
  All 15 vendored genre input mappings now import.

### Fixed

- §9.1 test 4 / §9.4.2: an application whose live `AttributeBased` magnitudes would close a dependency cycle now
  fails and changes nothing (`MaxInstances` is now test 5). The check follows live magnitudes across controllers
  and counts attribute-referenced bounds, the live `Multiply` modifiers of periodic effects and queued
  `RunInSequence` instances from the moment they are queued; `Snapshot` magnitudes create no dependency. A
  `RunInMerge` re-application is checked against the dependencies the instance would have after the merge, and a
  failed merge leaves its end time, Level, context, source and captured values as they were. Conformance E15 and
  E16 now pass.

- §9.6: a `RunInMerge` merge takes the latest application's `Level`; its curve magnitudes and later periodic
  executions read the new Level (M09, M10).
- §9.4.2: a magnitude naming a curve the controller cannot resolve fails the whole application (and makes a cost
  unaffordable, and an area application affect nothing) instead of falling back to the flat `Value` (M11).
- §9.4.2: curves are data. New `CurveDefinition` (the `curve` entity) and `UgasController.RegisterCurves`, which
  registers a data set and refuses, with a warning, a curve with no points, non-finite values or points not in
  strictly ascending `In`, and every curve of a repeated `Name`; a refused name resolves nothing (M12). The
  importer reads `curve` entity files and a magnitude's `Curve` and `CurveInput` (`Value` defaults to 1 with a
  `Curve`). The importer judges a file's curves together with the same rules, reports every curve of a repeated
  `Name` (valid or not) and keeps refused curves, so registering the imported set still refuses their names.
- Import: numbers are read strictly. A curve point `In` or `Out` that is not a finite number (`.nan`, `.inf`,
  `-.inf`, a word, a quoted string) refuses the curve instead of reading as 0. Any other numeric field (magnitudes,
  durations, periods, priorities, attribute values, input modifier `Params`) that is present but not a number is
  an import error and the entity is not imported; omitted or `null` fields keep their schema defaults.
- Scene load (§17.4, §18.2, §18.3): `ScenePlacement.HasPosition` marks a non-spatial placement, which is not
  registered spatially. `SceneLoader.Load` takes an `onCreated` hook, called before a placement's startup state
  applies. Authoring errors (unknown controller, duplicate `InstanceId` including disabled placements, unresolved
  `StartupEffects` or region `AppliedEffects`, unregistered override, zero Box orientation) fail the load before
  anything is created. Regions are evaluated once at load. Region orientation is normalised. E17, E18, E20 and
  E21 now pass.
- §13.4: `PredictionClient.Cancel` now ends the local activation, not only its presentation. The cancelled
  nodes lose their owned tags at once and on every replay, keep their cost and cooldown, and stay hidden in
  later authoritative states until the request is past the watermark and a state no longer holds it active.
  `Reconnect` drops these records. `IPredictedState` gains `EndActivation` and `HoldsActivation` (default
  no-ops). Fixes behaviour scenarios N5-reconnect-clears-identities, N6-cancel-ends-local-activation and N6-cancel-wins.

### Changed

- Spec pin moves to `1.0.0-draft.19` (`UgasSpec.Version`, README badge, vendored corpus and runners). The
  conformance driver reads the whole new corpus: curves (`world.curves`, curve-read `ScalableFloat` and
  `Duration`), the timeline `level` field (series M), scenes, regions, `move` and `evaluate` entries and the
  `scene` check (E17 to E36). The prediction adapter supports `blocked_by`, `seed`, `draws` and `rolls`.
  `run.sh` now accepts only the `KnownFailures` of each suite (core, behaviour, engine). Known runtime gaps:
  E15, E16, E17, E18, E20 and E21.
- §17.4: regions apply Effects instead of loose tags. `RegionDefinition` gains `AppliedEffects`. On entry a region
  applies them in listed order, then one generated Infinite effect for its `GrantedTags` (§9.7), at level 1 with no
  instigator. On exit it removes exactly the instances it applied. `UgasSpatialWorld.RemoveRegion` and scene unload
  now remove them from every GC still inside. A failed application is not retried until re-entry.
- §17.4: a region must declare `AppliedEffects` or `GrantedTags`. `SpatialRegion` throws `UgasException` otherwise,
  and `SceneLoader.Load` logs an error, unloads what it loaded and rethrows.

- §11.4: the importer reads input mapping files into `InputMappingDefinition` assets and rejects a
  `Keyboard`, `Mouse`, `Gamepad` or `Gyro` input outside the closed catalogue, naming the value and the allowed
  list. The catalogue is copied from spec tag `1.0.0-draft.17` in `DeviceInputCatalogue`. Modifier references
  are not resolved yet.
- §9.1 test 3 / §9.4.2: an application whose `SetByCaller` magnitude has no value for its `DataTag` now fails,
  changes nothing and is reported `Rejected`. It no longer falls back to the magnitude's static `Value`.
  A Modifier on an Attribute the target does not register is still skipped and cannot fail the check.
- §18.2 rule 3: a placement's `AttributeOverrides` become Base Values before the configuration's `OwnedTags`
  effect and startup effects, so an Instant startup effect writes over an override. `UgasController.Bootstrap`
  takes the overrides.
- §18.2 rule 4: an override naming an Attribute the controller does not register makes the scene invalid.
  `SceneLoader.Load` logs an error, unloads what it loaded and throws `UgasException`; `Bootstrap` throws
  before initialising anything.

- The instigator is no longer hit by `ApplyEffectToTarget`, `ApplyEffectToActorsInRadius` or an area effect
  unless their `Affiliation` includes self (§17.2, §17.3 default `ExcludeSelf`).
- Spatial queries break distance ties by controller creation order (`UgasController.CreationOrder`), not by
  registration order.
- CI: `ci/conformance~/sync.sh` also vendors the spec's conformance runners at the pinned tag, and `run.sh`
  uses them by default, so a spec checkout past the tag no longer breaks the check. `UGAS_SPEC_REPO` still
  selects a checkout's runners.

- Re-pinned to spec `1.0.0-draft.17` (`UgasSpec.Version`) and re-vendored the corpora. The new core
  scenarios (`B15`, `B16`, `X20`, `X21`) pass.
- §8.3 (draft.17): `CanAfford` answers `false`, without an error, when a cost magnitude cannot be
  evaluated: a `SetByCaller` magnitude whose key was not supplied, or an `AttributeBased` one whose backing
  attribute the owner does not register.
- §17.4 (draft.17): a world tick processes every region entry before any exit, across all regions
  (regions in the order they were added, GCs in creation order), so a GC stepping between two regions that
  grant the same tag keeps it throughout.
- §17.4: `RegionDefinition` gains a filter (`RequireTags`, `ExcludeTags`). It reads every tag the GC holds,
  including tags another region granted earlier in the same tick; a GC that stops matching is treated as
  having left.
- §17.2/§17.4: `Box` (`HalfExtents`, `Orientation`) and `Capsule` (`P0`/`P1` as offsets from `Origin`) are
  real shapes instead of bounding spheres. A point exactly on a region's surface is inside.

### Added

- §11.9 / §18.2 player control: a `ScenePlacement` has a `PlayerIndex` (`-1` = none). `UgasLocalPlayers`
  holds the GC each local player controls (one GC per player, one player per GC); `SceneLoader.Load(scene,
  world, players)` assigns placed players and `LoadedScene.Unload` releases them. `new UgasInputRouter(players,
  playerIndex)` routes to whatever GC that player controls now, and routes nothing while it controls none.
  `new UgasInputRouter(controller)` still binds one GC directly (title code choosing the controlled GC).
  Two enabled placements naming one `PlayerIndex` make the scene invalid: `SceneLoader.Load` logs an error
  and throws `UgasException` before creating anything.

- §9.3 rule 4 and §10.7 rule 8 across controllers: `UgasWorld` is a clock shared by controllers that can
  affect one another. At one instant it runs the due waits of all of them in the order they began waiting,
  then every periodic execution in world-wide activation order, then every expiry. Each controller starts
  in a world of its own, so a lone controller is unchanged; `UgasWorld.Add` joins one. Running effects are
  never re-timed: `Add` throws `InvalidOperationException` unless the controller has no active or queued
  effects and no pending waits, or its clock reads exactly the world's, so add controllers before their
  effects start. `UgasController.Tick` advances its whole world, and Update advances it once per frame. The engine
  driver runs each scenario's controllers in one world, and E07 passes at every step size.
- §17.2 default team model: an optional `Team` on a controller configuration (imported from `Team`) and on a
  scene placement (`ScenePlacement.Team`, which wins), or given by code through `Bootstrap(config, team)` /
  `AssignTeam`. Same team is Allied, different teams Hostile, no team Neutral; the team is fixed for the
  controller's lifetime and not saved. `UgasController.TeamModel` is the §15.5 seam to replace the model.
- `SpatialFilter.Affiliation` and `Querier` (§17.2), honoured by every provider: self handling per
  affiliation, `ExcludeSelf` by default. `ApplyEffectToTarget` and `ApplyEffectToActorsInRadius` read
  `Affiliation`, `RequireTags` and `ExcludeTags`; area effects take an `Affiliation` too.
- §4.5 `TryActivateAbility(name, target)`: the target is the §8.3 range check's (new ability `MaxRange`,
  imported) and the §10.8 supplied target. `ApplyEffectToTarget` selects the supplied target only (nothing
  if it fails the filter or range), else the nearest in range; the task's `MaxRange` falls back to the
  ability's, and 0 is unbounded. Engine scenario `E04` passes.

- Engine conformance (series E): `sync.sh` vendors `conformance/engine`, and `run.sh` replays it by default
  (`EngineConformance` category) and checks it with the spec runner's `--results`. The driver reads several
  controllers, inline `AttributeBased` magnitudes (with `Snapshot`) and pack ability activation.
  E01, E02, E03, E05, E06 and E07 pass at small and large steps; E04 (supplied target, team model) is a
  known failure.

- `MagnitudeDefinition.Snapshot`, imported from an AttributeBased magnitude's `Snapshot` (§9.4.2): the
  magnitude is evaluated once at application and kept for the instance's lifetime.
- `EngineEvals` EditMode tests: the engine layer of the spec's authoring evals. Each task's pack is
  imported and its checks are replayed on this runtime, from the references (19/19 pass) or from an agent
  run (`UGAS_EVAL_RUNS`), with a JSON report in the `run_authoring_evals.py` format (`UGAS_EVAL_OUT`).
  `sync.sh` now vendors the eval tasks, and `run.sh` runs them with `UGAS_EVALS=1`.
- `GameplayEffectDefinition.DisplayName` and `Description`, imported from an effect's `Metadata`
  (spec `1.0.0-draft.16`, §9.1), the same way as an ability's. Presentation only: no behaviour change.
- `PredictionClient.ApplyUpdate` validates authoritative updates (§13.8.6): watermark regressions and
  overshoots, unknown, duplicate, partial or inconsistent outcome groups, changed terminal outcomes and a
  watermark crossing pending input throw and force a resync. Stale, foreign-epoch and foreign-owner updates
  are still ignored without validation. `PredictionClient.Reconnect` (§13.8.4) starts a new connection
  epoch, frees every identity and rejects retired epochs. All 90 behaviour scenarios now pass.
- `PredictionClient<TState, TPayload>` (§13.4, §13.5, §13.8) in `Jbltx.Ugas.Prediction`: the owning
  client's side of prediction over any `IPredictedState`. It allocates `Base:Sub` identities and checks
  group shape, retransmission identity, the request budget and the per-frame action bound, predicts or
  falls back to authority (unwinding late failures), sends each input once, journals speculation per
  simulated frame inside the prediction window, and replays it on accepted authoritative updates.
  Update validation errors and reconnect epochs come later. 43 prediction behaviour scenarios now pass.
- Asynchronous activation (§8.8): `UgasController.BeginActivation` starts an attempt under its own ID and
  puts the ability in the new `AbilityState.PendingConfirmation` with a deadline on `MonotonicClock`.
  `ResolveActivation` rechecks and commits cost, cooldown and ActivationOwnedTags in one step,
  `CancelActivation` cancels or ends it, and `ProcessActivationTimeouts` rejects due attempts in deadline
  then start order. Retransmissions, payload identity, a request budget (`MaxActivationRequests`), a
  commit hook and `OnActivationAttempt` events are included. `UngrantAbility` and `UngrantAllAbilities`
  retire attempts in start order. `TryActivateAbility` is unchanged. The 25 async behaviour scenarios
  now pass.


### Fixed

- `ci/conformance~/run.sh` no longer fails with `tol[@]: unbound variable` under macOS bash 3.2 when `--rel-tol` or `--abs-tol` is passed.
- A `HasDuration` application whose Duration resolves to a value that is not finite and greater than zero
  (including `SetByCaller`, queued `RunInSequence` and `RunInMerge` applications) now fails: no instance, nothing
  granted, a `Rejected` event (§9.1 test 3). The importer reports an effect with such a static Duration `Value`
  as an error and skips it.
- An idle `UgasWorld.Tick`, `AdvanceEffects` or `UgasController.Tick` no longer allocates: the commit-deferral
  closures are only created while a commit is in progress. `IdleTick_DoesNotAllocate` now measures with the test
  framework's GC.Alloc recorder, since Unity's Mono reports 0 from `GC.GetAllocatedBytesForCurrentThread`.
- A condition continuation that throws no longer strands its caller: a synchronous `TryActivate` whose
  cost or cooldown meets the condition still reaches Active and runs its tasks, and an
  `ApplyEffectToOwner` / `RemoveEffectFromOwner` task still completes and the sequence goes on (§10.7
  rule 9). The first exception is rethrown once the activation or sequence step finishes.
- A RunInSequence expiry or removal now completes the condition waits it meets before the queued
  successor is promoted, so `WaitTagRemoved` resumes at the first expiry, not after the successor's (§10.7 rule 9, §9.6).
- `CloseInstant` or `Tick(0)` called from a callback inside a wait's continuation no longer processes the
  rest of the instant early: later waits and periodic executions of that instant stay after the
  continuation's task chain (§10.7 rule 8).
- A RunInMerge reapplication made while a restore is still waiting to take its Snapshot captures keeps
  its own application-time capture (§9.4.2, §14.3).

- Ability tasks run on the effects timeline (§10.7 rules 2, 7, 8, 9). Instantaneous tasks complete during
  their own activation, so a chain of them runs within `TryActivateAbility`. A `WaitDelay` is due at its
  activation time plus `Duration` and completes then, whatever the update step; the tasks after it run at
  that time. At one instant, outside calls come first, then due waits in the order they began (each
  followed by its tasks up to the next wait), then periodic executions, then expiries.
  `WaitTagAdded` and the new `WaitTagRemoved` complete right after the effect event that meets them.
  Waits due exactly at the end of a `Tick` stay pending until the next `Tick` or `CloseInstant`, like
  executions and expiries.
- A durational AttributeBased modifier backed by the source controller's attribute now follows it (§9.4.2):
  the target subscribes to the source and recalculates when the source's Current Values change, and
  unsubscribes when the effect goes. A destroyed source leaves the last value in place.
- Importer: a controller's `AttributeSets[].Attributes` entry without `BaseValue` now keeps the
  attribute's `DefaultBaseValue` instead of starting at 0.
- YAML import reads flow mappings and sequences (`{Type: ScalableFloat, Value: -30}`, `[A, B]`), nested and
  quoted, on one line, instead of keeping them as plain strings and losing their values. Anchors,
  aliases, tags, block scalars, malformed flow collections and flow collections or quoted
  scalars spanning lines now fail the import with an error.
- `UgasRandom` now implements the `ugas-pcg32-v1` profile (§9.5.1): PCG XSH-RR 64/32 with the spec's
  two-step seeding and `(Sub << 1) | 1` increment. It exposes `State`, `Increment` and `Draws`
  (rejected integer candidates included), restores with `FromState`, and `NextInt` uses rejection
  sampling with a 128-word budget and throws on invalid bounds instead of returning `min`. Draws
  change for every seed; `NextUInt64` and `DrawIndex` are replaced by `NextUInt32` and `Draws`.
- A RunInSequence successor promoted when its predecessor ends now starts its looping gameplay
  cues (§12) under its own handle. Restore still starts them once, in `StartRestoredCues`.
- Snapshots now serialize waiting RunInSequence instances (§14.3.4): one record each, every queue
  record carries an `ExecutionPolicyState` with `QueueIndex` 0 .. n−1, and waiting records hold their
  full duration with no period progress. Restore rebuilds each queue in ascending `QueueIndex`
  whatever the record order, and rejects a queue with gaps, duplicates or a missing state.

### Changed

- Re-pinned to spec `1.0.0-draft.16` (`UgasSpec.Version`) and re-vendored the corpora. Only the core
  corpus README changed (startup `ActiveEffects` entries may carry fields beyond `EffectClass`); no
  scenario changed.
- Re-pinned to spec `1.0.0-draft.15` (`UgasSpec.Version`) and re-vendored the behaviour corpus (90
  scenarios, adding A3-timeouts-in-deadline-order, A4-ungrant-retires-in-start-order,
  A6-ids-in-code-point-order, A6-request-budget-counts-every-attempt,
  N1-retransmit-with-explicit-defaults, N6-overlays-in-numeric-order and
  N9-stale-update-is-not-validated, all listed as known failures). The core corpus is unchanged.
- Re-pinned to spec `1.0.0-draft.14` (`UgasSpec.Version`) and re-vendored the core corpus (87
  scenarios, adding P14, P15, P16, B14 and X19). The README now cites §9.3 rule 7 for the time
  resolution and §14.3.1 / §14.3.3 for the snapshot form and its normalisation.


### Fixed

- §8.3 cost check: new `UgasController.CanAfford(cost, level)` applies the cost's modifiers to
  each Base Value in authored order without clamping and requires every result to stay at or above the
  attribute's resolved `Min` (0 when it has none). `GameplayAbility.CheckCost` now uses it; it used to
  read the Current Value, compare against 0, ignore non-Add modifiers and check each one alone.
- Spec entity files holding several entities as `---`-separated YAML documents (23 of 256 pack files)
  were merged into one. `YamlParser.ParseAll` returns each document; `YamlParser.Parse` now refuses a
  multi-document stream instead of merging it. The `.ugasentity` importer (version 2) produces one
  sub-asset per entity, the first being the main object, and `UgasSpecImporter.BuildAll` exposes that
  conversion. The conformance driver now loads packs through the real parser (R13 workaround removed).
- Controller initialisation follows §4.3 and §9.7: the configuration's `OwnedTags` are one grant from a
  runtime-generated Infinite effect held for the controller's lifetime (no more raw tag adds), and the
  configuration's startup `ActiveEffects` (new `GameplayControllerConfig.ActiveEffects`, imported from the
  controller entity) apply in declared order after them. A startup effect resolves from its asset reference,
  else by name through `RegisterEffect`. Generated effects are never captured in a snapshot, nor are their tags.


### Fixed

- An Instant or periodic Base Value write (Add, Multiply) now re-clamps the stored Base Value to the
  current bounds before it operates (§5.2/§5.4). A Base Value left above a bound that has since dropped
  no longer absorbs the next hit: 150 -> 100 -> 70, not 120.


### Fixed

- Clamping applies `Max` then `Min` (§5.4), so a resolved `Min` above a resolved `Max` wins. Both
  the Current Value and the stored Base Value clamp through the shared `AttributeKernel.Clamp`.
- `ApplicationBlockedTags` (§9.1) is modelled: an application is rejected, changes nothing and raises
  `Rejected` while the target owns any blocked tag (hierarchical, whole segments). Imported from spec packs.


### Fixed

- §9.6 `MaxInstances`: `GameplayEffectDefinition.MaxInstances` (imported from spec packs) caps active + queued
  instances of an effect on one target. A further application is rejected, changes nothing and raises
  `Rejected`; `RunInMerge` ignores the cap.


### Fixed

- RunInMerge follows §9.6: a re-application folds into the existing instance and returns its handle;
  its modifiers and granted tags stay present once; it ends at the later of its current end and the
  new application's end; its period schedule is kept, with no extra ExecuteOnApplication at the merge.
  `ActiveGameplayEffect.Stacks` is replaced by `InstanceCount` (informational only), and the snapshot
  record stores `InstanceCount`. A v1 snapshot's `Stacks` migrates to `InstanceCount`, so a restored
  merged effect now counts its modifiers once: values that relied on stacking change.
- A periodic effect's modifiers no longer also count as live Current-Value modifiers (§9.2/§9.3).
  They act only through their executions on the Base Value, so periodic damage or regeneration counts
  once and nothing returns at expiry.

### Changed

- **Effects run on an absolute clock (§9.3).** Each instance is scheduled from its activation time
  (next execution, expiry) instead of per-tick accumulators. At each instant, executions run in
  activation order, then expiries; results no longer depend on the tick size.
- **Events due exactly at the end of a Tick stay pending** until the next Tick or
  `GameplayEffectsSystem.CloseInstant()`, so an application or removal made at that instant comes
  first (§9.3 rules 4 and 6). A read right after a Tick can show one instant still pending. The
  frame update does not close the instant.
- A RunInSequence instance that starts when its predecessor expires is scheduled from that expiry.
- **Same-instant resolution is fixed per instance.** Two due times are the same instant when they
  differ by at most `1e-9 × Period` (or `1e-9 × Duration` when not periodic) plus
  `1e-12 × max(1, |t|)`. It no longer grows with the elapsed span or the clock's age.
- **Instants are processed one at a time.** A Tick takes the earliest due time, processes only the
  events of that instant, then moves on. An event within tolerance of the Tick's target stays
  pending for the target instant even when an earlier instant is processed just before it.
- **`PeriodDefinition.Period` is now a `double`** (code that reads it into a float now needs a
  cast; existing assets upgrade losslessly). The YAML importer and the
  conformance driver read it without passing through float, so a 1/60 period lands 60 executions
  on a 1 s expiry.
- Float-authored durations widen through their shortest round-trip decimal when an instance is
  created, refreshed or restored (`0.1f` becomes exactly `0.1`).
- **Snapshots carry relative effect timing (§14.3.1).** `CaptureSnapshot` closes the capture instant
  first, then writes each effect's `RemainingDuration` (> 0), `PeriodElapsed` (< Period) and
  `ExecutionCount`, in application order. They are `double` in format v2; no absolute time or
  capture clock is stored. `RestoreSnapshot` keeps the restoring controller's clock: an effect
  expires `RemainingDuration` from now, and its execution j is due at
  `now + (Period − PeriodElapsed) + (j − 1) × Period`. An expiry in the same instant as an
  execution is written so the restore keeps them together. v1 snapshots read the same way; a newer
  version is rejected with `UgasException`.
- `GameplayEffectsSystem.RestoreActive` takes the time to expiry and to the next execution, and the
  new `CaptureTiming` returns an instance's §14.3 timing.

### Added

- Vendored the spec's behaviour corpus (`conformance/behavior`, 83 scenarios) and replay it in the
  EditMode `Conformance` category; `ci/conformance~/run.sh` checks the output with
  `run_behavior_conformance.py`. The `rng`, `async` and `prediction` adapters are stubs, so all 83
  are known failures for now.
- EditMode `CoreConformanceTests` replays the spec's core conformance corpus at three step sizes and
  writes `observed.json` for the spec runner; `ci/conformance~/run.sh` runs both. Today's failures are
  listed in `KnownFailures` with their causes.
- `GameplayEffectsSystem.OnEffectEvent` raises every effect event (applied, executed, expired,
  removed, merged, queued, rejected) with its due time on the new `Now` clock, not the tick time.
- `GameplayTagContainer.GetAllTagCount` exposes §7.2 AllTagCounts, plus by-name count overloads.
- `UgasController.Effects` now initializes on first access, so EditMode callers can subscribe before `Awake`.
- `UgasSpec.Version` pins the targeted spec release (`1.0.0-draft.13`). The spec's core
  conformance corpus is vendored from the same tag under `ci/conformance~/` by `sync.sh`, and a test
  keeps the two in step.

## [0.2.0] - 2026-06-30

Reworked the package to be **Unity-native** (the 0.1.0 engine-agnostic / runtime-YAML approach was
the wrong target). Minimum Unity version is now **6000.3 (Unity 6.3)**.

### Changed

- **Definitions are now ScriptableObjects** (`AttributeSetDefinition`, `GameplayEffectDefinition`,
  `GameplayAbilityDefinition`, `GameplayTagRegistry`, `GameplayControllerConfig`) — Unity serializes
  them to `.asset` with inspectors. The runtime data model and the runtime YAML parser were removed.
- **Spec packs are imported, not parsed at runtime.** A new editor assembly `Jbltx.Ugas.Editor`
  provides a `ScriptedImporter` (`.ugasentity`) and an "Import Spec Pack…" menu that convert spec
  `entities/*.yaml` into the SO definitions. The validated YAML reader and the spec→SO mapping were
  re-homed into this editor assembly; **the runtime never parses YAML**.
- **Runtime uses engine idioms.** New `UgasController : MonoBehaviour` owns runtime attribute/effect/
  ability instances and ticks them from `Update`. Gameplay tags are interned to `int` handles;
  modifier aggregation is struct-based and allocation-free; active-effect records are pooled.
- The §5 aggregation math was factored into a shared, Burst-compatible **kernel** (`AttributeKernel`)
  re-homed from the validated 0.1.0 logic (still yields the worked `WeaponDamage == 18.0`).
- Tests moved to the **Unity Test Framework** (EditMode + PlayMode); CI now uses
  `game-ci/unity-test-runner` (Unity 6000.3.0f1) plus a license-free structure-validation job. The
  headless `dotnet` build/test path was removed.
- `package.json`: `unity` → `6000.3` (+ `unityRelease`); removed the Newtonsoft hard dependency.

### Added

- **DOTS/Burst-accelerated backend** as an optional **soft dependency** (`Jbltx.Ugas.Dots`): ECS
  components + a Burst `ISystem`/`IJobEntity` that call the same shared kernel. The assembly is gated
  by `versionDefines` (`com.unity.entities` → `UGAS_DOTS`, `com.unity.burst` → `UGAS_BURST`) and
  `defineConstraints: ["UGAS_DOTS"]`, so the package compiles and runs with Entities/Burst absent.
  `package.json` lists neither as a dependency; `UgasBackend.Active` reports the path in effect.

## [0.1.0] - 2026-06-30

Initial scaffold of the UGAS Unity reference implementation (UPM package
`com.jbltx.ugas`). Tracks the umbrella issue [jbltx/ugas#27](https://github.com/jbltx/ugas/issues/27).

### Added

- UPM package layout: `package.json`, `Runtime/` and `Tests/` assembly definitions, CI.
- **Schema-loading layer** (`Runtime/Schema/`) — C# data types mirroring the six
  engine-agnostic core schemas (`attribute`, `attribute_set`, `gameplay_effect`,
  `gameplay_ability`, `gameplay_tag`, `gameplay_controller`) plus a loader that
  reads the genre-pack `entities/*.yaml` files. Fully working.
- **Attributes pillar** — dual-value Base/Current model with the full ordered
  modifier-aggregation pipeline (Add -> per-channel Multiply -> AddPost -> Override)
  and clamping. Fully implemented.
- **Gameplay Tags pillar** — hierarchical dot-notation tag container with
  `HasTag` / `HasTagExact` / `HasAny` / `HasAll` query API. Fully implemented.
- **Gameplay Effects pillar** — Instant / HasDuration / Infinite model and the
  RunInParallel / RunInSequence / RunInMerge execution policies. Interfaces with
  minimal Instant application; durational scheduling stubbed.
- **Gameplay Abilities pillar** — lifecycle state machine interface with a
  minimal default implementation; ability tasks stubbed.
- **Gameplay Controller** — authoritative container wiring the pillars together,
  with state-persistence (save/restore) scaffolding per SPEC §14.
- **Conformance test scaffold** (`Tests/`) — NUnit fixtures that load the spec
  case-study / genre entities and assert basic behaviour. Stubbed pillars use
  `[Ignore]` placeholders so the harness compiles.

### Not yet implemented

- Networking & client prediction — explicit non-goal pending spec issues
  [jbltx/ugas#4](https://github.com/jbltx/ugas/issues/4),
  [#5](https://github.com/jbltx/ugas/issues/5),
  [#7](https://github.com/jbltx/ugas/issues/7). Marked with `// TODO` in code.
- Editor authoring tooling / custom inspectors.

[Unreleased]: https://github.com/jbltx/ugas-unity/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/jbltx/ugas-unity/releases/tag/v0.1.0
