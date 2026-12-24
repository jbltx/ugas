// §1.3: a reader expects one type, so a document `kind` of another type is refused there; `loadGame`
// notes a `kind` whose `$schema` is another schema; a document of the format before draft.32 is
// refused with a hint.
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  captureController, checkSnapshot, controllerFromConfig, createWorld, CurveTable, GameplayController, InputRouter, loadGame, normalizeAbility, normalizeEffect,
  type Game,
} from '../src/index.ts';
import { errorCode } from '../src/errors.ts';
import { OLD_FORMAT_ISSUE } from '../src/game.ts';
import { loadGameDir } from '../src/node/index.ts';
import { packController } from '../src/scenario/pack.ts';
import type { CoreScenario } from '../src/scenario/types.ts';
import { checkWorldSave } from '../src/world-save.ts';

const arena = fileURLToPath(new URL('../../../games/arena', import.meta.url));
const base = loadGameDir(arena).game;
/** A copy of the arena game with `kind` set on the `type` entity `name` (removed when undefined). */
const withKind = (type: string, name: string, kind: unknown): Game => {
  const game = structuredClone(base);
  const doc = game.byType[type]![name]!;
  delete doc.kind;
  if (kind !== undefined) doc.kind = kind;
  return game;
};
const thrown = (f: () => unknown): Error => {
  try {
    f();
  } catch (e) {
    return e as Error;
  }
  throw new Error('did not throw');
};

describe('a reader refuses a kind of another type', () => {
  const cases: { type: string; name: string; kind: string; noun: string; read: (g: Game) => unknown }[] = [
    { type: 'gameplay_effect', name: 'SimpleDamageEffect', kind: 'GameplayEffect', noun: 'an effect',
      read: (g) => normalizeEffect(g.byType.gameplay_effect!.SimpleDamageEffect) },
    { type: 'gameplay_ability', name: 'FireballAbility', kind: 'GameplayAbility', noun: 'an ability',
      read: (g) => normalizeAbility(g.byType.gameplay_ability!.FireballAbility) },
    { type: 'gameplay_controller', name: 'Goblin', kind: 'GameplayController', noun: 'a controller configuration',
      read: (g) => controllerFromConfig(g, 'Goblin').attributeNames },
    { type: 'attribute_set', name: 'VitalStatsSet', kind: 'AttributeSet', noun: 'an attribute set',
      read: (g) => controllerFromConfig(g, 'Goblin').attributeNames },
    { type: 'scene', name: 'Arena', kind: 'Scene', noun: 'a scene',
      read: (g) => createWorld(g, 'Arena').instanceIds },
    { type: 'input_action', name: 'Fire', kind: 'InputAction', noun: 'an input action',
      read: (g) => [...new InputRouter(g).actions.values()] },
    { type: 'input_action_set', name: 'OnFoot', kind: 'InputActionSet', noun: 'an input action set',
      read: (g) => new InputRouter(g).sets },
    { type: 'input_modifier', name: 'MouseSensitivity', kind: 'InputModifier', noun: 'an input modifier',
      read: (g) => [...new InputRouter(g).actions.values()] },
  ];
  for (const c of cases) {
    test(`${c.type}: the right kind reads as no kind`, () => {
      expect(c.read(withKind(c.type, c.name, c.kind))).toEqual(c.read(withKind(c.type, c.name, undefined)));
    });
    test(`${c.type}: another known kind is refused, naming both`, () => {
      const other = c.kind === 'Curve' ? 'Scene' : 'Curve';
      const e = thrown(() => c.read(withKind(c.type, c.name, other)));
      expect(errorCode(e)).toBe('data-refused');
      expect(e.message).toContain(`kind: is "${other}", ${c.noun} is "${c.kind}"`);
    });
    test(`${c.type}: an unknown kind is refused`, () => {
      const e = thrown(() => c.read(withKind(c.type, c.name, 'Gizmo')));
      expect(errorCode(e)).toBe('data-refused');
      expect(e.message).toContain(`kind: is "Gizmo", no known type, ${c.noun} is "${c.kind}"`);
    });
  }

  test('the exact message of an effect', () => {
    expect(thrown(() => normalizeEffect({ name: 'X', kind: 'GameplayAbility', durationPolicy: 'Instant' })).message)
      .toBe('effect "X": kind: is "GameplayAbility", an effect is "GameplayEffect"');
  });

  test('curve: the right kind reads as no kind, another or unknown kind is refused', () => {
    const curve = base.byType.curve!.DamageByLevel!;
    const read = (kind: unknown) => new CurveTable([{ ...curve, kind }]);
    const none = new CurveTable([curve]);
    expect(read('Curve').points('DamageByLevel')).toEqual(none.points('DamageByLevel'));
    expect(read('Curve').refused()).toEqual([]);
    for (const kind of ['Scene', 'Gizmo']) {
      const t = read(kind);
      expect(t.points('DamageByLevel')).toBeUndefined();
      expect(t.refused()).toEqual([{ curve: 'DamageByLevel', code: 'data-refused',
        reason: `curve "DamageByLevel": kind: is "${kind}"${kind === 'Gizmo' ? ', no known type' : ''}, a curve is "Curve"` }]);
    }
  });

  test('scenario pack: an effect of another kind is refused, the right kind reads', () => {
    const s = { id: 'K-1', series: 'A', pack: { name: 'arena', controller: 'Goblin', startup_effects: false },
      timeline: [{ apply: 'SimpleDamageEffect' }], expect: [] } as unknown as CoreScenario;
    const names = (g: Game) => packController(s, g).attributeNames;
    expect(names(withKind('gameplay_effect', 'SimpleDamageEffect', 'GameplayEffect')))
      .toEqual(names(withKind('gameplay_effect', 'SimpleDamageEffect', undefined)));
    for (const kind of ['GameplayAbility', 'Gizmo']) {
      const e = thrown(() => packController(s, withKind('gameplay_effect', 'SimpleDamageEffect', kind)));
      expect(errorCode(e)).toBe('data-refused');
      expect(e.message).toContain(`effect "SimpleDamageEffect": kind: is "${kind}"`);
      expect(e.message).toContain('an effect is "GameplayEffect"');
    }
  });

  test('saves refuse another kind through their schema', () => {
    const gc = new GameplayController({ attributes: [{ name: 'Health', baseValue: 100 }] });
    const snap = captureController(gc, { ownerActorId: 'g', attributeSets: [{ name: 'Stats', attributes: ['Health'] }] });
    expect(() => checkSnapshot({ ...snap, kind: 'GCSnapshot' })).not.toThrow();
    expect(errorCode(thrown(() => checkSnapshot({ ...snap, kind: 'WorldSave' })))).toBe('malformed');
  });
});

describe('loadGame notes', () => {
  const effect = (head: string) => ({ path: 'e.yaml', text: `${head}\nname: E\ndurationPolicy: Instant\n` });
  const notes = (head: string) => loadGame([effect(head)]);

  test('kind and a $schema of another type: one note, no issue', () => {
    const r = notes('kind: GameplayEffect\n$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_ability.json');
    expect(r.issues).toEqual([]);
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0]!.path).toBe('e.yaml');
    expect(r.notes[0]!.message).toContain('gameplay_ability.json');
    expect(r.game.byType.gameplay_effect?.E).toBeDefined();
  });

  test('kind and a non-canonical $schema: one note', () => {
    const r = notes('kind: GameplayEffect\n$schema: ./my-schemas/effects.json');
    expect(r.issues).toEqual([]);
    expect(r.notes).toHaveLength(1);
  });

  test('no note for kind alone, $schema alone, or kind with its canonical $schema of another version', () => {
    for (const head of ['kind: GameplayEffect', '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json',
      'kind: GameplayEffect\n$schema: https://ugas.jbltx.com/v0.9.0/schemas/gameplay_effect.json']) {
      const r = notes(head);
      expect(r.issues).toEqual([]);
      expect(r.notes).toEqual([]);
    }
  });
});

describe('the format before draft.32', () => {
  test('a PascalCase document has the hint once, before its schema issues', () => {
    const r = loadGame([{ path: 'old.yaml', text: '$schema: https://ugas.jbltx.com/v0.9.0/schemas/gameplay_effect.json\nName: E\nDurationPolicy: Instant\n' }]);
    const hints = r.issues.filter((i) => i.message === OLD_FORMAT_ISSUE);
    expect(hints).toHaveLength(1);
    expect(r.issues[0]!.message).toBe(OLD_FORMAT_ISSUE);
    expect(r.issues.length).toBeGreaterThan(1);
    expect(OLD_FORMAT_ISSUE).toBe('document is in the format before @ugas/spec 1.0.0-draft.32 (PascalCase keys): convert it with "npx -p @ugas/spec ugas-migrate <folder>"');
  });

  test('a new-format document with a schema error has no hint', () => {
    const r = loadGame([{ path: 'new.yaml', text: 'kind: GameplayEffect\nname: E\ndurationPolicy: Sometimes\n' }]);
    expect(r.issues.length).toBeGreaterThan(0);
    expect(r.issues.some((i) => i.message === OLD_FORMAT_ISSUE)).toBe(false);
  });

  test('a save with Version and no version says how to convert it', () => {
    for (const check of [checkSnapshot, checkWorldSave] as ((d: unknown) => void)[]) {
      const e = thrown(() => check({ Version: 1 }));
      expect(errorCode(e)).toBe('malformed');
      expect(e.message).toContain('format before @ugas/spec 1.0.0-draft.32');
      expect(e.message).toContain('convertDocument from @ugas/spec/format');
    }
  });
});
