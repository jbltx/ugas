// The Python environment agent runs use: a virtual environment built from `python/requirements.lock`
// (exact pins with hashes), so a result never depends on the host's Python packages.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { contains } from '../paths.ts';
import { realish } from './workdir.ts';
import { ambiguousDotDot } from './user-paths.ts';
import { basename, delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import type { PythonInfo } from '../result.ts';
import { runTracked } from './claude-code.ts';
import { REPO_ROOT } from './workdir.ts';

export const LOCK_FILE = join(REPO_ROOT, 'python', 'requirements.lock');
/**
 * The default environment directory: a per-user cache, outside this checkout (which the sandbox denies)
 * and outside every work directory. `~/Library/Caches/ugas-benchmark/python-env` on macOS,
 * `${XDG_CACHE_HOME:-~/.cache}/ugas-benchmark/python-env` elsewhere (an XDG_CACHE_HOME that is not absolute is ignored).
 */
export function defaultEnvDir(from: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home: string = homedir()): string {
  if (platform === 'darwin') return join(home, 'Library', 'Caches', 'ugas-benchmark', 'python-env');
  const xdg = from.XDG_CACHE_HOME;
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, '.cache'), 'ugas-benchmark', 'python-env');
}
/** The environment directory: `UGAS_BENCH_PYTHON_ENV` in the runner's environment (never passed to the agent), else the default. */
export function pythonEnvDir(from: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  return from.UGAS_BENCH_PYTHON_ENV ? resolve(from.UGAS_BENCH_PYTHON_ENV) : defaultEnvDir(from, platform);
}
/** Minor versions the lock is resolved and tested for. Others are refused. */
export const SUPPORTED_PYTHON = ['3.12', '3.13', '3.14'] as const;
/** Installer packages a virtual environment holds; not part of the lock. */
const TOOLING = new Set(['pip', 'setuptools', 'wheel']);
const MODULES = ['yaml', 'jsonschema'];

/** What the run record keeps: no path. */
export type PythonEnvInfo = PythonInfo;

export interface LockPin { name: string; version: string; marker: string | null }

export const normalizeName = (n: string): string => n.toLowerCase().replace(/[-_.]+/g, '-');

/** The lock as parsed and hashed: no byte order mark, LF line endings, so every checkout gives the same pins and hash. */
export const normalizeLock = (text: string): string => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

/** Pins of a `uv pip compile` lock. Only `name==version`, an optional Python version marker, and hashes are accepted. */
export function parseLock(text: string): LockPin[] {
  const pins: LockPin[] = [];
  for (const raw of normalizeLock(text).replace(/\\\n/g, ' ').split('\n')) {
    const line = raw.replace(/#.*$/, '').trim();
    if (line === '') continue;
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)==([^\s;]+)\s*(?:;\s*([^-]+?))?\s*((?:--hash=sha256:[0-9a-f]{64}\s*)+)$/.exec(line);
    if (!m) throw new Error(`lock line not understood (need name==version and sha256 hashes): ${line.slice(0, 80)}`);
    if (m[3] !== undefined) markerHolds(m[3], '3.12.0'); // refuse unknown markers now
    pins.push({ name: normalizeName(m[1]!), version: m[2]!, marker: m[3] ?? null });
  }
  if (pins.length === 0) throw new Error('lock holds no pin');
  return pins;
}

const cmpVersion = (a: string, b: string): number => {
  const x = a.split('.').map(Number); const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d !== 0) return d; }
  return 0;
};

/** Evaluates `python_version` / `python_full_version` comparisons joined by `and`; anything else is refused. */
export function markerHolds(marker: string, pythonVersion: string): boolean {
  return marker.split(/\s+and\s+/).every((part) => {
    const m = /^(python_full_version|python_version)\s*(<=|>=|==|!=|<|>)\s*'([0-9.]+)'$/.exec(part.trim());
    if (!m) throw new Error(`lock marker not supported: ${marker}`);
    const have = m[1] === 'python_version' ? pythonVersion.split('.').slice(0, 2).join('.') : pythonVersion;
    const c = cmpVersion(have, m[3]!);
    return { '<': c < 0, '<=': c <= 0, '>': c > 0, '>=': c >= 0, '==': c === 0, '!=': c !== 0 }[m[2] as '<'];
  });
}

/** The pins that apply to this Python version, by normalised name. */
export function expectedPackages(pins: LockPin[], pythonVersion: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of pins) if (p.marker === null || markerHolds(p.marker, pythonVersion)) out[p.name] = p.version;
  return out;
}

export const sha256Hex = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');

// The POSIX layout only: the environment is built and used on the platforms of `platform.ts`.
export function envPython(envDir: string): string {
  return join(envDir, 'bin', 'python3');
}

export function envBin(envDir: string): string {
  return join(envDir, 'bin');
}

/**
 * Run isolated (`-I`: no PYTHONPATH, no user site, no current directory on sys.path) with a filtered
 * environment; prints JSON. Every location is a real path, so the check sees where code really loads from.
 */
const PROBE = `
import json, os, sys, sysconfig, importlib, importlib.metadata as md
R = os.path.realpath
mods, files = {}, {}
for m in sys.argv[1:]:
    try:
        mod = importlib.import_module(m); mods[m] = None
        f = getattr(mod, "__file__", None); files[m] = R(f) if f else None
    except Exception as e:
        mods[m] = repr(e); files[m] = None
dists, paths = {}, {}
for d in md.distributions():
    n = d.metadata["Name"]; dists[n] = d.version
    p = getattr(d, "_path", None); paths[n] = R(str(p)) if p is not None else None
sp = sysconfig.get_paths()
print(json.dumps({"version": "%d.%d.%d" % sys.version_info[:3], "executable": sys.executable, "prefix": sys.prefix, "base_prefix": sys.base_prefix,
  "packages": dists, "modules": mods, "dist_paths": paths, "module_files": files, "sys_path": [R(x) for x in sys.path],
  "site_packages": sorted({R(sp["purelib"]), R(sp["platlib"])}), "stdlib": sorted({R(sp["stdlib"]), R(sp["platstdlib"])})}))
`;

export interface Probe {
  version: string; executable: string; prefix: string; base_prefix: string; packages: Record<string, string>; modules: Record<string, string | null>;
  /** Real path of each distribution's metadata directory (null when unknown). */
  dist_paths: Record<string, string | null>;
  /** Real path of each locked module's file (null when it did not import). */
  module_files: Record<string, string | null>;
  sys_path: string[];
  site_packages: string[];
  stdlib: string[];
}

export type ProbeFn = (python: string) => Probe;

export const probePython: ProbeFn = (python) => {
  // The runner's PATH: without the environment the interpreter belongs to (`<env>/bin/python3`).
  const r = spawnSync(python, ['-I', '-c', PROBE, ...MODULES], { encoding: 'utf8', timeout: 60_000, env: { PATH: runnerPath(process.env.PATH, [dirname(dirname(python))]), PYTHONDONTWRITEBYTECODE: '1' } });
  if (r.error) throw new Error(`${python}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${python} failed: ${r.stderr.trim().split('\n').pop() ?? ''}`);
  return JSON.parse(r.stdout) as Probe;
};

/** `probePython`, started tracked (see `runTracked`): a signal stops the interpreter's process group. */
export async function probePythonTracked(python: string): Promise<Probe> {
  const r = await runTracked(python, ['-I', '-c', PROBE, ...MODULES], { PATH: runnerPath(process.env.PATH, [dirname(dirname(python))]), PYTHONDONTWRITEBYTECODE: '1' }, 60_000, undefined, PROBE_OUTPUT_MAX);
  if (r.error !== null) throw new Error(`${python}: ${r.error}`);
  if (r.code !== 0) throw new Error(`${python} failed: ${r.stderr.trim().split('\n').pop() ?? ''}`);
  return JSON.parse(r.stdout) as Probe;
}

/** The most of the probe's output kept: far above what a real environment prints. */
const PROBE_OUTPUT_MAX = 1024 * 1024;

/** `digest`: what the check measured before the interpreter ran, when everything passed; the runner keeps it as its baseline. */
export interface EnvCheck { ok: boolean; python: string; problems: string[]; info: PythonEnvInfo | null; digest: EnvDigest | null }

const lexists = (p: string): boolean => { try { lstatSync(p); return true; } catch { return false; } };

/**
 * Proves that `p` (an `-I` probe of the interpreter) is the virtual environment in `envDir`: its
 * `sys.prefix` is that directory (real paths) and differs from `sys.base_prefix`, and, unless
 * `requireCfg` is false (unit tests with an injected probe), `pyvenv.cfg` is there. Null when proven.
 */
export function notOurVenv(envDir: string, p: Pick<Probe, 'prefix' | 'base_prefix'>, requireCfg = true): string | null {
  if (requireCfg && cfgText(envDir) === null) return `${envDir} holds no pyvenv.cfg`;
  if (p.prefix === p.base_prefix) return `its interpreter is not in a virtual environment (sys.prefix ${p.prefix} equals sys.base_prefix)`;
  if (realish(p.prefix) !== realish(envDir)) return `its interpreter's sys.prefix ${p.prefix} is not the virtual environment in ${envDir}`;
  return null;
}

/** Written first, into the empty directory this command just created: the proof that it made it. */
export const OWNER_FILE = '.ugas-bench-owner';
export const OWNER_TEXT = 'made by pnpm bench:python-env\n';
/** The marker with the random token of the call that wrote it. The token-less text of earlier builds is still accepted. */
export const ownerText = (token: string): string => `${OWNER_TEXT}token ${token}\n`;
const WELL_FORMED_OWNER = /^made by pnpm bench:python-env\n(?:token [0-9a-f]{32}\n)?$/;
/** Written once, last, at the end of a build from nothing: the digest of every other entry and the .pth files. */
export const DIGEST_FILE = '.ugas-bench-digest.json';
export const REBUILD_HINT = 'rebuild it with pnpm bench:python-env --rebuild';

/** True when `envDir` is a real directory (not a link) holding a well-formed marker this command writes. */
export function ownedByUs(envDir: string): boolean {
  try {
    if (!lstatSync(envDir).isDirectory()) return false;
    const m = join(envDir, OWNER_FILE);
    // lstat first, then the safe reader, which checks the kind again on the open descriptor.
    return lstatSync(m).isFile() && WELL_FORMED_OWNER.test(readEnvText(envDir, OWNER_FILE));
  } catch { return false; }
}

/** What one build call created: the directory's identity right after its `mkdir`, and the token it wrote. */
export interface EnvClaim { dir: string; dev: number; ino: number; token: string }

/**
 * Claims `envDir` for a build: parents first, then the root with one non-recursive `mkdir`. Null when
 * it exists already (verify only, touch nothing). The marker goes only into the directory this call created.
 */
export function claimEnvDir(envDir: string): EnvClaim | null {
  mkdirSync(dirname(envDir), { recursive: true });
  try { mkdirSync(envDir); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') return null; throw e; }
  const st = lstatSync(envDir);
  const claim = { dir: envDir, dev: st.dev, ino: st.ino, token: randomBytes(16).toString('hex') };
  writeFileSync(join(envDir, OWNER_FILE), ownerText(claim.token), { flag: 'wx' });
  return claim;
}

/** Null when `envDir` is still the directory this claim created and holds its token; otherwise why not. */
export function claimLost(claim: EnvClaim): string | null {
  try {
    const st = lstatSync(claim.dir);
    if (!st.isDirectory() || st.dev !== claim.dev || st.ino !== claim.ino) return `${claim.dir} is no longer the directory this command created`;
    if (readEnvText(claim.dir, OWNER_FILE) !== ownerText(claim.token)) return `${claim.dir} no longer holds this command's marker`;
    return null;
  } catch (e) { return `${claim.dir} is no longer the directory this command created: ${(e as Error).message}`; }
}

/**
 * Removes an environment this command made. The directory is first renamed to a fresh sibling name,
 * so one created meanwhile under the original name is never touched; the renamed one must still hold a
 * well-formed marker, then gets write permission back (links skipped) and is deleted.
 */
export function removeOwnedEnv(envDir: string): void {
  if (!ownedByUs(envDir)) throw new Error(`${envDir} holds no ${OWNER_FILE} marker from pnpm bench:python-env; it is left as it is`);
  const aside = join(dirname(envDir), `.${basename(envDir)}.removing-${randomBytes(8).toString('hex')}`);
  renameSync(envDir, aside);
  if (!ownedByUs(aside)) throw new Error(`${envDir} changed while it was being removed; it is left at ${aside}`);
  setEnvWritable(aside, true);
  rmSync(aside, { recursive: true });
}

/** What the digest file holds, and what the runner keeps in memory as its baseline. */
export interface EnvDigest { sha256: string; pth: string[] }

/** Bounds on the walk, so a planted tree or file fails the check instead of stalling it. A built environment is far below both. */
export const MAX_ENV_ENTRIES = 50_000;
export const MAX_ENV_BYTES = 512 * 1024 * 1024;

/**
 * The one way the runner reads a file inside the environment directory: opened with O_NOFOLLOW and
 * O_NONBLOCK (a link fails, a FIFO never blocks), the kind checked on the open descriptor (a FIFO,
 * socket or device is refused before any read), at most `budget.bytes` read, each chunk given to
 * `onChunk`. Everything below the environment directory is read through here.
 */
export function readEnvFile(abs: string, rel: string, budget: { bytes: number }, onChunk: (b: Buffer) => void): void {
  const fd = openSync(abs, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${rel} is not a regular file`);
    const buf = Buffer.alloc(1 << 16);
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      budget.bytes -= n;
      if (budget.bytes < 0) throw new Error(`${rel === '' ? 'the environment' : rel} holds more bytes than allowed`);
      onChunk(buf.subarray(0, n));
    }
  } finally { closeSync(fd); }
}

/** A small metadata file inside the environment (marker, pyvenv.cfg, stored digest) as text, through `readEnvFile`. */
const SMALL_FILE = 64 * 1024;
export function readEnvText(envDir: string, rel: string): string {
  const parts: Buffer[] = [];
  readEnvFile(join(envDir, rel), rel, { bytes: SMALL_FILE }, (b) => parts.push(Buffer.from(b)));
  return Buffer.concat(parts).toString('utf8');
}

/** Hashes a regular file through `readEnvFile`; `budget` is the bytes still allowed for the whole walk. */
function hashRegular(abs: string, rel: string, budget: { bytes: number }): string {
  const h = createHash('sha256');
  try { readEnvFile(abs, rel, budget, (b) => h.update(b)); } catch (e) {
    if (budget.bytes < 0) throw new Error(`the environment holds more than ${MAX_ENV_BYTES} bytes`);
    throw e;
  }
  return h.digest('hex');
}

/**
 * Walks the whole environment with lstat, Node only, running nothing from it: every entry below
 * `envDir` (not the root, not the digest file) by relative path, a regular file by the sha256 of its
 * contents, a link by its target (never followed), a directory by name (descended). Any other kind
 * (FIFO, socket, device) throws without being opened, as do more than MAX_ENV_ENTRIES entries or
 * MAX_ENV_BYTES bytes. No timestamp, no absolute path: the same contents give the same digest.
 * `pth`: every `.pth` file in a `site-packages`, relative, sorted.
 */
export function scanEnv(envDir: string): EnvDigest {
  const lines: string[] = [];
  const pth: string[] = [];
  const budget = { bytes: MAX_ENV_BYTES };
  let entries = 0;
  const walk = (dir: string, rel: string): void => {
    for (const name of readdirSync(dir).sort()) {
      if (++entries > MAX_ENV_ENTRIES) throw new Error(`the environment holds more than ${MAX_ENV_ENTRIES} entries`);
      const abs = join(dir, name);
      const r = rel === '' ? name : `${rel}/${name}`;
      const st = lstatSync(abs);
      // The stored digest is checked for kind like any entry; its contents are not part of the digest.
      if (rel === '' && name === DIGEST_FILE) { if (!st.isFile()) throw new Error(`${r} is not a regular file`); continue; }
      if (name.endsWith('.pth') && rel.split('/').pop() === 'site-packages') pth.push(r);
      if (st.isSymbolicLink()) lines.push(`l ${r} -> ${readlinkSync(abs)}`);
      else if (st.isDirectory()) { lines.push(`d ${r}`); walk(abs, r); }
      else if (st.isFile()) lines.push(`f ${r} ${hashRegular(abs, r, budget)}`);
      else throw new Error(`${r} is not a regular file, directory or link`);
    }
  };
  walk(envDir, '');
  return { sha256: sha256Hex(lines.join('\n')), pth: pth.sort() };
}

export const envDigest = (envDir: string): string => scanEnv(envDir).sha256;

export function writeEnvDigest(envDir: string): void {
  writeFileSync(join(envDir, DIGEST_FILE), `${JSON.stringify(scanEnv(envDir))}\n`);
}

const isDigest = (v: unknown): v is EnvDigest => typeof v === 'object' && v !== null && typeof (v as EnvDigest).sha256 === 'string' && /^[0-9a-f]{64}$/.test((v as EnvDigest).sha256)
  && Array.isArray((v as EnvDigest).pth) && (v as EnvDigest).pth.every((x) => typeof x === 'string');

/**
 * The checks done by Node alone, before anything from the environment runs: the marker,
 * `pyvenv.cfg`, every entry's kind, the `.pth` list and the content digest. Compared with `baseline`
 * when given (the runner's copy in memory), else with the stored digest file. `digest`: what the walk
 * measured, null when it could not finish.
 */
export function filesystemProblems(envDir: string, baseline?: EnvDigest): { problems: string[]; digest: EnvDigest | null } {
  try { lstatSync(envDir); } catch { return { problems: [`no environment at ${envDir}; run pnpm bench:python-env`], digest: null }; }
  if (!ownedByUs(envDir)) return { problems: [`${envDir} holds no ${OWNER_FILE} marker, so pnpm bench:python-env did not make it`], digest: null };
  const out: string[] = [];
  const c = cfgProblem(envDir); if (c !== null) out.push(c);
  let now: EnvDigest;
  try { now = scanEnv(envDir); } catch (e) { return { problems: [...out, `${envDir} cannot be checked: ${(e as Error).message}`], digest: null }; }
  let want = baseline;
  if (want === undefined) {
    let stored: unknown;
    try { stored = JSON.parse(readEnvText(envDir, DIGEST_FILE)); } catch { stored = null; }
    if (!isDigest(stored)) return { problems: [...out, `${envDir} holds no readable ${DIGEST_FILE}, so its build did not finish`], digest: now };
    want = stored;
  }
  const known = new Set(want.pth);
  for (const f of now.pth) if (!known.has(f)) out.push(`${f} was not there at build time`);
  if (want.sha256 !== now.sha256) out.push(`files in ${envDir} changed since pnpm bench:python-env built it`);
  return { problems: out, digest: now };
}

export const inside = (p: string, root: string): boolean => contains(root, p);

/**
 * Where code loads from: site-packages inside the environment, every distribution and locked module in
 * it, and every sys.path entry inside the environment or the base interpreter's standard library (or
 * its zip beside it).
 */
export function locationProblems(envDir: string, p: Probe): string[] {
  const root = realish(envDir);
  const out: string[] = [];
  const site = p.site_packages ?? [];
  for (const s of site) if (!inside(s, root)) out.push(`site-packages ${s} is outside ${envDir}`);
  const inSite = (x: string): boolean => site.some((s) => inside(x, s)) && inside(x, root);
  for (const [n, d] of Object.entries(p.dist_paths ?? {})) if (d === null || !inSite(d)) out.push(`distribution ${n} is loaded from outside ${envDir}: ${d ?? 'unknown location'}`);
  for (const [m, f] of Object.entries(p.module_files ?? {})) if (p.modules[m] === null && (f === null || !inSite(f))) out.push(`module ${m} is loaded from outside ${envDir}: ${f ?? 'unknown location'}`);
  const std = p.stdlib ?? [];
  const zipOk = (x: string): boolean => x.endsWith('.zip') && std.some((s) => dirname(x) === dirname(s) && basename(x).startsWith('python'));
  for (const x of p.sys_path ?? []) if (!inside(x, root) && !std.some((s) => inside(x, s)) && !zipOk(x)) out.push(`sys.path holds ${x}, outside ${envDir} and the standard library`);
  return out;
}

function cfgText(envDir: string): string | null {
  try { return readEnvText(envDir, 'pyvenv.cfg'); } catch { return null; }
}

function cfgProblem(envDir: string): string | null {
  const text = cfgText(envDir);
  if (text === null) return `${envDir} holds no pyvenv.cfg`;
  return /^\s*include-system-site-packages\s*=\s*false\s*$/m.test(text) ? null : `${envDir}/pyvenv.cfg does not say include-system-site-packages = false`;
}

/**
 * Adds or removes write permission on everything below `envDir` and on itself. Symlinks are skipped,
 * never followed: a virtual environment's `bin/python3` links to the host interpreter.
 */
export function setEnvWritable(envDir: string, writable: boolean): void {
  const apply = (p: string, mode: number): void => chmodSync(p, writable ? mode | 0o200 : mode & ~0o222);
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name);
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) { if (writable) apply(abs, st.mode); walk(abs); if (!writable) apply(abs, st.mode); } else apply(abs, st.mode);
    }
  };
  const st = lstatSync(envDir);
  if (writable) apply(envDir, st.mode);
  walk(envDir);
  if (!writable) apply(envDir, st.mode);
}

/**
 * Checks the environment against the lock: interpreter present and supported, the virtual environment
 * in `envDir`, installed set equal to the lock (names and versions, nothing missing, nothing extra
 * beyond pip, setuptools and wheel), modules import, every location inside the environment, and (unless
 * a probe is injected) `include-system-site-packages = false`, the marker, no new `.pth` file and the
 * digest unchanged. Order: the filesystem checks by Node alone first; the interpreter runs only when
 * they pass; then the digest is taken again and must be unchanged. `baseline`: compare with this digest
 * (the runner's copy in memory) instead of the stored file, which the agent can rewrite. `building`:
 * the digest is not written yet, so it is not checked.
 */
type CheckOptions = { envDir?: string; lockFile?: string; probe?: ProbeFn; building?: boolean; baseline?: EnvDigest };
interface CheckStart { envDir: string; python: string; lockText: string; pins: LockPin[]; before: EnvDigest | null; options: CheckOptions }

/** Everything before the interpreter runs: a finished check when it already fails, else what the rest needs. */
function checkStart(options: CheckOptions): { done: EnvCheck } | { start: CheckStart } {
  const envDir = options.envDir ?? pythonEnvDir();
  const python = envPython(envDir);
  let lockText: string;
  let pins: LockPin[];
  try {
    lockText = normalizeLock(readFileSync(options.lockFile ?? LOCK_FILE, 'utf8'));
    pins = parseLock(lockText);
  } catch (e) {
    return { done: { ok: false, python, problems: [`lock: ${(e as Error).message}`], info: null, digest: null } };
  }
  // First what Node alone can check; nothing from the environment runs unless that passes.
  const files = !options.probe && !options.building;
  let before: EnvDigest | null = null;
  if (files) {
    const fs = filesystemProblems(envDir, options.baseline);
    if (fs.problems.length > 0) return { done: { ok: false, python, problems: fs.problems, info: null, digest: null } };
    before = fs.digest;
  }
  // lstat only (never opens or follows): whether the interpreter entry is there. It is a link to the host interpreter.
  if (!options.probe && !lexists(python)) return { done: { ok: false, python, problems: [`no interpreter at ${python}; run pnpm bench:python-env`], info: null, digest: null } };
  return { start: { envDir, python, lockText, pins, before, options } };
}

export function checkPythonEnv(options: CheckOptions = {}): EnvCheck {
  const s = checkStart(options);
  if ('done' in s) return s.done;
  let p: Probe;
  try { p = (options.probe ?? probePython)(s.start.python); } catch (e) { return { ok: false, python: s.start.python, problems: [(e as Error).message], info: null, digest: null }; }
  return checkFinish(s.start, p);
}

/** `checkPythonEnv` with the interpreter started tracked (see `runTracked`): a signal stops its process group. */
export async function checkPythonEnvTracked(options: Omit<CheckOptions, 'probe'> = {}): Promise<EnvCheck> {
  const s = checkStart(options);
  if ('done' in s) return s.done;
  let p: Probe;
  try { p = await probePythonTracked(s.start.python); } catch (e) { return { ok: false, python: s.start.python, problems: [(e as Error).message], info: null, digest: null }; }
  return checkFinish(s.start, p);
}

function checkFinish({ envDir, python, lockText, pins, before, options }: CheckStart, p: Probe): EnvCheck {
  const problems: string[] = [];
  const minor = p.version.split('.').slice(0, 2).join('.');
  if (!(SUPPORTED_PYTHON as readonly string[]).includes(minor)) problems.push(`Python ${p.version} is not supported (supported: ${SUPPORTED_PYTHON.join(', ')})`);
  const notOurs = notOurVenv(envDir, p, !options.probe);
  if (notOurs !== null) problems.push(`${python} is not a virtual environment made by pnpm bench:python-env: ${notOurs}`);
  const want = expectedPackages(pins, p.version);
  const have: Record<string, string> = {};
  for (const [n, v] of Object.entries(p.packages)) if (!TOOLING.has(normalizeName(n))) have[normalizeName(n)] = v;
  for (const [n, v] of Object.entries(want)) {
    if (have[n] === undefined) problems.push(`${n} ${v} is locked but not installed`);
    else if (have[n] !== v) problems.push(`${n} is ${have[n]}, the lock pins ${v}`);
  }
  for (const [n, v] of Object.entries(have)) if (want[n] === undefined) problems.push(`${n} ${v} is installed but not in the lock`);
  for (const [m, err] of Object.entries(p.modules)) if (err !== null) problems.push(`import ${m} failed: ${err}`);
  problems.push(...locationProblems(envDir, p));
  if (options.building) { const c = cfgProblem(envDir); if (c !== null) problems.push(c); }
  // The interpreter ran: the files must be exactly what they were before it started.
  if (before !== null) {
    let after: string | null = null;
    try { after = envDigest(envDir); } catch (e) { problems.push(`${envDir} cannot be checked after its interpreter ran: ${(e as Error).message}`); }
    if (after !== null && after !== before.sha256) problems.push(`files in ${envDir} changed while its interpreter ran`);
  }
  const packages: Record<string, string> = {};
  for (const n of Object.keys(have).sort()) packages[n] = have[n]!;
  const ok = problems.length === 0;
  return { ok, python: p.executable, problems, info: { version: p.version, packages, lock_sha256: sha256Hex(lockText), env_sha256: before?.sha256 ?? null }, digest: ok ? before : null };
}

/**
 * The only way a PATH is built for a process the runner starts. Keeps the host entries that are
 * absolute and whose real path lies outside every `forbidden` directory (the Python environment, the
 * runs root, work directories); an empty or relative entry would mean the current directory.
 */
export function runnerPath(path: string | undefined, forbidden: string[]): string {
  const roots = forbidden.map((d) => realish(d));
  // An entry with ".." after a symlink (see ambiguousDotDot) is dropped, never kept and never an error:
  // host PATH entries are not the user's direct argument, and without them the agent lookup and every
  // child see only entries that mean the same place to the text and to the kernel.
  return (path ?? '').split(delimiter).filter((d) => d !== '' && isAbsolute(d) && ambiguousDotDot(d, sep) === null && !roots.some((r) => inside(realish(d), r))).join(delimiter);
}

/**
 * The agent's Python variables: the environment's `bin` first on PATH, exactly once, before the clean
 * host PATH (`runnerPath`, which drops every other entry inside the environment), `VIRTUAL_ENV` set,
 * and user site-packages off. PYTHONPATH and PYTHONHOME are never passed (see ENV_PASS).
 */
export function pythonEnvVars(envDir: string, path: string | undefined, forbidden: string[] = []): Record<string, string> {
  const rest = runnerPath(path, [envDir, ...forbidden]);
  return { PATH: rest ? `${envBin(envDir)}${delimiter}${rest}` : envBin(envDir), VIRTUAL_ENV: envDir, PYTHONNOUSERSITE: '1' };
}
