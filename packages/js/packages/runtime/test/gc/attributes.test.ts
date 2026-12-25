import { describe, expect, test } from 'vitest';
import { Attributes } from '../../src/gc/attributes.ts';

const mul = (magnitude: number, channel?: string) =>
  ({ attribute: 'Damage', operation: 'Multiply' as const, magnitude, ...(channel ? { channel } : {}) });

describe('pipeline (§5.3)', () => {
  test('the spec worked example: 487.5', () => {
    const a = new Attributes([{ name: 'Damage', baseValue: 100 }]);
    a.addModifiers(1, [{ attribute: 'Damage', operation: 'Add', magnitude: 20 }, { attribute: 'Damage', operation: 'Add', magnitude: 10 },
      mul(1.1, 'Gear'), mul(1.15, 'Gear'), mul(1.5, 'Legendary'), mul(2)], 0);
    expect(a.current('Damage')).toBeCloseTo(487.5, 12);
    expect(a.base('Damage')).toBe(100);
  });

  test('same channel adds, no channel is a singleton', () => {
    const a = new Attributes([{ name: 'Damage', baseValue: 100 }]);
    a.addModifiers(1, [mul(1.2, 'G'), mul(1.2, 'G')], 0);
    expect(a.current('Damage')).toBeCloseTo(140, 12);
    a.removeModifiers(1);
    a.addModifiers(2, [mul(1.2), mul(1.2)], 0);
    expect(a.current('Damage')).toBeCloseTo(144, 12);
  });

  test('AddPost is added after the multiply', () => {
    const a = new Attributes([{ name: 'Damage', baseValue: 10 }]);
    a.addModifiers(1, [{ attribute: 'Damage', operation: 'AddPost', magnitude: 5 }, mul(2), { attribute: 'Damage', operation: 'Add', magnitude: 10 }], 0);
    expect(a.current('Damage')).toBe(45);
  });

  test('Override: highest priority wins, last applied wins a tie', () => {
    const a = new Attributes([{ name: 'Speed', baseValue: 100 }]);
    const o = (magnitude: number) => [{ attribute: 'Speed', operation: 'Override' as const, magnitude }];
    a.addModifiers(1, o(0), 10);
    a.addModifiers(2, o(50), 5);
    expect(a.current('Speed')).toBe(0);
    a.addModifiers(3, o(7), 10);
    expect(a.current('Speed')).toBe(7);
    a.removeModifiers(3);
    a.removeModifiers(1);
    expect(a.current('Speed')).toBe(50);
  });
});

describe('clamping (§5.4)', () => {
  const health = () => new Attributes([
    { name: 'MaxHealth', baseValue: 100 },
    { name: 'Health', baseValue: 100, min: 0, max: 'MaxHealth' },
    { name: 'Shield', baseValue: 80, min: 0, max: 'Health' },
  ]);

  test('an attribute-referenced bound is the clamped Current Value, chained', () => {
    const a = health();
    a.addModifiers(1, [{ attribute: 'MaxHealth', operation: 'Multiply', magnitude: 0.5 }], 0);
    expect([a.current('Health'), a.current('Shield'), a.base('Shield')]).toEqual([50, 50, 80]);
    a.removeModifiers(1);
    expect([a.current('Health'), a.current('Shield')]).toEqual([100, 80]);
  });

  test('a write re-clamps first: 150 -> 100 -> 70', () => {
    const a = health();
    a.addModifiers(1, [{ attribute: 'MaxHealth', operation: 'Add', magnitude: 50 }], 0);
    a.write([{ attribute: 'Health', operation: 'Add', magnitude: 50 }]);
    a.removeModifiers(1);
    expect([a.current('Health'), a.base('Health')]).toEqual([100, 150]);
    a.write([{ attribute: 'Health', operation: 'Add', magnitude: -30 }]);
    expect(a.base('Health')).toBe(70);
  });

  test('Min wins over Max', () => {
    const a = new Attributes([{ name: 'X', baseValue: 30, min: 60, max: 50 }]);
    expect(a.current('X')).toBe(60);
  });

  test('an Instant Multiply multiplies the base by its factor, in authored order, then clamps', () => {
    const a = new Attributes([{ name: 'H', baseValue: 80, min: 0, max: 100 }]);
    a.write([{ attribute: 'H', operation: 'Multiply', magnitude: 1.5 }, { attribute: 'H', operation: 'Add', magnitude: -10 }]);
    expect(a.base('H')).toBe(100);
  });

  test('unknown references and cycles are rejected', () => {
    expect(() => new Attributes([{ name: 'A', baseValue: 0, max: 'Nope' }])).toThrow(/unknown attribute/);
    expect(() => new Attributes([
      { name: 'A', baseValue: 0, max: 'B' }, { name: 'B', baseValue: 0, min: 'A' },
    ])).toThrow(/circular/);
  });
});
