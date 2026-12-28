import { expect, test } from 'vitest';
import { createWorld, loadGame, SceneRefusedError, type Game } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

const S = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';

function arena(): Game {
  return loadGame(arenaFiles()).game;
}

/** The arena with its scene replaced by `placements` (YAML list body). */
function withScene(placements: string): Game {
  const files = arenaFiles().filter((f) => f.path !== 'arena_scene.yaml');
  files.push({ path: 'scene.yaml', text: `$schema: ${S}/scene.json\nname: Test\nplacements:\n${placements}` });
  return loadGame(files).game; // issues ignored: tests craft invalid references on purpose
}

test('regions, placements in declaration order, spawn points', () => {
  const s = createWorld(arena()).getSnapshot();
  expect(s.scene).toBe('Arena');
  expect(s.tick).toBe(0);
  expect(s.instances.map((i) => i.id)).toEqual(['player-1', 'goblin-1', 'goblin-2']);
  expect(s.regions.map((r) => r.name)).toEqual(['LavaPit']);
  expect(s.regions[0]).toMatchObject({ shape: 'Sphere', origin: [0, 0, 10], radius: 4, tags: ['Zone.Hazard.Fire'] });
  expect(s.spawnPoints).toEqual([{ name: 'PlayerRespawn', position: [0, 0, -8], rotation: [0, 0, 0, 1], tags: ['Spawn.Player'] }]);
});

test('attributes are current values, base values, sorted explicit tags, effects and regions', () => {
  const [player, goblin1, goblin2] = createWorld(arena()).getSnapshot().instances;
  expect(player).toMatchObject({ controller: 'PlayerCharacter', team: 'Player', controlled: true, position: [0, 0, 0] });
  expect(player!.tags).toEqual(['State.Alive', 'State.CanCast']);
  expect(player!.attributes).toEqual({ MaxHealth: 100, Health: 100, Mana: 100, AttackPower: 15, Armor: 0, MoveSpeed: 5 });
  expect(player!.base).toEqual(player!.attributes);
  expect(player!.effects).toEqual(['<OwnedTags>']);
  expect(player!.regions).toEqual([]);
  expect(goblin1!.attributes).toEqual({ MaxHealth: 100, Health: 60, AttackPower: 10, Armor: 5, MoveSpeed: 5 });
  expect(goblin2!.attributes.Health).toBe(100);
  expect(goblin1!.controlled).toBe(false);
  expect(goblin1!.intent).toBeNull();
});

test('generated ids and Enabled: false skipped', () => {
  const g = withScene(
    '  - controller: Goblin\n  - controller: Goblin\n    enabled: false\n  - controller: Goblin\n    attributeOverrides:\n      Armor: 9\n',
  );
  const s = createWorld(g).getSnapshot();
  expect(s.instances.map((i) => i.id)).toEqual(['Goblin#0', 'Goblin#2']);
  expect(s.instances[1]!.attributes.Armor).toBe(9);
  expect(s.instances[0]!.attributes.Armor).toBe(5);
  expect(s.instances.some((i) => i.controlled)).toBe(false);
});

test('duplicate InstanceId throws', () => {
  const g = withScene('  - controller: Goblin\n    instanceId: a\n  - controller: Goblin\n    instanceId: a\n');
  expect(() => createWorld(g)).toThrow(/duplicate instanceId "a"/);
});

test('two regions of one scene with the same Name are refused, and nothing is created (§18.5)', () => {
  const region = (radius: number) => `  - name: Pit\n    shape: Sphere\n    origin: [0, 0, 0]\n    radius: ${radius}\n    grantedTags:\n      - Zone.Hazard.Fire\n`;
  const g = withScene(`  - controller: Goblin\nregions:\n${region(1)}${region(2)}`);
  expect(() => createWorld(g)).toThrow(SceneRefusedError);
  expect(() => createWorld(g)).toThrow(/duplicate region name "Pit"/);
  const ok = withScene(`  - controller: Goblin\nregions:\n${region(1)}${region(2).replace('Pit', 'Pit2')}`);
  expect(createWorld(ok).getSnapshot().regions.map((r) => r.name)).toEqual(['Pit', 'Pit2']);
});

test('unknown controller throws', () => {
  const g = withScene('  - controller: Dragon\n');
  expect(() => createWorld(g)).toThrow(/unknown controller "Dragon"/);
});

test('unknown scene throws', () => {
  expect(() => createWorld(arena(), 'Nope')).toThrow(/Unknown scene/);
});

test('snapshot identity is stable between ticks and frozen', () => {
  const w = createWorld(arena());
  const a = w.getSnapshot();
  expect(w.getSnapshot()).toBe(a);
  expect(Object.isFrozen(a.instances[0]!.tags)).toBe(true);
  let calls = 0;
  const off = w.subscribe(() => calls++);
  w.advance(0.5);
  const b = w.getSnapshot();
  expect(b).not.toBe(a);
  expect(b).toMatchObject({ tick: 1, time: 0.5 });
  off();
  w.advance(0.5);
  expect(calls).toBe(1);
});

test('anchor pose is reported in the snapshot', () => {
  const w = createWorld(arena());
  w.setAnchorPose('goblin-1', [1, 2, 3]);
  expect(w.getSnapshot().instances[1]).toMatchObject({ position: [1, 2, 3], rotation: [0, 0, 0, 1] });
  expect(() => w.setAnchorPose('nobody', [0, 0, 0])).toThrow();
});

test("Team: the configuration's, replaced by the placement's (§17.2, §18.2)", () => {
  const files = arenaFiles().map((f) =>
    f.path === 'arena_controllers.yaml' ? { ...f, text: f.text.replace('name: Goblin\n', 'name: Goblin\nteam: Goblins\n') } : f);
  files.push({
    path: 'zz_scene.yaml',
    text: `$schema: ${S}/scene.json\nname: Teams\nplacements:\n  - controller: Goblin\n    instanceId: a\n  - controller: Goblin\n    instanceId: b\n    team: Rebels\n  - controller: PlayerCharacter\n    instanceId: c\n`,
  });
  const { game, issues } = loadGame(files);
  expect(issues).toEqual([]);
  const s = createWorld(game, 'Teams').getSnapshot();
  expect(s.instances.map((i) => [i.id, i.team])).toEqual([['a', 'Goblins'], ['b', 'Rebels'], ['c', null]]);
});

test('the arena teams come from its placements; the goblins are hostile to the player and allied with each other', () => {
  const s = createWorld(arena()).getSnapshot();
  expect(s.instances.map((i) => [i.id, i.team, i.controlled])).toEqual([['player-1', 'Player', true], ['goblin-1', 'Enemy', false], ['goblin-2', 'Enemy', false]]);
});

test('a refused grant does not stop the world; the snapshot lists it (§4.3)', () => {
  const game = structuredClone(arena());
  game.byType.gameplay_ability!.FireballAbility!.tasks = [{ type: 'Teleport' }];
  const w = createWorld(game);
  const player = w.getSnapshot().instances.find((i) => i.controlled)!;
  expect(player.abilities).toEqual([]);
  expect(player.refusedAbilities).toEqual([
    { ability: 'FireballAbility', code: 'not-implemented', reason: expect.stringMatching(/tasks\[0\]\.type: extension/) },
  ]);
  expect(w.getSnapshot().instances.filter((i) => !i.controlled).every((i) => i.refusedAbilities.length === 0)).toBe(true);
});
