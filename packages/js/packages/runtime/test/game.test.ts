import { expect, test } from 'vitest';
import { createWorld, loadGame } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

test('games/arena loads with zero issues', () => {
  const { game, issues } = loadGame(arenaFiles());
  expect(issues).toEqual([]);
  expect(Object.keys(game.byType.scene ?? {})).toEqual(['Arena']);
  expect(Object.keys(game.byType.gameplay_controller ?? {}).sort()).toEqual(['Goblin', 'PlayerCharacter']);
});

test('a broken reference yields an issue with its path', () => {
  const files = arenaFiles().map((f) =>
    f.path === 'arena_scene.yaml' ? { ...f, text: f.text.replace('- LavaBurnEffect', '- NoSuchEffect') } : f,
  );
  const { issues } = loadGame(files);
  expect(issues.length).toBeGreaterThan(0);
  expect(issues.some((i) => i.path === 'arena_scene.yaml' && i.message.includes('NoSuchEffect'))).toBe(true);
});

test('a schema error yields an issue with its path', () => {
  const { issues } = loadGame([{ path: 'bad.yaml', text: '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/scene.json\nname: 3\n' }]);
  expect(issues.some((i) => i.path === 'bad.yaml')).toBe(true);
});

test('an empty, null or non-mapping document is refused (§1.3)', () => {
  const scene = '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/scene.json\nname: S\n';
  for (const text of ['null\n---\n', '~\n', `${scene}---\n`, '- 1\n', 'a string\n', '3\n']) {
    const { issues } = loadGame([{ path: 'bad.yaml', text }]);
    expect(issues.some((i) => i.path === 'bad.yaml' && /mapping/.test(i.message)), text).toBe(true);
  }
  // A file with no document at all holds nothing to refuse.
  expect(loadGame([{ path: 'none.yaml', text: '# nothing\n' }]).issues).toEqual([]);
});

const SCHEMAS = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';
const KIND_OF: Record<string, string> = {
  attribute_set: 'AttributeSet', curve: 'Curve', gameplay_ability: 'GameplayAbility', gameplay_controller: 'GameplayController',
  gameplay_effect: 'GameplayEffect', gameplay_tag: 'TagRegistry', input_action: 'InputAction', input_action_set: 'InputActionSet',
  input_mapping: 'InputMapping', input_modifier: 'InputModifier', scene: 'Scene',
};

test('a game whose documents carry kind and no $schema loads with no issue and plays as the one typed by $schema', () => {
  const byKind = arenaFiles().map((f) => ({
    ...f,
    text: f.text.replace(/^\$schema: \S+\/schemas\/(\w+)\.json$/gm, (_m, type: string) => `kind: ${KIND_OF[type]!}`),
  }));
  expect(byKind.some((f) => f.text.includes('$schema'))).toBe(false);
  expect(byKind.every((f) => f.text.includes('kind: '))).toBe(true);
  const typed = loadGame(arenaFiles());
  const kinded = loadGame(byKind);
  expect(kinded.issues).toEqual([]);
  expect(Object.keys(kinded.game.byType).sort()).toEqual(Object.keys(typed.game.byType).sort());
  const play = (g: typeof typed.game) => {
    const w = createWorld(g, 'Arena');
    w.advance(3);
    return JSON.parse(JSON.stringify(w.getSnapshot()));
  };
  expect(play(kinded.game)).toEqual(play(typed.game));
});

test('an unknown kind is an issue even with a valid $schema; a kind that names another type than $schema wins', () => {
  const extra = (text: string) => loadGame([...arenaFiles(), { path: 'extra.yaml', text }]);
  const unknown = extra(`kind: NotAType\n$schema: ${SCHEMAS}/attribute_set.json\nname: ExtraSet\nattributes:\n  - name: Luck\n    defaultBaseValue: 1\n`);
  expect(unknown.issues.some((i) => i.path === 'extra.yaml' && i.message.includes('kind'))).toBe(true);
  const other = extra(`kind: AttributeSet\n$schema: ${SCHEMAS}/curve.json\nname: ExtraSet\nattributes:\n  - name: Luck\n    defaultBaseValue: 1\n`);
  expect(other.issues).toEqual([]);
  expect(other.game.byType.attribute_set?.ExtraSet).toBeDefined();
  expect(other.game.byType.curve?.ExtraSet).toBeUndefined();
});

const setAt = (version: string) =>
  `$schema: https://ugas.jbltx.com/${version}/schemas/attribute_set.json\nname: ExtraSet\nattributes:\n  - name: Luck\n    defaultBaseValue: 1\n`;

test('a document whose $schema names a version newer than the installed @ugas/spec is an issue naming both versions', () => {
  const { issues } = loadGame([...arenaFiles(), { path: 'extra.yaml', text: setAt('v1.0.0-draft.38') }]);
  const issue = issues.find((i) => i.path === 'extra.yaml');
  expect(issue?.message).toContain('v1.0.0-draft.38');
  expect(issue?.message).toContain('1.0.0-draft.37');
  expect(issue?.message).toContain('upgrade @ugas/runtime');
  expect(loadGame([...arenaFiles(), { path: 'extra.yaml', text: setAt('v1.1.0') }]).issues.some((i) => i.path === 'extra.yaml')).toBe(true);
});

test('a document at the installed or an older $schema version loads as before', () => {
  for (const version of ['v1.0.0-draft.37', 'v1.0.0-draft.30']) {
    const { game, issues } = loadGame([...arenaFiles(), { path: 'extra.yaml', text: setAt(version) }]);
    expect(issues).toEqual([]);
    expect(game.byType.attribute_set?.ExtraSet).toBeDefined();
  }
});
