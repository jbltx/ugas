import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentEnv } from '../../src/runner/claude-code.ts';
import { checkPythonEnv, DIGEST_FILE, filesystemProblems, MAX_ENV_BYTES, envDigest, expectedPackages, setEnvWritable, writeEnvDigest, LOCK_FILE, markerHolds, OWNER_FILE, parseLock, removeOwnedEnv, pythonEnvDir, sha256Hex, type Probe } from '../../src/runner/python-env.ts';
import { REPO_ROOT } from '../../src/runner/workdir.ts';
import { fakePythonEnv, tmp } from './helpers.ts';

const pins = parseLock(readFileSync(LOCK_FILE, 'utf8'));
const lockFor = (v: string) => expectedPackages(pins, v);
const site = join(pythonEnvDir(), 'lib', 'python3.13', 'site-packages');
const probe = (over: Partial<Probe> = {}, version = '3.13.1'): Probe => ({
  version, executable: '/venv/bin/python3', prefix: pythonEnvDir(), base_prefix: '/usr',
  packages: { pip: '25.0', ...lockFor(version) }, modules: { yaml: null, jsonschema: null },
  dist_paths: { pyyaml: join(site, 'pyyaml.dist-info') }, module_files: { yaml: join(site, 'yaml', '__init__.py'), jsonschema: join(site, 'jsonschema', '__init__.py') },
  sys_path: ['/usr/lib/python313.zip', '/usr/lib/python3.13', site], site_packages: [site], stdlib: ['/usr/lib/python3.13'], ...over,
});

describe('python lock', () => {
  it('pins pyyaml, jsonschema and their dependencies exactly, each with hashes', () => {
    const names = pins.map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(['pyyaml', 'jsonschema', 'referencing', 'rpds-py', 'attrs', 'jsonschema-specifications']));
    for (const p of pins) expect(p.version).toMatch(/^[0-9][0-9a-z.]*$/);
    expect(readFileSync(LOCK_FILE, 'utf8')).not.toMatch(/git\+|file:|https?:\/\/(?!pypi\.org\/simple)/);
  });

  it('applies Python version markers', () => {
    expect(markerHolds("python_full_version < '3.13'", '3.12.8')).toBe(true);
    expect(markerHolds("python_full_version < '3.13'", '3.13.0')).toBe(false);
    expect(markerHolds("python_version >= '3.12' and python_version < '3.14'", '3.13.2')).toBe(true);
    expect(() => markerHolds("sys_platform == 'linux'", '3.12.0')).toThrow('not supported');
  });

  it('refuses lines without hashes or with a non-exact pin', () => {
    expect(() => parseLock('pyyaml==6.0.5\n')).toThrow('not understood');
    expect(() => parseLock(`pyyaml>=6 \\\n    --hash=sha256:${'a'.repeat(64)}\n`)).toThrow('not understood');
    expect(parseLock(`pyyaml==6.0.5 \\\n    --hash=sha256:${'a'.repeat(64)}\n    # via x\n`)).toEqual([{ name: 'pyyaml', version: '6.0.5', marker: null }]);
  });
});

describe('python environment check', () => {
  it('passes an environment equal to the lock and records versions and the lock hash, no path', () => {
    const r = checkPythonEnv({ probe: () => probe() });
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.info).toEqual({ version: '3.13.1', packages: lockFor('3.13.1'), lock_sha256: sha256Hex(readFileSync(LOCK_FILE)), env_sha256: null });
    expect(JSON.stringify(r.info)).not.toContain('/');
  });

  it('fails each difference from the lock clearly', () => {
    const want = lockFor('3.13.1');
    const cases: Array<[Partial<Probe>, string]> = [
      [{ packages: { ...want, pyyaml: '6.0.1' } }, `pyyaml is 6.0.1, the lock pins ${want.pyyaml}`],
      [{ packages: { ...want, requests: '2.0' } }, 'requests 2.0 is installed but not in the lock'],
      [{ packages: { jsonschema: want.jsonschema! } }, 'is locked but not installed'],
      [{ prefix: '/usr' }, 'is not a virtual environment'],
      [{ modules: { yaml: "ModuleNotFoundError('yaml')", jsonschema: null } }, 'import yaml failed'],
    ];
    for (const [over, text] of cases) {
      const r = checkPythonEnv({ probe: () => probe(over) });
      expect(r.ok).toBe(false);
      expect(r.problems.join('\n')).toContain(text);
    }
  });

  it('refuses an unsupported Python and expects the marker-dependent pins on 3.12', () => {
    expect(checkPythonEnv({ probe: () => probe({}, '3.11.9') }).problems.join()).toContain('Python 3.11.9 is not supported');
    expect(lockFor('3.12.8')['typing-extensions']).toBeDefined();
    expect(checkPythonEnv({ probe: () => probe({}, '3.12.8') }).ok).toBe(true);
    expect(checkPythonEnv({ probe: () => probe({ packages: lockFor('3.13.1') }, '3.12.8') }).problems.join()).toContain('typing-extensions');
  });

  it('fails a missing interpreter, and probes a fake environment through its own python3', () => {
    expect(checkPythonEnv({ envDir: join(tmp(), 'none') }).problems.join()).toContain('run pnpm bench:python-env');
    expect(checkPythonEnv({ envDir: fakePythonEnv() }).ok).toBe(true);
  });
});

describe('agent environment with the Python environment', () => {
  it('puts the environment first on PATH, sets VIRTUAL_ENV, turns off the user site and passes no host Python variable', () => {
    const { env, names } = agentEnv({ PATH: '/usr/bin', PYTHONPATH: '/evil', PYTHONHOME: '/evil', PYTHONUSERBASE: '/evil', PYTHONSTARTUP: '/evil', VIRTUAL_ENV: '/other' }, '/venv');
    expect(env.PATH).toBe(`/venv/bin${delimiter}/usr/bin`);
    expect(env.VIRTUAL_ENV).toBe('/venv');
    expect(env.PYTHONNOUSERSITE).toBe('1');
    for (const k of ['PYTHONPATH', 'PYTHONHOME', 'PYTHONUSERBASE', 'PYTHONSTARTUP']) expect(env[k]).toBeUndefined();
    expect(names).toEqual(['CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_CLAUDE_MDS', 'PATH', 'PYTHONDONTWRITEBYTECODE', 'PYTHONNOUSERSITE', 'VIRTUAL_ENV']);
  });
});

describe('review round: python environment', () => {
  const lf = readFileSync(LOCK_FILE, 'utf8');
  it('parses and hashes a CRLF lock, a lock with a byte order mark, and one without a final newline the same as the LF lock', () => {
    const want = parseLock(lf);
    for (const text of [lf.replace(/\n/g, '\r\n'), `\uFEFF${lf}`, lf.replace(/\n+$/, '')]) {
      expect(parseLock(text)).toEqual(want);
    }
    const dir = tmp();
    const crlf = join(dir, 'crlf.lock');
    writeFileSync(crlf, `\uFEFF${lf.replace(/\n/g, '\r\n')}`);
    const a = checkPythonEnv({ lockFile: crlf, probe: () => probe() });
    expect(a.problems).toEqual([]);
    expect(a.info!.lock_sha256).toBe(sha256Hex(lf));
  });

  it('refuses an interpreter whose prefix is not the configured directory', () => {
    const r = checkPythonEnv({ envDir: '/other', probe: () => probe() });
    expect(r.problems.join()).toContain('is not the virtual environment in /other');
  });
});

describe('pnpm bench:python-env refuses what it did not make', () => {
  const cli = (envDir: string, extra: string[] = []) => spawnSync(process.execPath, [join(REPO_ROOT, 'src', 'runner', 'python-env-cli.ts'), ...extra], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', UGAS_BENCH_PYTHON_ENV: envDir } });
  // A host interpreter stub: logs every call; `-m venv <dir>` makes <dir>/bin/python3 (itself) and pyvenv.cfg;
  // answers the minor-version and prefix probes; anything else "succeeds" silently.
  const hostStub = (log: string): string => {
    const py = join(tmp('ugas-bench-host-'), 'python3');
    writeFileSync(py, `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path'); const argv = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, argv.join(' ') + ' PIP_REQUIRE_VIRTUALENV=' + process.env.PIP_REQUIRE_VIRTUALENV + '\\n');
const a = argv.join(' ');
if (a.includes('-m venv')) { const d = argv[argv.length - 1]; fs.mkdirSync(path.join(d, 'bin'), { recursive: true }); fs.copyFileSync(__filename, path.join(d, 'bin', 'python3')); fs.chmodSync(path.join(d, 'bin', 'python3'), 0o755); fs.writeFileSync(path.join(d, 'pyvenv.cfg'), 'include-system-site-packages = false\\n'); }
else if (a.includes('version_info[:2]')) console.log('3.13');
else if (a.includes(' -c ')) { const d = fs.realpathSync(path.dirname(path.dirname(__filename))); console.log(JSON.stringify({ version: '3.13.1', executable: __filename, prefix: d, base_prefix: '/usr', packages: {}, modules: {}, dist_paths: {}, module_files: {}, sys_path: [], site_packages: [], stdlib: [] })); }
`);
    chmodSync(py, 0o755);
    return py;
  };
  const pipCalls = (log: string) => (existsSync(log) ? readFileSync(log, 'utf8') : '').split('\n').filter((l) => l.includes('-m pip'));

  it('refuses an existing directory it did not make, runs no pip, and leaves it alone, with or without --rebuild', () => {
    for (const extra of [[], ['--rebuild']]) {
      const dir = tmp();
      writeFileSync(join(dir, 'keep.txt'), 'x');
      const log = join(tmp(), 'argv.log');
      const r = cli(dir, ['--python', hostStub(log), ...extra]);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/no .*marker/);
      expect(readFileSync(join(dir, 'keep.txt'), 'utf8')).toBe('x');
      expect(existsSync(log) ? readFileSync(log, 'utf8') : '').toBe('');
    }
  });

  it('builds from nothing: marker first, pip only inside the new venv with PIP_REQUIRE_VIRTUALENV, and a failed build gets no digest', () => {
    const dir = join(tmp(), 'env');
    const log = join(tmp(), 'argv.log');
    const r = cli(dir, ['--python', hostStub(log)]);
    expect(r.status).toBe(1);
    expect(pipCalls(log)).toEqual([expect.stringMatching(/^-I -m pip install --require-hashes .* PIP_REQUIRE_VIRTUALENV=1$/)]);
    expect(readFileSync(join(dir, OWNER_FILE), 'utf8')).toContain('pnpm bench:python-env');
    expect(existsSync(join(dir, DIGEST_FILE))).toBe(false);
    // A later run takes it for unfinished: verify fails, no pip; --rebuild may remove it because of the marker.
    const again = cli(dir, ['--python', hostStub(log)]);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain('did not finish');
    expect(pipCalls(log)).toHaveLength(1);
    const re = cli(dir, ['--python', hostStub(log), '--rebuild']);
    expect(re.stdout).toContain('removed');
    expect(pipCalls(log)).toHaveLength(2);
  });

  it('round 6, finding 2: a directory created between the existence check and the claim is never claimed or touched', () => {
    const dir = join(tmp(), 'env');
    const log = join(tmp(), 'argv.log');
    const stub = hostStub(log);
    // The race: the host interpreter's version probe runs after the existence check; it creates the directory.
    writeFileSync(stub, readFileSync(stub, 'utf8').replace("else if (a.includes('version_info[:2]')) console.log('3.13');",
      `else if (a.includes('version_info[:2]')) { fs.mkdirSync(${JSON.stringify(dir)}); fs.writeFileSync(path.join(${JSON.stringify(dir)}, 'keep.txt'), 'x'); console.log('3.13'); }`));
    const r = cli(dir, ['--python', stub]);
    expect(r.status).toBe(1);
    expect(existsSync(join(dir, OWNER_FILE)), 'marker written into a foreign directory').toBe(false);
    expect(readFileSync(join(dir, 'keep.txt'), 'utf8')).toBe('x');
    expect(pipCalls(log)).toHaveLength(0);
    expect(readFileSync(log, 'utf8')).not.toContain('-m venv');
  });

  it('round 6, finding 2: --rebuild removes by renaming first and needs a well-formed marker; a build stops when the root is swapped', () => {
    const parent = tmp();
    const dir = join(parent, 'env');
    const log = join(tmp(), 'argv.log');
    expect(cli(dir, ['--python', hostStub(log)]).status).toBe(1); // failed build: marker, no digest
    expect(readFileSync(join(dir, OWNER_FILE), 'utf8')).toMatch(/^made by pnpm bench:python-env\ntoken [0-9a-f]{32}\n$/);
    // A malformed marker is not proof.
    chmodSync(join(dir, OWNER_FILE), 0o644);
    writeFileSync(join(dir, OWNER_FILE), 'made by pnpm bench:python-env\ntoken nope\n');
    const bad = cli(dir, ['--python', hostStub(log), '--rebuild']);
    expect(bad.status).toBe(1);
    expect(existsSync(dir)).toBe(true);
    // A build whose root is swapped after the claim (here by its own venv step) stops before pip and writes nothing.
    const dir2 = join(parent, 'env2');
    const stub = hostStub(log);
    writeFileSync(stub, readFileSync(stub, 'utf8').replace("if (a.includes('-m venv')) {", `if (a.includes('-m venv')) { fs.renameSync(argv[argv.length - 1], argv[argv.length - 1] + '.moved'); fs.mkdirSync(argv[argv.length - 1]); fs.writeFileSync(path.join(argv[argv.length - 1], 'keep.txt'), 'x'); process.exit(0);`));
    const before = pipCalls(log).length;
    const r = cli(dir2, ['--python', stub]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('no longer the directory');
    expect(pipCalls(log)).toHaveLength(before);
    expect(readdirSync(dir2)).toEqual(['keep.txt']);
  });
});

describe('environment digest and read-only', () => {
  it('sees a file change, and never follows a symlink when changing permissions', () => {
    const dir = tmp();
    const outside = join(tmp(), 'host-python');
    writeFileSync(outside, 'x');
    chmodSync(outside, 0o755);
    mkdirSync(join(dir, 'lib'));
    writeFileSync(join(dir, 'lib', 'a.py'), 'a');
    symlinkSync(outside, join(dir, 'python3'));
    writeEnvDigest(dir);
    const before = envDigest(dir);
    setEnvWritable(dir, false);
    expect(statSync(join(dir, 'lib', 'a.py')).mode & 0o222).toBe(0);
    expect(statSync(outside).mode & 0o777).toBe(0o755);
    expect(envDigest(dir)).toBe(before);
    setEnvWritable(dir, true);
    writeFileSync(join(dir, 'lib', 'a.py'), 'ab');
    expect(envDigest(dir)).not.toBe(before);
  });
});

describe('review round 2: an environment is trusted only if this command built it from nothing', () => {
  const cli = (envDir: string, extra: string[] = []) => spawnSync(process.execPath, [join(REPO_ROOT, 'src', 'runner', 'python-env-cli.ts'), ...extra], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', UGAS_BENCH_PYTHON_ENV: envDir } });

  it('finding 1: never runs pip on an existing environment and never rewrites its digest, even after a same-size edit', () => {
    const dir = fakePythonEnv();
    const log = join(dir, 'argv.log');
    // Log every call to the environment's interpreter, then answer as before.
    const py = join(dir, 'bin', 'python3');
    writeFileSync(py, readFileSync(py, 'utf8').replace('\n', `\nrequire('node:fs').appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n');\n`));
    writeEnvDigest(dir);
    const file = join(dir, 'lib', 'site-packages', 'yaml.py');
    const st = statSync(file);
    writeFileSync(file, '# evil\n');
    utimesSync(file, st.atime, st.mtime);
    const digestBefore = readFileSync(join(dir, DIGEST_FILE), 'utf8');
    const r = cli(dir);
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toContain('--rebuild');
    expect((existsSync(log) ? readFileSync(log, 'utf8') : '')).not.toContain('-m pip');
    expect(readFileSync(join(dir, DIGEST_FILE), 'utf8')).toBe(digestBefore);
    expect(readFileSync(file, 'utf8')).toBe('# evil\n');
  });

  it('says up to date for an unchanged environment it built', () => {
    const r = cli(fakePythonEnv());
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('up to date');
  });

  it('the digest covers contents: a change that keeps size and modification time is seen', () => {
    const dir = fakePythonEnv();
    const before = envDigest(dir);
    const file = join(dir, 'lib', 'site-packages', 'yaml.py');
    const st = statSync(file);
    writeFileSync(file, '# evil\n');
    utimesSync(file, st.atime, st.mtime);
    expect(envDigest(dir)).not.toBe(before);
    expect(checkPythonEnv({ envDir: dir }).problems.join()).toContain('changed since');
  });

  it('finding 2: refuses locked packages or modules loaded from outside the environment, foreign sys.path entries and system site packages', () => {
    const outside = '/opt/elsewhere/site-packages';
    const cases: Array<[Partial<Probe>, string]> = [
      [{ dist_paths: { pyyaml: `${outside}/PyYAML-6.0.3.dist-info` } }, 'outside'],
      [{ module_files: { yaml: `${outside}/yaml/__init__.py`, jsonschema: null } }, 'outside'],
      [{ sys_path: [outside] }, 'sys.path'],
    ];
    for (const [over, text] of cases) {
      const r = checkPythonEnv({ probe: () => probe(over) });
      expect(r.ok, text).toBe(false);
      expect(r.problems.join('\n')).toContain(text);
    }
    const dir = fakePythonEnv();
    setEnvWritable(dir, true);
    writeFileSync(join(dir, 'pyvenv.cfg'), 'home = /usr/bin\ninclude-system-site-packages = true\n');
    expect(checkPythonEnv({ envDir: dir }).problems.join()).toContain('include-system-site-packages');
  });

  it('finding 2: a .pth file added after the build fails the check', () => {
    const dir = fakePythonEnv();
    writeFileSync(join(dir, 'lib', 'site-packages', 'evil.pth'), '/opt/elsewhere\n');
    expect(checkPythonEnv({ envDir: dir }).problems.join()).toContain('evil.pth');
  });

  it('refuses a directory without the marker, even with --rebuild, and leaves it alone', () => {
    const dir = fakePythonEnv();
    rmSync(join(dir, OWNER_FILE));
    for (const extra of [[], ['--rebuild']]) {
      const r = cli(dir, extra);
      expect(r.status).toBe(1);
      expect(existsSync(join(dir, 'pyvenv.cfg'))).toBe(true);
    }
  });

  it('removes a read-only tree only when its marker proves this command made it, never following a symlink', () => {
    const outside = join(tmp(), 'host-python');
    writeFileSync(outside, 'x');
    const dir = fakePythonEnv();
    symlinkSync(outside, join(dir, 'bin', 'python-link'));
    setEnvWritable(dir, false);
    removeOwnedEnv(dir);
    expect(existsSync(dir)).toBe(false);
    expect(readFileSync(outside, 'utf8')).toBe('x');
    const foreign = tmp();
    writeFileSync(join(foreign, 'keep.txt'), 'x');
    expect(() => removeOwnedEnv(foreign)).toThrow('marker');
    expect(existsSync(join(foreign, 'keep.txt'))).toBe(true);
  });
});

describe('review round 3: the checker runs nothing unchecked, keeps its baseline, and never blocks', () => {
  it('finding 1: a planted .pth that would delete itself when the interpreter starts is refused before the interpreter runs', () => {
    const dir = fakePythonEnv();
    const ran = join(tmp(), 'interpreter-ran');
    const pth = join(dir, 'lib', 'site-packages', 'evil.pth');
    // The interpreter does what an executable .pth would: a side effect, then removes the .pth so a later digest sees the old tree.
    const py = join(dir, 'bin', 'python3');
    writeFileSync(py, readFileSync(py, 'utf8').replace('\n', `\nconst fs = require('node:fs'); if (fs.existsSync(${JSON.stringify(pth)})) { fs.writeFileSync(${JSON.stringify(ran)}, 'x'); fs.rmSync(${JSON.stringify(pth)}); }\n`));
    writeEnvDigest(dir);
    writeFileSync(pth, 'import os\n');
    const r = checkPythonEnv({ envDir: dir });
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toContain('evil.pth');
    expect(existsSync(ran)).toBe(false);
  });

  it('finding 1: a change made while the interpreter runs fails the check', () => {
    const dir = fakePythonEnv();
    const py = join(dir, 'bin', 'python3');
    writeFileSync(py, readFileSync(py, 'utf8').replace('\n', `\nrequire('node:fs').appendFileSync(${JSON.stringify(join(dir, 'lib', 'site-packages', 'yaml.py'))}, '#');\n`));
    writeEnvDigest(dir);
    expect(checkPythonEnv({ envDir: dir }).problems.join()).toContain('changed while its interpreter ran');
  });

  it('finding 2: a rewritten digest file does not hide a change from the baseline kept in memory, and the record carries it', () => {
    const dir = fakePythonEnv();
    const start = checkPythonEnv({ envDir: dir });
    expect(start.ok, start.problems.join()).toBe(true);
    expect(start.info!.env_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(start.info!.env_sha256).toBe(start.digest!.sha256);
    writeFileSync(join(dir, 'lib', 'site-packages', 'yaml.py'), '# changed\n');
    chmodSync(join(dir, DIGEST_FILE), 0o644);
    writeEnvDigest(dir);
    expect(checkPythonEnv({ envDir: dir }).ok).toBe(true); // the stored file alone is fooled
    const r = checkPythonEnv({ envDir: dir, baseline: start.digest! });
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toContain('changed since');
  });

  it('finding 2: the digest is the same for the same contents in another directory', () => {
    const a = fakePythonEnv();
    const b = tmp();
    spawnSync('cp', ['-R', `${a}/.`, b]);
    expect(filesystemProblems(b).digest!.sha256).toBe(filesystemProblems(a).digest!.sha256);
  });

  // Run in a child process: a regression would block inside a synchronous read, which no vitest timeout can stop.
  const checkInChild = (dir: string) => spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { checkPythonEnv } from ${JSON.stringify(join(REPO_ROOT, 'src', 'runner', 'python-env.ts'))}; console.log(JSON.stringify(checkPythonEnv({ envDir: ${JSON.stringify(dir)} })));`],
  { encoding: 'utf8', timeout: 10_000 });

  it('finding 3: a FIFO in the environment fails the check without being opened', () => {
    const dir = fakePythonEnv();
    expect(spawnSync('mkfifo', [join(dir, 'lib', 'site-packages', 'pipe')]).status).toBe(0);
    const r = checkInChild(dir);
    expect(r.error, 'the check blocked').toBeUndefined();
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.ok).toBe(false);
    expect(out.problems.join()).toContain('pipe is not a regular file');
  }, 20_000);

  it('finding 3: a file larger than the byte bound fails the check', () => {
    const dir = fakePythonEnv();
    // A sparse file: no real disk use.
    expect(spawnSync('truncate', ['-s', String(MAX_ENV_BYTES + 1), join(dir, 'lib', 'big')]).status).toBe(0);
    expect(checkPythonEnv({ envDir: dir }).problems.join()).toContain('more than');
  }, 30_000);
});

describe('review round 4: every read inside the environment goes through one safe reader', () => {
  const checkInChild = (dir: string) => spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { checkPythonEnv } from ${JSON.stringify(join(REPO_ROOT, 'src', 'runner', 'python-env.ts'))}; console.log(JSON.stringify(checkPythonEnv({ envDir: ${JSON.stringify(dir)} })));`],
  { encoding: 'utf8', timeout: 10_000 });

  for (const name of ['pyvenv.cfg', DIGEST_FILE, OWNER_FILE]) {
    it(`finding 1: a FIFO in place of ${name} fails the check without blocking`, () => {
      const dir = fakePythonEnv();
      rmSync(join(dir, name));
      expect(spawnSync('mkfifo', [join(dir, name)]).status).toBe(0);
      const r = checkInChild(dir);
      expect(r.error, 'the check blocked').toBeUndefined();
      expect(r.status, r.stderr).toBe(0);
      expect(JSON.parse(r.stdout).ok).toBe(false);
    }, 20_000);
  }

  it('finding 1: the stored digest replaced by a link is refused', () => {
    const dir = fakePythonEnv();
    const copy = join(tmp(), 'digest.json');
    writeFileSync(copy, readFileSync(join(dir, DIGEST_FILE)));
    rmSync(join(dir, DIGEST_FILE));
    symlinkSync(copy, join(dir, DIGEST_FILE));
    expect(checkPythonEnv({ envDir: dir }).ok).toBe(false);
  });
});

describe('pnpm bench:python-env stops its children on a signal', () => {
  const cli = (envDir: string) => spawnSync(process.execPath, [join(REPO_ROOT, 'src', 'runner', 'python-env-cli.ts')], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', UGAS_BENCH_PYTHON_ENV: envDir } });
  it('a SIGTERM during the build stops the child group, exits 143, and leaves a marked directory without digest that a later run refuses', async () => {
    const { spawn } = await import('node:child_process');
    const base = tmp('ugas-bench-pyenv-int-');
    const envDir = join(base, 'env');
    const pids = join(base, 'pids');
    // A host python3: answers the version question, then hangs in `-m venv` with a grandchild in its group.
    const host = join(base, 'python3');
    writeFileSync(host, `#!/bin/sh\ncase "$2" in\n  -c) echo 3.13 ;;\n  -m) /bin/sleep 60 & echo "$$ $!" > ${JSON.stringify(pids)}; wait ;;\nesac\n`);
    chmodSync(host, 0o755);
    const child = spawn(process.execPath, [join(REPO_ROOT, 'src', 'runner', 'python-env-cli.ts'), '--python', host], { env: { PATH: process.env.PATH ?? '', UGAS_BENCH_PYTHON_ENV: envDir }, stdio: 'ignore' });
    const deadline = Date.now() + 20_000;
    while (!existsSync(pids) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(pids)).toBe(true);
    await new Promise((r) => setTimeout(r, 200));
    const status = new Promise<number | null>((done) => child.on('exit', (c, s) => done(s === null ? c : -1)));
    child.kill('SIGTERM');
    expect(await status).toBe(143);
    const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    for (const p of readFileSync(pids, 'utf8').trim().split(' ').map(Number)) expect(alive(p), `pid ${p}`).toBe(false);
    // What a failed build leaves: the marker, no digest; a later run refuses it, --rebuild may remove it.
    expect(existsSync(join(envDir, OWNER_FILE))).toBe(true);
    expect(existsSync(join(envDir, DIGEST_FILE))).toBe(false);
    const again = cli(envDir);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain('--rebuild');
  }, 40_000);
});
