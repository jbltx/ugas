// A driver's own bundled skills and plugins: part of the driver, listed per exact driver version in a
// tracked, reviewed file. Exact strings only, for the version and every name: no prefix or pattern.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './workdir.ts';

export const BUILTINS_FORMAT = 'ugas-driver-builtins/1';
/** The tracked file, repository-relative: what a message tells the reader to extend. */
export const BUILTINS_FILE = 'drivers/claude-code.builtins.json';
export const BUILTINS_FLAG = '--driver-builtins';

export interface BuiltinsEntry { skills: string[]; plugins: string[] }
export interface DriverBuiltins { file: string; sha256: string; versions: Map<string, BuiltinsEntry> }

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function names(v: unknown, where: string): string[] {
  if (!Array.isArray(v)) throw new Error(`${where} is not a list`);
  for (const n of v) if (typeof n !== 'string' || !NAME.test(n)) throw new Error(`${where} holds ${JSON.stringify(n)}, not a plain name`);
  const sorted = [...v].sort();
  if (sorted.some((n, i) => n !== v[i] || (i > 0 && n === sorted[i - 1]))) throw new Error(`${where} is not sorted and unique`);
  return v as string[];
}

/** Reads and checks a built-ins file; throws on anything but the exact format. `path` defaults to the tracked file. */
export function loadBuiltins(path: string = join(REPO_ROOT, BUILTINS_FILE)): DriverBuiltins {
  const bytes = readFileSync(path);
  const doc = JSON.parse(bytes.toString('utf8')) as unknown;
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) throw new Error(`${path}: not a JSON object`);
  const d = doc as Record<string, unknown>;
  const extra = Object.keys(d).filter((k) => !['format', 'driver', 'versions'].includes(k));
  if (d.format !== BUILTINS_FORMAT || d.driver !== 'claude-code' || extra.length > 0) throw new Error(`${path}: expected format ${BUILTINS_FORMAT} for driver claude-code with keys format, driver, versions`);
  if (typeof d.versions !== 'object' || d.versions === null || Array.isArray(d.versions)) throw new Error(`${path}: versions is not an object`);
  const versions = new Map<string, BuiltinsEntry>();
  for (const [v, e] of Object.entries(d.versions)) {
    if (typeof e !== 'object' || e === null || Array.isArray(e) || Object.keys(e).sort().join() !== 'plugins,skills') throw new Error(`${path}: version ${v} needs exactly skills and plugins`);
    const entry = e as Record<string, unknown>;
    versions.set(v, { skills: names(entry.skills, `${path}: ${v} skills`), plugins: names(entry.plugins, `${path}: ${v} plugins`) });
  }
  return { file: path, sha256: createHash('sha256').update(bytes).digest('hex'), versions };
}

/** The entry for this exact version, or null. */
export function builtinsFor(b: DriverBuiltins | null, version: string | null): BuiltinsEntry | null {
  return b === null || version === null ? null : b.versions.get(version) ?? null;
}

export function noEntryMessage(version: string | null, file: string): string {
  return `claude-code ${version ?? '(version unknown)'} has no entry in ${file}: its bundled skills and plugins count as unexpected; check that version's list (the init message of one run) and add it there`;
}

/**
 * Runner-installed skills whose names a built-in skill of any listed version also uses: refused before any
 * run starts, without starting the driver, so the record can always tell the two apart.
 */
export function collisions(installed: string[], b: DriverBuiltins | null): string[] {
  if (b === null) return [];
  const all = new Set([...b.versions.values()].flatMap((e) => e.skills));
  return installed.filter((s) => all.has(s)).sort();
}
