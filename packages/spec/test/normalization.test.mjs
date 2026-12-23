// The normalization corpus (conformance/normalization): longForm gives each case's
// expected document, and expected is its own long form. expected is valid for its type; input
// is valid as written in tier format, and in tier tolerated refused as written and valid once
// formatSpelling has rewritten its tolerated spellings. A refused case stays refused after
// formatSpelling, and has no expected to check.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { formatSpelling, longForm, schemas } from '../build/dist/index.js';

const CORPUS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'conformance', 'normalization');
const read = (name) => JSON.parse(readFileSync(path.join(CORPUS, name), 'utf8'));
const ajv = new Ajv({ strict: false, allErrors: true });
const checkCase = ajv.compile(read('format.schema.json'));
const validators = {};
const validator = (type) => (validators[type] ??= ajv.compile(schemas[type]));
const ids = read('manifest.json').cases;
// The forms of format.schema.json that are tolerated spellings; a case is tier tolerated
// exactly when it uses one of them.
const TOLERATED_FORMS = new Set([
  'id', 'start-value-spelling', 'op', 'lower-case-operation', 'attributes-mapping',
  'set-entry-set', 'set-entry-initial', 'tag-entry-name', 'duration-group', 'period-seconds',
]);

test('the corpus lists cases of both tiers', () => {
  const tiers = new Set(ids.map((id) => read(`${id}.json`).tier));
  assert.deepEqual([...tiers].sort(), ['format', 'tolerated']);
});

for (const id of ids) {
  test(`normalization ${id}`, () => {
    const c = read(`${id}.json`);
    assert.ok(checkCase(c), JSON.stringify(checkCase.errors));
    assert.equal(c.id, id);
    assert.equal(c.tier === 'tolerated', c.forms.some((f) => TOLERATED_FORMS.has(f)), `tier ${c.tier} vs forms ${c.forms}`);
    if (c.tier === 'tolerated') {
      assert.equal(validator(c.type)(c.input), false, 'input with a tolerated spelling is refused as written');
      const spelled = formatSpelling(c.input, c.type).document;
      if (c.refused) {
        assert.equal(validator(c.type)(spelled), false, 'a refused input stays refused after formatSpelling');
        return;
      }
      assert.ok(validator(c.type)(spelled), `input after formatSpelling: ${JSON.stringify(validators[c.type].errors)}`);
    } else {
      assert.ok(validator(c.type)(c.input), `input: ${JSON.stringify(validators[c.type].errors)}`);
    }
    assert.ok(validator(c.type)(c.expected), `expected: ${JSON.stringify(validators[c.type].errors)}`);
    const before = structuredClone(c.input);
    assert.deepEqual(longForm(c.input, c.type), c.expected);
    assert.deepEqual(c.input, before, 'input not mutated');
    assert.deepEqual(longForm(c.expected, c.type), c.expected, 'expected is a fixed point');
  });
}
