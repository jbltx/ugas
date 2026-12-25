// An effect applied by one controller (the instigator) to another (§9.4.2, §9.9).
import { describe, expect, test } from 'vitest';
import { advanceAllUntil, flushAll, GameplayController } from '../../src/index.ts';

const ab = (backing: string, extra: Record<string, unknown> = {}) => ({ type: 'AttributeBased', backingAttribute: backing, ...extra });
const mod = (attribute: string, operation: string, magnitude: unknown) => ({ attribute: attribute, operation: operation, magnitude: magnitude });

const effects = [
  { name: 'Bolt', durationPolicy: 'Instant', modifiers: [mod('Health', 'Add', ab('Power', { coefficient: -1 }))] },
  { name: 'SelfBolt', durationPolicy: 'Instant', modifiers: [mod('Health', 'Add', ab('Power', { source: 'Target', coefficient: -1 }))] },
  { name: 'Aura', durationPolicy: 'Infinite', modifiers: [mod('Health', 'Add', ab('Power'))] },
  { name: 'Frozen', durationPolicy: 'Infinite', modifiers: [mod('Health', 'Add', ab('Power', { snapshot: true }))] },
  { name: 'Boost', durationPolicy: 'HasDuration', duration: 2, modifiers: [mod('Power', 'Add', 10)] },
  { name: 'Echo', durationPolicy: 'Infinite', modifiers: [mod('Power', 'Add', ab('Health'))] },
];
const gc = (power: number, health: number) => new GameplayController({
  attributes: [{ name: 'Power', baseValue: power }, { name: 'Health', baseValue: health }], effects,
});

describe('applyEffect with a source', () => {
  test('Source reads the instigator, Target the controller the effect is on', () => {
    const mage = gc(30, 0);
    const dummy = gc(5, 100);
    dummy.applyEffect('Bolt', { source: mage });
    expect(dummy.baseValue('Health')).toBe(70);
    dummy.applyEffect('SelfBolt', { source: mage });
    expect(dummy.baseValue('Health')).toBe(65);
    expect(mage.baseValue('Health')).toBe(0);
  });

  test('without a source the effect is self-applied, as before', () => {
    const a = gc(30, 100);
    a.applyEffect('Bolt');
    expect(a.baseValue('Health')).toBe(70);
    a.applyEffect('Aura');
    expect(a.currentValue('Health')).toBe(100);
  });

  test('a live magnitude follows the source attribute as the source changes, a snapshot does not', () => {
    const bard = gc(10, 0);
    const ally = gc(0, 50);
    const all = [bard, ally];
    ally.applyEffect('Aura', { source: bard });
    ally.applyEffect('Frozen', { source: bard });
    expect(ally.currentValue('Health')).toBe(70);
    advanceAllUntil(all, 1);
    bard.applyEffect('Boost');
    flushAll(all);
    expect(ally.currentValue('Health')).toBe(80);
    advanceAllUntil(all, 4);
    flushAll(all);
    expect(ally.currentValue('Health')).toBe(70);
    expect(ally.baseValue('Health')).toBe(50);
  });

  test('a backing attribute the source does not register rejects the application (§9.1 test 3)', () => {
    const rock = new GameplayController({ attributes: [{ name: 'Mass', baseValue: 1 }], effects });
    const dummy = gc(5, 100);
    expect(dummy.applyEffect('Bolt', { source: rock }).outcome).toBe('rejected');
    expect(dummy.applyEffect('Aura', { source: rock }).outcome).toBe('rejected');
    expect(dummy.baseValue('Health')).toBe(100);
    expect(dummy.activeEffects()).toEqual([]);
  });

  test('a live dependency cycle through two controllers is rejected and changes nothing', () => {
    const a = gc(10, 0);
    const b = gc(0, 5);
    b.applyEffect('Aura', { source: a }); // b.Health <- a.Power
    expect(a.applyEffect('Echo', { source: b }).outcome).toBe('rejected'); // a.Power <- b.Health
    expect(a.activeEffects()).toEqual([]);
    expect(a.currentValue('Power')).toBe(10);
    expect(b.currentValue('Health')).toBe(15);
  });

  test('§9.3 rule 4: a source on another clock fails the application, which changes nothing', () => {
    const a = gc(10, 0);
    const b = gc(0, 5);
    b.advance(1);
    const before = JSON.stringify(b.captureState());
    expect(b.applyEffect('Bolt', { source: a })).toEqual({ outcome: 'rejected', handle: null });
    expect(b.applyEffect('Aura', { source: a })).toEqual({ outcome: 'rejected', handle: null });
    expect(JSON.stringify(b.captureState())).toBe(before);
    // The next application takes the handle the rejected ones did not.
    expect(b.applyEffect('Aura').handle).toBe(1);
  });
});

describe('advanceAllUntil', () => {
  test('processes due events across controllers in time order', () => {
    // b's periodic execution at 3 reads a.Power after a's Boost has expired at 2.
    const a = gc(10, 0);
    const b = new GameplayController({
      attributes: [{ name: 'Health', baseValue: 0 }],
      effects: [{ name: 'Drain', durationPolicy: 'Infinite', period: { period: 3 }, modifiers: [mod('Health', 'Add', ab('Power'))] }],
    });
    a.applyEffect('Boost');
    b.applyEffect('Drain', { source: a });
    advanceAllUntil([b, a], 4);
    flushAll([b, a]);
    expect(b.baseValue('Health')).toBe(10);
  });
});
