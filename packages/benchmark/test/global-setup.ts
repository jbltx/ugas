import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Gives the whole test run one temp root and removes it at the end. Workers inherit TMPDIR, so every
 * `mkdtemp(tmpdir())` in a test or in the code under test lands inside it and nothing is left behind.
 */
export default function setup(): () => void {
  const previous = process.env.TMPDIR;
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ugas-test-run-')));
  // The real temp dir, for the one test that needs a short path.
  process.env.UGAS_REAL_TMPDIR = tmpdir();
  process.env.TMPDIR = root;
  return () => {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    delete process.env.UGAS_REAL_TMPDIR;
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  };
}
