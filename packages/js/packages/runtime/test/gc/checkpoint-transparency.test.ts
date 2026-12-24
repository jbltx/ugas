// Checkpoint transparency (§13.8.3): capture → JSON → restore of every controller must be invisible.
// Every core and engine scenario of the pinned corpus and every `async` behaviour fixture is played
// twice: plainly, and with every controller round-tripped through its checkpoint before each host
// clock call (and, for the async fixtures, before each host request). Results must be identical.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { ControllerGroup, GameplayController } from '../../src/gc/controller.ts';
import { playCoreScenario } from '../../src/scenario/driver.ts';
import { UNSUPPORTED } from '../../src/scenario/types.ts';
import { runAsyncFixture } from '../../conformance/async-model.ts';
import { loadPack } from '../../conformance/pack.ts';
import { loadBehavior, loadCore, loadEngine } from '../../conformance/run.ts';
import type { CoreScenario } from '../../conformance/adapter.ts';

let on = false;
let roundTrips = 0;
const roundTrip = (controllers: readonly GameplayController[]) => {
  if (!on) return;
  for (const gc of controllers) {
    gc.restoreState(JSON.parse(JSON.stringify(gc.captureState())), { keepOrder: true });
    roundTrips++;
  }
};

// The seam: the host-facing clock calls every run goes through, wrapped for the test only.
type Fn = (...args: never[]) => unknown;
const restores: (() => void)[] = [];
function wrap<T extends object>(owner: T, name: string, controllers: (self: unknown, args: unknown[]) => readonly GameplayController[]) {
  const o = owner as Record<string, Fn>;
  const original = o[name]!;
  o[name] = function (this: unknown, ...args: never[]) {
    roundTrip(controllers(this, args));
    return original.apply(this, args);
  } as Fn;
  restores.push(() => { o[name] = original; });
}

beforeAll(() => {
  wrap(GameplayController, 'advanceTogether', (_, [list]) => list as GameplayController[]);
  wrap(GameplayController, 'flushTogether', (_, [list]) => list as GameplayController[]);
  wrap(ControllerGroup.prototype, 'advanceMonotonic', (g) => (g as ControllerGroup).controllers);
  for (const name of ['startAsyncActivation', 'resolveAsyncValidation', 'cancelAttempt'])
    wrap(GameplayController.prototype, name, (gc) => (gc as GameplayController).group.controllers);
});
afterAll(() => { for (const r of restores) r(); });

function twice(play: () => unknown): { plain: string; tripped: string; trips: number } | undefined {
  on = false;
  let plain: unknown;
  try { plain = play(); } catch { return undefined; } // a scenario the runtime cannot run plainly
  if (plain === UNSUPPORTED) return undefined;
  const before = roundTrips;
  on = true;
  try {
    return { plain: JSON.stringify(plain), tripped: JSON.stringify(play()), trips: roundTrips - before };
  } finally {
    on = false;
  }
}

const playCore = (s: CoreScenario) => () => {
  const play = playCoreScenario(s, { ...(s.pack && { game: loadPack(s.pack.name) }), trace: true });
  return play === UNSUPPORTED ? play : { observations: play.observations, states: play.states, events: play.events, trace: play.trace };
};

describe('a checkpoint round trip before every clock call changes nothing', () => {
  const played = { core: 0, engine: 0, async: 0 };
  for (const [corpus, scenarios] of [['core', loadCore()], ['engine', loadEngine()]] as const)
    test.each(scenarios.map((s) => [s.id, s] as const))(`${corpus} %s`, (_, s) => {
      const r = twice(playCore(s));
      if (!r) return;
      played[corpus]++;
      expect(r.tripped).toBe(r.plain);
    });
  test.each(loadBehavior().filter((f) => f.model === 'async').map((f) => [f.id, f] as const))('async %s', (_, f) => {
    const r = twice(() => runAsyncFixture(f))!;
    played.async++;
    expect(r.trips).toBeGreaterThan(0);
    expect(r.tripped).toBe(r.plain);
  });
  test('covers the whole corpus', () => {
    expect(played).toEqual({ core: 243, engine: 133, async: expect.any(Number) });
    expect(played.async).toBeGreaterThan(0);
    expect(roundTrips).toBeGreaterThan(0);
  });
});
