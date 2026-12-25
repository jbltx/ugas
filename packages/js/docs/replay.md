# Replay

![The replay page on an rpg regeneration scenario](images/replay.png)

The viewer's replay page loads a saved grade result and steps through its run. It reads the result only: it runs no game logic.

## Make a result

Grade with `trace: true` and save the JSON. `games/arena` holds an `entities` folder; `scenario.json` is a scenario in the spec's core conformance format.

```js
import fs from 'node:fs';
import { gradeScenarioDir } from '@ugas/runtime/node';

const scenario = JSON.parse(fs.readFileSync('scenario.json', 'utf8'));
const result = gradeScenarioDir('games/arena', scenario, { trace: true });
fs.writeFileSync('result.json', JSON.stringify(result, null, 1));
```

A result graded without `trace: true` still opens, with its header and checks but no events.

## Open it

Run `pnpm dev` and open `http://localhost:5173/?replay=1`. Then load the result one of these ways:

- pick the file with the file input, or drop it on the page;
- add `&result=<url>`; a file inside the repo is served at `/@fs/<absolute path>`;
- call `window.ugasReplay.load(result)` with the object or its JSON text.

Step with the buttons, the slider or the Left and Right arrow keys. Position 0 is the initial state; position `i` is the state after event `i`. Values changed by the current event are marked with their previous value. A check's time button jumps to the last event at or before that time.

## Standalone page

`ugas-replay.html` is the replay page built into one HTML file. All its JS and CSS are inline, and it loads nothing else. Its header shows the runtime version it was built with next to the `runtime.version` of the loaded result.

Each GitHub release attaches the file built for that version:

```
https://github.com/jbltx/ugas/releases/download/%40ugas%2Fruntime%40<version>/ugas-replay.html
```

Releases up to 0.16.0 were made before the source moved, and stay on `jbltx/ugas-js`:

```
https://github.com/jbltx/ugas-js/releases/download/%40ugas%2Fruntime%40<version>/ugas-replay.html
```

The `@ugas/runtime` npm package carries the same file at `dist/replay/ugas-replay.html`, exported as `@ugas/runtime/replay.html`. To copy it out of the package:

```js
import { copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
copyFileSync(fileURLToPath(import.meta.resolve('@ugas/runtime/replay.html')), 'ugas-replay.html');
```

The export exists only in the published package: in a checkout, `@ugas/runtime` points at its sources and has no built page.

The first release that carries it is the one after 0.5.0, unless the file was added to an earlier release by hand.

Open it one of two ways:

- from disk (`file://`): pick the result with the file input, or drop it on the page;
- served over http next to a result: add `?result=<url>`, relative to the page or absolute. A cross-origin URL needs CORS.

`window.ugasReplay` works the same as on the dev page, so a same-origin parent page can call `iframe.contentWindow.ugasReplay.load(result)`.

Build it locally with `pnpm build:replay`. It writes `packages/viewer/dist-replay/ugas-replay.html`. `pnpm check:replay` checks that the file is the only output and is self-contained. `pnpm build:package` builds the runtime and the page and copies it to `packages/runtime/dist/replay/ugas-replay.html`; `pnpm check:package` checks that the packed tarball lists it.

## Agent hook

`window.ugasReplay` takes and returns plain data:

- `load(result)` returns `{ ok, error? }`;
- `length()` is the number of positions (events + 1, 0 without a trace);
- `goto(i)`, `next()`, `prev()` move and return the new position; `position()` reads it;
- `state()` returns `{ position, at, event, states, changed }`, `states` keyed by controller (`''` for a single controller) and `changed` listing `{ controller, kind, key, previous, value }`;
- `summary()` returns `{ scenario, status, pass, checks: [{ index, pass }], events }`.
