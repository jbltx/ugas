// The spec's normalization corpus (conformance/normalization/): each case's `input` loads, through
// loadGame, to its `expected` long form. A `tolerated` case is schema-invalid as written: loadGame rewrites
// it (formatSpelling) with at least one note; a `format` case gives no such note.
import { readFileSync } from 'node:fs';
import { fileUrl, files } from '@ugas/spec';
import { describe, expect, test } from 'vitest';
import {
  loadGame, longDurationPolicy, longEntry, longMagnitude, longPeriod, normalizeAbility, normalizeEffect, type Entity,
} from '../src/index.ts';

interface Case { id: string; title: string; type: string; tier: 'format' | 'tolerated'; input: Entity; expected?: Entity; refused?: boolean }

const cases: Case[] = files({ kind: 'normalization-conformance' })
  .map((r) => JSON.parse(readFileSync(fileUrl(r.path), 'utf8')) as Case)
  .sort((a, b) => a.id.localeCompare(b.id));

/** The case's input as one document: a `$schema` for its type when it names neither `kind` nor `$schema`. */
function load(c: Case): { entity: Entity | undefined; issues: string[]; notes: string[] } {
  const added = c.input.kind === undefined && c.input.$schema === undefined;
  const doc = added ? { $schema: `https://ugas.jbltx.com/v1.0.0-draft.37/schemas/${c.type}.json`, ...c.input } : c.input;
  const loaded = loadGame([{ path: `${c.id}.json`, text: JSON.stringify(doc, null, 2) }]);
  const issues = loaded.issues.map((i) => i.message);
  const notes = loaded.notes.map((n) => n.message).filter((m) => m.includes('tolerated spelling'));
  const entity = loaded.game.entities[0]?.entity;
  if (entity && added) {
    const { $schema: _, ...rest } = entity;
    return { entity: rest, issues, notes };
  }
  return { entity, issues, notes };
}

test('the corpus is in the installed @ugas/spec', () => {
  expect(cases.length).toBeGreaterThanOrEqual(60);
});

describe('loadGame stores the long form', () => {
  test.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const { entity, issues } = load(c);
    // A refused case (both spellings written) stays schema-invalid after formatSpelling.
    if (c.refused) return void expect(issues.length).toBeGreaterThan(0);
    // A schema issue drops the document; reference issues (an undefined attribute, ...) do not.
    expect(entity, issues.join('\n')).toEqual(c.expected);
  });
});

describe('a tolerated spelling gives a note, the format none', () => {
  test.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    if (c.refused) return;
    const { notes } = load(c);
    if (c.tier === 'tolerated') expect(notes.length).toBeGreaterThan(0);
    else expect(notes).toEqual([]);
  });
});

describe('the long-form helpers agree with expected on the fields they cover', () => {
  const effects = cases.filter((c) => c.type === 'gameplay_effect' && c.tier === 'format' && !c.refused);
  test.each(effects.map((c) => [c.id, c] as const))('%s effect', (_id, c) => {
    const { input: i } = c;
    const e = c.expected!;
    expect(longDurationPolicy(i)).toEqual(e.durationPolicy);
    if (i.duration !== undefined) expect(longMagnitude(i.duration)).toEqual(e.duration);
    if (i.period !== undefined) expect(longPeriod(i.period)).toEqual(e.period);
    // longMagnitude covers a number; a `Set.Attribute` inside an object magnitude is longForm's.
    (i.modifiers ?? []).forEach((m: Entity, k: number) => {
      if (typeof m.magnitude === 'number') expect(longMagnitude(m.magnitude)).toEqual(e.modifiers[k].magnitude);
    });
  });
  const controllers = cases.filter((c) => c.type === 'gameplay_controller' && c.tier === 'format' && !c.refused);
  test.each(controllers.map((c) => [c.id, c] as const))('%s controller', (_id, c) => {
    const keys = { attributeSets: 'name', abilities: 'abilityClass', startupEffects: 'effectClass' } as const;
    for (const [field, key] of Object.entries(keys)) {
      if (!Array.isArray(c.input[field])) continue;
      // longEntry covers a string entry; an object entry's inside is longForm's.
      c.input[field].forEach((x: unknown, k: number) => {
        if (typeof x === 'string') expect(longEntry(x, key)).toEqual(c.expected![field][k]);
      });
    }
  });
  const abilities = cases.filter((c) => c.type === 'gameplay_ability' && !c.refused);
  // normalizeAbility reads a long-form document (a root `id` or `description` is refused there), so
  // it is given what loadGame stored; its `effects` short form must give the tasks `expected` writes.
  test.each(abilities.map((c) => [c.id, c] as const))('%s ability definition', (_id, c) => {
    expect(normalizeAbility(load(c).entity)).toEqual(normalizeAbility(c.expected));
  });
  const allEffects = cases.filter((c) => c.type === 'gameplay_effect' && !c.refused);
  test.each(allEffects.map((c) => [c.id, c] as const))('%s effect definition', (_id, c) => {
    expect(normalizeEffect(load(c).entity)).toEqual(normalizeEffect(c.expected));
  });
});
