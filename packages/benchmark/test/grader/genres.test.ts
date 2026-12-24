// The plan's first risk: Ajv over the npm `bundle` validates documents whose `$schema`
// carries `v1.0.0-draft.37`. The genre packs shipped in @ugas/spec are the widest
// valid corpus at hand, so each pack must be clean under the schema and references stages.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseAllDocuments } from 'yaml';
import { fileUrl, genres, VERSION } from '@ugas/spec';
import { gradeReferences, gradeSchema, type LoadedDocument } from '../../src/grader/index.ts';

function load(path: string): LoadedDocument[] {
  const docs = parseAllDocuments(readFileSync(fileUrl(path), 'utf8'));
  const list = Array.isArray(docs) ? docs : [docs];
  expect(list.flatMap((d) => d.errors), path).toEqual([]);
  const values = list.map((d) => d.toJS() as Record<string, unknown> | null).filter((d) => d !== null);
  return values.map((document, i) => ({ label: values.length === 1 ? path : `${path}#${i + 1}`, document }));
}

describe('genre packs shipped in @ugas/spec', () => {
  const packs = genres();

  it('lists packs', () => {
    expect(packs.length).toBeGreaterThan(0);
  });

  for (const pack of packs) {
    it(`${pack.id} passes schema and references`, () => {
      const paths = [...new Set(pack.entities.map((e) => e.path))].sort();
      const documents = paths.flatMap(load);
      expect(documents.length).toBeGreaterThan(0);
      expect(gradeSchema(documents, `v${VERSION}`)).toEqual([]);
      expect(gradeReferences(documents)).toEqual([]);
    });
  }
});
