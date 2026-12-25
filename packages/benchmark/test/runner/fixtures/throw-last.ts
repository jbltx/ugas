// Installs the runner's interrupt handlers, then throws from the last callback that keeps Node alive.
// Nothing else is pending, so if the handler left the exit status unset Node would exit 0.
import { installInterruptHandlers } from '../../../src/runner/interrupt.ts';

installInterruptHandlers({ graceMs: 100, recordMs: 60_000, say: (line) => process.stderr.write(`${line}\n`) });
setTimeout(() => { throw new Error('boom'); }, 0);
