import { expect, test } from 'vitest';
import { containsPoint, rotateInverse } from '../src/index.ts';

test('sphere: inside, on the surface, outside', () => {
  const s = { shape: 'Sphere', origin: [0, 0, 10], radius: 4 } as const;
  expect(containsPoint(s, [0, 0, 10])).toBe(true);
  expect(containsPoint(s, [0, 0, 6])).toBe(true);
  expect(containsPoint(s, [0, 0, 5.99])).toBe(false);
  expect(containsPoint(s, [3, 0, 13])).toBe(false);
});

test('box without orientation is axis-aligned', () => {
  const b = { shape: 'Box', origin: [1, 0, 1], halfExtents: [2, 1, 0.5] } as const;
  expect(containsPoint(b, [2.9, 0.9, 1.4])).toBe(true);
  expect(containsPoint(b, [1, 0, 1.6])).toBe(false);
  expect(containsPoint(b, [-1.1, 0, 1])).toBe(false);
});

test('rotated box: 90 degrees about y swaps x and z extents', () => {
  const h = Math.SQRT1_2;
  const b = { shape: 'Box', origin: [0, 0, 0], halfExtents: [3, 1, 0.5], orientation: [0, h, 0, h] } as const;
  expect(containsPoint(b, [0, 0, 2.9])).toBe(true);
  expect(containsPoint(b, [2.9, 0, 0])).toBe(false);
  expect(containsPoint(b, [0.4, 0, -2.9])).toBe(true);
  // A non-normalised quaternion means the same rotation.
  expect(containsPoint({ ...b, orientation: [0, 2, 0, 2] }, [0, 0, 2.9])).toBe(true);
  const v = rotateInverse([0, h, 0, h], [0, 0, 1]);
  expect(v[0]).toBeCloseTo(-1);
  expect(v[2]).toBeCloseTo(0);
});

test('capsule: P0 and P1 are offsets from a non-zero origin', () => {
  const c = { shape: 'Capsule', origin: [10, 0, 0], p0: [0, 0, -2], p1: [0, 0, 2], radius: 1 } as const;
  expect(containsPoint(c, [10, 0, 0])).toBe(true);
  expect(containsPoint(c, [10.9, 0, 1.9])).toBe(true);
  expect(containsPoint(c, [10, 0, 2.9])).toBe(true); // end cap
  expect(containsPoint(c, [10, 0, 3.1])).toBe(false);
  expect(containsPoint(c, [0, 0, 0])).toBe(false); // the segment is not around the world origin
  expect(containsPoint(c, [11.1, 0, 0])).toBe(false);
});

test('degenerate capsule is a sphere', () => {
  const c = { shape: 'Capsule', origin: [0, 0, 0], p0: [1, 0, 0], p1: [1, 0, 0], radius: 1 } as const;
  expect(containsPoint(c, [1.9, 0, 0])).toBe(true);
  expect(containsPoint(c, [-0.1, 0, 0])).toBe(false);
});
