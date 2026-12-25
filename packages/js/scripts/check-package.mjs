// Checks that the packed @ugas/runtime tarball lists the standalone replay page and its export.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../packages/runtime');
const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: dir, encoding: 'utf8' });
const [pack] = JSON.parse(out);
const exported = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).publishConfig.exports['./replay.html'];
if (exported !== './dist/replay/ugas-replay.html') {
  console.error(`check-package: publishConfig.exports["./replay.html"] is ${JSON.stringify(exported)}, not the path of the page`);
  process.exit(1);
}
const entry = pack.files.find((f) => f.path === 'dist/replay/ugas-replay.html');
if (!entry || entry.size === 0) {
  console.error('check-package: dist/replay/ugas-replay.html is not in the @ugas/runtime tarball');
  process.exit(1);
}
console.log(`check-package: dist/replay/ugas-replay.html (${entry.size} bytes) in ${pack.filename}, ${pack.size} bytes packed`);
