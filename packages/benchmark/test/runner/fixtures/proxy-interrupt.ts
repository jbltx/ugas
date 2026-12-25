// A runner-like process for the interrupt test: installs the handlers, starts a proxy to a stand-in, prints
// both ports, and waits for an interruption. Once it sees one, it tries its own proxy port and prints whether
// the handler had already closed it, then exits through `exitIfInterrupted`.
import { connect, createServer } from 'node:net';
import { checkpoint, exitIfInterrupted, installInterruptHandlers } from '../../../src/runner/interrupt.ts';
import { startProxy } from '../../../src/runner/proxy.ts';

installInterruptHandlers({ graceMs: 100, recordMs: 60_000, say: () => {} });
const up = createServer((c) => { c.on('error', () => c.destroy()); c.pipe(c); });
await new Promise<void>((r) => up.listen(0, '127.0.0.1', r));
const upPort = (up.address() as { port: number }).port;
const proxy = await startProxy({ allow: { entries: [{ host: 'listed.test', port: upPort, reason: 't' }] }, resolve: async () => ['127.0.0.1'], addressCheck: () => null });
process.stdout.write(`${proxy.port} ${upPort}\n`);
while ((await checkpoint()) === null) await new Promise((r) => setTimeout(r, 20));
const open = await new Promise<boolean>((done) => { const s = connect(proxy.port, '127.0.0.1'); s.on('connect', () => { s.destroy(); done(true); }); s.on('error', () => done(false)); });
process.stdout.write(open ? 'proxy still open\n' : 'proxy closed\n');
up.close();
exitIfInterrupted();
