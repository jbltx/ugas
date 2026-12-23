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
const load = (name, folder = 'valid') =>
  parse(readFileSync(path.join(REPO, 'conformance', folder, name), 'utf8').replaceAll('%%UGAS_VERSION%%', 'v1'));
// A tolerated spelling is refused by the schemas; longForm still reads it.
const loadTolerated = (name) => load(name, 'invalid');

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
  ['effect_root_description.yaml', 'gameplay_effect'],
  ['effect_qualified_attribute.yaml', 'gameplay_effect'],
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
  if ('description' in doc && type !== 'gameplay_tag') found.push('root description');
  if (doc.duration && typeof doc.duration === 'object' && !('type' in doc.duration)) found.push('duration group');
  if (doc.period && typeof doc.period === 'object' && 'seconds' in doc.period) found.push('period seconds');
  JSON.stringify(doc, function (k, v) {
    if (['attribute', 'backingAttribute'].includes(k) && typeof v === 'string' && v.includes('.')) found.push(`${k}=${v}`);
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

test('longForm keeps an ability target at the root and writes no affiliation into its tasks', () => {
  const ga = longForm({ kind: 'Ability', name: 'GA_Mend', target: 'Allied', effects: [{ effect: 'GE_Mend', target: 'Target' }] });
  assert.deepEqual(ga, {
    kind: 'GameplayAbility',
    name: 'GA_Mend',
    target: 'Allied',
    tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'GE_Mend' } }],
  });
  assert.equal(validate(ga), true);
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

test('longForm writes the step-five long forms', () => {
  const ge = (doc) => longForm({ kind: 'Effect', name: 'GE', ...doc });
  assert.deepEqual(ge({ duration: { policy: 'HasDuration', seconds: 5 } }), {
    kind: 'GameplayEffect',
    name: 'GE',
    durationPolicy: 'HasDuration',
    duration: { type: 'ScalableFloat', value: 5 },
  });
  const infinite = ge({ duration: { policy: 'Infinite' }, grantedTags: ['State.Aura'] });
  assert.equal(infinite.durationPolicy, 'Infinite');
  assert.equal('duration' in infinite, false);
  const seconds = ge({ duration: { seconds: 3 } });
  assert.equal(seconds.durationPolicy, 'HasDuration');
  assert.deepEqual(seconds.duration, { type: 'ScalableFloat', value: 3 });
  // Policy Instant with seconds is durationPolicy: Instant beside a duration, as the schema reads it.
  const instant = ge({ duration: { policy: 'Instant', seconds: 2 } });
  assert.equal(instant.durationPolicy, 'Instant');
  assert.deepEqual(instant.duration, { type: 'ScalableFloat', value: 2 });
  assert.deepEqual(ge({ durationPolicy: 'Infinite', period: { seconds: 1, executeOnApplication: true } }).period, { period: 1, executeOnApplication: true });
  assert.deepEqual(ge({ description: 'Burns', metadata: { icon: 'fire' } }).metadata, { icon: 'fire', description: 'Burns' });
  assert.deepEqual(ge({ description: 'Burns' }).metadata, { description: 'Burns' });
  const q = ge({ modifiers: [{ attribute: 'Fugitive.Cash', operation: 'Add', magnitude: { type: 'AttributeBased', backingAttribute: 'Fugitive.Greed' } }] });
  assert.equal(q.modifiers[0].attribute, 'Cash');
  assert.equal(q.modifiers[0].magnitude.backingAttribute, 'Greed');
  const set = longForm({ kind: 'AttributeSet', name: 'Vitals', description: 'Life', attributes: [{ name: 'Health', defaultBaseValue: 1, max: 'Vitals.MaxHealth' }] });
  assert.equal(set.attributes[0].max, 'MaxHealth');
  assert.deepEqual(set.metadata, { description: 'Life' });
  const gc = longForm({ kind: 'Controller', name: 'GC', attributeSets: [{ name: 'Vitals', attributes: [{ name: 'Vitals.Health', baseValue: 5 }] }] });
  assert.equal(gc.attributeSets[0].attributes[0].name, 'Health');
  // A registry's name and description are not short forms: they stay.
  assert.deepEqual(longForm({ kind: 'TagRegistry', name: 'BoardTags', description: 'Pieces', tags: [] }), { kind: 'TagRegistry', name: 'BoardTags', description: 'Pieces', tags: [] });
});

test('longForm leaves an invalid group, both period spellings and a description written twice as written', () => {
  for (const doc of [
    { duration: {} },
    { duration: { policy: 'HasDuration' } },
    { duration: { type: 'Duration', seconds: 4 } },
    { duration: { seconds: 0 } },
    { durationPolicy: 'HasDuration', duration: { policy: 'HasDuration', seconds: 5 } },
  ]) {
    const ge = longForm({ kind: 'Effect', name: 'GE', ...doc });
    if (!('type' in doc.duration)) {
      assert.deepEqual(ge.duration, doc.duration);
      assert.equal(ge.durationPolicy, doc.durationPolicy);
    }
    assert.equal(validate(ge), false, JSON.stringify(doc));
  }
  const both = longForm({ kind: 'Effect', name: 'GE', durationPolicy: 'Infinite', period: { period: 1, seconds: 1 } });
  assert.deepEqual(both.period, { period: 1, seconds: 1 });
  assert.equal(validate(both), false);
  const twice = longForm({ kind: 'Effect', name: 'GE', description: 'A', metadata: { description: 'B' } });
  assert.equal(twice.description, 'A');
  assert.deepEqual(twice.metadata, { description: 'B' });
  assert.equal(validate(twice), false);
  // Two dots stay as written: the reference check reports them.
  const dots = longForm({ kind: 'Effect', name: 'GE', modifiers: [{ attribute: 'A.B.C', operation: 'Add', magnitude: 1 }] });
  assert.equal(dots.modifiers[0].attribute, 'A.B.C');
});

test('longForm writes a root id as name and an attribute value spelling as defaultBaseValue', () => {
  const ge = longForm({ kind: 'Effect', id: 'GE_Heal', modifiers: [] });
  assert.deepEqual(Object.keys(ge), ['kind', 'name', 'durationPolicy', 'modifiers']);
  assert.equal(ge.name, 'GE_Heal');
  for (const kind of ['Ability', 'Controller', 'TagRegistry', 'Curve', 'Scene', 'InputAction', 'InputActionSet', 'InputModifier']) {
    const doc = longForm({ kind, id: 'X' });
    assert.equal(doc.name, 'X', kind);
    assert.equal('id' in doc, false, kind);
  }
  const set = longForm({ kind: 'AttributeSet', id: 'Vitals', attributes: [{ name: 'A', default: 1 }, { name: 'B', base: 2 }, { name: 'C', initial: 3 }, { name: 'D', defaultBaseValue: 4 }] });
  assert.equal(set.name, 'Vitals');
  assert.deepEqual(set.attributes.map((a) => a.defaultBaseValue), [1, 2, 3, 4]);
  assert.ok(set.attributes.every((a) => Object.keys(a).join() === 'name,defaultBaseValue'));
  assert.equal(validate(set), true);
  for (const [name, type] of [['effect_id.yaml', 'gameplay_effect'], ['attribute_set_value_spellings.yaml', 'attribute_set']]) {
    assert.equal(validate(loadTolerated(name)), false, `${name} is refused as written`);
    const once = longForm(loadTolerated(name), type);
    assert.equal(validate(once), true, name);
    assert.deepEqual(longForm(once, type), once, `${name}: expanding twice changes nothing`);
  }
  // A nested entry keeps its own keys: a controller's attribute baseValue, an attribute's id.
  const gc = longForm({ kind: 'Controller', id: 'GC', attributeSets: [{ name: 'S', attributes: [{ name: 'A', baseValue: 1 }] }] });
  assert.deepEqual(gc.attributeSets[0].attributes[0], { name: 'A', baseValue: 1 });
});

test('longForm leaves two spellings of a name or a base value as written', () => {
  const both = longForm({ kind: 'Effect', name: 'A', id: 'B' });
  assert.equal(both.name, 'A');
  assert.equal(both.id, 'B');
  assert.equal(validate(both), false);
  const set = longForm({ kind: 'AttributeSet', name: 'S', attributes: [{ name: 'A', base: 1, initial: 2 }, { name: 'B', defaultBaseValue: 1, default: 1 }] });
  assert.deepEqual(set.attributes, [{ name: 'A', base: 1, initial: 2 }, { name: 'B', defaultBaseValue: 1, default: 1 }]);
  assert.equal(validate(set), false);
  const nested = longForm({ kind: 'AttributeSet', name: 'S', attributes: [{ id: 'A', defaultBaseValue: 1 }] });
  assert.deepEqual(nested.attributes[0], { id: 'A', defaultBaseValue: 1 });
});

test('longForm writes attributes as a mapping as the list, in the order the keys are written', () => {
  const set = longForm({ kind: 'AttributeSet', id: 'Vitals', attributes: { MaxHealth: { default: 100 }, Health: { base: 100, min: 0, max: 'Vitals.MaxHealth' }, Stamina: { initial: 30 } } });
  assert.equal(set.name, 'Vitals');
  assert.deepEqual(set.attributes, [
    { name: 'MaxHealth', defaultBaseValue: 100 },
    { name: 'Health', defaultBaseValue: 100, min: 0, max: 'MaxHealth' },
    { name: 'Stamina', defaultBaseValue: 30 },
  ]);
  assert.equal(validate(set), true);
  assert.deepEqual(longForm(set), set, 'expanding twice changes nothing');
  const fixture = longForm(loadTolerated('attribute_set_attributes_mapping.yaml'), 'attribute_set');
  assert.deepEqual(fixture.attributes.map((a) => a.name), ['Health']);
  assert.equal(validate(fixture), true);
});

test('longForm writes a controller entry set as name and initial as attributes', () => {
  const gc = longForm({ kind: 'Controller', id: 'GC', attributeSets: ['A', { set: 'B', initial: { X: 1, 'B.Y': 2 } }, { name: 'C', initial: { Z: 3 } }, { set: 'D', attributes: [{ name: 'W', baseValue: 4 }] }] });
  assert.deepEqual(gc.attributeSets, [
    { name: 'A' },
    { name: 'B', attributes: [{ name: 'X', baseValue: 1 }, { name: 'Y', baseValue: 2 }] },
    { name: 'C', attributes: [{ name: 'Z', baseValue: 3 }] },
    { name: 'D', attributes: [{ name: 'W', baseValue: 4 }] },
  ]);
  assert.equal(validate(gc), true);
  assert.deepEqual(longForm(gc), gc, 'expanding twice changes nothing');
  const fixture = longForm(loadTolerated('controller_set_initial.yaml'), 'gameplay_controller');
  assert.equal(validate(fixture), true);
  assert.deepEqual(longForm(fixture, 'gameplay_controller'), fixture);
});

test('longForm writes a tag entry name as tag', () => {
  const reg = longForm({ kind: 'TagRegistry', tags: ['A.B', { tag: 'C' }, { name: 'D.E', description: 'x' }] });
  assert.deepEqual(reg.tags, [{ tag: 'A.B' }, { tag: 'C' }, { tag: 'D.E', description: 'x' }]);
  assert.deepEqual(Object.keys(reg.tags[2]), ['tag', 'description']);
  assert.equal(validate(reg), true);
  const fixture = longForm(loadTolerated('tag_registry_name_entries.yaml'), 'gameplay_tag');
  assert.equal(validate(fixture), true);
  assert.deepEqual(longForm(fixture, 'gameplay_tag'), fixture);
});

test('longForm leaves an invalid mapping, entry or tag as written', () => {
  const named = { Health: { name: 'Health', default: 1 } };
  assert.deepEqual(longForm({ kind: 'AttributeSet', name: 'S', attributes: named }).attributes, named);
  assert.deepEqual(longForm({ kind: 'AttributeSet', name: 'S', attributes: { Health: 100 } }).attributes, { Health: 100 });
  const gc = longForm({ kind: 'Controller', name: 'GC', attributeSets: [{ name: 'A', set: 'A' }, { set: 'B', initial: { X: 1 }, attributes: [] }] });
  assert.deepEqual(gc.attributeSets, [{ name: 'A', set: 'A' }, { name: 'B', initial: { X: 1 }, attributes: [] }]);
  assert.equal(validate(gc), false);
  const reg = longForm({ kind: 'TagRegistry', tags: [{ tag: 'A', name: 'A' }] });
  assert.deepEqual(reg.tags, [{ tag: 'A', name: 'A' }]);
  assert.equal(validate(reg), false);
});

test('longForm writes a modifier op as operation and a lower-case operation with its upper-case letter', () => {
  const ge = longForm({
    kind: 'Effect', name: 'GE', durationPolicy: 'Infinite',
    modifiers: [
      { attribute: 'Health', op: 'add', magnitude: 1 },
      { attribute: 'Health', op: 'Multiply', magnitude: 1.5 },
      { attribute: 'Health', operation: 'override', magnitude: 2 },
      { attribute: 'Health', op: 'addPost', magnitude: 3 },
      { attribute: 'Health', operation: 'Add', magnitude: 4 },
    ],
  });
  assert.deepEqual(ge.modifiers.map((m) => [Object.keys(m)[1], m.operation]), [
    ['operation', 'Add'], ['operation', 'Multiply'], ['operation', 'Override'], ['operation', 'AddPost'], ['operation', 'Add'],
  ]);
  assert.equal(validate(ge), true);
  assert.deepEqual(longForm(ge), ge, 'expanding twice changes nothing');
  const fixture = longForm(loadTolerated('effect_modifier_op.yaml'), 'gameplay_effect');
  assert.equal(validate(fixture), true);
  assert.deepEqual(fixture.modifiers.map((m) => m.operation), ['Add']);
  assert.deepEqual(longForm(fixture, 'gameplay_effect'), fixture);
});

test('longForm leaves a modifier with op and operation, or another value, as written', () => {
  const written = [
    { attribute: 'Health', op: 'Add', operation: 'Add', magnitude: 1 },
    { attribute: 'Health', op: 'ADD', magnitude: 1 },
    { attribute: 'Health', op: 'set', magnitude: 1 },
    { attribute: 'Health', operation: 'addpost', magnitude: 1 },
  ];
  const ge = longForm({ kind: 'Effect', name: 'GE', durationPolicy: 'Infinite', modifiers: written });
  assert.deepEqual(ge.modifiers, written.map((m) => ({ ...m, magnitude: { type: 'ScalableFloat', value: 1 } })));
  assert.equal(validate(ge), false);
});
