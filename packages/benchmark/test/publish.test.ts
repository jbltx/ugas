import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { ArchiveError, extractArchive, writeArchive } from '../src/site/archive.ts';
import { PublishError, publishBatches } from '../src/site/publish.ts';

const made: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'ugas-publish-test-')); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

const RECORD = { run: { model: 'm' }, grade: { scenarios: [{ scenario: 'G01', trace: { events: [1, 2] } }] } };

/** A batch folder as the runner leaves it: summary, transcripts, scratch, a run without a record. */
function batch(root: string, name = 'b1'): string {
  const b = join(root, name);
  const run = join(b, 'fireball', '1');
  mkdirSync(join(run, 'ugas', 'fireball', 'deep'), { recursive: true });
  writeFileSync(join(b, 'summary.json'), '{}\n');
  writeFileSync(join(run, 'record.json'), JSON.stringify(RECORD, null, 2));
  writeFileSync(join(run, 'timeline.json'), '{\n  "format": 1\n}\n');
  writeFileSync(join(run, 'transcript.jsonl'), '{"secret":1}\n');
  writeFileSync(join(run, 'ugas', 'fireball', 'a.yaml'), 'name: A\n');
  writeFileSync(join(run, 'ugas', 'fireball', 'deep', `${'x'.repeat(120)}.yaml`), 'name: B\n');
  mkdirSync(join(b, 'fireball', '2'));
  mkdirSync(join(b, 'fireball', '.snapshot-1'));
  writeFileSync(join(b, 'fireball', '.snapshot-1', 'junk'), 'x');
  return b;
}

function listAll(dir: string, prefix = ''): string[] {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((e) => {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    return e.isDirectory() ? [`${rel}/`, ...listAll(dir, rel)] : [rel];
  }).sort();
}

describe('bench publish', () => {
  it('archives record, timeline and ugas/ only, records compact and unchanged', () => {
    const src = temp();
    const out = temp();
    publishBatches([batch(src)], out);
    const dest = temp();
    extractArchive(readFileSync(join(out, 'b1.tar.gz')), 'b1', dest, 'b1.tar.gz');
    expect(listAll(dest)).toEqual([
      'b1/', 'b1/fireball/', 'b1/fireball/1/', 'b1/fireball/1/record.json', 'b1/fireball/1/timeline.json',
      'b1/fireball/1/ugas/', 'b1/fireball/1/ugas/fireball/', 'b1/fireball/1/ugas/fireball/a.yaml',
      'b1/fireball/1/ugas/fireball/deep/', `b1/fireball/1/ugas/fireball/deep/${'x'.repeat(120)}.yaml`,
    ]);
    const rec = readFileSync(join(dest, 'b1/fireball/1/record.json'), 'utf8');
    expect(rec).toBe(JSON.stringify(RECORD));
    expect(readFileSync(join(dest, 'b1/fireball/1/timeline.json'), 'utf8')).toBe('{"format":1}');
    expect(readFileSync(join(dest, 'b1/fireball/1/ugas/fireball/a.yaml'), 'utf8')).toBe('name: A\n');
    expect(readdirSync(out)).toEqual(['b1.tar.gz']);
  });

  it('gives the same bytes for the same batch', () => {
    const a = temp(); const b = temp(); const o1 = temp(); const o2 = temp();
    publishBatches([batch(a)], o1);
    publishBatches([batch(b)], o2);
    expect(readFileSync(join(o1, 'b1.tar.gz')).equals(readFileSync(join(o2, 'b1.tar.gz')))).toBe(true);
  });

  it('refuses a symlink anywhere it reads, and writes nothing', () => {
    for (const at of ['fireball/1/ugas/fireball/link', 'fireball/1/record.json', 'fireball/3']) {
      const src = temp(); const out = temp();
      const b = batch(src);
      rmSync(join(b, at), { force: true });
      symlinkSync('/etc/hosts', join(b, at));
      expect(() => publishBatches([b], out)).toThrow(PublishError);
      expect(readdirSync(out)).toEqual([]);
    }
  });
});

describe('archive reader', () => {
  const file = (path: string) => ({ path, bytes: Buffer.from('x') });
  const refuses = (bytes: Buffer, re: RegExp) => {
    const dest = temp();
    expect(() => extractArchive(bytes, 'b1', dest, 'b1.tar.gz')).toThrow(re);
  };

  it('refuses absolute paths, ".." parts and entries outside the batch', () => {
    refuses(writeArchive([file('/etc/x')]), /absolute path/);
    refuses(writeArchive([file('b1/../x')]), /"\.\." part/);
    refuses(writeArchive([file('b2/x')]), /outside b1\//);
    refuses(writeArchive([file('b1/./x')]), /empty or "\." part/);
  });

  it('refuses links and cut archives', () => {
    const tar = Buffer.from(gzipSync(Buffer.alloc(0)));
    refuses(tar, /no end marker/);
    // A symlink entry: a file header with its type flag changed to "2" and the checksum fixed.
    const plain = Buffer.from(gunzipSync(writeArchive([file('b1/x')])));
    plain[156] = '2'.charCodeAt(0);
    plain.fill(0x20, 148, 156);
    let sum = 0; for (let i = 0; i < 512; i += 1) sum += plain[i]!;
    plain.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
    refuses(gzipSync(plain), /not a plain file or folder/);
    expect(ArchiveError).toBeDefined();
  });
});
