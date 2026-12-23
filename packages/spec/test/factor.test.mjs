// The Multiply factor conversion (`ugas-migrate multiply`): each form a tool converts, the
// decimal arithmetic on the written token, layout kept byte for byte, the version guard and
// its stamp, and the proof against the tree before (--verify).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../build/dist/index.js';
import { compareVersions, convertMultiplyDocument, convertMultiplyText, plusOne, refuseFrom } from '../build/dist/format/index.js';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(PKG, 'build', 'dist', 'format', 'cli.js');
const STEPS = JSON.parse(readFileSync(path.join(PKG, 'src', 'format', 'steps.json'), 'utf8'));
const url = (v, t = 'gameplay_effect') => `https://ugas.jbltx.com/${v}/schemas/${t}.json`;
const OLD = 'v1.0.0-draft.1';
const SINCE = 'v1.0.0-draft.2';
const opts = (o = {}) => ({ format: 'yaml', from: OLD, to: VERSION, since: SINCE, ...o });

test('plusOne is decimal on the written token', () => {
  const cases = [
    ['-0.6', '0.4'],
    ['-0.40', '0.60'],
    ['1.0', '2.0'],
    ['0', '1'],
    ['0.15', '1.15'],
    ['0.1', '1.1'],
    ['5e-1', '1.5'],
    ['+0.5', '1.5'],
    ['-0.25', '0.75'],
    ['2', '3'],
    ['-1.5', '-0.5'],
    ['.5', '1.5'],
    ['1e1', '11'],
  ];
  for (const [a, b] of cases) assert.equal(plusOne(a), b, a);
});

test('compareVersions follows semantic-version order', () => {
  assert.ok(compareVersions('v1.0.0-draft.9', '1.0.0-draft.10') < 0);
  assert.ok(compareVersions('1.0.0-draft.33', 'v1.0.0-draft.33') === 0);
  assert.ok(compareVersions('1.0.0', '1.0.0-draft.40') > 0);
  assert.ok(compareVersions('1.1.0-draft.1', '1.0.0') > 0);
});

const BLOCK = `# an effect, with comments
$schema: ${url(OLD)}
name: GE_Buff

modifiers:
  # first: a number
  - attribute: Damage
    operation: Multiply
    magnitude: -0.6   # -60%
  - attribute: Speed
    operation: Multiply
    channel: Gear
    magnitude:
      type: ScalableFloat
      value: 0.15 # +15%

  - attribute: Armor
    operation: Multiply
    magnitude:
      type: AttributeBased
      backingAttribute: Strength
      coefficient: 0.01  # +1% per point
  - attribute: Armor
    operation: Multiply
    magnitude: {type: AttributeBased, backingAttribute: Strength, postMultiplyAdditive: 0.5}
  - {attribute: Health, operation: Multiply, magnitude: 1.0}
  - attribute: Health
    operation: Add
    magnitude: 0.5
`;

const BLOCK_AFTER = `# an effect, with comments
$schema: ${url(`v${VERSION}`)}
name: GE_Buff

modifiers:
  # first: a number
  - attribute: Damage
    operation: Multiply
    magnitude: 0.4   # -60%
  - attribute: Speed
    operation: Multiply
    channel: Gear
    magnitude:
      type: ScalableFloat
      value: 1.15 # +15%

  - attribute: Armor
    operation: Multiply
    magnitude:
      type: AttributeBased
      backingAttribute: Strength
      coefficient: 0.01  # +1% per point
      postMultiplyAdditive: 1.0
  - attribute: Armor
    operation: Multiply
    magnitude: {type: AttributeBased, backingAttribute: Strength, postMultiplyAdditive: 1.5}
  - {attribute: Health, operation: Multiply, magnitude: 2.0}
  - attribute: Health
    operation: Add
    magnitude: 0.5
`;

test('block and flow YAML: each form converted, comments and blank lines kept, $schema stamped', () => {
  const r = convertMultiplyText(BLOCK, opts());
  assert.deepEqual(r.errors, []);
  assert.equal(r.text, BLOCK_AFTER);
  const [d] = r.documents;
  assert.equal(d.status, 'convert');
  assert.equal(d.stamped, true);
  assert.deepEqual(
    d.sites.map((s) => [s.kind, s.from, s.to, s.effect, s.attribute]),
    [
      ['static', '-0.6', '0.4', 'GE_Buff', 'Damage'],
      ['static', '0.15', '1.15', 'GE_Buff', 'Speed'],
      ['attributeBased', '(absent)', '1.0', 'GE_Buff', 'Armor'],
      ['attributeBased', '0.5', '1.5', 'GE_Buff', 'Armor'],
      ['static', '1.0', '2.0', 'GE_Buff', 'Health'],
    ],
  );
  assert.equal(d.sites[0].comment, '-60%');
  assert.equal(d.sites[0].line, 9);
});

test('a second run changes nothing on stamped documents', () => {
  const once = convertMultiplyText(BLOCK, opts()).text;
  const twice = convertMultiplyText(once, opts());
  assert.equal(twice.changed, false);
  assert.equal(twice.text, once);
  assert.equal(twice.documents[0].status, 'converted');
});

test('JSON: same-line and multi-line objects, the added key quoted', () => {
  const text = `{
  "$schema": "${url(OLD)}",
  "name": "GE_J",
  "modifiers": [
    { "attribute": "A", "operation": "Multiply", "magnitude": 0.25 },
    {
      "attribute": "B",
      "operation": "Multiply",
      "magnitude": {
        "type": "AttributeBased",
        "backingAttribute": "Str"
      }
    },
    { "attribute": "C", "operation": "Multiply", "magnitude": { "type": "ScalableFloat", "value": -0.5 } }
  ]
}
`;
  const r = convertMultiplyText(text, opts({ format: 'json' }));
  const want = text
    .replace(OLD, `v${VERSION}`)
    .replace('"magnitude": 0.25', '"magnitude": 1.25')
    .replace('"backingAttribute": "Str"', '"backingAttribute": "Str",\n        "postMultiplyAdditive": 1.0')
    .replace('"value": -0.5', '"value": 0.5');
  assert.equal(r.text, want);
  JSON.parse(r.text);
});

test('several documents in one file: every document at --from stamped, others left', () => {
  const text = `$schema: ${url(OLD)}
name: A
modifiers:
  - {attribute: X, operation: Multiply, magnitude: 0.5}
---
$schema: ${url(OLD, 'attribute_set')}
name: S
---
$schema: ${url('v0.9.0')}
name: B
modifiers:
  - {attribute: X, operation: Multiply, magnitude: 0.5}
`;
  const r = convertMultiplyText(text, opts());
  assert.deepEqual(
    r.documents.map((d) => [d.status, d.stamped]),
    [
      ['convert', true],
      ['convert', true],
      ['other', false],
    ],
  );
  assert.equal(r.text.split('magnitude: 1.5').length, 2, 'only the first document converted');
  assert.equal(r.text.split(`v${VERSION}`).length, 3);
});

test('forms a person converts are reported and left as they are', () => {
  const text = `$schema: ${url(OLD)}
name: P
modifiers:
  - {attribute: A, operation: Multiply, magnitude: {type: ScalableFloat, curve: C}}
  - {attribute: A, operation: Multiply, magnitude: {type: ScalableFloat, value: 0.5, curve: C}}
  - {attribute: A, operation: Multiply, magnitude: {type: SetByCaller, dataTag: Data.Scale}}
  - {attribute: A, operation: Multiply, magnitude: {type: CustomCalculation, calculatorClass: K}}
  - {attribute: A, operation: Multiply, magnitude: "0.5"}
  - {attribute: A, operation: Multiply, magnitude: &m 0.5}
`;
  const r = convertMultiplyText(text, opts());
  const sites = r.documents[0].sites;
  assert.equal(sites.length, 6);
  assert.ok(sites.every((s) => s.kind === 'person'));
  assert.equal(sites[2].dataTag, 'Data.Scale');
  assert.equal(r.text, text.replace(OLD, `v${VERSION}`), 'only the stamp changes');
});

test('unversioned documents are untouched without the flag, converted with it', () => {
  for (const schema of ['', '$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/gameplay_effect.json\n']) {
    const text = `${schema}name: U\nmodifiers:\n  - {attribute: X, operation: Multiply, magnitude: 0}\n`;
    const r = convertMultiplyText(text, opts());
    assert.equal(r.changed, false);
    assert.equal(r.documents[0].status, 'unversioned');
    const u = convertMultiplyText(text, opts({ unversioned: true }));
    assert.equal(u.text, text.replace('magnitude: 0}', 'magnitude: 1}'));
  }
});

test('old PascalCase spelling is not converted', () => {
  const text = `$schema: ${url(OLD)}\nName: O\nModifiers:\n  - {Attribute: X, Operation: Multiply, Magnitude: 0.5}\n`;
  const r = convertMultiplyText(text, opts());
  assert.equal(r.changed, false);
  assert.equal(r.documents[0].status, 'oldSpelling');
});

test('a build with no released cut converts no versioned document', () => {
  const r = convertMultiplyText(BLOCK, opts({ since: null }));
  assert.equal(r.changed, false);
  assert.equal(r.documents[0].status, 'noCut');
  assert.equal(STEPS.multiplyFactor.since === null || typeof STEPS.multiplyFactor.since === 'string', true);
});

test('object mode gives what text mode gives', () => {
  const r = convertMultiplyDocument({
    modifiers: [
      { operation: 'Multiply', magnitude: -0.6 },
      { operation: 'Multiply', magnitude: { type: 'AttributeBased', backingAttribute: 'S', coefficient: 0.01 } },
      { operation: 'Multiply', magnitude: { type: 'SetByCaller', dataTag: 'T' } },
      { operation: 'Add', magnitude: 0.5 },
    ],
  });
  assert.equal(r.converted, 2);
  assert.equal(r.person.length, 1);
  assert.deepEqual(r.document.modifiers.map((m) => m.magnitude), [0.4, { type: 'AttributeBased', backingAttribute: 'S', coefficient: 0.01, postMultiplyAdditive: 1 }, { type: 'SetByCaller', dataTag: 'T' }, 0.5]);
});

function cli(args, cwd) {
  return spawnSync(process.execPath, [CLI, 'multiply', ...args], { cwd, encoding: 'utf8' });
}

test('cli: --from is required; --check changes nothing; a run converts; --verify reports +0 and +2', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ugas-multiply-'));
  const before = path.join(dir, 'before');
  const work = path.join(dir, 'work');
  for (const root of [before, work]) {
    mkdirSync(path.join(root, 'data'), { recursive: true });
    writeFileSync(path.join(root, 'data', 'a.yaml'), 'name: A\nmodifiers:\n  - {attribute: X, operation: Multiply, magnitude: 0.5}\n');
    writeFileSync(path.join(root, 'data', 'b.json'), '{"name": "B", "modifiers": [{"attribute": "X", "operation": "Multiply", "magnitude": -0.25}]}\n');
  }
  writeFileSync(path.join(work, 'data', 'notes.md'), 'A Multiply of 0.5 is +50%.\n');

  assert.equal(cli(['data'], work).status, 2, '--from is required');
  const check = cli(['--from', OLD, '--unversioned', '--check', 'data'], work);
  assert.equal(check.status, 1);
  assert.match(check.stdout, /would convert +data\/a\.yaml:3 +A X +value 0\.5 -> 1\.5/);
  assert.match(check.stdout, /code +data\/notes\.md:1/);
  assert.match(check.stdout, /2 to convert, 0 need a person/);
  assert.equal(readFileSync(path.join(work, 'data', 'a.yaml'), 'utf8'), readFileSync(path.join(before, 'data', 'a.yaml'), 'utf8'));

  const plain = cli(['--from', OLD, '--check', 'data'], work);
  assert.match(plain.stdout, /unversioned +data\/a\.yaml +1 Multiply modifier\(s\): pass --unversioned/);

  const run = cli(['--from', OLD, '--unversioned', 'data'], work);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /warning +2 unversioned document\(s\) converted/);
  assert.match(readFileSync(path.join(work, 'data', 'b.json'), 'utf8'), /"magnitude": 0\.75/);

  assert.equal(cli(['--verify', before, 'data'], work).status, 2, '--verify needs --from too');
  const ok = cli(['--from', OLD, '--unversioned', '--verify', before, 'data'], work);
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /2 file\(s\) compared: 2 agree, 0 differ/);

  // A missed one (+0) and one converted twice (+2).
  writeFileSync(path.join(work, 'data', 'a.yaml'), readFileSync(path.join(before, 'data', 'a.yaml'), 'utf8'));
  writeFileSync(path.join(work, 'data', 'b.json'), '{"name": "B", "modifiers": [{"attribute": "X", "operation": "Multiply", "magnitude": 1.75}]}\n');
  const bad = cli(['--from', OLD, '--unversioned', '--verify', before, 'data'], work);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /differs +data\/a\.yaml \[document 0\] at \$\.modifiers\[0\]\.magnitude +delta \+0 /);
  assert.match(bad.stdout, /differs +data\/b\.json \[document 0\] at \$\.modifiers\[0\]\.magnitude +delta \+2 /);
});

test('cli: --verify applies the guard of the run: a document it leaves is expected as it was', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ugas-multiply-'));
  const before = path.join(dir, 'before');
  const work = path.join(dir, 'work');
  const other = 'https://ugas.jbltx.com/v0.0.1/schemas/gameplay_effect.json';
  for (const root of [before, work]) {
    mkdirSync(path.join(root, 'data'), { recursive: true });
    writeFileSync(path.join(root, 'data', 'a.yaml'), 'name: A\nmodifiers:\n  - {attribute: X, operation: Multiply, magnitude: 0.5}\n');
    writeFileSync(path.join(root, 'data', 'v.yaml'), `$schema: ${other}\nname: V\nmodifiers:\n  - {attribute: X, operation: Multiply, magnitude: 0.5}\n`);
  }
  // The run converts the unversioned file and leaves the one at another version.
  assert.equal(cli(['--from', OLD, '--unversioned', 'data'], work).status, 0);
  assert.match(readFileSync(path.join(work, 'data', 'a.yaml'), 'utf8'), /magnitude: 1\.5/);
  assert.match(readFileSync(path.join(work, 'data', 'v.yaml'), 'utf8'), /magnitude: 0\.5/);

  const ok = cli(['--from', OLD, '--unversioned', '--verify', before, 'data'], work);
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /2 file\(s\) compared: 2 agree, 0 differ/);

  // Without --unversioned the run would not have converted a.yaml: --verify says so.
  const strict = cli(['--from', OLD, '--verify', before, 'data'], work);
  assert.equal(strict.status, 1, strict.stdout);
  assert.match(strict.stdout, /differs +data\/a\.yaml \[document 0\] at \$\.modifiers\[0\]\.magnitude +delta \+1 /);
});

test('--from at or above the cut is refused', () => {
  assert.match(refuseFrom('v1.0.0-draft.34', '1.0.0-draft.34'), /not before/);
  assert.match(refuseFrom('1.0.0-draft.35', 'v1.0.0-draft.34'), /not before/);
  assert.equal(refuseFrom('v1.0.0-draft.33', '1.0.0-draft.34'), null);
  assert.equal(refuseFrom('v1.0.0-draft.33', null), null);
});

test('cli: --from at or above the released cut is refused', { skip: STEPS.multiplyFactor.since === null && 'the cut is not released yet (steps.json since is null)' }, () => {
  const r = cli(['--from', STEPS.multiplyFactor.since, '--check', '.'], PKG);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /not before/);
});
