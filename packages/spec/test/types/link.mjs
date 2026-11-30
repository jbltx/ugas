// Make the built package resolvable as `@ugas/spec` from test/types, the way an installed
// copy is: test/types/node_modules/@ugas/spec -> packages/spec/build. The type tests then
// resolve through the published package.json instead of a `paths` alias that bypasses it.
import { existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const build = path.resolve(here, '..', '..', 'build');
if (!existsSync(path.join(build, 'package.json'))) {
  console.error('packages/spec/build is missing: run `npm run build` first.');
  process.exit(1);
}
const scope = path.join(here, 'node_modules', '@ugas');
const link = path.join(scope, 'spec');
mkdirSync(scope, { recursive: true });
rmSync(link, { recursive: true, force: true });
symlinkSync(build, link, 'junction');
