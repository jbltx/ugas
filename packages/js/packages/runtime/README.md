# @ugas/runtime

A headless runtime for [UGAS](https://github.com/jbltx/ugas) data. It loads a game's entities, runs them, plays agent playtest scripts, validates data and grades scenarios in the spec's core conformance format.

Needs Node 24 or newer. ESM only.

```sh
npm install @ugas/runtime
```

## Grading

```js
import { readFileSync } from 'node:fs';
import { runtimeInfo } from '@ugas/runtime';
import { gradeScenarioDir } from '@ugas/runtime/node';

const scenario = JSON.parse(readFileSync('scenario.json', 'utf8'));
const result = gradeScenarioDir('my-game', scenario); // reads my-game/entities/**
console.log(result.status, result.pass, runtimeInfo());
```

## Playtest

```sh
npx ugas-play validate my-game
npx ugas-play play my-game my-game/playtests/move-right.json
```

`validate` prints `{ ok, issues }` and exits 1 on any issue. `play` prints the observations as JSON.

See the [repository](https://github.com/jbltx/ugas/tree/main/packages/js) for the full API, the result shape and the known limits.
