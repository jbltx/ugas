// Build the static results site from result records. Each record is checked and its page written at
// once into a fresh sibling directory of --out, which is moved into place by rename. A refusal removes
// that directory and leaves --out as it was. Only a bounded summary of each run stays in memory.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, renameSync, rmdirSync, rmSync, writeFileSync, type Stats } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { MAX_DEPTH, readDirBounded, type EntryKind, type TreeEntry } from '../grader/tree.ts';
import { compareStrings } from '../grader/util.ts';
import { canonical } from '../outputs.ts';
import { contains } from '../paths.ts';
import { compactStringify, stableStringify, validateResult, type ResultRecord, type ScenarioResult } from '../result.ts';
import { ARCHIVE_DIR, isRunNumber, layoutNameProblem, RECORD_FILE, SUMMARY_FILE } from '../runner/layout.ts';
import { REPO_ROOT } from '../runner/workdir.ts';
import { MAX_TIMELINE_BYTES, TIMELINE_FILE, timelineProblem, type Timeline } from '../timeline.ts';
import { behaviourChecks, capText, configKey, configRank, flagsOf, gateReasons, groupBy, outcomeOf, siteData, summarise, type GameInfo, type RunEntry, type RunSummary } from './model.ts';
import { briefExcerpt, emptyPage, exampleOf, indexPage, MAX_MATRIX_CELLS, MAX_PAGE_CHECKS, MAX_PAGE_SCENARIOS, MAX_STAGE_FAILURES, runPage, SCRIPT, styleFor, taskPage, type AgentFile, type Layout, type RunDetail, type IndexExample, type PageCaps, type ReplayRef, type TimelineView } from './render.ts';
import { reportOf, type Report } from './report.ts';
import { ArchiveError, ARCHIVE_SUFFIX, extractArchive } from './archive.ts';
import { parseViewerPath, REPLAY_PAGE, replayable, replayLink } from './viewer.ts';

export const MARKER = '.ugas-benchmark-site';
export const MARKER_TEXT = 'Written by pnpm bench:site. This directory is rebuilt as a whole.\n';
/** Largest agent-written file embedded whole; a longer one is cut with a note. Presentation only. */
export const MAX_EMBED_FILE = 64 * 1024;
/** Most bytes of agent files embedded in one run page; later files say so. Presentation only. */
export const MAX_EMBED_RUN = 256 * 1024;
/** Most archived entries listed on one run page; the rest is counted in a note. Presentation only. */
export const MAX_EMBED_FILES = 200;
/**
 * Largest record.json read. A record holds every scenario's whole runtime trace, and the trace grows
 * with the agent's tick and effect periods: the poison-dot reference at a 0.005 s period gives about
 * 6.2 MB. 64 MiB is ten times that, and one parsed record of that size still fits the heap.
 */
export const MAX_RECORD_BYTES = 64 * 1024 * 1024;
/** Largest replay JSON written for one scenario. It is a part of one record, so a record's limit bounds it too. */
export const MAX_REPLAY_BYTES = 64 * 1024 * 1024;
/**
 * Most directory entries read to find records in the whole collection. Run archives are not counted
 * here (see MAX_RUN_ARCHIVE_ENTRIES): a run directory holds a handful of files, a batch adds a summary,
 * so this leaves room for many times MAX_RECORDS runs.
 */
export const MAX_COLLECTION_ENTRIES = 200_000;
/** Most skipped entries named in the build's output; the rest are counted. */
export const MAX_SKIPPED_SHOWN = 20;
/** Longest path shown for one skipped entry, in characters; a batch, task and run name fit well within it. */
export const MAX_SKIPPED_REL = 300;
/** Most records in one site. Each one's bounded summary (RunSummary) stays in memory until the site is written. */
export const MAX_RECORDS = 5_000;
/**
 * Work budget for one run's archive (`<run>/ugas/`), in units: each directory listed, each name a listing
 * returns (whether it is then kept, noted or fails inspection) and each file opened for embedding costs one.
 * When it runs out the walk stops with one note. Presentation only: the archive is agent-written and never
 * refuses the build. The runner archives at most 10,000 entries a run; listing them all costs at most
 * 1 + 10,000 names + 10,000 directory listings, and embedding at most MAX_EMBED_FILES opens, so a
 * runner-made archive is listed whole.
 */
export const MAX_RUN_ARCHIVE_ENTRIES = 25_000;
/** Most notes kept about one run's archive; the rest are counted in one closing note. Presentation only. */
export const MAX_ARCHIVE_NOTES = 20;
/** Longest archive note, in code points; a longer one (a deep path) is cut with a mark. */
export const MAX_ARCHIVE_NOTE_CHARS = 400;
/** Longest reason shown for a timeline that is not valid, in code points. */
export const MAX_TIMELINE_NOTE_CHARS = 200;

/** Every limit of the builder; tests pass small ones. */
export interface SiteLimits {
  recordBytes: number; replayBytes: number; collectionEntries: number; skippedShown: number; records: number;
  runArchiveEntries: number; archiveNotes: number; embedFileBytes: number; embedRunBytes: number; embedFiles: number;
  pageScenarios: number; pageChecks: number; pageFailures: number; matrixCells: number;
  /** Largest timeline.json read (MAX_TIMELINE_BYTES, the most the runner writes); a larger one is not shown. Presentation only. */
  timelineBytes: number;
}
export const LIMITS: SiteLimits = {
  recordBytes: MAX_RECORD_BYTES, replayBytes: MAX_REPLAY_BYTES, collectionEntries: MAX_COLLECTION_ENTRIES, skippedShown: MAX_SKIPPED_SHOWN,
  records: MAX_RECORDS, runArchiveEntries: MAX_RUN_ARCHIVE_ENTRIES, archiveNotes: MAX_ARCHIVE_NOTES,
  embedFileBytes: MAX_EMBED_FILE, embedRunBytes: MAX_EMBED_RUN, embedFiles: MAX_EMBED_FILES,
  pageScenarios: MAX_PAGE_SCENARIOS, pageChecks: MAX_PAGE_CHECKS, pageFailures: MAX_STAGE_FAILURES, matrixCells: MAX_MATRIX_CELLS,
  timelineBytes: MAX_TIMELINE_BYTES,
};
/** Most bytes of a task's task.json or brief.md read; both are short files of this repository. */
const MAX_TASK_FILE_BYTES = 1 << 20;
/** Most entries read in an existing --out to see whether it is empty. */
const MAX_OUT_PROBE_ENTRIES = 1000;
/** Directories of the repository whose tracked files a build must never land in. */
export const TRACKED_DIRS = ['.changeset', '.github', 'drivers', 'python', 'sandbox', 'schemas', 'skills', 'src', 'tasks', 'test'];

export class SiteError extends Error {}

/**
 * The file system calls the builder reads with. Tests replace one to make a given call fail with a given
 * code for a given path, so no test depends on mode bits (which do not stop root).
 */
export interface SiteIo {
  lstat: (path: string) => Stats;
  /** The names in a directory, sorted, or `over` when it holds more than `limit` (see `readDirBounded`). */
  readDir: (path: string, limit: number) => { names: string[]; over: boolean };
  open: (path: string, flags: number) => number;
}
const REAL_IO: SiteIo = { lstat: (p) => lstatSync(p), readDir: readDirBounded, open: (p, f) => openSync(p, f) };
/** The calls in use; `buildSite` sets them from its seams for the length of one build. */
let io: SiteIo = REAL_IO;

/** Test seams: the removal of the old site after publication, and the file system calls the builder reads with. */
export interface PublishSeams { removeBackup?: (path: string) => void; io?: Partial<SiteIo>; /** Parent of the temporary folder published archives are extracted into (default: the OS temp folder). */ tempParent?: string }

/** Error codes that prove a path is absent: ENOENT, and ENOTDIR (a component of the path is not a directory). */
const ABSENT_CODES: ReadonlySet<string> = new Set(['ENOENT', 'ENOTDIR']);

/**
 * The one rule for a failed file system call: `absent` only for a code that proves the path is not there;
 * any other code (EACCES, EPERM, ELOOP, EIO, ENAMETOOLONG, EMFILE, unknown) is a failure the caller must
 * report with the code. An error with no code is not a file system error and is rethrown, as is a SiteError.
 */
export function fsFailure(e: unknown): { absent: boolean; code: string } {
  const code = (e as NodeJS.ErrnoException)?.code;
  if (e instanceof SiteError || typeof code !== 'string') throw e;
  return { absent: ABSENT_CODES.has(code), code };
}

/** What `path` is, without following a symlink: its kind and size, `absent`, or the code of a failure to inspect it. */
type Inspected = { kind: EntryKind; size: number } | { kind: 'absent' } | { kind: 'error'; code: string };
function inspect(path: string): Inspected {
  try {
    const st = io.lstat(path);
    return { kind: st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other', size: st.size };
  } catch (e) {
    const f = fsFailure(e);
    return f.absent ? { kind: 'absent' } : { kind: 'error', code: f.code };
  }
}

export interface BuildOptions {
  results: string; out: string; preview: boolean; viewer: string | null; tasksDir?: string; limits?: Partial<SiteLimits>; seams?: PublishSeams;
  /** Build a site that says no result is published yet when the results root holds nothing at all; without it that is refused. */
  allowEmpty?: boolean;
  /** Keep every run in full detail (charts and replays). Off by default: see `selectDetailed`. */
  fullDetail?: boolean;
  /** Where the complete published archives are (an https URL), linked from the run pages; none when absent. */
  archives?: string | null;
  /** The frame every page is set in; the standalone site's own when absent (`PLAIN_LAYOUT`). */
  layout?: Layout;
}

/** Throws a SiteError unless `input` is an https URL. Returns it. */
export function parseArchivesUrl(input: string): string {
  let u: URL;
  try { u = new URL(input); } catch { throw new SiteError(`--archives ${JSON.stringify(input)}: not a URL`); }
  if (u.protocol !== 'https:') throw new SiteError(`--archives ${JSON.stringify(input)}: must be an https URL`);
  return u.href;
}

/**
 * The runs whose pages keep full detail (charts and replay files): every run that did not pass (a fail, a
 * runner failure, an unsupported run), and for each task its first passing run in the order the task page
 * lists runs (the configurations in leaderboard order, then the run folder). Returns their `rel`s.
 */
export function selectDetailed(runs: RunSummary[], preview: boolean): Set<string> {
  const rank = configRank(siteData(runs, preview));
  const order = [...runs].sort((a, b) => rank.get(a.config_id)! - rank.get(b.config_id)! || compareStrings(a.rel, b.rel));
  const kept = new Set<string>();
  const passed = new Set<string>();
  for (const r of order) {
    if (r.outcome !== 'pass') kept.add(r.rel);
    else if (!passed.has(r.task)) { passed.add(r.task); kept.add(r.rel); }
  }
  return kept;
}

/** Hex digits of the digest a slug carries; a group of inputs whose short slugs collide all get the whole digest. */
const SLUG_DIGEST = 8;
const SLUG_DIGEST_FULL = 64;

/** A name safe as a file name and URL segment: lower case letters, digits and `-`, ending in `digits` hex digits of the input's digest. */
export function slug(s: string, digits: number = SLUG_DIGEST): string {
  const base = s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'x';
  return `${base}-${createHash('sha256').update(s).digest('hex').slice(0, digits)}`;
}

/**
 * Most bytes in one file or directory name the builder creates (generated output names only; a name
 * the runner or the repository made is checked with the layout's own rule, `layoutNameProblem`), extension and any suffix included.
 * Well under the 255-byte name limit of common file systems, so no input can make a name too long.
 */
export const MAX_NAME_BYTES = 200;

/** Whether `name` (one path component, whole) is within MAX_NAME_BYTES, counted in UTF-8 bytes. */
export const nameFits = (name: string) => Buffer.byteLength(name) <= MAX_NAME_BYTES;

/**
 * The one place an output name is chosen: `readable` when `readable + ext` fits MAX_NAME_BYTES,
 * otherwise `hashed()`, a bounded digest form. Returns the name without `ext`.
 */
export function boundedName(readable: string | null, ext: string, hashed: () => string): string {
  if (readable !== null && nameFits(readable + ext)) return readable;
  const h = hashed();
  if (!nameFits(h + ext)) throw new Error(`internal error: the hashed name ${JSON.stringify(h + ext)} is longer than MAX_NAME_BYTES`);
  return h;
}

/** A comparison key under which two names are one file on a case-insensitive or normalising file system. */
export const foldName = (p: string) => p.normalize('NFC').toLowerCase();

/**
 * A slug for each distinct input, no two the same under `foldName`. Depends only on the set of inputs,
 * never on their order: every input whose short slug collides with another's gets the whole digest,
 * repeated until no collision is left. Two inputs with the same whole digest cannot be told apart and throw.
 */
export function slugs(inputs: Iterable<string>): Map<string, string> {
  const all = [...new Set(inputs)].sort(compareStrings);
  const digits = new Map(all.map((s) => [s, SLUG_DIGEST]));
  for (;;) {
    const groups = new Map<string, string[]>();
    for (const s of all) { const k = foldName(slug(s, digits.get(s)!)); const g = groups.get(k); if (g) g.push(s); else groups.set(k, [s]); }
    const clashing = [...groups.values()].filter((g) => g.length > 1).flat();
    if (clashing.length === 0) return new Map(all.map((s) => [s, slug(s, digits.get(s)!)]));
    const stuck = clashing.filter((s) => digits.get(s) === SLUG_DIGEST_FULL);
    if (stuck.length > 0) throw new Error(`internal error: ${stuck.map((s) => JSON.stringify(s)).join(' and ')} map to the same file name`);
    for (const s of clashing) digits.set(s, SLUG_DIGEST_FULL);
  }
}

/**
 * The site's output files, written into the staging directory `root` as they are made. A second file at
 * a path already claimed, compared under `foldName`, is an internal error naming both sources: no two
 * inputs ever share one output file. Only the claimed paths are kept, never the content.
 */
export class SiteFiles {
  /** Files written so far. */
  count = 0;
  readonly root: string;
  /** True for a build that only reads: every file is claimed and counted as in a real build, and none is written. */
  readonly dry: boolean;
  private readonly owner = new Map<string, { path: string; source: string }>();
  constructor(root: string, dry = false) { this.root = root; this.dry = dry; }
  claim(path: string, source: string): void {
    const long = path.split('/').find((c) => !nameFits(c));
    if (long !== undefined) throw new Error(`internal error: ${source} would write ${JSON.stringify(path)}, whose name ${JSON.stringify(long)} is longer than MAX_NAME_BYTES (${MAX_NAME_BYTES})`);
    const k = foldName(path);
    const had = this.owner.get(k);
    if (had !== undefined) throw new Error(`internal error: ${source} and ${had.source} would both write ${had.path === path ? path : `${had.path} and ${path} (one file on a case-insensitive file system)`}`);
    this.owner.set(k, { path, source });
  }
  set(path: string, text: string | Buffer, source: string): void {
    this.claim(path, source);
    this.write(path, text);
  }
  /** Write a file whose path is unique by construction (a replay under its run's own directory) without claiming it. */
  write(path: string, text: string | Buffer): void {
    if (path.split('/').some((c) => !nameFits(c))) throw new Error(`internal error: ${JSON.stringify(path)} has a name longer than MAX_NAME_BYTES`);
    if (this.dry) { this.count += 1; return; }
    const at = join(this.root, ...path.split('/'));
    try {
      mkdirSync(dirname(at), { recursive: true });
      writeFileSync(at, text, { flag: 'wx' });
    } catch (e) { writeRefusal(e, at, 'the old site is unchanged and nothing was written'); }
    this.count += 1;
  }
}

/** Read at most `max` bytes of a regular file without following a symlink at its last component. `size` is the opened file's size. */
function readBounded(path: string, max: number): { bytes: Buffer; size: number } {
  const fd = io.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new SiteError('not a regular file');
    const buf = Buffer.alloc(Math.min(st.size, max));
    let n = 0;
    while (n < buf.length) { const k = readSync(fd, buf, n, buf.length - n, n); if (k === 0) break; n += k; }
    return { bytes: buf.subarray(0, n), size: st.size };
  } finally {
    closeSync(fd);
  }
}

const STRICT = new TextDecoder('utf-8', { fatal: true });
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** Where a run's replay JSON comes from: the record file, read again and required to match `sha256`; `replays` scenarios are written. */
export interface RecordRef { path: string; rel: string; slug: string; sha256: string; replays: number }
/** One run as kept in memory after its page is written: its bounded summary and where its replay JSON comes from. */
export interface Loaded { run: RunSummary; record: RecordRef }
/**
 * The one run the index shows as an example, chosen while the runs are read: of the runs that can be one
 * (`exampleOf`), the first by its folder, whatever order they are read in. Only this one is kept.
 */
export interface ExamplePick { best: IndexExample | null }

/** The path of scenario `i`'s replay JSON in run `runSlug`: unique by construction, under the run's own directory. */
function replayPath(runSlug: string, i: number, name: string): string {
  const stem = `${String(i).padStart(3, '0')}-${slug(name)}`;
  return `replays/${runSlug}/${boundedName(stem, '.json', () => `${String(i).padStart(3, '0')}-x-${slug(name, SLUG_DIGEST_FULL).slice(-SLUG_DIGEST_FULL)}`)}.json`;
}

// What the builder reads beside a record, who wrote it, and whether it may refuse the build:
//
// | Input                                         | Written by          | May refuse the build?                         |
// |-----------------------------------------------|---------------------|-----------------------------------------------|
// | `<batch>/<task>/<n>/` directories             | runner (layout)     | yes: unreadable, over MAX_COLLECTION_ENTRIES  |
// |                                               |                     | or any entry that cannot be inspected         |
// | `<run>/record.json` (with its scenarios)      | runner              | yes: not a file, too large, invalid, gated    |
// | `<batch>/summary.json`                        | runner              | never read                                    |
// | dot names (`.snapshot-*`, scratch)            | runner, agent data  | never read                                    |
// | `<run>/ugas/` archive                         | agent               | never: listed and embedded up to presentation |
// |                                               |                     | limits, the rest named in a note on its page  |
// | `<run>/timeline.json`                         | runner, from the    | never: a missing, unreadable, oversized or    |
// |                                               | agent's transcript  | invalid one is "no timeline for this run" on  |
// |                                               |                     | its page with the reason. It holds no result: |
// |                                               |                     | no outcome, count or number is read from it.  |
// | `tasks/<id>/task.json`, `brief.md`            | repository          | never: a missing, unreadable or bad file is a |
// |                                               |                     | page note with the code. They describe a task |
// |                                               |                     | and hold no result, so no leaderboard entry   |
// |                                               |                     | depends on them.                              |
//
// A runner-owned path is taken as absent only on a code that proves it (`fsFailure`); any other failure
// refuses the build naming the path and the code. "Skipped" is only for an entry positively identified as
// something the layout has no place for. An agent-written path never refuses: a failure is a note with the code.
// | `--viewer` path                               | user                | yes: checked before anything is read          |

/** One entry discovery met where the layout has no place for it, with the reason. */
export interface Skipped { rel: string; why: string }

const compareSkipped = (a: Skipped, b: Skipped) => compareStrings(a.rel, b.rel) || compareStrings(a.why, b.why);

/**
 * The skipped entries as reported: the total count, and the first `keep` by path in code-unit order (then
 * reason), whatever the order they were met in. Holds at most `keep` entries, however many are skipped.
 */
export class SkipReport {
  total = 0;
  readonly shown: Skipped[] = [];
  readonly keep: number;
  constructor(keep: number) { this.keep = keep; }
  add(s: Skipped): void {
    this.total += 1;
    const sh = this.shown;
    if (this.keep <= 0 || (sh.length >= this.keep && compareSkipped(s, sh[sh.length - 1]) >= 0)) return;
    let lo = 0;
    let hi = sh.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (compareSkipped(sh[mid], s) <= 0) lo = mid + 1; else hi = mid; }
    sh.splice(lo, 0, s);
    if (sh.length > this.keep) sh.pop();
  }
}

/**
 * The run directories under `root` (canonical, the results root the runner writes with `--out`), found by
 * position in the runner's layout (`runner/layout.ts`): `<batch>/<task>/<n>/record.json`. Each level is
 * read as what the layout puts there, never by name, so a batch named `ugas` or `record.json` is a batch.
 * - Dot names at any level are runner scratch or snapshots (agent-written content) and are not read.
 * - At the root every directory is a batch; in a batch `summary.json` is the runner's summary and every
 *   other directory is a task; in a task every directory named as a run number (1, 2, ...) is a run.
 * - A run is a directory holding an entry `record.json`; nothing below the run is searched, so the
 *   archive `ugas/` is never taken for runs. A `record.json` that is not a regular file is listed for
 *   `loadRuns` to refuse (a symlink is never followed).
 * - Everything else is skipped and listed with the reason: a file where a directory belongs, a directory
 *   not named as a run number, a batch without tasks, a task without runs, a run without a record (an
 *   interrupted run). Nothing the runner wrote is left out without being counted.
 */
function findRuns(roots: string[], lim: SiteLimits, skipped: SkipReport): Array<{ root: string; rel: string; recordKind: string }> {
  const runs: Array<{ root: string; rel: string; recordKind: string }> = [];
  let seen = 0;
  const batches = new Set<string>();
  for (const root of roots) {
  /** The names in `rel` (relative to root, '' for the root), dot names left out; within the collection limit. */
  const list = (rel: string): string[] => {
    let read;
    // A directory just listed or inspected is read whole or the build refuses, whatever the code: ENOENT here
    // means it went away while the results were read, and what it held cannot be counted.
    try { read = io.readDir(rel ? join(root, rel) : root, lim.collectionEntries - seen); } catch (e) {
      throw new SiteError(`--results: ${join(root, rel)}/ cannot be read (${fsFailure(e).code}); nothing written`);
    }
    if (read.over) throw new SiteError(`--results: more than ${lim.collectionEntries} entries searched for records (limit MAX_COLLECTION_ENTRIES, reached in ${rel || '.'}/); nothing written`);
    seen += read.names.length;
    return read.names.filter((n) => !n.startsWith('.')).sort(compareStrings);
  };
  /** What a listed entry is; refuses when it cannot be inspected. `absent`: it went away after the listing. */
  const kind = (rel: string): EntryKind | 'absent' => {
    const k = inspect(join(root, rel));
    if (k.kind === 'error') throw new SiteError(`--results: ${join(root, rel)} cannot be inspected (${k.code}); nothing written`);
    return k.kind;
  };
  const gone = 'went away while the results were read';
  for (const batch of list('')) {
    const bk = kind(batch);
    // A published archive at the results root is read by the caller, extracted into a root of its own.
    if (bk === 'file' && batch.endsWith(ARCHIVE_SUFFIX)) continue;
    if (bk === 'dir') {
      if (batches.has(batch)) throw new SiteError(`--results: batch ${batch} is given twice (as a folder and an archive, or two archives); nothing written`);
      batches.add(batch);
    }
    if (bk !== 'dir') { skipped.add({ rel: batch, why: bk === 'absent' ? gone : 'not a batch directory' }); continue; }
    let tasks = 0;
    for (const task of list(batch)) {
      const taskRel = `${batch}/${task}`;
      const tk = kind(taskRel);
      if (task === SUMMARY_FILE && tk === 'file') continue;
      if (tk !== 'dir') { skipped.add({ rel: taskRel, why: tk === 'absent' ? gone : 'not a task directory' }); continue; }
      tasks += 1;
      let found = 0;
      for (const n of list(taskRel)) {
        const runRel = `${taskRel}/${n}`;
        if (!isRunNumber(n)) { skipped.add({ rel: runRel, why: 'not a run directory' }); continue; }
        const rk = kind(runRel);
        if (rk !== 'dir') { skipped.add({ rel: runRel, why: rk === 'absent' ? gone : 'not a run directory' }); continue; }
        found += 1;
        const names = list(runRel);
        if (!names.includes(RECORD_FILE)) { skipped.add({ rel: runRel, why: `no ${RECORD_FILE} (an interrupted run)` }); continue; }
        if (runs.length >= lim.records) throw new SiteError(`--results: more than ${lim.records} records (limit MAX_RECORDS, reached at ${runRel}/${RECORD_FILE}); nothing written`);
        const ck = kind(`${runRel}/${RECORD_FILE}`);
        runs.push({ root, rel: runRel, recordKind: ck === 'absent' ? 'missing' : ck });
      }
      if (found === 0) skipped.add({ rel: taskRel, why: 'a task directory without runs' });
    }
    if (tasks === 0) skipped.add({ rel: batch, why: 'a batch directory without tasks' });
  }
  }
  return runs.sort((a, b) => compareStrings(a.rel, b.rel));
}

/** Notes about one archive, at most `max` kept in the order they are made, each cut to MAX_ARCHIVE_NOTE_CHARS. */
class ArchiveNotes {
  private kept: string[] = [];
  private more = 0;
  private readonly max: number;
  constructor(max: number) { this.max = max; }
  add(note: string): void {
    if (this.kept.length >= this.max) { this.more += 1; return; }
    const cps = Array.from(note);
    this.kept.push(cps.length <= MAX_ARCHIVE_NOTE_CHARS ? note : `${cps.slice(0, MAX_ARCHIVE_NOTE_CHARS).join('')} [cut]`);
  }
  /** The kept notes, then one counting the rest, then `last` (the stop note), which is never dropped. */
  list(last: string | null): string[] {
    return [...this.kept, ...(this.more > 0 ? [`and ${this.more} more notes not shown (limit MAX_ARCHIVE_NOTES)`] : []), ...(last === null ? [] : [last])];
  }
}

/**
 * The archived output under `<run>/ugas/`, agent-written and shown for information only: never throws
 * and never refuses. Listed breadth-first by sorted name. Each directory listing is kept whole or the walk
 * stops there (`readDir` reads at most the remaining budget plus one name and then gives up), so what is
 * listed never depends on the order the operating system returns names in.
 *
 * One budget, `lim.runArchiveEntries` units, pays for all work: one per directory listed, one per name a
 * listing returns, failures included; `agentFiles` then pays one per file it opens from what is left.
 * Worst case per run: at most B + 1 directory reads, lstat calls and opens together (B the budget), one
 * listing of at most B + 1 names in memory at once, at most B entries and B queued directories kept, and
 * at most `lim.archiveNotes` + 2 notes of at most MAX_ARCHIVE_NOTE_CHARS code points each. Embedded bytes
 * are bounded apart by MAX_EMBED_FILE and MAX_EMBED_RUN.
 * Each omission is a note: a directory at the runner's depth cap (MAX_DEPTH) that is not empty, an
 * unreadable entry, the budget running out, an archive that is not a directory.
 */
export function listArchive(root: string, rel: string, lim: SiteLimits): { entries: TreeEntry[]; notes: string[]; left: number } {
  const dir = join(root, rel, ARCHIVE_DIR);
  const k = inspect(dir);
  const budget = lim.runArchiveEntries;
  if (k.kind === 'absent') return { entries: [], notes: [], left: budget };
  if (k.kind === 'error') return { entries: [], notes: [`${ARCHIVE_DIR} cannot be read (${k.code}), not shown`], left: budget };
  if (k.kind !== 'dir') return { entries: [], notes: [`${ARCHIVE_DIR} is a ${k.kind === 'symlink' ? 'symlink' : k.kind === 'file' ? 'file' : 'special file'}, not shown`], left: budget };
  const entries: TreeEntry[] = [];
  const notes = new ArchiveNotes(lim.archiveNotes);
  let left = budget;
  let stop: string | null = null;
  const stopped = () => `listing stopped after ${entries.length} entries: the work limit of ${budget} reads was reached (limit MAX_RUN_ARCHIVE_ENTRIES)`;
  /** The sorted names in `d` within the budget, paying for the listing and each name; null when it failed (noted) or the budget ran out (`stop` set). */
  const list = (d: string, onFail: (code: string) => string): string[] | null => {
    if (left < 1) { stop = stopped(); return null; }
    left -= 1;
    let read;
    try { read = io.readDir(d ? join(dir, d) : dir, left); } catch (e) { notes.add(onFail(fsFailure(e).code)); return null; }
    if (read.over || read.names.length > left) { left = 0; stop = stopped(); return null; }
    left -= read.names.length;
    return [...read.names].sort(compareStrings);
  };
  const queue: Array<{ rel: string; depth: number }> = [{ rel: '', depth: 0 }];
  for (let next = 0; next < queue.length && stop === null; next += 1) {
    const { rel: d, depth } = queue[next];
    const names = list(d, (code) => `${d || '.'}/: cannot be read (${code}), not shown`);
    if (names === null) continue;
    for (const name of names) {
      const childRel = d ? `${d}/${name}` : name;
      const c = inspect(join(dir, childRel));
      if (c.kind === 'absent' || c.kind === 'error') { notes.add(`${childRel}: cannot be read (${c.kind === 'error' ? c.code : 'ENOENT'}), not shown`); continue; }
      entries.push({ rel: childRel, kind: c.kind, size: c.size });
      if (c.kind !== 'dir') continue;
      if (depth + 1 < MAX_DEPTH) { queue.push({ rel: childRel, depth: depth + 1 }); continue; }
      // The runner keeps a directory at its depth cap empty; anything in one here is named, not listed.
      if (left < 1) { stop = stopped(); break; }
      left -= 1;
      try {
        if (io.readDir(join(dir, childRel), 0).over) notes.add(`${childRel}/: deeper than ${MAX_DEPTH} levels, not listed`);
      } catch (e) { notes.add(`${childRel}/: deeper than ${MAX_DEPTH} levels and cannot be read (${fsFailure(e).code}), not listed`); }
    }
  }
  return { entries: entries.sort((a, b) => compareStrings(a.rel, b.rel)), notes: notes.list(stop), left };
}

/**
 * Every run under `root` (canonical), validated and checked against the limits, each page written to
 * `files` as its record is read, so that only a RunSummary of each stays in memory. Without `preview`,
 * a record the publishing gate refuses is named and not rendered. Throws a SiteError naming each bad run.
 */
export function loadRuns(root: string | string[], opts: { preview: boolean; viewer: string | null; files: SiteFiles; limits?: Partial<SiteLimits>; skipped?: SkipReport; allowEmpty?: boolean; example?: ExamplePick; calibration?: { count: number }; detail?: { keep: Set<string> | null; archives: string | null }; summaryOnly?: boolean; layout?: Layout }): Loaded[] {
  const lim: SiteLimits = { ...LIMITS, ...opts.limits };
  const bad: string[] = [];
  const refused: string[] = [];
  const out: Loaded[] = [];
  const skipped = opts.skipped ?? new SkipReport(lim.skippedShown);
  const runs = findRuns(typeof root === 'string' ? [root] : root, lim, skipped);
  const runSlugs = slugs(runs.map((x) => x.rel));
  for (const { root: runRoot, rel, recordKind } of runs) {
    const recordRel = `${rel}/${RECORD_FILE}`;
    const path = join(runRoot, recordRel);
    if (recordKind !== 'file') { bad.push(`${recordRel}: not a regular file (a symlink is never followed)`); continue; }
    let read;
    try { read = readBounded(path, lim.recordBytes); } catch (err) {
      bad.push(`${recordRel}: cannot be read (${err instanceof SiteError ? err.message : fsFailure(err).code})`); continue;
    }
    if (read.size > lim.recordBytes) { bad.push(`${recordRel}: ${read.size} bytes, more than ${lim.recordBytes} (limit MAX_RECORD_BYTES)`); continue; }
    let record: unknown;
    try { record = JSON.parse(STRICT.decode(read.bytes)); } catch {
      bad.push(`${recordRel}: not a JSON file (cannot be parsed)`); continue;
    }
    if (!validateResult(record)) {
      bad.push(`${recordRel}: not a valid result record: ${(validateResult.errors ?? []).slice(0, 3).map((x) => `${x.instancePath || '/'} ${x.message}`).join('; ')}`);
      continue;
    }
    const r = record as ResultRecord;
    // A calibration run studies an uncalibrated driver: it is never a result, not even in a preview.
    if (r.run.calibration === true) { if (opts.calibration !== undefined) opts.calibration.count += 1; continue; }
    const why = gateReasons(r);
    if (why.length > 0 && !opts.preview) { refused.push(`${recordRel}: ${why.join(', ')}`); continue; }
    const runSlug = runSlugs.get(rel)!;
    if (opts.summaryOnly === true) { out.push({ run: summarise(rel, runSlug, r), record: { path, rel: recordRel, slug: runSlug, sha256: sha256(read.bytes), replays: 0 } }); continue; }
    const keep = opts.detail?.keep ?? null;
    const full = keep === null || keep.has(rel);
    let replays = 0;
    const refs: ReplayRef[] = [];
    let tooBig: string | null = null;
    r.grade.scenarios.forEach((s, i) => {
      const name = String(s.scenario);
      if (!replayable(s)) { refs.push({ scenario: name, href: null }); return; }
      const jsonPath = replayPath(runSlug, i, name);
      // Checked for every run, kept in full detail or not: the same records are refused either way.
      const size = Buffer.byteLength(replayJson(s));
      if (size > lim.replayBytes && tooBig === null) tooBig = `${recordRel}: scenario ${i} replay JSON is ${size} bytes, more than ${lim.replayBytes} (limit MAX_REPLAY_BYTES)`;
      if (!full) { refs.push({ scenario: name, href: null }); return; }
      replays += 1;
      refs.push({ scenario: name, href: replayLink(opts.viewer, jsonPath, 1) });
    });
    if (tooBig !== null) { bad.push(tooBig); continue; }
    const archive = listArchive(runRoot, rel, lim);
    const files = agentFiles(runRoot, rel, archive.entries, archive.notes, archive.left, lim);
    const timeline: TimelineView = { ...readTimeline(runRoot, rel, lim), finals: files.finals };
    const run = summarise(rel, runSlug, r);
    const entry: RunEntry = { rel, slug: runSlug, record: r, checks: behaviourChecks(r), outcome: outcomeOf(r), config: configKey(r), flags: flagsOf(r) };
    const caps: PageCaps = { scenarios: lim.pageScenarios, checks: lim.pageChecks, failures: lim.pageFailures };
    const detail: RunDetail = { kind: full ? 'full' : 'light', archives: opts.detail?.archives ?? null };
    opts.files.set(`runs/${runSlug}.html`, runPage({ preview: opts.preview, depth: 1, layout: opts.layout }, entry, taskSlug(run.task), files.files, files.filesNote, refs, caps, timeline, detail), `run ${rel}`);
    if (opts.example !== undefined && (opts.example.best === null || compareStrings(rel, opts.example.best.rel) < 0)) opts.example.best = exampleOf(entry, files.files) ?? opts.example.best;
    out.push({ run, record: { path, rel: recordRel, slug: runSlug, sha256: sha256(read.bytes), replays } });
  }
  if (bad.length > 0) throw new SiteError(`not valid result records, nothing written:\n${bad.map((b) => `  ${b}`).join('\n')}`);
  if (refused.length > 0) {
    throw new SiteError(`refused to build a publishable site, nothing written; these records cannot be published (use --preview for a marked preview):\n${refused.map((x) => `  ${x}`).join('\n')}`);
  }
  // With `allowEmpty` a root without any record gives a site that says so. A record that is there and is
  // invalid or gated was refused above all the same, and skipped entries are reported as in any build.
  if (out.length === 0 && opts.allowEmpty !== true) {
    throw new SiteError(`--results holds no run at <batch>/<task>/<n>/${RECORD_FILE}${skipped.total > 0 ? ` (${skipped.total} entries skipped)` : ''}; nothing written (--allow-empty builds a site that says no result is published yet)`);
  }
  return out;
}

/**
 * A run's `timeline.json`, read for its page only: at most `lim.timelineBytes`, never through a symlink,
 * and shown only when it is a valid timeline (`timelineProblem`: the schema, with its own bounds, and the
 * links between events and previews). It never throws and never refuses the build: anything else is a
 * note. No outcome, count or number of the site is taken from it.
 */
export function readTimeline(root: string, rel: string, lim: SiteLimits): { timeline: Timeline | null; note: string | null } {
  const none = (note: string | null) => ({ timeline: null, note });
  const path = join(root, rel, TIMELINE_FILE);
  const k = inspect(path);
  if (k.kind === 'absent') return none(null);
  if (k.kind === 'error') return none(`${TIMELINE_FILE} cannot be read (${k.code}).`);
  if (k.kind !== 'file') return none(`${TIMELINE_FILE} is a ${k.kind === 'symlink' ? 'symlink' : k.kind === 'dir' ? 'directory' : 'special file'}, not shown.`);
  let read;
  try { read = readBounded(path, lim.timelineBytes); } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    return none(`${TIMELINE_FILE} cannot be read (${e instanceof SiteError ? e.message : typeof code === 'string' ? code : 'unknown error'}).`);
  }
  if (read.size > lim.timelineBytes) return none(`${TIMELINE_FILE} is ${read.size} bytes, more than ${lim.timelineBytes} (limit MAX_TIMELINE_BYTES), not shown.`);
  let value: unknown;
  // Any failure to parse (bad UTF-8, bad JSON, nesting too deep for the parser) is the same note.
  try { value = JSON.parse(STRICT.decode(read.bytes)); } catch { return none(`${TIMELINE_FILE} is not UTF-8 JSON text, not shown.`); }
  let problem: string | null;
  try { problem = timelineProblem(value); } catch { problem = 'it could not be checked'; }
  if (problem !== null) return none(`${TIMELINE_FILE} is not a valid timeline, not shown: ${Array.from(problem).slice(0, MAX_TIMELINE_NOTE_CHARS).join('')}`);
  return { timeline: value as Timeline, note: null };
}

/** The archived output of one run, from the listing already taken (no symlink in it is followed), bounded for the page. */
function agentFiles(root: string, rel: string, entries: TreeEntry[], listNotes: string[], budgetLeft: number, lim: SiteLimits): { files: AgentFile[]; filesNote: string | null; finals: Map<string, string> } {
  let left = budgetLeft;
  const base = join(root, rel, ARCHIVE_DIR);
  const mine = entries.filter((e) => e.kind !== 'dir');
  const files: AgentFile[] = [];
  // The digest of each file read whole here, by its path in the work directory: a timeline step that left
  // the same bytes is marked as the final file. No file is read for this alone.
  const finals = new Map<string, string>();
  let used = 0;
  for (const e of mine.slice(0, lim.embedFiles)) {
    const name = e.rel;
    if (e.kind !== 'file') { files.push({ rel: name, text: null, note: `${e.kind === 'symlink' ? 'symlink' : 'special file'}, not shown` }); continue; }
    const room = Math.min(lim.embedFileBytes, lim.embedRunBytes - used);
    if (room <= 0) { files.push({ rel: name, text: null, note: 'not shown: this page already embeds the most it holds' }); continue; }
    // Each open, failed or not, is paid from the archive's work budget (MAX_RUN_ARCHIVE_ENTRIES).
    if (left < 1) { files.push({ rel: name, text: null, note: 'not shown: the work limit for this archive was reached (limit MAX_RUN_ARCHIVE_ENTRIES)' }); continue; }
    left -= 1;
    try {
      const { bytes, size } = readBounded(join(base, e.rel), room);
      let text: string;
      if (size <= room) {
        try { text = STRICT.decode(bytes); } catch { files.push({ rel: name, text: null, note: 'not UTF-8 text, not shown' }); continue; }
        finals.set(`${ARCHIVE_DIR}/${e.rel}`, sha256(bytes));
      } else text = new TextDecoder('utf-8').decode(bytes); // cut mid-file: a split last character shows as a replacement mark
      used += bytes.length;
      files.push({ rel: name, text, note: size > room ? `truncated: showing ${bytes.length} of ${size} bytes` : null });
    } catch (e) {
      files.push({ rel: name, text: null, note: `cannot be read (${e instanceof SiteError ? e.message : fsFailure(e).code}), not shown` });
    }
  }
  const notes = [...(mine.length > lim.embedFiles ? [`truncated: showing ${lim.embedFiles} of ${mine.length} entries`] : []), ...listNotes];
  return { files, filesNote: notes.length > 0 ? notes.join('; ') : null, finals };
}

/** The public brief and title of a task, read from the repository's task folder; never anything else in it. */
function taskInfo(tasksDir: string, id: string, briefSha: Set<string>): { title: string | null; brief: string | null; note: string | null; sha?: string } {
  // The folder name is the repository's, so the layout's source-name rule applies, not MAX_NAME_BYTES.
  if (!PLAIN_TASK.test(id) || layoutNameProblem(id) !== null) return { title: null, brief: null, note: 'The task id is not a task folder name.' };
  const dir = join(tasksDir, id);
  const k = inspect(dir);
  if (k.kind === 'error') return { title: null, brief: null, note: `The task folder cannot be read (${k.code}).` };
  if (k.kind !== 'dir') return { title: null, brief: null, note: 'No such task in this checkout.' };
  // Repository files: never refuse (see the table above). A failure is a page note with its code.
  const why = (e: unknown) => (e instanceof SiteError ? e.message : fsFailure(e).code);
  let title: string | null = null;
  let titleNote: string | null = null;
  // A project task's brief is its step's, in the game folder beside the tasks folder.
  let briefPath = join(dir, 'brief.md');
  try {
    const tj = JSON.parse(STRICT.decode(readBounded(join(dir, 'task.json'), MAX_TASK_FILE_BYTES).bytes));
    if (typeof tj?.title === 'string') title = tj.title;
    const p = tj?.project;
    if (typeof p?.game === 'string' && typeof p?.step === 'string' && PLAIN_TASK.test(p.game) && PLAIN_TASK.test(p.step)) briefPath = join(tasksDir, '..', 'games', p.game, 'steps', p.step, 'brief.md');
  } catch (e) {
    // The title is optional on the page; a task.json that is there but cannot be read is still said.
    if (e instanceof SyntaxError || e instanceof TypeError) titleNote = 'task.json is not valid UTF-8 JSON text.';
    else if (!fsAbsent(e)) titleNote = `task.json cannot be read (${why(e)}).`;
  }
  const withTitleNote = (n: string | null) => [titleNote, n].filter((x) => x !== null).join(' ') || null;
  let bytes: Buffer;
  let brief: string;
  try { bytes = readBounded(briefPath, MAX_TASK_FILE_BYTES).bytes; } catch (e) { return { title, brief: null, note: withTitleNote(`brief.md cannot be read (${why(e)}).`) }; }
  try { brief = STRICT.decode(bytes); } catch { return { title, brief: null, note: withTitleNote('brief.md is not UTF-8 text.') }; }
  const sha = createHash('sha256').update(bytes).digest('hex');
  const note = briefSha.size === 0 || (briefSha.size === 1 && briefSha.has(sha)) ? null : 'This brief differs from the one at least one run was given (brief_sha256).';
  return { title, brief, note: withTitleNote(note), sha };
}

/**
 * The title and step order of each game the project runs name, from `games/<game>/game.json` beside the
 * tasks folder. A repository file: a game that is missing or cannot be read has no title and its steps
 * are ordered by name; the build never refuses for it.
 */
function gameInfos(tasksDir: string, runs: RunSummary[]): Map<string, GameInfo> {
  const out = new Map<string, GameInfo>();
  for (const game of new Set(runs.flatMap((r) => (r.project ? [r.project.game] : [])))) {
    if (!PLAIN_TASK.test(game)) continue;
    try {
      const j = JSON.parse(STRICT.decode(readBounded(join(tasksDir, '..', 'games', game, 'game.json'), MAX_TASK_FILE_BYTES).bytes));
      out.set(game, { title: typeof j?.title === 'string' ? capText(j.title) : null, steps: Array.isArray(j?.steps) ? j.steps.filter((x: unknown): x is string => typeof x === 'string') : [] });
    } catch { /* no title, steps by name */ }
  }
  return out;
}

/** Whether `e` is a file system error that proves the path absent (`fsFailure`). */
const fsAbsent = (e: unknown): boolean => !(e instanceof SiteError) && typeof (e as NodeJS.ErrnoException)?.code === 'string' && fsFailure(e).absent;

/** A task id that is a task folder name: lower case letters, digits and `-`. */
const PLAIN_TASK = /^[a-z0-9][a-z0-9-]*$/;

/**
 * The file name of a task's page, collision-free by construction: a plain task id is its own name
 * (task ids are unique, and already lower case); any other id gets `_` (never in a plain id) and the
 * whole digest, as does a plain id too long for a file name. A run page needs it before every record
 * is read, so it depends on the id alone.
 */
export function taskSlug(id: string): string {
  return boundedName(PLAIN_TASK.test(id) ? id : null, '.html', () => `_${slug(id, SLUG_DIGEST_FULL)}`);
}

/** What `data.json` says of the copied replay page, so a reader can check its bytes against the pinned package. */
export interface ReplayPageInfo { path: string; sha256: string; runtime_version: string }

/** The replay page `@ugas/runtime` ships, read from the installed package, byte for byte. */
export function runtimeReplayPage(): { bytes: Buffer; info: ReplayPageInfo } {
  const pkg = JSON.parse(readFileSync(fileURLToPath(import.meta.resolve('@ugas/runtime/package.json')), 'utf8')) as { version: string };
  const bytes = readFileSync(fileURLToPath(import.meta.resolve('@ugas/runtime/replay.html')));
  return { bytes, info: { path: REPLAY_PAGE, sha256: sha256(bytes), runtime_version: pkg.version } };
}

/** The index, data and task pages, written to `files`; run pages are already there. With `replayPage`, the page is copied too. Returns the report of these runs. */
export function renderSite(loaded: Loaded[], opts: { preview: boolean; tasksDir: string; files: SiteFiles; matrixCells?: number; example?: IndexExample | null; replayPage?: { bytes: Buffer; info: ReplayPageInfo } | null; layout?: Layout }): Report {
  const layout = opts.layout;
  const files = opts.files;
  const runs = loaded.map((l) => l.run);
  const page = opts.replayPage ?? null;
  if (page !== null) files.set(REPLAY_PAGE, page.bytes, 'the replay page');
  const data = { ...siteData(runs, opts.preview, gameInfos(opts.tasksDir, runs)), replay_page: page === null ? null : page.info };
  const taskSlugs = new Map(data.tasks.map((t) => [t, taskSlug(t)]));
  const bySlug = new Map(runs.map((r) => [r.slug, r]));
  files.set(MARKER, MARKER_TEXT, 'the marker');
  files.set('style.css', styleFor(layout), 'the style sheet');
  files.set('site.js', SCRIPT, 'the script');
  files.set('data.json', compactStringify(data), 'the site data');
  const byTask = groupBy(runs, (r) => r.task);
  // The example's brief is shown only when it is the one that run was given: its digest in the record is this file's.
  const ex = opts.example ?? null;
  let example: { run: IndexExample; brief: ReturnType<typeof briefExcerpt> | null } | null = null;
  if (ex !== null && byTask.has(ex.task)) {
    const given = bySlug.get(ex.slug)?.brief_sha256 ?? null;
    const info = taskInfo(opts.tasksDir, ex.task, new Set());
    example = { run: ex, brief: info.brief !== null && given !== null && info.sha === given ? briefExcerpt(info.brief) : null };
  }
  files.set('index.html', runs.length === 0 ? emptyPage({ preview: opts.preview, depth: 0, layout }) : indexPage({ preview: opts.preview, depth: 0, layout }, data, bySlug, taskSlugs, opts.matrixCells ?? MAX_MATRIX_CELLS, example), 'the index page');
  const labels = new Map(data.runs.map((r) => [r.config_id, r.config]));
  // Task pages list runs in the leaderboard's configuration order, then configurations with project runs only.
  const rank = configRank(data);
  for (const task of data.tasks) {
    const shas = new Set(byTask.get(task)!.flatMap((r) => (r.brief_sha256 ? [r.brief_sha256] : [])));
    const info = taskInfo(opts.tasksDir, task, shas);
    files.set(`tasks/${taskSlugs.get(task)}.html`, taskPage({ preview: opts.preview, depth: 1, layout }, task, info.title, info.brief, info.note, [...byTask.get(task)!].sort((a, b) => rank.get(a.config_id)! - rank.get(b.config_id)! || compareStrings(a.rel, b.rel)), labels), `task ${task}`);
  }
  return reportOf(data, runs);
}

/**
 * Top-level fields of a scenario result that the run page draws at build time and neither replay page reads
 * (both read the grade fields, `refusedGrants` and `trace`): left out of the replay JSON.
 */
export const REPLAY_OMITTED = ['states', 'events', 'observations'] as const;

/** A scenario's replay JSON: compact, without the fields only the run page uses. */
export function replayJson(s: ScenarioResult): string {
  const kept = Object.fromEntries(Object.entries(s).filter(([k]) => !(REPLAY_OMITTED as readonly string[]).includes(k)));
  return compactStringify(kept);
}

/**
 * The roots to read runs from: `results` itself, and for each `<batch>.tar.gz` file at its top one folder
 * under `temp` holding that archive extracted (see archive.ts: every entry checked). Throws SiteError.
 */
function archiveRoots(results: string, temp: string): string[] {
  const roots = [results];
  let read;
  try { read = io.readDir(results, MAX_COLLECTION_ENTRIES); } catch (e) { throw new SiteError(`--results ${results} cannot be read (${fsFailure(e).code}); nothing written`); }
  read.names.filter((n) => n.endsWith(ARCHIVE_SUFFIX) && !n.startsWith('.')).sort(compareStrings).forEach((n, i) => {
    const path = join(results, n);
    if (inspect(path).kind !== 'file') return;
    const batch = n.slice(0, -ARCHIVE_SUFFIX.length);
    const problem = layoutNameProblem(batch);
    if (problem !== null) throw new SiteError(`--results: archive ${n}: the batch name ${problem}; nothing written`);
    const dest = join(temp, String(i));
    mkdirSync(dest);
    try { extractArchive(readFileSync(path), batch, dest, n); } catch (e) {
      if (e instanceof ArchiveError) throw new SiteError(`--results: ${e.message}; nothing written`);
      throw new SiteError(`--results: archive ${n} cannot be extracted (${e instanceof Error ? e.message : String(e)}); nothing written`);
    }
    roots.push(dest);
  });
  return roots;
}

/** Each record's replay JSON, one record at a time: read again, required to be the bytes that were checked, and each replayable scenario written. */
function writeReplays(files: SiteFiles, records: RecordRef[], lim: SiteLimits): void {
  for (const rec of records) {
    if (rec.replays === 0) continue;
    let read;
    try { read = readBounded(rec.path, lim.recordBytes); } catch (e) {
      const code = (e as NodeJS.ErrnoException)?.code;
      if (e instanceof SiteError || typeof code === 'string') throw new SiteError(`${rec.rel}: cannot be read again (${e instanceof SiteError ? e.message : code}); nothing written`);
      throw e;
    }
    if (read.size > lim.recordBytes || sha256(read.bytes) !== rec.sha256) throw new SiteError(`${rec.rel}: changed while the site was built; nothing written`);
    const scenarios = (JSON.parse(STRICT.decode(read.bytes)) as ResultRecord).grade.scenarios;
    let n = 0;
    scenarios.forEach((s, i) => { if (replayable(s)) { files.write(replayPath(rec.slug, i, String(s.scenario)), replayJson(s)); n += 1; } });
    if (n !== rec.replays) throw new Error(`internal error: ${rec.rel} gave ${n} replays, ${rec.replays} expected`);
  }
}

/** Whether `dir` holds this builder's marker file, with its exact text. A marker that cannot be checked is a SiteError naming the code. */
function hasMarker(dir: string): boolean {
  const path = join(dir, MARKER);
  const m = inspect(path);
  if (m.kind === 'error') throw new SiteError(`${path} cannot be checked (${m.code}); the old site is unchanged and nothing was written`);
  if (m.kind !== 'file' || m.size !== Buffer.byteLength(MARKER_TEXT)) return false;
  try { return readBounded(path, m.size).bytes.toString('utf8') === MARKER_TEXT; } catch (e) {
    if (fsAbsent(e)) return false;
    throw new SiteError(`${path} cannot be checked (${e instanceof SiteError ? e.message : fsFailure(e).code}); the old site is unchanged and nothing was written`);
  }
}

type OutState = { kind: 'missing' } | { kind: 'empty' } | { kind: 'ours' };

/** Where `out` (canonical) may go and what is there now. Throws a SiteError on a refusal. */
export function checkOut(out: string, results: string, tasksDir: string): OutState {
  if (contains(results, out)) throw new SiteError('--out must not be inside --results');
  if (contains(out, results)) throw new SiteError('--out must not hold --results');
  if (contains(tasksDir, out)) throw new SiteError('--out must not be inside a task directory');
  const repo = canonical(REPO_ROOT).path;
  if (out === repo || contains(out, repo)) throw new SiteError('--out must not be the repository or hold it');
  for (const d of TRACKED_DIRS) if (contains(join(repo, d), out)) throw new SiteError(`--out must not be inside the repository's ${d}/ directory`);
  let st;
  try { st = io.lstat(out); } catch (e) {
    const f = fsFailure(e);
    if (f.absent) return { kind: 'missing' };
    throw new SiteError(`--out ${out} cannot be checked (${f.code}); nothing written`);
  }
  if (!st.isDirectory()) throw new SiteError('--out exists and is not a directory');
  let probe;
  try { probe = io.readDir(out, MAX_OUT_PROBE_ENTRIES); } catch (e) { throw new SiteError(`--out ${out} cannot be read (${fsFailure(e).code}); nothing written`); }
  const { names, over } = probe;
  if (!over && names.length === 0) return { kind: 'empty' };
  if (hasMarker(out)) return { kind: 'ours' };
  throw new SiteError('--out exists, is not empty and was not written by this builder; choose another directory');
}

/** Prefixes of the staging and backup directories next to `out`; with the random tag they are short whatever `out` is called. */
const STAGING_PREFIX = '.bench-site-new-';
const BACKUP_PREFIX = '.bench-site-old-';

/** A file system error as a refusal naming the path and the error code; anything else is rethrown. */
function writeRefusal(e: unknown, path: string, what: string): never {
  const code = (e as NodeJS.ErrnoException)?.code;
  if (e instanceof SiteError || typeof code !== 'string') throw e;
  throw new SiteError(`cannot write ${path} (${code}); ${what}`);
}

/** The error code of a file system error, or `error`. */
const codeOf = (e: unknown): string => { const c = (e as NodeJS.ErrnoException)?.code; return typeof c === 'string' ? c : 'error'; };

/** A staging directory this build created exclusively, and the backup name of the same build. */
export interface Staged { fresh: string; old: string; count: number }

/**
 * Remove the staging directory `fresh` and the parents of `out` this build made (`made`, from mkdir), after
 * a refusal. Returns a note to add to the refusal when the staging directory cannot be removed.
 */
function discard(fresh: string | null, parent: string, made: string | undefined): string {
  let note = '';
  if (fresh !== null) {
    try { rmSync(fresh, { recursive: true, force: true }); } catch (e) { note = `; the staging directory ${fresh} could not be removed (${codeOf(e)}) and can be removed by hand`; }
  }
  // Only empty directories, from the deepest one this call made up to `made`; anything else stays.
  for (let d = parent; made !== undefined && note === ''; d = dirname(d)) {
    // ENOTEMPTY or EEXIST: something else is in it, so it stays; ENOENT: already gone. Anything else is said.
    try { rmdirSync(d); } catch (e) {
      const code = codeOf(e);
      if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes(code)) note = `; the directory ${d}, made for --out, could not be removed (${code}) and can be removed by hand`;
      break;
    }
    if (d === made || dirname(d) === d) break;
  }
  return note;
}

/**
 * Make a fresh staging directory next to `out` and let `fill` write the site into it. On any failure the
 * staging directory and the parents made for it are removed and the error is a refusal: --out is untouched.
 */
export function stage(out: string, fill: (files: SiteFiles) => void): Staged {
  const parent = dirname(out);
  const tag = randomBytes(6).toString('hex');
  const fresh = join(parent, `${STAGING_PREFIX}${tag}`);
  const old = join(parent, `${BACKUP_PREFIX}${tag}`);
  if (!nameFits(basename(fresh)) || !nameFits(basename(old))) throw new Error('internal error: a staging name is longer than MAX_NAME_BYTES');
  let made: string | undefined;
  try { made = mkdirSync(parent, { recursive: true }); } catch (e) { writeRefusal(e, parent, 'nothing written'); }
  try { mkdirSync(fresh); } catch (e) { discard(null, parent, made); writeRefusal(e, fresh, 'nothing written'); }
  const files = new SiteFiles(fresh);
  try { fill(files); } catch (e) {
    const note = discard(fresh, parent, made);
    if (note === '') throw e;
    throw new SiteError(`${e instanceof Error ? e.message : String(e)}${note}`);
  }
  return { fresh, old, count: files.count };
}

/**
 * Move the staged site into place. Three phases around one commit point, the rename of `fresh` to `out`:
 * 1. Prepare: the old site (`ours`) is checked again (marker, identity) and moved aside to `old`, or the
 *    empty --out is removed. A failure is a refusal: the old site is where it was, staging is removed.
 * 2. Commit: rename `fresh` to `out`. A failure puts the old site back and is a refusal; when the old site
 *    cannot be put back, the refusal says where it now is.
 * 3. Clean up, after the commit: the build has succeeded. The old site is removed only when it is still
 *    the directory moved aside, with its marker; a failure here is a warning naming what is left. Never throws.
 * Returns the warnings.
 */
export function publish(out: string, state: OutState, staged: Staged, seams: PublishSeams = {}): string[] {
  const { fresh, old } = staged;
  const refuse = (e: unknown, what: string): never => {
    const note = discard(fresh, dirname(out), undefined);
    if (e instanceof SiteError) throw new SiteError(`${e.message}${note}`);
    const code = (e as NodeJS.ErrnoException)?.code;
    if (typeof code !== 'string') throw e;
    throw new SiteError(`cannot write ${out} (${code}); ${what}${note}`);
  };
  // 1. Prepare.
  let id: { dev: number; ino: number } | null = null;
  try {
    if (state.kind === 'empty') rmdirSync(out);
    if (state.kind === 'ours') {
      const st = io.lstat(out);
      if (!st.isDirectory() || !hasMarker(out)) throw new SiteError(`--out ${out} changed while the site was built; the old site is unchanged and nothing was written`);
      id = { dev: st.dev, ino: st.ino };
      renameSync(out, old);
    }
  } catch (e) { refuse(e, 'the old site is unchanged and nothing was written'); }
  // 2. Commit.
  try { renameSync(fresh, out); } catch (e) {
    let where = 'the old site is unchanged and nothing was written';
    if (state.kind === 'ours') {
      try { renameSync(old, out); } catch (r) { where = `the old site could not be put back (${codeOf(r)}) and is now at ${old}; nothing was published`; }
    }
    if (state.kind === 'empty') {
      try { mkdirSync(out); } catch (r) { where = `the empty --out could not be made again (${codeOf(r)}); nothing was published`; }
    }
    refuse(e, where);
  }
  // 3. Clean up: the site is published, whatever happens now.
  const warnings: string[] = [];
  if (state.kind === 'ours' && id !== null) {
    const leftover = (why: string) => `warning: the site was published, but the old site moved aside to ${old} was left in place (${why}); it can be removed by hand`;
    try {
      const st = io.lstat(old);
      if (!st.isDirectory() || st.dev !== id.dev || st.ino !== id.ino || !hasMarker(old)) warnings.push(leftover('it is no longer the directory this build moved aside'));
      else (seams.removeBackup ?? ((p: string) => rmSync(p, { recursive: true })))(old);
    } catch (e) { warnings.push(leftover(`cannot be removed: ${codeOf(e)}`)); }
  }
  return warnings;
}

/**
 * A path given by the user, resolved once the way the kernel resolves it (`canonical`: every existing
 * component, `..` after a symlink included, through realpath). Every check and every action uses this value.
 */
function userPath(flag: string, input: string): string {
  try { return canonical(input).path; } catch (e) {
    throw new SiteError(`${flag} ${JSON.stringify(input)}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** The whole build: read, check, gate, render, publish. Returns lines to print. */
export function buildSite(opts: BuildOptions): string[] {
  return buildReport(opts).lines;
}

/** What a build gives back: the lines to print, and the report of the runs it published. */
export interface Built { lines: string[]; report: Report }

/** The whole build, as `buildSite`, which also returns the report the pages were made from: the same runs, gate and numbers. */
export function buildReport(opts: BuildOptions): Built {
  const prev = io;
  io = { ...REAL_IO, ...opts.seams?.io };
  try { return build(opts, opts.out); } finally { io = prev; }
}

/**
 * The report of the results, with nothing written: the same reading, limits, gate, selection and refusals
 * as a build (every page is rendered and dropped), so it throws the SiteError a build of the same results
 * would. For a page that shows the leaderboard without holding the report.
 */
export function loadReport(opts: Omit<BuildOptions, 'out'>): Report {
  const prev = io;
  io = { ...REAL_IO, ...opts.seams?.io };
  try { return build({ ...opts, out: '' }, null).report; } finally { io = prev; }
}

function build(opts: BuildOptions, outPath: string | null): Built {
  const viewer = opts.viewer === null ? null : parseViewerPath(opts.viewer);
  const results = userPath('--results', opts.results);
  const out = outPath === null ? null : userPath('--out', outPath);
  const tasksDir = userPath('tasks directory', opts.tasksDir ?? join(REPO_ROOT, 'tasks'));
  const rk = inspect(results);
  if (rk.kind === 'error') throw new SiteError(`--results ${results} cannot be checked (${rk.code}); nothing written`);
  if (rk.kind !== 'dir') throw new SiteError('--results is not a directory');
  const state = out === null ? null : checkOut(out, results, tasksDir);
  const lim: SiteLimits = { ...LIMITS, ...opts.limits };
  let runs = 0;
  const made: { report: Report | null } = { report: null };
  const skipped = new SkipReport(lim.skippedShown);
  const calibration = { count: 0 };
  const temp = mkdtempSync(join(opts.seams?.tempParent ?? tmpdir(), 'ugas-bench-archives-'));
  let staged: Staged | null = null;
  let count = 0;
  try {
  const roots = archiveRoots(results, temp);
  const fill = (files: SiteFiles) => {
    const example: ExamplePick = { best: null };
    const archives = opts.archives === undefined || opts.archives === null ? null : parseArchivesUrl(opts.archives);
    // Without --full-detail, a first pass reads only the summaries to choose the runs kept in full detail.
    let keep: Set<string> | null = null;
    let first: Loaded[] | null = null;
    if (opts.fullDetail !== true) {
      first = loadRuns(roots, { preview: opts.preview, viewer, files, limits: opts.limits, skipped: new SkipReport(lim.skippedShown), allowEmpty: opts.allowEmpty, calibration: { count: 0 }, summaryOnly: true });
      keep = selectDetailed(first.map((l) => l.run), opts.preview);
    }
    const loaded = loadRuns(roots, { preview: opts.preview, viewer, files, limits: opts.limits, skipped, allowEmpty: opts.allowEmpty, example, calibration, detail: { keep, archives }, layout: opts.layout });
    if (first !== null && (first.length !== loaded.length || first.some((l, i) => l.record.sha256 !== loaded[i].record.sha256))) throw new SiteError('the results changed while the site was built; nothing written');
    // The runtime's replay page is copied only when a run page links to it: not with --viewer, not when no scenario is replayable.
    const replayPage = viewer === null && loaded.some((l) => l.record.replays > 0) ? runtimeReplayPage() : null;
    made.report = renderSite(loaded, { preview: opts.preview, tasksDir, files, matrixCells: lim.matrixCells, example: example.best, replayPage, layout: opts.layout });
    writeReplays(files, loaded.map((l) => l.record), lim);
    runs = loaded.length;
  };
  if (out === null) { const files = new SiteFiles('', true); fill(files); count = files.count; }
  else { staged = stage(out, fill); count = staged.count; }
  } finally { rmSync(temp, { recursive: true, force: true }); }
  const report = made.report;
  if (report === null) throw new Error('internal error: the build made no report');
  const warnings = out === null || state === null || staged === null ? [] : publish(out, state, staged, opts.seams);
  const shown = skipped.shown.map((x) => `skipped ${x.rel.slice(0, MAX_SKIPPED_REL)}: ${x.why}`);
  if (skipped.total > skipped.shown.length) shown.push(`skipped ${skipped.total - skipped.shown.length} more entries (limit MAX_SKIPPED_SHOWN)`);
  if (calibration.count > 0) shown.push(`skipped ${calibration.count} calibration record${calibration.count === 1 ? '' : 's'} (never a result)`);
  return { lines: [`${out === null ? 'read the results' : 'published the site'}: ${count} files for ${runs} runs read, ${skipped.total} entries skipped${opts.preview ? ' (preview)' : ''}`, ...shown, ...warnings], report };
}
