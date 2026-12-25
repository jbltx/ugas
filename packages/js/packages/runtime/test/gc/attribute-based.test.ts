// AttributeBased magnitudes (§9.4.2) on one self-applied controller.
import { describe, expect, test } from 'vitest';
import { GameplayController, normalizeEffect } from '../../src/index.ts';

const ab = (backing: string, extra: Record<string, unknown> = {}) => ({ type: 'AttributeBased', backingAttribute: backing, ...extra });
const mod = (attribute: string, operation: string, magnitude: unknown) => ({ attribute: attribute, operation: operation, magnitude: magnitude });

describe('normalizeEffect: AttributeBased', () => {
  test('fills the defaults of §9.4.2', () => {
    const def = normalizeEffect({ name: 'E', durationPolicy: 'Infinite', modifiers: [mod('A', 'Add', ab('S'))] });
    expect(def.modifiers[0]!.magnitude).toEqual({
      type: 'AttributeBased', backingAttribute: 'S', source: 'Source',
      coefficient: 1, preMultiplyAdditive: 0, postMultiplyAdditive: 0, snapshot: false,
    });
  });

  test.each([
    [ab('S', { coefficient: 'x' }), /magnitude\.coefficient: must be a finite number/],
    [ab('S', { source: 'Other' }), /magnitude\.source: unknown value/],
    [ab('S', { snapshot: 1 }), /magnitude\.snapshot: must be a boolean/],
    [{ type: 'AttributeBased' }, /magnitude\.backingAttribute/],
  ])('refuses a malformed magnitude: %j', (magnitude, error) => {
    expect(() => normalizeEffect({ name: 'E', durationPolicy: 'Instant', modifiers: [mod('A', 'Add', magnitude)] })).toThrow(error);
  });
});

describe('GameplayController: AttributeBased', () => {
  const attrs = () => [
    { name: 'Strength', baseValue: 50, min: 0, max: 80 },
    { name: 'Damage', baseValue: 10 },
    { name: 'Gold', baseValue: 0 },
  ];
  const strength = (n: number) => ({ name: `Str${n}`, durationPolicy: 'Infinite', modifiers: [mod('Strength', 'Add', n)] });

  test('(value + PreMultiplyAdditive) × Coefficient + PostMultiplyAdditive, on the clamped Current Value', () => {
    const gc = new GameplayController({
      attributes: attrs(),
      effects: [strength(100), { name: 'Derive', durationPolicy: 'Infinite',
        modifiers: [mod('Damage', 'AddPost', ab('Strength', { preMultiplyAdditive: -20, coefficient: 0.5, postMultiplyAdditive: 3 }))] }],
    });
    gc.applyEffect('Derive');
    expect(gc.currentValue('Damage')).toBe(10 + (50 - 20) * 0.5 + 3);
    gc.applyEffect('Str100'); // Strength 150, clamped to 80
    expect(gc.currentValue('Damage')).toBe(10 + (80 - 20) * 0.5 + 3);
  });

  test('a durational modifier is live: it follows the backing attribute (§6.4)', () => {
    const gc = new GameplayController({
      attributes: attrs(),
      effects: [strength(10), { name: 'MainStat', durationPolicy: 'Infinite', modifiers: [mod('Damage', 'Multiply', ab('Strength', { coefficient: 0.01, postMultiplyAdditive: 1 }))] }],
    });
    gc.applyEffect('MainStat');
    expect(gc.currentValue('Damage')).toBeCloseTo(15, 12);
    const h = gc.applyEffect('Str10').handle!;
    expect(gc.currentValue('Damage')).toBeCloseTo(16, 12);
    gc.removeEffect(h);
    expect(gc.currentValue('Damage')).toBeCloseTo(15, 12);
    expect(gc.baseValue('Damage')).toBe(10);
  });

  test('Snapshot: true captures the value at application', () => {
    const gc = new GameplayController({
      attributes: attrs(),
      effects: [strength(10), { name: 'Snap', durationPolicy: 'Infinite', modifiers: [mod('Damage', 'Add', ab('Strength', { snapshot: true }))] }],
    });
    gc.applyEffect('Snap');
    gc.applyEffect('Str10');
    expect(gc.currentValue('Strength')).toBe(60);
    expect(gc.currentValue('Damage')).toBe(60);
  });

  test('an Instant effect and each periodic execution evaluate the magnitude then', () => {
    const gc = new GameplayController({
      attributes: attrs(),
      effects: [strength(10), { name: 'Bonus', durationPolicy: 'Instant', modifiers: [mod('Gold', 'Add', ab('Strength'))] },
        { name: 'Income', durationPolicy: 'Infinite', period: { period: 1 }, modifiers: [mod('Gold', 'Add', ab('Strength', { coefficient: 0.1 }))] }],
    });
    gc.applyEffect('Bonus');
    expect(gc.baseValue('Gold')).toBe(50);
    gc.applyEffect('Income');
    gc.advance(1);
    expect(gc.baseValue('Gold')).toBe(55);
    gc.applyEffect('Str10');
    gc.advance(1);
    expect(gc.baseValue('Gold')).toBe(61);
  });

  test('a periodic execution reads the backing attribute before writing, so it may target it', () => {
    // GE_Thermoregulation in the survival-crafting pack: BodyTemperature moves 10% towards 37.
    const gc = new GameplayController({
      attributes: [{ name: 'BodyTemperature', baseValue: 47 }],
      effects: [{ name: 'Thermo', durationPolicy: 'Infinite', period: { period: 1 },
        modifiers: [mod('BodyTemperature', 'Add', ab('BodyTemperature', { source: 'Target', preMultiplyAdditive: -37, coefficient: -0.1 }))] }],
    });
    gc.applyEffect('Thermo');
    gc.advance(1);
    expect(gc.baseValue('BodyTemperature')).toBeCloseTo(46, 12);
    gc.advance(1);
    expect(gc.baseValue('BodyTemperature')).toBeCloseTo(45.1, 12);
  });

  test('the cost check evaluates the magnitude at its current value (§8.3)', () => {
    const gc = new GameplayController({
      attributes: [{ name: 'Mana', baseValue: 30, min: 0 }, { name: 'CostMul', baseValue: 1 }],
      effects: [{ name: 'Cost', durationPolicy: 'Instant', modifiers: [mod('Mana', 'Add', ab('CostMul', { coefficient: -25 }))] },
        { name: 'Pricey', durationPolicy: 'Infinite', modifiers: [mod('CostMul', 'Add', 1)] }],
    });
    expect(gc.canAfford('Cost')).toBe(true);
    gc.applyEffect('Pricey');
    expect(gc.canAfford('Cost')).toBe(false);
  });

  test.each(['Instant', 'Infinite'])('%s: an unknown backing attribute fails the application (§9.1 test 3)', (policy) => {
    const gc = new GameplayController({
      attributes: attrs(),
      effects: [{ name: 'E', durationPolicy: policy, grantedTags: policy === 'Instant' ? [] : ['T'], modifiers: [mod('Gold', 'Add', 5), mod('Damage', 'Add', ab('Nope'))] }],
    });
    expect(gc.applyEffect('E')).toEqual({ outcome: 'rejected', handle: null });
    expect(gc.events.at(-1)).toMatchObject({ event: 'rejected', effect: 'E' });
    expect([gc.baseValue('Gold'), gc.currentValue('Gold'), gc.tagCount('T')]).toEqual([0, 0, 0]);
    expect(gc.activeEffects()).toEqual([]);
  });

  test('a live dependency cycle is rejected (§9.1 test 4) and the application changes nothing', () => {
    const gc = new GameplayController({
      attributes: [{ name: 'A', baseValue: 1 }, { name: 'B', baseValue: 1 }],
      effects: [
        { name: 'AfromB', durationPolicy: 'Infinite', modifiers: [mod('A', 'Add', ab('B'))], grantedTags: ['T.A'] },
        { name: 'BfromA', durationPolicy: 'Infinite', modifiers: [mod('B', 'Add', ab('A'))], grantedTags: ['T.B'] },
      ],
    });
    gc.applyEffect('AfromB');
    expect(gc.applyEffect('BfromA')).toEqual({ outcome: 'rejected', handle: null });
    expect(gc.events.at(-1)).toMatchObject({ event: 'rejected', effect: 'BfromA' });
    expect(gc.tagCount('T.B')).toBe(0);
    expect([gc.currentValue('A'), gc.currentValue('B')]).toEqual([2, 1]);
  });
});
