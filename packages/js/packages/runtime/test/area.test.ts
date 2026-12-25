// An effect's `area` (§17.3 "Area application"): one §17.2 query at application, then one ordinary
// application to each target, in distance then creation order.
import { describe, expect, test } from 'vitest';
import { errorCode, SceneRefusedError } from '../src/errors.ts';
import { createWorld } from '../src/world.ts';
import { arenaFiles } from './helpers.ts';
import { ControllerGroup, GameplayController, type Vec3 } from '../src/gc/controller.ts';
import { normalizeEffect } from '../src/gc/effects.ts';
import type { ExecutionCalculation } from '../src/gc/executions.ts';
import { DeterministicRng } from '../src/gc/rng.ts';
import type { Quat } from '../src/snapshot.ts';
import { loadGame } from '../src/game.ts';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario, type Play } from '../src/scenario/driver.ts';
import type { CoreScenario } from '../src/scenario/types.ts';

const hit = (area: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  name: 'Blast', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -10 }], area: area, ...extra,
});
const roll: ExecutionCalculation = { execute: (_s, _t, c) => [{ attribute: 'Health', operation: 'Add', magnitude: -c.rng.nextInt(1, 100) }] };

interface Spec { pos?: Vec3 | (() => Vec3); team?: string; tags?: string[]; rot?: Quat; power?: number }
function world(effects: unknown[], specs: Spec[], seed?: string) {
  const group = new ControllerGroup({ calculations: { Roll: roll } });
  const gcs = specs.map((s, i) => new GameplayController({
    group, effects, ...(s.pos && { anchor: s.pos }), ...(s.team && { team: s.team }), ...(s.rot && { orientation: s.rot }),
    ...(s.tags && { ownedTags: s.tags }), ...(seed !== undefined && { seed: `${seed}${i}` }),
    attributes: [{ name: 'Health', baseValue: 100 }, { name: 'Power', baseValue: s.power ?? 0 }],
  }));
  return { group, gcs };
}
const healths = (gcs: GameplayController[]) => gcs.map((g) => g.baseValue('Health'));

describe('normalization', () => {
  test('accepts an Area with its defaults', () => {
    expect(normalizeEffect(hit({ shape: 'Sphere', radius: { type: 'ScalableFloat', value: 3 } })).area).toEqual({
      shape: 'Sphere', radius: 3, requireTags: [], excludeTags: [], affiliation: 'ExcludeSelf', maxTargets: 0,
    });
    const cone = normalizeEffect(hit({ shape: 'Cone', radius: { type: 'AttributeBased', backingAttribute: 'Power' }, halfAngleDeg: 30, maxTargets: 2, affiliation: 'Hostile', requireTags: ['A.B'] })).area!;
    expect([cone.shape, cone.halfAngleDeg, cone.maxTargets, cone.affiliation, (cone.radius as { type: string }).type]).toEqual(['Cone', 30, 2, 'Hostile', 'AttributeBased']);
  });

  test.each([
    [{}],
    [{ shape: 'Box', radius: 1 }],
    [{ shape: 'Sphere' }],
    [{ shape: 'Cone' }],
    [{ shape: 'Cone', radius: 1 }],
    [{ shape: 'Cone', radius: 1, halfAngleDeg: 181 }],
    [{ shape: 'Sphere', radius: { type: 'ScalableFloat', value: 0 } }],
    [{ shape: 'Sphere', radius: -1 }],
    [{ shape: 'Sphere', radius: 1, maxTargets: -1 }],
    [{ shape: 'Sphere', radius: 1, maxTargets: 1.5 }],
    [{ shape: 'Sphere', radius: 1, affiliation: 'Friends' }],
    [{ shape: 'Sphere', radius: 1, requireTags: ['lower'] }],
    [{ shape: 'Sphere', radius: 1, filter: {} }],
  ])('refuses what the schema refuses: %j', (area) => {
    let code;
    try { normalizeEffect(hit(area)); } catch (e) { code = errorCode(e); }
    expect(code).toBe('data-refused');
  });
});

describe('area application (§17.3)', () => {
  test('rule 1: one query at application; an anchor entering the shape later is not affected', () => {
    let bAt: Vec3 = [9, 0, 0];
    const { group, gcs: [me, a, b] } = world([hit({ shape: 'Sphere', radius: 5 }, { durationPolicy: 'HasDuration', duration: 10 })],
      [{ pos: [0, 0, 0] }, { pos: [1, 0, 0] }, { pos: () => bAt }]);
    const r = me!.applyEffectInArea('Blast');
    expect(r.made).toBe(true);
    expect(r.targets.map((t) => t.target)).toEqual([a]);
    bAt = [2, 0, 0];
    group.advance(1);
    expect(a!.activeEffects().map((e) => e.effect)).toEqual(['Blast']);
    expect(b!.activeEffects()).toEqual([]);
  });

  test('rule 2: an AttributeBased radius is read once, from the instigator', () => {
    const effects = [hit({ shape: 'Sphere', radius: { type: 'AttributeBased', backingAttribute: 'Power' } }),
      { name: 'Boost', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Power', operation: 'Add', magnitude: 2 }] }];
    const { gcs: [me, a, b] } = world(effects, [{ pos: [0, 0, 0], power: 2 }, { pos: [1, 0, 0] }, { pos: [3, 0, 0] }]);
    expect(me!.applyEffectInArea('Blast').targets.map((t) => t.target)).toEqual([a]);
    me!.applyEffect('Boost');
    expect(me!.applyEffectInArea('Blast').targets.map((t) => t.target)).toEqual([a, b]);
    // A radius that evaluates to zero fails the application, which then has no targets.
    const { gcs: [weak] } = world(effects, [{ pos: [0, 0, 0], power: 0 }, { pos: [0, 0, 0] }]);
    expect(weak!.applyEffectInArea('Blast')).toEqual({ made: false, targets: [] });
  });

  test('rule 3: WorldOrigin, else the GC applied to; never the instigator; none fails', () => {
    const { gcs: [me, near, far, ghost] } = world([hit({ shape: 'Sphere', radius: 1.5, affiliation: 'Any' })],
      [{ pos: [0, 0, 0] }, { pos: [1, 0, 0] }, { pos: [10, 0, 0] }, {}]);
    // (a) WorldOrigin
    expect(near!.applyEffectInArea('Blast', { source: me!, worldOrigin: [10, 0, 1] }).targets.map((t) => t.target)).toEqual([far]);
    // (b) the GC it was applied to
    expect(far!.applyEffectInArea('Blast', { source: me! }).targets.map((t) => t.target)).toEqual([far]);
    // The GC applied to has no anchor: the instigator's does not stand in, and nothing changes.
    const before = healths([me!, near!, far!, ghost!]);
    expect(ghost!.applyEffectInArea('Blast', { source: me! })).toEqual({ made: false, targets: [] });
    expect(ghost!.applyEffectInArea('Blast')).toEqual({ made: false, targets: [] });
    expect(healths([me!, near!, far!, ghost!])).toEqual(before);
    // A WorldOrigin still serves when the GC applied to has no anchor.
    expect(ghost!.applyEffectInArea('Blast', { source: me!, worldOrigin: [1, 0, 0] }).targets.map((t) => t.target)).toEqual([near, me]);
  });

  test.each([
    ['Any', ['me', 'ally', 'foe', 'loner']],
    ['Allied', ['me', 'ally']],
    ['Hostile', ['foe']],
    ['Neutral', ['loner']],
    ['SelfOnly', ['me']],
    ['ExcludeSelf', ['ally', 'foe', 'loner']],
    [undefined, ['ally', 'foe', 'loner']],
  ])('rule 4: affiliation %s relative to the instigator', (affiliation, want) => {
    const names = ['me', 'ally', 'foe', 'loner'];
    const { gcs } = world([hit({ shape: 'Sphere', radius: 10, ...(affiliation && { affiliation: affiliation }) })],
      [{ pos: [0, 0, 0], team: 'red' }, { pos: [1, 0, 0], team: 'red' }, { pos: [2, 0, 0], team: 'blue' }, { pos: [3, 0, 0] }]);
    const r = gcs[0]!.applyEffectInArea('Blast');
    expect(r.targets.map((t) => names[gcs.indexOf(t.target)])).toEqual(want);
  });

  test('rule 4: tags filter the candidates', () => {
    const { gcs: [me, a, b, c] } = world([hit({ shape: 'Sphere', radius: 10, requireTags: ['Creature'], excludeTags: ['State.Dead'] })],
      [{ pos: [0, 0, 0] }, { pos: [1, 0, 0], tags: ['Creature.Undead'] }, { pos: [2, 0, 0], tags: ['Creature', 'State.Dead'] }, { pos: [3, 0, 0] }]);
    expect(me!.applyEffectInArea('Blast').targets.map((t) => t.target)).toEqual([a]);
    void b; void c;
  });

  test('rule 5: distance then creation order, and MaxTargets keeps the first', () => {
    const { gcs } = world([hit({ shape: 'Sphere', radius: 10, maxTargets: 3 })],
      [{ pos: [0, 0, 0] }, { pos: [3, 0, 0] }, { pos: [0, 2, 0] }, { pos: [-2, 0, 0] }, { pos: [1, 0, 0] }]);
    const r = gcs[0]!.applyEffectInArea('Blast');
    expect(r.targets.map((t) => gcs.indexOf(t.target))).toEqual([4, 2, 3]);
    expect(healths(gcs)).toEqual([100, 100, 90, 90, 90]);
  });

  test('a Cone faces the instigator\'s orientation (+Z forward)', () => {
    const effects = [hit({ shape: 'Cone', radius: 5, halfAngleDeg: 45 })];
    const spots: Spec[] = [{ pos: [0, 0, 1] }, { pos: [0, 0, -1] }, { pos: [1, 0, 0] }, { pos: [0.2, 0, 2] }];
    const facing = world(effects, [{ pos: [0, 0, 0] }, ...spots]);
    expect(facing.gcs[0]!.applyEffectInArea('Blast').targets.map((t) => facing.gcs.indexOf(t.target))).toEqual([1, 4]);
    // A quarter turn about Y: +Z becomes +X.
    const s = Math.SQRT1_2;
    const turned = world(effects, [{ pos: [0, 0, 0], rot: [0, s, 0, s] }, ...spots]);
    expect(turned.gcs[0]!.applyEffectInArea('Blast').targets.map((t) => turned.gcs.indexOf(t.target))).toEqual([3]);
  });

  test('a Cone whose instigator has no anchor is not made, whatever the origin (§17.1)', () => {
    const { gcs: [ghost, a, b] } = world([hit({ shape: 'Cone', radius: 5, halfAngleDeg: 45, affiliation: 'Any' })], [{}, { pos: [0, 0, 0] }, { pos: [0, 0, 1] }]);
    expect(a!.applyEffectInArea('Blast', { source: ghost! })).toEqual({ made: false, targets: [] });
    expect(a!.applyEffectInArea('Blast', { source: ghost!, worldOrigin: [0, 0, 0] })).toEqual({ made: false, targets: [] });
    expect(healths([ghost!, a!, b!])).toEqual([100, 100, 100]);
  });

  test('made to a GC whose cleanup has begun: a query at its anchor, which is no target (§4.3, §17.3)', () => {
    const { gcs: [me, dying, a, far] } = world([hit({ shape: 'Sphere', radius: 2, affiliation: 'Any' })],
      [{ pos: [0, 0, 5] }, { pos: [0, 0, 0] }, { pos: [1, 0, 0] }, { pos: [9, 0, 0] }]);
    const seen: { targets: (GameplayController | undefined)[]; one: string }[] = [];
    // A handler of the dying GC's cleanup, made by its attacker: the blast at its death.
    dying!.group.observer = {
      created: () => {},
      effect: (gc, e) => {
        if (gc !== dying || e.event !== 'removed' || seen.length) return;
        const r = dying!.applyEffectInArea('Blast', { source: me! });
        const one = dying!.applyEffect({ ...normalizeEffect(hit({ shape: 'Sphere', radius: 2 })), area: undefined }, { source: me! });
        seen.push({ targets: r.targets.map((t) => t.target), one: one.outcome });
      },
      ability: () => {},
    };
    dying!.applyEffect({ ...normalizeEffect({ name: 'Mark', durationPolicy: 'Infinite' }) });
    dying!.destroy();
    expect(seen).toEqual([{ targets: [a], one: 'rejected' }]);
    expect(healths([me!, dying!, a!, far!])).toEqual([100, 100, 90, 100]);
    // Once it is destroyed it has no anchor: the area application is not made.
    expect(dying!.applyEffectInArea('Blast', { source: me! })).toEqual({ made: false, targets: [] });
    expect(dying!.applyEffect('Blast', { source: me! })).toEqual({ outcome: 'area', handle: null });
  });

  test('rule 6: each target obeys the execution policy and the §9.1 tests on its own', () => {
    const effects = [hit({ shape: 'Sphere', radius: 10 }, { durationPolicy: 'HasDuration', duration: 5, executionPolicy: 'RunInSequence', applicationBlockedTags: ['State.Warded'] })];
    const { gcs: [me, a, b] } = world(effects, [{ pos: [0, 0, 0] }, { pos: [1, 0, 0] }, { pos: [2, 0, 0], tags: ['State.Warded'] }]);
    const first = me!.applyEffectInArea('Blast');
    expect(first.targets.map((t) => t.result!.outcome)).toEqual(['applied', 'rejected']);
    const second = me!.applyEffectInArea('Blast');
    expect(second.targets.map((t) => [t.target === a, t.result!.outcome])).toEqual([[true, 'queued'], [false, 'rejected']]);
    expect(a!.events.map((e) => `${e.event}:${e.handle}`)).toEqual(['applied:1', 'queued:2']);
    expect(b!.events.map((e) => e.event)).toEqual(['applied', 'rejected', 'rejected']); // its owned-tags effect, then two rejections
  });

  test('an empty target set is applied, takes no handle and logs nothing', () => {
    const { group, gcs: [me] } = world([hit({ shape: 'Sphere', radius: 1 })], [{ pos: [0, 0, 0] }, { pos: [5, 0, 0] }]);
    const mark = group.events.length;
    expect(me!.applyEffectInArea('Blast')).toEqual({ made: true, targets: [] });
    expect(group.events.length).toBe(mark);
  });

  test('each target draws its own effect seed, in order: two runs are identical', () => {
    const effects = [hit({ shape: 'Sphere', radius: 10 }, { modifiers: [], executions: [{ calculatorClass: 'Roll' }] })];
    const run = () => {
      const { group, gcs } = world(effects, [{ pos: [0, 0, 0] }, { pos: [2, 0, 0] }, { pos: [1, 0, 0] }], '9');
      const r = gcs[0]!.applyEffectInArea('Blast');
      return {
        handles: r.targets.map((t) => t.handle),
        health: healths(gcs),
        streams: gcs.map((g) => g.controllerStreamState()),
        events: group.events.map((e) => `${gcs.indexOf(e.controller)}:${e.event.event}:${e.event.handle}`),
      };
    };
    const one = run();
    expect(one).toEqual(run());
    // The applier is each target: its own controller stream moved (§9.5 rule 3), the instigator's did not.
    expect(one.streams.map((s) => s.draws)).toEqual([0, 2, 2]);
    expect(one.health[1]).not.toBe(100);
  });

  test('an ability task applies through the area, and a Cost or Cooldown with an Area is not granted', () => {
    const effects = [hit({ shape: 'Sphere', radius: 1.5 }), { name: 'Price', durationPolicy: 'Instant', area: { shape: 'Sphere', radius: 1 } }];
    const abilities = [
      { name: 'Nova', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Blast' } }] },
      { name: 'Smite', tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'Blast' } }] },
      { name: 'Bad', cost: 'Price', tasks: [] },
    ];
    const group = new ControllerGroup();
    const mk = (pos: Vec3) => new GameplayController({ group, effects, abilities, anchor: pos, attributes: [{ name: 'Health', baseValue: 100 }] });
    const [me, a, b] = [mk([0, 0, 0]), mk([1, 0, 0]), mk([5, 0, 0])];
    expect(me.tryActivateAbility(me.grantAbility('Nova')).activated).toBe(true);
    expect(healths([me, a, b])).toEqual([100, 90, 100]);
    // ApplyEffectToTarget: the origin is the target's anchor; affiliation stays relative to the instigator.
    expect(me.tryActivateAbility(me.grantAbility('Smite'), b).activated).toBe(true);
    expect(healths([me, a, b])).toEqual([100, 90, 90]);
    // An authoring error, refused and reported as a Cost that is not Instant (§8.3), not a limit of the runtime.
    expect(me.grantAbility('Bad')).toBeNull();
    const refused = me.refusedGrants().find((r) => r.ability === 'Bad')!;
    expect(refused.code).toBe('data-refused');
    expect(refused.reason).toMatch(/must not declare an area/);
  });

  test('under prediction an application to another controller is an overlay and draws its seed', () => {
    const effects = [hit({ shape: 'Sphere', radius: 10, affiliation: 'Any' }, { modifiers: [], executions: [{ calculatorClass: 'Roll' }] })];
    const { gcs: [me, a] } = world(effects, [{ pos: [0, 0, 0] }, { pos: [1, 0, 0] }], '3');
    const shown: GameplayController[] = [];
    me!.speculation = { overlay: (_n, t) => { shown.push(t); } };
    const stream = new DeterministicRng('5', 0);
    const r = me!.applyEffectInArea('Blast', { activation: { stream } });
    expect(shown).toEqual([a]);
    expect(r.targets.map((t) => [t.target === me, t.result?.outcome ?? null])).toEqual([[true, 'applied'], [false, null]]);
    expect(a!.baseValue('Health')).toBe(100);
    expect(stream.save().draws).toBe(4); // one seed per target
  });

  test('a save and restore keeps the instances an area application made, without a new query', () => {
    const effects = [hit({ shape: 'Sphere', radius: 10 }, { durationPolicy: 'HasDuration', duration: 4 })];
    const { group, gcs: [me, a] } = world(effects, [{ pos: [0, 0, 0] }, { pos: [1, 0, 0] }]);
    me!.applyEffectInArea('Blast');
    group.advance(1);
    const cp = JSON.parse(JSON.stringify(a!.captureState()));
    const other = world(effects, [{ pos: [0, 0, 0] }, { pos: [1, 0, 0] }]);
    other.group.advance(1);
    const mark = other.group.events.length;
    other.gcs[1]!.restoreState(cp);
    expect(other.gcs[1]!.activeEffects().map((e) => e.effect)).toEqual(['Blast']);
    expect(other.gcs[0]!.activeEffects()).toEqual([]);
    expect(other.group.events.slice(mark).every((e) => e.controller === other.gcs[1])).toBe(true);
    other.group.advance(3);
    expect(other.gcs[1]!.activeEffects()).toEqual([]);
  });

  test('under prediction a non-predictable calculation on another target reaches the late-find hook once its seed is drawn, before anything is shown (§9.5 rule 4)', () => {
    const secret: ExecutionCalculation = { predictable: false, execute: () => [] };
    const group = new ControllerGroup({ calculations: { Secret: secret } });
    const effects = [hit({ shape: 'Sphere', radius: 10 }, { modifiers: [], executions: [{ calculatorClass: 'Secret' }] })];
    const me = new GameplayController({ group, effects, anchor: [0, 0, 0], attributes: [{ name: 'Health', baseValue: 100 }] });
    const other = new GameplayController({ group, effects, anchor: [1, 0, 0], attributes: [{ name: 'Health', baseValue: 100 }] });
    const shown: GameplayController[] = [];
    const found: (number | undefined)[] = [];
    me.speculation = { overlay: (_n, t) => { shown.push(t); }, nonPredictable: (_d, attempt) => { found.push(attempt); throw new Error('unwound'); } };
    const stream = new DeterministicRng('5', 0);
    expect(() => me.applyEffectInArea('Blast', { activation: { stream, attempt: 7 } })).toThrow('unwound');
    expect(found).toEqual([7]);
    expect(shown).toEqual([]);
    // The seed is drawn first, whatever the application's result (§9.5 rule 3).
    const one = new DeterministicRng('5', 0);
    one.derive();
    expect(stream.save()).toEqual(one.save());
    // The single-target path of a task (applyToOther) reaches it too; with no hook it is refused.
    const single = normalizeEffect({ name: 'Peek', durationPolicy: 'Instant', executions: [{ calculatorClass: 'Secret' }] });
    expect(() => me.applyToOther(other, single, 1, 8, undefined, stream)).toThrow('unwound');
    expect(found).toEqual([7, 8]);
    me.speculation = { overlay: (_n, t) => { shown.push(t); } };
    expect(errorCode((() => { try { me.applyToOther(other, single, 1, 9, undefined, stream); } catch (e) { return e; } })())).toBe('not-implemented');
    expect(shown).toEqual([]);
    one.deriveSeed();
    one.deriveSeed();
    expect(stream.save()).toEqual(one.save());
    expect(other.baseValue('Health')).toBe(100);
  });

  test('a host application with no instigator fails (a region cannot make one: its scene is refused)', () => {
    const { gcs: [me] } = world([hit({ shape: 'Sphere', radius: 10 })], [{ pos: [0, 0, 0] }, { pos: [1, 0, 0] }]);
    expect(me!.applyEffectInArea('Blast', { source: null })).toEqual({ made: false, targets: [] });
  });
});

describe('applyEffectInArea and the area outcome (§4, §17.3)', () => {
  test('made: the targets in order, each with the handle its application returned', () => {
    const { gcs: [me, a, b] } = world([hit({ shape: 'Sphere', radius: 10 }, { durationPolicy: 'HasDuration', duration: 5 })],
      [{ pos: [0, 0, 0] }, { pos: [2, 0, 0] }, { pos: [1, 0, 0] }]);
    const r = me!.applyEffectInArea('Blast');
    expect(r.made).toBe(true);
    expect(r.targets.map((t) => t.target)).toEqual([b, a]);
    expect(r.targets.map((t) => t.handle)).toEqual([b!.activeEffects()[0]!.handle, a!.activeEffects()[0]!.handle]);
    expect(r.targets.every((t) => t.handle !== null && t.handle === t.result!.handle)).toBe(true);
  });

  test('made with every target rejected: made, each handle null', () => {
    const { gcs: [me] } = world([hit({ shape: 'Sphere', radius: 10 }, { applicationBlockedTags: ['State.Warded'] })],
      [{ pos: [0, 0, 0] }, { pos: [1, 0, 0], tags: ['State.Warded'] }, { pos: [2, 0, 0], tags: ['State.Warded'] }]);
    const r = me!.applyEffectInArea('Blast');
    expect(r.made).toBe(true);
    expect(r.targets.map((t) => [t.handle, t.result!.outcome])).toEqual([[null, 'rejected'], [null, 'rejected']]);
  });

  test('not made: no targets, nothing changed, for each reason', () => {
    const effects = [hit({ shape: 'Sphere', radius: 10, affiliation: 'Any' }), hit({ shape: 'Cone', radius: 10, halfAngleDeg: 30 }, { name: 'Fan' })];
    const { group, gcs: [me, a, ghost] } = world(effects, [{ pos: [0, 0, 0] }, { pos: [1, 0, 0] }, {}]);
    const other = new GameplayController({ group: new ControllerGroup(), effects, anchor: [0, 0, 0], attributes: [{ name: 'Health', baseValue: 100 }] });
    other.group.advance(1);
    const gone = new GameplayController({ group, effects, anchor: [0, 0, 0], attributes: [{ name: 'Health', baseValue: 100 }] });
    gone.destroy();
    const notMade = { made: false, targets: [] };
    expect(ghost!.applyEffectInArea('Blast', { source: me! })).toEqual(notMade); // no origin
    expect(a!.applyEffectInArea('Fan', { source: ghost! })).toEqual(notMade); // a Cone whose instigator has no anchor
    expect(a!.applyEffectInArea('Blast', { source: null })).toEqual(notMade); // no instigator
    expect(a!.applyEffectInArea('Blast', { source: gone })).toEqual(notMade); // the instigator no longer exists
    expect(a!.applyEffectInArea('Blast', { source: other })).toEqual(notMade); // the instigator is on another clock
    expect(gone.applyEffectInArea('Blast', { source: me! })).toEqual(notMade); // the GC applied to left its world
    expect(healths([me!, a!])).toEqual([100, 100]);
    // A radius that evaluates to zero.
    const zero = world([hit({ shape: 'Sphere', radius: { type: 'AttributeBased', backingAttribute: 'Power' } })], [{ pos: [0, 0, 0] }, { pos: [0, 0, 0] }]);
    expect(zero.gcs[0]!.applyEffectInArea('Blast')).toEqual(notMade);
  });

  test('an effect with no Area: one ordinary application to the GC it is called on', () => {
    const effects = [{ name: 'Burn', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }], applicationBlockedTags: ['State.Warded'] }];
    const { gcs: [me, a, warded] } = world(effects, [{}, {}, { tags: ['State.Warded'] }]);
    const applied = a!.applyEffectInArea('Burn', { source: me! });
    expect(applied.made).toBe(true);
    expect(applied.targets.map((t) => [t.target, t.handle, t.result!.outcome])).toEqual([[a, a!.activeEffects()[0]!.handle, 'applied']]);
    const failed = warded!.applyEffectInArea('Burn', { source: me! });
    expect(failed.made).toBe(true);
    expect(failed.targets.map((t) => [t.target, t.handle, t.result!.outcome])).toEqual([[warded, null, 'rejected']]);
    a!.destroy();
    expect(a!.applyEffectInArea('Burn', { source: me! })).toEqual({ made: false, targets: [] });
    expect(warded!.applyEffectInArea('Burn', { source: a! })).toEqual({ made: false, targets: [] });
  });

  test('applyEffect on an area effect: outcome area, no handle, each target changed once', () => {
    const { group, gcs: [me, a, b] } = world([hit({ shape: 'Sphere', radius: 1.5 })], [{ pos: [0, 0, 0] }, { pos: [1, 0, 0] }, { pos: [9, 0, 0] }]);
    const mark = group.events.length;
    expect(me!.applyEffect('Blast')).toEqual({ outcome: 'area', handle: null });
    expect(healths([me!, a!, b!])).toEqual([100, 90, 100]);
    expect(group.events.length - mark).toBe(1);
    // Not made: the same outcome.
    expect(me!.applyEffect('Blast', { source: null })).toEqual({ outcome: 'area', handle: null });
  });

  test('rule 6: each target application has the area origin as its WorldOrigin, also from an anchor', () => {
    // Nothing in the runtime reads a target application's WorldOrigin yet: it is seen in the options
    // each target's application receives.
    const { gcs: [me, at, a] } = world([hit({ shape: 'Sphere', radius: 2 })], [{ pos: [0, 0, 0] }, { pos: [5, 0, 0] }, { pos: [6, 0, 0] }]);
    const seen: unknown[] = [];
    const inner = a as unknown as { applyOne: (d: unknown, o: { worldOrigin?: unknown }) => unknown };
    const orig = inner.applyOne.bind(a);
    inner.applyOne = (d, o) => { seen.push(o.worldOrigin); return orig(d, o); };
    at!.applyEffectInArea('Blast', { source: me! });
    expect(seen).toEqual([[5, 0, 0]]);
    at!.applyEffectInArea('Blast', { source: me!, worldOrigin: [6, 0, 1] });
    expect(seen).toEqual([[5, 0, 0], [6, 0, 1]]);
  });
});

describe('a region cannot make an area application (§17.4, §18.2)', () => {
  test('a region whose AppliedEffects names an effect with an Area: the scene is not loaded', () => {
    const game = loadGame(arenaFiles()).game;
    const scene = structuredClone(game.byType.scene!.Arena!);
    const withArea = { ...game, byType: { ...game.byType, gameplay_effect: { ...game.byType.gameplay_effect, Blast: hit({ shape: 'Sphere', radius: 1 }) } } };
    scene.regions[0].appliedEffects = ['Blast'];
    expect(() => createWorld(withArea, undefined, { scene })).toThrow(SceneRefusedError);
    // The same region without it loads.
    scene.regions[0].appliedEffects = [];
    expect(createWorld(withArea, undefined, { scene }).instanceIds.length).toBeGreaterThan(0);
  });
});

// The core format (README, "Several controllers"): an apply entry of an effect with an `area` uses
// the anchor of its `target` as the origin. Only a pack effect can carry one: the inline effect
// shape has no `area`, and nothing in the format writes a WorldOrigin or an orientation.
describe('scenario driver', () => {
  const v = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';
  const text = `$schema: ${v}/attribute_set.json
name: Vitals
attributes:
  - name: Health
    defaultBaseValue: 100.0
---
$schema: ${v}/gameplay_controller.json
name: Unit
ownerActor:
  actorType: Enemy
attributeSets:
  - name: Vitals
---
$schema: ${v}/gameplay_effect.json
name: Shockwave
durationPolicy: Instant
modifiers:
  - attribute: Health
    operation: Add
    magnitude: { type: ScalableFloat, value: -10 }
area:
  shape: Sphere
  radius: { type: ScalableFloat, value: 3 }
  affiliation: Hostile
`;
  const { game, issues } = loadGame([{ path: 'area.yaml', text }]);
  test('an apply entry of an Area effect hits every hostile in range of the target', () => {
    expect(issues).toEqual([]);
    const unit = (id: string, x: number, team: string) => ({ id, controller: 'Unit', position: [x, 0, 0], team });
    const s = {
      id: 'EX-area', series: 'E', title: '', spec: ['17.3'], duration: 1,
      pack: { name: 'area', controllers: [unit('me', 0, 'red'), unit('friend', 1, 'red'), unit('foe', 2, 'blue'), unit('far', 9, 'blue')] },
      timeline: [{ at: 0, apply: 'Shockwave', target: 'me' }],
      expect: ['me', 'friend', 'foe', 'far'].map((c) => ({ check: 'state', controller: c, at: 1, base: { Health: c === 'foe' ? 90 : 100 } })),
    } as unknown as CoreScenario;
    const play = playCoreScenario(s, { game }) as Play;
    expect(compareCore(s, play.observations)).toEqual([]);
  });
});
