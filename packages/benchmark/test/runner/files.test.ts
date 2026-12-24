import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BatchExistsError, reserveBatchDir, writeAll, writeAtomic, type WriteFn } from '../../src/runner/files.ts';
import { tmp } from './helpers.ts';

describe('reserveBatchDir', () => {
  it('lets only one of two reservations of the same id succeed', () => {
    const out = tmp();
    const results = [0, 1].map(() => {
      try { return reserveBatchDir(out, 'same', () => 'unused'); } catch (e) { return e; }
    });
    expect(results.filter((r) => r === 'same')).toHaveLength(1);
    expect(results.filter((r) => r instanceof BatchExistsError)).toHaveLength(1);
    expect(readdirSync(out)).toEqual(['same']);
  });

  it('draws a new default id on a collision, so two default reservations get two directories', () => {
    const out = tmp();
    const ids = ['a', 'a', 'b'];
    const makeId = () => ids.shift()!;
    expect(reserveBatchDir(out, null, makeId)).toBe('a');
    expect(reserveBatchDir(out, null, makeId)).toBe('b');
    expect(readdirSync(out).sort()).toEqual(['a', 'b']);
  });

  it('gives up after a few collisions instead of looping', () => {
    const out = tmp();
    mkdirSync(join(out, 'x'));
    expect(() => reserveBatchDir(out, null, () => 'x')).toThrow(/could not reserve/);
  });
});

describe('writeAtomic', () => {
  it('replaces the file whole and leaves no temporary file', () => {
    const dir = tmp();
    const path = join(dir, 'summary.json');
    writeFileSync(path, 'old');
    writeAtomic(path, 'new content');
    expect(readFileSync(path, 'utf8')).toBe('new content');
    expect(readdirSync(dir)).toEqual(['summary.json']);
  });
});

describe('short writes', () => {
  // A writer that writes at most `max` bytes per call, as a file-size limit or a full disk can.
  const capped = (max: number): WriteFn => (fd, buffer, offset, length) => writeSync(fd, buffer, offset, Math.min(length, max));
  const stalled: WriteFn = () => 0;

  it('writeAtomic keeps writing until every byte is on disk', () => {
    const dir = tmp();
    const path = join(dir, 'record.json');
    const data = `${'x'.repeat(4000)}é${'y'.repeat(95)}`;
    writeAtomic(path, data, capped(1024));
    expect(readFileSync(path, 'utf8')).toBe(data);
    expect(statSync(path).size).toBe(Buffer.byteLength(data));
    expect(readdirSync(dir)).toEqual(['record.json']);
  });

  it('writeAtomic throws on a write that makes no progress and leaves the old file and no temporary file', () => {
    const dir = tmp();
    const path = join(dir, 'summary.json');
    writeFileSync(path, 'old');
    expect(() => writeAtomic(path, 'new content', stalled)).toThrow(/write stopped after 0 of 11 bytes/);
    expect(readFileSync(path, 'utf8')).toBe('old');
    expect(readdirSync(dir)).toEqual(['summary.json']);
  });

  it('writeAll throws when a write stops part way', () => {
    let calls = 0;
    const once: WriteFn = (_fd, _b, _o, length) => (calls++ === 0 ? Math.min(length, 3) : 0);
    expect(() => writeAll(0, Buffer.from('abcdef'), 0, 6, once)).toThrow(/after 3 of 6 bytes/);
  });
});
