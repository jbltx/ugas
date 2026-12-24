// The scenario driver's `destroy` entry and `destroyed` trace event (conformance/core/README.md,
// "Destroying a controller"). The package plays E53 to E61; the scenarios here are small and inline.
import { describe, expect, test } from 'vitest';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario, type Play } from '../src/scenario/driver.ts';
import { ScenarioError, type CoreScenario } from '../src/scenario/types.ts';

const play = (s: CoreScenario): Play => {
  const p = playCoreScenario(s, { trace: true });
  if (typeof p === 'symbol') throw new Error('unsupported');
  return p;
};
const scenario = (x: Record<string, unknown>) => ({ series: 'E', title: '', spec: ['4.3'], duration: 4, ...x }) as unknown as CoreScenario;
const world = {
  controllers: [
    { id: 'hero', attributes: [{ name: 'Health', baseValue: 100 }] },
    { id: 'goblin', attributes: [{ name: 'Health', baseValue: 100 }] },
  ],
  effects: [
    { name: 'Ward', durationPolicy: 'Infinite', grantedTags: ['State.Warded'], modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: 10 }] },
    { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -10 }] },
  ],
};

describe('scenario destroy entry', () => {
  test('destroys the controller, which then reads its Base Values and rejects applications', () => {
    const s = scenario({
      id: 'D01', world,
      timeline: [
        { at: 0, apply: 'Ward', target: 'goblin' },
        { id: 'd', at: 1, destroy: 'goblin' },
        { id: 'to', at: 2, apply: 'Hit', target: 'goblin', source: 'hero' },
        { id: 'from', at: 2, apply: 'Hit', target: 'hero', source: 'goblin' },
        { id: 'again', at: 3, destroy: 'goblin' },
      ],
      expect: [
        { check: 'state', controller: 'goblin', before: 'd', current: { Health: 110 }, tags: { 'State.Warded': 1 } },
        { check: 'state', controller: 'goblin', after: 'd', current: { Health: 100 }, base: { Health: 100 }, tags: { 'State.Warded': 0 } },
        { check: 'application', id: 'to', outcome: 'rejected' },
        { check: 'application', id: 'from', outcome: 'rejected' },
        { check: 'state', controller: 'hero', at: 4, current: { Health: 100 } },
        { check: 'events', controller: 'goblin', effect: 'Ward', sequence: [{ event: 'applied', at: 0 }, { event: 'removed', at: 1 }] },
      ],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    const events = p.trace!.events.map((e) => [e.at, e.event, e.controller, e.timeline]);
    // The cleanup's removal, then one `destroyed`, both with the entry's timeline; the second destroy has none.
    expect(events.filter((e) => e[0] === 1)).toEqual([[1, 'removed', 'goblin', 1], [1, 'destroyed', 'goblin', 1]]);
    expect(events.filter((e) => e[1] === 'destroyed')).toHaveLength(1);
    // The destroyed controller stays in `states` with its final state.
    const last = p.trace!.events.at(-1)!;
    expect(last.states!.goblin).toEqual({ current: { Health: 100 }, base: { Health: 100 }, tags: {} });
  });

  test('a destruction is processed in file order with the other entries of its instant', () => {
    const s = scenario({
      id: 'D02', world,
      timeline: [
        { id: 'first', at: 1, apply: 'Hit', target: 'goblin' },
        { id: 'd', at: 1, destroy: 'goblin' },
        { id: 'late', at: 1, apply: 'Hit', target: 'goblin' },
      ],
      expect: [
        { check: 'application', id: 'first', outcome: 'applied' },
        { check: 'application', id: 'late', outcome: 'rejected' },
        { check: 'state', controller: 'goblin', at: 2, current: { Health: 90 }, base: { Health: 90 } },
      ],
    });
    expect(compareCore(s, play(s).observations)).toEqual([]);
  });

  test('needs several controllers, and refuses a later move of the destroyed controller', () => {
    const one = scenario({
      id: 'D03', world: { attributes: [{ name: 'Health', baseValue: 1 }], effects: [] },
      timeline: [{ at: 1, destroy: '' }], expect: [],
    });
    expect(() => playCoreScenario(one)).toThrow(ScenarioError);
    const moved = scenario({
      id: 'D04', world, timeline: [{ at: 1, destroy: 'goblin' }, { at: 2, move: 'goblin', to: [1, 0, 0] }], expect: [],
    });
    expect(() => playCoreScenario(moved)).toThrow(ScenarioError);
  });
});

describe('a failed entry has one rejected event', () => {
  const abilities = [{ name: 'Taunt', tasks: [] }];
  const w = { ...world, effects: [...world.effects, { name: 'Kit', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Taunt' }] }], abilities };
  const run = () => play(scenario({
    id: 'D05', world: w,
    timeline: [
      { at: 0, apply: 'Kit', target: 'goblin' },
      { at: 0.5, activate: 'Taunt', controller: 'hero' },
      { at: 1, destroy: 'goblin' },
      { at: 2, apply: 'Hit', target: 'goblin', source: 'hero' },
      { at: 2, apply: 'Hit', target: 'hero', source: 'goblin' },
      { at: 2, activate: 'Taunt', controller: 'goblin' },
    ],
    expect: [],
  })).trace!.events.filter((e) => e.event === 'rejected').map((e) => [e.timeline, e.controller, e.effect ?? e.ability]);
  test('on a live controller with no grant, a destroyed target or source, and a destroyed controller that activates', () => {
    expect(run()).toEqual([[1, 'hero', 'Taunt'], [3, 'goblin', 'Hit'], [4, 'hero', 'Hit'], [5, 'goblin', 'Taunt']]);
  });
});
