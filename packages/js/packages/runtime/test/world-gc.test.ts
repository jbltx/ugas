import { expect, test } from 'vitest';
import { createWorld, loadGame, type Game, type World } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

const S = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';
const effect = (body: string) => `---\n$schema: ${S}/gameplay_effect.json\n${body}`;
const EFFECTS = [
  effect('name: BuffA\ndurationPolicy: Infinite\nmodifiers:\n  - attribute: AttackPower\n    operation: Add\n    magnitude: { type: ScalableFloat, value: 1 }\n'),
  effect('name: BuffB\ndurationPolicy: Infinite\ngrantedTags: [State.Combat]\n'),
  effect('name: Timed\ndurationPolicy: HasDuration\nduration: { type: ScalableFloat, value: 1 }\ngrantedTags: [State.Busy]\n'),
  effect('name: Sting\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Health\n    operation: Add\n    magnitude: { type: ScalableFloat, value: -1 }\n'),
  effect('name: NeedsCast\ndurationPolicy: Infinite\napplicationRequiredTags: [State.CanCast]\ngrantedTags: [State.Casting]\n'),
  effect('name: EnemyOnly\ndurationPolicy: Infinite\napplicationRequiredTags: [Faction.Enemy]\n'),
  effect('name: GrantCast\ndurationPolicy: Infinite\ngrantedTags: [State.CanCast]\n'),
  effect('name: Mark\ndurationPolicy: Infinite\ngrantedTags: [State.Combat]\n'),
  // The arena's DamageByLevel curve: 25 at level 1, 60 at level 5.
  effect('name: Scaled\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Health\n    operation: Add\n    magnitude: { type: ScalableFloat, value: -1, curve: DamageByLevel }\n'),
].join('\n');

/** The arena with its scene replaced (YAML body after `name: Test`) and the test effects. */
function game(scene: string): Game {
  const files = arenaFiles().filter((f) => f.path !== 'arena_scene.yaml');
  files.push({ path: 'scene.yaml', text: `$schema: ${S}/scene.json\nname: Test\n${scene}` });
  files.push({ path: 'effects.yaml', text: EFFECTS });
  return loadGame(files).game;
}
const inst = (w: World, id: string) => w.getSnapshot().instances.find((i) => i.id === id)!;
const move = (w: World, id: string, p: [number, number, number]) => {
  w.setAnchorPose(id, p);
  w.advance(0.1);
};

test('startup order: AttributeOverrides, then StartupTags, then StartupEffects', () => {
  const w = createWorld(game(`placements:
  - controller: Goblin
    instanceId: g
    startupTags: [Faction.Enemy]
    startupEffects: [{ effectClass: EnemyOnly }, { effectClass: Sting }]
    attributeOverrides: { Health: 60 }
`));
  const g = inst(w, 'g');
  // Sting ran on the overridden base; EnemyOnly saw the startup tag.
  expect(g.base.Health).toBe(59);
  expect(g.effects).toEqual(['<OwnedTags>', '<StartupTags>', 'EnemyOnly']);
});

test("a placement's StartupEffects entry is applied at its Level, 1 when absent, reading the game's curves (§18.2, §9.9)", () => {
  const at = (entry: string) => createWorld(game(`placements:
  - controller: Goblin
    instanceId: g
    attributeOverrides: { Health: 100 }
    startupEffects: [${entry}]
`)).controller('g').baseValue('Health');
  expect(at('{ effectClass: Scaled }')).toBe(75);
  expect(at('{ effectClass: Scaled, level: 5 }')).toBe(40);
  expect(at('{ effectClass: Scaled, level: 3 }')).toBe(57.5);
});

test('a StartupEffects entry that is not an {EffectClass, Level} object refuses the scene (§18.2)', () => {
  // The schema refuses both; a scene given past it is refused as a whole at load (rule 11).
  // A string is the short form of an entry (§4.6) and is tested in short-forms.test.ts.
  const load = (entry: unknown) => () => createWorld(game('placements: []\n'), undefined,
    { scene: { name: 'Bad', placements: [{ controller: 'Goblin', instanceId: 'g', startupEffects: [entry] }] } });
  expect(load(7)).toThrow(/startupEffects\[0\] is not an \{effectClass, level\} entry/);
  expect(load({ effectClass: 'Sting', level: 0 })).toThrow(/startupEffects\[0\]\.level must be an integer >= 1/);
});

test('an AttributeOverrides key the controller does not register is an authoring error', () => {
  const g = game('placements:\n  - controller: Goblin\n    instanceId: g\n    attributeOverrides: { Mana: 5 }\n');
  expect(() => createWorld(g)).toThrow(/Scene "Test" placement 0 \("g"\): attributeOverrides names attribute "Mana", which controller "Goblin" does not register/);
});

test('OwnedTags and StartupTags are separate grants', () => {
  const w = createWorld(game('placements:\n  - controller: Goblin\n    instanceId: g\n    startupTags: [State.Alive]\n'));
  expect(w.controller('g').tagCount('State.Alive')).toBe(2);
  expect(inst(w, 'g').tags).toEqual(['State.Alive']);
  expect(() => w.controller('nobody')).toThrow(/unknown instance/);
});

const REGIONS = `placements:
  - controller: Goblin
    instanceId: g
    position: [100, 0, 0]
    startupTags: [Faction.Enemy]
regions:
  - name: R1
    shape: Sphere
    origin: [0, 0, 0]
    radius: 2
    appliedEffects: [BuffA, BuffB]
    grantedTags: [Zone.Hazard.Fire]
  - name: R2
    shape: Box
    origin: [1, 0, 0]
    halfExtents: [1, 1, 1]
    grantedTags: [Zone.Hazard.Fire]
  - name: Gate
    shape: Sphere
    origin: [50, 0, 0]
    radius: 2
    appliedEffects: [NeedsCast]
  - name: Once
    shape: Sphere
    origin: [-50, 0, 0]
    radius: 2
    appliedEffects: [Sting, Timed]
  - name: Marked
    shape: Sphere
    origin: [0, 0, 50]
    radius: 2
    filter: { requireTags: [State], excludeTags: [State.Combat] }
    grantedTags: [Zone.Hazard]
`;

test('entry applies in listed order then the tag effect; exit removes exactly its own instances', () => {
  const w = createWorld(game(REGIONS));
  const gc = w.controller('g');
  gc.applyEffect('BuffA'); // applied directly, not by the region
  move(w, 'g', [-1.5, 0, 0]); // inside R1 only
  expect(inst(w, 'g').regions).toEqual(['R1']);
  expect(inst(w, 'g').effects).toEqual(['<OwnedTags>', '<StartupTags>', 'BuffA', 'BuffA', 'BuffB', '<Region R1 GrantedTags>']);
  expect(inst(w, 'g').attributes.AttackPower).toBe(12);
  move(w, 'g', [100, 0, 0]);
  expect(inst(w, 'g').effects).toEqual(['<OwnedTags>', '<StartupTags>', 'BuffA']);
  expect(inst(w, 'g').attributes.AttackPower).toBe(11);
  expect(inst(w, 'g').tags).toEqual(['Faction.Enemy', 'State.Alive']);
});

test('overlapping regions granting the same tag hold it once each', () => {
  const w = createWorld(game(REGIONS));
  const gc = w.controller('g');
  move(w, 'g', [1, 0, 0]);
  expect(inst(w, 'g').regions).toEqual(['R1', 'R2']);
  expect(gc.tagCount('Zone.Hazard.Fire')).toBe(2);
  move(w, 'g', [1.9, 0.9, 0.9]); // R2 only
  expect(inst(w, 'g').regions).toEqual(['R2']);
  expect(gc.tagCount('Zone.Hazard.Fire')).toBe(1);
  move(w, 'g', [100, 0, 0]);
  expect(gc.tagCount('Zone.Hazard.Fire')).toBe(0);
});

test('a failed application is not retried until re-entry', () => {
  const w = createWorld(game(REGIONS));
  const gc = w.controller('g');
  move(w, 'g', [50, 0, 0]);
  expect(gc.tagCount('State.Casting')).toBe(0);
  gc.applyEffect('GrantCast');
  move(w, 'g', [50.5, 0, 0]);
  expect(gc.tagCount('State.Casting')).toBe(0);
  move(w, 'g', [100, 0, 0]);
  move(w, 'g', [50, 0, 0]);
  expect(gc.tagCount('State.Casting')).toBe(1);
});

test('Instant once per entry; an expired HasDuration effect is not re-applied while inside', () => {
  const w = createWorld(game(REGIONS));
  const gc = w.controller('g');
  move(w, 'g', [-50, 0, 0]);
  expect(gc.baseValue('Health')).toBe(99);
  expect(gc.tagCount('State.Busy')).toBe(1);
  for (let i = 0; i < 15; i++) w.advance(0.1);
  expect(gc.tagCount('State.Busy')).toBe(0);
  expect(gc.baseValue('Health')).toBe(99);
  move(w, 'g', [100, 0, 0]); // exit: the expired instance is simply gone
  move(w, 'g', [-50, 0, 0]);
  expect(gc.baseValue('Health')).toBe(98);
  expect(gc.tagCount('State.Busy')).toBe(1);
});

test('filter by tags; stopping to match while inside is leaving', () => {
  const w = createWorld(game(REGIONS));
  const gc = w.controller('g');
  move(w, 'g', [0, 0, 50]); // holds State.Alive (child of State), not State.Combat
  expect(inst(w, 'g').regions).toEqual(['Marked']);
  const h = gc.applyEffect('Mark').handle!;
  w.advance(0.1);
  expect(inst(w, 'g').regions).toEqual([]);
  expect(gc.tagCount('Zone.Hazard')).toBe(0);
  gc.removeEffect(h);
  w.advance(0.1);
  expect(inst(w, 'g').regions).toEqual(['Marked']);
});

test('an instance placed inside a region has its effects in the first snapshot; no position, never a member', () => {
  const w = createWorld(game(`placements:
  - controller: Goblin
    instanceId: in
    position: [0, 0, 0]
  - controller: Goblin
    instanceId: nowhere
regions:
  - name: R
    shape: Sphere
    origin: [0, 0, 0]
    radius: 100
    appliedEffects: [BuffA]
`));
  expect(inst(w, 'in')).toMatchObject({ regions: ['R'], effects: ['<OwnedTags>', 'BuffA'] });
  expect(inst(w, 'in').attributes.AttackPower).toBe(11);
  expect(inst(w, 'nowhere').regions).toEqual([]);
});

test('a region effect on an attribute the instance lacks is skipped; the advance completes and the tags are granted', () => {
  const files = arenaFiles().filter((f) => f.path !== 'arena_scene.yaml');
  files.push({ path: 'scene.yaml', text: `$schema: ${S}/scene.json\nname: Test\nplacements:\n  - controller: Goblin\n    instanceId: g\n    position: [100, 0, 0]\nregions:\n  - name: Drain\n    shape: Sphere\n    origin: [0, 0, 0]\n    radius: 2\n    appliedEffects: [ManaBurn]\n    grantedTags: [Zone.Hazard.Fire]\n` });
  files.push({ path: 'effects.yaml', text: effect('name: ManaBurn\ndurationPolicy: Infinite\ngrantedTags: [State.Debuff.Burning]\nmodifiers:\n  - attribute: Mana\n    operation: Add\n    magnitude: { type: ScalableFloat, value: -5 }\n  - attribute: AttackPower\n    operation: Add\n    magnitude: { type: ScalableFloat, value: 1 }\n') });
  const w = createWorld(loadGame(files).game);
  const gc = w.controller('g');
  const attack = gc.currentValue('AttackPower');
  move(w, 'g', [0, 0, 0]);
  expect(inst(w, 'g').regions).toEqual(['Drain']);
  expect([gc.tagCount('Zone.Hazard.Fire'), gc.tagCount('State.Debuff.Burning')]).toEqual([1, 1]);
  expect(gc.currentValue('AttackPower')).toBe(attack + 1);
  move(w, 'g', [100, 0, 0]);
  expect([gc.tagCount('Zone.Hazard.Fire'), gc.tagCount('State.Debuff.Burning'), gc.currentValue('AttackPower')]).toEqual([0, 0, attack]);
});

test('a region\'s application has no instigator: its cues carry source null (§12.4, §17.4)', () => {
  const files = arenaFiles().filter((f) => f.path !== 'arena_scene.yaml');
  files.push({ path: 'scene.yaml', text: `$schema: ${S}/scene.json\nname: Test\nplacements:\n  - controller: Goblin\n    instanceId: g\n    position: [100, 0, 0]\nregions:\n  - name: Fire\n    shape: Sphere\n    origin: [0, 0, 0]\n    radius: 2\n    appliedEffects: [Burning]\n` });
  files.push({ path: 'effects.yaml', text: effect('name: Burning\ndurationPolicy: Infinite\ngameplayCues: [GameplayCue.Burning]\n') });
  const w = createWorld(loadGame(files).game);
  w.drainCues();
  move(w, 'g', [0, 0, 0]);
  move(w, 'g', [100, 0, 0]);
  expect(w.drainCues().map((c) => [c.type, c.instance, c.source, c.level])).toEqual([['Add', 'g', null, 1], ['Remove', 'g', null, 1]]);
});

test('world.activeCues lists the looping cues that are on, by instance id (§12.4 GetActiveCues)', () => {
  const files = arenaFiles().filter((f) => f.path !== 'arena_scene.yaml');
  files.push({ path: 'scene.yaml', text: `$schema: ${S}/scene.json\nname: Test\nplacements:\n  - controller: Goblin\n    instanceId: g\n    position: [100, 0, 0]\nregions:\n  - name: Fire\n    shape: Sphere\n    origin: [0, 0, 0]\n    radius: 2\n    appliedEffects: [Burning]\n` });
  files.push({ path: 'effects.yaml', text: effect('name: Burning\ndurationPolicy: Infinite\ngameplayCues: [GameplayCue.Burning]\n') });
  const w = createWorld(loadGame(files).game);
  expect(w.activeCues()).toEqual([]);
  move(w, 'g', [0, 0, 0]);
  expect(w.activeCues()).toEqual([{ tag: 'GameplayCue.Burning', type: 'Add', instance: 'g', source: null, effect: 'Burning', level: 1, at: w.getSnapshot().time, count: 1 }]);
  move(w, 'g', [100, 0, 0]);
  expect(w.activeCues()).toEqual([]);
});
