// The published form of a batch: one gzip-compressed tar archive `<batch>.tar.gz`, holding only
// `<batch>/...` plain folders and files. Written deterministically (sorted entries, fixed mtime, uid, gid
// and mode, gzip without a timestamp) and read back by the site builder with every entry checked.
// Plain ustar, with a pax `path` record only for a path too long for the ustar name and prefix fields.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { compareStrings } from '../grader/util.ts';

/** File name suffix of a published batch archive. */
export const ARCHIVE_SUFFIX = '.tar.gz';
/** Largest archive read, compressed. */
export const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
/** Largest archive read, uncompressed. A real batch of 54 runs is about 35 MB. */
export const MAX_UNPACKED_BYTES = 256 * 1024 * 1024;
/** Most entries in one archive. */
export const MAX_ARCHIVE_ENTRIES = 200_000;

export class ArchiveError extends Error {}

/** One entry to write: a folder, or a file with its bytes. Paths use `/`, folders have no trailing slash. */
export type ArchiveEntry = { path: string; dir: true } | { path: string; dir?: false; bytes: Buffer };

const BLOCK = 512;
const enc = (s: string) => Buffer.from(s, 'utf8');

function octal(buf: Buffer, at: number, len: number, value: number): void {
  buf.write(`${value.toString(8).padStart(len - 1, '0')}\0`, at, len, 'ascii');
}

function header(name: string, prefix: string, size: number, type: string, mode: number): Buffer {
  const h = Buffer.alloc(BLOCK);
  enc(name).copy(h, 0);
  octal(h, 100, 8, mode);
  octal(h, 108, 8, 0); // uid
  octal(h, 116, 8, 0); // gid
  octal(h, 124, 12, size);
  octal(h, 136, 12, 0); // mtime
  h.fill(0x20, 148, 156); // checksum counted as spaces
  h.write(type, 156, 1, 'ascii');
  h.write('ustar\0', 257, 6, 'ascii');
  h.write('00', 263, 2, 'ascii');
  enc(prefix).copy(h, 345);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  return h;
}

const pad = (n: number) => Buffer.alloc((BLOCK - (n % BLOCK)) % BLOCK);

/** The ustar name and prefix for `path`, or null when it does not fit them. */
function split(path: string): { name: string; prefix: string } | null {
  if (Buffer.byteLength(path) <= 100) return { name: path, prefix: '' };
  for (let i = path.indexOf('/'); i > 0; i = path.indexOf('/', i + 1)) {
    const prefix = path.slice(0, i);
    const name = path.slice(i + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(name) <= 100 && name !== '') return { name, prefix };
  }
  return null;
}

function paxPath(path: string): Buffer {
  const body = ` path=${path}\n`;
  let len = Buffer.byteLength(body);
  let rec = `${len}${body}`;
  while (Buffer.byteLength(rec) !== len) { len = Buffer.byteLength(rec); rec = `${len}${body}`; }
  return enc(rec);
}

/** The deterministic tar.gz bytes of `entries`, written in sorted path order. */
export function writeArchive(entries: ArchiveEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const e of [...entries].sort((a, b) => compareStrings(a.path, b.path))) {
    const full = e.dir ? `${e.path}/` : e.path;
    const size = e.dir ? 0 : e.bytes.length;
    let s = split(full);
    if (s === null) {
      const pax = paxPath(full);
      parts.push(header('././@PaxHeader', '', pax.length, 'x', 0o644), pax, pad(pax.length));
      s = { name: Buffer.from(full).subarray(0, 100).toString('utf8').replace(/\uFFFD+$/, ''), prefix: '' };
    }
    parts.push(header(s.name, s.prefix, size, e.dir ? '5' : '0', e.dir ? 0o755 : 0o644));
    if (!e.dir) parts.push(e.bytes, pad(size));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  const gz = gzipSync(Buffer.concat(parts), { level: 9 });
  gz[9] = 3; // OS field: Unix, whatever the platform zlib was built for (mtime is already 0)
  return gz;
}

function field(h: Buffer, at: number, len: number): string {
  const raw = h.subarray(at, at + len);
  const end = raw.indexOf(0);
  return (end < 0 ? raw : raw.subarray(0, end)).toString('utf8');
}

function num(h: Buffer, at: number, len: number, what: string): number {
  const s = field(h, at, len).trim();
  if (!/^[0-7]+$/.test(s)) throw new ArchiveError(`${what}: not an octal number`);
  return parseInt(s, 8);
}

/** Why `path` (of an entry, without a trailing slash) cannot be extracted under `<batch>/`, or null. */
export function entryPathProblem(path: string, batch: string): string | null {
  if (path.startsWith('/')) return 'an absolute path';
  if (path.includes('\\') || path.includes('\0')) return 'a backslash or NUL in the path';
  const parts = path.split('/');
  if (parts.some((p) => p === '..')) return 'a ".." part';
  if (parts.some((p) => p === '' || p === '.')) return 'an empty or "." part';
  if (parts[0] !== batch) return `outside ${batch}/`;
  return null;
}

/**
 * Extract the archive `bytes` of batch `batch` into `dest` (an empty folder the caller made). Every entry
 * must be a plain folder or file under `<batch>/`; a link, a device, an absolute path, a ".." part, a
 * duplicate or anything outside `<batch>/` refuses the whole archive. Throws ArchiveError naming the entry.
 */
export function extractArchive(bytes: Buffer, batch: string, dest: string, name: string, maxUnpacked = MAX_UNPACKED_BYTES): void {
  if (bytes.length > MAX_ARCHIVE_BYTES) throw new ArchiveError(`${name}: ${bytes.length} bytes, more than ${MAX_ARCHIVE_BYTES} (limit MAX_ARCHIVE_BYTES)`);
  let tar: Buffer;
  try { tar = gunzipSync(bytes, { maxOutputLength: maxUnpacked }); } catch (e) {
    throw new ArchiveError(`${name}: not a gzip archive within ${maxUnpacked} bytes (${e instanceof Error ? e.message : String(e)})`);
  }
  let at = 0;
  let count = 0;
  let longPath: string | null = null;
  let ended = false;
  const made = new Set<string>();
  while (at + BLOCK <= tar.length) {
    const h = tar.subarray(at, at + BLOCK);
    if (h.every((b) => b === 0)) { ended = true; break; }
    let sum = 0;
    for (let i = 0; i < BLOCK; i += 1) sum += i >= 148 && i < 156 ? 0x20 : h[i]!;
    if (num(h, 148, 8, `${name}: header checksum`) !== sum) throw new ArchiveError(`${name}: a header at byte ${at} has a wrong checksum`);
    const type = String.fromCharCode(h[156]!);
    const size = num(h, 124, 12, `${name}: entry size`);
    const dataAt = at + BLOCK;
    if (dataAt + size > tar.length) throw new ArchiveError(`${name}: an entry at byte ${at} runs past the end`);
    const data = tar.subarray(dataAt, dataAt + size);
    at = dataAt + size + ((BLOCK - (size % BLOCK)) % BLOCK);
    if (++count > MAX_ARCHIVE_ENTRIES) throw new ArchiveError(`${name}: more than ${MAX_ARCHIVE_ENTRIES} entries (limit MAX_ARCHIVE_ENTRIES)`);
    if (type === 'x') {
      if (longPath !== null) throw new ArchiveError(`${name}: two pax headers in a row at byte ${dataAt - BLOCK}`);
      const m = /^(\d+) path=([^\n]*)\n$/.exec(data.toString('utf8'));
      if (m === null) throw new ArchiveError(`${name}: a pax header other than one path record`);
      if (Number(m[1]) !== data.length) throw new ArchiveError(`${name}: a pax record declares ${m[1]} bytes but has ${data.length}`);
      longPath = m[2]!;
      continue;
    }
    const ustarPrefix = field(h, 345, 155);
    let path = longPath ?? (ustarPrefix ? `${ustarPrefix}/${field(h, 0, 100)}` : field(h, 0, 100));
    longPath = null;
    const isDir = type === '5';
    if (!isDir && type !== '0' && type !== '\0') throw new ArchiveError(`${name}: ${JSON.stringify(path)} is not a plain file or folder (type ${JSON.stringify(type)})`);
    if (isDir) { if (size !== 0) throw new ArchiveError(`${name}: folder ${JSON.stringify(path)} has a size`); path = path.replace(/\/$/, ''); }
    const problem = entryPathProblem(path, batch);
    if (problem !== null) throw new ArchiveError(`${name}: entry ${JSON.stringify(path)} refused: ${problem}`);
    if (made.has(path)) throw new ArchiveError(`${name}: entry ${JSON.stringify(path)} appears twice`);
    made.add(path);
    const target = join(dest, ...path.split('/'));
    if (isDir) mkdirSync(target, { recursive: true });
    else {
      mkdirSync(join(target, '..'), { recursive: true });
      writeFileSync(target, data, { flag: 'wx' });
    }
  }
  if (!ended) throw new ArchiveError(`${name}: the archive has no end marker (cut short)`);
  if (longPath !== null) throw new ArchiveError(`${name}: a pax header with no entry after it`);
}
