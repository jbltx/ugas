// formatSpelling: the tolerated spellings written as the format writes them, and nothing else.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import Ajv from 'ajv';
import { bundle, formatSpelling } from '../build/dist/index.js';

const validate = new Ajv({ strict: false, allErrors: true }).compile(bundle);

test('formatSpelling writes each tolerated spelling as the format does, with a note for each', () => {
  const written = {
    kind: 'Effect', id: 'GE_Burn', duration: { policy: 'HasDuration', seconds: 6 }, period: { seconds: 1 },
    modifiers: [{ attribute: 'Health', op: 'add', magnitude: -4 }, { attribute: 'Health', operation: 'override', magnitude: 1 }],
  };
  const before = structuredClone(written);
  assert.equal(validate(written), false, 'the schema refuses the spellings as written');
  const { document, notes } = formatSpelling(written, undefined, 'ge.yaml');
  assert.deepEqual(written, before, 'input not changed');
  assert.deepEqual(document, {
    kind: 'Effect', name: 'GE_Burn', durationPolicy: 'HasDuration', duration: 6, period: { period: 1 },
    modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -4 }, { attribute: 'Health', operation: 'Override', magnitude: 1 }],
  });
  assert.equal(validate(document), true, JSON.stringify(validate.errors));
  assert.deepEqual(notes.map((n) => n.path), Array(6).fill('ge.yaml'));
  assert.match(notes[0].message, /'id' is a tolerated spelling; the format's key is 'name'$/);
});

test('formatSpelling returns a document with no type unchanged, with no notes', () => {
  const written = { id: 'GE_A', modifiers: [{ attribute: 'H', op: 'add', magnitude: 1 }] };
  assert.deepEqual(formatSpelling(written), { document: written, notes: [] });
});

test('formatSpelling covers the other types and leaves the format short forms as written', () => {
  const set = formatSpelling({ kind: 'AttributeSet', id: 'Vitals', attributes: { Health: { default: 1, max: 'Vitals.MaxHealth' }, MaxHealth: { base: 2 } } });
  assert.deepEqual(set.document, {
    kind: 'AttributeSet', name: 'Vitals',
    attributes: [{ name: 'Health', defaultBaseValue: 1, max: 'Vitals.MaxHealth' }, { name: 'MaxHealth', defaultBaseValue: 2 }],
  });
  const gc = formatSpelling({ kind: 'Controller', name: 'GC', attributeSets: ['Movement', { set: 'Vitals', initial: { Health: 1 } }] });
  assert.deepEqual(gc.document.attributeSets, ['Movement', { name: 'Vitals', attributes: [{ name: 'Health', baseValue: 1 }] }]);
  const reg = formatSpelling({ kind: 'TagRegistry', tags: ['State.Alive', { name: 'State.Stunned' }] });
  assert.deepEqual(reg.document.tags, ['State.Alive', { tag: 'State.Stunned' }]);
  // A number magnitude, a number duration, a group's inferred policy and a number period stay short.
  const ge = formatSpelling({ name: 'GE_A', duration: { seconds: 3 }, period: 1, modifiers: [{ attribute: 'H', operation: 'Add', magnitude: 2 }] }, 'gameplay_effect');
  assert.deepEqual(ge.document, { name: 'GE_A', duration: 3, period: 1, modifiers: [{ attribute: 'H', operation: 'Add', magnitude: 2 }] });
  assert.equal(ge.notes.length, 1, 'a document typed by the caller gets its notes');
  // A document in the format is returned equal, with no note.
  const plain = { kind: 'Effect', name: 'GE_B', duration: 2, modifiers: [{ attribute: 'H', operation: 'Multiply', magnitude: 1.5 }] };
  assert.deepEqual(formatSpelling(plain), { document: plain, notes: [] });
});

test('formatSpelling leaves a place as written where the rewrite would hide an error', () => {
  for (const written of [
    { kind: 'Effect', name: 'A', id: 'B' },
    { kind: 'Effect', name: 'A', modifiers: [{ attribute: 'H', op: 'add', operation: 'Add', magnitude: 1 }] },
    { kind: 'Effect', name: 'A', modifiers: [{ attribute: 'H', op: 'ADD', magnitude: 1 }] },
    { kind: 'Effect', name: 'A', modifiers: [{ attribute: 'H', operation: 'set', magnitude: 1 }] },
    { kind: 'Effect', name: 'A', durationPolicy: 'Infinite', duration: { seconds: 1 } },
    { kind: 'Effect', name: 'A', duration: {} },
    { kind: 'Effect', name: 'A', duration: { policy: 'HasDuration' } },
    { kind: 'Effect', name: 'A', duration: 1, period: { period: 1, seconds: 1 } },
    { kind: 'AttributeSet', name: 'S', attributes: [{ name: 'A', base: 1, initial: 1 }] },
    { kind: 'AttributeSet', name: 'S', attributes: { A: 1 } },
    { kind: 'AttributeSet', name: 'S', attributes: { A: { name: 'A', defaultBaseValue: 1 } } },
    { kind: 'Controller', name: 'GC', attributeSets: [{ name: 'A', set: 'A' }] },
    { kind: 'TagRegistry', tags: [{ tag: 'A.B', name: 'A.B' }] },
  ]) {
    const { document } = formatSpelling(written);
    assert.deepEqual(document, written, JSON.stringify(written));
    assert.equal(validate(document), false, `${JSON.stringify(written)} must still fail`);
  }
});
