// A RunInMerge re-application is an application: every magnitude is evaluated again (§9.6, §9.4.2).
import { describe, expect, test } from 'vitest';
import { GameplayController } from '../../src/index.ts';

const ward = (extra: Record<string, unknown>) => ({
  name: 'Ward', durationPolicy: 'Infinite', executionPolicy: 'RunInMerge',
  modifiers: [{ attribute: 'Armor', operation: 'Add', magnitude: { type: 'AttributeBased', backingAttribute: 'Power', ...extra } }],
});
const empower = { name: 'Empower', durationPolicy: 'Instant', modifiers: [{ attribute: 'Power', operation: 'Add', magnitude: 20 }] };
const effects = [ward({ snapshot: true }), { ...ward({}), name: 'LiveWard' }, empower];
const gc = (power: number) => new GameplayController({ attributes: [{ name: 'Power', baseValue: power }, { name: 'Armor', baseValue: 0 }], effects });

describe('RunInMerge re-application', () => {
  test('a Snapshot magnitude is captured again from the latest application', () => {
    const mage = gc(10);
    const sage = gc(40);
    const knight = gc(0);
    const first = knight.applyEffect('Ward', { source: mage });
    expect(knight.currentValue('Armor')).toBe(10);
    mage.applyEffect('Empower');
    expect(knight.currentValue('Armor')).toBe(10);
    expect(knight.applyEffect('Ward', { source: mage })).toEqual({ outcome: 'merged', handle: first.handle });
    expect(knight.currentValue('Armor')).toBe(30);
    knight.applyEffect('Ward', { source: sage });
    expect(knight.currentValue('Armor')).toBe(40);
  });

  test('a live magnitude follows the latest application source from then on', () => {
    const mage = gc(10);
    const sage = gc(40);
    const knight = gc(0);
    knight.applyEffect('LiveWard', { source: mage });
    expect(knight.currentValue('Armor')).toBe(10);
    knight.applyEffect('LiveWard', { source: sage });
    expect(knight.currentValue('Armor')).toBe(40);
    mage.applyEffect('Empower');
    expect(knight.currentValue('Armor')).toBe(40);
    sage.applyEffect('Empower');
    expect(knight.currentValue('Armor')).toBe(60);
  });
});
