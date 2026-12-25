// The run's allow-list proxy, offline: stand-in servers on loopback, an allow list made for each test, and
// the resolver seam pointing a listed name at the stand-in. Works on Linux and macOS alike.
import { createHash } from 'node:crypto';
import { connect, createServer, Socket, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { EARLY_LIMIT, LOG_LIMIT, startProxy, type RunProxy } from '../../src/runner/proxy.ts';
import { trackedClosers } from '../../src/runner/interrupt.ts';

const open: Array<{ close(): unknown }> = [];
afterEach(async () => { for (const o of open.splice(0)) await o.close(); });

/** An echo server on 127.0.0.1, port chosen by the system. */
async function echo(): Promise<{ port: number; close(): Promise<void>; hits: () => number }> {
  let hits = 0;
  const conns = new Set<Socket>();
  const s: Server = createServer((c) => { hits += 1; conns.add(c); c.on('error', () => c.destroy()); c.pipe(c); });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const port = (s.address() as { port: number }).port;
  const h = { port, hits: () => hits, close: () => new Promise<void>((r) => { s.close(() => r()); for (const c of conns) c.destroy(); }) };
  open.push(h);
  return h;
}

/** Sends `request` to the proxy and resolves with the first response line, and the socket still open. */
function ask(p: RunProxy, request: string): Promise<{ line: string; sock: Socket; rest: string }> {
  return new Promise((done, fail) => {
    const sock = connect(p.port, '127.0.0.1');
    let buf = '';
    sock.on('error', fail);
    sock.on('data', function onData(d) {
      buf += d.toString('latin1');
      const end = buf.indexOf('\r\n\r\n');
      if (end === -1) return;
      sock.off('data', onData);
      done({ line: buf.split('\r\n')[0]!, sock, rest: buf.slice(end + 4) });
    });
    sock.on('end', () => { if (!buf.includes('\r\n\r\n')) fail(new Error(`closed after ${JSON.stringify(buf)}`)); });
    sock.write(request);
  });
}

async function proxyFor(port: number, extra: Partial<Parameters<typeof startProxy>[0]> = {}): Promise<RunProxy> {
  const p = await startProxy({
    allow: { entries: [{ host: 'listed.test', port, reason: 'test' }] },
    resolve: async (h) => (h === 'listed.test' ? ['127.0.0.1'] : []),
    addressCheck: () => null,
    ...extra,
  });
  open.push(p);
  return p;
}

const roundTrip = (sock: Socket, text: string): Promise<string> => new Promise((done) => {
  let got = '';
  sock.on('data', (d) => { got += d.toString(); if (got.length >= text.length) done(got); });
  sock.write(text);
});

describe('allow-list proxy', () => {
  it('listens on loopback on a system-chosen port and opens a tunnel to a listed host, counting bytes only', async () => {
    const up = await echo();
    const p = await proxyFor(up.port);
    expect(p.url).toBe(`http://127.0.0.1:${p.port}`);
    const r = await ask(p, `CONNECT listed.test:${up.port} HTTP/1.1\r\nHost: listed.test:${up.port}\r\nX-Secret: never-kept\r\n\r\n`);
    expect(r.line).toBe('HTTP/1.1 200 Connection Established');
    expect(await roundTrip(r.sock, 'hello')).toBe('hello');
    r.sock.destroy();
    const log = p.log();
    expect(log).toEqual([{ host: 'listed.test', port: up.port, verdict: 'allowed', reason: 'tunnel', bytes_up: 5, bytes_down: 5 }]);
    expect(JSON.stringify(log)).not.toContain('never-kept');
  });

  it('refuses an unlisted host, another port of a listed host and an IP literal, before any connection', async () => {
    const up = await echo();
    const p = await proxyFor(up.port);
    expect((await ask(p, 'CONNECT example.com:443 HTTP/1.1\r\n\r\n')).line).toBe('HTTP/1.1 403 Forbidden');
    expect((await ask(p, `CONNECT listed.test:${up.port + 1 > 65535 ? 1 : up.port + 1} HTTP/1.1\r\n\r\n`)).line).toBe('HTTP/1.1 403 Forbidden');
    expect((await ask(p, `CONNECT 127.0.0.1:${up.port} HTTP/1.1\r\n\r\n`)).line).toBe('HTTP/1.1 403 Forbidden');
    expect((await ask(p, `CONNECT [::1]:${up.port} HTTP/1.1\r\n\r\n`)).line).toMatch(/^HTTP\/1\.1 (400|403) /);
    expect((await ask(p, 'CONNECT 2130706433:443 HTTP/1.1\r\n\r\n')).line).toBe('HTTP/1.1 403 Forbidden');
    expect(up.hits()).toBe(0);
    const hosts = p.log().map((e) => [e.host, e.verdict]);
    expect(hosts).toEqual([['example.com', 'refused'], ['listed.test', 'refused'], ['<ip literal>', 'refused'], ['<ip literal>', 'refused'], ['<ip literal>', 'refused']]);
    expect(JSON.stringify(p.log())).not.toContain('127.0.0.1');
  });

  it('keeps a bounded log however many requests come, and still counts every one', async () => {
    const p = await proxyFor(443);
    const n = LOG_LIMIT + 20;
    for (let i = 0; i < n; i += 1) expect((await ask(p, `CONNECT h${i}.test:443 HTTP/1.1\r\n\r\n`)).line).toBe('HTTP/1.1 403 Forbidden');
    expect(p.log()).toHaveLength(LOG_LIMIT);
    const c = p.contacts();
    expect(c.reduce((s, x) => s + x.count, 0)).toBe(n);
    expect(c.every((x) => x.verdict === 'refused')).toBe(true);
    expect(c[c.length - 1]).toMatchObject({ host: '<other>', verdict: 'refused' });
  });

  it('refuses a plain HTTP request without keeping its target', async () => {
    const up = await echo();
    const p = await proxyFor(up.port);
    const r = await ask(p, 'GET http://listed.test/secret-path HTTP/1.1\r\nHost: listed.test\r\n\r\n');
    expect(r.line).toBe('HTTP/1.1 405 Method Not Allowed');
    expect(p.log()).toEqual([{ host: '<not CONNECT>', port: null, verdict: 'refused', reason: 'not a CONNECT request', bytes_up: 0, bytes_down: 0 }]);
    expect(up.hits()).toBe(0);
  });

  it('refuses a listed name that resolves to this machine or a private network, with the real address check', async () => {
    const up = await echo();
    const p = await startProxy({ allow: { entries: [{ host: 'listed.test', port: up.port, reason: 't' }] }, resolve: async () => ['8.8.8.8', '127.0.0.1'] });
    open.push(p);
    const r = await ask(p, `CONNECT listed.test:${up.port} HTTP/1.1\r\n\r\n`);
    expect(r.line).toBe('HTTP/1.1 403 Forbidden');
    expect(r.rest).toContain('loopback');
    expect(p.log()[0]).toMatchObject({ host: 'listed.test', verdict: 'refused', reason: 'name resolves to a loopback address' });
    expect(up.hits()).toBe(0);
  });

  it('dials the address it checked, not the name again', async () => {
    const up = await echo();
    const dialled: string[] = [];
    const p = await proxyFor(up.port, { dial: (a, port) => { dialled.push(`${a}:${port}`); return connect(port, a); } });
    const r = await ask(p, `CONNECT LISTED.test:${up.port} HTTP/1.1\r\n\r\n`);
    expect(r.line).toBe('HTTP/1.1 200 Connection Established');
    r.sock.destroy();
    expect(dialled).toEqual([`127.0.0.1:${up.port}`]);
  });

  it('answers 502 when the name does not resolve and when the upstream refuses', async () => {
    const up = await echo();
    const p = await proxyFor(up.port, { resolve: async () => { throw new Error('ENOTFOUND'); } });
    expect((await ask(p, `CONNECT listed.test:${up.port} HTTP/1.1\r\n\r\n`)).line).toBe('HTTP/1.1 502 Bad Gateway');
    const gone = await echo();
    const port = gone.port;
    await gone.close();
    const q = await proxyFor(port);
    expect((await ask(q, `CONNECT listed.test:${port} HTTP/1.1\r\n\r\n`)).line).toBe('HTTP/1.1 502 Bad Gateway');
    expect(q.log()[0]).toMatchObject({ verdict: 'refused', reason: 'upstream connection failed' });
  });

  it('refuses a tunnel over the limit with 503', async () => {
    const up = await echo();
    const p = await proxyFor(up.port, { maxTunnels: 1 });
    const first = await ask(p, `CONNECT listed.test:${up.port} HTTP/1.1\r\n\r\n`);
    expect(first.line).toBe('HTTP/1.1 200 Connection Established');
    expect((await ask(p, `CONNECT listed.test:${up.port} HTTP/1.1\r\n\r\n`)).line).toBe('HTTP/1.1 503 Service Unavailable');
    first.sock.destroy();
  });

  it('closes an idle tunnel', async () => {
    const up = await echo();
    const p = await proxyFor(up.port, { idleMs: 50 });
    const r = await ask(p, `CONNECT listed.test:${up.port} HTTP/1.1\r\n\r\n`);
    await new Promise<void>((done) => r.sock.on('close', () => done()));
    expect(r.sock.destroyed).toBe(true);
  });

  it('is registered for interrupt cleanup while it listens, and close ends every tunnel', async () => {
    const before = trackedClosers();
    const up = await echo();
    const p = await proxyFor(up.port);
    expect(trackedClosers()).toBe(before + 1);
    const r = await ask(p, `CONNECT listed.test:${up.port} HTTP/1.1\r\n\r\n`);
    const ended = new Promise<void>((done) => r.sock.on('close', () => done()));
    await p.close();
    await ended;
    expect(trackedClosers()).toBe(before);
    await expect(new Promise((done, fail) => { const s = connect(p.port, '127.0.0.1'); s.on('connect', () => { s.destroy(); done('connected'); }); s.on('error', fail); })).rejects.toThrow();
  });

  it('refuses a listed name that resolves to an address of this machine, in any spelling', async () => {
    const dialled: string[] = [];
    const p = await startProxy({
      allow: { entries: [{ host: 'listed.test', port: 443, reason: 't' }] },
      resolve: async () => ['2606:4700:0:0::0001'],
      localAddresses: () => ['2606:4700::1'],
      dial: (a) => { dialled.push(a); return new Socket(); },
    });
    open.push(p);
    const r = await ask(p, 'CONNECT listed.test:443 HTTP/1.1\r\n\r\n');
    expect(r.line).toBe('HTTP/1.1 403 Forbidden');
    expect(p.log()).toMatchObject([{ verdict: 'refused', reason: 'name resolves to a this machine address' }]);
    expect(dialled).toEqual([]);
  });

  it('tries the next checked address when one fails, IPv6 and IPv4 interleaved, with one log line', async () => {
    const up = await echo();
    const gone = await echo();
    const dead = gone.port;
    await gone.close();
    const dialled: string[] = [];
    const p = await proxyFor(up.port, {
      resolve: async () => ['2001:db8::1', '2001:db8::2', '192.0.2.1'],
      dial: (a, port) => { dialled.push(a); return connect(a === '2001:db8::2' ? up.port : dead, '127.0.0.1'); },
    });
    const r = await ask(p, `CONNECT listed.test:${up.port} HTTP/1.1\r\n\r\n`);
    expect(r.line).toBe('HTTP/1.1 200 Connection Established');
    expect(await roundTrip(r.sock, 'hi')).toBe('hi');
    r.sock.destroy();
    expect(dialled).toEqual(['2001:db8::1', '192.0.2.1', '2001:db8::2']);
    expect(p.log()).toEqual([{ host: 'listed.test', port: up.port, verdict: 'allowed', reason: 'tunnel', bytes_up: 2, bytes_down: 2 }]);
  });

  it('answers 504 when no address answers within the one deadline, and destroys every attempt', async () => {
    const made: Socket[] = [];
    const p = await proxyFor(443, { connectTimeoutMs: 50, resolve: async () => ['2001:db8::1', '192.0.2.1'], dial: () => { const s = new Socket(); made.push(s); return s; } });
    expect((await ask(p, 'CONNECT listed.test:443 HTTP/1.1\r\n\r\n')).line).toBe('HTTP/1.1 504 Gateway Timeout');
    expect(made.length).toBe(1);
    expect(made.every((s) => s.destroyed)).toBe(true);
    expect(p.log()).toMatchObject([{ verdict: 'refused', reason: 'upstream did not answer in time' }]);
  });

  it('destroys a pending upstream when its client leaves, and never holds more upstreams than the limit', async () => {
    let live = 0;
    let peak = 0;
    const made: Socket[] = [];
    let called: () => void = () => {};
    const p = await proxyFor(443, {
      maxTunnels: 1,
      dial: () => { const s = new Socket(); made.push(s); live += 1; peak = Math.max(peak, live); s.once('close', () => { live -= 1; }); called(); return s; },
    });
    for (let i = 0; i < 3; i += 1) {
      const dialled = new Promise<void>((r) => { called = r; });
      const c = connect(p.port, '127.0.0.1');
      c.on('error', () => {});
      c.write('CONNECT listed.test:443 HTTP/1.1\r\n\r\n');
      await dialled;
      const gone = new Promise<void>((r) => made[i]!.once('close', () => r()));
      c.destroy();
      await gone;
      expect(made[i]!.destroyed).toBe(true);
      // The slot comes back only once both sockets are closed: the bookkeeping says so before the next CONNECT.
      await expect.poll(() => p.handles().tunnels).toBe(0);
    }
    expect(peak).toBe(1);
    await p.close();
    expect(p.handles()).toMatchObject({ sockets: 0, tunnels: 0, timers: 0 });
  });

  it('closing the proxy destroys pending and established tunnels and leaves no open handle', async () => {
    const up = await echo();
    const pending: Socket[] = [];
    let called: () => void = () => {};
    const p = await proxyFor(up.port, {
      resolve: async (h) => (h === 'listed.test' ? ['127.0.0.1'] : ['192.0.2.1']),
      dial: (a, port) => { if (a === '127.0.0.1') return connect(port, a); const s = new Socket(); pending.push(s); called(); return s; },
      allow: { entries: [{ host: 'listed.test', port: up.port, reason: 't' }, { host: 'slow.test', port: 443, reason: 't' }] },
    });
    const est = await ask(p, `CONNECT listed.test:${up.port} HTTP/1.1\r\n\r\n`);
    expect(est.line).toBe('HTTP/1.1 200 Connection Established');
    const dialled = new Promise<void>((r) => { called = r; });
    const c = connect(p.port, '127.0.0.1');
    c.on('error', () => {});
    c.write('CONNECT slow.test:443 HTTP/1.1\r\n\r\n');
    await dialled;
    expect(p.handles().tunnels).toBe(2);
    await p.close();
    expect(p.handles()).toMatchObject({ sockets: 0, tunnels: 0, timers: 0 });
    expect(pending[0]!.destroyed).toBe(true);
    c.destroy();
  });
});

/** A manual clock for the proxy's timers: nothing fires until the test says so. */
function manualTimers(): { timers: { set(fn: () => void, ms: number): unknown; clear(h: unknown): void }; pending: () => number[]; fire: (ms: number) => void } {
  const list = new Map<number, { fn: () => void; ms: number }>();
  let n = 0;
  return {
    timers: { set: (fn, ms) => { n += 1; list.set(n, { fn, ms }); return n; }, clear: (h) => { list.delete(h as number); } },
    pending: () => [...list.values()].map((t) => t.ms),
    fire: (ms) => { for (const [k, t] of [...list]) if (t.ms === ms) { list.delete(k); t.fn(); } },
  };
}

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const payload = (size: number, seed: number): Buffer => { const b = Buffer.alloc(size); for (let i = 0; i < size; i += 1) b[i] = (i * 31 + seed) & 0xff; return b; };
const closed = (s: Socket): Promise<void> => new Promise((r) => { if (s.destroyed) r(); else s.once('close', () => r()); });

/** Reads everything until end, optionally slowly (one chunk per timer turn), and resolves with it. */
function readAll(s: Socket, slow: boolean, first: Buffer = Buffer.alloc(0)): Promise<Buffer> {
  const parts: Buffer[] = [first];
  return new Promise((done) => {
    s.on('data', (d: Buffer) => { parts.push(d); if (slow) { s.pause(); setTimeout(() => s.resume(), 1); } });
    s.on('end', () => done(Buffer.concat(parts)));
  });
}

/** A server that sends `out` and ends, and hashes what it reads until the client's end. */
async function exchange(out: Buffer, slow: boolean): Promise<{ port: number; got: Promise<Buffer>; close(): Promise<void> }> {
  let got!: (b: Buffer) => void;
  const gotP = new Promise<Buffer>((r) => { got = r; });
  const conns = new Set<Socket>();
  const s = createServer({ allowHalfOpen: true }, (c) => { conns.add(c); c.on('error', () => c.destroy()); void readAll(c, slow).then(got); c.end(out); });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const h = { port: (s.address() as { port: number }).port, got: gotP, close: () => new Promise<void>((r) => { s.close(() => r()); for (const c of conns) c.destroy(); }) };
  open.push(h);
  return h;
}

describe('tunnel life cycle', () => {
  for (const slowSide of ['client', 'upstream'] as const) {
    it(`relays several megabytes each way exactly with a slow ${slowSide} reader, and logs the bytes written`, async () => {
      const down = payload(6 * 1024 * 1024, 7);
      const upData = payload(5 * 1024 * 1024 + 13, 3);
      const srv = await exchange(down, slowSide === 'upstream');
      const p = await proxyFor(srv.port);
      const r = await ask(p, `CONNECT listed.test:${srv.port} HTTP/1.1\r\n\r\n`);
      expect(r.line).toBe('HTTP/1.1 200 Connection Established');
      const got = readAll(r.sock, slowSide === 'client', Buffer.from(r.rest, 'latin1'));
      r.sock.end(upData);
      expect(sha(await got)).toBe(sha(down));
      expect(sha(await srv.got)).toBe(sha(upData));
      await expect.poll(() => p.handles().tunnels).toBe(0);
      expect(p.log()).toEqual([{ host: 'listed.test', port: srv.port, verdict: 'allowed', reason: 'tunnel', bytes_up: upData.length, bytes_down: down.length }]);
    });
  }

  it('passes on every byte when the upstream ends first with data still queued for a slow client', async () => {
    const down = payload(8 * 1024 * 1024, 11);
    const conns = new Set<Socket>();
    // The upstream sends everything and ends at once; the client reads one chunk per timer turn, so the proxy
    // always has bytes queued for it when the upstream's end arrives.
    const s = createServer({ allowHalfOpen: true }, (c) => { conns.add(c); c.on('error', () => c.destroy()); c.resume(); c.end(down); });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    open.push({ close: () => new Promise<void>((r) => { s.close(() => r()); for (const c of conns) c.destroy(); }) });
    const port = (s.address() as { port: number }).port;
    const p = await proxyFor(port);
    const r = await ask(p, `CONNECT listed.test:${port} HTTP/1.1\r\n\r\n`);
    const got = readAll(r.sock, true, Buffer.from(r.rest, 'latin1'));
    r.sock.on('close', () => { r.sock.emit('end'); });
    const all = await got;
    expect(all.length).toBe(down.length);
    expect(sha(all)).toBe(sha(down));
    r.sock.end();
    await expect.poll(() => p.handles().tunnels).toBe(0);
    expect(p.log()[0]).toMatchObject({ bytes_down: down.length });
  });

  it('passes a client half-close on and still carries the reply', async () => {
    const s = createServer({ allowHalfOpen: true }, (c) => { let got = ''; c.on('data', (d) => { got += d; }); c.on('end', () => c.end(`pong:${got}`)); });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    open.push({ close: () => new Promise<void>((r) => s.close(() => r())) });
    const port = (s.address() as { port: number }).port;
    const p = await proxyFor(port);
    const r = await ask(p, `CONNECT listed.test:${port} HTTP/1.1\r\n\r\n`);
    const got = readAll(r.sock, false, Buffer.from(r.rest, 'latin1'));
    r.sock.end('ping');
    expect((await got).toString()).toBe('pong:ping');
    await expect.poll(() => p.handles()).toMatchObject({ tunnels: 0, upstreams: 0 });
  });

  it('starts the next address after the stagger when the first never answers, and destroys the loser', async () => {
    const up = await echo();
    const clock = manualTimers();
    const hung: Socket[] = [];
    let dialled!: () => void;
    const first = new Promise<void>((r) => { dialled = r; });
    const p = await proxyFor(up.port, {
      connectTimeoutMs: 100, staggerMs: 250, attemptTimeoutMs: 5000, timers: clock.timers,
      resolve: async () => ['2001:db8::1', '192.0.2.1'],
      dial: (a, port) => { if (a === '192.0.2.1') return connect(port, '127.0.0.1'); const s = new Socket(); hung.push(s); dialled(); return s; },
    });
    const answer = ask(p, `CONNECT listed.test:${up.port} HTTP/1.1\r\n\r\n`);
    await first;
    expect(clock.pending().sort((a, b) => a - b)).toEqual([100, 250, 5000]);
    clock.fire(250);
    const r = await answer;
    expect(r.line).toBe('HTTP/1.1 200 Connection Established');
    expect(hung[0]!.destroyed).toBe(true);
    expect(clock.pending()).toEqual([]);
    expect(await roundTrip(r.sock, 'ok')).toBe('ok');
    r.sock.destroy();
  });

  it('refuses and destroys a client that floods before the answer, holding no more than the limit', async () => {
    const p = await proxyFor(443, { connectTimeoutMs: 60_000, dial: () => new Socket() });
    const c = connect(p.port, '127.0.0.1');
    c.on('error', () => {});
    c.write('CONNECT listed.test:443 HTTP/1.1\r\n\r\n');
    const big = Buffer.alloc(64 * 1024, 1);
    for (let i = 0; i < 16; i += 1) c.write(big);
    await closed(c);
    await expect.poll(() => p.handles()).toMatchObject({ sockets: 0, tunnels: 0, upstreams: 0, buffered: 0 });
    expect(p.handles().bufferedPeak).toBeLessThanOrEqual(EARLY_LIMIT);
    expect(p.log()[0]).toMatchObject({ verdict: 'refused', reason: 'client sent too much before the tunnel was open' });
    expect(p.contacts()).toEqual([{ host: 'listed.test', port: 443, verdict: 'refused', count: 1, bytes_up: 0, bytes_down: 0 }]);
  });

  it('closes a refused connection that keeps sending, reading nothing further and holding no slot', async () => {
    const p = await proxyFor(443, { resolve: async () => { throw new Error('ENOTFOUND'); } });
    const r = await ask(p, 'CONNECT listed.test:443 HTTP/1.1\r\n\r\n');
    expect(r.line).toBe('HTTP/1.1 502 Bad Gateway');
    r.sock.on('error', () => {});
    const big = Buffer.alloc(64 * 1024, 2);
    for (let i = 0; i < 16 && !r.sock.destroyed; i += 1) r.sock.write(big);
    await closed(r.sock);
    await expect.poll(() => p.handles()).toMatchObject({ sockets: 0, tunnels: 0, buffered: 0, timers: 0 });
  });
  it('treats an attempt timeout as a failure: the next address, then 502 when none is left', async () => {
    const clock = manualTimers();
    const made: Socket[] = [];
    let dialled: () => void = () => {};
    const p = await proxyFor(443, { timers: clock.timers, staggerMs: 250, attemptTimeoutMs: 5000, resolve: async () => ['192.0.2.1'], dial: () => { const s = new Socket(); made.push(s); dialled(); return s; } });
    const first = new Promise<void>((r) => { dialled = r; });
    const answer = ask(p, 'CONNECT listed.test:443 HTTP/1.1\r\n\r\n');
    await first;
    clock.fire(5000);
    expect((await answer).line).toBe('HTTP/1.1 502 Bad Gateway');
    expect(made.every((s) => s.destroyed)).toBe(true);
    await expect.poll(() => p.handles()).toMatchObject({ tunnels: 0, upstreams: 0 });
  });

  for (const side of ['client', 'upstream'] as const) {
    it(`destroys both sides at once when the ${side} resets an open tunnel`, async () => {
      const conns: Socket[] = [];
      const s = createServer({ allowHalfOpen: true }, (c) => { conns.push(c); c.on('error', () => {}); c.resume(); });
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      open.push({ close: () => new Promise<void>((r) => { s.close(() => r()); for (const c of conns) c.destroy(); }) });
      const port = (s.address() as { port: number }).port;
      const p = await proxyFor(port);
      const r = await ask(p, `CONNECT listed.test:${port} HTTP/1.1\r\n\r\n`);
      r.sock.on('error', () => {});
      await expect.poll(() => conns.length).toBe(1);
      const other = side === 'client' ? conns[0]! : r.sock;
      // The stand-in upstream keeps its side half open, so its socket sees the proxy leave as an end.
      const otherGone = new Promise<void>((r) => { other.once('end', () => r()); other.once('close', () => r()); });
      if (side === 'client') r.sock.resetAndDestroy(); else conns[0]!.resetAndDestroy();
      await otherGone;
      await expect.poll(() => p.handles()).toMatchObject({ sockets: 0, tunnels: 0, upstreams: 0 });
    });
  }
});

describe('budgets for what a client makes the proxy hold', () => {
  it('holds a lookup slot until the lookup settles, even after its client left, and shares one lookup per name', async () => {
    let calls = 0;
    let answer!: (a: string[]) => void;
    const pending = new Promise<string[]>((r) => { answer = r; });
    const up = await echo();
    const p = await proxyFor(up.port, { maxLookups: 2, resolve: () => { calls += 1; return pending; } });
    for (let i = 0; i < 2; i += 1) {
      const c = connect(p.port, '127.0.0.1');
      c.on('error', () => {});
      c.write(`CONNECT listed.test:${up.port} HTTP/1.1\r\n\r\n`);
      await expect.poll(() => p.handles().lookups).toBe(i + 1);
      c.destroy();
      await expect.poll(() => p.handles().tunnels).toBe(0);
    }
    expect(p.handles().lookups).toBe(2);
    expect((await ask(p, `CONNECT listed.test:${up.port} HTTP/1.1\r\n\r\n`)).line).toBe('HTTP/1.1 503 Service Unavailable');
    expect(p.log().at(-1)).toMatchObject({ verdict: 'refused', reason: 'too many name lookups pending' });
    expect(calls).toBe(1);
    answer(['127.0.0.1']);
    await expect.poll(() => p.handles().lookups).toBe(0);
    const r = await ask(p, `CONNECT listed.test:${up.port} HTTP/1.1\r\n\r\n`);
    expect(r.line).toBe('HTTP/1.1 200 Connection Established');
    // A settled lookup is not kept: the next request resolves the name again.
    expect(calls).toBe(2);
    r.sock.destroy();
  });

  it('destroys a client over the shared limit at accept and counts it in one bucket', async () => {
    const p = await proxyFor(443, { maxClients: 2 });
    const held: Socket[] = [];
    for (let i = 0; i < 2; i += 1) {
      const c = connect(p.port, '127.0.0.1');
      c.on('error', () => {});
      held.push(c);
      await expect.poll(() => p.handles().clients).toBe(i + 1);
    }
    for (let i = 0; i < 3; i += 1) {
      const extra = connect(p.port, '127.0.0.1');
      extra.on('error', () => {});
      await closed(extra);
    }
    expect(p.handles().clients).toBe(2);
    await expect.poll(() => p.contacts()).toEqual([{ host: '<unread>', port: null, verdict: 'refused', count: 3, bytes_up: 0, bytes_down: 0 }]);
    for (const c of held) c.destroy();
    await expect.poll(() => p.handles()).toMatchObject({ sockets: 0, clients: 0 });
  });

  it('destroys a client that does not finish its request head before the header deadline', async () => {
    const clock = manualTimers();
    const p = await proxyFor(443, { timers: clock.timers, headerTimeoutMs: 10_000 });
    const c = connect(p.port, '127.0.0.1');
    c.on('error', () => {});
    c.write('CONNECT listed.te');
    await expect.poll(() => p.handles().clients).toBe(1);
    expect(clock.pending()).toEqual([10_000]);
    clock.fire(10_000);
    await closed(c);
    await expect.poll(() => p.handles()).toMatchObject({ sockets: 0, clients: 0, timers: 0 });
    expect(p.log()).toEqual([{ host: '<unread>', port: null, verdict: 'refused', reason: 'no complete request in time', bytes_up: 0, bytes_down: 0 }]);
  });
});
