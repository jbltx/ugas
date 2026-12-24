# ugas-js

The JavaScript and TypeScript implementation of [UGAS](https://github.com/jbltx/ugas), an open data standard for gameplay ability systems.

[![CI](https://github.com/jbltx/ugas/actions/workflows/js-ci.yml/badge.svg)](https://github.com/jbltx/ugas/actions/workflows/js-ci.yml)
[![npm](https://img.shields.io/npm/v/@ugas/runtime)](https://www.npmjs.com/package/@ugas/runtime)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D24-brightgreen)](https://nodejs.org)

![The arena sample in the viewer](docs/images/arena.png)

*The arena sample in the viewer. The HUD shows the fireball on cooldown and a goblin at 35 Health.*

## What it is

UGAS describes attributes, gameplay tags, effects, abilities, input and spatial queries as data. See the spec at [ugas.jbltx.com](https://ugas.jbltx.com). This repository runs that data: a headless runtime, a small viewer to play it, and two sample games.

- **Headless runtime.** `@ugas/runtime` is pure TypeScript with no three.js and no React. It runs in Node and in the browser.
- **Data-only games.** A game is UGAS YAML under `games/<name>/entities/`. There is no code per game.
- **Deterministic playtests.** Scripts of inputs and observations run the same way for people and for automated agents, headless or in the browser.
- **Conformance.** It passes all 243 core scenarios of the spec's corpora, all 133 engine scenarios, all 108 behaviour fixtures, and the full schema corpus.
- **Grading API.** It grades UGAS data written by someone else against a scenario, with a replayable, byte-stable result.
- **Fixed viewer.** `@ugas/viewer` (three.js, react-three-fiber, Rapier) only reads the runtime's state and writes through two seams: anchors and raw input.

## Install

```sh
npm install @ugas/runtime
```

Needs Node 24 or newer. ESM only.

## Usage

Grade a game's data against one scenario in the spec's core conformance format:

```js
import { runtimeInfo } from '@ugas/runtime';
import { gradeScenarioDir } from '@ugas/runtime/node';

const scenario = {
  id: 'G90-duel-strike-cost',
  series: 'G',
  title: 'Strike costs 20 Mana',
  spec: ['8.4'],
  pack: { name: 'duel', controller: 'Duelist', attributes: ['Mana'] },
  timeline: [{ at: 1, apply: 'StrikeManaCost' }],
  duration: 2,
  expect: [{ check: 'state', at: 2, current: { Mana: 80 } }],
};

const result = gradeScenarioDir('games/duel', scenario); // reads games/duel/entities/**
console.log(result.status, result.pass, runtimeInfo()); // graded true { ... }
```

Run a playtest script headless:

```js
import { createHeadlessHost, createWorld, runScript } from '@ugas/runtime';
import { loadGameDir } from '@ugas/runtime/node';

const { game, issues } = loadGameDir('games/duel');
if (issues.length) throw new Error(JSON.stringify(issues));

const host = createHeadlessHost(createWorld(game));
const observations = await runScript({ steps: [
  { set: { 'Key.Space': 1 } },
  { advance: 0.5 },
  { observe: 'after-strike' },
] }, host);

const dummy = observations['after-strike'].instances.find((i) => i.id === 'dummy-1');
console.log(dummy.attributes.Health); // 85
```

Or use the CLI:

```sh
npx ugas-play validate games/duel
npx ugas-play play games/duel games/duel/playtests/strike.json
```

`validate` prints `{ ok, issues, notes }` and exits 1 on any issue. A note (a `kind` whose `$schema` is not that kind's schema, §1.3, or one of the spec's reference notes, such as a static `Multiply` factor below 0, of 0 or of 1) never makes it fail. A document whose `$schema` names a version newer than the `@ugas/spec` the runtime ships with is an issue: upgrade `@ugas/runtime` to read it. `play` prints the observations as JSON. See [docs/playtest.md](docs/playtest.md) for the script format and [docs/grading.md](docs/grading.md) for the result shape.

## Try the viewer

```sh
git clone https://github.com/jbltx/ugas.git
cd ugas/packages/js
pnpm install
pnpm dev
```

Then open:

- `http://localhost:5173/?game=arena`: move with WASD, click the left mouse button to cast the fireball.
- `http://localhost:5173/?game=duel`: move with WASD, press Space to strike the training dummy.

Add `&paused=1` to step physics only from `window.ugas.advance()`. See [docs/conventions.md](docs/conventions.md#quick-start) for all query parameters.

## Write a game

A game is a folder under `games/` with UGAS entity files in `entities/`. The viewer and runtime supply the rest by convention: a capsule per placement, physics, a mover driven by the `Move` action, and input routed to abilities by `inputId`. Validate the data with `pnpm -s validate games/<name>` and check its behaviour with a playtest script. This is the duel's only ability:

```yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_ability.json
name: StrikeAbility
cost: StrikeManaCost
cooldown: StrikeCooldown
tasks:
  - type: WaitDelay
    params:
      duration: 0.3
  - type: ApplyEffectToTarget
    params:
      effectClass: StrikeDamage
      affiliation: Hostile
      maxRange: 3
```

The formats are in the [UGAS spec](https://ugas.jbltx.com). What the engine adds is in [docs/conventions.md](docs/conventions.md).

### Migrating from 0.10

Since `@ugas/spec` 1.0.0-draft.32, every document key is lowerCamelCase, and the runtime reads only that format. Convert a folder of YAML and JSON data in place with `npx -p @ugas/spec ugas-migrate <folder>`; `loadGame` (and `validate`) refuses a document with PascalCase root keys with one issue that says so. A save load refuses an old save as `malformed`, with a message that names the converter. Convert a save with `convertDocument(save, 'gc_snapshot')` or `convertDocument(save, 'world_save')` from `@ugas/spec/format`. Exported types that mirror a document (`GCSnapshot`, `WorldSave`, attribute definitions) use the new names too. Convert an old save with `convertDocument(document, 'gc_snapshot')` or `convertDocument(document, 'world_save')` from `@ugas/spec/format`. The runtime API follows the new names: an attribute definition is `{ name, baseValue, min?, max? }`, and `GCSnapshot`, `ActiveEffectRecord` and `WorldSave` use the document's keys.

### Migrating from 0.12

Since `@ugas/spec` 1.0.0-draft.34, a `Multiply` magnitude is the factor itself: `1.5` is x1.5, where it used to be `0.5`. Check your data with `npx -p @ugas/spec ugas-migrate multiply --from v1.0.0-draft.33 --check <folders>`, then convert it by running the same command without `--check`. Convert host code by hand: an Execution Calculation that returns `operation: 'Multiply'`, a `CustomCalculation` or a `SetByCaller` value that feeds a `Multiply` must now give the old value + 1. `loadGame` and `validate` add a note for a document left at an older `$schema` version that holds a `Multiply`. Results are equal to before up to floating-point rounding.

## Conformance

`pnpm -s conformance` runs the corpora shipped in `@ugas/spec` 1.0.0-draft.37:

| Corpus | Result |
| --- | --- |
| Schema | 44/44 valid accepted, 117/117 invalid rejected |
| Core | 243 of 243 pass |
| Engine | 133 of 133 pass |
| Behaviour | 108 of 108 pass (the random generator, asynchronous activation and the owning client's prediction) |

Prediction covers the owning client of one controller; the authority side and the wire format are not implemented. State persistence (§14) saves and loads a controller or a whole world as JSON, and advances a save by offline time before a load (§14.5); see [docs/persistence.md](docs/persistence.md). An effect's `grantedAbilities` grants while its instance runs (series H). A host destroys a GC with `gc.destroy()` or `world.destroy(id)` (§4.3), and a playtest with a `destroy` step; `world.unload()` unloads the scene (§18.3), `world.detach(id)` keeps a placed instance through it and `world.subscribeUnload` tells a deferred unload's completion, and a playtest does it with an `unload` step; see [docs/runtime-notes.md](docs/runtime-notes.md#destruction). Execution Calculations (§9.5) are code a host registers by `calculatorClass`; every GC holds a controller stream, and each application of an effect with `executions` draws its own effect stream (see [docs/runtime-notes.md](docs/runtime-notes.md)). See [docs/conformance.md](docs/conformance.md).

## Repository layout

| Path | Contents |
| --- | --- |
| [`packages/runtime`](packages/runtime) | `@ugas/runtime`: loader, world, seams, mover, playtest, grading, CLI, conformance harness |
| [`packages/viewer`](packages/viewer) | `@ugas/viewer`: Vite, React, three.js and Rapier. Private |
| [`games`](games) | Sample games: `arena` (the spec's arena example) and `duel` |
| [`docs`](docs) | Documentation |

## Documentation

- [Architecture](docs/architecture.md): status, rules, layout, determinism, versions and changes.
- [Conventions](docs/conventions.md): the viewer quick start and what the engine does without authoring.
- [Playtests](docs/playtest.md): validating games, the script format, snapshots and the sample workflows.
- [Conformance](docs/conformance.md): the conformance harness and its baseline.
- [Grading API](docs/grading.md): options, result shape and determinism of grading.
- [Replay](docs/replay.md): stepping through a saved grade result in the viewer. Each GitHub release also carries it as one standalone file, `ugas-replay.html`, and the npm package ships it as `@ugas/runtime/replay.html`.
- [Persistence](docs/persistence.md): saving and loading gameplay state (§14), the save format and what is not saved.
- [Runtime notes](docs/runtime-notes.md): what the runtime refuses, its choices and known limits.
- [Spec status](docs/spec-status.md): the pinned spec version, what the runtime follows and what it does not implement yet.
- [Releasing](RELEASING.md): how versions are published.

## Contributing

The repository uses pnpm and Node 24 or newer. Before opening a pull request, run:

```sh
pnpm typecheck
pnpm test
pnpm build
pnpm -s conformance
```

Changes go through pull requests. Every change that affects a package adds a changeset (`pnpm changeset`). See [RELEASING.md](RELEASING.md).

## License

[MIT](LICENSE)
