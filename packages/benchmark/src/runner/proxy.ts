// The allow-list proxy one agent run talks through in the "proxied" network mode. It lives in the runner's
// own process, listens on loopback on a port the operating system picks, and answers only
// `CONNECT host:port` for a pair the allow list names exactly. It never reads or keeps a header or a payload:
// what goes through an allowed tunnel is opaque bytes, counted and passed on. It resolves the name itself,
// refuses a name when any answer is special-purpose or this machine's own, and dials only the addresses it checked.
// One proxy per run: its log belongs to that run. It is registered for interrupt cleanup the moment it listens.
import { lookup } from 'node:dns/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { connect, isIP, type Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { Duplex } from 'node:stream';
import { trackCloser } from './interrupt.ts';
import { GATEWAY_PLACEHOLDER } from './gateway.ts';
import { addressProblem, allowed, capContacts, ContactTally, recordedHost, type AllowList, type ProxyLogEntry } from './network.ts';
import type { NetworkContact } from '../result.ts';

/** The timer functions the proxy uses for its own deadlines (attempt, stagger, overall, refusal flush). */
export interface ProxyTimers { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void }

export interface ProxyOptions {
  allow: Pick<AllowList, 'entries'>;
  /** Host names the log and record show as `<gateway>`, never by name (the codex driver's private gateway). */
  hide?: readonly string[];
  /** Tunnels open at once; one more is refused with 503. */
  maxTunnels?: number;
  /** Name lookups pending at once, counted per request until the lookup settles; one more is refused with 503. */
  maxLookups?: number;
  /** Client connections held at once across both listeners; one more is destroyed at accept, before any byte is read. */
  maxClients?: number;
  /** The most a client may take from accept to a complete request head; past it the connection is destroyed. */
  headerTimeoutMs?: number;
  /** A tunnel or connection with no byte either way for this long is closed. Longer than Claude Code's 300 s stream watchdogs. */
  idleMs?: number;
  /** The most the proxy waits for an upstream connection, every address tried included. */
  connectTimeoutMs?: number;
  /** The most one address may take to connect. */
  attemptTimeoutMs?: number;
  /** How long an address may be pending before the next one is dialled alongside it. */
  staggerMs?: number;
  /**
   * Test seams, never set by the CLI: how a name resolves, which addresses are refused, this machine's own
   * addresses (read again for every CONNECT), how an address is dialled, and the clock of the proxy's deadlines.
   */
  resolve?: (host: string) => Promise<string[]>;
  addressCheck?: (address: string) => string | null;
  localAddresses?: () => string[];
  dial?: (address: string, port: number) => Socket;
  timers?: ProxyTimers;
}

/**
 * What the proxy still holds open: sockets (client and upstream), tunnel slots, upstream sockets, timers, the
 * bytes a client sent before its tunnel was open and that the proxy holds now, and the most it ever held at once.
 */
export interface ProxyHandles { sockets: number; clients: number; tunnels: number; lookups: number; upstreams: number; timers: number; buffered: number; bufferedPeak: number }

export interface RunProxy {
  /** The port, the same on 127.0.0.1 and (when the machine has it) ::1. */
  readonly port: number;
  /** `http://127.0.0.1:<port>`: an address, never `localhost`, so nothing has to be resolved to reach it. */
  readonly url: string;
  /** True when ::1 is bound too, so nothing else can take the same port there. */
  readonly ipv6: boolean;
  /** A copy of the first `LOG_LIMIT` requests' log lines, in order (for the probes); later requests are only counted. */
  log(): ProxyLogEntry[];
  /** Every request so far, counted per host, port and verdict and capped for the record (`capContacts`). */
  contacts(): NetworkContact[];
  /** What is still open, from the proxy's own bookkeeping. */
  handles(): ProxyHandles;
  /** Stops listening, destroys every socket it created (pending connections included) and resolves once none is left. Idempotent. */
  close(): Promise<void>;
}

/** The most a client may send after its CONNECT head and before the proxy's answer; past it the connection is refused. */
export const EARLY_LIMIT = 16 * 1024;
/** The most log lines a proxy keeps; past it requests are still counted in its bounded tally, never kept one by one. */
export const LOG_LIMIT = 256;
/** The most checked answers of one name the proxy dials; later answers are not tried. */
export const MAX_ADDRESSES = 8;
/** The host a connection is counted under when the proxy refused it before reading a request. */
export const UNREAD = '<unread>';
/** The longest a refusal waits for its status line to be flushed before the socket is destroyed anyway. */
const REFUSE_FLUSH_MS = 1_000;

const STATUS: Record<number, string> = { 400: 'Bad Request', 403: 'Forbidden', 405: 'Method Not Allowed', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout' };

const defaultLocal = (): string[] => Object.values(networkInterfaces()).flatMap((l) => (l ?? []).map((i) => i.address));

/** The checked answers in dialling order: the first answer's family first, then the two families alternating. */
function interleave(addresses: string[]): string[] {
  const v6 = addresses.filter((a) => isIP(a) === 6);
  const v4 = addresses.filter((a) => isIP(a) !== 6);
  const [x, y] = isIP(addresses[0]!) === 6 ? [v6, v4] : [v4, v6];
  const out: string[] = [];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) { if (i < x.length) out.push(x[i]!); if (i < y.length) out.push(y[i]!); }
  return out.slice(0, MAX_ADDRESSES);
}

const defaultResolve = async (host: string): Promise<string[]> => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
const defaultTimers: ProxyTimers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as NodeJS.Timeout) };

/** The CONNECT target: `name:port`, nothing else (no brackets, no user info, no path). */
const TARGET = /^([A-Za-z0-9.-]{1,253}):([0-9]{1,5})$/;

function listenOn(server: Server, host: string, port: number): Promise<void> {
  return new Promise((done, fail) => {
    const onError = (e: Error) => { server.off('listening', onListening); fail(e); };
    const onListening = () => { server.off('error', onError); done(); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen({ host, port, exclusive: true });
  });
}

const closeServer = (s: Server): Promise<void> => new Promise((done) => { if (!s.listening) { done(); return; } s.close(() => done()); });

/**
 * The life cycle of one allowed CONNECT. Every state is one of these; `connecting` names the addresses being dialled.
 *
 * Effects per event and state (a state not named in a row: the event cannot happen there, or nothing is done):
 *
 * | event                        | accepted / resolving / connecting                 | open / half-closed-*                                       | refusing        |
 * |------------------------------|---------------------------------------------------|------------------------------------------------------------|-----------------|
 * | client data                  | held, up to EARLY_LIMIT in all; past it: refused  | written upstream, client paused while upstream is full     | not read        |
 * |                              | (reason logged) and destroyed at once             |                                                            |                 |
 * | client end                   | client gone: closed                               | open -> half-closed-client: upstream ended after its queue | -               |
 * |                              |                                                   | drains; half-closed-upstream: same, closed once both drain |                 |
 * | client error or reset        | closed                                            | closed (both destroyed, nothing drained)                   | closed          |
 * | upstream connect             | connecting: 200 sent, held bytes written, -> open;| -                                                          | -               |
 * |                              | the other attempts destroyed                      |                                                            |                 |
 * | upstream connect failure     | connecting: next address now; none left and no    | -                                                          | -               |
 * |                              | attempt pending: refusing 502                     |                                                            |                 |
 * | upstream data                | -                                                 | written to the client, upstream paused while client full   | -               |
 * | upstream end                 | -                                                 | open -> half-closed-upstream: client ended after its queue | -               |
 * |                              |                                                   | drains; half-closed-client: same, closed once both drain   |                 |
 * | upstream error or reset      | connecting: as a connect failure                  | closed (both destroyed, nothing drained)                   | -               |
 * | attempt timeout              | connecting: that attempt destroyed (a failure)    | -                                                          | -               |
 * | stagger                      | connecting: next address dialled alongside        | -                                                          | -               |
 * | overall deadline             | refusing 504, every attempt destroyed             | -                                                          | -               |
 * | name answers / fails         | resolving: refusing 403 or 502, or -> connecting  | -                                                          | -               |
 * | idle timeout                 | closed                                            | closed                                                     | closed          |
 * | status flushed / flush bound | -                                                 | -                                                          | closed          |
 * | proxy close                  | closed                                            | closed                                                     | closed          |
 *
 * `refusing`: the status line is written, the client is no longer read, its slot and every attempt are gone; the
 * socket is destroyed once the status is flushed or after REFUSE_FLUSH_MS. `closed`: both sockets destroyed,
 * every timer cleared, the slot released. Destruction without draining is only for errors, resets, timeouts,
 * refusals and proxy close; a clean end is passed on after everything queued is written.
 */
export type TunnelState =
  | { kind: 'accepted' }
  | { kind: 'resolving' }
  | { kind: 'connecting'; addresses: string[] }
  | { kind: 'open' }
  | { kind: 'half-closed-client' }
  | { kind: 'half-closed-upstream' }
  | { kind: 'refusing' }
  | { kind: 'closed' };

/** Starts one run's proxy. Rejects, leaving nothing open, when it cannot listen. */
export async function startProxy(o: ProxyOptions): Promise<RunProxy> {
  const maxTunnels = o.maxTunnels ?? 32;
  const idleMs = o.idleMs ?? 600_000;
  const connectTimeoutMs = o.connectTimeoutMs ?? 15_000;
  const attemptTimeoutMs = o.attemptTimeoutMs ?? 5_000;
  const staggerMs = o.staggerMs ?? 250;
  const maxLookups = o.maxLookups ?? 32;
  // A Claude Code run holds a handful of keep-alive connections to the proxy; 128 is four times the tunnel
  // limit, so every tunnel can have its CONNECT in flight beside refused or idle ones, and still a small fixed
  // number of file descriptors for the runner.
  const maxClients = o.maxClients ?? 128;
  const headerTimeoutMs = o.headerTimeoutMs ?? 10_000;
  const resolve = o.resolve ?? defaultResolve;
  const localAddresses = o.localAddresses ?? defaultLocal;
  const check = o.addressCheck ?? ((a: string) => addressProblem(a, localAddresses()));
  const dial = o.dial ?? ((address: string, port: number) => connect({ host: address, port }));
  const clock = o.timers ?? defaultTimers;
  const entries: ProxyLogEntry[] = [];
  // Every request is counted here as it happens; its line holds its bucket so later bytes and a late refusal land there too.
  const tally = new ContactTally();
  const buckets = new WeakMap<ProxyLogEntry, NetworkContact>();
  // Everything the proxy creates is entered here in the step that creates it, and leaves only when it is gone.
  const sockets = new Set<Duplex>();
  const upstreams = new Set<Duplex>();
  const timers = new Map<symbol, unknown>();
  let tunnels = 0;
  let clients = 0;
  // Requests whose name lookup has not settled, whatever became of their client: a lookup cannot be cancelled.
  let lookups = 0;
  // One lookup per name in flight, shared by the requests that ask while it runs; dropped as soon as it settles.
  const inflight = new Map<string, Promise<string[]>>();
  // The header deadline of each accepted client, cancelled once its request head is read.
  const headerDeadline = new WeakMap<Duplex, () => void>();
  let buffered = 0;
  let bufferedPeak = 0;
  let closed = false;
  let drained: (() => void) | null = null;
  const checkDrained = (): void => { if (closed && sockets.size === 0 && drained !== null) { const d = drained; drained = null; d(); } };

  const note = (host: string, port: number | null, verdict: ProxyLogEntry['verdict'], reason: string): ProxyLogEntry => {
    const e: ProxyLogEntry = { host, port, verdict, reason, bytes_up: 0, bytes_down: 0 };
    const b = tally.bucket(host, port, verdict);
    b.count += 1;
    buckets.set(e, b);
    if (entries.length < LOG_LIMIT) entries.push(e);
    return e;
  };
  /** Turns an allowed request into a refused one: its count and bytes move to the refused bucket. */
  const reclassify = (e: ProxyLogEntry, reason: string): void => {
    e.reason = reason;
    if (e.verdict === 'refused') return;
    const from = buckets.get(e)!;
    from.count -= 1; from.bytes_up -= e.bytes_up; from.bytes_down -= e.bytes_down;
    e.verdict = 'refused';
    const to = tally.bucket(e.host, e.port, 'refused');
    to.count += 1; to.bytes_up += e.bytes_up; to.bytes_down += e.bytes_down;
    buckets.set(e, to);
  };
  const addBytes = (e: ProxyLogEntry, up: number, down: number): void => {
    e.bytes_up += up; e.bytes_down += down;
    const b = buckets.get(e)!;
    b.bytes_up += up; b.bytes_down += down;
  };
  const own = <T extends Duplex>(s: T): T => {
    sockets.add(s);
    s.on('close', () => { sockets.delete(s); checkDrained(); });
    // A reset or a write after the peer left: the socket is destroyed either way, and nothing is read from the error.
    s.on('error', () => s.destroy());
    if (closed) s.destroy();
    return s;
  };
  /** Starts a tracked timer and returns its cancel; a cancelled or fired timer leaves the bookkeeping. */
  const timer = (fn: () => void, ms: number): (() => void) => {
    const key = Symbol('timer');
    timers.set(key, clock.set(() => { if (timers.delete(key)) fn(); }, ms));
    return () => { if (timers.has(key)) { clock.clear(timers.get(key)); timers.delete(key); } };
  };

  /** Writes the status line, reads nothing more, and destroys the socket once that is flushed or after the bound. */
  const refuse = (sock: Duplex, code: number, reason: string): void => {
    sock.removeAllListeners('data');
    sock.pause();
    if (!sock.writable) { sock.destroy(); return; }
    const body = `${reason}\n`;
    const cancel = timer(() => sock.destroy(), REFUSE_FLUSH_MS);
    sock.once('close', cancel);
    sock.end(`HTTP/1.1 ${code} ${STATUS[code]}\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`, () => { cancel(); sock.destroy(); });
  };

  const tunnel = (sock: Socket, head: Buffer, host: string, port: number, entry: ProxyLogEntry): void => {
    let state: TunnelState = { kind: 'accepted' };
    let slot = true;
    // Bytes the client sent before the tunnel was open, written first once it is.
    let early: Buffer[] = [];
    let held = 0;
    const attempts = new Map<Socket, { address: string; cancel: () => void }>();
    let cancelDeadline: () => void = () => {};
    let cancelStagger: () => void = () => {};
    let up: Socket | null = null;
    // Each direction is done once its receiving side has written everything and ended.
    let toUpDone = false;
    let toClientDone = false;
    let clientEnded = false;
    let upEnded = false;

    const preOpen = (): boolean => state.kind === 'accepted' || state.kind === 'resolving' || state.kind === 'connecting';
    const relaying = (): boolean => state.kind === 'open' || state.kind === 'half-closed-client' || state.kind === 'half-closed-upstream';
    const dropEarly = (): void => { buffered -= held; held = 0; early = []; };
    const release = (): void => { if (slot) { slot = false; tunnels -= 1; } };
    const stopDialling = (): void => {
      cancelDeadline();
      cancelStagger();
      const pending = [...attempts];
      attempts.clear();
      for (const [u, a] of pending) { a.cancel(); u.destroy(); }
    };
    const close = (): void => {
      if (state.kind === 'closed') return;
      state = { kind: 'closed' };
      stopDialling();
      dropEarly();
      release();
      sock.destroy();
      up?.destroy();
    };
    const refuseTunnel = (code: number, reason: string): void => {
      if (!preOpen()) return;
      state = { kind: 'refusing' };
      reclassify(entry, reason);
      stopDialling();
      dropEarly();
      release();
      refuse(sock, code, `refused: ${reason}`);
    };

    /** Writes `d` to `dst`, counting it once written, and pauses `src` until `dst` drains. */
    const forward = (src: Duplex, dst: Duplex, d: Buffer, count: (n: number) => void): void => {
      if (!dst.write(d, (e) => { if (e == null) count(d.length); })) { src.pause(); dst.once('drain', () => src.resume()); }
    };
    const countUp = (n: number): void => { addBytes(entry, n, 0); };
    const countDown = (n: number): void => { addBytes(entry, 0, n); };
    const maybeDone = (): void => { if (toUpDone && toClientDone && relaying()) close(); };

    sock.on('data', (d: Buffer) => {
      if (relaying()) { forward(sock, up!, d, countUp); return; }
      if (!preOpen()) return;
      // Past the limit nothing of the chunk is kept: the connection is refused and destroyed at once.
      if (held + d.length > EARLY_LIMIT) {
        reclassify(entry, 'client sent too much before the tunnel was open');
        close();
        return;
      }
      held += d.length;
      buffered += d.length;
      bufferedPeak = Math.max(bufferedPeak, buffered);
      early.push(d);
    });
    sock.on('end', () => {
      clientEnded = true;
      if (preOpen()) { close(); return; }
      if (!relaying()) return;
      state = state.kind === 'open' ? { kind: 'half-closed-client' } : state;
      up!.end();
    });
    sock.on('finish', () => { if (relaying()) { toClientDone = true; maybeDone(); } });
    // A clean close comes after the client's end and our end to it; anything else is a reset or an error.
    sock.once('close', () => { if (!(clientEnded && toClientDone)) close(); });
    if (head.length > 0) sock.emit('data', head);

    const open = (u: Socket): void => {
      const won = attempts.get(u);
      if (won === undefined || state.kind !== 'connecting') { u.destroy(); return; }
      attempts.delete(u);
      won.cancel();
      stopDialling();
      up = u;
      state = { kind: 'open' };
      u.setTimeout(idleMs);
      u.on('timeout', () => u.destroy());
      sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      for (const d of early) forward(sock, u, d, countUp);
      dropEarly();
      u.on('data', (d: Buffer) => { if (relaying()) forward(u, sock, d, countDown); });
      u.on('end', () => {
        upEnded = true;
        if (!relaying()) return;
        state = state.kind === 'open' ? { kind: 'half-closed-upstream' } : state;
        sock.end();
      });
      u.on('finish', () => { if (relaying()) { toUpDone = true; maybeDone(); } });
    };

    const dialAll = (list: string[]): void => {
      let next = 0;
      const startNext = (): void => {
        cancelStagger();
        if (closed) { close(); return; }
        if (state.kind !== 'connecting' || next >= list.length) return;
        const address = list[next]!;
        next += 1;
        const u = dial(address, port);
        // TLS peers send after the other side's end: the proxy ends a direction itself, after draining.
        u.allowHalfOpen = true;
        upstreams.add(u);
        own(u);
        attempts.set(u, { address, cancel: timer(() => u.destroy(), attemptTimeoutMs) });
        state = { kind: 'connecting', addresses: [...attempts.values()].map((a) => a.address) };
        u.once('connect', () => open(u));
        u.once('close', () => {
          upstreams.delete(u);
          if (u === up) { if (!(upEnded && toUpDone)) close(); return; }
          const a = attempts.get(u);
          if (a === undefined) return;
          attempts.delete(u);
          a.cancel();
          if (state.kind !== 'connecting') return;
          state = { kind: 'connecting', addresses: [...attempts.values()].map((x) => x.address) };
          if (next < list.length) startNext();
          else if (attempts.size === 0) refuseTunnel(502, 'upstream connection failed');
        });
        if (next < list.length) cancelStagger = timer(startNext, staggerMs);
      };
      startNext();
    };

    state = { kind: 'resolving' };
    // One deadline for the whole connection, every address tried included.
    cancelDeadline = timer(() => refuseTunnel(504, 'upstream did not answer in time'), connectTimeoutMs);
    // The lookup slot (taken by the caller) is held until the lookup settles, whatever became of the client.
    let lookup = inflight.get(host);
    if (lookup === undefined) {
      const started = (async () => resolve(host))();
      lookup = started;
      const forget = (): void => { if (inflight.get(host) === started) inflight.delete(host); };
      started.then(forget, forget);
      inflight.set(host, started);
    }
    const settled = (): void => { lookups -= 1; };
    lookup.then(settled, settled);
    void lookup.then((addresses) => {
      if (closed) { close(); return; }
      if (state.kind !== 'resolving') return;
      if (addresses.length === 0) { refuseTunnel(502, 'name did not resolve'); return; }
      // Every answer must pass: a name with one special-purpose or local answer is refused whole, public answers included.
      for (const a of addresses) { const p = check(a); if (p !== null) { refuseTunnel(403, `name resolves to a ${p} address`); return; } }
      state = { kind: 'connecting', addresses: [] };
      dialAll(interleave(addresses));
    }, () => refuseTunnel(502, 'name did not resolve'));
  };

  /** The client's request head is read: its header deadline no longer applies. */
  const headRead = (sock: Duplex): void => { headerDeadline.get(sock)?.(); headerDeadline.delete(sock); };

  /** `recordedHost`, except a hidden host (in any case, or inside a malformed target) shows as `<gateway>`. */
  const shownHost = (raw: string): string => {
    const h = raw.toLowerCase();
    return (o.hide ?? []).some((x) => h.includes(x.toLowerCase())) ? GATEWAY_PLACEHOLDER : recordedHost(raw);
  };

  const onConnect = (req: IncomingMessage, sock: Duplex, head: Buffer): void => {
    headRead(sock);
    const m = TARGET.exec(req.url ?? '');
    if (m === null) {
      const raw = (req.url ?? '').replace(/:[0-9]*$/, '');
      note(raw === '' ? '<invalid>' : shownHost(raw), null, 'refused', 'malformed CONNECT target');
      refuse(sock, 400, 'malformed CONNECT target: host:port expected');
      return;
    }
    const host = m[1]!.toLowerCase();
    const port = Number(m[2]);
    const shown = shownHost(host);
    const recPort = port <= 65535 ? port : null;
    if (isIP(host) !== 0 || shown === '<ip literal>') { note(shown, recPort, 'refused', 'IP literal'); refuse(sock, 403, 'refused: IP literals are not allowed, only listed host names'); return; }
    if (!allowed(o.allow, host, port)) { note(shown, recPort, 'refused', 'not on the allow list'); refuse(sock, 403, `refused: ${host}:${port} is not on the allow list`); return; }
    if (tunnels >= maxTunnels) { note(shown, port, 'refused', 'too many tunnels'); refuse(sock, 503, 'refused: too many tunnels open'); return; }
    if (lookups >= maxLookups) { note(shown, port, 'refused', 'too many name lookups pending'); refuse(sock, 503, 'refused: too many name lookups pending'); return; }
    // The tunnel slot is held from here until the tunnel is closed or refused; the lookup slot until its lookup settles.
    tunnels += 1;
    lookups += 1;
    tunnel(sock as Socket, head, host, port, note(shown, port, 'allowed', 'tunnel'));
  };

  const make = (): Server => {
    const s = createServer();
    s.on('connection', (c: Socket) => {
      // One budget for both listeners, checked before anything of the connection is read or kept: past it the
      // socket is destroyed at once and counted in one bucket, never one entry per socket.
      if (closed || clients >= maxClients) { c.destroy(); if (!closed) note(UNREAD, null, 'refused', 'too many clients'); return; }
      clients += 1;
      own(c);
      c.once('close', () => { clients -= 1; headRead(c); });
      c.setTimeout(idleMs);
      c.on('timeout', () => c.destroy());
      // A client that does not send a complete request head in time is destroyed, so it cannot hold a slot for the idle limit.
      headerDeadline.set(c, timer(() => { headerDeadline.delete(c); note(UNREAD, null, 'refused', 'no complete request in time'); c.destroy(); }, headerTimeoutMs));
    });
    s.on('connect', onConnect);
    // A plain request or an upgrade: refused before anything of it is read; neither its target nor a header is kept.
    s.on('request', (req, res) => { headRead(req.socket); note('<not CONNECT>', null, 'refused', 'not a CONNECT request'); res.writeHead(405, { 'Content-Type': 'text/plain', Connection: 'close' }).end('refused: only CONNECT to a listed host is allowed\n'); });
    s.on('upgrade', (_req: IncomingMessage, sock: Duplex) => { headRead(sock); note('<not CONNECT>', null, 'refused', 'upgrade request'); refuse(sock, 405, 'refused: only CONNECT to a listed host is allowed'); });
    s.on('clientError', (e: NodeJS.ErrnoException, sock: Duplex) => {
      headRead(sock);
      if (e.code !== 'ECONNRESET') note('<invalid>', null, 'refused', 'malformed request');
      refuse(sock, 400, 'malformed request');
    });
    return s;
  };

  // 127.0.0.1 on a port the system picks, then ::1 on the same port so nothing else can sit there (the
  // profile allows that port on both). Another port is tried when ::1 is taken; a machine without IPv6 keeps 127.0.0.1 only.
  let v4: Server | null = null;
  let v6: Server | null = null;
  let port = 0;
  // Every server made from here on is closed by this one closer, registered before the first one listens.
  const servers: Server[] = [];
  let done: Promise<void> | null = null;
  const closeNow = (): void => {
    if (closed) return;
    closed = true;
    for (const h of timers.values()) clock.clear(h);
    timers.clear();
    const gone = new Promise<void>((ok) => { drained = ok; });
    done = Promise.all([...servers.map((sv) => new Promise<void>((ok) => sv.close(() => ok()))), gone]).then(() => undefined);
    for (const so of sockets) so.destroy();
    checkDrained();
  };
  const untrack = trackCloser(closeNow);
  const fresh = (): Server => { const sv = make(); servers.push(sv); return sv; };
  const drop = async (sv: Server): Promise<void> => { await closeServer(sv); servers.splice(servers.indexOf(sv), 1); };
  try {
    for (let attempt = 0; attempt < 8 && v4 === null; attempt += 1) {
      const a = fresh();
      await listenOn(a, '127.0.0.1', 0);
      const p = (a.address() as { port: number }).port;
      const b = fresh();
      try { await listenOn(b, '::1', p); v4 = a; v6 = b; port = p; } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        await drop(b);
        if (code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT') { v4 = a; port = p; break; }
        await drop(a);
        if (code !== 'EADDRINUSE') throw e;
      }
    }
    if (v4 === null) throw new Error('the proxy found no port free on both 127.0.0.1 and ::1');
  } catch (e) {
    closeNow();
    untrack();
    await done;
    throw e;
  }
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    ipv6: v6 !== null,
    log: () => entries.map((e) => ({ ...e })),
    contacts: () => capContacts(tally.list()),
    handles: () => ({ sockets: sockets.size, clients, tunnels, lookups, upstreams: upstreams.size, timers: timers.size, buffered, bufferedPeak }),
    close: async () => {
      closeNow();
      untrack();
      await done;
    },
  };
}
