import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SourceFile } from '../src/index.ts';

export const arenaDir = fileURLToPath(new URL('../../../games/arena/entities/', import.meta.url));

export function arenaFiles(): SourceFile[] {
  return readdirSync(arenaDir)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort()
    .map((f) => ({ path: f, text: readFileSync(arenaDir + f, 'utf8') }));
}
