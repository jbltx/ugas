// §9.3: the result must not depend on the host's update step. Every supported core and engine
// scenario is run at several steps and must give the same pass result as one jump per instant.
import { describe, expect, test } from 'vitest';
import { runCoreScenario, UNSUPPORTED } from './adapter.ts';
import { compareCore } from './compare.ts';
import { loadBaseline, loadCore, loadEngine } from './run.ts';

const baseline = loadBaseline();
const passing = new Set([...baseline.core, ...baseline.engine]);
// Scenarios that need a part this runtime lacks would be left out; today there are none.
const scenarios = [...loadCore(), ...loadEngine()].filter((s) => runCoreScenario(s) !== UNSUPPORTED);

describe.each([['whole', Infinity], ['0.1', 0.1], ['1/60', 1 / 60], ['0.037', 0.037]])('step %s', (_label, step) => {
  test.each(scenarios.map((s) => [s.id, s] as const))('%s', (_id, s) => {
    const observed = runCoreScenario(s, step);
    if (observed === UNSUPPORTED) throw new Error(`${s.id} is unsupported`);
    const problems = compareCore(s, observed);
    expect(problems.length === 0).toBe(passing.has(s.id));
  });
});
