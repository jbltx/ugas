// pnpm bench publish <batch-dir>... --out <dir>
// Turns each finished batch folder into one deterministic archive `<out>/<batch>.tar.gz` holding, for
// every run, `<batch>/<task>/<n>/record.json` and `timeline.json` (both rewritten as compact JSON, nothing
// else changed but JSON number forms, normalised by re-serialising: `1.0` becomes `1`, and an integer
// above 2^53 would lose precision) and the `ugas/` folder byte for byte. Never a transcript, never the batch summary.
// A symlink or anything that is not a plain file or folder in what is read refuses the batch.
import { lstatSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { compareStrings } from '../grader/util.ts';
import { ARCHIVE_DIR, isRunNumber, layoutNameProblem, RECORD_FILE } from '../runner/layout.ts';
import { TIMELINE_FILE } from '../timeline.ts';
import { ARCHIVE_SUFFIX, writeArchive, type ArchiveEntry } from './archive.ts';

export class PublishError extends Error {}

function kind(path: string): 'dir' | 'file' | 'other' | 'absent' {
  let st;
  try { st = lstatSync(path); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 'absent'; throw e; }
  return st.isSymbolicLink() ? 'other' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other';
}

const names = (dir: string) => readdirSync(dir).sort(compareStrings);

function plain(path: string, rel: string, want: 'dir' | 'file'): void {
  const k = kind(path);
  if (k !== want) throw new PublishError(`${rel}: ${k === 'other' ? 'a symlink or special file' : k === 'absent' ? 'missing' : `not a ${want === 'dir' ? 'folder' : 'file'}`}; nothing written`);
}

/**
 * Compact JSON of a JSON file, values and key order unchanged, except that re-serialising normalises
 * number forms (`1.0` becomes `1`, `1e3` becomes `1000`) and an integer above 2^53 would lose precision.
 */
function compactJson(path: string, rel: string): Buffer {
  try { return Buffer.from(JSON.stringify(JSON.parse(readFileSync(path, 'utf8')))); } catch (e) {
    throw new PublishError(`${rel}: not a JSON file (${e instanceof Error ? e.message : String(e)}); nothing written`);
  }
}

/** The entries of one batch's archive, and the runs it holds. */
export function batchEntries(dir: string): { batch: string; entries: ArchiveEntry[]; runs: number; skipped: string[] } {
  const batch = basename(resolve(dir));
  const problem = layoutNameProblem(batch);
  if (problem !== null) throw new PublishError(`${dir}: the batch name ${problem}`);
  plain(dir, batch, 'dir');
  const entries: ArchiveEntry[] = [{ path: batch, dir: true }];
  const skipped: string[] = [];
  let runs = 0;
  const walk = (abs: string, rel: string) => {
    entries.push({ path: rel, dir: true });
    for (const n of names(abs)) {
      const k = kind(join(abs, n));
      if (k === 'dir') walk(join(abs, n), `${rel}/${n}`);
      else if (k === 'file') entries.push({ path: `${rel}/${n}`, bytes: readFileSync(join(abs, n)) });
      else throw new PublishError(`${rel}/${n}: a symlink or special file; nothing written`);
    }
  };
  for (const task of names(dir)) {
    if (task.startsWith('.')) continue; // runner scratch
    const taskAbs = join(dir, task);
    const tk = kind(taskAbs);
    if (tk === 'other') throw new PublishError(`${batch}/${task}: a symlink or special file; nothing written`);
    if (tk !== 'dir') continue; // summary.json and other batch files are not published
    let taskRuns = 0;
    for (const n of names(taskAbs)) {
      if (n.startsWith('.')) continue; // snapshots and scratch
      const runAbs = join(taskAbs, n);
      const runRel = `${batch}/${task}/${n}`;
      const rk = kind(runAbs);
      if (rk === 'other') throw new PublishError(`${runRel}: a symlink or special file; nothing written`);
      if (rk !== 'dir' || !isRunNumber(n)) { skipped.push(`${runRel}: not a run folder`); continue; }
      if (kind(join(runAbs, RECORD_FILE)) === 'absent') { skipped.push(`${runRel}: no ${RECORD_FILE} (an interrupted run)`); continue; }
      plain(join(runAbs, RECORD_FILE), `${runRel}/${RECORD_FILE}`, 'file');
      if (taskRuns === 0) entries.push({ path: `${batch}/${task}`, dir: true });
      taskRuns += 1;
      runs += 1;
      entries.push({ path: runRel, dir: true });
      entries.push({ path: `${runRel}/${RECORD_FILE}`, bytes: compactJson(join(runAbs, RECORD_FILE), `${runRel}/${RECORD_FILE}`) });
      const tl = kind(join(runAbs, TIMELINE_FILE));
      if (tl !== 'absent') {
        plain(join(runAbs, TIMELINE_FILE), `${runRel}/${TIMELINE_FILE}`, 'file');
        entries.push({ path: `${runRel}/${TIMELINE_FILE}`, bytes: compactJson(join(runAbs, TIMELINE_FILE), `${runRel}/${TIMELINE_FILE}`) });
      }
      const ar = kind(join(runAbs, ARCHIVE_DIR));
      if (ar !== 'absent') {
        plain(join(runAbs, ARCHIVE_DIR), `${runRel}/${ARCHIVE_DIR}`, 'dir');
        walk(join(runAbs, ARCHIVE_DIR), `${runRel}/${ARCHIVE_DIR}`);
      }
    }
  }
  if (runs === 0) throw new PublishError(`${batch}: holds no run with a ${RECORD_FILE}; nothing written`);
  return { batch, entries, runs, skipped };
}

/** Write each batch's archive into `out`, atomically. Returns lines to print. */
export function publishBatches(dirs: string[], out: string): string[] {
  plain(out, out, 'dir');
  const built = dirs.map((d) => batchEntries(d));
  const seen = new Set<string>();
  for (const b of built) { if (seen.has(b.batch)) throw new PublishError(`batch ${b.batch} given twice; nothing written`); seen.add(b.batch); }
  const lines: string[] = [];
  for (const b of built) {
    const bytes = writeArchive(b.entries);
    const path = join(out, `${b.batch}${ARCHIVE_SUFFIX}`);
    const tmp = join(out, `.${b.batch}.${randomBytes(6).toString('hex')}.tmp`);
    const replaced = kind(path) !== 'absent';
    try { writeFileSync(tmp, bytes, { flag: 'wx' }); renameSync(tmp, path); } finally { rmSync(tmp, { force: true }); }
    lines.push(`${replaced ? 'replaced' : 'wrote'} ${path}: ${b.runs} runs, ${bytes.length} bytes`, ...b.skipped.map((s) => `skipped ${s}`));
  }
  return lines;
}

const USAGE = 'usage: pnpm bench publish <batch-dir>... --out <dir>';

/** The `publish` command: exit status 0 when every archive was written, 2 on a usage error or refusal. */
export function publishCommand(argv: string[]): number {
  const dirs: string[] = [];
  let out: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!;
    if (a === '--out') { const v = argv[++i]; if (v === undefined || v.startsWith('--')) { console.error(`--out needs a value\n${USAGE}`); return 2; } out = v; }
    else if (a.startsWith('--')) { console.error(`unknown argument ${JSON.stringify(a)}\n${USAGE}`); return 2; }
    else dirs.push(a);
  }
  if (out === null || dirs.length === 0) { console.error(USAGE); return 2; }
  try {
    for (const line of publishBatches(dirs, out)) console.log(line);
    return 0;
  } catch (e) {
    console.error(`bench publish: ${e instanceof Error ? e.message : String(e)}`);
    return e instanceof PublishError ? 2 : 1;
  }
}
