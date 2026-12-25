// The scenario driver's world saves (conformance/core/README.md, "World saves"): a `save`, `restore`,
// `load` and `advance` of a world save in a scene scenario, on scenario time; a snapshot of one
// controller among several; and the combinations the format forbids. The scenarios are small and inline.
import { describe, expect, test } from 'vitest';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario, type Play } from '../src/scenario/driver.ts';
import { ScenarioError, type CoreScenario } from '../src/scenario/types.ts';

const play = (s: CoreScenario): Play => {
  const p = playCoreScenario(s, { trace: true });
  if (typeof p === 'symbol') throw new Error('unsupported');
  return p;
};
const scenario = (x: Record<string, unknown>) => ({ series: 'E', title: '', spec: ['14.6'], duration: 10, ...x }) as unknown as CoreScenario;
const drip = { name: 'Drip', durationPolicy: 'HasDuration', duration: 6, period: { period: 1 }, modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -5 }] };
const regen = { name: 'Regen', durationPolicy: 'Infinite', period: { period: 2 }, modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: 3 }] };
/** One configuration `Unit`, placements `a` (at the origin) and `b` (no anchor). */
const scene = {
  configurations: [{ name: 'Unit', attributes: [{ name: 'Health', baseValue: 100 }] }],
  effects: [drip, regen],
  scene: { name: 'Field', placements: [{ controller: 'Unit', instanceId: 'a', position: [0, 0, 0] }, { controller: 'Unit', instanceId: 'b' }] },
};
const snapshot = (health: number, effects: unknown[] = []) => ({
  version: 1, ownerActorId: 'x', attributeSets: [{ name: 'attributes', attributes: [{ name: 'Health', baseValue: health }] }], activeEffects: effects, grantedAbilities: [],
});
/** The trace's times never go back: scenario time never jumps. */
const monotonic = (p: Play) => {
  const at = p.trace!.events.map((e) => e.at);
  expect(at.every((t, i) => i === 0 || t >= at[i - 1]!)).toBe(true);
};

describe('world saves in a scene scenario', () => {
  test('a restore later than its save puts the world back, and times stay on scenario time', () => {
    const s = scenario({
      id: 'W01', world: scene,
      timeline: [
        { id: 'drip', at: 0, apply: 'Drip', target: 'a' },
        { at: 2, save: 'w' },
        { id: 'back', at: 5, restore: 'w' },
        { at: 7, save: 'again' },
      ],
      expect: [
        { check: 'saved', save: 'w', time: 2, instances: [{ id: 'a', position: [0, 0, 0] }, { id: 'b', position: null }], order: [{ controller: 'a', effect: 'Drip' }], copies: true, capture_timestamp: null },
        { check: 'saved', save: 'w', controller: 'a', base: { Health: 90 },
          effects: [{ effectClass: 'Drip', durationPolicy: 'HasDuration', level: 1, instigatorGC: 'a', remainingDuration: 4, periodicState: { periodElapsed: 0, executionCount: 2 } }] },
        { check: 'state', controller: 'a', before: 'back', base: { Health: 75 } },
        { check: 'state', controller: 'a', after: 'back', base: { Health: 90 } },
        { check: 'state', controller: 'a', at: 9, base: { Health: 70 } },
        // The world's clock read 2 at the restore: `again` is at 4 on it.
        { check: 'saved', save: 'again', time: 4 },
        { check: 'executions', controller: 'a', effect: 'Drip', count: 9 },
        { check: 'executions', controller: 'a', effect: 'Drip', until: 7, count: 7 },
        { check: 'events', controller: 'a', effect: 'Drip', sequence: [
          { event: 'applied', at: 0 }, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((at) => ({ event: 'executed', at })), { event: 'expired', at: 9 }] },
      ],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    monotonic(p);
    const calls = p.trace!.events.filter((e) => e.save !== undefined);
    // An event of a world save is of the world: no `controller`.
    expect(calls.map((e) => [e.event, e.save, e.at, e.timeline, e.controller])).toEqual([
      ['saved', 'w', 2, 1, undefined], ['restored', 'w', 5, 2, undefined], ['saved', 'again', 7, 3, undefined]]);
    expect(Object.keys(calls[1]!.states!)).toEqual(['a', 'b']);
    expect(p.events.filter((e) => e.event === 'expired').map((e) => e.at)).toEqual([9]);
    // The set of every controller is `attributes`.
    expect((p.observations[0]!.document as { instances: { snapshot: { attributeSets: { name: string }[] } }[] }).instances
      .map((i) => i.snapshot.attributeSets.map((x) => x.name))).toEqual([['attributes'], ['attributes']]);
  });

  test('a written load creates what it lists, ends what it does not, and a refused one changes nothing', () => {
    const doc = {
      version: 1, scene: 'Field', time: 10,
      instances: [
        { instanceId: 'a', snapshot: { ...snapshot(50, [{ handle: '1', effectClass: 'Drip', durationPolicy: 'HasDuration', level: 1, instigatorGC: 'a', remainingDuration: 2, periodicState: { periodElapsed: 0, executionCount: 0 }, activationOrder: 0 }]), ownerActorId: 'a' } },
        { instanceId: 'summon', controller: 'Unit', snapshot: { ...snapshot(70), ownerActorId: 'summon' } },
      ],
    };
    const s = scenario({
      id: 'W02', world: scene, duration: 6,
      timeline: [
        { id: 'bad', at: 1, load: { ...doc, version: 2 } },
        { id: 'good', at: 3, load: doc },
        { at: 4, apply: 'Drip', target: 'summon' },
      ],
      expect: [
        { check: 'load', id: 'bad', outcome: 'refused', reason: 'unsupported-version' },
        { check: 'load', id: 'good', outcome: 'loaded' },
        { check: 'state', controller: 'a', after: 'bad', base: { Health: 100 } },
        { check: 'state', controller: 'a', after: 'good', base: { Health: 50 } },
        { check: 'state', controller: 'summon', after: 'good', base: { Health: 70 } },
        { check: 'state', controller: 'a', at: 5, base: { Health: 40 } },
        { check: 'events', controller: 'a', effect: 'Drip', sequence: [{ event: 'executed', at: 4 }, { event: 'executed', at: 5 }, { event: 'expired', at: 5 }] },
        { check: 'events', controller: 'summon', effect: 'Drip', sequence: [{ event: 'applied', at: 4 }, { event: 'executed', at: 5 }, { event: 'executed', at: 6 }] },
      ],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    monotonic(p);
    const loads = p.trace!.events.filter((e) => e.load !== undefined);
    expect(loads.map((e) => [e.event, e.load, e.reason, e.controller])).toEqual([['refused', 'bad', 'unsupported-version', undefined], ['loaded', 'good', undefined, undefined]]);
    // `b` was ended by the load; `summon` has no initial state.
    expect(Object.keys(loads[0]!.states!)).toEqual(['a', 'b']);
    expect(Object.keys(loads[1]!.states!)).toEqual(['a', 'summon']);
    expect(Object.keys(p.trace!.events.at(-1)!.states!)).toEqual(['a', 'summon']);
    expect(Object.keys(p.trace!.initial_states!)).toEqual(['a', 'b']);
    expect(loads[1]!.states!.a!.position).toBeUndefined();
  });

  test('an advance of a world save is one list, each entry with its owner and the entry that applied it there', () => {
    const s = scenario({
      id: 'W03', world: scene, duration: 6,
      timeline: [
        // One handle on each controller: the same number.
        { id: 'regen', at: 0, apply: 'Regen', target: 'b' },
        { id: 'drip', at: 0, apply: 'Drip', target: 'a' },
        { at: 0.5, save: 'w' },
        { at: 0.5, advance: 'w', by: 3, as: 'late', timestamp: 1000 },
      ],
      expect: [
        { check: 'advance', as: 'late', outcome: 'advanced' },
        { check: 'missed', as: 'late', list: [
          { owner: 'b', effect: 'Regen', apply: 'regen', first_at: 1.5, period: 2, count: 1, on_application: false },
          { owner: 'a', effect: 'Drip', apply: 'drip', first_at: 0.5, period: 1, count: 3, on_application: false }] },
        { check: 'saved', save: 'late', time: 3.5, capture_timestamp: 1000, copies: true },
        { check: 'saved', save: 'w', capture_timestamp: null },
        { check: 'state', controller: 'a', at: 0.5, base: { Health: 100 } },
      ],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    const ev = p.trace!.events.find((e) => e.advance !== undefined)!;
    expect([ev.event, ev.advance, ev.controller]).toEqual(['advanced', 'late', undefined]);
    // A wrong owner fails the check.
    const wrong = structuredClone(s);
    (wrong.expect[1] as { list: { owner: string }[] }).list[0]!.owner = 'a';
    expect(compareCore(wrong, p.observations)).toHaveLength(1);
  });

  test('configurations with different attributes each save one set named attributes', () => {
    const s = scenario({
      id: 'W04', duration: 2,
      world: {
        configurations: [{ name: 'Unit', attributes: [{ name: 'Health', baseValue: 100 }] }, { name: 'Bard', attributes: [{ name: 'Charisma', baseValue: 5 }] }],
        effects: [drip],
        scene: { name: 'Field', placements: [{ controller: 'Unit', instanceId: 'a' }, { controller: 'Bard', instanceId: 'bard' }] },
      },
      timeline: [{ at: 1, save: 'w' }, { id: 'back', at: 1.5, restore: 'w' }],
      expect: [
        { check: 'saved', save: 'w', controller: 'a', base: { Health: 100 } },
        { check: 'saved', save: 'w', controller: 'bard', base: { Charisma: 5 } },
        { check: 'state', controller: 'bard', after: 'back', base: { Charisma: 5 } },
      ],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    const doc = p.observations[0]!.document as { instances: { snapshot: { attributeSets: { name: string }[] } }[] };
    expect(doc.instances.map((i) => i.snapshot.attributeSets[0]!.name)).toEqual(['attributes', 'attributes']);
  });

  test('configurations with the same attributes and other Base Values keep their own values', () => {
    const s = scenario({
      id: 'W07', duration: 1,
      world: {
        configurations: [{ name: 'Unit', attributes: [{ name: 'Health', baseValue: 100 }] }, { name: 'Boss', attributes: [{ name: 'Health', baseValue: 500 }] }],
        effects: [drip],
        scene: { name: 'Field', placements: [{ controller: 'Unit', instanceId: 'a' }, { controller: 'Boss', instanceId: 'boss' }] },
      },
      timeline: [{ at: 0.5, save: 'w' }],
      expect: [
        { check: 'state', controller: 'a', at: 0, base: { Health: 100 } },
        { check: 'state', controller: 'boss', at: 0, base: { Health: 500 } },
        { check: 'saved', save: 'w', controller: 'boss', base: { Health: 500 } },
      ],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    const doc = p.observations[2]!.document as { instances: { snapshot: { attributeSets: { name: string }[] } }[] };
    expect(doc.instances.map((i) => i.snapshot.attributeSets[0]!.name)).toEqual(['attributes', 'attributes']);
  });
});

describe('a snapshot of one controller among several', () => {
  const world = {
    controllers: [{ id: 'a', attributes: [{ name: 'Health', baseValue: 100 }] }, { id: 'b', attributes: [{ name: 'Health', baseValue: 50 }] }],
    effects: [drip],
  };
  test('captures that controller with its id and the instigator\'s, and its restore touches no other', () => {
    const s = scenario({
      id: 'W05', world, duration: 4,
      timeline: [
        { id: 'drip', at: 0, apply: 'Drip', source: 'b', target: 'a' },
        { at: 0, apply: 'Drip', target: 'b' },
        { at: 1.5, save: 's', controller: 'a' },
        { id: 'back', at: 2.5, restore: 's' },
      ],
      expect: [
        { check: 'saved', save: 's', base: { Health: 95 },
          effects: [{ effectClass: 'Drip', durationPolicy: 'HasDuration', level: 1, instigatorGC: 'b', remainingDuration: 4.5, periodicState: { periodElapsed: 0.5, executionCount: 1 } }] },
        { check: 'state', controller: 'a', after: 'back', base: { Health: 95 } },
        { check: 'state', controller: 'b', after: 'back', base: { Health: 40 } },
        { check: 'events', controller: 'a', effect: 'Drip', sequence: [{ event: 'applied', at: 0 }, { event: 'executed', at: 1 }, { event: 'executed', at: 2 }, { event: 'executed', at: 3 }, { event: 'executed', at: 4 }] },
      ],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    expect((p.observations[0]!.document as { ownerActorId: string }).ownerActorId).toBe('a');
    const calls = p.trace!.events.filter((e) => e.save !== undefined);
    expect(calls.map((e) => [e.event, e.controller])).toEqual([['saved', 'a'], ['restored', 'a']]);
    // The document's set is `attributes` with the controller's attributes, and its owner is its id.
    const renamed = structuredClone(p.observations);
    (renamed[0]!.document as { attributeSets: { name: string }[] }).attributeSets[0]!.name = 'other';
    expect(compareCore(s, renamed).join()).toMatch(/attributeSets/);
  });
});

describe('combinations the format forbids', () => {
  const several = { controllers: [{ id: 'a', attributes: [{ name: 'Health', baseValue: 100 }] }, { id: 'b', attributes: [{ name: 'Health', baseValue: 100 }] }], effects: [drip] };
  const one = { attributes: [{ name: 'Health', baseValue: 100 }], effects: [drip] };
  const cases: [string, Record<string, unknown>, unknown[]][] = [
    ['a save with controller in a scene', scene, [{ at: 1, save: 'w', controller: 'a' }]],
    ['a save without controller among several controllers', several, [{ at: 1, save: 's' }]],
    ['a save with controller with one controller', one, [{ at: 1, save: 's', controller: 'a' }]],
    ['a load among several controllers', several, [{ at: 1, id: 'l', load: { version: 1 } }]],
    ['an advance among several controllers', several, [{ at: 1, save: 's', controller: 'a' }, { at: 1, advance: 's', by: 1, as: 'late' }]],
    ['a load of a document without Instances in a scene', scene, [{ at: 1, id: 'l', load: snapshot(1) }]],
    ['an advance of a document without Instances in a scene', scene, [{ at: 1, advance: snapshot(1), by: 1, as: 'late' }]],
  ];
  test.each(cases)('%s is refused', (_, world, timeline) => {
    expect(() => playCoreScenario(scenario({ id: 'W06', world, timeline, expect: [] }))).toThrow(ScenarioError);
  });
});
