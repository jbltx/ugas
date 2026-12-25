// pnpm bench:timeline (--results <dir> | <run dir>...) [--force]
// Derives `timeline.json` in run directories that have a transcript, for runs made before the runner wrote one.
// A run whose record names a driver that does not derive a timeline (codex) is skipped, as the runner
// skips it. Records are read for that alone and never changed. Exit status: 0 when every run named was handled (written, kept or
// without a transcript), 2 on a usage error, 1 when a timeline could not be derived or written.
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readRegular, TIMELINE_FILE } from '../timeline.ts';
import { TRANSCRIPT } from './claude-code.ts';
import { CODEX_DERIVES_TIMELINE } from './codex.ts';
import { isRunNumber, RECORD_FILE } from './layout.ts';
import { localForbidden, secretValues, writeRunTimeline } from './timeline.ts';

const USAGE = 'usage: pnpm bench:timeline (--results <dir> | <run dir>...) [--force]\n  --results is a results root: every <batch>/<task>/<n>/ that holds a record is visited\n  --force replaces a timeline.json that is already there';

const isDir = (p: string) => { try { return lstatSync(p).isDirectory(); } catch { return false; } };
const names = (p: string) => readdirSync(p).filter((n) => !n.startsWith('.')).sort();

/** The run directories under a results root, by position in the runner's layout. */
function runsUnder(root: string): string[] {
  const out: string[] = [];
  for (const batch of names(root)) {
    if (!isDir(join(root, batch))) continue;
    for (const task of names(join(root, batch))) {
      if (!isDir(join(root, batch, task))) continue;
      for (const n of names(join(root, batch, task))) {
        const dir = join(root, batch, task, n);
        if (isRunNumber(n) && isDir(dir) && existsSync(join(dir, RECORD_FILE))) out.push(dir);
      }
    }
  }
  return out;
}

/** Each driver's `derivesTimeline`, by the name its records carry; a driver not named here derives one. */
const DERIVES_TIMELINE: Readonly<Record<string, boolean>> = { codex: CODEX_DERIVES_TIMELINE };

/** The most bytes read from a record, as the site build allows. */
const MAX_RECORD_BYTES = 64 * 1024 * 1024;

/**
 * The driver named by the run's record, or null when there is no readable record or it names none.
 * A record that is a link, a FIFO or other special file, or too large, is not read: the driver is then
 * unknown and the run is handled as before records were consulted.
 */
function recordDriver(dir: string): string | null {
  try {
    const name = (JSON.parse(readRegular(join(dir, RECORD_FILE), MAX_RECORD_BYTES).toString('utf8')) as { run?: { driver?: { name?: unknown } | null } }).run?.driver?.name;
    return typeof name === 'string' ? name : null;
  } catch { return null; }
}

let status = 0;
try {
  const argv = process.argv.slice(2);
  let force = false;
  let results: string | null = null;
  const dirs: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--force') force = true;
    else if (a === '--results') { const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) throw new Error(`--results needs a value\n${USAGE}`); results = v; i += 1; }
    else if (a.startsWith('--')) throw new Error(`unknown argument ${JSON.stringify(a)}\n${USAGE}`);
    else dirs.push(a);
  }
  if ((results === null) === (dirs.length === 0)) throw new Error(USAGE);
  const runs = results !== null ? runsUnder(resolve(results)) : dirs.map((d) => resolve(d));
  if (runs.length === 0) throw new Error('no run directory found');
  const secrets = secretValues();
  let written = 0;
  for (const dir of runs) {
    if (!isDir(dir)) { console.error(`${dir}: not a directory`); status = 1; continue; }
    const driver = recordDriver(dir);
    if (driver !== null && DERIVES_TIMELINE[driver] === false) { console.log(`${dir}: driver ${driver} derives no timeline, skipped`); continue; }
    if (!existsSync(join(dir, TRANSCRIPT))) { console.log(`${dir}: no ${TRANSCRIPT}, no timeline`); continue; }
    if (existsSync(join(dir, TIMELINE_FILE)) && !force) { console.log(`${dir}: ${TIMELINE_FILE} is already there, kept (use --force to replace it)`); continue; }
    // The work directory of a finished run is gone: the transcript's own init message names it.
    const problem = writeRunTimeline(dir, TRANSCRIPT, { workdir: null, forbidden: localForbidden(dir), secrets });
    if (problem === null) { console.log(`${dir}: wrote ${TIMELINE_FILE}`); written += 1; } else { console.error(`${dir}: no timeline: ${problem}`); status = 1; }
  }
  console.log(`${written} of ${runs.length} timelines written`);
} catch (e) {
  console.error(`bench:timeline: ${e instanceof Error ? e.message : String(e)}`);
  status = 2;
}
process.exitCode = status;
