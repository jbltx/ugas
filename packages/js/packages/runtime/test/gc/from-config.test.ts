import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fileUrl } from '@ugas/spec';
import { describe, expect, test } from 'vitest';
import { controllerFromConfig, loadGame, type Game } from '../../src/index.ts';
import { arenaFiles } from '../helpers.ts';

function load(files: { path: string; text: string }[]): Game {
  const { game, issues } = loadGame(files);
  expect(issues).toEqual([]);
  return game;
}

function pack(name: string): Game {
  const dir = fileURLToPath(fileUrl(`genres/${name}/entities`));
  return load(readdirSync(dir).filter((f) => f.endsWith('.yaml')).sort().map((f) => ({ path: f, text: readFileSync(`${dir}/${f}`, 'utf8') })));
}

describe('controllerFromConfig: arena', () => {
  const game = load(arenaFiles());

  test('attributes of the registered sets, configuration Base Values over DefaultBaseValue, owned tags', () => {
    const gc = controllerFromConfig(game, 'PlayerCharacter');
    expect(gc.attributeNames).toEqual(['MaxHealth', 'Health', 'Mana', 'AttackPower', 'Armor', 'MoveSpeed']);
    expect([gc.baseValue('AttackPower'), gc.baseValue('Armor')]).toEqual([15, 0]);
    expect(gc.tagCount('State.Alive')).toBe(1);
    const goblin = controllerFromConfig(game, 'Goblin', { baseValues: { Armor: -3 } });
    expect([goblin.baseValue('AttackPower'), goblin.currentValue('Armor')]).toEqual([10, 0]); // Clamping Min 0
  });

  test("the game's effects are resolved on first use; a modifier on a missing attribute is skipped", () => {
    const gc = controllerFromConfig(game, 'PlayerCharacter');
    expect(gc.applyEffect('FireballCooldown_5s').outcome).toBe('applied');
    expect(gc.tagCount('Cooldown.Ability.Fireball')).toBe(1);
    // The generated <OwnedTags> instance takes a number below 1 (§14.4), so the Instant takes 2.
    expect(gc.applyEffect('ManaCostEffect_25')).toEqual({ outcome: 'applied', handle: 2 });
    expect(gc.currentValue('Mana')).toBe(75);
    const goblin = controllerFromConfig(game, 'Goblin'); // no SpellcastingSet: the Mana modifier changes nothing (§9.1)
    expect(goblin.applyEffect('ManaCostEffect_25')).toEqual({ outcome: 'applied', handle: 1 }); // <OwnedTags> takes a number below 1
    expect(() => gc.applyEffect('Nope')).toThrow(/unknown effect "Nope"/);
  });

  test('Team: none in the arena configurations; a team given by the creator is used (§17.2)', () => {
    expect(controllerFromConfig(game, 'Goblin').team).toBeUndefined();
    expect(controllerFromConfig(game, 'Goblin', { team: 'Enemy' }).team).toBe('Enemy');
  });

  test('refuses an unknown configuration and unknown names', () => {
    expect(() => controllerFromConfig(game, 'Nobody')).toThrow(/controller "Nobody": no gameplay_controller/);
    expect(() => controllerFromConfig(game, 'Goblin', { baseValues: { Mana: 1 } })).toThrow(/baseValues names unknown attribute "Mana"/);
    expect(() => controllerFromConfig(game, 'Goblin', { attributes: ['Mana'] })).toThrow(/attributes names unknown attribute "Mana"/);
  });
});

describe('controllerFromConfig: genre packs', () => {
  test('rpg: startup effects at t = 0 in declared order, a live AttributeBased magnitude', () => {
    const gc = controllerFromConfig(pack('rpg'), 'GC_PlayerCharacter');
    expect(gc.time).toBe(0);
    expect(gc.events.map((e) => e.effect)).toEqual(['<OwnedTags>', 'GE_MainStat_Strength', 'GE_Weapon_FireSword']);
    expect(gc.baseValue('WeaponDamage')).toBe(10);
    expect(gc.currentValue('WeaponDamage')).toBeCloseTo(18, 12); // 10 × (1 + 50 × 0.01) × (1 + 0.2)
    expect(gc.tagCount('Class.Barbarian')).toBe(1);
    const bare = controllerFromConfig(pack('rpg'), 'GC_PlayerCharacter', { startupEffects: false, baseValues: { Strength: 100 } });
    expect(bare.currentValue('WeaponDamage')).toBe(10);
    bare.applyEffect('GE_MainStat_Strength');
    expect(bare.currentValue('WeaponDamage')).toBe(20);
  });

  test('restriction: attributes kept in set order; a restriction that drops a bound throws', () => {
    const game = pack('strategy');
    const gc = controllerFromConfig(game, 'GC_PlayerUnit', { attributes: ['MaxEnergy', 'Energy'], startupEffects: false });
    expect(gc.attributeNames).toEqual(['Energy', 'MaxEnergy']);
    expect(() => controllerFromConfig(game, 'GC_PlayerUnit', { attributes: ['Energy'], startupEffects: false }))
      .toThrow(/"Energy" is bounded by "MaxEnergy", which the restriction drops/);
  });

  test('effects replace the game\'s own; a startup effect that fails names the entry', () => {
    const game = pack('strategy');
    // The abilities' cost and cooldown effects are read at grant (§8.3), so they stay resolvable.
    const own = game.byType.gameplay_effect ?? {};
    const resolveEffect = (n: string) => (n === 'GE_MineralIncome' ? undefined : own[n]);
    expect(() => controllerFromConfig(game, 'GC_Commander', { effects: [], resolveEffect }))
      .toThrow(/startupEffects\[0\] \(GE_MineralIncome\): unknown effect/);
    const income = { name: 'GE_MineralIncome', durationPolicy: 'Infinite', period: { period: 1 },
      modifiers: [{ attribute: 'Minerals', operation: 'Add', magnitude: 1 }] };
    const gc = controllerFromConfig(game, 'GC_Commander', { effects: [income], resolveEffect });
    gc.advance(3);
    expect(gc.baseValue('Minerals')).toBe(56);
  });

  test('the old ActiveEffects key is refused, also when startup effects are not applied (§4.6)', () => {
    const game = pack('strategy');
    const config = game.byType.gameplay_controller!.GC_Commander!;
    const old = { ...game, byType: { ...game.byType, gameplay_controller: {
      GC_Commander: { ...config, activeEffects: config.startupEffects, startupEffects: undefined } } } };
    for (const startupEffects of [true, false])
      expect(() => controllerFromConfig(old, 'GC_Commander', { startupEffects }))
        .toThrow(/activeEffects is not a configuration field: startup effects are startupEffects \(§4\.6\)/);
  });
});

describe('controllerFromConfig: Team (§4.6, §17.2)', () => {
  const S = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';
  const withTeam = (team: string) =>
    load([
      { path: 'a.yaml', text: `$schema: ${S}/attribute_set.json\nname: Stats\nattributes:\n  - name: Hits\n    defaultBaseValue: 0\n` },
      { path: 'c.yaml', text: `$schema: ${S}/gameplay_controller.json\nname: Knight\nownerActor: { actorType: PlayerState }\nattributeSets:\n  - name: Stats\n${team}` },
    ]);

  test("the configuration's Team is the controller's team", () => {
    expect(controllerFromConfig(withTeam('team: Blue\n'), 'Knight').team).toBe('Blue');
  });

  test('a team given by the creator replaces it', () => {
    expect(controllerFromConfig(withTeam('team: Blue\n'), 'Knight', { team: 'Red' }).team).toBe('Red');
  });

  test('no Team, no team', () => {
    expect(controllerFromConfig(withTeam(''), 'Knight').team).toBeUndefined();
  });
});

describe('controllerFromConfig: a refused grant (§4.3)', () => {
  test('the controller is created without it, lists it, and the other grants work', () => {
    const game = structuredClone(pack('combat'));
    game.byType.gameplay_ability!.GA_Block!.tasks = [{ type: 'Teleport' }];
    game.byType.gameplay_ability!.GA_Special!.cost = 'GE_Blocking';
    const gc = controllerFromConfig(game, 'GC_PlayerCharacter');
    expect(gc.grantedAbilities().map((g) => g.ability)).toEqual(['GA_LightAttack', 'GA_HeavyAttack']);
    expect(gc.refusedGrants().map((r) => [r.ability, r.code])).toEqual([['GA_Block', 'not-implemented'], ['GA_Special', 'data-refused']]);
    expect(gc.refusedGrants()[1]!.reason).toMatch(/Cost "GE_Blocking" must be Instant/);
    const light = gc.grantedAbilities()[0]!.handle;
    expect(gc.tryActivateAbility(light).activated).toBe(true);
  });

  test('an AbilityClass the game does not define is refused', () => {
    const game = structuredClone(pack('combat'));
    delete game.byType.gameplay_ability!.GA_Block;
    expect(controllerFromConfig(game, 'GC_PlayerCharacter').refusedGrants())
      .toEqual([{ ability: 'GA_Block', code: 'data-refused', reason: 'unknown ability "GA_Block"' }]);
  });
});

describe('controllerFromConfig: effect grants (§9.8 rule 7)', () => {
  const S = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';
  const doc = (schema: string, body: string) => `---\n$schema: ${S}/${schema}.json\n${body}`;
  test('an effect entry whose ability is refused is reported once at load, with its effect; applications report nothing again', () => {
    const { game, issues } = loadGame([{ path: 'g.yaml', text: [
      doc('attribute_set', 'name: Stats\nattributes:\n  - name: Hits\n    defaultBaseValue: 0\n'),
      doc('gameplay_ability', 'name: Ok\n'),
      doc('gameplay_ability', 'name: Far\ntasks:\n  - type: Teleport\n'),
      doc('gameplay_effect', 'name: Gear\ndurationPolicy: Infinite\ngrantedAbilities:\n  - abilityClass: Far\n  - abilityClass: Ok\n'),
      doc('gameplay_controller', 'name: Hero\nownerActor: { actorType: PlayerState }\nattributeSets:\n  - name: Stats\nstartupEffects:\n  - effectClass: Gear\n'),
    ].join('\n') }]);
    expect(issues).toEqual([]);
    const gc = controllerFromConfig(game, 'Hero');
    expect(gc.refusedGrants().map((r) => [r.ability, r.code, r.effect])).toEqual([['Far', 'not-implemented', 'Gear']]);
    gc.applyEffect('Gear');
    expect(gc.refusedGrants()).toHaveLength(1);
    expect(gc.grantedAbilities().map((g) => [g.handle, g.ability])).toEqual([[1, 'Ok'], [2, 'Ok']]);
  });
});
