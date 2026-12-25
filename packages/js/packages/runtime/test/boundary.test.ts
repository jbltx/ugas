import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const forbidden = /^(three|react|react-dom|@react-three\/.*|@types\/three|@types\/react.*)$/;

test('package.json declares no three / react dependency', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies });
  expect(deps.filter((d) => forbidden.test(d))).toEqual([]);
});

test('no file under src imports three / react', () => {
  const files = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.[cm]?[tj]sx?$/.test(f));
  const bad: string[] = [];
  for (const f of files) {
    const text = readFileSync(join(root, 'src', f), 'utf8');
    for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)) {
      const spec = m[1]!;
      const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]!;
      if (forbidden.test(name)) bad.push(`${f}: ${spec}`);
    }
  }
  expect(bad).toEqual([]);
});

test('no file under src uses ambient randomness or wall-clock time', () => {
  const files = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.[cm]?[tj]sx?$/.test(f));
  const banned = /Math\.random|Date\.now|performance\.now|new Date\(/;
  expect(files.filter((f) => banned.test(readFileSync(join(root, 'src', f), 'utf8')))).toEqual([]);
});
