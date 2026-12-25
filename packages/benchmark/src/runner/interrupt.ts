// What the runner does when it is told to stop. The agent runs in its own process group, so a
// terminal's Ctrl-C or a signal sent to the runner never reaches it: the runner must stop every
// group it started itself (terminate, a short grace period, then kill), let the current run write
// its record as an interrupted runner failure, start no other run, and exit with the conventional
// status. SIGKILL of the runner cannot be handled: the agent's group then survives.
import { constants } from 'node:os';
import { setImmediate as nextImmediate, setTimeout as nextTimer } from 'node:timers/promises';

/** Why the runner is stopping, once it is: the signal, or an uncaught exception. */
export interface Interruption {
  signal: NodeJS.Signals | null;
  reason: string;
}

export const INTERRUPT_SIGNALS: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];

let current: Interruption | null = null;
const groups = new Set<number>();

/** The interruption, or null while the runner runs normally. */
export function interruption(): Interruption | null {
  return current;
}

/**
 * The interruption, once every signal delivered before the call has had its handler run. A signal's
 * handler runs only in the poll phase of the event loop (libuv reads its signal pipe there), and a
 * chain of resolved promises never reaches it: call this, not `interruption`, wherever the runner
 * decides whether to go on, so a signal that arrived during synchronous work is seen.
 *
 * One immediate is not enough: awaited from a poll-phase callback (an I/O continuation), it runs in
 * the check phase of the same iteration, after a poll that may have ended before the signal came.
 * So: a timer, then an immediate. A timer callback runs in a timers phase that begins after this
 * call, whatever phase the call came from; the loop then runs a whole poll phase, which handles the
 * pending signal, before the check phase where an immediate set from that timer runs.
 */
export async function checkpoint(): Promise<Interruption | null> {
  await nextTimer(0);
  await nextImmediate();
  return current;
}

/** A process group the runner started (its leader's pid), to stop if the runner is interrupted. */
export function trackGroup(pid: number): void {
  groups.add(pid);
}

export function untrackGroup(pid: number): void {
  groups.delete(pid);
}

/** The groups tracked now, leaders' pids in the order they were tracked. */
export function trackedGroups(): number[] {
  return [...groups];
}

/**
 * Resources the runner opened that a signal must release (a proxy's listening sockets, its tunnels and
 * timers): each is registered the moment it exists, with a synchronous closer that never throws, and
 * unregistered by the function returned here once its owner released it on its own path.
 */
const closers = new Set<() => void>();

export function trackCloser(close: () => void): () => void {
  closers.add(close);
  return () => { closers.delete(close); };
}

/** How many closers are registered now (tests). */
export function trackedClosers(): number {
  return closers.size;
}

/** Runs and forgets every registered closer, in registration order. Called on interrupt and on the CLI's single exit path. */
export function releaseAll(): void {
  for (const c of [...closers]) { closers.delete(c); c(); }
}

/** Signal every tracked group. Only "no such process" is ignored: the group is already gone. */
function signalGroups(signal: NodeJS.Signals): void {
  for (const pid of groups) {
    try {
      process.kill(-pid, signal);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e;
    }
  }
}

/** True while any process of the group is alive. EPERM means it exists but is not ours to signal. */
function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/** SIGTERM every tracked group, wait until they are gone or `graceMs` passed, then SIGKILL what is left. */
export async function stopGroups(graceMs: number): Promise<void> {
  signalGroups('SIGTERM');
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline && [...groups].some(groupAlive)) await new Promise((r) => setTimeout(r, 50));
  signalGroups('SIGKILL');
}

/** 128 plus the signal number: 130 for SIGINT, 143 for SIGTERM, 129 for SIGHUP. 1 for an exception. */
export function exitStatus(i: Interruption): number {
  return i.signal === null ? 1 : 128 + constants.signals[i.signal];
}

export interface InterruptOptions {
  /** Time between SIGTERM and SIGKILL of the agent's group. */
  graceMs: number;
  /** The most the runner waits, after the groups are stopped, for the current run to write its record. */
  recordMs: number;
  /** Writes a line to stderr. */
  say: (line: string) => void;
}

/** The options in force, or null while no handler is installed. */
let installed: InterruptOptions | null = null;

/** What `ensureInterruptHandlers` installs when no caller installed handlers first. */
export const DEFAULT_INTERRUPT_OPTIONS: InterruptOptions = { graceMs: 5000, recordMs: 60_000, say: (line) => process.stderr.write(`${line}\n`) };

/** True while the handlers are installed. */
export function interruptHandlersInstalled(): boolean {
  return installed !== null;
}

/**
 * Handle SIGINT, SIGTERM, SIGHUP and an uncaught exception the same way: record the interruption,
 * stop every tracked group, and leave the current run time to finish its record, after which the
 * process exits regardless. A second signal kills the groups and exits at once. The main path must
 * call `exitIfInterrupted` (or check `checkpoint`) when it is done. Installed once per process: a
 * second call only replaces the options. Returns a function that removes the handlers.
 */
export function installInterruptHandlers(options: InterruptOptions): () => void {
  const first = installed === null;
  installed = options;
  if (first) {
    for (const s of INTERRUPT_SIGNALS) process.on(s, onSignal);
    process.on('uncaughtException', onError);
    process.on('unhandledRejection', onError);
  }
  return () => {
    if (installed === null) return;
    installed = null;
    for (const s of INTERRUPT_SIGNALS) process.off(s, onSignal);
    process.off('uncaughtException', onError);
    process.off('unhandledRejection', onError);
  };
}

/**
 * Installs the handlers with the default options unless some are installed already. `startTracked`
 * calls it before every child it starts, so no tracked child can ever run without a handler that stops its group.
 */
export function ensureInterruptHandlers(): void {
  if (installed === null) installInterruptHandlers(DEFAULT_INTERRUPT_OPTIONS);
}

function begin(next: Interruption): void {
  const options = installed ?? DEFAULT_INTERRUPT_OPTIONS;
  if (current !== null) {
    signalGroups('SIGKILL');
    releaseAll();
    process.exit(exitStatus(current));
  }
  current = next;
  releaseAll();
  // Now, not at the end of a path that may never be reached: if the last pending callback is the one
  // that threw, Node exits on its own as soon as the groups are stopped, with this status.
  process.exitCode = exitStatus(next);
  options.say(`runner interrupted (${next.reason}): stopping the agent, no further run starts`);
  void stopGroups(options.graceMs).catch((e) => options.say(`runner error: cannot stop the agent: ${(e as Error).message}`)).finally(() => {
    setTimeout(() => {
      options.say('runner interrupted: the current run did not finish its record in time');
      process.exit(exitStatus(next));
    }, options.recordMs).unref();
  });
}

function onSignal(signal: NodeJS.Signals): void {
  begin({ signal, reason: signal });
}

function onError(e: unknown): void {
  (installed ?? DEFAULT_INTERRUPT_OPTIONS).say(`runner error: uncaught: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  begin({ signal: null, reason: 'uncaught exception' });
}

/** Exit with the interruption's status, if there was one. Call when the main path is done. */
export function exitIfInterrupted(): void {
  if (current !== null) process.exit(exitStatus(current));
}
