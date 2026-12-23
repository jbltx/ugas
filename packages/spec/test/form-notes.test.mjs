// formNotes: one note per tolerated spelling, none for the forms the format teaches, and
// ugas-migrate prints them without changing its exit code.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { formatIssue, formNotes } from '../build/dist/index.js';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(PKG, 'build', 'dist', 'format', 'cli.js');
const CORPUS = path.join(PKG, '..', '..', 'conformance', 'normalization');
const tail = "is a tolerated spelling; the format's";

test('each tolerated spelling gets its note, in the words of the Python checker', () => {
  const entities = [
    { path: 'a.yaml', entity: { kind: 'AttributeSet', id: 'Vitals', attributes: { Health: { default: 1 }, Mana: { base: 1 } } } },
    { path: 'b.yaml', entity: { kind: 'AttributeSet', name: 'Stats', attributes: [{ name: 'Stamina', initial: 1 }] } },
    { path: 'c.yaml', entity: { kind: 'GameplayController', name: 'GC_Hero', attributeSets: ['Movement', { set: 'Vitals', initial: { Health: 1 } }] } },
    { path: 'd.yaml', entity: { kind: 'TagRegistry', tags: ['State.Alive', { name: 'State.Stunned' }] } },
    {
      path: 'e.yaml',
      entity: {
        kind: 'GameplayEffect', name: 'GE_Burn', duration: { policy: 'HasDuration', seconds: 5 }, period: { seconds: 1 },
        modifiers: [{ attribute: 'Health', operation: 'multiply', magnitude: 2 }, { attribute: 'Health', op: 'Add', magnitude: 2 }],
      },
    },
  ];
  assert.deepEqual(formNotes(entities).map(formatIssue), [
    `a.yaml: attribute_set Vitals: 'id' ${tail} key is 'name'`,
    `a.yaml: attribute_set Vitals: 'attributes' ${tail} form is a list of attributes, each with its 'name'`,
    `a.yaml: attribute_set Vitals: 'default' at attributes.Health ${tail} key is 'defaultBaseValue'`,
    `a.yaml: attribute_set Vitals: 'base' at attributes.Mana ${tail} key is 'defaultBaseValue'`,
    `b.yaml: attribute_set Stats: 'initial' at attributes[0] ${tail} key is 'defaultBaseValue'`,
    `c.yaml: gameplay_controller GC_Hero: 'set' at attributeSets[1] ${tail} key is 'name'`,
    `c.yaml: gameplay_controller GC_Hero: 'initial' at attributeSets[1] ${tail} key is 'attributes'`,
    `d.yaml: gameplay_tag (unnamed): 'name' at tags[1] ${tail} key is 'tag'`,
    `e.yaml: gameplay_effect GE_Burn: 'duration' ${tail} keys are 'durationPolicy' and 'duration'`,
    `e.yaml: gameplay_effect GE_Burn: 'seconds' at period ${tail} key is 'period'`,
    `e.yaml: gameplay_effect GE_Burn: 'multiply' at modifiers[0].operation ${tail} value is 'Multiply'`,
    `e.yaml: gameplay_effect GE_Burn: 'op' at modifiers[1] ${tail} key is 'operation'`,
  ]);
});

test('the normalization corpus: a note for every tolerated case input, none for a format one or a long form', () => {
  for (const id of JSON.parse(readFileSync(path.join(CORPUS, 'manifest.json'), 'utf8')).cases) {
    const c = JSON.parse(readFileSync(path.join(CORPUS, `${id}.json`), 'utf8'));
    // A refused case is not rewritten, so it gets no note on a tolerated spelling.
    if (c.refused) continue;
    const kind = { attribute_set: 'AttributeSet', gameplay_tag: 'TagRegistry', gameplay_effect: 'GameplayEffect', gameplay_ability: 'GameplayAbility', gameplay_controller: 'GameplayController', scene: 'Scene', curve: 'Curve' }[c.type];
    // The case gives the type beside the document; the notes read it from kind.
    const typed = (doc) => [{ path: id, entity: { ...doc, kind } }];
    const notes = formNotes(typed(c.input));
    if (c.tier === 'tolerated') assert.ok(notes.length > 0, `${id}: no note`);
    else assert.deepEqual(notes, [], id);
    assert.deepEqual(formNotes(typed(c.expected)), [], `${id}: expected`);
  }
});

test('ugas-migrate prints the notes and keeps its exit code', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ugas-form-notes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'burn.yaml');
  writeFileSync(file, 'kind: GameplayEffect\nname: GE_Burn\ndurationPolicy: Instant\nmodifiers:\n  - {attribute: Health, op: add, magnitude: -4}\n');
  const r = spawnSync(process.execPath, [CLI, '--check', file], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(`note ${file}: gameplay_effect GE_Burn: 'op' at modifiers[0] ${tail} key is 'operation'`), r.stdout);
  assert.ok(r.stdout.includes(`note ${file}: gameplay_effect GE_Burn: 'add' at modifiers[0].op ${tail} value is 'Add'`), r.stdout);
});
