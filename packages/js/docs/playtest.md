# Playtests

How to validate a game and run playtest scripts, headless or in the browser, and what the sample games should show.

## Agent playtest

Validate a game. Prints `{ ok, issues: [{ path, message }], notes: [{ path, message }] }`, exit 1 when any issue. A note is a document whose `kind` and `$schema` disagree (§1.3) or one of the spec's reference notes (such as a static `Multiply` factor below 0, of 0 or of 1); it never fails the run:

```sh
pnpm -s validate games/arena
```

Run a script headless. Prints `{ host, physics, note, observations: { <label>: snapshot } }`:

```sh
pnpm -s play games/arena games/arena/playtests/move-right.json
```

Save and load across a run with `--save` and `--load` (a world save, [docs/persistence.md](persistence.md)): `--load` starts the script from a save of the same scene, `--save` writes the state at the end of the script. `--elapsed <seconds>` with `--load` advances the save by that offline time first ([docs/persistence.md](persistence.md#offline-time-145)). A save the runtime refuses prints `{ ok: false, error, code }`, with a `save-*` code, and exits 1.

```sh
pnpm -s play games/arena first-half.json --save /tmp/arena.json
pnpm -s play games/arena second-half.json --load /tmp/arena.json
```

The script can also come from stdin. pnpm echoes the `$ node ...` line on stderr, with or without `-s`; stdout is pure JSON. So `pnpm -s play ... 2>/dev/null | jq` is safe.

Script format, shared by both hosts:

```json
{ "steps": [
  { "observe": "start" },
  { "set": { "Key.D": 1 } },
  { "advance": 1.0 },
  { "set": { "Key.D": 0 } },
  { "observe": "after-move" }
] }
```

An `advance` step runs fixed ticks of 1/60 s in both hosts, counted the same way: the ticks its time reaches, rounded, with the fraction left carried to the next `advance`. 100 advances of 0.01 s run 60 ticks, as one of 1 s does, and advances shorter than a tick add up. A successful `load` drops the carry.

A `set` step may add `"player": n` to feed local player n (§11.9), as in `{ "set": { "Key.D": 1 }, "player": 1 }`. Without it, the step feeds player 0.

A `set` value is any finite number, so a script can drive an analog input too, such as `{ "Gamepad.LeftStick.X": 0.5 }`. A stick bound as one input (`Gamepad.LeftStick`) is read from its `.X` and `.Y` inputs. A value of 2 or 3 numbers sets a vector input in one call, as in `{ "Gamepad.LeftStick": [0.7, 0.7] }`: a diagonal move gives one edge (§11.10 "Vector inputs"). Naming `.X` alone changes that component only. The value goes through the binding's modifiers; `actions.Move` in the snapshot shows the result.

Two more steps test a game across a save. `{ "save": "label" }` keeps the world save (§14.6) in memory under the label, as its JSON text would give it back; `{ "load": "label" }` loads the latest save of that label into the world; `{ "load": "label", "elapsed": 30 }` advances it by 30 seconds of offline time first ([§14.5](persistence.md#offline-time-145)): the periodic executions missed in the gap are discarded, and the advanced save has no `captureTimestamp`. A `load` needs an earlier `save` of its label in the script. A save holds an ability in progress as if it were cancelled at the save: after the load it is inactive, and its cost and cooldown stay. Input is not saved ([docs/persistence.md](persistence.md)). The headless host keeps the inputs it holds, but a load is a change of GC for every player (§11.9): a key held across it stays off until released. The browser hook does the same: each body moves to its loaded pose at rest, and bodies are created or removed for instances that exist again or no longer exist. Velocities and contacts are not saved.

`{ "destroy": "goblin-1" }` destroys an instance now (§4.3): its GC is cleaned up and the instance leaves the world and the next snapshots ([docs/runtime-notes.md](runtime-notes.md#destruction)). An unknown id fails the script. In the browser the instance's body goes too.

`{ "unload": true }` unloads the scene now (§18.3): the instances of its placements are destroyed in creation order, then the regions go, and the next snapshots hold no region or spawn point and only the instances that are no placement ([docs/runtime-notes.md](runtime-notes.md#destruction)). A `save` step after it fails the script; a `load` step brings the scene back. In the browser the bodies, region meshes and spawn markers go too.

```json
{ "steps": [
  { "set": { "Key.S": 1 } }, { "advance": 1.6 }, { "set": { "Key.S": 0 } },
  { "save": "in-lava" },
  { "advance": 3.0 }, { "observe": "burnt" },
  { "load": "in-lava" },
  { "advance": 3.0 }, { "observe": "burnt-again" }
] }
```

A snapshot has `tick`, `time`, `scene`, `instances[]`, `regions[]`, `spawnPoints[]`, `actions`, `actionSets` (player 0's controlled instance's active action sets, in declaration order), `players` (only when a player other than 0 controls an instance: each player `{ index, instance, actions, actionSets }`, by index), `refusedBindings` (bindings the runtime left out, each `{ set, action?, input?, code, reason }`; an entry with no `action` is a repeated `actionSet` and `platform` pair, whose mappings all are left out; `code` is `not-implemented` or `data-refused`; empty with none) and `cues`. In an observation, `cues` lists every Gameplay Cue (§12) since the previous observation, or since the script started, in processing order; each is `{ tag, type, instance, source, effect, level, at }`, the §12.3 `CueContext`: `tag` is `CueTag`; `type` is `NotifyType`, `Execute` (a burst), `Add` or `Remove` (a looping cue starts or stops); `instance` is `Target`, the one it is on; `source` is `EffectContext.InstigatorGC`, the instigator of the effect instance that caused it (for `Remove`, the instance whose end took the count to 0), or null when it has none (a region's application) or no longer exists; `effect` is `EffectName`; `level` is `Level`; `at` is `Time`, the gameplay time. In `window.ugas.snapshot()` it lists the last tick's cues; `window.ugas.drainCues()` returns those since its last call. To check that a hit produced its cue, assert that the observation after it lists the tag on the instance that was hit. Each instance has:

- `id`, `controller`, `team` (string or null), `position`, `rotation`, `controlled`, `intent.velocity`;
- `attributes`: Current Values;
- `base`: Base Values;
- `tags`: the tags the controller holds;
- `effects`: active effect names, in application order;
- `regions`: names of the scene regions it is inside;
- `abilities`: granted abilities in grant order, each `{ ability, level, inputId?, active }`;
- `refusedAbilities`: grants the runtime refused (§4.3), each `{ ability, code, reason }`. `code` is `not-implemented` or `data-refused`.

Assert on gameplay state (`attributes`, `tags`, `effects`, `regions`), not on positions. Positions differ between hosts and, in the browser, by a few hundredths.

### Host conventions

These are conventions of the JS hosts (headless and browser), not of the spec. A game for another engine need not follow them.

- **The action named `Move` walks.** The mover reads the `Axis2D` action named `Move` of the player's controlled instance; a game with no `Move` binding uses WASD.
- **Forward is -Z.** `intent.velocity` is `[x, 0, -y] * speed` for a `Move` value `[x, y]`, diagonal normalised, so `W` (y = 1) walks towards -Z.
- **Speed is `MoveSpeed`.** The speed is the Current Value of the instance's `MoveSpeed` Attribute, 5 when it registers none. The arena declares it, 5, in `CombatStatsSet`.

[docs/conventions.md](conventions.md#conventions) gives the mover's full rules.

### Sample game workflows

```sh
pnpm -s validate games/arena
pnpm -s play games/arena games/arena/playtests/walk-into-lava.json
```

The lava script walks the player south into `LavaPit`, waits 3 s, walks back out and waits 3 s. Expect, for `player-1`:

- `start`, `before-lava`: Health 100, no region.
- `entered`: Health 95, tags `State.Debuff.Burning` and `Zone.Hazard.Fire`, effects `LavaBurnEffect` and `<Region LavaPit GrantedTags>`, `regions: ["LavaPit"]`.
- `inside`: Health 80 (5 more per second).
- `walked-out`, `later`: Health 80, the burning tag, the zone tag and both effects gone.

```sh
pnpm -s play games/arena games/arena/playtests/cast-fireball.json
```

The fireball script presses the left mouse button, waits for the hit, presses again during the cooldown, then waits it out. The numbers come from the data: Mana 100, cost 25, cooldown 5 s, cast time 0.5 s, 25 damage on the nearest hostile within 20 units, which is `goblin-1` (Health 60 by override). Expect:

- `start`: `player-1` Mana 100, `goblin-1` Health 60, `goblin-2` Health 100.
- `casting`: Mana 75, tags `Cooldown.Ability.Fireball` and `State.Casting`; `goblin-1` still at 60.
- `hit`: `goblin-1` at Health 35, `State.Casting` gone.
- `during-cooldown`: the second press does nothing; Mana stays 75, `goblin-1` stays 35.
- `after-cooldown`: `Cooldown.Ability.Fireball` gone.

In the browser (`?paused=1`) the same script gives the same gameplay state. Entry and exit can shift by a tick, because the body moves at slightly under 5 units per second.

In the browser, `window.ugasReady` becomes `true` once the scene renders. Then `window.ugas` offers:

- `snapshot()`;
- `set(input, value)`, where `value` is a number or a vector of 2 or 3 numbers;
- `advance(seconds)`: resolves after the physics steps of `seconds` at 60 Hz, rounded, with the fraction left carried to the next call: 100 calls of 0.01 s run 60 steps, as one call of 1 s does, and calls shorter than a step add up. The same advances give the same steps as the headless host, which counts its ticks the same way (after a load, a destroy or an unload, the steps start once the bodies follow the world);
- `save()`, `load(data, { elapsed? })`, `destroy(id)` and `unload()`, as in a script;
- `run(script)`: same format, resolves to `{ <label>: snapshot }`.

Duel:

```sh
pnpm -s play games/duel games/duel/playtests/strike.json
```

Expect, for `player-1` and `dummy-1`:

- `casting`: Mana 80, tag `Cooldown.Strike`, `Strike` active; the dummy still at Health 100.
- `hit`: the dummy at Health 85, `Strike` no longer active.
- `on-cooldown`: a second press does nothing; Mana stays 80.
- `walked-away`: the cooldown has ended.
- `out-of-range`: the cast commits (Mana 60) but the dummy is out of range and keeps Health 85.

Use `?paused=1` for browser playtests so that `advance` steps physics exactly.
