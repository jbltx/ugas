// Checks the built package (dist/) the way a consumer would use it: plain JavaScript,
// no type stripping. Run `pnpm --filter @ugas/runtime build` first.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const dist = (key: string, field = 'default') => join(pkgDir, pkg.publishConfig.exports[key][field]);

const main = await import(dist('.'));
const node = await import(dist('./node'));
const info = main.runtimeInfo();
if (info.version !== pkg.version) throw new Error(`runtimeInfo().version ${info.version} != ${pkg.version}`);

const specDir = dirname(createRequire(join(pkgDir, 'package.json')).resolve('@ugas/spec/package.json'));
const scenario = JSON.parse(readFileSync(join(specDir, 'conformance/core/G01-strategy-unit-energy.json'), 'utf8'));
const result = node.gradeScenarioDir(join(specDir, 'genres/strategy'), scenario);
if (!result.pass) throw new Error(`G01 did not pass: ${JSON.stringify(result.error ?? result.checks)}`);

const cli = join(pkgDir, pkg.publishConfig.bin['ugas-play']);
execFileSync(process.execPath, [cli, 'validate', resolve(pkgDir, '../../games/duel')], { stdio: 'inherit' });
console.log(`smoke: ok (${pkg.name}@${info.version}, G01 ${result.status})`);
