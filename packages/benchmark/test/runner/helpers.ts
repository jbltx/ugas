import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOCK_FILE, markerHolds, OWNER_FILE, OWNER_TEXT, parseLock, writeEnvDigest } from '../../src/runner/python-env.ts';

/** A fresh directory under the OS temp directory, outside any checkout. */
export function tmp(prefix = 'ugas-bench-test-'): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

/** A skills dir with one skill, plus files the copy must leave out. */
export function fakeSkills(): string {
  const dir = tmp('ugas-bench-skills-');
  const s = join(dir, 'ugas-author');
  for (const sub of ['scripts', 'tests', 'evals', '__pycache__', 'node_modules', '.hidden']) mkdirSync(join(s, sub), { recursive: true });
  writeFileSync(join(s, 'SKILL.md'), '---\nname: ugas-author\n---\nWrite UGAS YAML.\n');
  writeFileSync(join(s, 'scripts', 'validate.py'), 'print("ok")\n');
  writeFileSync(join(s, 'tests', 'test_x.py'), 'x\n');
  writeFileSync(join(s, 'evals', 'e.json'), '{}\n');
  writeFileSync(join(s, '__pycache__', 'v.pyc'), 'x');
  writeFileSync(join(s, 'node_modules', 'm.js'), 'x');
  writeFileSync(join(s, '.hidden', 'h'), 'x');
  writeFileSync(join(s, '.DS_Store'), 'x');
  mkdirSync(join(dir, '.git'));
  mkdirSync(join(dir, 'tests'));
  return dir;
}

/** Write an executable Node script and return its path. */
export function stubExecutable(body: string): string {
  const path = join(tmp('ugas-bench-stub-'), 'claude');
  writeFileSync(path, `#!/usr/bin/env node\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

/**
 * A fake virtual environment whose `bin/python3` is a Node script answering the environment probe
 * with the lock's pins for Python 3.13 (plus pip), merged with `override`. No real Python runs.
 */
export function fakePythonEnv(override: Record<string, unknown> = {}): string {
  const dir = realpathSync(tmp('ugas-bench-pyenv-'));
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, OWNER_FILE), OWNER_TEXT);
  const site = join(dir, 'lib', 'site-packages');
  const packages: Record<string, string> = { pip: '25.0' };
  for (const p of parseLock(readFileSync(LOCK_FILE, 'utf8'))) if (p.marker === null || markerHolds(p.marker, '3.13.1')) packages[p.name] = p.version;
  const dist_paths = Object.fromEntries(Object.keys(packages).map((n) => [n, join(site, `${n}.dist-info`)]));
  const probe = {
    version: '3.13.1', executable: join(dir, 'bin', 'python3'), prefix: dir, base_prefix: '/usr', packages, modules: { yaml: null, jsonschema: null },
    dist_paths, module_files: { yaml: join(site, 'yaml.py'), jsonschema: join(site, 'jsonschema', '__init__.py') },
    sys_path: ['/usr/lib/python313.zip', '/usr/lib/python3.13', site], site_packages: [site], stdlib: ['/usr/lib/python3.13'], ...override,
  };
  writeFileSync(join(dir, 'bin', 'python3'), `#!/usr/bin/env node\nconsole.log(${JSON.stringify(JSON.stringify(probe))});\n`);
  chmodSync(join(dir, 'bin', 'python3'), 0o755);
  writeFileSync(join(dir, 'pyvenv.cfg'), 'home = /usr/bin\ninclude-system-site-packages = false\n');
  mkdirSync(site, { recursive: true });
  writeFileSync(join(site, 'yaml.py'), '# fake\n');
  writeEnvDigest(dir);
  return dir;
}
