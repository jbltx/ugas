import { describe, expect, test } from 'vitest';
import { GameplayController, normalizeEffect } from '../../src/index.ts';

const hp = [{ name: 'Health', baseValue: 100, min: 0, max: 100 }];
const seq = (gc: GameplayController, effect: string) =>
  gc.events.filter((e) => e.effect === effect).map((e) => `${e.event}@${e.at}`);

describe('normalizeEffect', () => {
  test('accepts a ScalableFloat with a static Value and ignores cosmetic fields', () => {
    const def = normalizeEffect({
      name: 'Lava', durationPolicy: 'HasDuration', duration: { type: 'ScalableFloat', value: 3 },
      period: { period: 1, executeOnApplication: true }, effectTags: ['DamageType.Fire'], metadata: { displayName: 'x' },
      modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: { type: 'ScalableFloat', value: -5 } }],
    });
    expect(def.duration).toBe(3);
    expect(def.modifiers[0]!.magnitude).toBe(-5);
    expect(def.period).toEqual({ period: 1, executeOnApplication: true });
    expect([def.executionPolicy, def.priority]).toEqual(['RunInParallel', 0]);
  });

  test.each([
    [{ executions: [{ calculatorClass: '' }] }, /"E": executions\[0\]\.calculatorClass/],
    [{ executions: [{ Calc: 'C' }] }, /"E": executions\[0\]\.Calc/],
    [{ area: {} }, /"E": area/],
    [{ grantedAbilities: [] }, /"E": grantedAbilities/],
    [{ modifiers: [{ attribute: 'H', operation: 'Add', magnitude: { type: 'ScalableFloat', value: 1, curve: 'c', curveInput: 'Time' } }] }, /modifiers\[0\]\.magnitude\.curveInput/],
    [{ durationPolicy: 'Infinite', period: { period: { type: 'AttributeBased', backingAttribute: 'H' } } }, /"E": period\.period: magnitude type "AttributeBased"/],
    [{ modifiers: [{ attribute: 'H', operation: 'Add', magnitude: { type: 'AttributeBased', backingAttribute: 'H', curve: 'c' } }] }, /modifiers\[0\]\.magnitude\.curve/],
    [{ modifiers: [{ attribute: 'H', operation: 'Add', magnitude: { type: 'SetByCaller', dataTag: 'D' } }] }, /SetByCaller/],
    [{ modifiers: [{ attribute: 'H', operation: 'Add', magnitude: { type: 'CustomCalculation', calculatorClass: 'C' } }] }, /CustomCalculation/],
  ])('refuses what it cannot express: %j', (extra, error) => {
    expect(() => normalizeEffect({ name: 'E', durationPolicy: 'Instant', ...extra })).toThrow(error);
  });
});

describe('GameplayController', () => {
  test('instant writes the base; duration reverts', () => {
    const gc = new GameplayController({ attributes: hp, effects: [
      { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -30 }] },
      { name: 'Weak', durationPolicy: 'HasDuration', duration: 2, modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -10 }] },
    ] });
    expect(gc.applyEffect('Hit')).toEqual({ outcome: 'applied', handle: 1 }); // an Instant takes a number (§9.9)
    expect(gc.applyEffect('Weak')).toEqual({ outcome: 'applied', handle: 2 });
    expect([gc.currentValue('Health'), gc.baseValue('Health')]).toEqual([60, 70]);
    gc.advance(2);
    expect(gc.currentValue('Health')).toBe(70);
    expect(seq(gc, 'Weak')).toEqual(['applied@0', 'expired@2']);
  });

  test('periodic: floor(D/P) executions plus one on application, independent of the step', () => {
    const effects = [{ name: 'Poison', durationPolicy: 'HasDuration', duration: 0.3, period: { period: 0.1, executeOnApplication: true },
      modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -5 }] }];
    for (const steps of [[1], Array(10).fill(0.1), Array(60).fill(1 / 60)]) {
      const gc = new GameplayController({ attributes: hp, effects });
      gc.applyEffect('Poison');
      for (const dt of steps) gc.advance(dt);
      expect(gc.executions('Poison')).toBe(4);
      expect(gc.baseValue('Health')).toBe(80);
      expect(seq(gc, 'Poison').at(-1)).toBe('expired@0.3');
    }
  });

  test('RunInSequence queues, MaxInstances counts the queue, removing a queued instance', () => {
    const gc = new GameplayController({ attributes: hp, effects: [
      { name: 'Stun', durationPolicy: 'HasDuration', duration: 4, executionPolicy: 'RunInSequence', maxInstances: 3, grantedTags: ['State.Stunned'] },
    ] });
    gc.applyEffect('Stun');
    const b = gc.applyEffect('Stun');
    const c = gc.applyEffect('Stun');
    expect([b.outcome, c.outcome, gc.applyEffect('Stun').outcome]).toEqual(['queued', 'queued', 'rejected']);
    expect(gc.removeEffect(b.handle!)).toBe(true);
    expect(gc.tagCount('State.Stunned')).toBe(1);
    gc.advance(8);
    expect(seq(gc, 'Stun')).toEqual(['applied@0', 'queued@0', 'queued@0', 'rejected@0', 'removed@0', 'expired@4', 'applied@4', 'expired@8']);
    expect(gc.removeEffect(c.handle!)).toBe(false);
  });

  test('RunInMerge extends to the later end and returns the existing handle; MaxInstances does not apply', () => {
    const gc = new GameplayController({ attributes: hp, effects: [
      { name: 'Haste', durationPolicy: 'HasDuration', duration: 5, executionPolicy: 'RunInMerge', maxInstances: 1 },
    ] });
    const a = gc.applyEffect('Haste');
    gc.advance(3);
    expect(gc.applyEffect('Haste')).toEqual({ outcome: 'merged', handle: a.handle });
    gc.advance(10);
    expect(seq(gc, 'Haste')).toEqual(['applied@0', 'merged@3', 'expired@8']);
  });

  test('RunInParallel stacks modifiers and tags', () => {
    const gc = new GameplayController({ attributes: hp, effects: [
      { name: 'Slow', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -10 }], grantedTags: ['A.B'] },
    ] });
    const a = gc.applyEffect('Slow');
    gc.applyEffect('Slow');
    expect([gc.currentValue('Health'), gc.tagCount('A.B'), gc.allTagCount('A')]).toEqual([80, 2, 2]);
    gc.removeEffect(a.handle!);
    expect([gc.currentValue('Health'), gc.tagCount('A.B')]).toEqual([90, 1]);
  });

  test('required and blocked tags, owned tags', () => {
    const gc = new GameplayController({ attributes: hp, ownedTags: ['State.Alive'], effects: [
      { name: 'Heal', durationPolicy: 'Instant', applicationRequiredTags: ['State'], applicationBlockedTags: ['State.Dead'] },
      { name: 'Die', durationPolicy: 'Infinite', grantedTags: ['State.Dead'] },
    ] });
    expect(gc.applyEffect('Heal').outcome).toBe('applied');
    gc.applyEffect('Die');
    expect(gc.applyEffect('Heal').outcome).toBe('rejected');
    expect(gc.allTagCount('State')).toBe(2);
  });

  test('canAfford: unclamped, against the resolved Min (0 by default)', () => {
    const gc = new GameplayController({ attributes: [{ name: 'Mana', baseValue: 20 }, { name: 'Floor', baseValue: 5 },
      { name: 'Rage', baseValue: 20, min: 'Floor' }], effects: [
      { name: 'Spell', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -20 }] },
      { name: 'Big', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -21 }] },
      { name: 'Fury', durationPolicy: 'Instant', modifiers: [{ attribute: 'Rage', operation: 'Add', magnitude: -16 }] },
    ] });
    expect([gc.canAfford('Spell'), gc.canAfford('Big'), gc.canAfford('Fury')]).toEqual([true, false, false]);
  });

  test('advanceUntil leaves events due at t for flush, so applications at t come first', () => {
    const gc = new GameplayController({ attributes: [{ name: 'MaxHealth', baseValue: 100 }, { name: 'Health', baseValue: 100, max: 'MaxHealth' }], effects: [
      { name: 'Vigor', durationPolicy: 'HasDuration', duration: 1, modifiers: [{ attribute: 'MaxHealth', operation: 'Add', magnitude: 50 }] },
      { name: 'Heal', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: 50 }] },
    ] });
    gc.applyEffect('Vigor');
    gc.advanceUntil(1);
    gc.applyEffect('Heal');
    expect(gc.baseValue('Health')).toBe(150);
    gc.flush();
    expect(gc.currentValue('Health')).toBe(100);
    expect(() => gc.advanceUntil(0.5)).toThrow();
  });

  test('an unknown effect throws', () => {
    expect(() => new GameplayController({ attributes: hp }).applyEffect('Nope')).toThrow(/Nope/);
  });
});

describe('a modifier on an attribute the controller does not register is skipped (§9.1)', () => {
  const mods = [
    { attribute: 'Mana', operation: 'Add', magnitude: { type: 'AttributeBased', backingAttribute: 'Nope' } },
    { attribute: 'Health', operation: 'Add', magnitude: -5 },
  ];

  test('Instant: the other modifiers apply, nothing throws', () => {
    const gc = new GameplayController({ attributes: hp, effects: [{ name: 'Burn', durationPolicy: 'Instant', modifiers: mods }] });
    expect(gc.applyEffect('Burn')).toEqual({ outcome: 'applied', handle: 1 });
    expect(gc.baseValue('Health')).toBe(95);
  });

  test('periodic HasDuration: tags, duration and every execution apply as usual', () => {
    const gc = new GameplayController({ attributes: hp, effects: [{
      name: 'Lava', durationPolicy: 'HasDuration', duration: 3, period: { period: 1, executeOnApplication: true },
      grantedTags: ['State.Debuff.Burning'], modifiers: mods,
    }] });
    expect(gc.applyEffect('Lava').outcome).toBe('applied');
    expect(gc.tagCount('State.Debuff.Burning')).toBe(1);
    expect(gc.baseValue('Health')).toBe(95);
    gc.advance(3);
    expect(gc.baseValue('Health')).toBe(80);
    expect(gc.executions('Lava')).toBe(4);
    expect(gc.tagCount('State.Debuff.Burning')).toBe(0);
    expect(seq(gc, 'Lava').at(-1)).toBe('expired@3');
  });

  test('a durational modifier is skipped and the others stay until removal', () => {
    const gc = new GameplayController({ attributes: hp, effects: [{ name: 'Aura', durationPolicy: 'Infinite', grantedTags: ['A'], modifiers: mods }] });
    const h = gc.applyEffect('Aura').handle!;
    expect([gc.currentValue('Health'), gc.tagCount('A')]).toEqual([95, 1]);
    gc.removeEffect(h);
    expect([gc.currentValue('Health'), gc.tagCount('A')]).toEqual([100, 0]);
  });

  test('canAfford: a cost on an unregistered attribute is not affordable, though applying it skips the modifier (§8.3)', () => {
    const gc = new GameplayController({ attributes: hp, effects: [
      { name: 'NoMana', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -1 }, { attribute: 'Health', operation: 'Add', magnitude: -10 }] },
      { name: 'Fine', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -10 }] },
      { name: 'NoBacking', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add',
        magnitude: { type: 'AttributeBased', backingAttribute: 'Spirit', coefficient: -1 } }] },
    ] });
    expect(gc.canAfford('Fine')).toBe(true);
    expect(gc.canAfford('NoMana')).toBe(false);
    expect(gc.canAfford('NoBacking')).toBe(false);
    const before = gc.baseValue('Health');
    expect(gc.applyEffect('NoMana').outcome).toBe('applied');
    expect(gc.baseValue('Health')).toBe(before - 10);
  });
});

test('RunInSequence: a Snapshot magnitude is captured when the application is queued (§9.4.2)', () => {
  const gc = new GameplayController({
    attributes: [{ name: 'Strength', baseValue: 10 }, { name: 'Damage', baseValue: 0 }],
    effects: [
      { name: 'Snap', durationPolicy: 'HasDuration', duration: 2, executionPolicy: 'RunInSequence',
        modifiers: [{ attribute: 'Damage', operation: 'Add', magnitude: { type: 'AttributeBased', backingAttribute: 'Strength', snapshot: true } }] },
      { name: 'Str+50', durationPolicy: 'Instant', modifiers: [{ attribute: 'Strength', operation: 'Add', magnitude: 50 }] },
    ],
  });
  gc.applyEffect('Snap'); // 10, runs 0 → 2
  expect(gc.applyEffect('Snap').outcome).toBe('queued'); // 10, captured now
  gc.applyEffect('Str+50');
  gc.advance(1);
  expect(gc.currentValue('Damage')).toBe(10);
  gc.advance(1.5); // the queued instance started at 2, its clock from then
  expect(gc.currentValue('Damage')).toBe(10);
  expect(seq(gc, 'Snap')).toEqual(['applied@0', 'queued@0', 'expired@2', 'applied@2']);
  gc.advance(2);
  expect(gc.currentValue('Damage')).toBe(0);
  expect(seq(gc, 'Snap').at(-1)).toBe('expired@4');
});

describe('effect handles: one sequence, Instant included (§9.1, §9.9)', () => {
  const make = () => new GameplayController({ attributes: hp, effects: [
    { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }] },
    { name: 'Gated', durationPolicy: 'Instant', applicationRequiredTags: ['State.Never'], modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }] },
    { name: 'Buff', durationPolicy: 'Infinite', executionPolicy: 'RunInMerge', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }] },
    { name: 'Weak', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }] },
  ] });

  test('an Instant takes the next number, between other applications; its event carries it', () => {
    const gc = make();
    expect(gc.applyEffect('Weak').handle).toBe(1);
    expect(gc.applyEffect('Hit')).toEqual({ outcome: 'applied', handle: 2 });
    expect(gc.applyEffect('Weak').handle).toBe(3);
    expect(gc.applyEffect('Hit').handle).toBe(4);
    expect(gc.events.filter((e) => e.effect === 'Hit').map((e) => [e.event, e.handle])).toEqual([['applied', 2], ['applied', 4]]);
    expect(gc.captureState().nextEffectHandle).toBe(5);
  });

  test('a failed Instant takes no number', () => {
    const gc = make();
    expect(gc.applyEffect('Gated')).toEqual({ outcome: 'rejected', handle: null });
    expect(gc.applyEffect('Hit').handle).toBe(1);
  });

  test('a merge returns the merged-into handle and takes no number', () => {
    const gc = make();
    expect(gc.applyEffect('Buff')).toEqual({ outcome: 'applied', handle: 1 });
    expect(gc.applyEffect('Buff')).toEqual({ outcome: 'merged', handle: 1 });
    expect(gc.applyEffect('Hit').handle).toBe(2);
  });

  test("removeEffect on an Instant's handle removes nothing, like a stale or never-issued handle", () => {
    const gc = make();
    const weak = gc.applyEffect('Weak').handle!;
    const hit = gc.applyEffect('Hit').handle!;
    const health = gc.currentValue('Health');
    const events = gc.events.length;
    expect(gc.removeEffect(hit)).toBe(false);
    expect(gc.removeEffect(99)).toBe(false);
    expect(gc.removeEffect(weak)).toBe(true);
    expect(gc.removeEffect(weak)).toBe(false);
    expect(gc.currentValue('Health')).toBe(health + 1);
    expect(gc.events.length).toBe(events + 1);
  });
});
