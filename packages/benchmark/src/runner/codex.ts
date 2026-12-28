/*
 * The `codex` driver: the OpenAI Codex CLI run headless (`codex exec --json`), the way `claude-code.ts` runs Claude Code.
 *
 * Calibrated on two real runs (codex-cli 0.180.0, through an OpenAI-compatible gateway, task fireball, both passed).
 * Checked there: the `codex exec --json` events (`thread.started`, `turn.started`, `item.started`/`item.completed`,
 * `turn.completed`) and items (`command_execution`, `agent_message`, `error` as a warning, and `tool_call` with
 * `tool: "exec"`, which pairs with the `command_execution` items and names no command); commands wrapped as
 * `/bin/zsh -lc '<command>'`; `turn.completed.usage`, where `input_tokens` includes the cached input and
 * `output_tokens` includes reasoning; and the rollout file's last `token_count` total, which matched
 * `turn.completed.usage` exactly and fed the live cost cap. The flags come from `codex exec --help`.
 */
import { createHash } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import type { SandboxRecord, TokenUsage } from '../result.ts';
import { readRegular } from '../timeline.ts';
import { accessKind, agentEnv, agentKeepPath, commandAccess, proxyVars, resolveAgentBin, runTracked, startTracked, type AgentVars } from './claude-code.ts';
import { CODEX_FOLDERS, type AgentFolders } from './folders.ts';
import type { CostCap } from './guard.ts';
import { CODEX_AUTH_VAR } from './guard.ts';
import { interruption, untrackGroup } from './interrupt.ts';
import { WRITES_OUTSIDE, type CoverableAccess } from './leak.ts';
import { startProxy, type ProxyOptions, type RunProxy } from './proxy.ts';
import { inside, type PythonEnvInfo } from './python-env.ts';
import { runRoots } from './roots.ts';
import { codexCaVars, sandboxCommand, type SandboxSetup } from './sandbox.ts';
import type { AgentDriver, AgentRunInfo, AgentRunRequest } from './types.ts';
import { isInside, realish, REPO_ROOT } from './workdir.ts';
import { secretValues } from './timeline.ts';
import { GATEWAY_CONFIG_KEYS, gatewayConfigToml, GATEWAY_URL_VAR, hiddenStrings, redact, type CodexProvider, type Gateway } from './gateway.ts';
import type { ChildProcess } from 'node:child_process';

/** True since the calibration runs above (codex-cli 0.180.0; see the README, "The codex driver"). */
export const CODEX_CALIBRATED = true;
export const CALIBRATION_FLAG = '--calibration-run';
export const CODEX_TRANSCRIPT = 'transcript.jsonl';
/** Whether the runner derives a timeline from a codex transcript: see `CodexDriver.derivesTimeline`. */
export const CODEX_DERIVES_TIMELINE = false;
/** Where a calibration run keeps Codex's own session (rollout) files, in its run directory. */
export const SESSIONS_DIR = 'codex-sessions';

// ---------- prices ----------

export const PRICES_FORMAT = 'ugas-driver-prices/1';
/** The tracked price table, repository-relative. */
export const PRICES_FILE = 'drivers/codex.prices.json';

/** The source of a price read from the gateway's own model table (`pnpm bench prices --gateway`). */
export const GATEWAY_SOURCE = 'gateway';

export interface ModelPrice { input: number; cached_input: number; output: number; source: string; as_of: string }
export interface PriceTable { sha256: string; models: Map<string, ModelPrice> }

/** Reads and checks the price table: USD per million tokens per exact model id, each with its source URL and date. Throws on anything else. */
export function loadPrices(path: string = join(REPO_ROOT, PRICES_FILE)): PriceTable {
  const bytes = readRegular(path, 64 * 1024);
  const doc = JSON.parse(bytes.toString('utf8')) as unknown;
  const obj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!obj(doc) || doc.format !== PRICES_FORMAT || doc.driver !== 'codex' || typeof doc.unit !== 'string' || !obj(doc.models) || Object.keys(doc).sort().join() !== 'driver,format,models,unit') {
    throw new Error(`${path}: expected {format: ${PRICES_FORMAT}, driver: codex, unit, models}`);
  }
  const models = new Map<string, ModelPrice>();
  const price = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  for (const [id, e] of Object.entries(doc.models)) {
    if (!obj(e) || Object.keys(e).sort().join() !== 'as_of,cached_input,input,output,source' || !price(e.input) || !price(e.cached_input) || !price(e.output)
      || typeof e.source !== 'string' || !(e.source === GATEWAY_SOURCE || /^https:\/\/\S+$/.test(e.source)) || typeof e.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(e.as_of)) {
      throw new Error(`${path}: model ${id} needs exactly input, cached_input, output (non-negative numbers), source (an https URL, or "gateway") and as_of (YYYY-MM-DD)`);
    }
    models.set(id, e as unknown as ModelPrice);
  }
  return { sha256: createHash('sha256').update(bytes).digest('hex'), models };
}

/** Why a real run of `model` is refused for want of a price, or null. */
export function priceRefusal(table: PriceTable, model: string): string | null {
  return table.models.has(model) ? null : `no price for model ${model} in ${PRICES_FILE}: Codex reports no cost, so the runner computes it from that table and cannot cap a model it cannot price`;
}

/** Codex's token counts (`turn.completed.usage`, and the rollout's `token_count` totals). */
export interface CodexUsage { input_tokens: number; cached_input_tokens: number; output_tokens: number; reasoning_output_tokens?: number; cache_write_input_tokens?: number }

const count = (v: unknown): number | null => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : null);
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

export function readUsage(v: unknown): CodexUsage | null {
  if (!isObject(v)) return null;
  const input = count(v.input_tokens);
  const output = count(v.output_tokens);
  const cached = v.cached_input_tokens === undefined ? 0 : count(v.cached_input_tokens);
  if (input === null || output === null || cached === null) return null;
  const u: CodexUsage = { input_tokens: input, cached_input_tokens: cached, output_tokens: output };
  const reasoning = count(v.reasoning_output_tokens);
  const write = count(v.cache_write_input_tokens);
  if (reasoning !== null) u.reasoning_output_tokens = reasoning;
  if (write !== null) u.cache_write_input_tokens = write;
  return u;
}

/**
 * The record's tokens. Checked on codex-cli 0.180.0: `input_tokens` includes the cached part, and
 * `output_tokens` includes reasoning. The record's `input` means uncached input, as for claude-code.
 */
export function codexTokens(u: CodexUsage): TokenUsage {
  const t: TokenUsage = { input: Math.max(0, u.input_tokens - u.cached_input_tokens), output: u.output_tokens, cache_read: u.cached_input_tokens };
  if (u.cache_write_input_tokens !== undefined) t.cache_write = u.cache_write_input_tokens;
  return t;
}

/**
 * USD for `u` at `p`. `forCap`: also prices the reasoning tokens as output. Calibration (codex-cli 0.180.0)
 * showed `output_tokens` already includes them, so this counts them twice; kept so the cap errs toward stopping early.
 */
export function codexCost(u: CodexUsage, p: ModelPrice, forCap = false): number {
  const uncached = Math.max(0, u.input_tokens - u.cached_input_tokens);
  const output = u.output_tokens + (forCap ? u.reasoning_output_tokens ?? 0 : 0);
  return (uncached * p.input + u.cached_input_tokens * p.cached_input + output * p.output) / 1_000_000;
}

// ---------- command line and environment ----------

/**
 * Codex configuration overrides, each passed as `-c <key=value>` (TOML values): no hosted web search, no update
 * check, analytics, telemetry or history, no memories, sub-agents, apps, hooks or goals, no bundled skills, and the
 * agent's shell commands inherit the environment except the API key.
 */
export const CODEX_OVERRIDES: readonly string[] = [
  'web_search="disabled"', 'check_for_update_on_startup=false', 'analytics.enabled=false', 'otel.exporter="none"', 'otel.metrics_exporter="none"',
  'history.persistence="none"', 'features.memories=false', 'features.multi_agent=false', 'features.apps=false', 'features.hooks=false', 'features.goals=false',
  'skills.bundled.enabled=false', 'shell_environment_policy.inherit="all"', `shell_environment_policy.exclude=["${CODEX_AUTH_VAR}", "${GATEWAY_URL_VAR}"]`,
];

/** An effort value is written into a TOML string: plain lower-case letters only. */
export const EFFORT = /^[a-z]+$/;

/**
 * `codex exec` with the prompt as its last argument after `--` (stdin is closed, so nothing is appended to it).
 * Codex's own sandbox and approvals are off: it runs inside this runner's sandbox, as `--help` says that flag is for.
 */
export function codexArgs(req: Pick<AgentRunRequest, 'workdir' | 'prompt' | 'model' | 'effort'>, gateway: Gateway | null = null): string[] {
  if (req.effort !== null && !EFFORT.test(req.effort)) throw new Error(`effort ${JSON.stringify(req.effort)} is not plain lower-case letters`);
  return [
    'exec', '--json', '--skip-git-repo-check', ...(gateway === null ? ['--ignore-user-config'] : []), '--ignore-rules', '--dangerously-bypass-approvals-and-sandbox', '-C', req.workdir,
    ...(req.model ? ['-m', req.model] : []), ...(req.effort ? ['-c', `model_reasoning_effort="${req.effort}"`] : []),
    ...CODEX_OVERRIDES.flatMap((o) => ['-c', o]), '--', req.prompt,
  ];
}

/** Passed through when set: process basics, locale, temp directory, and the API key (`CODEX_API_KEY`) only. No Anthropic or Claude variable. */
export const CODEX_ENV_PASS = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', CODEX_AUTH_VAR];
export const CODEX_ENV_SET: Readonly<Record<string, string>> = { PYTHONDONTWRITEBYTECODE: '1' };

/** HOME and CODEX_HOME are empty folders in the run's private directory: no user config, rules, memories, skills or sessions. */
export function codexPrivateDirVars(privateDir: string): Record<string, string> {
  const tmp = join(privateDir, 'tmp');
  return { HOME: join(privateDir, 'home'), CODEX_HOME: join(privateDir, 'codex'), TMPDIR: tmp, TMP: tmp, TEMP: tmp, TMPPREFIX: join(tmp, 'zsh') };
}

export const CODEX_VARS: AgentVars = { pass: CODEX_ENV_PASS, set: CODEX_ENV_SET, privateDir: codexPrivateDirVars };

/** Claude Code's switches that `proxyVars` adds: meaningless to Codex, so left out of its environment. */
const CLAUDE_ONLY = new Set(Object.keys(proxyVars('http://x')).filter((k) => /CLAUDE/.test(k)));

/** The agent's environment for a codex run (see `agentEnv`), without Claude Code's own switches. */
export function codexEnv(from: NodeJS.ProcessEnv, pythonEnvDir: string | null, forbidden: string[], privateDir: string | null, proxyUrl: string | null, keepPath: string[]): { env: Record<string, string>; names: string[] } {
  const { env } = agentEnv(from, pythonEnvDir, forbidden, privateDir, proxyUrl, keepPath, CODEX_VARS);
  for (const k of CLAUDE_ONLY) delete env[k];
  return { env, names: Object.keys(env).sort() };
}

// ---------- the event stream ----------

const SHELLS = new Set(['bash', 'zsh', 'sh', '/bin/bash', '/bin/zsh', '/bin/sh', '/usr/bin/bash', '/usr/bin/zsh']);

/**
 * The command inside exactly `<shell> -lc '<command>'` (one single-quoted argument with no quote inside), or null.
 * Any other form is checked as written, so it is never more trusted than Claude's Bash command.
 */
export function unwrapShell(command: string): string | null {
  const m = /^(\S+) -lc '([^']*)'$/.exec(command);
  return m !== null && SHELLS.has(m[1]!) ? m[2]! : null;
}

export interface CodexStream {
  usage: CodexUsage | null;
  /** True when a `turn.completed` event was read: the stream reached its end. */
  completed: boolean;
  /** The message of a `turn.failed` or top-level `error` event, the first one. */
  failure: string | null;
  touchedPaths: string[];
  unverified: string[];
  unverifiedKinds: string[];
  coverable: CoverableAccess[];
  guessedPaths: string[];
  deniedPaths: string[];
}

/** Items that touch no file. */
const NO_ACCESS_ITEMS = new Set(['agent_message', 'reasoning', 'todo_list', 'error']);
/** Events that carry no item. */
const NO_ACCESS_EVENTS = new Set(['thread.started', 'turn.started']);

/**
 * Parse `codex exec --json` output. Each item is counted once, by id, in its last state: an item seen only as
 * `item.started` or `item.updated` (a command stopped by the cap or a timeout) still counts with its paths. A
 * shell command is checked with the claude-code rule (`commandAccess`) after unwrapping `<shell> -lc '...'`;
 * one that fails stays touched (only `declined` counts as not run). A line the parser cannot read is unverified.
 */
export function parseCodexStream(text: string, workdir: string | null = null, home: string = homedir(), folders: AgentFolders = CODEX_FOLDERS): CodexStream {
  const s: CodexStream = { usage: null, completed: false, failure: null, touchedPaths: [], unverified: [], unverifiedKinds: [], coverable: [], guessedPaths: [], deniedPaths: [] };
  const miss = (kind: string, t: string) => { s.unverified.push(t); s.unverifiedKinds.push(kind); };
  const items = new Map<string, { item: Record<string, unknown>; where: string }>();
  const loose: Array<{ item: Record<string, unknown>; where: string }> = [];
  text.split('\n').forEach((line, n) => {
    if (!line.trim()) return;
    const where = `transcript line ${n + 1}`;
    let ev: unknown;
    try { ev = JSON.parse(line); } catch { miss('not JSON', `${where}: not JSON`); return; }
    if (!isObject(ev)) { miss('not a JSON object', `${where}: not a JSON object`); return; }
    const type = ev.type;
    if (typeof type !== 'string') { miss('message without a type', `${where}: message without a type`); return; }
    if (NO_ACCESS_EVENTS.has(type)) return;
    if (type === 'turn.completed') { s.completed = true; s.usage = readUsage(ev.usage); return; }
    if (type === 'turn.failed' || type === 'error') {
      const msg = type === 'error' ? ev.message : isObject(ev.error) ? ev.error.message : undefined;
      s.failure ??= `${type}: ${typeof msg === 'string' ? msg.slice(0, 500) : 'no message'}`;
      return;
    }
    if (type === 'item.started' || type === 'item.updated' || type === 'item.completed') {
      if (!isObject(ev.item)) { miss('item event without an item', `${where}: item event without an item`); return; }
      const id = ev.item.id;
      if (typeof id === 'string') items.set(id, { item: ev.item, where }); else loose.push({ item: ev.item, where });
      return;
    }
    s.coverable.push({ kind: accessKind('event', type), unrecognised: true, detail: `${where}: event type not recognised: ${type}` });
  });
  for (const { item, where } of [...items.values(), ...loose]) {
    const type = item.type;
    if (typeof type === 'string' && NO_ACCESS_ITEMS.has(type)) continue;
    if (type === 'command_execution') {
      if (typeof item.command !== 'string') { miss('no command', `${where}: command_execution without a command`); continue; }
      const access = commandAccess(unwrapShell(item.command) ?? item.command, workdir, home, folders);
      if (item.status === 'declined') { s.deniedPaths.push(...access.paths); continue; }
      s.touchedPaths.push(...access.paths);
      if (!access.verifiable) {
        s.guessedPaths.push(...access.paths);
        s.coverable.push({ kind: accessKind('item', 'command_execution'), unrecognised: false, detail: item.command });
      }
      continue;
    }
    // Seen on codex-cli 0.180.0 beside each group of command_execution items, with no command or path: those items are checked.
    if (type === 'tool_call' && item.tool === 'exec') continue;
    if (type === 'file_change') {
      if (!Array.isArray(item.changes) || !item.changes.every((c) => isObject(c) && typeof c.path === 'string')) { miss('no path', `${where}: file_change without paths`); continue; }
      const paths = (item.changes as Array<{ path: string }>).map((c) => c.path);
      if (item.status === 'failed') { s.deniedPaths.push(...paths); continue; }
      for (const p of paths) {
        s.touchedPaths.push(p);
        const abs = workdir === null ? null : resolve(workdir, p);
        // As the claude-code write rule: a change under the config folder could alter a trusted skill script; one outside the work directory could plant a Python startup file.
        if (abs === null || isInside(abs, join(workdir!, folders.configDir))) miss(`writes under ${folders.configDir}`, `file_change: writes under ${folders.configDir}: ${p}`);
        else if (!isInside(abs, workdir!)) miss(WRITES_OUTSIDE.slice(0, -2), `file_change: ${WRITES_OUTSIDE}${p}`);
      }
      continue;
    }
    s.coverable.push({ kind: accessKind('item', type), unrecognised: true, detail: `${where}: item type not recognised: ${String(type)}` });
  }
  return s;
}

// ---------- the rollout file and the live cost cap ----------

/**
 * The latest running total in a rollout file's text: the last `{"type":"event_msg","payload":{"type":"token_count",
 * "info":{"total_token_usage":{...}}}}` line. Checked on codex-cli 0.180.0: its `total_token_usage` matched `turn.completed.usage`
 * (plus a `total_tokens` field).
 */
export function rolloutUsage(text: string): CodexUsage | null {
  let last: CodexUsage | null = null;
  for (const line of text.split('\n')) {
    if (!line.includes('token_count')) continue;
    let v: unknown;
    try { v = JSON.parse(line); } catch { continue; }
    const p = isObject(v) && isObject(v.payload) ? v.payload : null;
    if (p === null || p.type !== 'token_count' || !isObject(p.info)) continue;
    const u = readUsage(p.info.total_token_usage);
    if (u !== null) last = u;
  }
  return last;
}

/** Where Codex's administrative configuration lives; Codex loads its skills and requirements, which no flag excludes. */
export const CODEX_ADMIN_DIR = '/etc/codex';

/** Why a codex run is refused because `adminDir` exists (as anything, a link included), or null. Shared by preflight and the run. */
export function adminConfigRefusal(adminDir: string = CODEX_ADMIN_DIR): string | null {
  try { lstatSync(adminDir); } catch { return null; }
  return `${adminDir} exists: Codex would load its skills and requirements, which no flag excludes`;
}

/**
 * True when `d` is a real directory at `root` or below it, reached through no symlink: its real path is the
 * path itself, and `root` is its own real path too. The rollout files are read outside the sandbox, where the
 * agent could have swapped a folder for a link to the host.
 */
export function anchoredDir(d: string, root: string): boolean {
  try {
    if (!lstatSync(d).isDirectory()) return false;
    const real = realpathSync.native(d);
    return realpathSync.native(root) === root && real === resolve(d) && (real === root || real.startsWith(root + sep));
  } catch { return false; }
}

/**
 * Regular `.jsonl` files under `dir`, at most `depth` levels down and `limit` files; never follows a link.
 * Every directory is checked with `anchoredDir` against `root` before it is listed.
 */
export function sessionFiles(dir: string, root: string = dir, depth = 5, limit = 200): string[] {
  const out: string[] = [];
  const walk = (d: string, left: number) => {
    if (!anchoredDir(d, root)) return;
    let names: string[];
    try { names = readdirSync(d).sort(); } catch { return; }
    for (const n of names) {
      if (out.length >= limit) return;
      const p = join(d, n);
      let st;
      try { st = lstatSync(p); } catch { continue; }
      if (st.isDirectory() && left > 0) walk(p, left - 1);
      else if (st.isFile() && n.endsWith('.jsonl')) out.push(p);
    }
  };
  walk(dir, depth);
  return out;
}

/** A session file's bytes, read only while its folder is still anchored under `root` (and never through a link at the file itself). */
function readSessionFile(f: string, root: string): Buffer {
  if (!anchoredDir(dirname(f), root)) throw new Error('its folder is no longer a real directory under the private directory');
  return readRegular(f, 64 * 1024 * 1024);
}

/** The highest running total across the session files under `dir` (anchored under `root`), or null when none holds one. */
export function sessionsUsage(dir: string, root: string = dir): CodexUsage | null {
  let best: CodexUsage | null = null;
  for (const f of sessionFiles(dir, root)) {
    let text: string;
    try { text = readSessionFile(f, root).toString('utf8'); } catch { continue; }
    const u = rolloutUsage(text);
    if (u !== null && (best === null || u.input_tokens + u.output_tokens > best.input_tokens + best.output_tokens)) best = u;
  }
  return best;
}

/** The total size of the session files under `dir` (anchored under `root`): it grows as Codex writes any rollout line. */
export function sessionsBytes(dir: string, root: string = dir): number {
  let total = 0;
  for (const f of sessionFiles(dir, root)) { try { total += lstatSync(f).size; } catch { /* gone */ } }
  return total;
}

// ---------- the driver ----------

export interface CodexOptions {
  /** Path to the `codex` executable (the native binary, so the sandbox's read root holds what it runs). Tests pass a stub. */
  bin?: string;
  graceMs?: number;
  pythonEnv?: { dir: string; info: PythonEnvInfo } | null;
  forbidden?: string[];
  sandbox?: SandboxSetup | null;
  sandboxRecord?: SandboxRecord | null;
  proxySeams?: Omit<ProxyOptions, 'allow'>;
  /** The most one run may spend; enforced by watching the rollout's usage, priced from `prices`. */
  maxCost?: CostCap | null;
  prices?: PriceTable | null;
  /** How often the rollout is read for usage. Default 1000. */
  pollMs?: number;
  /**
   * How long the run may go with no usage read before it is stopped (the cap would be blind). Before the first
   * read, the clock starts at the agent's first output and restarts whenever the rollout files grow, so a model
   * that thinks for minutes before its first `token_count` is not stopped. Default 60000.
   */
  usageGraceMs?: number;
  /** The most time after the agent's first output before a first usage read, growth or not. Default 600000. */
  firstUsageMs?: number;
  /** A calibration run: Codex's session files are copied into the run directory. */
  keepSessions?: boolean;
  /** Codex's administrative configuration folder; a run is refused when it exists. Tests pass a temp path. */
  adminDir?: string;
  /** Run through an OpenAI-compatible gateway (see `gateway.ts`); null or absent: the OpenAI API. */
  gateway?: Gateway | null;
}

export class CodexDriver implements AgentDriver {
  readonly name = 'codex';
  readonly callsModel = true;
  readonly folders = CODEX_FOLDERS;
  readonly usesPrivateDir = true;
  /** The timeline reader knows only Claude Code's messages: a codex transcript would give an empty, misleading timeline. */
  readonly derivesTimeline = CODEX_DERIVES_TIMELINE;
  readonly python: PythonEnvInfo | null;
  readonly sandboxSetup: SandboxSetup | null;
  readonly sandbox: SandboxRecord | null;
  private readonly bin: string;
  private readonly binError: string | null;
  private readonly forbidden: string[];
  private readonly pythonEnvDir: string | null;
  private readonly graceMs: number;
  private readonly proxySeams: Omit<ProxyOptions, 'allow'>;
  private readonly maxCost: CostCap | null;
  private readonly prices: PriceTable | null;
  private readonly pollMs: number;
  private readonly usageGraceMs: number;
  private readonly firstUsageMs: number;
  private readonly keepSessions: boolean;
  private readonly adminDir: string;
  private lastPermissions: Record<string, unknown> | null = null;
  private readonly gateway: Gateway | null;
  /** Which API the run talks to, recorded as `run.provider`. */
  readonly provider: CodexProvider;
  /** Strings no file of the run may hold (the gateway's address); the runner checks them before the record is written. */
  readonly hiddenStrings: string[];

  constructor(o: CodexOptions = {}) {
    const bin = o.bin ?? 'codex';
    this.pythonEnvDir = o.pythonEnv?.dir ?? null;
    this.forbidden = [...(o.forbidden ?? []), ...(this.pythonEnvDir === null ? [] : [this.pythonEnvDir])];
    let resolved = resolve(bin);
    let binError: string | null = null;
    try { resolved = resolveAgentBin(bin, process.env.PATH, this.forbidden); } catch (e) { binError = (e as Error).message; }
    this.bin = resolved;
    this.binError = binError;
    this.graceMs = o.graceMs ?? 5000;
    this.python = o.pythonEnv?.info ?? null;
    this.sandboxSetup = o.sandbox ?? null;
    this.sandbox = o.sandboxRecord ?? null;
    this.proxySeams = o.proxySeams ?? {};
    this.maxCost = o.maxCost ?? null;
    this.prices = o.prices ?? null;
    this.pollMs = o.pollMs ?? 1000;
    this.usageGraceMs = o.usageGraceMs ?? 60_000;
    this.firstUsageMs = o.firstUsageMs ?? 600_000;
    this.keepSessions = o.keepSessions ?? false;
    this.adminDir = o.adminDir ?? CODEX_ADMIN_DIR;
    this.gateway = o.gateway ?? null;
    this.provider = this.gateway === null ? 'openai' : 'gateway';
    this.hiddenStrings = this.gateway === null ? [] : hiddenStrings(this.gateway);
  }

  get permissions(): Record<string, unknown> | null { return this.lastPermissions; }

  /** The keys of the `-c` overrides (never their values, which may hold the gateway's URL). */
  private configKeys(): string[] {
    return [...CODEX_OVERRIDES.map((o) => o.split('=')[0]!), ...(this.gateway === null ? [] : GATEWAY_CONFIG_KEYS)];
  }

  /** `codex --version` prints `codex-cli <version>`: the second word. */
  async version(): Promise<string> {
    if (this.binError !== null) throw new Error(this.binError);
    const r = await runTracked(this.bin, ['--version'], agentEnv(process.env, null, this.forbidden).env, 30_000);
    const stopped = interruption();
    if (stopped !== null) throw new Error(`interrupted (${stopped.reason}): the runner stopped ${this.bin} --version`);
    if (r.code !== 0) throw new Error(`${this.bin} --version failed: ${r.error ?? r.stderr.trim()}`);
    return parseCodexVersion(r.stdout);
  }

  async run(req: AgentRunRequest): Promise<AgentRunInfo> {
    const privateDir = req.privateDir ?? null;
    this.lastPermissions = { sandbox: this.sandboxSetup === null ? 'none' : 'external', approvals: 'bypassed', web_search: 'disabled', config_overrides: this.configKeys(), provider: this.provider };
    const price = req.model !== null ? this.prices?.models.get(req.model) ?? null : null;
    const refused = this.binError
      ?? (inside(this.bin, realish(req.workdir)) ? `${this.bin} lies inside the work directory` : null)
      ?? (privateDir === null ? 'a codex run needs a private directory' : null)
      ?? adminConfigRefusal(this.adminDir)
      ?? (typeof process.env[CODEX_AUTH_VAR] !== 'string' || process.env[CODEX_AUTH_VAR] === '' ? `${CODEX_AUTH_VAR} is not set` : null)
      ?? (this.maxCost === null ? 'a codex run needs a cost cap' : null)
      ?? (price === null ? `no price for model ${String(req.model)} in ${PRICES_FILE}` : null)
      ?? (req.effort !== null && !EFFORT.test(req.effort) ? 'the effort is not plain lower-case letters' : null);
    let proxy: RunProxy | null = null;
    let proxyError: string | null = null;
    const proxied = this.sandboxSetup?.network.mode === 'proxied';
    if (proxied && refused === null && interruption() === null) {
      try { proxy = await startProxy({ ...this.proxySeams, allow: this.sandboxSetup!.network.allow!, ...(this.gateway === null ? {} : { hide: [this.gateway.host] }) }); } catch (e) { proxyError = `the network proxy could not start: ${(e as Error).message}`; }
    }
    try {
      return await this.runWith(req, privateDir, price, refused ?? proxyError ?? (proxied && proxy === null ? 'not started: no network proxy' : null), proxy);
    } finally {
      await proxy?.close();
    }
  }

  private async runWith(req: AgentRunRequest, privateDir: string | null, price: ModelPrice | null, refused: string | null, proxy: RunProxy | null): Promise<AgentRunInfo> {
    const base = codexEnv(process.env, this.pythonEnvDir, [...this.forbidden, req.workdir], privateDir, proxy?.url ?? null, agentKeepPath(this.bin));
    // Inside the sandbox codex cannot reach trustd: it verifies certificates against the Python environment's CA file.
    const env = { ...base.env, ...codexCaVars(this.sandboxSetup?.caFile) };
    const names = Object.keys(env).sort();
    const codexHome = env.CODEX_HOME ?? null;
    if (refused === null && codexHome !== null) mkdirSync(codexHome, { recursive: true });
    if (refused === null && this.gateway !== null) {
      // The gateway's address goes only into the private CODEX_HOME, removed with the private directory after the run.
      if (codexHome === null) refused = 'not started: a gateway run needs a private CODEX_HOME';
      else writeFileSync(join(codexHome, 'config.toml'), gatewayConfigToml(this.gateway), { mode: 0o600 });
    }
    let installed: string[] = [];
    try { installed = readdirSync(join(req.workdir, this.folders.skillsDir)).sort(); } catch { /* none installed */ }
    const transcriptPath = join(req.runDir, CODEX_TRANSCRIPT);
    const out = openSync(transcriptPath, 'w');
    const start = performance.now();
    let stderr = '';
    let watched: CodexUsage | null = null;
    const { code, timedOut, spawnError, stoppedFor } = await new Promise<{ code: number | null; timedOut: boolean; spawnError: string | null; stoppedFor: 'budget' | 'no-usage' | null }>((done) => {
      if (refused !== null) { done({ code: null, timedOut: false, spawnError: refused, stoppedFor: null }); return; }
      if (interruption() !== null) { done({ code: null, timedOut: false, spawnError: null, stoppedFor: null }); return; }
      let child: ChildProcess;
      const args = codexArgs(req, this.gateway);
      const cmd = this.sandboxSetup === null ? { bin: this.bin, args } : sandboxCommand(this.sandboxSetup, req.roots ?? runRoots({ work: req.workdir, private: privateDir, setup: this.sandboxSetup, configDir: this.folders.configDir }), proxy === null ? { mode: 'open', port: null } : { mode: 'proxied', port: proxy.port }, [this.bin, ...args]);
      try { child = startTracked(cmd.bin, cmd.args, { cwd: req.workdir, env, stdio: ['ignore', out, 'pipe'] }); } catch (e) { done({ code: null, timedOut: false, spawnError: (e as Error).message, stoppedFor: null }); return; }
      const group = child.pid;
      const killTree = (signal: NodeJS.Signals) => { if (child.pid !== undefined) try { process.kill(-child.pid, signal); } catch { /* gone */ } };
      let timedOut = false;
      let stoppedFor: 'budget' | 'no-usage' | null = null;
      let finished = false;
      const timers: NodeJS.Timeout[] = [];
      const finish = (r: { code: number | null; spawnError: string | null }) => {
        if (finished) return;
        finished = true;
        for (const t of timers) { clearTimeout(t); clearInterval(t); }
        killTree('SIGKILL');
        if (group !== undefined) untrackGroup(group);
        child.stderr?.destroy();
        done({ ...r, timedOut, stoppedFor });
      };
      const stop = () => {
        killTree('SIGTERM');
        timers.push(setTimeout(() => killTree('SIGKILL'), this.graceMs));
        timers.push(setTimeout(() => finish({ code: child.exitCode, spawnError: null }), 2 * this.graceMs));
      };
      timers.push(setTimeout(() => { if (stoppedFor === null) { timedOut = true; stop(); } }, req.timeoutMs));
      // The cap: Codex has no budget flag, so the rollout's running total is read as the run goes and priced.
      let firstOutput: number | null = null;
      // When usage was last read. An idle file still reads (the same total), so this tracks readability, not growth.
      let lastRead: number | null = null;
      // Before the first read: when the rollout files last grew (any line, not only a token_count).
      let lastGrowth: number | null = null;
      let rolloutBytes = 0;
      timers.push(setInterval(() => {
        if (stoppedFor !== null || timedOut || codexHome === null || privateDir === null || price === null || this.maxCost === null) return;
        const now = performance.now();
        const u = sessionsUsage(join(codexHome, 'sessions'), privateDir);
        if (u !== null) { watched = u; lastRead = now; }
        if (watched !== null && codexCost(watched, price, true) >= this.maxCost.usd) { stoppedFor = 'budget'; stop(); return; }
        try { if (firstOutput === null && statSync(transcriptPath).size > 0) firstOutput = now; } catch { /* not yet */ }
        // Fail closed: output flows but no usage can be read, at the start or at any later point (the file gone,
        // unreadable, too large or no longer parsed), so the cap could not stop the run. A stale sample is not current.
        // Before the first read a growing rollout means the agent is working, so growth restarts the clock; a
        // first read must still come within firstUsageMs of the first output.
        if (lastRead === null) {
          const bytes = sessionsBytes(join(codexHome, 'sessions'), privateDir);
          if (bytes > rolloutBytes) { rolloutBytes = bytes; lastGrowth = now; }
          if (firstOutput !== null && now - firstOutput > this.firstUsageMs) { stoppedFor = 'no-usage'; stop(); return; }
        }
        const since = lastRead ?? (firstOutput === null ? null : Math.max(firstOutput, lastGrowth ?? firstOutput));
        if (since !== null && now - since > this.usageGraceMs) { stoppedFor = 'no-usage'; stop(); }
      }, this.pollMs));
      child.stderr!.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-4000); });
      child.on('error', (e) => finish({ code: null, spawnError: e.message }));
      child.on('exit', (c) => { killTree('SIGKILL'); timers.push(setTimeout(() => finish({ code: c, spawnError: null }), this.graceMs)); });
      child.on('close', (c) => finish({ code: c, spawnError: null }));
    });
    closeSync(out);
    const wall = (performance.now() - start) / 1000;
    const parsed = parseCodexStream(readFileSync(transcriptPath, 'utf8'), req.workdir, env.HOME ?? homedir(), this.folders);
    const usage = parsed.usage ?? watched;

    let exit: AgentRunInfo['exit'] = 'ok';
    let error: string | null = null;
    const stopped = interruption();
    if (stopped !== null) { exit = 'error'; error = `interrupted (${stopped.reason}): the runner stopped the agent`; }
    else if (timedOut) { exit = 'timeout'; error = `timed out after ${req.timeoutMs} ms`; }
    else if (spawnError) { exit = 'error'; error = `cannot start ${this.bin}: ${spawnError}`; }
    else if (stoppedFor === 'budget') { exit = 'budget'; error = `stopped at the cost cap of ${this.maxCost!.text} USD (usage read from the rollout file)`; }
    else if (stoppedFor === 'no-usage') { exit = 'error'; error = `stopped: no token usage could be read from the rollout file in time (${this.usageGraceMs} ms without a read or rollout growth, at most ${this.firstUsageMs} ms before a first read), so the cost cap could not be enforced`; }
    else if (code !== 0) { exit = 'error'; error = `exit code ${code}${stderr.trim() ? `: ${stderr.trim().split('\n').pop()}` : ''}`; }
    else if (parsed.failure !== null) { exit = 'error'; error = parsed.failure; }
    else if (!parsed.completed) { exit = 'error'; error = 'no turn.completed event in the output'; }

    if (this.keepSessions && codexHome !== null && privateDir !== null) {
      const note = keepSessionFiles(join(codexHome, 'sessions'), join(req.runDir, SESSIONS_DIR), [...secretValues(), ...this.hiddenStrings], privateDir);
      if (note !== null) error = [error, note].filter((x) => x !== null).join('; ');
    }

    return {
      // Codex's events name neither the model nor the effort (calibration: the rollout may).
      model: null,
      effort: null,
      tokens: usage === null ? null : codexTokens(usage),
      tokens_source: parsed.usage !== null ? 'turn.completed' : null,
      tokens_by_model: null,
      cost_usd: usage === null || price === null ? null : codexCost(usage, price),
      wall_time_s: wall,
      // One `codex exec` prompt is one turn; the number of model requests is not in the events.
      turns: null,
      exit,
      // Codex's own messages (stderr, a failed turn) may name the gateway: never written as they came.
      error: error === null ? null : redact(error, this.hiddenStrings),
      transcript: CODEX_TRANSCRIPT,
      touchedPaths: parsed.touchedPaths,
      context: {
        requested: { codex_home: 'private', ignore_user_config: true, ignore_rules: true, config_overrides: this.configKeys(), ancestor_files_refused: true },
        env: names,
        installed_skills: installed,
        // Codex's events list no loaded skills or instructions: nothing to report, and nothing checked.
        loaded: null,
        unexpected: [],
        driver_builtins: null,
      },
      unverifiedAccess: parsed.completed ? parsed.unverified : [...parsed.unverified, 'transcript incomplete: no turn.completed event'],
      unverifiedKinds: parsed.completed ? parsed.unverifiedKinds : [...parsed.unverifiedKinds, 'transcript incomplete'],
      coverableAccess: parsed.coverable,
      guessedPaths: parsed.guessedPaths,
      deniedPaths: parsed.deniedPaths,
      network: proxy === null ? null : proxy.contacts(),
    };
  }
}

export function parseCodexVersion(stdout: string): string {
  const words = stdout.trim().split(/\s+/);
  return words[0] === 'codex-cli' && words[1] !== undefined ? words[1] : words[0] ?? '';
}

/**
 * Copies Codex's session files into `dest`, by base name, for study. Only files under `from` reached through no
 * link and anchored under `root` (the private directory) are read, and the bytes read are what is written. A file
 * holding the value of any secret variable (see `secretValues`) is not copied. Returns a note when anything was left out, else null.
 */
export function keepSessionFiles(from: string, dest: string, secrets: string[] = secretValues(), root: string = from): string | null {
  const files = sessionFiles(from, root);
  if (files.length === 0) return 'calibration: no Codex session file was found';
  mkdirSync(dest, { recursive: true });
  let skipped = 0;
  for (const f of files) {
    let text: Buffer;
    try { text = readSessionFile(f, root); } catch { skipped++; continue; }
    const s = text.toString('utf8');
    if (secrets.some((v) => s.includes(v))) { skipped++; continue; }
    writeFileSync(join(dest, basename(f)), text);
  }
  return skipped === 0 ? null : `calibration: ${skipped} Codex session file(s) not kept (unreadable, or holding a secret value)`;
}
