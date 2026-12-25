import { createHash } from 'node:crypto';
import { CLAUDE_CODE_FOLDERS } from './folders.ts';
import { closeSync, constants, copyFileSync, fstatSync, lstatSync, openSync, readSync, mkdirSync, readdirSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { SkillInfo } from '../result.ts';

const EXCLUDED = new Set(['tests', 'evals', '__pycache__', 'node_modules']);

function excluded(name: string): boolean {
  return name.startsWith('.') || EXCLUDED.has(name);
}

export class SkillError extends Error {
  override name = 'SkillError';
}

/**
 * Every problem that would make the installed skills differ from the source: a symlink or special
 * file anywhere that is copied (top-level entries included), or a skill whose `SKILL.md` is a
 * symlink, not a regular file, or empty. Uses `lstat` throughout, so nothing is followed.
 * A top-level folder with no `SKILL.md` at all is refused too, unless it is never copied: a dot
 * folder or one named `tests`, `evals`, `__pycache__` or `node_modules`. Top-level files are not skills and are skipped.
 */
export function skillProblems(skillsDir: string): string[] {
  const problems: string[] = [];
  for (const e of readdirSync(skillsDir, { withFileTypes: true })) {
    if (excluded(e.name)) continue;
    if (e.isSymbolicLink()) problems.push(`${e.name}: symlink, skills must be real folders`);
    if (!e.isDirectory()) continue;
    const dir = join(skillsDir, e.name);
    let entry;
    try { entry = lstatSync(join(dir, 'SKILL.md')); } catch { problems.push(`${e.name}: no SKILL.md`); continue; }
    if (entry.isSymbolicLink()) problems.push(`${e.name}/SKILL.md: symlink`);
    else if (!entry.isFile()) problems.push(`${e.name}/SKILL.md: not a regular file`);
    else if (entry.size === 0) problems.push(`${e.name}/SKILL.md: empty`);
    const walk = (rel: string) => {
      for (const c of readdirSync(join(dir, rel), { withFileTypes: true })) {
        if (excluded(c.name)) continue;
        const r = rel ? `${rel}/${c.name}` : c.name;
        if (c.isDirectory()) walk(r);
        else if (c.isSymbolicLink()) { if (r !== 'SKILL.md') problems.push(`${e.name}/${r}: symlink`); }
        else if (!c.isFile()) { if (r !== 'SKILL.md') problems.push(`${e.name}/${r}: special file`); }
      }
    };
    walk('');
  }
  return problems.sort();
}

/** The skill folders in `skillsDir`: each holds a regular, non-empty `SKILL.md`. Sorted. Throws `SkillError` on any problem. */
export function listSkills(skillsDir: string): string[] {
  const problems = skillProblems(skillsDir);
  if (problems.length > 0) throw new SkillError(`${skillsDir}: cannot be installed exactly: ${problems.join('; ')}`);
  return readdirSync(skillsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !excluded(e.name))
    .filter((e) => { try { return lstatSync(join(skillsDir, e.name, 'SKILL.md')).isFile(); } catch { return false; } })
    .map((e) => e.name)
    .sort();
}

/** Relative paths of the files that are copied, sorted, with `/` separators. */
function files(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    if (excluded(e.name)) continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...files(dir, rel));
    else if (e.isFile()) out.push(rel);
    else throw new SkillError(`${join(dir, rel)}: not a regular file`);
  }
  return out.sort();
}

/** Largest file a skill may hold. A skill is text and small scripts; anything larger is refused, not read. */
export const MAX_SKILL_FILE = 8 * 1024 * 1024;

/**
 * A regular file's bytes, read without following a symlink and without blocking on a FIFO
 * (`O_NOFOLLOW | O_NONBLOCK`, then `fstat` on the open descriptor). Refuses anything else, and any
 * file over `max` bytes, before reading it.
 */
export function readRegular(path: string, max: number): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new SkillError(`${path}: not a regular file`);
    if (st.size > max) throw new SkillError(`${path}: ${st.size} bytes, more than ${max}`);
    const buf = Buffer.alloc(st.size);
    let done = 0;
    for (let n; done < buf.length && (n = readSync(fd, buf, done, buf.length - done, null)) > 0;) done += n;
    if (done !== st.size || readSync(fd, Buffer.alloc(1), 0, 1, null) !== 0) throw new SkillError(`${path}: changed size while read`);
    return buf;
  } finally {
    closeSync(fd);
  }
}

/** sha256 over each file's relative path and contents, in sorted path order. */
export function hashSkill(dir: string): string {
  const h = createHash('sha256');
  for (const rel of files(dir)) {
    const body = readRegular(join(dir, rel), MAX_SKILL_FILE);
    h.update(`${rel}\0${body.length}\0`);
    h.update(body);
  }
  return h.digest('hex');
}

/**
 * Copy every skill to `<workdir>/<into>/<name>/` (`into`: the driver's `skillsDir`), leaving out tests, evals, caches and dot
 * files. Exact or refused: the source is validated first, and the installed tree is checked after
 * the copy to hold the same file list and hash as the source, and its `SKILL.md`.
 */
export function installSkills(skillsDir: string, workdir: string, into: string = CLAUDE_CODE_FOLDERS.skillsDir): SkillInfo[] {
  const names = listSkills(skillsDir);
  if (names.length === 0) throw new SkillError(`${skillsDir}: holds no skill folder with a SKILL.md`);
  return names.map((name) => {
    const src = join(skillsDir, name);
    const dest = join(workdir, into, name);
    const list = files(src);
    for (const rel of list) {
      mkdirSync(join(dest, rel, '..'), { recursive: true });
      copyFileSync(join(src, rel), join(dest, rel));
    }
    const sha256 = hashSkill(dest);
    if (files(dest).join('\n') !== list.join('\n') || sha256 !== hashSkill(src)) throw new SkillError(`${name}: installed copy differs from the source`);
    if (!lstatSync(join(dest, 'SKILL.md')).isFile()) throw new SkillError(`${name}: installed copy has no SKILL.md`);
    return { name, sha256 };
  });
}

/**
 * sha256 over everything under `dir`, nothing left out: dot files, tests, caches, empty folders,
 * and symlinks by their target. `absent` when `dir` does not exist. Used to prove the installed
 * configuration directory (`.claude` for Claude Code) is unchanged after a run; after the run it hashes the runner's snapshot
 * (see `snapshot.ts`), never the work directory.
 */
export function hashTree(dir: string): string {
  try { lstatSync(dir); } catch { return 'absent'; }
  const h = createHash('sha256');
  const walk = (rel: string) => {
    const abs = rel ? join(dir, rel) : dir;
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) h.update(`l\0${rel}\0${readlinkSync(abs)}\0`);
    else if (st.isDirectory()) {
      h.update(`d\0${rel}\0`);
      for (const name of readdirSync(abs).sort()) walk(rel ? `${rel}/${name}` : name);
    } else if (st.isFile()) {
      // Streamed, so a large file costs time, not memory. Callers pass a tree the runner wrote.
      h.update(`f\0${rel}\0${st.mode & 0o777}\0${st.size}\0`);
      const fd = openSync(abs, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const buf = Buffer.allocUnsafe(64 * 1024);
        for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0;) h.update(buf.subarray(0, n));
      } finally {
        closeSync(fd);
      }
    } else h.update(`o\0${rel}\0`);
  };
  walk('');
  return h.digest('hex');
}
