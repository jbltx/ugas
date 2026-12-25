import { existsSync, linkSync, lstatSync, mkdirSync, unlinkSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { canonical, checkFlagPaths, checkOutputs, child, fileTarget, publishOutputs, writeOutputs, type CanonicalPath } from '../src/outputs.ts';

const cp = (p: string): CanonicalPath => canonical(p).path;

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'outputs-')); dirs.push(d); return d; };

function caseInsensitive(dir: string): boolean {
  writeFileSync(join(dir, 'CaseProbe'), '');
  const yes = existsSync(join(dir, 'caseprobe'));
  rmSync(join(dir, 'CaseProbe'));
  return yes;
}

describe('checkOutputs', () => {
  it('refuses names in one directory that differ only by case or Unicode normalisation, on every filesystem', () => {
    const d = tmp();
    expect(() => checkOutputs([{ path: cp(join(d, 'r', 'G01.json')), text: '' }, { path: cp(join(d, 'r', 'g01.json')), text: '' }])).toThrow(/same file/);
    expect(() => checkOutputs([{ path: cp(join(d, 'caf\u00e9.json')), text: '' }, { path: cp(join(d, 'cafe\u0301.json')), text: '' }])).toThrow(/same file/);
    expect(readdirSync(d)).toEqual([]);
  });

  it('refuses an output that is an ancestor of another output or of a required directory', () => {
    const d = tmp();
    expect(() => checkOutputs([{ path: cp(join(d, 'r', 'a.json')), text: '' }, { path: cp(join(d, 'r')), text: '' }])).toThrow(/inside/);
    expect(() => checkOutputs([{ path: cp(join(d, 'r')), text: '' }], [cp(join(d, 'r', 'sub'))])).toThrow(/inside/);
    expect(readdirSync(d)).toEqual([]);
  });

  it('refuses an existing directory and a dangling symlink', () => {
    const d = tmp();
    mkdirSync(join(d, 'dir'));
    symlinkSync(join(d, 'missing'), join(d, 'link'));
    expect(() => checkOutputs([{ path: cp(join(d, 'dir')), text: '' }])).toThrow(/refusing to overwrite/);
    expect(() => checkOutputs([{ path: cp(join(d, 'link')), text: '' }])).toThrow(/dangling symlink/);
  });
});

describe('publishOutputs', () => {
  it('never replaces a dangling symlink, even without the preflight', () => {
    const d = tmp();
    symlinkSync(join(d, 'missing'), join(d, 'link'));
    expect(() => publishOutputs([{ path: cp(join(d, 'link')), text: 'x' }])).toThrow(/dangling symlink/);
    expect(readdirSync(d)).toEqual(['link']);
    expect(existsSync(join(d, 'missing'))).toBe(false);
  });

  it('fails on a destination another writer created after the preflight, leaving its file and nothing else', () => {
    const d = tmp();
    const outputs = [{ path: cp(join(d, 'new', 'a.json')), text: 'mine-a' }, { path: cp(join(d, 'new', 'b.json')), text: 'mine-b' }];
    checkOutputs(outputs);
    mkdirSync(join(d, 'new'));
    writeFileSync(join(d, 'new', 'b.json'), 'theirs');
    expect(() => publishOutputs(outputs)).toThrow(/EEXIST/);
    expect(readdirSync(join(d, 'new'))).toEqual(['b.json']);
    expect(readFileSync(join(d, 'new', 'b.json'), 'utf8')).toBe('theirs');
  });

  it('rolls back every output and created directory when a publication fails midway', () => {
    const d = tmp();
    const outputs = [{ path: cp(join(d, 'x', 'y', 'a.json')), text: 'a' }, { path: cp(join(d, 'x', 'y', 'b.json')), text: 'b' }, { path: cp(join(d, 'x', 'c.json')), text: 'c' }];
    let calls = 0;
    const link = (from: string, to: string) => { calls += 1; if (calls === 3) throw new Error('disk full'); linkSync(from, to); };
    expect(() => writeOutputs(outputs, [], link)).toThrow(/disk full/);
    expect(readdirSync(d)).toEqual([]);
  });

  it('refuses a case alias on a case-insensitive filesystem without replacing it', (ctx) => {
    const d = tmp();
    if (!caseInsensitive(d)) ctx.skip();
    writeFileSync(join(d, 'G01.json'), 'old');
    expect(() => publishOutputs([{ path: cp(join(d, 'g01.json')), text: 'new' }])).toThrow(/EEXIST/);
    expect(readdirSync(d)).toEqual(['G01.json']);
    expect(readFileSync(join(d, 'G01.json'), 'utf8')).toBe('old');
  });

  it('refuses an output equal to a required directory, with no other output', () => {
    const d = tmp();
    expect(() => checkOutputs([{ path: cp(join(d, 'p')), text: '' }], [cp(join(d, 'p'))])).toThrow(/required directory/);
    expect(() => checkFlagPaths(canonical(join(d, 'p')), canonical(join(d, 'P')))).toThrow(/replay directory/);
    expect(readdirSync(d)).toEqual([]);
  });

  it('removes the parents it created when creating a deeper directory fails', () => {
    const d = tmp();
    const path = cp(join(d, 'new', 'x'.repeat(256), 'record.json'));
    expect(() => publishOutputs([{ path, text: 'x' }])).toThrow();
    expect(readdirSync(d)).toEqual([]);
  });

  it('removes the temporary file when linking fails, and reports what rollback could not remove', () => {
    const d = tmp();
    const outputs = [{ path: cp(join(d, 'n', 'a.json')), text: 'a' }, { path: cp(join(d, 'n', 'b.json')), text: 'b' }];
    let calls = 0;
    const link = (from: string, to: string) => { calls += 1; if (calls === 2) throw new Error('disk full'); linkSync(from, to); };
    expect(() => publishOutputs(outputs, { link })).toThrow(/disk full/);
    expect(readdirSync(d)).toEqual([]);
    calls = 0;
    const unlink = (p: string) => { if (p.endsWith('a.json')) throw new Error('EPERM'); unlinkSync(p); };
    expect(() => publishOutputs(outputs, { link, unlink })).toThrow(/disk full; rollback could not remove .*a\.json/);
    expect(readdirSync(join(d, 'n'))).toEqual(['a.json']);
  });
});

describe('canonical', () => {
  it('applies .. after following a symlink, as the filesystem does', () => {
    const d = realpathSync(tmp());
    mkdirSync(join(d, 'real', 'nested'), { recursive: true });
    symlinkSync(join(d, 'real', 'nested'), join(d, 'link'));
    expect(canonical(`${d}/link/../record.json`)).toEqual({ input: `${d}/link/../record.json`, path: join(d, 'real', 'record.json'), kind: 'missing', dirOnly: false });
  });

  it('refuses a dangling symlink in the middle and at the end', () => {
    const d = tmp();
    symlinkSync(join(d, 'missing'), join(d, 'link'));
    expect(() => canonical(join(d, 'link', 'a.json'))).toThrow(/dangling symlink/);
    expect(() => canonical(join(d, 'link'))).toThrow(/dangling symlink/);
  });

  it('refuses a file in the middle', () => {
    const d = tmp();
    writeFileSync(join(d, 'f'), '');
    expect(() => canonical(join(d, 'f', 'a.json'))).toThrow(/not a directory/);
    expect(canonical(join(d, 'f')).kind).toBe('file');
  });

  it('refuses . or .. in the missing tail', () => {
    const d = tmp();
    expect(() => canonical(`${d}/no/../a.json`)).toThrow(/no meaning/);
    expect(() => canonical(`${d}/no/./a.json`)).toThrow(/no meaning/);
  });

  it('resolves a relative path against the given cwd, and appends a missing nested path', () => {
    const d = realpathSync(tmp());
    mkdirSync(join(d, 'sub'));
    expect(canonical('sub', d)).toEqual({ input: 'sub', path: join(d, 'sub'), kind: 'directory', dirOnly: false });
    expect(canonical('../x/y/z.json', join(d, 'sub'))).toEqual({ input: '../x/y/z.json', path: join(d, 'x', 'y', 'z.json'), kind: 'missing', dirOnly: false });
  });

  it('records a trailing separator, . or .., and refuses it for a file; refuses an empty path and a NUL', () => {
    const d = tmp();
    for (const p of [`${d}/new/`, `${d}/new/.`, `${d}/new//`, `${d}/..`]) {
      expect(canonical(p).dirOnly, p).toBe(true);
      expect(() => fileTarget(canonical(p)), p).toThrow(new RegExp(`^${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: a file path`));
      expect(() => checkFlagPaths(canonical(p), undefined), p).toThrow(/a file path/);
    }
    expect(fileTarget(canonical(join(d, 'new')))).toBe(cp(join(d, 'new')));
    expect(() => canonical('')).toThrow(/empty path/);
    expect(() => canonical(`${d}/a\0b`)).toThrow(/NUL/);
  });

  it('appends only one plain file name to a canonical directory', () => {
    const d = cp(tmp());
    expect(child(d, 'a.json')).toBe(join(d, 'a.json'));
    for (const n of ['', '.', '..', 'a/b', 'a\\b', 'a\0b']) expect(() => child(d, n), n).toThrow(/cannot be a file name/);
  });
});

describe('temporary names', () => {
  it('do not grow with the destination name', () => {
    const d = tmp();
    const name = `${'n'.repeat(250)}.json`;
    publishOutputs([{ path: cp(join(d, name)), text: 'x' }]);
    expect(readdirSync(d)).toEqual([name]);
  });
});

describe('native resolution', () => {
  it('lets the filesystem resolve a symlink target that holds another symlink followed by ..', () => {
    const d = realpathSync(tmp());
    mkdirSync(join(d, 'real', 'nested'), { recursive: true });
    mkdirSync(join(d, 'real', 'out'));
    mkdirSync(join(d, 'out'));
    symlinkSync('real/nested', join(d, 'p'));
    symlinkSync('p/../out', join(d, 'alias'));
    const c = canonical('alias/record.json', d);
    expect(c.path).toBe(join(d, 'real', 'out', 'record.json'));
    publishOutputs([{ path: c.path, text: 'x', typed: 'alias/record.json' }], { cwd: d });
    expect(readFileSync(join(d, 'real', 'out', 'record.json'), 'utf8')).toBe('x');
    expect(existsSync(join(d, 'out', 'record.json'))).toBe(false);
  });

  it('rolls back and fails when the path as typed does not reach the published file', () => {
    const d = realpathSync(tmp());
    mkdirSync(join(d, 'a'));
    mkdirSync(join(d, 'b'));
    writeFileSync(join(d, 'b', 'r.json'), 'other');
    const outputs = [{ path: cp(join(d, 'a', 'r.json')), text: 'x', typed: 'b/r.json' }];
    expect(() => publishOutputs(outputs, { cwd: d })).toThrow(/does not reach/);
    expect(readdirSync(join(d, 'a'))).toEqual([]);
    expect(readFileSync(join(d, 'b', 'r.json'), 'utf8')).toBe('other');
  });

  it('checks a required directory as typed too', () => {
    const d = realpathSync(tmp());
    mkdirSync(join(d, 'a'));
    mkdirSync(join(d, 'b'));
    const outputs = [{ path: cp(join(d, 'a', 'r.json')), text: 'x' }];
    expect(() => publishOutputs(outputs, { cwd: d, dirs: [{ path: cp(join(d, 'a')), typed: 'b' }] })).toThrow(/does not reach/);
    expect(readdirSync(join(d, 'a'))).toEqual([]);
  });
});

describe('rollback errors', () => {
  it('lists a published file whose metadata cannot be read as left behind', () => {
    const d = realpathSync(tmp());
    const outputs = [{ path: cp(join(d, 'a.json')), text: 'a' }, { path: cp(join(d, 'b.json')), text: 'b' }];
    let calls = 0;
    const link = (from: string, to: string) => { calls += 1; if (calls === 2) throw new Error('disk full'); linkSync(from, to); };
    const lstat = (p: string) => { if (p.endsWith('a.json')) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return lstatSync(p); };
    expect(() => publishOutputs(outputs, { link, lstat })).toThrow(/disk full; rollback could not remove .*a\.json/);
  });

  it('refuses a non-directory that appears where a directory was to be created', () => {
    const d = realpathSync(tmp());
    const mkdir = (p: string) => { writeFileSync(p, ''); throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' }); };
    expect(() => publishOutputs([{ path: cp(join(d, 'n', 'a.json')), text: 'a' }], { mkdir })).toThrow(/not a directory/);
  });
});
