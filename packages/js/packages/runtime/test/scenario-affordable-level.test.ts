// The `affordable` check's `level` (conformance/core/README.md, "affordable"): the level of the
// grant whose cost is checked (§9.9). The scenario is the corpus's M15, inline.
import { describe, expect, test } from 'vitest';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario } from '../src/scenario/driver.ts';
import { ScenarioError, type CoreScenario } from '../src/scenario/types.ts';

const scenario = (expect: object[]) => ({
  id: 'T-affordable-level', series: 'M', title: '', spec: ['8.3', '9.9'], duration: 1, timeline: [],
  world: {
    attributes: [{ name: 'Mana', baseValue: 50 }],
    effects: [{
      name: 'ManaCost', durationPolicy: 'Instant',
      modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: { type: 'ScalableFloat', value: -1, curve: 'ManaCostByLevel' } }],
    }],
    curves: [{ name: 'ManaCostByLevel', points: [{ in: 1, out: 20 }, { in: 5, out: 60 }] }],
  },
  expect,
}) as unknown as CoreScenario;

const observed = (s: CoreScenario) => {
  const p = playCoreScenario(s);
  if (typeof p === 'symbol') throw new Error('unsupported');
  return p.observations;
};

describe('affordable at a level', () => {
  test('the cost is read from its curve at the check level, level 1 without one', () => {
    const s = scenario([
      { check: 'affordable', at: 0, cost: 'ManaCost', affordable: true },
      { check: 'affordable', at: 0, cost: 'ManaCost', level: 1, affordable: true },
      { check: 'affordable', at: 0, cost: 'ManaCost', level: 4, affordable: true },
      { check: 'affordable', at: 0, cost: 'ManaCost', level: 5, affordable: false },
      { check: 'state', at: 0, base: { Mana: 50 } },
    ]);
    expect(compareCore(s, observed(s))).toEqual([]);
    expect(observed(s).slice(0, 4)).toEqual([{ affordable: true }, { affordable: true }, { affordable: true }, { affordable: false }]);
  });

  test('a wrong expectation at a level is reported', () => {
    const s = scenario([{ check: 'affordable', at: 0, cost: 'ManaCost', level: 5, affordable: true }]);
    expect(compareCore(s, observed(s))).not.toEqual([]);
  });

  test.each([0, 1.5, -2])('level %s is not a level', (level) => {
    const s = scenario([{ check: 'affordable', at: 0, cost: 'ManaCost', level, affordable: true }]);
    expect(() => playCoreScenario(s)).toThrow(ScenarioError);
  });
});
