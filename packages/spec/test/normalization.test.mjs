// The normalization corpus (conformance/normalization): longForm gives each case's
// expected document, and expected is its own long form. Both are valid for their type.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { longForm, schemas } from '../build/dist/index.js';

const CORPUS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'conformance', 'normalization');
const read = (name) => JSON.parse(readFileSync(path.join(CORPUS, name), 'utf8'));
const ajv = new Ajv({ strict: false, allErrors: true });
const checkCase = ajv.compile(read('format.schema.json'));
const validators = {};
const validator = (type) => (validators[type] ??= ajv.compile(schemas[type]));
const ids = read('manifest.json').cases;

test('the corpus lists cases of both tiers', () => {
  const tiers = new Set(ids.map((id) => read(`${id}.json`).tier));
  assert.deepEqual([...tiers].sort(), ['format', 'tolerated']);
});

for (const id of ids) {
  test(`normalization ${id}`, () => {
    const c = read(`${id}.json`);
    assert.ok(checkCase(c), JSON.stringify(checkCase.errors));
    assert.equal(c.id, id);
    assert.ok(validator(c.type)(c.input), `input: ${JSON.stringify(validators[c.type].errors)}`);
    assert.ok(validator(c.type)(c.expected), `expected: ${JSON.stringify(validators[c.type].errors)}`);
    const before = structuredClone(c.input);
    assert.deepEqual(longForm(c.input, c.type), c.expected);
    assert.deepEqual(c.input, before, 'input not mutated');
    assert.deepEqual(longForm(c.expected, c.type), c.expected, 'expected is a fixed point');
  });
}
