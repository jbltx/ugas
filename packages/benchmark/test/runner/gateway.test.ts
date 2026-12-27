// The codex driver's gateway provider, with no network: a stub codex, a fake fetch, and a proxy whose name lookups fail.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadUgasJsPlayer } from '../../src/players/ugas-js.ts';
import { validateResult } from '../../src/result.ts';
import { codexArgs, CodexDriver, CODEX_OVERRIDES, loadPrices } from '../../src/runner/codex.ts';
import { filesHoldingHidden, gatewayAllowList, gatewayAllowSha, gatewayConfigToml, hiddenStrings, parseGatewayUrl, redact, type Gateway } from '../../src/runner/gateway.ts';
import { parseCostCap } from '../../src/runner/guard.ts';
import { CODEX_NETWORK_FILE, loadAllowList } from '../../src/runner/network.ts';
import { gatewayItems } from '../../src/runner/preflight.ts';
import { gatewayPrices, pricesCommand, type Fetch } from '../../src/runner/prices.ts';
import { startProxy } from '../../src/runner/proxy.ts';
import { runOne } from '../../src/runner/run.ts';
import { listTasks } from '../../src/task.ts';
import { fakePythonEnv, fakeSkills, stubExecutable, tmp } from './helpers.ts';

/** Obviously fake names: never a real host or key. */
const HOST = 'llm-gw.example.test';
const URL_ = `https://${HOST}`;
const KEY = 'placeholder-codex-key-for-tests-only';
const gw = (): Gateway => parseGatewayUrl(URL_) as Gateway;

const made: string[] = [];
const keep = (d: string): string => { made.push(d); return d; };
const temp = (): string => { const d = tmp('ugas-bench-gw-'); made.push(d); return d; };
let saved: NodeJS.ProcessEnv;
beforeEach(() => { saved = { ...process.env }; process.env.CODEX_API_KEY = KEY; });
afterEach(() => {
  process.env = saved;
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('gateway URL and codex overrides', () => {
  it('takes a plain https URL and appends /v1 once', () => {
    expect(gw()).toEqual({ url: URL_, base: `${URL_}/v1`, host: HOST });
    expect(parseGatewayUrl(`${URL_}/v1/`)).toMatchObject({ base: `${URL_}/v1` });
    expect(parseGatewayUrl(`${URL_}/proxy`)).toMatchObject({ base: `${URL_}/proxy/v1` });
  });

  it('refuses anything else, without naming the value', () => {
    for (const bad of [undefined, '', `http://${HOST}`, `${URL_}/a b`, `${URL_}/"x`, `${URL_}\\x`, `https://u:p@${HOST}`, `${URL_}?a=1`, `${URL_}:8443`, 'https://127.0.0.1', 'https://localhost', `${URL_}/\n`]) {
      const r = parseGatewayUrl(bad);
      expect(typeof r).toBe('string');
      expect(r as string).not.toContain(HOST);
    }
  });

  it('keeps the gateway address off codex exec\'s command line, puts it in config.toml, and excludes the URL variable from the shell', () => {
    const args = codexArgs({ workdir: '/w', prompt: 'P', model: 'm', effort: null }, gw());
    expect(args.join(' ')).not.toContain(HOST);
    expect(args.join(' ')).not.toContain('model_provider');
    expect(args).not.toContain('--ignore-user-config');
    expect(args.slice(-2)).toEqual(['--', 'P']);
    expect(codexArgs({ workdir: '/w', prompt: 'P', model: 'm', effort: null })).toContain('--ignore-user-config');
    const toml = gatewayConfigToml(gw());
    for (const line of ['model_provider = "gateway"', '[model_providers.gateway]', `base_url = "${URL_}/v1"`, 'env_key = "CODEX_API_KEY"', 'wire_api = "responses"']) expect(toml).toContain(line);
    expect(CODEX_OVERRIDES).toContain('shell_environment_policy.exclude=["CODEX_API_KEY", "CODEX_GATEWAY_URL"]');
  });

  it('redacts the URL and host, in any case', () => {
    const h = hiddenStrings(gw());
    expect(redact(`argv base_url="${URL_}/v1" host ${HOST.toUpperCase()}`, h)).toBe('argv base_url="<gateway>" host <gateway>');
  });
});

describe('gateway allow list', () => {
  it('adds the host in memory; the hash covers the file and the fixed placeholder only', () => {
    const file = loadAllowList(CODEX_NETWORK_FILE);
    const a = gatewayAllowList(file, HOST);
    const b = gatewayAllowList(file, 'other-gw.example.test');
    expect(a.entries.some((e) => e.host === HOST && e.port === 443)).toBe(true);
    expect(file.entries.some((e) => e.host === HOST)).toBe(false);
    expect(a.sha256).toBe(b.sha256);
    expect(a.sha256).toBe(gatewayAllowSha(file.sha256));
    expect(a.sha256).not.toBe(file.sha256);
  });

  it('shows the host as <gateway> in the proxy contacts', async () => {
    const p = await startProxy({ allow: { entries: [{ host: HOST, port: 443, reason: 'r' }] }, hide: [HOST], resolve: async () => [] });
    try {
      await new Promise<void>((done) => {
        const c = connect(p.port, '127.0.0.1');
        c.on('error', () => done());
        c.on('data', () => { c.destroy(); done(); });
        c.write(`CONNECT ${HOST}:443 HTTP/1.1\r\n\r\n`);
      });
      await expect.poll(() => p.contacts().length).toBe(1);
      expect(p.contacts()[0]).toMatchObject({ host: '<gateway>', port: 443 });
      expect(JSON.stringify(p.log())).not.toContain(HOST);
    } finally { await p.close(); }
  });
});

describe('gateway prices', () => {
  const reply = { data: [
    { model_name: 'gw-a', model_info: { input_cost_per_token: 1.25e-6, cache_read_input_token_cost: 1.25e-7, output_cost_per_token: 1e-5 } },
    { model_name: 'gw-b', model_info: { input_cost_per_token: 3e-7, output_cost_per_token: 1.2e-6 } },
    { model_name: 'gw-c', model_info: { input_cost_per_token: 3e-7 } },
  ] };

  it('reads per-token prices as per-million, cached defaulting to input', () => {
    const p = gatewayPrices(reply, ['gw-a', 'gw-b'], '2026-12-27');
    expect(p.get('gw-a')).toEqual({ input: 1.25, cached_input: 0.125, output: 10, source: 'gateway', as_of: '2026-12-27' });
    expect(p.get('gw-b')).toMatchObject({ input: 0.3, cached_input: 0.3, output: 1.2 });
    expect(() => gatewayPrices(reply, ['gw-c'], '2026-12-27')).toThrow(/gw-c/);
    expect(() => gatewayPrices(reply, ['nope'], '2026-12-27')).toThrow(/nope/);
  });

  it('takes duplicate entries with equal prices, refuses different ones, and reports a cached-price fallback', () => {
    const dup = { data: [...reply.data, { model_name: 'gw-a', model_info: { input_cost_per_token: 1.25e-6, cache_read_input_token_cost: 1.25e-7, output_cost_per_token: 1e-5 } }, { model_name: 'gw-b', model_info: { input_cost_per_token: 4e-7, output_cost_per_token: 1.2e-6 } }] };
    const fell: string[] = [];
    expect(gatewayPrices(dup, ['gw-a'], '2026-12-27', fell).get('gw-a')).toMatchObject({ input: 1.25 });
    expect(fell).toEqual([]);
    expect(() => gatewayPrices(dup, ['gw-b'], '2026-12-27')).toThrow(/gw-b.*different prices/);
    gatewayPrices(reply, ['gw-a', 'gw-b'], '2026-12-27', fell);
    expect(fell).toEqual(['gw-b']);
  });

  it('fetches with the key, merges into the table, and prints neither URL nor key', async () => {
    const dir = temp();
    const file = join(dir, 'codex.prices.json');
    writeFileSync(file, readFileSync(fileURLToPath(new URL('../../drivers/codex.prices.json', import.meta.url))));
    const calls: Array<{ url: string; auth: string }> = [];
    const fake: Fetch = async (url, init) => { calls.push({ url, auth: init.headers.Authorization! }); return { ok: true, status: 200, json: async () => reply }; };
    const out: string[] = [];
    const status = await pricesCommand(['--gateway', '--model', 'gw-a'], { CODEX_GATEWAY_URL: URL_, CODEX_API_KEY: KEY }, fake, (_fd, t) => out.push(t), { file, today: '2026-12-27' });
    expect(status).toBe(0);
    expect(calls).toEqual([{ url: `${URL_}/v1/model/info`, auth: `Bearer ${KEY}` }]);
    const table = loadPrices(file);
    expect(table.models.get('gw-a')).toMatchObject({ source: 'gateway', as_of: '2026-12-27', input: 1.25 });
    expect(table.models.has('gpt-5.3-codex')).toBe(true);
    expect(out.join('\n')).not.toContain(HOST);
    expect(out.join('\n')).not.toContain(KEY);
    expect(readFileSync(file, 'utf8')).not.toContain(HOST);

    const failing: Fetch = async () => { throw new Error(`connect ECONNREFUSED ${HOST}`); };
    out.length = 0;
    expect(await pricesCommand(['--gateway', '--model', 'gw-a'], { CODEX_GATEWAY_URL: URL_, CODEX_API_KEY: KEY }, failing, (_fd, t) => out.push(t), { file })).toBe(1);
    expect(out.join('\n')).not.toContain(HOST);
    expect(await pricesCommand(['--model', 'gw-a'], {}, fake, () => {}, { file })).toBe(2);
  });
});

describe('gateway preflight items', () => {
  it('reports the variable by name and each model price', () => {
    const items = gatewayItems({ CODEX_GATEWAY_URL: URL_ }, ['gpt-5.3-codex', 'unpriced']);
    expect(items.map((i) => [i.name, i.ok])).toEqual([['gateway URL variable', true], ['gateway URL https', true], ['gateway price gpt-5.3-codex', true], ['gateway price unpriced', false]]);
    expect(JSON.stringify(items)).not.toContain(HOST);
    expect(gatewayItems({}, []).every((i) => !i.ok)).toBe(true);
  });
});

const task = listTasks(fileURLToPath(new URL('../../tasks/', import.meta.url))).find((t) => t.task.id === 'fireball')!;
const player = await loadUgasJsPlayer();
const STREAM = ['{"type":"thread.started","thread_id":"t"}', '{"type":"turn.started"}', '{"type":"turn.completed","usage":{"input_tokens":10,"cached_input_tokens":0,"output_tokens":1}}'];
const PRICES = { sha256: 'x', models: new Map([['m', { input: 1, cached_input: 0.1, output: 10, source: 'gateway', as_of: '2026-01-01' }]]) };

describe('gateway runs through runOne (stub codex)', () => {
  /** A stub that saves its argv outside the run, writes one YAML file and prints `lines`. */
  const run = async (lines: string[], keepWorkdir = false, workdirLeak = false) => {
    const base = temp();
    const argvFile = join(base, 'argv.json');
    const bin = stubExecutable(`
const fs = require('node:fs');
if (process.argv[2] === '--version') { console.log('codex-cli 9.9.9'); process.exit(0); }
const home = process.env.CODEX_HOME;
fs.writeFileSync(${JSON.stringify(argvFile)}, JSON.stringify({ argv: process.argv.slice(2), env: Object.keys(process.env), codexHome: home, config: fs.readFileSync(home + '/config.toml', 'utf8') }));
fs.mkdirSync('ugas/p/entities', { recursive: true });
fs.writeFileSync('ugas/p/entities/a.yaml', 'Name: A\\n');
if (${JSON.stringify(workdirLeak)}) fs.writeFileSync('notes.txt', ${JSON.stringify(`via ${HOST}`)});
process.stdout.write(${JSON.stringify(lines.join('\n'))} + '\\n');`);
    made.push(join(bin, '..'));
    process.env.CODEX_GATEWAY_URL = URL_;
    const driver = new CodexDriver({ bin, maxCost: parseCostCap('1') as Exclude<ReturnType<typeof parseCostCap>, string>, prices: PRICES, gateway: gw() });
    const runDir = join(base, 'out', '1');
    const record = await runOne({ task, driver, solution: 'agent', model: 'm', effort: null, skillsDir: null, workdir: join(base, 'work'), runDir, runId: 'r', player, timeoutMs: 20_000, keepWorkdir, noSkills: true });
    return { record, runDir, workdir: join(base, 'work'), call: JSON.parse(readFileSync(argvFile, 'utf8')) as { argv: string[]; env: string[]; codexHome: string; config: string } };
  };
  const allText = (dir: string): string => readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(join(dir, f)).isFile()).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');

  it('records provider gateway, names the host nowhere, and keeps the URL variable from the agent', async () => {
    const { record, runDir, call } = await run(STREAM);
    expect(validateResult(record)).toBe(true);
    expect(record.run.provider).toBe('gateway');
    expect(record.run.exit).toBe('ok');
    expect(call.argv.join(' ')).not.toContain(HOST);
    expect(call.config).toContain(`base_url = "${URL_}/v1"`);
    expect(existsSync(call.codexHome)).toBe(false);
    expect(call.env).not.toContain('CODEX_GATEWAY_URL');
    expect(JSON.stringify(record)).not.toContain(HOST);
    expect(allText(runDir)).not.toContain(HOST);
  });

  it('turns a run whose transcript holds the host into an error and keeps no such file', async () => {
    const leak = JSON.stringify({ type: 'item.completed', item: { id: 'i', type: 'agent_message', text: `talking to ${HOST}` } });
    const { record, runDir } = await run([STREAM[0]!, STREAM[1]!, leak, STREAM[2]!]);
    expect(validateResult(record)).toBe(true);
    expect(record.run.exit).toBe('error');
    expect(record.run.error).toBe('gateway host leaked');
    expect(record.run.provider).toBe('gateway');
    expect(existsSync(join(runDir, 'transcript.jsonl'))).toBe(false);
    expect(filesHoldingHidden(runDir, [HOST])).toEqual([]);
    expect(allText(runDir)).not.toContain(HOST);
  });

  it('checks a kept work directory too: a file there holding the host fails the run and is removed', async () => {
    const { record, workdir, call } = await run(STREAM, true, true);
    expect(validateResult(record)).toBe(true);
    expect(record.run.error).toBe('gateway host leaked');
    expect(existsSync(join(workdir, 'notes.txt'))).toBe(false);
    expect(filesHoldingHidden(workdir, [HOST])).toEqual([]);
    expect(existsSync(call.codexHome)).toBe(false);
  });
});

describe('gateway at the command line', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const bench = (args: string[], extra: Record<string, string> = {}) => {
    const env: NodeJS.ProcessEnv = { ...saved, UGAS_BENCH_PYTHON_ENV: keep(fakePythonEnv()), ...extra };
    for (const k of ['UGAS_BENCH_ALLOW_MODEL_RUNS', 'CODEX_API_KEY', 'CODEX_GATEWAY_URL']) if (!(k in extra)) delete env[k];
    return spawnSync(process.execPath, ['src/runner/cli.ts', ...args], { cwd: root, encoding: 'utf8', env });
  };
  const args = () => ['run', '--driver', 'codex', '--gateway', '--max-cost-usd', '0.5', '--model', 'gpt-5.3-codex', '--skills-dir', keep(fakeSkills()), '--protect', temp(), '--runs-dir', temp(), '--out', temp(), '--task', 'fireball', '--unlocked-skills', '--calibration-run'];

  it('dry run names the variable, never the value; a real run without a valid URL is refused', () => {
    const dry = bench([...args(), '--dry-run'], { CODEX_GATEWAY_URL: URL_ });
    expect(dry.status).toBe(0);
    expect(dry.stdout).toContain('provider: gateway, from CODEX_GATEWAY_URL (set, https)');
    expect(dry.stdout + dry.stderr).not.toContain(HOST);
    const bad = bench(args(), { CODEX_GATEWAY_URL: `http://${HOST}` });
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('CODEX_GATEWAY_URL is not an https URL');
    expect(bad.stderr).not.toContain(HOST);
    expect(bench(['run', '--driver', 'fake', '--solution', 'reference', '--gateway', '--dry-run']).status).toBe(2);
    expect(bench(['preflight', '--driver', 'claude-code', '--gateway']).status).toBe(2);
  });
});
