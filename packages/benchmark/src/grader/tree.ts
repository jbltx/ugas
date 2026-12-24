// A bounded walk over a directory an agent wrote. Agent output is hostile input: nothing here
// follows a symlink, reads a special file, recurses without bound or throws.
import { lstatSync, opendirSync } from 'node:fs';
import { join } from 'node:path';
import { compareStrings } from './util.ts';

/** Deepest directory level read below the root. */
export const MAX_DEPTH = 32;
/** Most entries read in one tree. */
export const MAX_ENTRIES = 10_000;
/** Largest file read, graded or copied. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;

export type EntryKind = 'file' | 'dir' | 'symlink' | 'other';

export interface TreeEntry {
  /** Relative to the root, `/` separators. */
  rel: string;
  kind: EntryKind;
  size: number;
}

export interface Tree {
  /** Sorted by path. Symlinks and special files are listed, never followed or opened. */
  entries: TreeEntry[];
  /** What could not be read: an unreadable directory, too deep, too many entries. */
  problems: string[];
  /** True when the tree holds more than the entry budget; `problems` is then only `TOO_MANY`. */
  truncated: boolean;
}

/**
 * The one problem recorded when a tree holds more entries than the walk reads. It names no entry:
 * which entries a bounded read meets first depends on the filesystem, so nothing it saw is kept.
 */
export const tooMany = (max: number): string => `more than ${max} entries; the rest is not read`;

/**
 * The names in `path`, sorted, read one entry at a time so at most `limit + 1` names are held.
 * `over` is true (and `names` empty) when the directory holds more than `limit` entries. Throws when
 * the directory cannot be opened or read.
 */
export function readDirBounded(path: string, limit: number): { names: string[]; over: boolean } {
  const dir = opendirSync(path);
  const names: string[] = [];
  try {
    for (let d = dir.readSync(); d !== null; d = dir.readSync()) {
      if (names.length >= limit) return { names: [], over: true };
      names.push(d.name);
    }
  } finally {
    dir.closeSync();
  }
  return { names: names.sort(compareStrings), over: false };
}

export function kindOf(path: string): { kind: EntryKind; size: number } | null {
  try {
    const st = lstatSync(path);
    const kind: EntryKind = st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other';
    return { kind, size: st.size };
  } catch {
    return null;
  }
}

/**
 * Walk `root` (itself a real directory) breadth-first, without following links. Never throws.
 * Each directory is read whole or not at all, so the entries kept never depend on read order.
 */
export function walkTree(root: string, maxEntries: number = MAX_ENTRIES): Tree {
  const entries: TreeEntry[] = [];
  const problems: string[] = [];
  const queue: Array<{ rel: string; depth: number }> = [{ rel: '', depth: 0 }];
  while (queue.length > 0) {
    const { rel, depth } = queue.shift()!;
    let names: string[];
    try {
      const read = readDirBounded(rel ? join(root, rel) : root, maxEntries - entries.length);
      if (read.over) return { entries: [], problems: [tooMany(maxEntries)], truncated: true };
      names = read.names;
    } catch {
      // Fixed wording: an operating-system message holds an absolute path and varies by platform.
      problems.push(`${rel || '.'}/: cannot be read`);
      continue;
    }
    for (const name of names) {
      const childRel = rel ? `${rel}/${name}` : name;
      const k = kindOf(join(root, childRel));
      if (k === null) { problems.push(`${childRel}: cannot be read`); continue; }
      entries.push({ rel: childRel, ...k });
      if (k.kind !== 'dir') continue;
      if (depth + 1 >= MAX_DEPTH) problems.push(`${childRel}/: deeper than ${MAX_DEPTH} levels; not read`);
      else queue.push({ rel: childRel, depth: depth + 1 });
    }
  }
  return { entries: entries.sort((a, b) => compareStrings(a.rel, b.rel)), problems, truncated: false };
}

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });

/** Decode bytes as UTF-8, or throw on an invalid sequence instead of replacing it. */
export function decodeUtf8(bytes: Uint8Array): string {
  try {
    return STRICT_UTF8.decode(bytes);
  } catch {
    throw new Error('not valid UTF-8');
  }
}
