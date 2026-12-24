// Pure comparers, mirroring scripts/run_core_conformance.py and run_behavior_conformance.py.
import type { BehaviorFixture, BehaviorObservation } from './adapter.ts';

export {
  compareCore, compareCoreExpectation, numbersEqual, TOL, type Tolerance,
} from '../src/scenario/compare.ts';

const isNum = (v: unknown): v is number => typeof v === 'number';
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** JSON equality: numbers by value, booleans never numbers, objects by key set, arrays in order. */
export function jsonEqual(actual: unknown, expected: unknown): boolean {
  if (isNum(expected)) return isNum(actual) && actual === expected;
  if (Array.isArray(expected))
    return Array.isArray(actual) && actual.length === expected.length && expected.every((e, i) => jsonEqual(actual[i], e));
  if (isObj(expected)) {
    if (!isObj(actual)) return false;
    const a = Object.keys(actual), e = Object.keys(expected);
    return a.length === e.length && e.every((k) => Object.hasOwn(actual, k) && jsonEqual(actual[k], expected[k]));
  }
  return actual === expected; // string, boolean, null
}

/** All differences for one behaviour fixture; empty means pass. */
export function compareBehavior(fixture: BehaviorFixture, observations: readonly BehaviorObservation[]): string[] {
  if (!Array.isArray(observations) || observations.length !== fixture.steps.length)
    return [`expected ${fixture.steps.length} observations, got ${Array.isArray(observations) ? observations.length : 'none'}`];
  const problems: string[] = [];
  fixture.steps.forEach((step, i) => {
    const obs = observations[i];
    if (!isObj(obs)) { problems.push(`step ${i + 1}: expected an observation object`); return; }
    const expected: Record<string, unknown> = { error: step.error ?? null, ...step.expect };
    for (const [key, want] of Object.entries(expected)) {
      if (!Object.hasOwn(obs, key) || !jsonEqual(obs[key], want))
        problems.push(`step ${i + 1} (${step.op}), ${key}: expected ${JSON.stringify(want)}, got ${JSON.stringify(obs[key])}`);
    }
  });
  return problems;
}
