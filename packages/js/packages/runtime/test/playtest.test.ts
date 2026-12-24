import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { createHeadlessHost, createWorld, DEFAULT_MOVE_SPEED, loadGame, parseScript, runScript, type Snapshot } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

const scriptPath = fileURLToPath(new URL('../../../games/arena/playtests/move-right.json', import.meta.url));
const load = () => parseScript(JSON.parse(readFileSync(scriptPath, 'utf8')));
const host = () => createHeadlessHost(createWorld(loadGame(arenaFiles()).game));
const player = (s: Snapshot) => s.instances.find((i) => i.controlled)!;
// Normalise -0 so deep equality is about values only.
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

test('move-right moves the controlled instance by MoveSpeed on x', async () => {
  const out = await runScript(load(), host());
  const a = player(out.start!).position!;
  const b = player(out['after-move']!).position!;
  expect(b[0] - a[0]).toBeCloseTo(DEFAULT_MOVE_SPEED, 9);
  expect(b[1]).toBeCloseTo(a[1], 9);
  expect(b[2]).toBeCloseTo(a[2], 9);
  expect(player(out['after-move']!).intent!.velocity.map(Math.abs)).toEqual([0, 0, 0]);
});

test('same script twice gives the same output', async () => {
  expect(plain(await runScript(load(), host()))).toEqual(plain(await runScript(load(), host())));
});

test('one advance of 1.0 equals ten of 0.1', async () => {
  const one = parseScript({ steps: [{ set: { 'Key.D': 1, 'Key.W': 1 } }, { advance: 1 }, { observe: 'end' }] });
  const ten = parseScript({
    steps: [{ set: { 'Key.D': 1, 'Key.W': 1 } }, ...Array.from({ length: 10 }, () => ({ advance: 0.1 })), { observe: 'end' }],
  });
  const a = player((await runScript(one, host())).end!).position!;
  const b = player((await runScript(ten, host())).end!).position!;
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i]! - b[i]!)).toBeLessThan(1e-9);
});

test('parseScript rejects bad shapes', () => {
  for (const bad of [
    null,
    [],
    {},
    { steps: 1 },
    { steps: [1] },
    { steps: [{}] },
    { steps: [{ jump: 1 }] },
    { steps: [{ set: { 'Key.D': 1 }, advance: 1 }] },
    { steps: [{ set: { 'Key.D': '1' } }] },
    { steps: [{ advance: -1 }] },
    { steps: [{ advance: 'x' }] },
    { steps: [{ observe: '' }] },
    { steps: [{ save: '' }] },
    { steps: [{ load: 'never-saved' }] },
    { steps: [{ load: 'a' }, { save: 'a' }] },
  ]) {
    expect(() => parseScript(bad), JSON.stringify(bad)).toThrow(Error);
  }
});

test('a set step takes a vector Device Input as 2 or 3 numbers, set in one call (§11.10 "Vector inputs")', async () => {
  const script = parseScript({ steps: [{ set: { 'Gamepad.LeftStick': [0.5, -0.25] } }] });
  expect(script.steps).toEqual([{ set: { 'Gamepad.LeftStick': [0.5, -0.25] } }]);
  const calls: unknown[] = [];
  await runScript(script, { set: (...a) => void calls.push(a), advance: () => {}, snapshot: () => ({}) as Snapshot });
  expect(calls).toEqual([['Gamepad.LeftStick', [0.5, -0.25]]]);
  for (const bad of [[1], [1, 2, 3, 4], [1, '2'], [1, Number.POSITIVE_INFINITY]]) {
    expect(() => parseScript({ steps: [{ set: { 'Gamepad.LeftStick': bad } }] }), JSON.stringify(bad)).toThrow(/2 or 3 finite numbers/);
  }
});

test('duplicate observe label is rejected', async () => {
  expect(() => parseScript({ steps: [{ observe: 'a' }, { observe: 'a' }] })).toThrow(/duplicate/);
  await expect(runScript({ steps: [{ observe: 'a' }, { observe: 'a' }] }, host())).rejects.toThrow(/Duplicate/);
});

test('a set step may name a local player; absent, it feeds player 0', async () => {
  expect(parseScript({ steps: [{ set: { 'Key.D': 1 }, player: 1 }] }).steps).toEqual([{ set: { 'Key.D': 1 }, player: 1 }]);
  expect(parseScript({ steps: [{ set: { 'Key.D': 1 } }] }).steps).toEqual([{ set: { 'Key.D': 1 } }]);
  for (const player of [-1, 0.5, '1', null]) expect(() => parseScript({ steps: [{ set: {}, player }] })).toThrow(/player/);
  expect(() => parseScript({ steps: [{ advance: 1, player: 1 }] })).toThrow(Error);
  const calls: [string, number | readonly number[], number | undefined][] = [];
  const snap = {} as Snapshot;
  await runScript(parseScript({ steps: [{ set: { 'Key.D': 1 }, player: 2 }, { set: { 'Key.A': 1 } }] }), {
    set: (i, v, p) => void calls.push([i, v, p]), advance: () => {}, snapshot: () => snap,
  });
  expect(calls).toEqual([['Key.D', 1, 2], ['Key.A', 1, undefined]]);
});

test('save and load steps: a script that saves, walks on and loads back observes the saved state again', async () => {
  const script = parseScript({ steps: [
    { set: { 'Key.D': 1 } }, { advance: 0.5 }, { observe: 'a' }, { save: 'here' },
    { advance: 0.5 }, { observe: 'b' }, { load: 'here' }, { observe: 'c' }, { advance: 0.5 }, { observe: 'd' },
  ] });
  const out = await runScript(script, host());
  expect(player(out.c!).position).toEqual(player(out.a!).position);
  expect(out.c!.time).toBe(out.a!.time);
  // Observations keep main's fields across a load; the load itself adds no cue.
  expect(out.c!.cues).toEqual([]);
  expect(out.c!.refusedBindings).toEqual(out.a!.refusedBindings);
  // The host still holds Key.D, but a load is a change of GC (§14.6, §11.9): it stays off until released.
  expect(player(out.d!).position).toEqual(player(out.a!).position);
});

test('save and load steps need a host that saves and loads', async () => {
  const { save: _s, load: _l, ...bare } = host();
  await expect(runScript(parseScript({ steps: [{ save: 'x' }] }), bare)).rejects.toThrow(/cannot save/);
});
