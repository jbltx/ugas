# @ugas/viewer

## 0.19.0

### Patch Changes

- Updated dependencies [f364638]
  - @ugas/runtime@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [944620e]
- Updated dependencies [944620e]
  - @ugas/runtime@0.18.0

## 0.17.0

### Patch Changes

- 5fcf150: [Changed] The YAML portability check follows §1.3: a boolean word in any case, a number with a leading zero, and `.inf` or `.nan` are reported, even where two parsers agree.
  
  [Changed] `canAfford` runs the cost effect's `executions` after its modifiers, on a copy of the stream the Commit would draw from (§8.3), and takes the attempt's activation stream as an optional third argument. The check draws nothing; a capture or result on an attribute the controller lacks answers `false`.
  
  [Fixed] `loadGame` refuses a document that is empty, `null` or not a mapping (§1.3), such as the empty document a trailing `---` leaves; it used to skip it.
  
  [Fixed] A curve between very large points, such as (1, 0) and (5, 1e308), or of opposite signs, has its value: the interpolation computes the weights first and never overflows (§9.4.2). At a point's `in` the curve is that point's `out`.
  
  [Fixed] The arena declares `MoveSpeed` (5) in `CombatStatsSet`. docs/playtest.md lists the host conventions: forward is -Z, the action named `Move` walks, speed is the Current Value of `MoveSpeed`.
  
  [Fixed] The viewer's `window.ugas.advance` carries the fraction of a tick to the next call, a pause toggle between them included, so the same total time runs the same ticks however it is split, as the headless host now does: 100 advances of 0.01 s run 60 ticks.
  
  [Changed] The headless host's `advance(seconds)` runs fixed ticks of 1/60 s (or of `step`) and carries the fraction of a tick to the next call, as the viewer does; a successful load drops the carry. It used to run `ceil(seconds / step)` equal sub-steps summing to `seconds`. The same advances now run the same ticks in both hosts: 100 advances of 0.01 s run 60 ticks, and an advance shorter than a tick runs none until the carry reaches one. `makeTickCounter` is exported.
- Updated dependencies [5fcf150]
  - @ugas/runtime@0.17.0

## 0.16.1

### Patch Changes

- ab01b49: [Changed] The source moved to jbltx/ugas under packages/js. The package's repository, homepage and bugs links now point there, and new GitHub releases (with ugas-replay.html) are made on jbltx/ugas.
- Updated dependencies [ab01b49]
  - @ugas/runtime@0.16.1

## 0.16.0

### Minor Changes

- 707290f: [Added] An ability's root `target` (§8.7): `ApplyEffectToTarget` and `ApplyEffectToActorsInRadius` take it as their affiliation when they set none (else `ExcludeSelf`), and an activation that names a target outside it fails the new §8.3 check 9 with the reason `Target`, paying nothing. An effect's `area.affiliation` does not fall back to it. Engine scenarios E127 to E132 (132 engine).
- 707290f: [Changed] The tolerated spellings (a root `id`; an attribute's `default`, `base` or `initial`; a modifier's `op` and a lower-case operation; an attribute set's `attributes` mapping; a controller entry's `set` and `initial`; a tag entry's `name`; a `duration` group; a period's `seconds`) still load, but each now gives a load note: `loadGame` rewrites them with the spec's `formatSpelling` before schema validation, so issues name the rewritten paths. Core scenarios C19, C20, F08 and P18 left the spec corpus (243 core).
- 0fbe9b1: [Changed] A core pack scenario no longer refuses an `AttributeBased` magnitude whose backing attribute only the controller's startup effects write, when that value is fixed from tick 0: each writer is Instant or an Infinite effect nothing can end, has static magnitudes, and nothing else applies it.

### Patch Changes

- Updated dependencies [707290f]
- Updated dependencies [707290f]
- Updated dependencies [0fbe9b1]
  - @ugas/runtime@0.16.0

## 0.15.0

### Minor Changes

- 50a1c48: [Added] The runtime reads the two aliases of `@ugas/spec` 1.0.0-draft.36: a root `id` is another spelling of the root `name` (§1.3), and an attribute's `default`, `base` or `initial` is another spelling of `defaultBaseValue`. Each reads the same as its long form. A core scenario's world effects also take `id`.
  
  [Added] The runtime reads the draft.36 shapes: an attribute set's `attributes` as a mapping keyed by attribute name (§6.5), a controller's `attributeSets` entry with `set` and `initial` (§4.6), and a tag entry with `name` in place of `tag` (§7). Each reads the same as its long form.
  
  [Added] The runtime reads a modifier's `op`, another spelling of `operation`, and an operation written with a lower-case first letter (`add`, `addPost`, `multiply`, `override`) (§9.4). Each reads the same as its long form; a core scenario's world effects take them too, and a document at an older `$schema` with `op: multiply` still gets the Multiply note.
  
  [Added] A saved effect record may carry `customMagnitudes` (§14.3.2); the runtime accepts and ignores it, since it refuses `CustomCalculation` magnitudes.

### Patch Changes

- Updated dependencies [50a1c48]
  - @ugas/runtime@0.15.0

## 0.14.0

### Minor Changes

- 13a5b7e: [Added] The runtime reads the draft.35 short forms of `@ugas/spec` 1.0.0-draft.35: an effect's `duration` group (`{policy, seconds}`), a period's `seconds`, qualified `Set.Attribute` names, a root `description` and a tag registry `name`. `loadGame` holds every document in its long form, written out by the spec's own `longForm`; saves, snapshots and reports keep bare attribute names.
  
  `loadGame` (and `validate`) refuses a document whose `$schema` names a version newer than the `@ugas/spec` the runtime ships with, with an issue that names both versions and says to upgrade `@ugas/runtime`.

### Patch Changes

- Updated dependencies [13a5b7e]
  - @ugas/runtime@0.14.0

## 0.13.0

### Minor Changes

- 7d1d76f: [Changed] A `Multiply` magnitude is now the factor itself, as in `@ugas/spec` 1.0.0-draft.34. This is breaking in meaning: `1.5` is x1.5, `1` changes nothing, `0` gives 0. A channel that holds one modifier (a `Multiply` with no `channel` is its own) multiplies by its magnitude as written. A channel shared by two or more multiplies by `1 + Σ(f − 1)`. An Instant `Multiply` and a calculation's `Multiply` result multiply the Base Value by `f`. Convert host code by hand: an Execution Calculation that returns `operation: 'Multiply'`, a `CustomCalculation` or a `SetByCaller` value that feeds a `Multiply` must now give the old value + 1. `loadGame` adds a note for a document whose `$schema` names a version before 1.0.0-draft.34 and that holds a `Multiply`; the note names `ugas-migrate multiply`.
- 7d1d76f: [Added] `loadGame` and `validate` return the spec's reference notes in `notes`, for example a static `Multiply` factor below 0, of 0 or of 1. They never refuse a load.

### Patch Changes

- Updated dependencies [7d1d76f]
- Updated dependencies [7d1d76f]
  - @ugas/runtime@0.13.0

## 0.12.0

### Minor Changes

- 4db0b99: [Changed] The pin moves to `@ugas/spec` 1.0.0-draft.33. Game data can now write an ability's `effects` list in place of its apply tasks, leave out an effect's `durationPolicy` (`HasDuration` with a `duration`, else `Instant`), write a number `period` (a `period` with neither `duration` nor `durationPolicy` is refused), and use the short `kind` values `Effect`, `Ability` and `Controller`. Each is read as its long form, and data written in the long form loads and plays as before.

### Patch Changes

- Updated dependencies [4db0b99]
  - @ugas/runtime@0.12.0

## 0.11.0

### Minor Changes

- 2e9d8d5: [Changed] The pin moves to `@ugas/spec` 1.0.0-draft.32, and the runtime reads the new data format only.
  **Breaking for data and saves:** every document property name is lowerCamelCase (`durationPolicy`, `grantedTags`, `ownerActorId`); an attribute's `min` and `max` replace the `Clamping` block, an ability's six tag lists sit at its top level, and a controller's `GrantedAbilities` is `abilities`. Convert a game folder with `npx -p @ugas/spec ugas-migrate <folder>`, and a save with `convertDocument(save, 'gc_snapshot' | 'world_save')` from `@ugas/spec/format`. `loadGame` and the save loaders say so when they are given the old format.
  **Breaking for the API:** every exported type that mirrors a document has the new names (`GCSnapshot`, `ActiveEffectRecord`, `WorldSave`, attribute definitions as `{ name, baseValue, min?, max? }`), a calculation returns its results as `{ attribute, operation, magnitude }`, `CompositeSlot` values are lower case, and refusal messages quote the new key names. The fields of the §14.5 advance report (`Owner`, `Record`, `FirstAt`, `Period`, `Count`, `OnApplication`, `At`, `Effects`) keep their names.
  
  [Added] A document may name its type with `kind`, which decides over `$schema` (§1.3). A reader refuses a document whose `kind` names another type than the one it reads. `loadGame` returns `notes` for a `kind` whose `$schema` is not that kind's schema, and `ugas-play validate` prints them; a note never fails a load. `isEffectDefinition` and `isAbilityDefinition` tell a normalized definition from a raw document.
- 77a7d1e: [Added] `longForm(document, type?)` returns the long form of a UGAS document: every short form of the pinned spec written out (§4.6, §7.6, §9.4.2, §18.2), by the spec's own `longForm`. The type comes from `type`, else the document's `kind`, else its `$schema`; a document of no known type is returned as it is. `longEntry` and `longMagnitude` are exported too.

### Patch Changes

- Updated dependencies [2e9d8d5]
- Updated dependencies [77a7d1e]
  - @ugas/runtime@0.11.0

## 0.10.0

### Minor Changes

- f473eb5: [Changed] The pin moves to `@ugas/spec` 1.0.0-draft.31. Game data can now use the short forms: a controller without `OwnerActor`, a number for a magnitude, and a string entry in a controller's `AttributeSets`, `GrantedAbilities` and `StartupEffects`, a placement's `StartupEffects` and a tag registry's `Tags`. A long form loads and plays as before.
- 5de1902: [Added] A scene placement's `StartupEffects` entry may be a string, read as the entry with only `EffectClass` (§18.2, §4.6).
- a06efb8: [Added] The runtime reads the short forms of §4.6 and §9.4.2 as their long forms: a string entry in a controller's `AttributeSets`, `GrantedAbilities` or `StartupEffects`, and a number magnitude.

### Patch Changes

- Updated dependencies [f473eb5]
- Updated dependencies [5de1902]
- Updated dependencies [a06efb8]
  - @ugas/runtime@0.10.0

## 0.9.1

### Patch Changes

- 3d38da4: [Changed] The pin moves to `@ugas/spec` 1.0.0-draft.30, which changes the package's skills only. No spec text, schema or conformance scenario changed, and the runtime behaves the same.
- 965a37a: [Changed] A load accepts an effect record whose `SourceAbility` names an ability the data defines and the runtime cannot read: the instance keeps the name (§14.3.2, §14.4.1). It was refused as `unknown-reference`. A name no data defines is still refused.
- Updated dependencies [3d38da4]
- Updated dependencies [965a37a]
  - @ugas/runtime@0.9.1

## 0.9.0

### Minor Changes

- 212819c: [Changed] The pin moves to `@ugas/spec` 1.0.0-draft.29, a draft of fixes with no new field. The core corpus grows to 238 scenarios (`W07`, `W08`, a conditional step written with `RemoveEffectsWithTags`, §10.7), which the runtime passes unchanged.

### Patch Changes

- b20fa32: [Changed] A load now refuses a `GrantedAbilities` entry whose ability the runtime refuses to grant, including one the data has but the runtime cannot read, with `content-mismatch` (§14.4.1). An ability no data defines is still `unknown-reference`.
- Updated dependencies [212819c]
- Updated dependencies [b20fa32]
  - @ugas/runtime@0.9.0

## 0.8.0

### Minor Changes

- fa268e2: [Added] `ExpirationEffects` on a `HasDuration` effect (§9.2 "Expiration effects"): when an instance expires, never when it is removed, its listed effects are applied to the target in order, in the same operation, with the instance's level, instigator and source ability; a client's simulated step applies none (§13.7); an instance an expiry applied that expires at that same instant applies none of its list, so a chain makes at most one link in an instant. An unknown entry applies nothing and is listed in `refusedExpirationEffects()`. `advanceSnapshot` and `advanceWorldSave` list these applications in a new `expirations` field (`MissedExpiration`, §14.5; its `Effects` hold only the names the game has) and make none. The scenario driver reads the field inline and from packs, and a `missed` check's `expirations`.
  [Changed] The results of `advanceSnapshot` and `advanceWorldSave` have a new `expirations` field next to `missed`, which is unchanged: a caller that compares the whole result object for equality sees the extra field.
- e28fa62: [Changed] The pin moves to `@ugas/spec` 1.0.0-draft.28. Game data can now carry `ExpirationEffects`, and the grading API accepts a `cues` entry without `effect` and an `active_cues` entry without `effect` or `level`. All 236 core and 124 engine scenarios pass.

### Patch Changes

- 22ab8d7: [Changed] The scenario driver compares `effect` in a `cues` entry, and `effect` and `level` in an `active_cues` entry, only when the expected entry has them (§12.4). The observation still carries them.
- Updated dependencies [22ab8d7]
- Updated dependencies [fa268e2]
- Updated dependencies [e28fa62]
  - @ugas/runtime@0.8.0

## 0.7.0

### Minor Changes

- 805bbea: [Added] `OverflowPolicy` on an effect with `MaxInstances` (§9.6 "At the cap"): `Reject` (default), `RefreshDuration` (outcome `refreshed`, returns the oldest instance's handle) and `ReplaceOldest` (the new instance is made, then the oldest is removed, `ApplyResult.replaced`). The scenario driver reads it inline and checks the `refreshed` outcome and event.
- e72560b: [Changed] The pin moves to `@ugas/spec` 1.0.0-draft.27. Game data can now carry `OverflowPolicy` and `RemoveEffectsWithTags`, and the grading API accepts `has_tags` on a `state` check. All 228 core and 123 engine scenarios pass.
- b6c847e: [Added] `RemoveEffectsWithTags` on an effect (§9.1 "Removal on application"): each successful application removes the target's instances of other effects whose `GrantedTags` or `EffectTags` match, after the application and in the same operation (`ApplyResult.removed`). A Cost or Cooldown that lists it refuses the grant (§8.3). The scenario driver reads it and `EffectTags` inline and from packs.

### Patch Changes

- Updated dependencies [805bbea]
- Updated dependencies [e72560b]
- Updated dependencies [b6c847e]
  - @ugas/runtime@0.7.0

## 0.6.0

### Minor Changes

- b8c7afa: [Added] The `@ugas/runtime` package ships the standalone replay page at `dist/replay/ugas-replay.html`, exported as `@ugas/runtime/replay.html`, so it can be copied out of `node_modules` without a GitHub download.
- 7f06e18: [Added] The scenario driver reads `GameplayCues` on inline and pack effects, writes `cue` events in run traces, and runs the `cues` and `active_cues` checks (§12.4).

### Patch Changes

- 7b9afb9: [Added] The scenario driver reads `level` on an `affordable` check: the cost is checked at the level of the grant (§9.9), level 1 without one.
- fd21bd1: [Changed] A scene with two regions of the same `Name` is refused (§17.4, §18.5): `createWorld` throws a `SceneRefusedError` and creates nothing. A save names a region by its `Name`, so the two could not be told apart.
- 0469d8d: [Changed] The replay page shows a `cue` trace event with its notification and its cue tag (`cue Add`, `GameplayCue.Fire (Burn)`), next to the effect that sent it.
- ee74d07: [Added] Each GitHub release attaches `ugas-replay.html`, the replay page built into one self-contained HTML file that opens from disk or with `?result=<url>` and shows the runtime version it was built with.
- eca5507: [Added] The scenario driver reads `has_tags` on a `state` check: each listed tag must be held, its `AllTagCounts` at least 1, whatever its count (§7.2, §7.3).
- Updated dependencies [7b9afb9]
- Updated dependencies [fd21bd1]
- Updated dependencies [0469d8d]
- Updated dependencies [b8c7afa]
- Updated dependencies [ee74d07]
- Updated dependencies [7f06e18]
- Updated dependencies [eca5507]
  - @ugas/runtime@0.6.0

## 0.5.0

### Minor Changes

- 01878c1: [Added] The grading API takes Execution Calculations: `GradeOptions.calculations` registers them by `CalculatorClass`, so a pack effect may have `Executions` wherever the run reaches it (an applied effect, a startup effect, an ability's cost, cooldown and task effects, a region's effects). An effect naming a calculation not given still grades as `unsupported` (`not-implemented`), and a region's application now keeps that code instead of a `runtime-error`. `replay.options.calculations` records the names given, sorted.

### Patch Changes

- b69d4b1: [Fixed] In a pack scenario, an `activate` entry or an `active` check of an ability a timeline `grant` entry grants is played against the grants of its instant, so it uses the grant's level instead of failing with `scenario-missing` before the run.
- Updated dependencies [01878c1]
- Updated dependencies [b69d4b1]
  - @ugas/runtime@0.5.0

## 0.4.0

### Minor Changes

- 7f81f06: [Added] The browser hook runs `save`, `load` (with `elapsed`) and `destroy` playtest steps: `window.ugas.save()`, `load(data, { elapsed? })` and `destroy(id)`, with the headless host's meaning. After a load each body moves to its loaded pose at rest, and bodies are created or removed for instances that exist again or no longer exist; after a destroy the instance's body goes. Physics state (velocities, contacts) is not saved. `ViewerPort` gains `save()`, `load(data, options?)` and `destroy(id)`, and `world.load(data, { elapsed })` advances the save by offline time first (§14.5).

### Patch Changes

- bb3ea29: [Changed] An area application (§17.3) has its own result: `applyEffect` on an effect with an `Area` no longer returns `targets` and returns `{ outcome: 'area', handle: null }`, made or not, and the new `applyEffectInArea` returns `{ made, targets }`, each target with the handle its application returned. Each target's application gets the area application's origin as its world origin, also when it came from an anchor.
- 307938a: [Fixed] The grading API follows the area and unload writing rules of the conformance format: a second `unload` is allowed and has no event, a refused `load` does not end the unloaded stretch, an entry a loaded document lists with `Controller` is no placement's instance, a `made` check's targets are known controllers listed once, and `held_by` naming an area entry is refused.
- 8bedbc7: [Changed] A non-predictable calculation a `PredictionClient` finds at a request's first prediction is reported as `predict` (when the controller changed) then `unwind`, an `AuthoritativeOnly` effect is no find (its seed is still drawn), and an instance State gives a predicting client runs none of its calculations when one is `Predictable: false` (§9.5 rule 4, §13.8.6). A find in an activation that is not in the journal (an incorporated Base, an attempt the authority started), also while speculation is discarded, no longer throws: the attempt stops where it is, and however it ends later its cleanup tasks never run on the client (§13.4 rule 5). Every request unwound for a late find is reported `unwind`, in a step, a cancel and a replay too. [Fixed] Only the request whose activation found is unwound, also when another request's first prediction set it off. The cues of other speculation in a step or a cancel that finds late are delivered once instead of lost. A `not-implemented` find puts the whole call back, update included.
- e439b1b: [Changed] A world load creates every instance it lists and ends every controller the world held, with no event, task, end handler or cue (§14.6): `world.controller(id)` gives a new object after a load, and one held from before answers as a destroyed controller (§4.3). A snapshot without `Stream` leaves the created instance the stream of its Seed. The loaded instances come after the GCs the host keeps outside the world in creation order, and an accepted load first closes the instant for those GCs. A refused load closes nothing and leaves nothing of what it created (controller numbers, ordering keys, events, cues). Cue notifications not drained yet are kept across a load, ahead of later ones. A restore or a world load drops pending asynchronous attempts with no outcome or event, and their IDs stay known, also on the new controller of the same identity (§8.8.1). A destruction removes the generated effects last: each region's `GrantedTags` in declared order, then `StartupTags`, then `OwnedTags` (§4.3 step 3); the world snapshot lists them in a fixed place, the same after a load. [Added] `World.subscribeLoad` and `ViewerPort.subscribeLoad`: called once when a world load completes. `WorldOptions.actorId` names a GC outside the world for `InstigatorGC` in a world save and load; a load in which a record whose `InstigatorGC` resolves to another existing GC makes a late `Source` read compares no `CurrentValue` copy (§14.4 step 6), also in `restoreController`. A restore or world load requested while an operation is open, or a world load of another scene the data has, throws a `UgasError` `load-too-early`, not an `InvalidSavedStateError`. The viewer follows the new controllers after every completed load.
- 976c126: [Added] Scene unload (§18.3, §4.3): `world.unload()` destroys every instance of the world in creation order, one whole cleanup after another, then tears down the regions; no region exit is reported. Requested inside an operation, it is carried out when the outermost operation completes. A second call does nothing. A controller kept in the world's group outside the world is not destroyed. The unloaded world holds nothing: no instance, region or spawn point in the snapshot; `advance` and the input calls work, a call naming an instance throws as for an unknown one, and `save()` and `load()` throw. `ViewerPort.unload()`, `PlaytestHost.unload` and a `{ "unload": true }` playtest step are new; the headless host and the browser hook (`window.ugas.unload()`) run it, and the viewer removes the bodies, region meshes and spawn markers.
- Updated dependencies [674cf76]
- Updated dependencies [8645a46]
- Updated dependencies [141869f]
- Updated dependencies [8645a46]
- Updated dependencies [bb3ea29]
- Updated dependencies [b373017]
- Updated dependencies [27bc925]
- Updated dependencies [307938a]
- Updated dependencies [6bcd970]
- Updated dependencies [e1513e5]
- Updated dependencies [a695853]
- Updated dependencies [3631bb6]
- Updated dependencies [6b2a7c7]
- Updated dependencies [ada5c63]
- Updated dependencies [2979fc5]
- Updated dependencies [098254c]
- Updated dependencies [03f0a11]
- Updated dependencies [c5fa9ff]
- Updated dependencies [6a54eb6]
- Updated dependencies [562885a]
- Updated dependencies [736feff]
- Updated dependencies [401c137]
- Updated dependencies [8bedbc7]
- Updated dependencies [d71ac3c]
- Updated dependencies [ed8e654]
- Updated dependencies [e8164de]
- Updated dependencies [bc55898]
- Updated dependencies [d11154a]
- Updated dependencies [dbd4c0a]
- Updated dependencies [acac12e]
- Updated dependencies [4459456]
- Updated dependencies [3d5b374]
- Updated dependencies [d554f05]
- Updated dependencies [c1cfde9]
- Updated dependencies [78a2066]
- Updated dependencies [f94ea54]
- Updated dependencies [55502d9]
- Updated dependencies [28d7749]
- Updated dependencies [1bcdec7]
- Updated dependencies [7f81f06]
- Updated dependencies [e439b1b]
- Updated dependencies [792b9cb]
- Updated dependencies [4925c03]
- Updated dependencies [976c126]
  - @ugas/runtime@0.4.0

## 0.3.0

### Minor Changes

- 2c4e8b4: [Added] Gameplay Cues (§12). An effect's `GameplayCues` fire `Execute` on an Instant application and on each periodic execution, and `Add`/`Remove` when the count of active effects carrying the tag on a controller goes 0 → 1 / 1 → 0. Cues are plain data and never change gameplay: `ControllerGroup.drainCues()`, `world.drainCues()`, `snapshot.cues` for the last tick, and in a playtest observation the cues since the previous one. The viewer shows each cue on its instance with a ring coloured by its tag and lists the last few in the HUD; `window.ugas.drainCues()` returns them.

### Patch Changes

- 396598c: [Changed] Gameplay Cues follow the merged §12.4 notification rules: every cue carries the instigator of the effect instance that caused it (`source`), also on a periodic execution, a queued instance's start and a `Remove`, and none for a region's application (`applyEffect(..., { source: null })`). A cue now also carries the instance's `level`. The viewer HUD shows the level. A controller checkpoint keeps each instance's instigator; an older checkpoint restores none.
- 9784b8b: [Changed] The replay page and the game viewer load as separate chunks, so `?replay=1` no longer downloads three.js or rapier.
- Updated dependencies [53da83d]
- Updated dependencies [396598c]
- Updated dependencies [9bb3bd4]
- Updated dependencies [2c4e8b4]
- Updated dependencies [942b9a3]
- Updated dependencies [f276977]
- Updated dependencies [9288966]
- Updated dependencies [6f07cfc]
- Updated dependencies [17372d1]
- Updated dependencies [3de5ed5]
- Updated dependencies [a5ac356]
  - @ugas/runtime@0.3.0

## 0.2.0

### Minor Changes

- eaae551: [Added] A replay page (`?replay=1`) that loads a saved grade result from a file, a drop, `?result=<url>` or `window.ugasReplay.load`, and steps through its run trace: events, every controller's state with the changes marked, and the checks with their times. `window.ugasReplay` gives agents the same positions as plain data.

### Patch Changes

- Updated dependencies [468f70c]
- Updated dependencies [699b0bf]
- Updated dependencies [435238e]
- Updated dependencies [aaa9078]
- Updated dependencies [d603325]
- Updated dependencies [435238e]
  - @ugas/runtime@0.2.0

## 0.1.0

### Minor Changes

- 59aaae4: [Added] The headless runtime and the fixed viewer, up to milestone 3.
  
  - **Runtime.** Game data is loaded and validated against `@ugas/spec`. A scene becomes a world of Gameplay Controllers with attributes, tags, effects, regions, abilities, ability tasks, spatial targeting, the default team model and input routing.
  - **Playtest.** A script of `set`, `advance` and `observe` steps runs headless from the CLI or in the browser through `window.ugas`, with the same result on every run.
  - **Viewer.** Placements, regions and a HUD drawn from the runtime snapshot. It writes to the runtime only through anchor poses and raw input.

### Patch Changes

- 59aaae4: [Changed] The runtime targets `@ugas/spec` `1.0.0-draft.17`.
  
  - **Teams from data.** A controller's team comes from its configuration's `Team`, and a placement's `Team` replaces it. The snapshot carries `team`, and the HUD shows it.
  - **Controlled instance.** It is the placement with `PlayerIndex: 0`. The `Faction.Player` tag no longer marks it.
  - **Corpora.** The engine series is loaded from the package. Core is 91 scenarios.
- Updated dependencies [59aaae4]
- Updated dependencies [59aaae4]
- Updated dependencies [59aaae4]
- Updated dependencies [41a371b]
- Updated dependencies [3e36283]
- Updated dependencies [41a371b]
- Updated dependencies [59aaae4]
  - @ugas/runtime@0.1.0
