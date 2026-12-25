import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contains, strictlyContains } from '../src/paths.ts';
import { isInside } from '../src/runner/workdir.ts';
import { findLeaks } from '../src/runner/leak.ts';

const R = '/protected';

describe('contains', () => {
  it.each([
    ['equal paths', R, true],
    ['a child', `${R}/a/b.yaml`, true],
    ['a trailing separator', `${R}/`, true],
    ['a name starting with two dots', `${R}/..reference/secret.yaml`, true],
    ['a name starting with three dots', `${R}/.../x`, true],
    ['a name that is only dots and text', `${R}/..`.concat('x'), true],
    ['a `.` segment', `${R}/./a`, true],
    ['a `..` segment that stays inside', `${R}/a/../b`, true],
    ['a `..` segment that leaves', `${R}/../x`, false],
    ['the parent', `${R}/..`, false],
    ['a sibling with the root as a name prefix', '/protected-other/x', false],
    ['a sibling starting with the root and two dots', '/protected..x', false],
    ['the filesystem root', '/', false],
    ['different case (lexical: case is kept)', '/Protected/x', false],
  ])('%s', (_name, child, inside) => {
    expect(contains(R, child)).toBe(inside);
  });

  it('treats a root with a trailing separator as the same root', () => {
    expect(contains(`${R}/`, `${R}/a`)).toBe(true);
    expect(contains(`${R}/`, '/protected-other')).toBe(false);
  });

  it('resolves an empty relative path against the working directory', () => {
    expect(contains(process.cwd(), '')).toBe(true);
    expect(contains(resolve(process.cwd(), 'sub'), '')).toBe(false);
  });

  it('strictlyContains excludes the root itself', () => {
    expect(strictlyContains(R, R)).toBe(false);
    expect(strictlyContains(R, `${R}${sep}`)).toBe(false);
    expect(strictlyContains(R, `${R}/..a`)).toBe(true);
    expect(strictlyContains(R, `${R}/../a`)).toBe(false);
  });
});

describe('isInside and findLeaks use the shared rule', () => {
  it('reports a read of a protected file whose name starts with two dots', () => {
    const base = mkdtempSync(join(tmpdir(), 'paths-'));
    try {
      const root = join(base, 'protected');
      mkdirSync(join(root, '..reference'), { recursive: true });
      writeFileSync(join(root, '..reference', 'secret.yaml'), 'x');
      const work = join(base, 'work');
      mkdirSync(work);
      const secret = join(root, '..reference', 'secret.yaml');
      expect(isInside(secret, root)).toBe(true);
      expect(isInside(join(base, 'protected-other'), root)).toBe(false);
      expect(findLeaks([secret], work, [root])).toHaveLength(1);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('follows the filesystem case for existing paths', () => {
    const base = mkdtempSync(join(tmpdir(), 'paths-'));
    try {
      const root = join(base, 'protected');
      mkdirSync(root);
      writeFileSync(join(root, 'secret.yaml'), 'x');
      const upper = join(base, 'PROTECTED', 'secret.yaml');
      let caseInsensitive = false;
      try { mkdirSync(join(base, 'PROTECTED')); } catch { caseInsensitive = true; }
      expect(isInside(upper, root)).toBe(caseInsensitive);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
