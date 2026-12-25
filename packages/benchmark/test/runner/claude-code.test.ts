import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentEnv, claudeArgs, ClaudeCodeDriver, ENV_PASS, ENV_SET, initContext } from '../../src/runner/claude-code.ts';
import { parseCostCap } from '../../src/runner/guard.ts';
import { loadBuiltins } from '../../src/runner/builtins.ts';
import { stubExecutable, tmp } from './helpers.ts';

const init = { type: 'system', subtype: 'init', model: 'claude-test-1', cwd: '.', session_id: 's' };
const result = {
  type: 'result', subtype: 'success', is_error: false, duration_ms: 1234, num_turns: 5, result: 'done', session_id: 's',
  total_cost_usd: 0.25, usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 7, cache_creation_input_tokens: 3 },
  modelUsage: { 'claude-test-1': { outputTokens: 50 } },
};
const toolUse = (input: Record<string, unknown>) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input }] } });

/** A stub `claude`: records its argv and cwd, writes a YAML file, prints the lines given. */
function stub(lines: unknown[], { code = 0, sleepMs = 0, raw = '' } = {}): string {
  const out = lines.map((l) => JSON.stringify(l)).join('\n');
  return stubExecutable(`
const fs = require('node:fs');
if (process.argv[2] === '--version') { console.log('9.9.9 (Claude Code)'); process.exit(0); }
{
  fs.writeFileSync('stub-call.json', JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), pyc: process.env.PYTHONDONTWRITEBYTECODE, env: Object.keys(process.env).sort() }));
  fs.mkdirSync('ugas/p/entities', { recursive: true });
  fs.writeFileSync('ugas/p/entities/a.yaml', 'Name: A\\n');
  process.stdout.write(${JSON.stringify(out)} + ${JSON.stringify(raw)} + '\\n');
  setTimeout(() => process.exit(${code}), ${sleepMs});
}`);
}

function dirs() {
  const base = tmp();
  const workdir = join(base, 'work');
  const runDir = join(base, 'run');
  mkdirSync(workdir);
  mkdirSync(runDir);
  return { workdir, runDir };
}

const req = (d: { workdir: string; runDir: string }, timeoutMs = 20_000) => ({ ...d, prompt: 'Write the YAML under `ugas/p/entities/`.', model: 'opus', effort: 'high', timeoutMs });

describe('agent context', () => {
  it('starts the agent with the allow-listed environment only and records names, not values', async () => {
    const d = dirs();
    mkdirSync(join(d.workdir, '.claude', 'skills', 'ugas-author'), { recursive: true });
    const saved = { ...process.env };
    Object.assign(process.env, { ANTHROPIC_API_KEY: 'sk-secret-value', ANTHROPIC_BASE_URL: 'http://proxy', CLAUDE_CONFIG_DIR: '/x', ANTHROPIC_MODEL: 'other' });
    try {
      const info = await new ClaudeCodeDriver({ bin: stub([{ ...init, skills: ['ugas-author'], plugins: [], mcp_servers: [] }, result]) }).run(req(d));
      const call = JSON.parse(readFileSync(join(d.workdir, 'stub-call.json'), 'utf8'));
      const allowed = new Set([...ENV_PASS, ...Object.keys(ENV_SET)]);
      // The OS may add a few variables of its own on exec (macOS adds __CF_USER_TEXT_ENCODING); none of the caller's others pass.
      for (const k of ['ANTHROPIC_BASE_URL', 'CLAUDE_CONFIG_DIR', 'ANTHROPIC_MODEL']) expect(call.env).not.toContain(k);
      expect(call.env).toEqual(expect.arrayContaining(['ANTHROPIC_API_KEY', 'CLAUDE_CODE_DISABLE_CLAUDE_MDS', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'PATH']));
      expect(info.context!.env.every((k) => allowed.has(k))).toBe(true);
      expect(info.context!.env).toContain('ANTHROPIC_API_KEY');
      expect(JSON.stringify(info.context)).not.toContain('sk-secret-value');
      expect(info.context).toMatchObject({ installed_skills: ['ugas-author'], loaded: { skills: ['ugas-author'], plugins: [], mcp_servers: [] }, unexpected: [] });
    } finally {
      process.env = saved;
    }
  });

  it('passes only allow-listed names', () => {
    expect(agentEnv({ PATH: '/bin', FOO: 'x', CLAUDE_CODE_USE_BEDROCK: '1' }).names).toEqual(['CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_CLAUDE_MDS', 'PATH', 'PYTHONDONTWRITEBYTECODE']);
  });

  it('flags anything the init message lists beyond the installed skills, and tolerates absent fields', () => {
    const none = { skills: [], plugins: [] };
    expect(initContext(null, ['a'])).toEqual({ loaded: null, unexpected: [], driverBuiltins: none });
    expect(initContext({ type: 'system' }, ['a'])).toEqual({ loaded: {}, unexpected: [], driverBuiltins: none });
    const r = initContext({ skills: ['a', { name: 'user-skill' }], plugins: [{ name: 'p', path: '/x' }], mcp_servers: [{ name: 'm', status: 'connected' }], output_style: 'Explanatory' }, ['a']);
    expect(r.unexpected).toEqual(['skill not installed by the runner: user-skill', 'plugin: p', 'MCP server: m', 'output style: Explanatory']);
  });
});

describe('driver built-ins', () => {
  // Names only, copied from the init message of a real claude-code 2.1.352 run.
  const skills = ['batch', 'claude-api', 'code-review', 'dataviz', 'debug', 'deep-research', 'doctor', 'fewer-permission-prompts', 'loop', 'plugin-authoring', 'run', 'run-skill-generator', 'simplify', 'update-config', 'verify', 'workflow-authoring'];
  const plugins = ['cc-plugin-agents-md', 'cc-plugin-flag', 'cc-plugin-flag-gate', 'cc-plugin-plugin-authoring', 'cc-plugin-privacy', 'cc-plugin-sec-default', 'cc-plugin-verbs'];
  const file = (version: string) => {
    const f = join(tmp(), 'builtins.json');
    writeFileSync(f, JSON.stringify({ format: 'ugas-driver-builtins/1', driver: 'claude-code', versions: { [version]: { skills, plugins } } }));
    return loadBuiltins(f);
  };
  const runWith = async (version: string, extraPlugins: string[] = []) => {
    const d = dirs();
    mkdirSync(join(d.workdir, '.claude', 'skills', 'ugas-author'), { recursive: true });
    const driver = new ClaudeCodeDriver({ bin: stub([{ ...init, skills: ['ugas-author', ...skills], plugins: [...plugins, ...extraPlugins].map((name) => ({ name, path: 'builtin' })), mcp_servers: [] }, result]), builtins: file(version) });
    expect(await driver.version()).toBe('9.9.9');
    return (await driver.run(req(d))).context!;
  };

  it('records exactly the declared built-ins of the driver version as part of the driver, not unexpected', async () => {
    const c = await runWith('9.9.9');
    expect(c.unexpected).toEqual([]);
    expect(c.driver_builtins).toMatchObject({ skills: [...skills].sort(), plugins: [...plugins].sort() });
    expect(c.driver_builtins!.file_sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps one extra unknown plugin unexpected', async () => {
    const c = await runWith('9.9.9', ['cc-plugin-extra']);
    expect(c.unexpected).toEqual(['plugin: cc-plugin-extra']);
  });

  it('exempts nothing for a version without an exact entry, and says which file to extend', async () => {
    const c = await runWith('9.9');
    expect(c.driver_builtins).toBeNull();
    expect(c.unexpected).toHaveLength(skills.length + plugins.length + 1);
    expect(c.unexpected.at(-1)).toContain('9.9.9 has no entry in drivers/claude-code.builtins.json');
  });

  it('flags an installed skill that is also a built-in, and refuses a malformed file', () => {
    expect(initContext({ skills: ['run'] }, ['run'], { skills: ['run'], plugins: [] }).unexpected).toEqual(['skill both installed by the runner and built into the driver: run']);
    const f = join(tmp(), 'bad.json');
    writeFileSync(f, JSON.stringify({ format: 'ugas-driver-builtins/1', driver: 'claude-code', versions: { '1': { skills: ['b', 'a'], plugins: [] } } }));
    expect(() => loadBuiltins(f)).toThrow('not sorted');
    writeFileSync(f, JSON.stringify({ format: 'ugas-driver-builtins/1', driver: 'claude-code', versions: { '1': { skills: ['cc-plugin-*'], plugins: [] } } }));
    expect(() => loadBuiltins(f)).toThrow('not a plain name');
  });

  it('loads the tracked file', () => {
    expect(loadBuiltins().versions.get('2.1.352')).toEqual({ skills, plugins });
  });
});

describe('ClaudeCodeDriver against a stub executable', () => {
  it('parses a successful run', async () => {
    const d = dirs();
    const driver = new ClaudeCodeDriver({ bin: stub([init, toolUse({ file_path: '/elsewhere/x' }), result]) });
    expect(await driver.version()).toBe('9.9.9');
    const info = await driver.run(req(d));
    expect(info).toMatchObject({
      model: 'claude-test-1', effort: null, tokens: { input: 100, output: 50, cache_read: 7, cache_write: 3 },
      cost_usd: 0.25, turns: 5, exit: 'ok', error: null, transcript: 'transcript.jsonl', touchedPaths: ['/elsewhere/x'],
    });
    const call = JSON.parse(readFileSync(join(d.workdir, 'stub-call.json'), 'utf8'));
    expect(call.cwd).toBe(d.workdir);
    expect(call.pyc).toBe('1');
    expect(call.argv.slice(0, 2)).toEqual(['-p', 'Write the YAML under `ugas/p/entities/`.']);
    expect(call.argv).toEqual(claudeArgs(req(d)));
    expect(call.argv).toEqual(expect.arrayContaining(['-p', '--output-format', 'stream-json', '--verbose', '--model', 'opus', '--effort', 'high', '--permission-mode', 'dontAsk']));
    expect(readFileSync(join(d.workdir, 'ugas/p/entities/a.yaml'), 'utf8')).toBe('Name: A\n');
    expect(readFileSync(join(d.runDir, 'transcript.jsonl'), 'utf8')).toContain('"type":"result"');
    expect(driver.permissions).toMatchObject({ mode: 'dontAsk', allowedTools: expect.arrayContaining(['Edit(//<workdir>/**)', 'Bash(python3 *)', 'WebFetch(domain:ugas.jbltx.com)']) });
    expect(JSON.stringify(driver.permissions)).not.toContain(d.workdir);
  });

  it('reports a non-zero exit as an error and keeps what it parsed', async () => {
    const d = dirs();
    const info = await new ClaudeCodeDriver({ bin: stub([init, { ...result, subtype: 'error_during_execution', is_error: true }], { code: 3 }) }).run(req(d));
    expect(info.exit).toBe('error');
    expect(info.error).toMatch(/^exit code 3/);
    expect(info.tokens).toEqual({ input: 100, output: 50, cache_read: 7, cache_write: 3 });
  });

  it('passes the cost cap as --max-budget-usd and records a stop at the cap as budget, not an error', async () => {
    const d = dirs();
    const cap = parseCostCap('0.5');
    if (typeof cap === 'string') throw new Error(cap);
    // The documented subtype of a stop at --max-budget-usd, with a non-zero exit code.
    const info = await new ClaudeCodeDriver({ bin: stub([init, { ...result, subtype: 'error_max_budget_usd', is_error: true }], { code: 1 }), maxCost: cap }).run(req(d));
    const argv = JSON.parse(readFileSync(join(d.workdir, 'stub-call.json'), 'utf8')).argv as string[];
    expect(argv[argv.indexOf('--max-budget-usd') + 1]).toBe('0.5');
    expect(info.exit).toBe('budget');
    expect(info.error).toBe('stopped at the cost cap of 0.5 USD (result error_max_budget_usd)');
    expect(info.tokens).toEqual({ input: 100, output: 50, cache_read: 7, cache_write: 3 });
    expect(info.unverifiedAccess).toEqual([]);
    // Without a cap the flag is not passed; another error subtype stays an error.
    const e = dirs();
    const other = await new ClaudeCodeDriver({ bin: stub([init, { ...result, subtype: 'error_max_turns', is_error: true }], { code: 1 }) }).run(req(e));
    expect(JSON.parse(readFileSync(join(e.workdir, 'stub-call.json'), 'utf8')).argv).not.toContain('--max-budget-usd');
    expect(other.exit).toBe('error');
  });

  it('reports an error result with exit code 0 as an error', async () => {
    const info = await new ClaudeCodeDriver({ bin: stub([init, { ...result, is_error: true }]) }).run(req(dirs()));
    expect(info.exit).toBe('error');
    expect(info.error).toBe('result success (is_error)');
  });

  it('reports malformed output as an error with null usage', async () => {
    const info = await new ClaudeCodeDriver({ bin: stub([], { raw: 'not json {' }) }).run(req(dirs()));
    expect(info).toMatchObject({ exit: 'error', error: 'no result message in the output', tokens: null, cost_usd: null, turns: null, model: null, effort: null, touchedPaths: [] });
    expect(info.unverifiedAccess).toEqual(['transcript line 1: not JSON', 'transcript incomplete: no result message']);
    expect(info.unverifiedKinds).toEqual(['not JSON', 'transcript incomplete']);
  });

  it('keeps the paths it saw when the agent stops before its result message', async () => {
    const info = await new ClaudeCodeDriver({ bin: stub([init, toolUse({ file_path: '/src/ugas/tasks/x/reference/a.yaml' })], { code: 1 }) }).run(req(dirs()));
    expect(info.exit).toBe('error');
    expect(info.touchedPaths).toEqual(['/src/ugas/tasks/x/reference/a.yaml']);
    expect(info.unverifiedAccess).toEqual(['transcript incomplete: no result message']);
    expect(info.unverifiedKinds).toEqual(['transcript incomplete']);
  });

  it('kills a run that outlives its timeout', async () => {
    const info = await new ClaudeCodeDriver({ bin: stub([init], { sleepMs: 60_000 }) }).run(req(dirs(), 500));
    expect(info.exit).toBe('timeout');
    expect(info.error).toBe('timed out after 500 ms');
    expect(info.wall_time_s).toBeLessThan(10);
  }, 15_000);

  it('kills the whole process tree on timeout, even a child that keeps stderr open', async () => {
    const d = dirs();
    const bin = stubExecutable(`
const { spawn } = require('node:child_process');
const fs = require('node:fs');
if (process.argv[2] === '--version') { console.log('9.9.9'); process.exit(0); }
const kid = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'ignore', 'inherit'] });
fs.writeFileSync('kid.pid', String(kid.pid));
process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);`);
    const start = Date.now();
    const info = await new ClaudeCodeDriver({ bin, graceMs: 300 }).run(req(d, 500));
    expect(info.exit).toBe('timeout');
    expect(Date.now() - start).toBeLessThan(3000);
    const pid = Number(readFileSync(join(d.workdir, 'kid.pid'), 'utf8'));
    await new Promise((r) => setTimeout(r, 200));
    expect(() => process.kill(pid, 0)).toThrow();
  }, 15_000);

  it('reaps descendants left behind when the agent exits on its own', async () => {
    const d = dirs();
    const bin = stubExecutable(`
const { spawn } = require('node:child_process');
const fs = require('node:fs');
if (process.argv[2] === '--version') { console.log('9.9.9'); process.exit(0); }
const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'ignore', 'inherit'] });
fs.writeFileSync('kid.pid', String(kid.pid));
process.stdout.write(${JSON.stringify(JSON.stringify(init) + '\n' + JSON.stringify(result) + '\n')});
setTimeout(() => process.exit(0), 100);`);
    const start = Date.now();
    const info = await new ClaudeCodeDriver({ bin, graceMs: 300 }).run(req(d, 20_000));
    expect(info.exit).toBe('ok');
    expect(Date.now() - start).toBeLessThan(5000);
    const pid = Number(readFileSync(join(d.workdir, 'kid.pid'), 'utf8'));
    await new Promise((r) => setTimeout(r, 200));
    expect(() => process.kill(pid, 0)).toThrow();
  }, 15_000);

  it('resolves a relative executable path from the invoking directory, not the work directory', async () => {
    const bin = stub([init, result]);
    const cwd = process.cwd();
    process.chdir(join(bin, '..'));
    let driver: ClaudeCodeDriver;
    try {
      driver = new ClaudeCodeDriver({ bin: './claude' });
    } finally {
      process.chdir(cwd);
    }
    const info = await driver.run(req(dirs()));
    expect(info.error).toBeNull();
    expect(info.exit).toBe('ok');
  });

  it('reports a missing binary as an error', async () => {
    const info = await new ClaudeCodeDriver({ bin: join(tmp(), 'no-such-claude') }).run(req(dirs()));
    expect(info.exit).toBe('error');
    expect(info.error).toMatch(/^cannot start/);
    expect(info).toMatchObject({ model: null, effort: null });
  });
});

describe('the proxied agent environment', () => {
  it('points every proxy variable, in both cases, at the proxy address, empties NO_PROXY, and keeps nonessential traffic off', async () => {
    const { proxyVars, agentEnv: env } = await import('../../src/runner/claude-code.ts');
    const v = proxyVars('http://127.0.0.1:4321');
    for (const k of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) expect(v[k], k).toBe('http://127.0.0.1:4321');
    expect(v.NO_PROXY).toBe('');
    expect(v.no_proxy).toBe('');
    expect(v).toMatchObject({ CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_PROXY_RESOLVES_HOSTS: '1', ENABLE_CLAUDEAI_MCP_SERVERS: 'false', NODE_USE_ENV_PROXY: '1' });
    // A caller's own proxy settings never pass; without a proxy the agent gets none.
    expect(env({ PATH: '/bin', HTTPS_PROXY: 'http://evil:1', NO_PROXY: '*' }).env).not.toHaveProperty('HTTPS_PROXY');
    expect(env({ PATH: '/bin', NO_PROXY: '*' }, null, [], null, 'http://127.0.0.1:9').env.NO_PROXY).toBe('');
  });
});

