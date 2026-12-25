import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { exitStatus } from '../../src/runner/interrupt.ts';
import { stubExecutable, tmp } from './helpers.ts';

const HARNESS = fileURLToPath(new URL('./fixtures/interrupt-harness.ts', import.meta.url));
const THROW_LAST = fileURLToPath(new URL('./fixtures/throw-last.ts', import.meta.url));
const CLI = fileURLToPath(new URL('../../src/runner/cli.ts', import.meta.url));
const CHECKPOINT_FROM = fileURLToPath(new URL('./fixtures/checkpoint-from.ts', import.meta.url));
const SIGNAL_AT = fileURLToPath(new URL('./fixtures/signal-at.ts', import.meta.url));
const TRACKED_ALONE = fileURLToPath(new URL('./fixtures/tracked-alone.ts', import.meta.url));

/** Every process group or pid this file started, stopped in `afterEach` whatever the test did. */
const started: number[] = [];
afterEach(() => {
  for (const id of started.splice(0)) {
    try { process.kill(id, 'SIGKILL'); } catch { /* gone */ }
  }
});

const gone = (pid: number): boolean => {
  try { process.kill(pid, 0); return false; } catch (e) { return (e as NodeJS.ErrnoException).code === 'ESRCH'; }
};

/** Polls `check` every 20 ms until it holds or `ms` passed; no fixed sleep decides a result. */
async function until(check: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 20));
  }
  return true;
}

/**
 * A stub agent that ignores SIGTERM, starts a grandchild in its group that ignores SIGTERM too,
 * then writes both pids to `ready` (by rename, so the file is whole when it appears) and waits forever.
 */
function stubbornAgent(ready: string): string {
  return stubExecutable(`
if (process.argv[2] === '--version') { console.log('9.9.9'); process.exit(0); }
const { spawn } = require('node:child_process');
const { writeFileSync, renameSync } = require('node:fs');
process.on('SIGTERM', () => {});
const g = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(`${ready}.tmp`)}, process.pid + ' ' + g.pid);
renameSync(${JSON.stringify(`${ready}.tmp`)}, ${JSON.stringify(ready)});
setInterval(() => {}, 1000);
`);
}

/**
 * A stub agent whose `--version` starts a grandchild in its group that ignores SIGTERM, writes both
 * pids to `ready` and then hangs, as a probe stuck past any signal would.
 */
function hangingVersion(ready: string): string {
  return stubExecutable(`
const { spawn } = require('node:child_process');
const { writeFileSync, renameSync } = require('node:fs');
process.on('SIGTERM', () => {});
const g = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(`${ready}.tmp`)}, process.pid + ' ' + g.pid);
renameSync(${JSON.stringify(`${ready}.tmp`)}, ${JSON.stringify(ready)});
setInterval(() => {}, 1000);
`);
}

/** Starts `args` under Node in its own group, so cleanup can stop it and anything it left by one id. */
function startNode(args: string[], cwd?: string, env?: NodeJS.ProcessEnv): { child: ChildProcess; exit: Promise<{ code: number | null; stderr: string }> } {
  const child = spawn(process.execPath, args, { cwd, env: env ?? process.env, detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  started.push(-child.pid!);
  let stderr = '';
  child.stderr!.on('data', (d: Buffer) => { stderr += d.toString(); });
  const exit = new Promise<{ code: number | null; stderr: string }>((done) => child.on('close', (code) => done({ code, stderr })));
  return { child, exit };
}

function startHarness(stub: string, runsRoot: string, outRoot: string, throwAfter?: string): { child: ChildProcess; exit: Promise<{ code: number | null; stderr: string }> } {
  // Its own group, so cleanup can stop it and anything it left by one id.
  const child = spawn(process.execPath, [HARNESS, stub, runsRoot, outRoot, ...(throwAfter ? [throwAfter] : [])], { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  started.push(-child.pid!);
  let stderr = '';
  child.stderr!.on('data', (d: Buffer) => { stderr += d.toString(); });
  const exit = new Promise<{ code: number | null; stderr: string }>((done) => child.on('close', (code) => done({ code, stderr })));
  return { child, exit };
}

describe.skipIf(process.platform === 'win32')('runner interrupted', () => {
  const cases: Array<[string, NodeJS.Signals | null]> = [['SIGTERM', 'SIGTERM'], ['SIGINT', 'SIGINT'], ['SIGHUP', 'SIGHUP'], ['an uncaught exception', null]];
  for (const [name, signal] of cases) {
    it(`on ${name}: stops the agent's whole group, records the run as interrupted, starts no other run`, async () => {
      const dir = tmp();
      const ready = join(dir, 'ready');
      const runsRoot = tmp('ugas-bench-runs-');
      const outRoot = tmp('ugas-bench-out-');
      const { child, exit } = startHarness(stubbornAgent(ready), runsRoot, outRoot, signal === null ? ready : undefined);
      expect(await until(() => existsSync(ready), 20_000), 'the stub agent started').toBe(true);
      const [agent, grandchild] = readFileSync(ready, 'utf8').split(' ').map(Number) as [number, number];
      started.push(-agent, grandchild);
      if (signal !== null) child.kill(signal);

      const { code, stderr } = await exit;
      expect(code, stderr).toBe(exitStatus({ signal, reason: name }));
      expect(code).toBe(signal === null ? 1 : ({ SIGTERM: 143, SIGINT: 130, SIGHUP: 129 } as Record<string, number>)[signal]);
      // The group leader was reaped by the harness; the grandchild is reaped by init once orphaned.
      expect(await until(() => gone(-agent), 5000), 'no process of the agent group is left').toBe(true);
      expect(await until(() => gone(grandchild), 5000), 'the grandchild is gone').toBe(true);

      const record = JSON.parse(readFileSync(join(outRoot, 'r', 'fireball', '1', 'record.json'), 'utf8'));
      expect(record.run.exit).toBe('error');
      expect(record.run.error).toMatch(/^interrupted \(/);
      expect(existsSync(join(outRoot, 'r', 'fireball', '2'))).toBe(false);
      expect(stderr).toMatch(/run 2: not started: the runner was interrupted/);
    }, 60_000);
  }
});

describe.skipIf(process.platform === 'win32')('runner interrupted, more paths', () => {
  it('exits 1 when an uncaught exception is thrown from the last pending callback', async () => {
    const { code, stderr } = await startNode([THROW_LAST]).exit;
    expect(code, stderr).toBe(1);
    expect(stderr).toMatch(/runner error: uncaught: Error: boom/);
  }, 30_000);

  it('a signal during the driver version probe stops the probe group at once', async () => {
    const dir = tmp();
    const ready = join(dir, 'ready');
    const runsRoot = tmp('ugas-bench-runs-');
    const outRoot = tmp('ugas-bench-out-');
    const { child, exit } = startHarness(hangingVersion(ready), runsRoot, outRoot);
    expect(await until(() => existsSync(ready), 20_000), 'the version probe started').toBe(true);
    const [probe, grandchild] = readFileSync(ready, 'utf8').split(' ').map(Number) as [number, number];
    started.push(-probe, grandchild);
    child.kill('SIGTERM');
    // Well before the probe's own 30 s timeout.
    let done: { code: number | null; stderr: string } | null = null;
    void exit.then((r) => { done = r; });
    expect(await until(() => done !== null, 15_000), 'the runner exited before the probe timeout').toBe(true);
    expect(done!.code, done!.stderr).toBe(143);
    expect(await until(() => gone(-probe), 5000), 'no process of the probe group is left').toBe(true);
    expect(await until(() => gone(grandchild), 5000), 'the grandchild is gone').toBe(true);
    const record = JSON.parse(readFileSync(join(outRoot, 'r', 'fireball', '1', 'record.json'), 'utf8'));
    expect(record.run.driver.version).toBe(null);
    expect(record.run.error).toMatch(/^interrupted \(SIGTERM\)/);
    expect(existsSync(join(outRoot, 'r', 'fireball', '2'))).toBe(false);
  }, 60_000);

  it('a signal after the first record of a real CLI batch starts no further run', async () => {
    const total = 30;
    const runsRoot = tmp('ugas-bench-runs-');
    const outRoot = tmp('ugas-bench-out-');
    const batch = join(outRoot, 'sig', 'fireball');
    const { child, exit } = startNode([CLI, 'run', '--driver', 'fake', '--solution', 'reference', '--task', 'fireball', '--repeat', String(total),
      '--run-id', 'sig', '--runs-dir', runsRoot, '--out', outRoot]);
    expect(await until(() => existsSync(join(batch, '1', 'record.json')), 30_000), 'the first record was written').toBe(true);
    child.kill('SIGTERM');
    const { code, stderr } = await exit;
    expect(code, stderr).toBe(143);
    const records = readdirSync(batch).filter((n) => existsSync(join(batch, n, 'record.json')));
    expect(records.length).toBeLessThan(total);
    expect(stderr).toMatch(/not started: the runner was interrupted \(SIGTERM\)/);
  }, 60_000);

  /** A one-run CLI batch with the fake driver, where the runner signals itself at step `at`. */
  async function signalledBatch(at: 'agent' | 'grade' | 'summary', repeat = 1) {
    const runsRoot = tmp('ugas-bench-runs-');
    const outRoot = tmp('ugas-bench-out-');
    const { exit } = startNode(['--import', SIGNAL_AT, CLI, 'run', '--driver', 'fake', '--solution', 'reference', '--task', 'fireball', '--repeat', String(repeat),
      '--run-id', 'one', '--runs-dir', runsRoot, '--out', outRoot], undefined, { ...process.env, UGAS_TEST_SIGNAL_AT: at });
    const { code, stderr } = await exit;
    const record = JSON.parse(readFileSync(join(outRoot, 'one', 'fireball', '1', 'record.json'), 'utf8'));
    const path = join(outRoot, 'one', 'summary.json');
    return { code, stderr, record, summary: existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null };
  }

  it('a signal before the snapshot of the last run marks that run interrupted and exits 143', async () => {
    const { code, stderr, record } = await signalledBatch('agent');
    expect(code, stderr).toBe(143);
    expect(record.run.exit).toBe('error');
    expect(record.run.error).toMatch(/^interrupted \(SIGTERM\): before the output was snapshotted/);
  }, 60_000);

  it('a signal during the grading of the last run keeps its grade, notes the interruption and exits 143', async () => {
    const { code, stderr, record, summary } = await signalledBatch('grade');
    expect(code, stderr).toBe(143);
    expect(record.run.exit).toBe('ok');
    expect(record.grade.pass).toBe(true);
    expect(record.run.error).toMatch(/the batch was interrupted \(SIGTERM\) after this run was snapshotted/);
    expect(summary.interrupted).toEqual({ signal: 'SIGTERM', reason: 'SIGTERM' });
  }, 60_000);

  it('a signal in the first of 100000 planned runs ends the batch at once: one record, one not-started line, a summary with the counts', async () => {
    const planned = 100_000;
    const { code, stderr, record, summary } = await signalledBatch('grade', planned);
    expect(code, stderr).toBe(143);
    expect(record.run.exit).toBe('ok');
    // Constant work after the interruption: no line, record or error for any run that never started but the first.
    expect(stderr.match(/not started/g) ?? []).toHaveLength(1);
    expect(stderr).toMatch(new RegExp(`fireball fake #2: not started: the runner was interrupted \\(SIGTERM\\); 1 of ${planned} planned runs started`));
    expect(summary.interrupted).toEqual({ signal: 'SIGTERM', reason: 'SIGTERM' });
    expect(summary.batch).toEqual({ planned, started: 1, stopped: 'the runner was interrupted (SIGTERM)' });
    expect(summary.rows[0].runs).toBe(1);
  }, 60_000);

  it('a signal just after the summary is published still exits 143', async () => {
    const { code, stderr, record, summary } = await signalledBatch('summary');
    expect(code, stderr).toBe(143);
    expect(record.run.exit).toBe('ok');
    expect(summary.interrupted).toBe(null);
  }, 60_000);
});

describe.skipIf(process.platform === 'win32')('a signal while a tracked child runs before any caller installed handlers', () => {
  /** Starts `args` with the self-signal preloaded at the first tracked spawn; checks the child's group is gone after the exit. */
  async function signalledAtSpawn(args: (stub: string) => string[], env: NodeJS.ProcessEnv = process.env) {
    const dir = tmp();
    const pidFile = join(dir, 'pid');
    // The signal comes as soon as the child is started, so the stub may never reach its own set-up: only its pid is relied on.
    const stub = hangingVersion(join(dir, 'ready'));
    const { exit } = startNode(['--import', SIGNAL_AT, ...args(stub)], undefined, { ...env, UGAS_TEST_SIGNAL_AT: 'spawn', UGAS_TEST_SPAWN_PID: pidFile });
    let done: { code: number | null; stderr: string } | null = null;
    void exit.then((r) => { done = r; });
    // Well before the child's own timeout: the runner stops its group (SIGTERM, grace, SIGKILL) and exits.
    expect(await until(() => done !== null, 20_000), 'the runner exited before the child timed out').toBe(true);
    const leader = Number(readFileSync(pidFile, 'utf8'));
    started.push(-leader);
    expect(await until(() => gone(-leader), 5000), 'no process of the child group is left').toBe(true);
    return done!;
  }

  it('runTracked alone: the child group is stopped and the process exits 143', async () => {
    const { code, stderr } = await signalledAtSpawn((stub) => [TRACKED_ALONE, stub]);
    expect(code, stderr).toBe(143);
  }, 60_000);

  it('pnpm bench preflight: the version probe group is stopped and the CLI exits 143 through its single exit path', async () => {
    // An empty environment directory: the lock check fails by Node alone, so the first child is the version probe.
    const env = { ...process.env, UGAS_BENCH_PYTHON_ENV: join(tmp(), 'no-env') };
    const { code, stderr } = await signalledAtSpawn((stub) => [CLI, 'preflight', '--claude-bin', stub, '--runs-dir', tmp('ugas-bench-runs-')], env);
    expect(code, stderr).toBe(143);
    expect(stderr).toMatch(/runner interrupted \(SIGTERM\)/);
  }, 60_000);
});

describe.skipIf(process.platform === 'win32')('checkpoint', () => {
  // Its guarantee holds whatever phase of the event loop it is awaited from.
  for (const from of ['microtask', 'timer', 'immediate', 'io']) {
    it(`sees a signal sent just before it, awaited from ${from === 'io' ? 'an I/O continuation' : `a ${from}`}`, async () => {
      const child = spawn(process.execPath, [CHECKPOINT_FROM, from], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      started.push(-child.pid!);
      let out = '';
      child.stdout!.on('data', (d: Buffer) => { out += d.toString(); });
      const code = await new Promise<number | null>((done) => child.on('close', done));
      expect(out.trim()).toBe('seen');
      expect(code).toBe(0);
    }, 30_000);
  }
});

describe('an interrupt releases the run\'s proxy', () => {
  it('SIGTERM closes the listening proxy and its open tunnel before the runner exits with 143', async () => {
    const { connect } = await import('node:net');
    const child = spawn(process.execPath, [fileURLToPath(new URL('./fixtures/proxy-interrupt.ts', import.meta.url))], { stdio: ['ignore', 'pipe', 'inherit'] });
    started.push(child.pid!);
    let out = '';
    child.stdout!.on('data', (d) => { out += d.toString(); });
    expect(await until(() => out.includes('\n'), 20_000)).toBe(true);
    const [proxyPort, upPort] = out.split('\n')[0]!.split(' ').map(Number);
    const tunnel = connect(proxyPort!, '127.0.0.1');
    let reply = '';
    let closed = false;
    tunnel.on('data', (d) => { reply += d.toString(); });
    tunnel.on('close', () => { closed = true; });
    tunnel.on('error', () => {});
    tunnel.write(`CONNECT listed.test:${upPort} HTTP/1.1\r\n\r\n`);
    expect(await until(() => reply.includes('200 Connection Established'), 10_000)).toBe(true);
    const exited = new Promise<number | null>((done) => child.on('exit', (c) => done(c)));
    child.kill('SIGTERM');
    expect(await exited).toBe(exitStatus({ signal: 'SIGTERM', reason: 'SIGTERM' }));
    expect(out).toContain('proxy closed');
    expect(await until(() => closed, 10_000)).toBe(true);
  }, 40_000);
});
