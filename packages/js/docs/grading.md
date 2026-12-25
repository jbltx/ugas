# Grading API

How to grade UGAS data against one scenario in the spec's core conformance format.

## Grading API

New, and may change before version 1.0.

It grades UGAS data against one scenario in the spec's core conformance format (`conformance/core/README.md` in `@ugas/spec`). It is meant for tools that grade data written by someone else, such as an agent benchmark. It uses the same driver and comparison as `pnpm conformance`.

```ts
import { gradeScenario, runtimeInfo } from '@ugas/runtime';
import { gradeScenarioDir } from '@ugas/runtime/node';

const result = gradeScenarioDir('games/duel', scenario, { step: 1 / 60, trace: true });
```

- `gradeScenarioDir(dataDir, scenario, options?)` reads `<dataDir>/entities/**` and records each file's sha256.
- `gradeScenario(game, scenario, options?)` takes a game already loaded with `loadGame`. It runs anywhere.
- `runtimeInfo()` gives the runtime version and the `@ugas/spec` version it runs with.
- Options: `step` (the update step, default one jump per instant), `relTol` and `absTol` (default and minimum 1e-9), `trace`, `calculations` (see [Calculations](#calculations)).

A `pack` scenario is built from the given data, not from the spec's genre packs. `pack.name` is not used. An inline `world` scenario ignores the data.

It grades every part of the pinned format: levels and curves (`level`, `world.curves`, the data's `curve` entities), scenes, regions and movement, saves, restores, loads and advances of a controller (series S, §14), with random streams and the advance pass's `"report": true` checks, and random draws (`world.seed`, an inline `roll` entry, series D).

It also grades the grant and ability parts (`world.grants`, `world.abilities`, `grant`, `trigger` and `ungrant` entries, the `grants` and `ungrant` checks, `grants` in a `saved` check). See [conformance.md](conformance.md#grant-scenarios).

The result:

- `status`: `graded`, `unsupported` or `error`. `pass` is true only when graded and every check passes.
- `error`: `stage`, `code` and `message`, with `issues` for data and schema problems. Codes: `data-invalid`, `data-refused`, `not-implemented` (always `unsupported`), `scenario-invalid`, `scenario-missing`, `runtime-error`.
- `observations`: the spec's `--results` shape, one per `expect` entry.
- `checks`: one per `expect` entry, with `expected`, `observed` and `diffs` (paths such as `current.Health` or `sequence[2].at`).
- `trace`: only with `trace: true` and a run that was executed. The spec's run trace (`@ugas/spec/conformance/core/trace.schema.json`): `scenario`, `duration`, `initial` and every effect and ability event in processing order, each with the complete state after it. With several controllers, `initial_states`, and `controller` and `states` on every event. A state has `position` when its controller has an anchor. In a scene scenario it also has `regions`, and the trace always uses the several-controllers form. It does not depend on `step`. A scenario of a refused scene has none.
- `states` (deprecated: use `trace`): every controller's state at each instant the scenario visits. With `trace`, also at every instant an event happens. It stays, unchanged, for results saved in this shape.
- `events` (deprecated, as `states`): every controller's effect events, in processing order.
- `refusedGrants`: grants refused when the scenario's controllers were created (§4.3), each `{ controller, ability, code, reason }`. Always present, empty when none. A scenario that activates a refused ability is `unsupported` when the code is `not-implemented`, and `error` when it is `data-refused`.
- A scenario with one controller names none, so its controller id is the empty string wherever the result names a controller (`states`, `events`, `refusedGrants`). With several controllers it is the scenario's own key.
- `replay`: the scenario, the file hashes and the options, enough to run it again. `replay.options.calculations` lists the names of the calculations given, sorted, and is empty when none.
- `runtime`: what `runtimeInfo()` returns.

Grading never throws for bad data or a bad scenario. Only an invalid option throws.

It is deterministic. The same files, scenario and options give a byte-identical `JSON.stringify(result)`. The result has no timestamps and no absolute paths. `checks` and `observations` do not depend on `step` or `trace`, and the trace frames do not depend on `step`.

Install the published package with `npm install @ugas/runtime` (Node 24 or newer). For unreleased work, link this checkout instead (for example `pnpm add link:../ugas/packages/js/packages/runtime`).

## Calculations

An effect's `executions` names Execution Calculations by `calculatorClass` (§9.5, §15.5). They are code, not data, so the caller gives them in `options.calculations`, by name:

```ts
import type { ExecutionCalculation } from '@ugas/runtime';
import { gradeScenarioDir } from '@ugas/runtime/node';

// 40 damage. The target's Shield takes it first, then its Health.
const ShieldAbsorb: ExecutionCalculation = {
  targetCaptures: [{ attribute: 'Shield', captureTime: 'OnExecution' }],
  execute(_source, target) {
    const damage = 40;
    const absorbed = Math.min(target.get('Shield'), damage);
    return [
      { Attribute: 'Shield', Operation: 'Add', Magnitude: -absorbed },
      { Attribute: 'Health', Operation: 'Add', Magnitude: -(damage - absorbed) },
    ];
  },
};

const result = gradeScenarioDir('games/duel', scenario, { calculations: { ShieldAbsorb } });
```

An effect uses it with `executions: [{ calculatorClass: ShieldAbsorb }]`. This example is a test (`packages/runtime/test/grade-calculations.test.ts`).

- Every effect the run reaches may have `executions`: an applied effect, a startup effect, an ability's `cost`, `cooldown` and task effects, a region's effects, and the effects of an ability an effect grants.
- A calculation reads only the Attributes it declares in `sourceCaptures` and `targetCaptures`, each read at `OnApplication` or `OnExecution`. It also gets the context: `rng`, `effect` (the effect's `name`), `level` and `at` (the tick time).
- It writes only the `ModifierResult`s it returns. They are written to the target's Base Values as an Instant modifier is (§5.2).
- It must be deterministic: the same inputs give the same outputs. It reads no clock and uses no ambient randomness. It draws only from `context.rng`.
- A pack gives no seed. A pack controller's stream is seeded from its place in the scenario, so it is the same on every run, and so are the draws.
- The result records only the names, in `replay.options.calculations`. A replay needs the same code.
- An effect naming a calculation that was not given grades as `unsupported`, code `not-implemented`, stage `data`, with a message that names the effect and the calculation. This is the same whether the effect is found when the controllers are created or later in the run. With no `calculations`, every such effect grades this way.
- An inline world's `roll` entries are registered under names that start with `Roll `. A given calculation with the same name is `scenario-invalid`. A malformed calculation (no `execute`, a bad capture) is `data-refused`.
