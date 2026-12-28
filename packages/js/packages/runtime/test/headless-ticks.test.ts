// The headless host counts its fixed 60 Hz ticks as the browser viewer does (makeTickCounter), so
// the same advances run the same ticks in both, however the time is split.
import { expect, test, vi } from 'vitest';
import { createHeadlessHost, createWorld, loadGame, makeTickCounter } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

/** A headless host and the number of world ticks it has run so far. */
function counted() {
  const world = createWorld(loadGame(arenaFiles()).game);
  const spy = vi.spyOn(world, 'advance');
  const host = createHeadlessHost(world);
  return { host, ticks: () => spy.mock.calls.length, steps: () => spy.mock.calls.map(([s]) => s) };
}

async function headless(seconds: readonly number[]): Promise<number> {
  const { host, ticks } = counted();
  for (const s of seconds) await host.advance(s);
  return ticks();
}

function viewer(seconds: readonly number[]): number {
  const ticks = makeTickCounter(60);
  return seconds.reduce((sum, s) => sum + ticks(s), 0);
}

test('100 advances of 0.01 s run 60 fixed ticks of 1/60 s, as one of 1 s does', async () => {
  const { host, ticks, steps } = counted();
  for (let i = 0; i < 100; i++) await host.advance(0.01);
  expect(ticks()).toBe(60);
  expect(new Set(steps())).toEqual(new Set([1 / 60]));
  expect(await headless([1])).toBe(60);
});

test('advances shorter than a tick add up', async () => {
  expect(await headless([0.005])).toBe(0);
  expect(await headless([0.005, 0.005, 0.005, 0.005])).toBe(1);
  expect(await headless(Array(200).fill(0.005))).toBe(60);
});

test('the viewer counter and the headless host run the same ticks for the same advances', async () => {
  const sequences: number[][] = [
    Array(100).fill(0.01),
    Array(200).fill(0.005),
    [0.008, 0.008, 1 / 60, 0.02, 0.5, 0.001, 0.3333, 0],
    Array(1000).fill(0.001),
    [1.6, 3.0, 3.0],
  ];
  for (const seq of sequences) expect(await headless(seq), seq.join(',')).toBe(viewer(seq));
});

test('a successful load drops the carry; a refused one keeps it', async () => {
  const { host, ticks } = counted();
  const data = host.save();
  await host.advance(0.008);
  host.load(data);
  await host.advance(0.008);
  expect(ticks()).toBe(0);
  expect(() => host.load('{}' as never)).toThrow();
  await host.advance(0.008);
  expect(ticks()).toBe(1);
});
