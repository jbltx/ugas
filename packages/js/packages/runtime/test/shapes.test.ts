// The draft.36 shapes (§6.5, §4.6, §7): an attribute set's `attributes` as a mapping keyed by
// attribute name, a controller's `attributeSets` entry with `set` and `initial`, and a tag entry
// with `name` in place of `tag`. Each reads the same as its long form.
import { describe, expect, test } from 'vitest';
import { controllerFromConfig, loadGame, type Game } from '../src/index.ts';

const long = `kind: TagRegistry
name: Tags
tags:
  - tag: Status.Stunned
    description: Stunned
---
kind: AttributeSet
name: Vitals
attributes:
  - name: Health
    defaultBaseValue: 80
    max: MaxHealth
  - name: MaxHealth
    defaultBaseValue: 100
---
kind: GameplayController
name: Hero
attributeSets:
  - name: Vitals
    attributes:
      - name: Health
        baseValue: 50
      - name: MaxHealth
        baseValue: 120
ownedTags:
  - Status.Stunned
`;

const short = (health: string) => `kind: TagRegistry
name: Tags
tags:
  - name: Status.Stunned
    description: Stunned
---
kind: AttributeSet
name: Vitals
attributes:
  Health:
    defaultBaseValue: 80
    max: MaxHealth
  MaxHealth:
    defaultBaseValue: 100
---
kind: GameplayController
name: Hero
attributeSets:
  - set: Vitals
    initial: {${health}: 50, MaxHealth: 120}
ownedTags:
  - Status.Stunned
`;

const load = (text: string) => loadGame([{ path: 'g.yaml', text }]);

describe('the draft.36 shapes', () => {
  test.each(['Health', 'Vitals.Health'])('a game in the new shapes (initial key %s) reads as its long form', (key) => {
    const a = load(long);
    const b = load(short(key));
    expect(a.issues).toEqual([]);
    expect(b.issues).toEqual([]);
    expect(b.game).toEqual(a.game);
    expect(a.notes.filter((n) => n.message.includes('tolerated spelling'))).toEqual([]);
    expect(b.notes.filter((n) => n.message.includes('tolerated spelling')).length).toBeGreaterThan(0);
  });

  test('a controller of the new shapes holds its initial values in written order', () => {
    const { game } = load(short('Vitals.Health'));
    const c = controllerFromConfig(game as Game, 'Hero');
    expect(c.currentValue('Health')).toBe(50);
    expect(c.currentValue('MaxHealth')).toBe(120);
    expect(game.byType.attribute_set!.Vitals!.attributes.map((a: { name: string }) => a.name)).toEqual(['Health', 'MaxHealth']);
  });

  test('an attribute not in the set, named by initial, is refused', () => {
    // `initial` is rewritten as `attributes` before the checks, so the issue names the long form.
    const { issues } = load(short('Mana'));
    expect(issues.some((i) => i.message.includes("attributeSets.attributes.name 'Mana' names no attribute"))).toBe(true);
  });

  test('a tag named only by name is registered', () => {
    const { issues } = load(short('Health').replace('ownedTags:\n  - Status.Stunned', 'ownedTags:\n  - Status.Rooted'));
    expect(issues.length).toBeGreaterThan(0);
    expect(load(short('Health')).issues).toEqual([]);
  });

  test.each([
    ['set beside name', 'kind: GameplayController\nname: C\nattributeSets:\n  - set: S\n    name: S\n'],
    ['initial beside attributes', 'kind: GameplayController\nname: C\nattributeSets:\n  - set: S\n    initial: {A: 1}\n    attributes: [{name: A, baseValue: 1}]\n'],
    ['tag and name on one entry', 'kind: TagRegistry\nname: T\ntags:\n  - tag: A\n    name: A\n'],
    ['a mapping value that writes name', 'kind: AttributeSet\nname: S\nattributes:\n  A:\n    name: A\n'],
  ])('%s is refused', (_, text) => {
    expect(load(text).issues.length).toBeGreaterThan(0);
  });
});
