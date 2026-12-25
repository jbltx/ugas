// Late `source` reads (§9.4.2): a live `source` magnitude and a `source` magnitude evaluated at a
// periodic execution. Once the instigator no longer exists, each keeps its Attribute's Current Value
// at the cut (§4.3 step 2, §14.6 "Load", a restore with the instigator absent). The runtime has no
// `executions`, so no `OnExecution` capture.
import { describe, expect, test } from 'vitest';
import { errorCode } from '../../src/errors.ts';
import { ControllerGroup, GameplayController } from '../../src/gc/controller.ts';
import { normalizeEffect } from '../../src/gc/effects.ts';
import { captureController, restoreController, type GCSnapshot } from '../../src/persistence.ts';
import { createWorld, loadGame } from '../../src/index.ts';
import { controllerFromConfig } from '../../src/gc/from-config.ts';
import { arenaFiles } from '../helpers.ts';

const burn = (b: string) => ({ attribute: 'Health', operation: 'Add', magnitude: { type: 'AttributeBased', backingAttribute: b, coefficient: -1 } });
const effects = [
  // Two modifiers read the same Attribute of the instigator: one kept value serves both.
  { name: 'Burn', durationPolicy: 'HasDuration', duration: 10, period: { period: 1 }, modifiers: [burn('Power'), burn('Power')] },
  { name: 'Aura', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Armor', operation: 'Add', magnitude: { type: 'AttributeBased', backingAttribute: 'Power' } }] },
  { name: 'Might', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Power', operation: 'Add', magnitude: 2 }] },
];
const make = (group: ControllerGroup, power: number) => new GameplayController({
  group, effects, attributes: [{ name: 'Health', baseValue: 100 }, { name: 'Power', baseValue: power }, { name: 'Armor', baseValue: 0 }],
});
const sets = [{ name: 'S', attributes: ['Health', 'Power', 'Armor'] }];

describe('§9.4.2 late Source reads once the instigator no longer exists', () => {
  test('destroyed between two executions: later executions use the value at the cut', () => {
    const g = new ControllerGroup();
    const a = make(g, 3);
    const b = make(g, 0);
    b.applyEffect('Burn', { source: a });
    b.applyEffect('Aura', { source: a });
    b.advance(1.5);
    expect(b.baseValue('Health')).toBe(100 - 6);
    a.applyEffect('Might'); // Power 5 at the cut
    a.destroy();
    a.advance(5); // a gone: its clock plays no part
    b.advance(1);
    expect(b.baseValue('Health')).toBe(100 - 6 - 10);
    b.advance(2);
    expect(b.baseValue('Health')).toBe(100 - 6 - 30);
    expect(b.currentValue('Armor')).toBe(5);
    const burnState = b.captureState().effects.find((e) => e.effect === 'Burn')!;
    expect(burnState.source).toBeUndefined();
    expect(burnState.modifiers.map((m) => m.last)).toEqual([5, 5]);
  });

  test('a checkpoint taken after the cut, and one restored after it, give the same reads', () => {
    const g = new ControllerGroup();
    const a = make(g, 3);
    const b = make(g, 0);
    b.applyEffect('Burn', { source: a });
    b.advance(0.5);
    const before = b.captureState(); // reads a live: read 3
    expect(before.effects[0]!.modifiers.map((m) => m.read)).toEqual([3, 3]);
    a.applyEffect('Might');
    a.destroy();
    const after = b.captureState(); // kept: last 5
    b.advance(1);
    const health = b.baseValue('Health');
    // Taken after the cut: the same reads.
    b.restoreState(after);
    b.advance(1);
    expect(b.baseValue('Health')).toBe(health);
    // Taken before the cut, restored after it: the checkpoint's value is kept.
    b.restoreState(before);
    b.advance(1);
    expect(b.baseValue('Health')).toBe(100 - 6);
    expect(b.captureState().effects[0]!.modifiers.map((m) => m.last)).toEqual([3, 3]);
  });

  test('a save with the instigator gone holds SourceLastValues and a restore reads them for a periodic magnitude', () => {
    const g = new ControllerGroup();
    const a = make(g, 3);
    const b = make(g, 0);
    b.applyEffect('Burn', { source: a });
    b.advance(1.5);
    const live = captureController(b, { ownerActorId: 'b', attributeSets: sets, actorId: (gc) => (gc === a ? 'a' : undefined) });
    expect(live.activeEffects[0]).toMatchObject({ instigatorGC: 'a', sourceLastValues: { Power: 3 } });
    a.applyEffect('Might');
    a.destroy();
    const s = JSON.parse(JSON.stringify(captureController(b, { ownerActorId: 'b', attributeSets: sets }))) as GCSnapshot;
    expect(s.activeEffects[0]).toMatchObject({ sourceLastValues: { Power: 5 } });
    expect('instigatorGC' in s.activeEffects[0]!).toBe(false);
    // The keys are not checked: an Attribute no read uses is ignored.
    s.activeEffects[0]!.sourceLastValues!.Unread = 1;
    const fresh = make(new ControllerGroup(), 0);
    restoreController(fresh, s, { ownerActorId: 'b', attributeSets: sets });
    fresh.advance(0.5);
    expect(fresh.baseValue('Health')).toBe(100 - 6 - 10);
    // A save naming an instigator the restoring world does not have: the same.
    const named = JSON.parse(JSON.stringify(live)) as GCSnapshot;
    const other = make(new ControllerGroup(), 0);
    restoreController(other, named, { ownerActorId: 'b', attributeSets: sets });
    other.advance(0.5);
    expect(other.baseValue('Health')).toBe(100 - 6 - 6);
  });

  test('§14.6 Load: a periodic magnitude on a GC outside the world keeps the value read just before the load', () => {
    const g = loadGame(arenaFiles()).game;
    const w = createWorld(g, 'Arena');
    const player = w.controller('player-1');
    const outside = controllerFromConfig(g, 'Goblin', { group: player.group });
    const drain = normalizeEffect({ name: 'Drain', durationPolicy: 'HasDuration', duration: 10, period: { period: 1 },
      modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: { type: 'AttributeBased', backingAttribute: 'AttackPower', coefficient: -0.1 } }] });
    const s = JSON.parse(JSON.stringify(w.save()));
    outside.applyEffect(drain, { source: player });
    player.applyEffect(normalizeEffect({ name: 'Boost', durationPolicy: 'Infinite', modifiers: [{ attribute: 'AttackPower', operation: 'Add', magnitude: 10 }] }));
    const power = player.currentValue('AttackPower');
    const h0 = outside.baseValue('Health');
    w.load(s);
    player.group.advanceUntil(player.group.time + 2.5);
    expect(player.currentValue('AttackPower')).toBe(power - 10); // the load restored it
    expect(outside.baseValue('Health')).toBeCloseTo(h0 - 2 * 0.1 * power);
    expect(outside.captureState().effects.find((e) => typeof e.effect !== 'string' && e.effect.name === 'Drain')!.modifiers[0]!.last).toBe(power);
  });

  test('an effect that never had an instigator reads Source from the target', () => {
    const b = make(new ControllerGroup(), 4);
    b.applyEffect('Burn', { source: null });
    b.advance(1);
    expect(b.baseValue('Health')).toBe(100 - 8);
    b.applyEffect('Might');
    b.advance(1);
    expect(b.baseValue('Health')).toBe(100 - 8 - 12);
  });
});

describe('§14.3.2 a record instigated by another GC holds every Attribute its late Source reads read', () => {
  const setup = () => {
    const g = new ControllerGroup();
    const a = make(g, 3);
    const b = make(g, 0);
    b.applyEffect('Aura', { source: a });
    const s = JSON.parse(JSON.stringify(captureController(b, { ownerActorId: 'b', attributeSets: sets, actorId: (gc) => (gc === a ? 'a' : undefined) }))) as GCSnapshot;
    expect(s.activeEffects[0]).toMatchObject({ instigatorGC: 'a', sourceLastValues: { Power: 3 } });
    delete s.activeEffects[0]!.sourceLastValues;
    return { g, a, s };
  };
  const code = (fn: () => unknown) => { try { fn(); } catch (e) { return errorCode(e); } return "no throw"; };

  test('a controller snapshot lacking one is refused, the instigator present or absent', () => {
    const { g, a, s } = setup();
    const present = make(g, 0);
    expect(code(() => restoreController(present, s, { ownerActorId: 'b', attributeSets: sets, actor: (id) => (id === 'a' ? a : undefined) }))).toBe('content-mismatch');
    expect(code(() => restoreController(make(new ControllerGroup(), 0), s, { ownerActorId: 'b', attributeSets: sets }))).toBe('content-mismatch');
  });

  test('a self-instigated record or one with no instigator needs none', () => {
    const b = make(new ControllerGroup(), 2);
    b.applyEffect('Aura');
    const s = JSON.parse(JSON.stringify(captureController(b, { ownerActorId: 'b', attributeSets: sets }))) as GCSnapshot;
    expect(s.activeEffects[0]!.sourceLastValues).toBeUndefined();
    const fresh = make(new ControllerGroup(), 2);
    restoreController(fresh, s, { ownerActorId: 'b', attributeSets: sets });
    expect(fresh.currentValue('Armor')).toBe(2);
  });

  test('a world save lacking one is refused, the instigator present or absent', () => {
    const siphon = { path: 'entities/extra_effects.yaml', text: ['$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json', 'name: Siphon', 'durationPolicy: Infinite',
      'modifiers:', '  - attribute: Armor', '    operation: Add', '    magnitude: { type: AttributeBased, backingAttribute: AttackPower }', ''].join('\n') };
    const g = loadGame([...arenaFiles(), siphon]).game;
    const w = createWorld(g, 'Arena');
    const ids = w.save().instances.map((i) => i.instanceId);
    const [p, q] = [w.controller(ids[0]!), w.controller(ids[1]!)];
    expect(q.applyEffect('Siphon', { source: p }).outcome).toBe('applied');
    const s = JSON.parse(JSON.stringify(w.save()));
    const rec = s.instances[1].snapshot.activeEffects.find((r: { instigatorGC?: string }) => r.instigatorGC === ids[0]);
    expect(rec.sourceLastValues).toBeDefined();
    delete rec.sourceLastValues;
    expect(code(() => createWorld(g, 'Arena').load(s))).toBe('content-mismatch');
    // Absent: the instigator's instance is left out of the save.
    const gone = JSON.parse(JSON.stringify(s));
    gone.instances.splice(0, 1);
    expect(code(() => createWorld(g, 'Arena').load(gone))).toBe('content-mismatch');
  });
});
