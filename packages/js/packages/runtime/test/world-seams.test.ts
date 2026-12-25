// The seams a host that owns the clock uses (the conformance driver's scene scenarios): an inline
// scene, an external group, region evaluation outside `advance`, and a typed refusal (§18.2 rule 11).
import { expect, test } from 'vitest';
import { ControllerGroup, createWorld, loadGame, SceneRefusedError, type Game, type RegionEvent } from '../src/index.ts';
import type { Entity } from '../src/game.ts';
import { arenaFiles } from './helpers.ts';

const arena = (): Game => loadGame(arenaFiles()).game;
const lava = { name: 'LavaPit', shape: 'Sphere', origin: [0, 0, 10], radius: 4, appliedEffects: ['LavaBurnEffect'], grantedTags: ['Zone.Hazard.Fire'] };
const scene = (extra: Entity = {}): Entity => ({
  name: 'Inline',
  placements: [
    { controller: 'Goblin', instanceId: 'a', position: [0, 0, 10] },
    { controller: 'Goblin', instanceId: 'b', position: [20, 0, 0] },
  ],
  regions: [lava],
  ...extra,
});

test('an inline scene loads in place of the game scene, with the instances in placement order', () => {
  const w = createWorld(arena(), 'Ignored', { scene: scene() });
  expect(w.sceneName).toBe('Inline');
  expect(w.instanceIds).toEqual(['a', 'b']);
  expect(w.regionsOf('a')).toEqual(['LavaPit']);
  expect(w.regionsOf('b')).toEqual([]);
});

test('with an external group, regions are evaluated only when the host asks, and each entry and exit is reported', () => {
  const group = new ControllerGroup();
  const seen: RegionEvent[] = [];
  const w = createWorld(arena(), undefined, { scene: scene(), group, onRegion: (e) => seen.push(e) });
  expect(group.controllers.map((gc) => gc)).toEqual(['a', 'b'].map((id) => w.controller(id)));
  expect(seen).toEqual([{ event: 'entered', region: 'LavaPit', instance: 'a' }]);
  expect(w.controller('a').allTagCount('Zone.Hazard.Fire')).toBe(1);

  // A move changes nothing until the next evaluation; then the entry comes before the exit.
  w.setAnchorPose('a', [20, 0, 0], [0, 0, 0, 1]);
  w.setAnchorPose('b', [0, 0, 10], [0, 0, 0, 1]);
  expect(w.regionsOf('a')).toEqual(['LavaPit']);
  w.evaluateRegions();
  expect(seen.slice(1)).toEqual([
    { event: 'entered', region: 'LavaPit', instance: 'b' },
    { event: 'left', region: 'LavaPit', instance: 'a' },
  ]);
  expect(w.regionsOf('a')).toEqual([]);
  expect(w.regionsOf('b')).toEqual(['LavaPit']);
  expect(w.controller('a').allTagCount('Zone.Hazard.Fire')).toBe(0);
  expect(w.getSnapshot().instances.map((i) => i.regions)).toEqual([[], ['LavaPit']]);
});

test('an authoring error refuses the whole scene before any controller is created', () => {
  const group = new ControllerGroup();
  const bad = scene({ placements: [
    { controller: 'Goblin', instanceId: 'a', position: [0, 0, 0] },
    { controller: 'Goblin', instanceId: 'b', attributeOverrides: { Mana: 50 } },
  ] });
  const run = () => createWorld(arena(), undefined, { scene: bad, group });
  expect(run).toThrow(SceneRefusedError);
  expect(run).toThrow(/placement 1 \("b"\): attributeOverrides names attribute "Mana"/);
  expect(group.controllers).toEqual([]);
  try { run(); } catch (e) { expect((e as SceneRefusedError).code).toBe('data-refused'); expect((e as SceneRefusedError).scene).toBe('Inline'); }
});

test('a region Filter has only RequireTags and ExcludeTags (§17.4)', () => {
  const s = scene({ regions: [{ ...lava, filter: { requireTags: ['Unit'], affiliation: 'Hostile' } }] });
  expect(() => createWorld(arena(), undefined, { scene: s })).toThrow(SceneRefusedError);
  expect(() => createWorld(arena(), undefined, { scene: s })).toThrow(/not affiliation/);
});
