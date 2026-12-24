// pnpm bench:python-env [--python <host python3>] [--rebuild] [--check]
// Two paths only. No directory: build the agent's Python virtual environment from nothing, from
// python/requirements.lock with hash checking, and write its marker first and its digest last. A
// directory: verify it, change nothing, and refuse on any difference. The root is created with one
// non-recursive mkdir; if it exists by then, it is only verified. Before each later write the build
// confirms the root is still the directory it created and holds its token. Pip never runs on an existing
// environment and an existing digest is never rewritten. --rebuild removes the directory first, only
// when its marker proves this command made it. --check only verifies (also when nothing exists).
// Exit 0 when the environment matches, 1 when it does not or on refusal, 2 on usage. Every child (the
// host interpreter, venv, pip, the environment's interpreter) runs tracked in its own process group: a
// signal stops that group and the command exits with the signal's status (130, 143, 129). A build
// interrupted midway leaves what a failed one does: a marked directory without digest.
import { existsSync, lstatSync } from 'node:fs';
import { runTracked, startTracked } from './claude-code.ts';
import { checkpoint, exitStatus, interruption, untrackGroup } from './interrupt.ts';
import { platformRefusal } from './platform.ts';
import { envPathProblems } from './user-paths.ts';
import { checkPythonEnvTracked, claimEnvDir, claimLost, envPython, LOCK_FILE, notOurVenv, OWNER_FILE, ownedByUs, probePythonTracked, pythonEnvDir, REBUILD_HINT, removeOwnedEnv, runnerPath, setEnvWritable, SUPPORTED_PYTHON, writeEnvDigest } from './python-env.ts';

const USAGE = 'usage: pnpm bench:python-env [--python <python3>] [--rebuild | --check]';
/** Thrown to end `main` with an exit status; the status is set only on the single exit path at the end. */
class Exit {
  readonly status: number;
  constructor(status: number) { this.status = status; }
}

const args = process.argv.slice(2);
let host = 'python3';
let checkOnly = false;
let rebuild = false;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--python' && args[i + 1] !== undefined) host = args[++i]!;
  else if (args[i] === '--check') checkOnly = true;
  else if (args[i] === '--rebuild') rebuild = true;
  else {
    process.stderr.write(`unknown argument ${args[i]}\n${USAGE}\n`);
    process.exit(2);
  }
}
if (checkOnly && rebuild) {
  process.stderr.write(`--check and --rebuild do not go together\n${USAGE}\n`);
  process.exit(2);
}
// Before anything is read, started or written: the environment exists only on the supported platforms.
const refused = platformRefusal('pnpm bench:python-env');
if (refused !== null) {
  process.stderr.write(`${refused}\n`);
  process.exit(2);
}

// Before the directory is used for anything (a --rebuild removes it): a path with ".." after a symlink
// names one directory to the text and another to the kernel, so it is refused.
const pathProblems = envPathProblems(process.env, process.platform, false);
if (pathProblems.length > 0) {
  process.stderr.write(`${pathProblems.join('\n')}\n${USAGE}\n`);
  process.exit(2);
}

// Only PATH (without the environment directory, nor any empty or relative entry) and HOME, plus switches that keep pip off user config and the user site, and make pip refuse
// to run outside a virtual environment (a second lock beside the proof below).
const envDir = pythonEnvDir();
const env = { PATH: runnerPath(process.env.PATH, [envDir]), HOME: process.env.HOME ?? '', PIP_CONFIG_FILE: '/dev/null', PYTHONNOUSERSITE: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1', PIP_REQUIRE_VIRTUALENV: '1' };

function fail(text: string): never {
  process.stderr.write(`${text}\n`);
  throw new Exit(1);
}

/** Runs `cmd` tracked, its output on this terminal; resolves with its exit code, or why it did not run or finish. */
function runInherit(cmd: string, argv: string[]): Promise<{ code: number | null; error: string | null }> {
  return new Promise((done) => {
    if (interruption() !== null) { done({ code: null, error: 'not started: interrupted' }); return; }
    let child;
    try { child = startTracked(cmd, argv, { env, stdio: ['ignore', 'inherit', 'inherit'] }); } catch (e) { done({ code: null, error: (e as Error).message }); return; }
    const pid = child.pid;
    let finished = false;
    const finish = (code: number | null, error: string | null) => {
      if (finished) return;
      finished = true;
      // Reap what it left in its group, then forget the group.
      if (pid !== undefined) { try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ } untrackGroup(pid); }
      done({ code, error });
    };
    child.on('error', (e) => finish(null, e.message));
    child.on('exit', (c, sig) => finish(c, sig ? `killed by ${sig}` : null));
  });
}

async function step(cmd: string, argv: string[]): Promise<void> {
  const r = await runInherit(cmd, argv);
  if (r.error !== null || r.code !== 0) fail(`failed: ${cmd} ${argv.join(' ')}${r.error !== null ? `: ${r.error}` : ''}`);
}

async function minorOf(python: string): Promise<string> {
  const r = await runTracked(python, ['-I', '-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], env, 60_000);
  if (r.error !== null || r.code !== 0) fail(`${python} is not usable: ${r.error ?? r.stderr.trim()}`);
  return r.stdout.trim();
}

const exists = (): boolean => { try { lstatSync(envDir); return true; } catch { return false; } };

async function verify(): Promise<never> {
  const check = await checkPythonEnvTracked();
  if (!check.ok) {
    for (const p of check.problems) process.stderr.write(`FAIL ${p}\n`);
    const how = ownedByUs(envDir) ? REBUILD_HINT : `${envDir} has no marker from this command, so it will not remove it: remove it yourself or set UGAS_BENCH_PYTHON_ENV to another directory, then run pnpm bench:python-env`;
    fail(`the environment does not match ${LOCK_FILE}; nothing was changed. To fix it, ${how}`);
  }
  const info = check.info!;
  process.stdout.write(`PASS ${check.python}: Python ${info.version}; ${Object.entries(info.packages).map(([n, v]) => `${n} ${v}`).join(', ')}; lock sha256 ${info.lock_sha256}\n`);
  process.stdout.write(`${envDir} is up to date\n`);
  throw new Exit(0);
}

/** Stops before the next write or child once a signal was seen. */
async function goOn(): Promise<void> {
  const stop = await checkpoint();
  if (stop !== null) fail(`interrupted (${stop.reason}); stopped, nothing more was written`);
}

async function main(): Promise<void> {
  if (checkOnly || (exists() && !rebuild)) await verify();

  if (rebuild && exists()) {
    if (!ownedByUs(envDir)) fail(`${envDir} holds no ${OWNER_FILE} marker from pnpm bench:python-env, so it is left as it is. Remove it yourself or set UGAS_BENCH_PYTHON_ENV to another directory.`);
    try { removeOwnedEnv(envDir); } catch (e) { fail(`could not remove ${envDir}: ${(e as Error).message}`); }
    process.stdout.write(`removed ${envDir}\n`);
  }

  // Build from nothing. The marker goes in first, so a build that stops midway can be removed with
  // --rebuild; the digest goes in last, so such a build is never taken for a finished environment.
  const minor = await minorOf(host);
  if (!(SUPPORTED_PYTHON as readonly string[]).includes(minor)) fail(`${host} is Python ${minor}; supported: ${SUPPORTED_PYTHON.join(', ')}. Pass --python <path>.`);
  await goOn();
  let claim;
  try { claim = claimEnvDir(envDir); } catch (e) { fail(`cannot create ${envDir}: ${(e as Error).message}`); }
  // Created by someone else since the check above: verify only, touch nothing.
  if (claim === null) { await verify(); return; }
  const owned = claim;
  const still = async (): Promise<void> => { await goOn(); const lost = claimLost(owned); if (lost !== null) fail(`${lost}; stopped, nothing more was written`); };
  // No --system-site-packages: the check requires include-system-site-packages = false.
  await still();
  await step(host, ['-I', '-m', 'venv', envDir]);
  await still();
  const py = envPython(envDir);
  if (!existsSync(py)) fail(`no interpreter at ${py} after creating the environment`);
  let probe;
  try { probe = await probePythonTracked(py); } catch (e) { fail((e as Error).message); }
  const why = notOurVenv(envDir, probe);
  if (why !== null) fail(`${envDir} is not a virtual environment: ${why}`);
  // Hashes required, wheels only (nothing is built), no dependency resolution beyond the lock, public PyPI only.
  await still();
  await step(py, ['-I', '-m', 'pip', 'install', '--require-hashes', '--only-binary', ':all:', '--no-deps', '--no-input', '--index-url', 'https://pypi.org/simple', '-r', LOCK_FILE]);
  await still();
  const built = await checkPythonEnvTracked({ building: true });
  if (!built.ok) {
    for (const p of built.problems) process.stderr.write(`FAIL ${p}\n`);
    fail(`the new environment does not match ${LOCK_FILE}; it holds no digest, so it is not trusted. ${REBUILD_HINT}`);
  }
  // The digest, once, then no write permission: a speed bump against changes, not a barrier.
  await still();
  writeEnvDigest(envDir);
  await still();
  setEnvWritable(envDir, false);
  await verify();
}

// The single exit path: all work, then one checkpoint, then the status, from the interruption if there was one.
let status: number;
try {
  await main();
} catch (e) {
  if (e instanceof Exit) status = e.status;
  else {
    process.stderr.write(`error: ${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
    status = 1;
  }
}
const stop = await checkpoint();
process.exit(stop === null ? status! : exitStatus(stop));
