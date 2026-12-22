// longForm: every short form expanded, schema-driven, without mutating its input.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { parse } from 'yaml';
import { bundle, longForm } from '../build/dist/index.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const validate = new Ajv({ strict: false, allErrors: true }).compile(bundle);
const load = (name) =>
  parse(readFileSync(path.join(REPO, 'conformance', 'valid', name), 'utf8').replaceAll('%%UGAS_VERSION%%', 'v1'));

const SHORT_FORMS = [
  ['controller_short_forms.yaml', 'gameplay_controller'],
  ['effect_number_magnitudes.yaml', 'gameplay_effect'],
  ['scene_placement_short_forms.yaml', 'scene'],
  ['tag_registry_short_forms.yaml', 'gameplay_tag'],
  ['ability_effects_list.yaml', 'gameplay_ability'],
  ['effect_inferred_has_duration.yaml', 'gameplay_effect'],
  ['effect_inferred_instant.yaml', 'gameplay_effect'],
  ['effect_number_period.yaml', 'gameplay_effect'],
  ['kind_short_effect.yaml', 'gameplay_effect'],
  ['kind_short_ability.yaml', 'gameplay_ability'],
  ['kind_short_controller.yaml', 'gameplay_controller'],
];

/** Paths of values that are still a short form: a number magnitude or a string list entry. */
function shortForms(type, doc) {
  const found = [];
  const lists = {
    gameplay_controller: [doc.attributeSets, doc.abilities, doc.startupEffects],
    gameplay_tag: [doc.tags],
    scene: (doc.placements ?? []).map((p) => p.startupEffects),
    gameplay_effect: [],
    gameplay_ability: [doc.effects],
  }[type];
  for (const list of lists) for (const e of list ?? []) if (typeof e === 'string') found.push(e);
  if (type === 'gameplay_effect' && !('durationPolicy' in doc)) found.push('no durationPolicy');
  if (type === 'gameplay_ability' && 'effects' in doc) found.push('effects');
  if (['Effect', 'Ability', 'Controller'].includes(doc.kind)) found.push(`kind=${doc.kind}`);
  JSON.stringify(doc, function (k, v) {
    // A number `period` is a short form at an effect's root only: inside {period: n} it is the long form.
    if ((['magnitude', 'duration'].includes(k) || (k === 'period' && this === doc)) && typeof v === 'number') found.push(`${k}=${v}`);
    return v;
  });
  return found;
}

for (const [file, type] of SHORT_FORMS) {
  test(`longForm expands ${file}: no short form left, still valid, input untouched, idempotent`, () => {
    const doc = load(file);
    const before = structuredClone(doc);
    assert.ok(shortForms(type, doc).length > 0, 'the fixture has short forms');
    const long = longForm(doc, type);
    assert.deepEqual(doc, before, 'input not mutated');
    assert.deepEqual(shortForms(type, long), []);
    assert.ok(validate(long), JSON.stringify(validate.errors));
    assert.deepEqual(longForm(long, type), long, 'idempotent');
  });
}

test('longForm gives the documented objects', () => {
  const gc = longForm({ name: 'GC_X', attributeSets: ['VitalsSet'], abilities: ['GA_Fireball'], startupEffects: ['GE_Regen'] }, 'gameplay_controller');
  assert.deepEqual(gc.attributeSets, [{ name: 'VitalsSet' }]);
  assert.deepEqual(gc.abilities, [{ abilityClass: 'GA_Fireball' }]);
  assert.deepEqual(gc.startupEffects, [{ effectClass: 'GE_Regen' }]);
  const tags = longForm({ tags: ['State.Stunned', { tag: 'State.Burning' }] }, 'gameplay_tag');
  assert.deepEqual(tags.tags, [{ tag: 'State.Stunned' }, { tag: 'State.Burning' }]);
  const ge = longForm({ name: 'GE_X', durationPolicy: 'HasDuration', duration: 3, modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -5 }] }, 'gameplay_effect');
  assert.deepEqual(ge.duration, { type: 'ScalableFloat', value: 3 });
  assert.deepEqual(ge.modifiers[0].magnitude, { type: 'ScalableFloat', value: -5 });
});

test('longForm leaves long-form documents and other numbers and strings alone', () => {
  for (const file of ['ability_basic.yaml', 'attribute_set_basic.yaml', 'effect_instant_damage.yaml', 'controller_config.yaml']) {
    const doc = load(file);
    const type = doc.$schema.match(/schemas\/([a-z_]+)\.json$/)[1];
    assert.deepEqual(longForm(doc, type), doc, file);
  }
});

test('longForm writes the step-three long forms', () => {
  const ga = longForm({ kind: 'Ability', name: 'GA_F', effects: ['GE_A', { effect: 'GE_B', target: 'Target' }, { effect: 'GE_C', target: 'Self' }] });
  assert.deepEqual(ga, {
    kind: 'GameplayAbility',
    name: 'GA_F',
    tasks: [
      { type: 'ApplyEffectToOwner', params: { effectClass: 'GE_A' } },
      { type: 'ApplyEffectToTarget', params: { effectClass: 'GE_B' } },
      { type: 'ApplyEffectToOwner', params: { effectClass: 'GE_C' } },
    ],
  });
  assert.equal(longForm({ name: 'GE', duration: 2 }, 'gameplay_effect').durationPolicy, 'HasDuration');
  assert.equal(longForm({ name: 'GE' }, 'gameplay_effect').durationPolicy, 'Instant');
  assert.equal(longForm({ name: 'GE', durationPolicy: 'Infinite' }, 'gameplay_effect').durationPolicy, 'Infinite');
  assert.deepEqual(longForm({ kind: 'Effect', name: 'GE', duration: 2, period: 0.5 }).period, { period: 0.5 });
  assert.equal(longForm({ kind: 'Controller', name: 'GC', attributeSets: ['S'] }).kind, 'GameplayController');
});

test('longForm leaves effects it cannot read as written, and infers no policy beside a lone period', () => {
  for (const effects of [
    [{ effect: 'GE_A', target: 'Enemy' }],
    ['GE_A', { effect: 'GE_B', target: 'target' }],
    [''],
    [{ target: 'Target' }],
  ]) {
    const ga = longForm({ kind: 'Ability', name: 'GA_F', effects });
    assert.deepEqual(ga.effects, effects);
    assert.equal('tasks' in ga, false);
    // An empty name is the schema's to accept; the others are reported where they were written.
    if (effects[0] !== '') assert.equal(validate(ga), false);
  }
  const ge = longForm({ kind: 'Effect', name: 'GE', period: 1 });
  assert.equal('durationPolicy' in ge, false);
  assert.equal(validate(ge), false);
});

test('longForm takes its type from kind, else $schema, and throws when neither names one', () => {
  const ge = { $schema: 'https://ugas.jbltx.com/v1/schemas/gameplay_effect.json', name: 'GE', duration: 3 };
  assert.deepEqual(longForm(ge), longForm(ge, 'gameplay_effect'));
  assert.throws(() => longForm({ name: 'GE' }), /names no type/);
  assert.throws(() => longForm({ kind: 'Cue', name: 'X' }), /names no type/);
});
