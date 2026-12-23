// The JS checkReferences must report exactly what scripts/check_example_references.py
// reports — same issues, same order, same text — on the Python test fixtures, the shipped
// examples and every genre pack. Needs python3 with PyYAML (PYTHON overrides the binary).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';
import { checkReferences, formatIssue, formNotes, referenceNotes } from '../build/dist/references.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const captured = JSON.parse(
  execFileSync(process.env.PYTHON || 'python3', [path.join(HERE, 'capture_python.py')], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }),
);

// PyYAML reads YAML 1.1; `yaml` defaults to 1.2. Match the Python loader.
const parse = (file) =>
  file.path.toLowerCase().endsWith('.json')
    ? [JSON.parse(file.text)]
    : parseAllDocuments(file.text, { version: '1.1' }).map((d) => d.toJS());

test('the capture saw every Python fixture', () => {
  assert.ok(captured.fixtures >= 8, `only ${captured.fixtures} fixtures captured`);
});

test('some Python fixture has notes on tolerated spellings', () => {
  assert.ok(captured.cases.some((c) => c.formNotes.length > 0), 'no fixture has a tolerated spelling');
});

// Parity alone would pass if both checkers agreed on a broken set: the shipped examples
// and every genre pack must also resolve.
test('the shipped examples and every genre pack resolve as a set', () => {
  const shipped = captured.cases.filter((c) => !c.name.startsWith('python fixture'));
  assert.ok(shipped.some((c) => c.name.startsWith('genres/')), 'no genre pack captured');
  for (const c of shipped) assert.deepEqual(c.errors, [], c.name);
});

for (const c of captured.cases) {
  test(`parity: ${c.name}`, () => {
    // A key written twice in one mapping: Python refuses the file, and so does `yaml`.
    const refused = c.files.filter((f) => c.refused.includes(f.path));
    for (const f of refused) {
      const errors = parseAllDocuments(f.text, { version: '1.1' }).flatMap((d) => d.errors.map((e) => e.message));
      assert.ok(errors.some((m) => m.startsWith('Map keys must be unique')), `${f.path}: ${errors}`);
    }
    const read = c.files.filter((f) => !c.refused.includes(f.path));
    const entities = read.flatMap((f) => parse(f).map((entity) => ({ path: f.path, entity })));
    const js = checkReferences(entities, { scope: c.scope }).map(formatIssue);
    assert.deepEqual(js, c.errors.filter((e) => !c.refused.includes(e.split(': ')[0])));
    assert.deepEqual(referenceNotes(entities).map(formatIssue), c.notes);
    assert.deepEqual(formNotes(entities).map(formatIssue), c.formNotes);
  });
}
