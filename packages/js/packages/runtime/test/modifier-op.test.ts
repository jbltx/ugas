// A modifier's `op` is another spelling of `operation` (§9.4), and its value may start with a
// lower-case letter (add, addPost, multiply, override). Each reads the same as its long form.
import { describe, expect, test } from 'vitest';
import { controllerFromConfig, loadGame, type Game } from '../src/index.ts';

const game = (key: string, ops: [string, string, string]) => `kind: AttributeSet
name: Stats
attributes:
  - name: Power
    defaultBaseValue: 100
---
kind: GameplayController
name: Hero
attributeSets:
  - name: Stats
---
kind: GameplayEffect
name: Flat
durationPolicy: Infinite
modifiers:
  - attribute: Power
    ${key}: ${ops[0]}
    magnitude: 20
---
kind: GameplayEffect
name: Percent
durationPolicy: Infinite
modifiers:
  - attribute: Power
    ${key}: ${ops[1]}
    magnitude: 1.5
---
kind: GameplayEffect
name: Late
durationPolicy: Infinite
modifiers:
  - attribute: Power
    ${key}: ${ops[2]}
    magnitude: 7
`;

const load = (text: string) => loadGame([{ path: 'g.yaml', text }]);
const tolerated = (r: { notes: { message: string }[] }) => r.notes.filter((n) => n.message.includes('tolerated spelling'));
const long = game('operation', ['Add', 'Multiply', 'AddPost']);

describe('a modifier written with op', () => {
  test.each([
    ['op, lower case', game('op', ['add', 'multiply', 'addPost'])],
    ['op, upper case', game('op', ['Add', 'Multiply', 'AddPost'])],
    ['operation, lower case', game('operation', ['add', 'multiply', 'addPost'])],
  ])('%s reads as its long form and plays the same', (_, text) => {
    const a = load(long);
    const b = load(text);
    expect(a.issues).toEqual([]);
    expect(b.issues).toEqual([]);
    expect(b.game).toEqual(a.game);
    expect(tolerated(a)).toEqual([]);
    expect(tolerated(b).length).toBeGreaterThan(0);
    const c = controllerFromConfig(b.game as Game, 'Hero');
    for (const e of ['Late', 'Percent', 'Flat']) c.applyEffect(e);
    expect(c.currentValue('Power')).toBeCloseTo(187, 12);
  });

  test('override, lower case, is Override', () => {
    const { game: g } = load(game('op', ['add', 'multiply', 'override']));
    expect(g.byType.gameplay_effect!.Late!.modifiers[0].operation).toBe('Override');
  });

  test('op and operation on one modifier are refused', () => {
    expect(load(long.replace('operation: Add', 'operation: Add\n    op: Add')).issues.length).toBeGreaterThan(0);
  });

  test('an unknown op value is refused', () => {
    expect(load(game('op', ['plus', 'multiply', 'addPost'])).issues.length).toBeGreaterThan(0);
  });

  test('a document at an older $schema with op: multiply gets the multiply note', () => {
    const doc = (op: string) => `$schema: https://ugas.jbltx.com/v1.0.0-draft.33/schemas/gameplay_effect.json\nname: GE_Haste\ndurationPolicy: Infinite\nmodifiers:\n  - attribute: Speed\n    op: ${op}\n    magnitude: 1.5\n`;
    for (const op of ['multiply', 'Multiply'])
      expect(load(doc(op)).notes.map((n) => n.message).filter((m) => !m.includes('tolerated spelling'))).toEqual([expect.stringContaining('where a Multiply magnitude became a factor')]);
    expect(load(doc('add')).notes.map((n) => n.message).filter((m) => !m.includes('tolerated spelling'))).toEqual([]);
  });
});
