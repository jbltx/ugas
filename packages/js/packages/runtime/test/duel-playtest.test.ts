import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { createHeadlessHost, createWorld, loadGame, parseScript, runScript, type Snapshot } from '../src/index.ts';

const dir = fileURLToPath(new URL('../../../games/duel/', import.meta.url));
const files = () => readdirSync(dir + 'entities').filter((f) => /\.ya?ml$/.test(f)).sort()
  .map((f) => ({ path: f, text: readFileSync(dir + 'entities/' + f, 'utf8') }));
const run = () => {
  const { game, issues } = loadGame(files());
  expect(issues).toEqual([]);
  return runScript(parseScript(JSON.parse(readFileSync(dir + 'playtests/strike.json', 'utf8'))), createHeadlessHost(createWorld(game)));
};
const get = (s: Snapshot, id: string) => s.instances.find((i) => i.id === id)!;
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

test('duel: Space strikes the dummy once, cooldown blocks, out of range spends Mana only', async () => {
  const out = await run();
  const row = (label: string) => {
    const s = out[label]!;
    const p = get(s, 'player-1');
    return { mana: p.attributes.Mana, dummy: get(s, 'dummy-1').attributes.Health, active: p.abilities[0]!.active, cd: p.tags.includes('Cooldown.Strike') };
  };
  expect(out.start!.actionSets).toEqual(['Combat']);
  expect(get(out.start!, 'player-1').abilities).toEqual([{ ability: 'StrikeAbility', level: 1, inputId: 'Attack', active: false }]);
  expect(row('casting')).toEqual({ mana: 80, dummy: 100, active: true, cd: true });
  expect(row('hit')).toEqual({ mana: 80, dummy: 85, active: false, cd: true });
  expect(row('on-cooldown')).toEqual({ mana: 80, dummy: 85, active: false, cd: true });
  expect(get(out['walked-away']!, 'player-1').position![0]).toBeCloseTo(-3);
  expect(row('out-of-range')).toEqual({ mana: 60, dummy: 85, active: false, cd: true });
});

test('duel: same script twice gives identical output', async () => {
  expect(plain(await run())).toEqual(plain(await run()));
});
