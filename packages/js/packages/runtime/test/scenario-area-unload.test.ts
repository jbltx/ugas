// The scenario driver's area entries and `unload` entry: `area` on an inline effect, `origin` on an
// `apply` entry, `rotation` on an inline placement, the `made` outcome of an `application` check
// with its `targets`, and the `unload` entry with its `unloaded` trace event (§17.3, §18.3).
import { describe, expect, test } from 'vitest';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario, type Play } from '../src/scenario/driver.ts';
import { ScenarioError, type CoreScenario } from '../src/scenario/types.ts';

const play = (s: CoreScenario): Play => {
  const p = playCoreScenario(s, { trace: true });
  if (typeof p === 'symbol') throw new Error('unsupported');
  return p;
};
const scenario = (x: Record<string, unknown>) => ({ series: 'E', title: '', spec: ['17.3'], duration: 3, ...x }) as unknown as CoreScenario;
const configurations = [
  { name: 'Mage', attributes: [{ name: 'Health', baseValue: 100 }], team: 'blue' },
  { name: 'Grunt', attributes: [{ name: 'Health', baseValue: 100 }], team: 'red' },
];
const blast = (area: Record<string, unknown> = { shape: 'Sphere', radius: 4, affiliation: 'Hostile' }) => ({
  name: 'Blast', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -10 }],
  applicationBlockedTags: ['State.Shielded'], area: area,
});
const hit = { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -10 }] };
const field = (placements: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
  configurations, effects: [blast(), hit],
  scene: { name: 'Field', placements: [{ controller: 'Mage', instanceId: 'caster', position: [0, 0, 0] }, ...placements], ...extra },
});
const invalid = (s: CoreScenario) => {
  try { play(s); } catch (e) { return e instanceof ScenarioError ? e.code : e; }
  return 'played';
};

describe('scenario area entries', () => {
  test('an area apply is made, with each target in order and its outcome', () => {
    const s = scenario({
      id: 'A01',
      world: field([
        { controller: 'Grunt', instanceId: 'far', position: [3, 0, 0] },
        { controller: 'Grunt', instanceId: 'near', position: [1, 0, 0], startupTags: ['State.Shielded'] },
        { controller: 'Grunt', instanceId: 'out', position: [9, 0, 0] },
      ]),
      timeline: [{ id: 'b', at: 1, apply: 'Blast', source: 'caster', target: 'caster' }],
      expect: [
        { check: 'application', id: 'b', outcome: 'made', targets: [{ controller: 'near', outcome: 'rejected' }, { controller: 'far', outcome: 'applied' }] },
        { check: 'state', controller: 'far', at: 2, current: { Health: 90 } },
        { check: 'events', controller: 'caster', effect: 'Blast', sequence: [] },
      ],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    expect(p.observations[0]).toEqual({ outcome: 'made', targets: [{ controller: 'near', outcome: 'rejected' }, { controller: 'far', outcome: 'applied' }] });
    // Each target's own event carries the entry's timeline, in target order.
    expect(p.trace!.events.filter((e) => e.effect === 'Blast').map((e) => [e.event, e.controller, e.timeline]))
      .toEqual([['rejected', 'near', 0], ['applied', 'far', 0]]);
    // A wrong target list is a difference.
    const wrong = scenario({ ...s, expect: [{ check: 'application', id: 'b', outcome: 'made', targets: [{ controller: 'far', outcome: 'applied' }] }] });
    expect(compareCore(wrong, play(wrong).observations)).toHaveLength(1);
  });

  test('an area apply that fails is rejected, with one rejected event on its target', () => {
    const s = scenario({
      id: 'A02',
      world: field([{ controller: 'Grunt', instanceId: 'ghost' }]),
      timeline: [{ id: 'b', at: 1, apply: 'Blast', target: 'ghost' }],
      expect: [
        { check: 'application', id: 'b', outcome: 'rejected' },
        { check: 'events', controller: 'ghost', effect: 'Blast', sequence: [{ event: 'rejected', at: 1 }] },
      ],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    expect(p.observations[0]).toEqual({ outcome: 'rejected' });
  });

  test('an origin is the application\'s WorldOrigin', () => {
    const s = scenario({
      id: 'A03',
      world: field([{ controller: 'Grunt', instanceId: 'g', position: [10, 0, 0] }]),
      timeline: [{ id: 'b', at: 1, apply: 'Blast', source: 'caster', target: 'caster', origin: [9, 0, 0] }],
      expect: [{ check: 'application', id: 'b', outcome: 'made', targets: [{ controller: 'g', outcome: 'applied' }] }],
    });
    expect(compareCore(s, play(s).observations)).toEqual([]);
  });

  test('a placement Rotation is the anchor\'s orientation: a Cone points along it', () => {
    const s = scenario({
      id: 'A04',
      world: { ...field([
        { controller: 'Grunt', instanceId: 'front', position: [0, 0, 5] },
        { controller: 'Grunt', instanceId: 'back', position: [0, 0, -5] },
      ]), effects: [blast({ shape: 'Cone', radius: 10, halfAngleDeg: 45, affiliation: 'Hostile' })] },
      timeline: [{ id: 'b', at: 1, apply: 'Blast', target: 'caster' }],
      expect: [{ check: 'application', id: 'b', outcome: 'made', targets: [{ controller: 'back', outcome: 'applied' }] }],
    });
    // Turned half a turn about Y: it faces [0, 0, -1].
    (s.world!.scene!.placements as Record<string, unknown>[])[0]!.rotation = [0, 1, 0, 0];
    expect(compareCore(s, play(s).observations)).toEqual([]);
  });

  test('malformed area entries are scenario-invalid', () => {
    const base = { world: field([{ controller: 'Grunt', instanceId: 'g', position: [1, 0, 0] }]) };
    const apply = { id: 'b', at: 1, apply: 'Blast', target: 'caster' };
    const cases: Record<string, unknown>[] = [
      { timeline: [{ ...apply, origin: [1, 0] }], expect: [] },
      { timeline: [{ ...apply, apply: 'Hit', origin: [1, 0, 0] }], expect: [] },
      { timeline: [{ at: 1, move: 'g', to: [0, 0, 0], origin: [1, 0, 0] }], expect: [] },
      { timeline: [{ ...apply, remove_at: 2 }], expect: [] },
      { timeline: [apply], expect: [{ check: 'application', id: 'b', outcome: 'applied' }] },
      { timeline: [apply], expect: [{ check: 'application', id: 'b', outcome: 'made' }] },
      { timeline: [{ ...apply, apply: 'Hit' }], expect: [{ check: 'application', id: 'b', outcome: 'made', targets: [] }] },
      { timeline: [apply], expect: [{ check: 'application', id: 'b', outcome: 'rejected', targets: [] }] },
      { timeline: [apply], expect: [{ check: 'application', id: 'b', outcome: 'made', targets: [{ controller: 'g', outcome: 'made' }] }] },
      // A target is listed once.
      { timeline: [apply], expect: [{ check: 'application', id: 'b', outcome: 'made', targets: [{ controller: 'g', outcome: 'applied' }, { controller: 'g', outcome: 'applied' }] }] },
      // No handle is held_by an area entry.
      { world: { ...base.world, abilities: [{ name: 'Nova' }] }, timeline: [apply, { at: 2, activate: 'Nova', controller: 'g', handle: { held_by: 'b' } }], expect: [] },
    ];
    for (const [k, c] of cases.entries()) expect(invalid(scenario({ id: `A05-${k}`, ...base, ...c })), `case ${k}`).toBe('scenario-invalid');
    // A target is a known controller.
    expect(invalid(scenario({ id: 'A05-u', ...base, timeline: [apply],
      expect: [{ check: 'application', id: 'b', outcome: 'made', targets: [{ controller: 'nobody', outcome: 'applied' }] }] }))).toMatch(/^scenario-/);
    const rotated = (p: Record<string, unknown>, timeline: unknown[] = []) =>
      scenario({ id: 'A06', world: field([{ controller: 'Grunt', instanceId: 'g', ...p }]), timeline, expect: [] });
    expect(invalid(rotated({ rotation: [0, 1, 0, 0] }))).toBe('scenario-invalid');
    expect(invalid(rotated({ position: [1, 0, 0], rotation: [0, 1, 0] }))).toBe('scenario-invalid');
    expect(invalid(rotated({ position: [1, 0, 0], rotation: [0, 1, 0, 0] }, [{ at: 1, save: 'w' }]))).toBe('scenario-invalid');
    expect(invalid(rotated({ position: [1, 0, 0], rotation: [0, 1, 0, 0] }))).toBe('played');
  });
});

describe('scenario unload entry', () => {
  const camp = field([{ controller: 'Grunt', instanceId: 'g', position: [1, 0, 0] }],
    { regions: [{ name: 'Ring', shape: 'Sphere', origin: [0, 0, 0], radius: 5, grantedTags: ['Zone.Ring'] }] });

  test('unloads the scene: its instances are destroyed, a destroyed id is rejected, and the trace ends with unloaded', () => {
    const s = scenario({
      id: 'U01', world: camp, duration: 4,
      timeline: [
        { id: 'out', at: 1, unload: 'Field' },
        { id: 'gone', at: 2, apply: 'Hit', target: 'g' },
      ],
      expect: [
        { check: 'state', controller: 'g', before: 'out', tags: { 'Zone.Ring': 1 } },
        { check: 'state', controller: 'g', after: 'out', current: { Health: 100 }, tags: { 'Zone.Ring': 0 } },
        { check: 'application', id: 'gone', outcome: 'rejected' },
      ],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    expect(p.trace!.events.filter((e) => e.at === 1).map((e) => [e.event, e.controller, e.timeline]))
      .toEqual([['destroyed', 'caster', 0], ['destroyed', 'g', 0], ['unloaded', undefined, 0]]);
  });

  test('the trace of an unload: the placements destroyed in creation order, then the exits of the one that stays, then unloaded', () => {
    const soldier = { name: 'Soldier', attributes: [{ name: 'Health', baseValue: 100 }, { name: 'Armor', baseValue: 0 }] };
    const entry = (id: string, x: number, controller?: string) => ({
      instanceId: id, ...(controller && { controller: controller }), position: [x, 0, 0],
      snapshot: { version: 1, ownerActorId: id, attributeSets: [{ name: 'attributes', attributes: [{ name: 'Health', baseValue: 100 }, { name: 'Armor', baseValue: 0 }] }], activeEffects: [], grantedAbilities: [] },
    });
    const s = scenario({
      id: 'U03', duration: 4,
      world: {
        configurations: [soldier],
        effects: [{ name: 'Bless', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Armor', operation: 'Add', magnitude: 5 }] }],
        scene: {
          name: 'Camp',
          placements: [{ controller: 'Soldier', instanceId: 'a', position: [0, 0, 0] }, { controller: 'Soldier', instanceId: 'b', position: [1, 0, 0] }],
          regions: [{ name: 'Aura', shape: 'Sphere', origin: [0, 0, 0], radius: 5, appliedEffects: ['Bless'], grantedTags: ['Zone.Aura'] }],
        },
      },
      timeline: [
        { id: 'game', at: 1, load: { version: 1, scene: 'Camp', time: 1, instances: [entry('a', 0), entry('b', 1), entry('summon', 2, 'Soldier')] } },
        { at: 2, evaluate: 'regions' },
        { id: 'out', at: 3, unload: 'Camp' },
      ],
      expect: [{ check: 'state', controller: 'summon', after: 'out', current: { Armor: 0 }, tags: { 'Zone.Aura': 0 } }],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    expect(p.trace!.events.filter((e) => e.at === 3).map((e) => [e.event, e.controller, e.effect ?? e.region]))
      .toEqual([
        ['removed', 'a', 'Bless'], ['destroyed', 'a', undefined],
        ['removed', 'b', 'Bless'], ['destroyed', 'b', undefined],
        ['removed', 'summon', 'Bless'], ['left', 'summon', 'Aura'],
        ['unloaded', undefined, undefined],
      ]);
  });

  test('a world restore after an unload loads the scene first, then the save', () => {
    const s = scenario({
      id: 'U02', world: camp, duration: 4,
      timeline: [
        { at: 0, apply: 'Hit', target: 'g' },
        { at: 1, save: 'w' },
        { at: 2, unload: 'Field' },
        { id: 'back', at: 3, restore: 'w' },
        { id: 'again', at: 4, apply: 'Hit', target: 'g' },
      ],
      expect: [
        { check: 'state', controller: 'g', after: 'back', current: { Health: 90 }, tags: { 'Zone.Ring': 1 } },
        { check: 'application', id: 'again', outcome: 'applied' },
      ],
    });
    expect(compareCore(s, play(s).observations)).toEqual([]);
  });

  test('malformed unload entries are scenario-invalid', () => {
    const cases: Record<string, unknown>[] = [
      // No scene: an inline world of one controller.
      { world: { attributes: [{ name: 'Health', baseValue: 100 }], effects: [hit] }, timeline: [{ at: 1, unload: 'Field' }] },
      { world: camp, timeline: [{ at: 1, unload: 'Elsewhere' }] },
      { world: camp, timeline: [{ at: 1, unload: 'Field', target: 'g' }] },
      { world: camp, timeline: [{ at: 1, unload: 'Field' }, { id: 'l', at: 2, load: { version: 1, scene: 'Field', time: 0, instances: [] } }],
        expect: [{ check: 'load', id: 'l', outcome: 'refused' }] },
      { world: camp, timeline: [{ at: 1, unload: 'Field' }, { at: 2, move: 'g', to: [0, 0, 0] }] },
      { world: camp, timeline: [{ at: 1, unload: 'Field' }, { at: 2, save: 'w' }] },
    ];
    for (const [k, c] of cases.entries()) expect(invalid(scenario({ id: `U03-${k}`, expect: [], ...c })), `case ${k}`).toBe('scenario-invalid');
  });

  test('a second unload does nothing: no unloaded event, and its after moment reads the unchanged state', () => {
    const s = scenario({
      id: 'U04', world: camp, duration: 4,
      timeline: [
        { id: 'out', at: 1, unload: 'Field' },
        { id: 'again', at: 2, unload: 'Field' },
      ],
      expect: [{ check: 'state', controller: 'g', after: 'again', current: { Health: 100 }, tags: { 'Zone.Ring': 0 } }],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    expect(p.trace!.events.filter((e) => e.event === 'unloaded').map((e) => [e.at, e.timeline])).toEqual([[1, 0]]);
    expect(p.trace!.events.filter((e) => e.at === 2)).toEqual([]);
  });

  test('a load expected refused does not end the unloaded stretch; an accepted one does', () => {
    const doc = { version: 1, scene: 'Field', time: 0, instances: [] };
    // After an accepted load, a move of a placement's instance is allowed again.
    expect(invalid(scenario({ id: 'U05', world: camp, duration: 4, timeline: [
      { at: 1, unload: 'Field' }, { id: 'l', at: 2, load: { ...doc, instances: [
        { instanceId: 'caster', position: [0, 0, 0], snapshot: { version: 1, ownerActorId: 'caster', attributeSets: [{ name: 'attributes', attributes: [{ name: 'Health', baseValue: 100 }] }], activeEffects: [], grantedAbilities: [] } },
        { instanceId: 'g', position: [1, 0, 0], snapshot: { version: 1, ownerActorId: 'g', attributeSets: [{ name: 'attributes', attributes: [{ name: 'Health', baseValue: 100 }] }], activeEffects: [], grantedAbilities: [] } },
      ] } }, { at: 3, move: "g", to: [0, 0, 0] }], expect: [] }))).toBe("played");
  });

  test('an id a loaded document lists with Controller is no placement\'s instance after an unload', () => {
    const snap = (id: string) => ({ version: 1, ownerActorId: id, attributeSets: [{ name: 'attributes', attributes: [{ name: 'Health', baseValue: 100 }] }], activeEffects: [], grantedAbilities: [] });
    const s = scenario({
      id: 'U06', world: camp, duration: 4,
      timeline: [
        { id: 'game', at: 1, load: { version: 1, scene: 'Field', time: 1, instances: [
          { instanceId: 'caster', position: [0, 0, 0], snapshot: snap('caster') },
          { instanceId: 'g', controller: 'Grunt', position: [1, 0, 0], snapshot: snap('g') },
        ] } },
        { id: 'out', at: 2, unload: 'Field' },
        { at: 3, move: 'g', to: [2, 0, 0] },
        { id: 'still', at: 3, apply: 'Hit', target: 'g' },
      ],
      expect: [{ check: 'application', id: 'still', outcome: 'applied' }],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    expect(p.trace!.events.filter((e) => e.at === 2 && e.event === 'destroyed').map((e) => e.controller)).toEqual(['caster']);
  });
});

describe('an effect with Area named by a region, a Cost or a Cooldown', () => {
  const attributes = [{ name: 'Health', baseValue: 100 }];
  const nova = (expect: Record<string, unknown>[]) => scenario({
    id: 'R01', world: { attributes, effects: [blast(), { name: 'Kit', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Nova' }] }],
      abilities: [{ name: 'Nova', cost: 'Blast' }] },
    timeline: [{ id: 'k', at: 0, apply: 'Kit' }, { id: 'n', at: 1, activate: 'Nova' }], expect,
  });

  test('an ability whose Cost has Area is written only with its refused grant stated', () => {
    expect(invalid(nova([{ check: 'activation', id: 'n', outcome: 'activated' }]))).toBe('scenario-invalid');
    expect(invalid(nova([{ check: 'application', id: 'k', outcome: 'applied' }]))).toBe('scenario-invalid');
    expect(invalid(nova([{ check: 'activation', id: 'n', outcome: 'rejected' }]))).toBe('played');
    expect(invalid(nova([{ check: 'grants', after: 'k', grants: [] }]))).toBe('played');
  });

  test('a region applying an effect with Area is written only with the scene refused', () => {
    const world = { configurations, effects: [blast()], scene: { name: 'Field', placements: [{ controller: 'Mage', instanceId: 'caster', position: [0, 0, 0] }],
      regions: [{ name: 'Ring', shape: 'Sphere', origin: [0, 0, 0], radius: 5, appliedEffects: ['Blast'] }] } };
    expect(invalid(scenario({ id: 'R02', world, timeline: [], expect: [{ check: 'state', controller: 'caster', at: 0, current: { Health: 100 } }] }))).toBe('scenario-invalid');
    expect(invalid(scenario({ id: 'R03', world, duration: 0, timeline: [], expect: [{ check: 'scene', loaded: false }] }))).toBe('played');
  });
});
