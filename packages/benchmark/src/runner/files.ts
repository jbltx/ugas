// Published files and batch directories are created so two runners never share one and a killed
// runner never leaves a half-written file: directories by exclusive create, files by rename.
import { randomBytes } from 'node:crypto';
import { closeSync, fstatSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

/** `writeSync`'s shape: returns how many bytes were written, which may be fewer than asked. */
export type WriteFn = (fd: number, buffer: Uint8Array, offset: number, length: number) => number;
const systemWrite: WriteFn = (fd, buffer, offset, length) => writeSync(fd, buffer, offset, length);

/**
 * Write every byte of `buffer[offset, offset + length)` to `fd`. A write can return fewer bytes than
 * asked (a file-size limit, a full disk) without throwing: keep writing the rest, and throw when a
 * write makes no progress. `write` is a seam for tests.
 */
export function writeAll(fd: number, buffer: Uint8Array, offset = 0, length = buffer.length - offset, write: WriteFn = systemWrite): void {
  let done = 0;
  while (done < length) {
    const n = write(fd, buffer, offset + done, length - done);
    if (!Number.isInteger(n) || n <= 0) throw new Error(`write stopped after ${done} of ${length} bytes`);
    done += n;
  }
}

/**
 * Write `data` to a fresh temporary file beside `path`, then rename it over `path`. Readers see the
 * old file or the whole new one: the temporary file is written in full, flushed, and checked to hold
 * exactly the bytes intended before the rename; otherwise it is removed and this throws.
 */
export function writeAtomic(path: string, data: string, write: WriteFn = systemWrite): void {
  const bytes = Buffer.from(data, 'utf8');
  const temp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  const fd = openSync(temp, 'wx');
  try {
    writeAll(fd, bytes, 0, bytes.length, write);
    fsyncSync(fd);
    const size = fstatSync(fd).size;
    if (size !== bytes.length) throw new Error(`${temp} holds ${size} bytes, expected ${bytes.length}`);
  } catch (e) {
    closeSync(fd);
    rmSync(temp, { force: true });
    throw e;
  }
  closeSync(fd);
  try {
    renameSync(temp, path);
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
}

export class BatchExistsError extends Error {
  override name = 'BatchExistsError';
}

/**
 * Create `<outRoot>/<id>` exclusively and return the id. With a given id, an existing directory is a
 * `BatchExistsError`. With `makeId`, a collision draws a new id, a few times, so two runners started
 * together never share a batch.
 */
export function reserveBatchDir(outRoot: string, id: string | null, makeId: () => string): string {
  mkdirSync(outRoot, { recursive: true });
  for (let attempt = 0; ; attempt += 1) {
    const candidate = id ?? makeId();
    try {
      mkdirSync(join(outRoot, candidate));
      return candidate;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      if (id !== null) throw new BatchExistsError(`${join(outRoot, candidate)} already exists; use another --run-id or --out`);
      if (attempt >= 4) throw new Error(`could not reserve a fresh run directory under ${outRoot}`);
    }
  }
}
