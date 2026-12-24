// The skills an agent gets, pinned: `skills/skills.lock.json` names where they come from (repository,
// tag, commit, path) and the sha256 the runner computes for each skill (`hashSkill`). The runner and
// `pnpm bench:skills` never fetch anything: the operator obtains the directory, the lock proves it.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv } from 'ajv';
import type { SkillInfo, SkillsLockRecord, SkillsSource } from '../result.ts';
import { hashSkill, listSkills, readRegular, SkillError } from './skills.ts';
import { REPO_ROOT } from './workdir.ts';
import { canonical, fileTarget, publishOutputs } from '../outputs.ts';
import { writeAtomic } from './files.ts';

export const SKILLS_LOCK_FILE = join(REPO_ROOT, 'skills', 'skills.lock.json');
export const SKILLS_LOCK_FORMAT = 'ugas-benchmark/skills-lock@1';
const MAX_LOCK = 1024 * 1024;

export interface SkillsLock {
  format: typeof SKILLS_LOCK_FORMAT;
  source: SkillsSource;
  skills: SkillInfo[];
}

/** A lock as read: its content, and the sha256 over that content with a byte order mark removed and LF line endings. */
export interface LoadedSkillsLock { lock: SkillsLock; sha256: string }

const validate = new Ajv({ allErrors: true, strict: true }).compile<SkillsLock>(
  JSON.parse(readFileSync(new URL('../../schemas/skills-lock.schema.json', import.meta.url), 'utf8')),
);

export const normalizeText = (text: string): string => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

/** Parse and check a lock's text. Throws `SkillError` when it does not fit the schema or lists a name twice or out of order. */
export function parseSkillsLock(text: string): LoadedSkillsLock {
  const norm = normalizeText(text);
  let data: unknown;
  try { data = JSON.parse(norm); } catch (e) { throw new SkillError(`skills lock is not JSON: ${(e as Error).message}`); }
  if (!validate(data)) throw new SkillError(`skills lock does not fit its schema: ${(validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message}`).join('; ')}`);
  const names = data.skills.map((s) => s.name);
  if (names.some((n, i) => i > 0 && names[i - 1]! >= n)) throw new SkillError('skills lock: skill names must be unique and sorted');
  return { lock: data, sha256: createHash('sha256').update(norm).digest('hex') };
}

/** Read the lock: a regular file (no symlink, no FIFO), at most 1 MiB. */
export function loadSkillsLock(path = SKILLS_LOCK_FILE): LoadedSkillsLock {
  return parseSkillsLock(readRegular(path, MAX_LOCK).toString('utf8'));
}

/** Every skill in `dir` with the runner's hash, sorted by name. Throws `SkillError` on a directory that cannot be installed exactly. */
export function hashSkills(dir: string): SkillInfo[] {
  return listSkills(dir).map((name) => ({ name, sha256: hashSkill(join(dir, name)) }));
}

/** Each difference between `actual` and the lock: missing, extra, or a different hash. Empty when they match. */
export function compareSkills(actual: SkillInfo[], lock: SkillsLock): string[] {
  const have = new Map(actual.map((s) => [s.name, s.sha256]));
  const want = new Map(lock.skills.map((s) => [s.name, s.sha256]));
  const out: string[] = [];
  for (const [name, sha] of want) {
    const got = have.get(name);
    if (got === undefined) out.push(`${name}: missing`);
    else if (got !== sha) out.push(`${name}: sha256 ${got}, lock has ${sha}`);
  }
  for (const name of have.keys()) if (!want.has(name)) out.push(`${name}: not in the lock`);
  return out.sort();
}

/** `dir` against the lock: the differences, or the reason the directory could not be read. */
export function checkSkillsDir(dir: string, lock: SkillsLock): { skills: SkillInfo[] | null; problems: string[] } {
  let skills: SkillInfo[];
  try { skills = hashSkills(dir); } catch (e) {
    if (e instanceof SkillError || ['ENOENT', 'ENOTDIR', 'EACCES', 'ELOOP'].includes((e as NodeJS.ErrnoException).code ?? '')) return { skills: null, problems: [(e as Error).message] };
    throw e;
  }
  if (skills.length === 0) return { skills, problems: [`${dir}: holds no skill folder with a SKILL.md`] };
  return { skills, problems: compareSkills(skills, lock) };
}

/** The lock for `dir`, as text, from the runner's own hashes. */
export function lockText(dir: string, source: SkillsSource): string {
  const skills = hashSkills(dir);
  if (skills.length === 0) throw new SkillError(`${dir}: holds no skill folder with a SKILL.md`);
  const lock: SkillsLock = { format: SKILLS_LOCK_FORMAT, source, skills };
  const text = `${JSON.stringify(lock, null, 2)}\n`;
  parseSkillsLock(text);
  return text;
}

/** What a run record keeps: the source, the lock's sha256, and whether the installed skills matched. */
export function lockRecord(loaded: LoadedSkillsLock, matches: boolean, unlocked: boolean): SkillsLockRecord {
  return { source: { ...loaded.lock.source }, lock_sha256: loaded.sha256, matches, unlocked };
}

/**
 * Write a lock file. Without `force` it is published by hard link, which fails when any entry exists
 * at `path`, also one another process created after an earlier check. With `force` it replaces the
 * file by an atomic rename. Either way readers see the old file or the whole new one.
 */
export function publishLock(path: string, text: string, force: boolean): void {
  if (force) { writeAtomic(path, text); return; }
  try {
    publishOutputs([{ path: fileTarget(canonical(path)), text }]);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`${path} exists; pass --force to replace it`, { cause: e });
    throw e;
  }
}

/** True when `path` exists in any form (a dangling symlink included). */
export function pathExists(path: string): boolean {
  try { lstatSync(path); return true; } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}
