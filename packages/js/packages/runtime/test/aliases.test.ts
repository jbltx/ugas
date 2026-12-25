// The draft.36 aliases (§1.3, §5.2): a root `id` is another spelling of the root `name`, and an
// attribute's `default`, `base` or `initial` is another spelling of `defaultBaseValue`. Each reads
// the same as its long form.
import { describe, expect, test } from 'vitest';
import { controllerFromConfig, loadGame, normalizeEffect, type Game } from '../src/index.ts';

const game = (key: 'name' | 'id', base: string): string => `kind: TagRegistry
${key}: Tags
tags:
  - tag: Status.Stunned
---
kind: AttributeSet
${key}: Vitals
attributes:
  - name: Health
    ${base}: 80
    max: MaxHealth
  - name: MaxHealth
    ${base}: 100
---
kind: GameplayEffect
${key}: Hit
durationPolicy: Instant
modifiers:
  - attribute: Health
    operation: Add
    magnitude: -30
---
kind: GameplayController
${key}: Hero
attributeSets:
  - Vitals
`;

const load = (text: string) => loadGame([{ path: 'g.yaml', text }]);
const tolerated = (r: { notes: { message: string }[] }) => r.notes.filter((n) => n.message.includes('tolerated spelling'));

describe('a root id', () => {
  test('a game written with id reads as the same game written with name', () => {
    const long = load(game('name', 'defaultBaseValue'));
    const short = load(game('id', 'defaultBaseValue'));
    expect(short.issues).toEqual([]);
    expect(short.game).toEqual(long.game);
    expect(tolerated(long)).toEqual([]);
    expect(tolerated(short).length).toBeGreaterThan(0);
    expect(Object.keys(short.game.byType.gameplay_effect ?? {})).toEqual(['Hit']);
  });

  test('a controller of a set named by id holds its attributes', () => {
    const { game: g } = load(game('id', 'defaultBaseValue'));
    const c = controllerFromConfig(g as Game, 'Hero');
    expect(c.currentValue('Health')).toBe(80);
  });

  test('an effect named by id normalizes as the one named by name', () => {
    const mod = { attribute: 'Health', operation: 'Add', magnitude: 1 };
    expect(normalizeEffect({ id: 'E', durationPolicy: 'Instant', modifiers: [mod] }))
      .toEqual(normalizeEffect({ name: 'E', durationPolicy: 'Instant', modifiers: [mod] }));
  });

  test('both id and name on one document is refused', () => {
    const { issues } = load('kind: GameplayEffect\nid: Hit\nname: Hit\ndurationPolicy: Infinite\n');
    expect(issues.length).toBeGreaterThan(0);
  });
});

describe('an attribute default', () => {
  test.each(['default', 'base', 'initial'])('%s is defaultBaseValue', (key) => {
    const long = load(game('name', 'defaultBaseValue'));
    const short = load(game('name', key));
    expect(short.issues).toEqual([]);
    expect(short.game).toEqual(long.game);
    const notes = tolerated(short).map((n) => n.message);
    expect(notes.length).toBeGreaterThan(0);
    for (const n of notes) expect(n).toContain(`'${key}'`);
  });

  test('two spellings on one attribute are refused', () => {
    const { issues } = load('kind: AttributeSet\nname: S\nattributes:\n  - name: A\n    default: 1\n    base: 1\n');
    expect(issues.length).toBeGreaterThan(0);
  });
});
