import { expect, test } from 'vitest';
import { TagContainer } from '../../src/gc/tags.ts';

test('explicit and all-tag counts, parents, removal in any order', () => {
  const t = new TagContainer();
  t.add('State.Debuff.Stunned');
  t.add('State.Debuff.Stunned');
  t.add('State.Debuff');
  expect([t.count('State.Debuff.Stunned'), t.count('State.Debuff'), t.count('State')]).toEqual([2, 1, 0]);
  expect([t.allCount('State'), t.allCount('State.Debuff'), t.allCount('State.Debuff.Stunned')]).toEqual([3, 3, 2]);
  t.remove('State.Debuff');
  t.remove('State.Debuff.Stunned');
  expect([t.count('State.Debuff.Stunned'), t.allCount('State')]).toEqual([1, 1]);
  t.remove('State.Debuff.Stunned');
  expect(t.allCount('State')).toBe(0);
  expect(t.explicitCounts().size).toBe(0);
  expect(() => t.remove('State')).toThrow();
});

test('matches whole segments only', () => {
  const t = new TagContainer();
  t.add('State.Stunned');
  expect(t.matches('State')).toBe(true);
  expect(t.matches('State.Stun')).toBe(false);
  expect(t.matches('State.Stunned.Hard')).toBe(false);
});
