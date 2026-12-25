import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { createHeadlessHost, createWorld, loadGame, parseScript, runScript, type Snapshot } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

const scriptPath = fileURLToPath(new URL('../../../games/arena/playtests/cast-fireball.json', import.meta.url));
const run = () => {
  const { game, issues } = loadGame(arenaFiles());
  expect(issues).toEqual([]);
  return runScript(parseScript(JSON.parse(readFileSync(scriptPath, 'utf8'))), createHeadlessHost(createWorld(game)));
};
const get = (s: Snapshot, id: string) => s.instances.find((i) => i.id === id)!;
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

// The numbers come from the arena data: Mana 100 (SpellcastingSet), cost -25 (ManaCostEffect_25),
// cooldown 5 s (FireballCooldown_5s), cast time WaitDelay 0.5, then SimpleDamageEffect (-25 Health)
// on the nearest Hostile within MaxRange 20. The player (Team Player) is at the origin; goblin-1
// (Team Enemy, Health 60 by override) is at distance √34 ≈ 5.83, goblin-2 at √52 ≈ 7.21.
test('arena: Mouse.LeftButton casts the fireball once; the press during the cooldown does nothing', async () => {
  const out = await run();
  const row = (label: string) => {
    const s = out[label]!;
    const p = get(s, 'player-1');
    return {
      mana: p.attributes.Mana,
      goblin1: get(s, 'goblin-1').attributes.Health,
      goblin2: get(s, 'goblin-2').attributes.Health,
      player: p.attributes.Health,
      cd: p.tags.includes('Cooldown.Ability.Fireball'),
      casting: p.tags.includes('State.Casting'),
    };
  };
  expect(out.start!.actionSets).toEqual(['OnFoot']);
  expect(row('start')).toEqual({ mana: 100, goblin1: 60, goblin2: 100, player: 100, cd: false, casting: false });
  // Committed on the press: cost paid and cooldown started; the hit waits for the cast time.
  expect(row('casting')).toEqual({ mana: 75, goblin1: 60, goblin2: 100, player: 100, cd: true, casting: true });
  expect(row('hit')).toEqual({ mana: 75, goblin1: 35, goblin2: 100, player: 100, cd: true, casting: false });
  // The second press falls inside the 5 s cooldown: no cost, no hit.
  expect(row('during-cooldown')).toEqual({ mana: 75, goblin1: 35, goblin2: 100, player: 100, cd: true, casting: false });
  expect(row('after-cooldown')).toEqual({ mana: 75, goblin1: 35, goblin2: 100, player: 100, cd: false, casting: false });
});

test('arena fireball: same script twice gives identical output', async () => {
  expect(plain(await run())).toEqual(plain(await run()));
});
