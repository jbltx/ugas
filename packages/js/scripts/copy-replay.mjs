// Copies the built standalone replay page into the runtime package, so it ships in the tarball.
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(root, 'packages/viewer/dist-replay/ugas-replay.html');
const to = join(root, 'packages/runtime/dist/replay/ugas-replay.html');

if (!statSync(from, { throwIfNoEntry: false })?.size) {
  console.error(`copy-replay: ${from} is missing or empty; run pnpm build:replay first`);
  process.exit(1);
}
mkdirSync(dirname(to), { recursive: true });
copyFileSync(from, to);
console.log(`copy-replay: ${to} (${statSync(to).size} bytes)`);
