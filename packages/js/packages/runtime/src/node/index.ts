import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { gradeWith, loadGame, type GradeOptions, type GradeResult, type Issue, type SourceFile } from '../index.ts';

/** Every .yaml / .yml / .json under <dir>/entities, recursively, sorted by path. Paths are relative to dir. */
export function readGameDir(dir: string): SourceFile[] {
  return readGameBytes(dir).map(({ path, bytes }) => ({ path, text: bytes.toString('utf8') }));
}

function readGameBytes(dir: string): { path: string; bytes: Buffer }[] {
  const root = join(dir, 'entities');
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(ya?ml|json)$/.test(f))
    .map((f) => join(root, f))
    .map((p) => relative(dir, p).split(sep).join('/'))
    .sort()
    .map((path) => ({ path, bytes: readFileSync(join(dir, path)) }));
}

export function loadGameDir(dir: string): ReturnType<typeof loadGame> {
  return loadGame(readGameDir(dir));
}

/**
 * Grades the UGAS data of `dataDir` (its `entities/` directory, as `loadGameDir` reads it) against
 * one core conformance scenario. As `gradeScenario`, plus the issues of the files and their sha256
 * in `replay.files`. Never throws for an unreadable directory: that is a `data-invalid` error.
 */
export function gradeScenarioDir(dataDir: string, scenario: unknown, options: GradeOptions = {}): GradeResult {
  let files: { path: string; bytes: Buffer }[];
  let issues: Issue[];
  let game;
  try {
    files = readGameBytes(dataDir);
    ({ game, issues } = loadGame(files.map(({ path, bytes }) => ({ path, text: bytes.toString('utf8') }))));
  } catch (e) {
    files = [];
    game = loadGame([]).game;
    issues = [{ path: 'entities', message: `cannot read the data directory: ${e instanceof Error ? (e as NodeJS.ErrnoException).code ?? e.message : String(e)}` }];
  }
  const hashes = files.map(({ path, bytes }) => ({ path, sha256: createHash('sha256').update(bytes).digest('hex') }));
  return gradeWith(game, scenario, options, { issues, files: hashes });
}
