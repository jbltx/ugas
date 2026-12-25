// Preloaded into the real CLI by the interrupt tests: the runner sends itself SIGTERM from inside one
// step, chosen by UGAS_TEST_SIGNAL_AT, so a test needs no timing. `agent`: as the fake agent finishes
// copying its files, before the snapshot; `grade`: on the grader's first read of the snapshot;
// `summary`: just after the rename that publishes `summary.json`, the CLI's last synchronous step;
// `spawn`: just after the first child started in its own process group (a tracked child), whose pid
// goes to the file UGAS_TEST_SPAWN_PID names.
import cp from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { sep } from 'node:path';

const at = process.env.UGAS_TEST_SIGNAL_AT;
let sent = false;
const send = () => {
  if (sent) return;
  sent = true;
  process.kill(process.pid, 'SIGTERM');
};
if (at === 'agent') {
  const cpSync = fs.cpSync;
  fs.cpSync = ((src: string, dest: string, ...rest: unknown[]) => {
    (cpSync as (...a: unknown[]) => void)(src, dest, ...rest);
    if (String(dest).endsWith(`${sep}ugas`)) send();
  }) as typeof fs.cpSync;
}
if (at === 'grade') {
  const readFileSync = fs.readFileSync;
  fs.readFileSync = ((path: unknown, ...rest: unknown[]) => {
    if (typeof path === 'string' && path.includes(`${sep}.snapshot-`)) send();
    return (readFileSync as (...a: unknown[]) => unknown)(path, ...rest);
  }) as typeof fs.readFileSync;
}
if (at === 'summary') {
  const renameSync = fs.renameSync;
  fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
    renameSync(from, to);
    if (String(to).endsWith(`${sep}summary.json`)) send();
  }) as typeof fs.renameSync;
}
if (at === 'spawn') {
  const spawn = cp.spawn;
  cp.spawn = ((...a: unknown[]) => {
    const child = (spawn as (...x: unknown[]) => ReturnType<typeof cp.spawn>)(...a);
    if ((a[2] as { detached?: boolean } | undefined)?.detached === true && !sent) {
      // The group to check afterwards, written before the signal so the test knows it whatever happens next.
      if (process.env.UGAS_TEST_SPAWN_PID !== undefined && child.pid !== undefined) fs.writeFileSync(process.env.UGAS_TEST_SPAWN_PID, String(child.pid));
      send();
    }
    return child;
  }) as typeof cp.spawn;
}
syncBuiltinESMExports();
