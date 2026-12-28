import { expect, test } from 'vitest';
import { makeTickCounter } from '../src/ticks.ts';

const total = (seconds: number[]) => {
  const ticks = makeTickCounter();
  return seconds.reduce((sum, s) => sum + ticks(s), 0);
};

test('one advance of 1 s and 100 of 0.01 s run the same 60 ticks', () => {
  expect(total([1])).toBe(60);
  expect(total(Array(100).fill(0.01))).toBe(60);
});

test('advances shorter than a tick add up', () => {
  expect(total(Array(200).fill(0.005))).toBe(60);
  expect(total([0.005])).toBe(0);
  expect(total([0.005, 0.005, 0.005, 0.005])).toBe(1);
});

test('a single advance rounds to the nearest tick, as before', () => {
  expect(total([1 / 60])).toBe(1);
  expect(total([0.02])).toBe(1);
  expect(total([0.5])).toBe(30);
  expect(total([0])).toBe(0);
});

test('a split of any size gives the ticks of the total time', () => {
  for (const [n, s] of [[3, 1 / 3], [7, 0.1], [60, 1 / 60], [1000, 0.001]] as const) {
    expect(total(Array(n).fill(s))).toBe(Math.round(n * s * 60));
  }
});

test('reset drops the carry: the ticks after it are those of a fresh counter', () => {
  const ticks = makeTickCounter();
  expect(ticks(0.008)).toBe(0);
  ticks.reset();
  expect(ticks(0.008)).toBe(0);
  expect(ticks(0.008)).toBe(1);
});
