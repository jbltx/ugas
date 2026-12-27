// The codex driver's gateway provider: Codex talks to an OpenAI-compatible gateway (such as LiteLLM) through its
// Responses API instead of the OpenAI API. The gateway's address comes from one environment variable and is
// private: no record, transcript, log or archive written by the runner may hold it. Wherever the runner would
// write it, `<gateway>` stands in its place, and a run whose files hold it anyway is turned into an error.
import { lstatSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { CODEX_AUTH_VAR } from './guard.ts';
import { isHostName, type AllowList } from './network.ts';
import { sha256Hex } from './python-env.ts';
import { readRegular } from './skills.ts';

export const GATEWAY_FLAG = '--gateway';
/** The variable holding the gateway's base URL (https only). Read by name; its value is never printed or recorded. */
export const GATEWAY_URL_VAR = 'CODEX_GATEWAY_URL';
/** What stands for the gateway's address wherever the runner writes it. */
export const GATEWAY_PLACEHOLDER = '<gateway>';
/** The run error of a run whose files held the gateway's host. Never the host itself. */
export const GATEWAY_LEAK = 'gateway host leaked';

export type CodexProvider = 'gateway' | 'openai';

export interface Gateway {
  /** The URL as given, without trailing slashes. */
  url: string;
  /** Codex's provider base URL: `url` with `/v1` appended unless it already ends with it. */
  base: string;
  /** The host name, lower case. */
  host: string;
}

/** Characters a URL written into a TOML string may not hold: quotes, backslashes, whitespace and control characters. */
const UNSAFE = /["'\\\s\x00-\x1f\x7f]/;

/** The gateway from the variable's value, or why it is refused. The message never holds the value. */
export function parseGatewayUrl(raw: string | undefined): Gateway | string {
  if (raw === undefined || raw === '') return `${GATEWAY_URL_VAR} is not set`;
  if (UNSAFE.test(raw)) return `${GATEWAY_URL_VAR} holds a quote, backslash, whitespace or control character`;
  let u: URL;
  try { u = new URL(raw); } catch { return `${GATEWAY_URL_VAR} is not a URL`; }
  if (u.protocol !== 'https:') return `${GATEWAY_URL_VAR} is not an https URL`;
  if (u.username !== '' || u.password !== '') return `${GATEWAY_URL_VAR} holds credentials`;
  if (u.search !== '' || u.hash !== '' || raw.includes('?') || raw.includes('#')) return `${GATEWAY_URL_VAR} holds a query or fragment`;
  if (u.port !== '' && u.port !== '443') return `${GATEWAY_URL_VAR} names a port other than 443`;
  const host = u.hostname.toLowerCase();
  if (!isHostName(host)) return `${GATEWAY_URL_VAR} does not name a plain host name`;
  const path = u.pathname.replace(/\/+$/, '');
  if (!/^(\/[A-Za-z0-9._~-]+)*$/.test(path)) return `${GATEWAY_URL_VAR} has an unusual path`;
  const url = `https://${host}${path}`;
  return { url, base: /\/v1$/.test(path) ? url : `${url}/v1`, host };
}

/**
 * Codex's `config.toml` for a gateway run, written into the run's private `CODEX_HOME`: every request goes to the
 * gateway, authenticated with `CODEX_API_KEY`. The address is in this file only, never on Codex's command line,
 * where any process (the agent's shell included) could read it.
 */
export function gatewayConfigToml(g: Gateway): string {
  return [
    'model_provider = "gateway"', '', '[model_providers.gateway]', 'name = "gateway"', `base_url = "${g.base}"`,
    `env_key = "${CODEX_AUTH_VAR}"`, 'wire_api = "responses"', '',
  ].join('\n');
}

/** The keys `gatewayConfigToml` sets, as dotted names (for the list of overrides recorded with a run). */
export const GATEWAY_CONFIG_KEYS: readonly string[] = ['model_provider', 'model_providers.gateway.name', 'model_providers.gateway.base_url', 'model_providers.gateway.env_key', 'model_providers.gateway.wire_api'];

/** The strings that must never be written: the URL, Codex's base URL, and the host. Longest first, so redaction replaces whole URLs. */
export function hiddenStrings(g: Gateway): string[] {
  return [...new Set([g.base, g.url, g.host])].sort((a, b) => b.length - a.length);
}

/** `text` with every hidden string replaced by `<gateway>`. */
export function redact(text: string, hidden: readonly string[]): string {
  let out = text;
  for (const h of hidden) if (h !== '') out = out.split(h).join(GATEWAY_PLACEHOLDER);
  // The host is matched without regard to case: a name in another case still names it.
  for (const h of hidden) if (h !== '' && !h.includes('/')) out = out.replace(new RegExp(h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), GATEWAY_PLACEHOLDER);
  return out;
}

/** True when `text` holds a hidden string (the host in any case). */
export function holdsHidden(text: string, hidden: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return hidden.some((h) => h !== '' && lower.includes(h.toLowerCase()));
}

/** The fixed entry the recorded allow list hash covers in the gateway's place: the same on every machine, naming nothing. */
export const GATEWAY_ALLOW_ENTRY = `${GATEWAY_PLACEHOLDER}:443`;

/**
 * The allow list of a gateway run: the tracked list plus the gateway's host on 443, in memory only. Its hash covers
 * the file's hash and the fixed placeholder entry, so records from different machines (and gateways) agree.
 */
export function gatewayAllowList(list: AllowList, host: string): AllowList {
  const entries = list.entries.some((e) => e.host === host && e.port === 443) ? list.entries : [...list.entries, { host, port: 443, reason: 'the gateway' }];
  return { entries, sha256: gatewayAllowSha(list.sha256) };
}

export function gatewayAllowSha(fileSha: string): string {
  return sha256Hex(JSON.stringify({ format: 1, file_sha256: fileSha, extra: [GATEWAY_ALLOW_ENTRY] }));
}

/**
 * Regular files under `dir` (links never followed) whose bytes hold a hidden string. `skip` names top-level
 * entries left out. Files over 256 MiB, or unreadable, count as holding it: they cannot be shown clean.
 */
export function filesHoldingHidden(dir: string, hidden: readonly string[], skip: readonly string[] = []): string[] {
  const hits: string[] = [];
  const walk = (d: string, top: boolean) => {
    let names: string[];
    try { names = readdirSync(d).sort(); } catch { return; }
    for (const n of names) {
      if (top && skip.includes(n)) continue;
      const p = join(d, n);
      let st;
      try { st = lstatSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p, false);
      else if (st.isFile()) {
        let text: string;
        try { text = readRegular(p, 256 * 1024 * 1024).toString('utf8'); } catch { hits.push(p); continue; }
        if (holdsHidden(text, hidden)) hits.push(p);
      }
    }
  };
  walk(dir, true);
  return hits;
}

/** Removes each file; never throws. */
export function removeFiles(paths: readonly string[]): void {
  for (const p of paths) try { rmSync(p, { force: true }); } catch { /* best effort; the record says the run failed */ }
}
