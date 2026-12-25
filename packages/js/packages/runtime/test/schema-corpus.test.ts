import { readFileSync } from 'node:fs';
import { fileUrl, files } from '@ugas/spec';
import { parse } from 'yaml';
import { describe, expect, test } from 'vitest';
import { validateEntity } from '../src/index.ts';

const MANIFEST = 'conformance/invalid/expected.json';
const corpus = files({ kind: 'conformance' }).filter((r) => r.path !== MANIFEST);
/** Each invalid fixture's file name maps to the keyword and instance path it must be rejected for. */
const expected = JSON.parse(readFileSync(fileUrl(MANIFEST), 'utf8')) as Record<string, { keyword: string; path: string; tolerated?: boolean }>;

test('the conformance corpus is packaged', () => {
  expect(corpus.filter((r) => r.path.startsWith('conformance/valid/')).length).toBeGreaterThan(0);
  expect(corpus.filter((r) => r.path.startsWith('conformance/invalid/')).length).toBeGreaterThan(0);
});

describe('schema corpus', () => {
  for (const r of corpus) {
    const shouldPass = r.path.startsWith('conformance/valid/');
    test(`${shouldPass ? 'accepts' : 'rejects'} ${r.path}`, () => {
      const entity = parse(readFileSync(fileUrl(r.path), 'utf8'), { version: '1.1' });
      expect(validateEntity(entity), JSON.stringify(validateEntity.errors)).toBe(shouldPass);
      if (shouldPass) return;
      const want = expected[r.path.slice('conformance/invalid/'.length)];
      expect(want, 'listed in expected.json').toBeDefined();
      const got = (validateEntity.errors ?? []).map((e) => ({ keyword: e.keyword, path: e.instancePath.slice(1) }));
      // `tolerated` marks a spelling loadGame rewrites first (formatSpelling); the schema still refuses it.
      expect(got, JSON.stringify(got)).toContainEqual({ keyword: want.keyword, path: want.path });
    });
  }
});
