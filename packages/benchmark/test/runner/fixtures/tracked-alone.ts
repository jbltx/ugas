// Starts one tracked child, the way the sandbox discovery and probes do, with no interrupt handler
// installed by the caller, then exits with the interruption's status if there was one.
// Usage: node --import signal-at.ts tracked-alone.ts <program>
import { runTracked } from '../../../src/runner/claude-code.ts';
import { exitIfInterrupted } from '../../../src/runner/interrupt.ts';

const r = await runTracked(process.argv[2]!, [], { PATH: process.env.PATH ?? '' }, 60_000);
exitIfInterrupted();
process.stderr.write(`not interrupted: exit ${r.code}\n`);
process.exit(0);
