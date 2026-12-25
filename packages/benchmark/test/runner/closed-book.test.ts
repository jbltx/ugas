import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateResult } from '../../src/result.ts';
import { claudePermissions } from '../../src/runner/claude-code.ts';
import { closedBookList, CODEX_NETWORK_FILE, loadAllowList, SPEC_HOST } from '../../src/runner/network.ts';
import { defaultNetworkProbe, prepareSandbox } from '../../src/runner/sandbox.ts';
import { fakePythonEnv, fakeSkills, tmp } from './helpers.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const env: NodeJS.ProcessEnv = { ...process.env, UGAS_BENCH_PYTHON_ENV: fakePythonEnv() };
delete env.UGAS_BENCH_ALLOW_MODEL_RUNS;
// Every agent command below is a --dry-run or a refusal, and no --allow-model-runs is given: harmless if a refusal failed.
const bench = (args: string[]) => spawnSync(process.execPath, ['src/runner/cli.ts', ...args], { cwd: root, encoding: 'utf8', env });
const hosts = (path?: string) => closedBookList(loadAllowList(path)).entries.map((e) => `${e.host}:${e.port}`);

describe('closed-book allow list', () => {
  it('holds only the model API for each driver, with its own hash, and leaves the tracked lists as they are', () => {
    expect(hosts()).toEqual(['api.anthropic.com:443']);
    expect(hosts(CODEX_NETWORK_FILE)).toEqual(['api.openai.com:443']);
    expect(loadAllowList().entries.map((e) => e.host)).toContain(SPEC_HOST);
    expect(loadAllowList(CODEX_NETWORK_FILE).entries.map((e) => e.host)).toContain(SPEC_HOST);
    expect(closedBookList(loadAllowList()).sha256).not.toBe(loadAllowList().sha256);
    expect(closedBookList(loadAllowList()).sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is refused by the sandbox in the open network mode, before anything starts', async () => {
    const r = await prepareSandbox({ claudeBin: '/none', envDir: tmp(), protect: [], runsRoot: tmp(), outRoot: tmp(), network: 'open', closedBook: true });
    expect(r.setup).toBeNull();
    expect(r.problems.join()).toContain('spec site reachable');
  });

  it('keeps the spec site as the probes\' own target, on their own proxy', () => {
    const probe = defaultNetworkProbe({ mode: 'proxied', allow: closedBookList(loadAllowList()), closedBook: true });
    expect(probe.target).toEqual({ host: SPEC_HOST, port: 443, tls: true });
    expect(probe.allow.map((e) => e.host)).toEqual([SPEC_HOST]);
    // Without the closed-book mark a list with no spec site still has no probe target, as before.
    expect(defaultNetworkProbe({ mode: 'proxied', allow: closedBookList(loadAllowList()) }).target).toBeNull();
  });
});

describe('closed-book permissions', () => {
  it('drops only the spec site fetch', () => {
    for (const sandboxed of [false, true]) {
      const normal = claudePermissions('/w', sandboxed, '/priv').allowedTools;
      const closed = claudePermissions('/w', sandboxed, '/priv', true).allowedTools;
      expect(normal).toContain('WebFetch(domain:ugas.jbltx.com)');
      expect(closed.some((t) => t.startsWith('WebFetch'))).toBe(false);
      expect(closed).toEqual(normal.filter((t) => t !== 'WebFetch(domain:ugas.jbltx.com)'));
    }
  });
});

describe('closed-book cli', () => {
  it('refuses skills, --unsandboxed and the open network, starting and writing nothing', () => {
    const out = tmp();
    const base = ['run', '--driver', 'claude-code', '--max-cost-usd', '1', '--model', 'm', '--protect', tmp(), '--task', 'fireball', '--runs-dir', tmp(), '--out', out, '--dry-run', '--closed-book'];
    const cases: Array<[string[], string]> = [
      [[...base, '--skills-dir', fakeSkills()], '--closed-book cannot be combined with --skills-dir'],
      [[...base, '--unlocked-skills'], '--closed-book cannot be combined with --unlocked-skills'],
      [[...base, '--no-skills', '--skills-dir', fakeSkills()], '--no-skills cannot be combined with --skills-dir'],
      [[...base, '--unsandboxed'], '--closed-book cannot be combined with --unsandboxed'],
      [[...base, '--network', 'open'], '--closed-book needs --network proxied'],
      [['preflight', '--closed-book', '--network', 'open'], '--closed-book needs --network proxied'],
      [['preflight', '--closed-book', '--skills-dir', fakeSkills()], '--closed-book cannot be combined with --skills-dir'],
    ];
    for (const [args, message] of cases) {
      const r = bench(args);
      expect(r.status, args.join(' ')).toBe(2);
      expect(r.stderr).toContain(message);
    }
    expect(readdirSync(out)).toEqual([]);
  }, 60_000);

  it('says so on a dry run for both drivers, with or without --no-skills', () => {
    for (const extra of [['--driver', 'claude-code'], ['--driver', 'claude-code', '--no-skills'], ['--driver', 'codex']]) {
      const r = bench(['run', ...extra, '--max-cost-usd', '1', '--model', 'm', '--protect', tmp(), '--task', 'fireball', '--closed-book', '--dry-run']);
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toContain('closed book: no skills, and the spec site is not reachable');
      expect(r.stdout).not.toContain('skills: none (--no-skills)');
    }
  }, 30_000);

  it('records the marker with no skills, and the same prompt as a normal run', () => {
    const out = tmp();
    const run = (id: string, extra: string[]) => {
      const r = bench(['run', '--driver', 'fake', '--solution', 'reference', '--task', 'fireball', ...extra, '--run-id', id, '--runs-dir', tmp(), '--out', out]);
      expect(r.status, r.stderr).toBe(0);
      return JSON.parse(readFileSync(join(out, id, 'fireball', '1', 'record.json'), 'utf8'));
    };
    const closed = run('closed', ['--closed-book']);
    const plain = run('plain', []);
    const ablation = run('ablation', ['--no-skills']);
    expect(validateResult(closed), JSON.stringify(validateResult.errors)).toBe(true);
    expect(closed.run.closed_book).toBe(true);
    expect(closed.run.skills_lock).toBe('none');
    expect(plain.run.closed_book).toBeUndefined();
    expect(ablation.run.closed_book).toBeUndefined();
    expect(ablation.run.skills_lock).toBe('none');
    expect(closed.run.prompt_sha256).toMatch(/^[0-9a-f]{64}$/);
    for (const k of ['prompt_sha256', 'prompt_suffix', 'brief_sha256', 'protocol']) {
      expect(closed.run[k], k).toBe(plain.run[k]);
      expect(closed.run[k], k).toBe(ablation.run[k]);
    }
  }, 60_000);
});
