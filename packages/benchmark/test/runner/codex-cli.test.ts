// The codex driver at the command line: the calibration gate, the dry run and preflight. No model call: every
// real-run case below stays behind the spend guard or a refusal, and its binary is a stub that only leaves a mark.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { preflight } from '../../src/runner/preflight.ts';
import { fakePythonEnv, fakeSkills, stubExecutable, tmp } from './helpers.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const env = { ...process.env };
for (const k of ['UGAS_BENCH_ALLOW_MODEL_RUNS', 'CODEX_API_KEY', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[k];
env.UGAS_BENCH_PYTHON_ENV = fakePythonEnv();
const bench = (args: string[], extra: Record<string, string> = {}) =>
  spawnSync(process.execPath, ['src/runner/cli.ts', ...args], { cwd: root, encoding: 'utf8', env: { ...env, ...extra } });

const PRICED = 'gpt-5.3-codex';
function base(model = PRICED) {
  const mark = join(tmp(), 'mark');
  const bin = stubExecutable("require('node:fs').writeFileSync(process.env.STUB_MARK, 'ran');");
  return { mark, args: ['run', '--driver', 'codex', '--max-cost-usd', '0.5', '--model', model, '--skills-dir', fakeSkills(), '--protect', tmp(), '--codex-bin', bin, '--runs-dir', tmp(), '--out', tmp(), '--task', 'fireball', '--unlocked-skills'] };
}
const ran = (mark: string): boolean => { try { readFileSync(mark); return true; } catch { return false; } };

describe('codex at the command line', () => {
  it('plans a dry run without a key, and says the driver is not calibrated', () => {
    const { args, mark } = base();
    const r = bench([...args, '--dry-run'], { STUB_MARK: mark });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('codex driver: not calibrated; a real run needs --calibration-run');
    expect(r.stdout).toContain('dry run: nothing started');
    expect(ran(mark)).toBe(false);
  });

  it('refuses a real run without --calibration-run before any other guard', () => {
    const { args, mark } = base();
    const r = bench(args, { STUB_MARK: mark });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('the codex driver is not calibrated yet');
    expect(ran(mark)).toBe(false);
  });

  it('limits --calibration-run to one task, one model and one repeat, and to the codex driver', () => {
    const { args } = base();
    for (const extra of [['--task', 'shield-absorb'], ['--model', 'other'], ['--repeat', '2']]) {
      const r = bench([...args, '--calibration-run', '--dry-run', ...extra]);
      expect(r.status, extra.join(' ')).toBe(2);
      expect(r.stderr).toContain('--calibration-run takes exactly one --task, one --model and --repeat 1');
    }
    const claude = bench(['run', '--driver', 'claude-code', '--calibration-run', '--dry-run']);
    expect(claude.status).toBe(2);
    expect(claude.stderr).toContain('--calibration-run is for --driver codex only');
  }, 30_000);

  it('refuses an unpriced model, and a calibration run without CODEX_API_KEY', () => {
    const unpriced = base('no-such-model');
    const r1 = bench([...unpriced.args, '--calibration-run', '--allow-model-runs'], { STUB_MARK: unpriced.mark, UGAS_BENCH_ALLOW_MODEL_RUNS: '1' });
    expect(r1.status).toBe(2);
    expect(r1.stderr).toContain('no price for model no-such-model');
    const { args, mark } = base();
    const r2 = bench([...args, '--calibration-run', '--allow-model-runs'], { STUB_MARK: mark, UGAS_BENCH_ALLOW_MODEL_RUNS: '1' });
    expect(r2.status).toBe(2);
    expect(r2.stderr).toContain('CODEX_API_KEY is not set');
    expect(ran(mark) || ran(unpriced.mark)).toBe(false);
  });

  it('refuses --unsandboxed for codex', () => {
    const { args } = base();
    const r = bench([...args, '--unsandboxed', '--dry-run']);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('cannot run --unsandboxed');
  });
});

describe('codex preflight', () => {
  const goodEnv = () => ({ ok: true, python: '/venv/bin/python3', problems: [], info: { version: '3.13.1', packages: {}, lock_sha256: 'a'.repeat(64), env_sha256: 'b'.repeat(64) }, digest: { sha256: 'b'.repeat(64), pth: [] } });
  const okFetch = (async () => new Response(JSON.stringify({ latest: 'v1.0.0-draft.29', versions: [{ version: 'v1.0.0-draft.29' }] }))) as unknown as typeof fetch;
  const help = '  --json\n  --skip-git-repo-check\n  --ignore-user-config\n  --ignore-rules\n  --dangerously-bypass-approvals-and-sandbox\n';

  it('checks the codex binary, its flags, prices, admin folder and key, with no claude item', async () => {
    const codex = stubExecutable(`console.log(process.argv[2] === 'exec' ? ${JSON.stringify(help)} : 'codex-cli 1.2.3');`);
    const python = stubExecutable("console.log('Python 3.12.0');");
    const saved = process.env.CODEX_API_KEY;
    delete process.env.CODEX_API_KEY;
    try {
      const items = await preflight({ driver: 'codex', codexBin: codex, adminDir: join(tmp(), 'none'), platform: 'linux', checkEnv: goodEnv, python, noSkills: true, fetchImpl: okFetch });
      const byName = Object.fromEntries(items.map((i) => [i.name, i]));
      expect(byName['codex binary']).toMatchObject({ ok: true, detail: 'codex-cli 1.2.3' });
      expect(byName['codex exec flags']!.ok).toBe(true);
      expect(byName['codex cost cap']!.ok).toBe(true);
      expect(byName['codex admin config']!.ok).toBe(true);
      expect(byName['authentication variable']!.detail).toContain('CODEX_API_KEY is not set');
      expect(byName['codex calibration']!.detail).toContain('not calibrated');
      expect(items.some((i) => i.name.startsWith('claude'))).toBe(false);
      const admin = tmp();
      const flagged = await preflight({ driver: 'codex', codexBin: stubExecutable("console.log('codex-cli 1.2.3');"), adminDir: admin, platform: 'linux', checkEnv: goodEnv, python, noSkills: true, fetchImpl: okFetch });
      expect(flagged.find((i) => i.name === 'codex exec flags')!.ok).toBe(false);
      expect(flagged.find((i) => i.name === 'codex admin config')!.ok).toBe(false);
    } finally {
      if (saved !== undefined) process.env.CODEX_API_KEY = saved;
    }
  }, 30_000);
});
