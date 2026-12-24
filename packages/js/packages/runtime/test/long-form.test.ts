// longForm (§4.6, §7.6, §9.4.2, §18.2): a short form written out is the same document to the runtime.
import { readFileSync } from 'node:fs';
import { fileUrl, files } from '@ugas/spec';
import { parse, stringify } from 'yaml';
import { describe, expect, test } from 'vitest';
import { createWorld, loadGame, longForm, normalizeEffect, validateEntity, type Entity, type Game } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

const V = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';
const sf = (value: number) => ({ type: 'ScalableFloat', value });
const freeze = <T>(v: T): T => {
  if (typeof v === 'object' && v !== null) {
    for (const x of Object.values(v)) freeze(x);
    Object.freeze(v);
  }
  return v;
};

describe('each short form expands', () => {
  test('gameplay_controller (§4.6): string entries, mixed lists, no owner actor added', () => {
    const doc = freeze({
      $schema: `${V}/gameplay_controller.json`, name: 'GC', attributeSets: ['Vitals', { name: 'Move' }],
      abilities: ['GA_A', { abilityClass: 'GA_B', level: 2 }], startupEffects: ['GE_A', { effectClass: 'GE_B' }],
    });
    const out = longForm(doc);
    expect(out).toEqual({
      $schema: `${V}/gameplay_controller.json`, name: 'GC', attributeSets: [{ name: 'Vitals' }, { name: 'Move' }],
      abilities: [{ abilityClass: 'GA_A' }, { abilityClass: 'GA_B', level: 2 }], startupEffects: [{ effectClass: 'GE_A' }, { effectClass: 'GE_B' }],
    });
    expect(Object.keys(out)).toEqual(['$schema', 'name', 'attributeSets', 'abilities', 'startupEffects']);
    expect(longForm({ name: 'GC', ownerActor: { Class: 'X' } }, 'gameplay_controller').ownerActor).toEqual({ Class: 'X' });
  });

  test('scene placements (§18.2)', () => {
    const doc = { $schema: `${V}/scene.json`, name: 'S', placements: [{ controller: 'GC', startupEffects: ['GE_A', { effectClass: 'GE_B', level: 2 }] }, { controller: 'GC' }] };
    expect(longForm(doc)).toEqual({ ...doc, placements: [{ controller: 'GC', startupEffects: [{ effectClass: 'GE_A' }, { effectClass: 'GE_B', level: 2 }] }, { controller: 'GC' }] });
  });

  test('gameplay_tag registry (§7.6)', () => {
    expect(longForm({ $schema: `${V}/gameplay_tag.json`, tags: ['A.B', { tag: 'C', description: 'd' }] }).tags).toEqual([{ tag: 'A.B' }, { tag: 'C', description: 'd' }]);
  });

  test('gameplay_effect number magnitudes (§9.4.2): Modifiers[].magnitude, Duration, area.radius; not Period', () => {
    const doc = {
      name: 'GE', durationPolicy: 'HasDuration', duration: 4, period: { period: 1 }, grantedAbilities: ['GA_X'],
      area: { shape: 'Sphere', radius: 3 }, modifiers: [{ attribute: 'H', operation: 'Add', magnitude: 1 }, { attribute: 'H', operation: 'Add', magnitude: sf(2) }],
    };
    expect(longForm(doc, 'gameplay_effect')).toEqual({
      ...doc, duration: sf(4), area: { shape: 'Sphere', radius: sf(3) },
      modifiers: [{ attribute: 'H', operation: 'Add', magnitude: sf(1) }, { attribute: 'H', operation: 'Add', magnitude: sf(2) }],
    });
  });
});

describe('what is not a short form is untouched', () => {
  const cases: [string, Entity, string?][] = [
    ['an ability', { $schema: `${V}/gameplay_ability.json`, name: 'GA', grantedAbilities: ['x'], duration: 3 }],
    ['a curve', { $schema: `${V}/curve.json`, name: 'C', points: [[0, 1]] }],
    ['a snapshot-like object', { tags: ['A'], startupEffects: ['GE'], duration: 2 }],
    ['an unknown $schema', { $schema: 'https://x/other.json', tags: ['A'], duration: 2 }],
    ['the type argument over $schema', { $schema: `${V}/gameplay_tag.json`, tags: ['A'] }, 'curve'],
  ];
  for (const [what, doc, type] of cases) test(what, () => expect(longForm(freeze(doc), type)).toEqual(doc));

  test('the type argument picks the rules', () => {
    expect(longForm({ $schema: `${V}/curve.json`, tags: ['A'] }, 'gameplay_tag').tags).toEqual([{ tag: 'A' }]);
  });
});

describe('copy, idempotence, odd content', () => {
  const docs: [Entity, string][] = [
    [{ name: 'GC', attributeSets: ['A'], startupEffects: ['E'] }, 'gameplay_controller'],
    [{ name: 'GE', duration: 2, modifiers: [{ magnitude: 1 }] }, 'gameplay_effect'],
    [{ placements: [{ startupEffects: ['E'] }] }, 'scene'],
    [{ tags: ['A'] }, 'gameplay_tag'],
  ];
  test('returns a new document, input unchanged, and is idempotent', () => {
    for (const [d, t] of docs) {
      const before = structuredClone(d);
      const once = longForm(freeze(d), t);
      expect(d).toEqual(before);
      expect(once).not.toBe(d);
      expect(longForm(once, t)).toEqual(once);
    }
  });

  test('a deep copy even with no change', () => {
    const d = { $schema: `${V}/curve.json`, points: [[0, 1]] };
    const out = longForm(d);
    expect(out.points).not.toBe(d.points);
  });

  test('odd content does not throw and is copied as it is', () => {
    const odd: [unknown, string][] = [
      [{ attributeSets: 'A', abilities: [null, 3, true, ['x']], startupEffects: {} }, 'gameplay_controller'],
      [{ duration: true, area: 'x', modifiers: 'm' }, 'gameplay_effect'],
      [{ duration: null, area: { radius: '3' }, modifiers: [null, 2, { magnitude: false }] }, 'gameplay_effect'],
      [{ placements: [null, 'p', { startupEffects: 'E' }] }, 'scene'],
      [{ placements: 'p' }, 'scene'],
      [{ tags: [null, 1] }, 'gameplay_tag'],
    ];
    for (const [d, t] of odd) {
      const out = longForm(d as Entity, t) as Record<string, unknown>;
      for (const [k, v] of Object.entries(d as object)) expect(out[k]).toEqual(v);
    }
    for (const v of [null, 3, 'x', [1, 2], undefined]) expect(longForm(v as unknown as Entity, 'gameplay_controller')).toEqual(v);
  });
});

describe('the spec corpus', () => {
  const valid = files({ kind: 'conformance' }).filter((r) => r.path.startsWith('conformance/valid/'));
  const read = (path: string) => parse(readFileSync(fileUrl(path), 'utf8'), { version: '1.1' }) as Entity;

  test('the corpus is there', () => expect(valid.length).toBeGreaterThan(0));
  for (const r of valid) {
    test(`the long form of ${r.path} is still valid`, () => {
      const out = longForm(read(r.path));
      expect(validateEntity(out), JSON.stringify(validateEntity.errors)).toBe(true);
    });
  }

  test('the four short-form files have no short form left', () => {
    const doc = (name: string) => longForm(read(`conformance/valid/${name}`)) as Record<string, any>;
    const noString = (list: unknown[]) => expect(list.some((e) => typeof e === 'string')).toBe(false);
    const c = doc('controller_short_forms.yaml');
    noString(c.attributeSets); noString(c.abilities); noString(c.startupEffects);
    expect(c.ownerActor).toBeUndefined();
    const e = doc('effect_number_magnitudes.yaml');
    expect(typeof e.duration).toBe('object');
    for (const m of e.modifiers) expect(typeof m.magnitude).toBe('object');
    noString(doc('tag_registry_short_forms.yaml').tags);
    for (const p of doc('scene_placement_short_forms.yaml').placements) noString(p.startupEffects);
  });
});

describe('the runtime reads the long form as the short form', () => {
  test('normalizeEffect of a number-magnitude effect', () => {
    const effects = [
      { name: 'GE_A', durationPolicy: 'HasDuration', duration: 4, modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: 1 }] },
      { name: 'GE_B', durationPolicy: 'Instant', area: { shape: 'Sphere', radius: 2.5 }, modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -3 }] },
      { name: 'GE_C', durationPolicy: 'Infinite', period: { period: 1 }, modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: 0.5 }] },
    ];
    for (const e of effects) expect(normalizeEffect(longForm(e, 'gameplay_effect'))).toEqual(normalizeEffect(e));
  });

  test('a game written with short forms plays as its longForm, through loadGame', () => {
    const doc = (type: string, body: string) => `$schema: ${V}/${type}.json\n${body}`;
    const text = [
      doc('gameplay_tag', 'tags:\n  - State.Slimy\n'),
      doc('gameplay_effect', 'name: GE_Regen\ndurationPolicy: HasDuration\nduration: 4\nmodifiers:\n  - attribute: Health\n    operation: Add\n    magnitude: 1\n'),
      doc('gameplay_effect', 'name: GE_Armor\ndurationPolicy: Infinite\nmodifiers:\n  - attribute: Armor\n    operation: Add\n    magnitude: 2\n'),
      doc('gameplay_controller', [
        'name: Slime',
        'attributeSets:', '  - VitalStatsSet', '  - name: CombatStatsSet\n    attributes:\n      - name: Armor\n        baseValue: 3',
        'abilities:', '  - FireballAbility', '  - abilityClass: FireballAbility\n    level: 2\n    inputId: Fire',
        'startupEffects:', '  - GE_Regen', '  - effectClass: GE_Armor\n    level: 1',
        'ownedTags:\n  - State.Slimy', '',
      ].join('\n')),
      doc('scene', 'name: Meadow\nplacements:\n  - controller: Slime\n    instanceId: slime-1\n    startupEffects:\n      - GE_Regen\n      - effectClass: GE_Armor\n        level: 2\n'),
    ].join('---\n');
    const short = loadGame([...arenaFiles(), { path: 'slime.yaml', text }]);
    expect(short.issues).toEqual([]);

    // Every entity re-written as its long form, file by file, and loaded again.
    const byPath = new Map<string, Entity[]>();
    for (const { path, entity } of short.game.entities) byPath.set(path, [...(byPath.get(path) ?? []), longForm(entity)]);
    const longFiles = [...byPath].map(([path, ents]) => ({ path, text: ents.map((e) => stringify(e)).join('---\n') }));
    expect(longFiles.find((f) => f.path === 'slime.yaml')!.text).toContain('value: 4');
    const long = loadGame(longFiles);
    expect(long.issues).toEqual([]);

    const play = (game: Game) => {
      const w = createWorld(game, 'Meadow');
      const at0 = JSON.parse(JSON.stringify(w.getSnapshot()));
      w.advance(5);
      return JSON.parse(JSON.stringify({ at0, at5: w.getSnapshot(), save: w.save() }));
    };
    const a = play(short.game);
    expect(play(long.game)).toEqual(a);
    expect(a.at0.instances[0].attributes.Armor).toBe(3 + 2 + 2);
  });
});

test('an object that is not plain data (a YAML timestamp) is copied, not emptied', () => {
  const when = new Date(0);
  const out = longForm({ $schema: 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json', name: 'E', metadata: { When: when } });
  expect(out.metadata.When).toBeInstanceOf(Date);
  expect(out.metadata.When).toEqual(when);
  expect(out.metadata.When).not.toBe(when);
});

