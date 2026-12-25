// An AttributeBased `duration` is evaluated once, at application (§9.4.2).
import { describe, expect, test } from 'vitest';
import { GameplayController, normalizeEffect } from '../../src/index.ts';

const ab = (backing: string, extra: Record<string, unknown> = {}) => ({ type: 'AttributeBased', backingAttribute: backing, ...extra });

const make = (effect: Record<string, unknown>) => new GameplayController({
  attributes: [{ name: 'Haste', baseValue: 4 }, { name: 'Armor', baseValue: 0 }],
  effects: [
    { name: 'Buff', durationPolicy: 'HasDuration', modifiers: [{ attribute: 'Armor', operation: 'Add', magnitude: 1 }], ...effect },
    { name: 'Haste+6', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Haste', operation: 'Add', magnitude: 6 }] },
  ],
});
const expiries = (gc: GameplayController) => gc.events.filter((e) => e.event === 'expired').map((e) => e.at);
const starts = (gc: GameplayController) => gc.events.filter((e) => e.event === 'applied' && e.effect === 'Buff').map((e) => e.at);

describe('AttributeBased Duration', () => {
  test('normalizeEffect keeps it as a magnitude', () => {
    const def = normalizeEffect({ name: 'E', durationPolicy: 'HasDuration', duration: ab('Haste', { coefficient: 2 }) });
    expect(def.duration).toMatchObject({ type: 'AttributeBased', backingAttribute: 'Haste', coefficient: 2 });
  });

  test('(value + PreMultiplyAdditive) × Coefficient + PostMultiplyAdditive, and the end does not move afterwards', () => {
    const gc = make({ duration: ab('Haste', { preMultiplyAdditive: 1, coefficient: 0.5, postMultiplyAdditive: 1 }) });
    gc.applyEffect('Buff'); // (4 + 1) × 0.5 + 1 = 3.5
    gc.advance(1);
    gc.applyEffect('Haste+6'); // would be 6.5 if re-evaluated
    gc.advance(2.4);
    expect(gc.currentValue('Armor')).toBe(1);
    gc.advance(0.1);
    expect(gc.currentValue('Armor')).toBe(0);
    expect(expiries(gc)).toEqual([3.5]);
  });

  test('RunInSequence: a queued instance keeps the duration evaluated at its application', () => {
    const gc = make({ duration: ab('Haste'), executionPolicy: 'RunInSequence' });
    gc.applyEffect('Buff'); // 4, runs 0 → 4
    gc.advance(1);
    expect(gc.applyEffect('Buff').outcome).toBe('queued'); // 4, evaluated at t = 1
    gc.applyEffect('Haste+6'); // Haste 10 before the queued one starts
    gc.advance(20);
    expect(starts(gc)).toEqual([0, 4]);
    expect(expiries(gc)).toEqual([4, 8]);
  });

  test('RunInMerge: the merging application evaluates its own duration', () => {
    const gc = make({ duration: ab('Haste'), executionPolicy: 'RunInMerge' });
    gc.applyEffect('Buff'); // ends at 4
    gc.advance(1);
    gc.applyEffect('Haste+6');
    expect(gc.applyEffect('Buff').outcome).toBe('merged'); // 1 + 10 = 11
    gc.advance(20);
    expect(expiries(gc)).toEqual([11]);
  });

  test.each([
    ['0', { coefficient: 0 }],
    ['negative', { coefficient: 0, postMultiplyAdditive: -2 }],
    ['infinite', { coefficient: Number.MAX_VALUE, preMultiplyAdditive: Number.MAX_VALUE }],
  ])('an evaluated duration that is %s rejects the application and changes nothing', (_, extra) => {
    for (const policy of ['RunInParallel', 'RunInSequence', 'RunInMerge']) {
      const gc = make({ duration: ab('Haste', extra), executionPolicy: policy, grantedTags: ['State.Buffed'] });
      const before = gc.events.length;
      expect(gc.applyEffect('Buff')).toEqual({ outcome: 'rejected', handle: null });
      expect(gc.events.slice(before)).toEqual([{ event: 'rejected', effect: 'Buff', at: 0, handle: null }]);
      expect(gc.activeEffects()).toEqual([]);
      expect([gc.currentValue('Armor'), gc.tagCount('State.Buffed')]).toEqual([0, 0]);
      gc.advance(10);
      expect(gc.events.length).toBe(before + 1);
    }
  });

  test('an unknown backing attribute rejects the application', () => {
    const gc = make({ duration: ab('Nope') });
    expect(gc.applyEffect('Buff').outcome).toBe('rejected');
    expect(gc.currentValue('Armor')).toBe(0);
  });

  test('step-size independent: one advance or many small ones', () => {
    const run = (steps: number) => {
      const gc = make({ duration: ab('Haste', { coefficient: 0.75 }) }); // 3
      gc.applyEffect('Buff');
      gc.applyEffect('Haste+6');
      for (let i = 0; i < steps; i++) gc.advance(5 / steps);
      return { expiries: expiries(gc), armor: gc.currentValue('Armor') };
    };
    expect(run(1)).toEqual({ expiries: [3], armor: 0 });
    expect(run(50)).toEqual(run(1));
  });
});
