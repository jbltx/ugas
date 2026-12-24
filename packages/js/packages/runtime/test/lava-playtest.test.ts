import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { createHeadlessHost, createWorld, loadGame, parseScript, runScript, type Snapshot } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

const scriptPath = fileURLToPath(new URL('../../../games/arena/playtests/walk-into-lava.json', import.meta.url));
const run = () => runScript(parseScript(JSON.parse(readFileSync(scriptPath, 'utf8'))), createHeadlessHost(createWorld(loadGame(arenaFiles()).game)));
const player = (s: Snapshot) => s.instances.find((i) => i.id === 'player-1')!;
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

test('walking into the lava burns Health, walking out stops it', async () => {
  const out = await run();
  const before = player(out['before-lava']!);
  expect(before.attributes.Health).toBe(100);
  expect(before.regions).toEqual([]);

  // Entered once, between 1.0 s and 1.6 s: 5 on application.
  const entered = player(out.entered!);
  expect(entered.attributes.Health).toBe(95);
  expect(entered.regions).toEqual(['LavaPit']);
  expect(entered.tags).toContain('State.Debuff.Burning');
  expect(entered.tags).toContain('Zone.Hazard.Fire');

  // Three more seconds: 5 per second (period 1).
  const inside = player(out.inside!);
  expect(inside.attributes.Health).toBe(80);
  expect(inside.effects).toEqual(['<OwnedTags>', 'LavaBurnEffect', '<Region LavaPit GrantedTags>']);

  const outside = player(out['walked-out']!);
  expect(outside.regions).toEqual([]);
  expect(outside.tags).not.toContain('State.Debuff.Burning');
  expect(outside.effects).toEqual(['<OwnedTags>']);
  expect(player(out.later!).attributes.Health).toBe(outside.attributes.Health);
  expect(outside.attributes.Health).toBe(80);
});

test('same script twice gives identical output', async () => {
  expect(plain(await run())).toEqual(plain(await run()));
});
