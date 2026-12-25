// Publish guard: the package must carry the standalone replay page. Build it with `pnpm build:package` at the root.
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../dist/replay/ugas-replay.html', import.meta.url));
if (!statSync(file, { throwIfNoEntry: false })?.size) {
  console.error(`@ugas/runtime: ${file} is missing or empty. Run \`pnpm build:package\` at the repo root before publishing.`);
  process.exit(1);
}
