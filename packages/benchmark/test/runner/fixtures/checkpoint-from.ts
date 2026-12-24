// Sends itself SIGTERM from one kind of caller, chosen by argv, then awaits `checkpoint` there and
// prints whether the handler had run when it resolved: `seen` or `missed`. No timing is involved.
// Callers: microtask, timer, immediate, io (after an awaited fs.promises read, the review's case).
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { checkpoint } from '../../../src/runner/interrupt.ts';

let seen = false;
process.on('SIGTERM', () => { seen = true; });
const probe = async () => {
  process.kill(process.pid, 'SIGTERM');
  await checkpoint();
  process.stdout.write(seen ? 'seen\n' : 'missed\n');
};
const from = process.argv[2];
if (from === 'microtask') queueMicrotask(() => void probe());
else if (from === 'timer') setTimeout(() => void probe(), 0);
else if (from === 'immediate') setImmediate(() => void probe());
else if (from === 'io') void readFile(fileURLToPath(import.meta.url)).then(probe);
else throw new Error(`unknown caller ${from}`);
