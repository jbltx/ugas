// `pnpm bench prices --gateway --model <id>...`: reads the named models' prices from the gateway's own model table
// (`GET <base>/v1/model/info`, as LiteLLM serves it) and writes them into the codex price table with source
// `gateway`. Neither the gateway's URL nor the key is ever printed or written.
import { join } from 'node:path';
import { readRegular } from '../timeline.ts';
import { GATEWAY_SOURCE, PRICES_FILE, PRICES_FORMAT, loadPrices, type ModelPrice } from './codex.ts';
import { writeAtomic } from './files.ts';
import { GATEWAY_FLAG, GATEWAY_URL_VAR, parseGatewayUrl } from './gateway.ts';
import { CODEX_AUTH_VAR } from './guard.ts';
import { REPO_ROOT } from './workdir.ts';

export type Fetch = (url: string, init: { method: string; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const perToken = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** USD per token as USD per million tokens, without float noise (at most 6 decimals). */
export function perMillion(v: number): number {
  return Math.round(v * 1e6 * 1e6) / 1e6;
}

/**
 * The named models' prices from a `/v1/model/info` reply (`{data: [{model_name, model_info: {...}}]}`). A missing
 * cached price takes the input price (the model is added to `fellBack`); a missing input or output price is an error
 * naming the model, and so are several entries of one model with different prices.
 */
export function gatewayPrices(reply: unknown, models: readonly string[], asOf: string, fellBack: string[] = []): Map<string, ModelPrice> {
  const data = isObject(reply) && Array.isArray(reply.data) ? reply.data : null;
  if (data === null) throw new Error('the gateway\'s model table is not {data: [...]}');
  const out = new Map<string, ModelPrice>();
  for (const id of models) {
    const rows = data.filter((d) => isObject(d) && d.model_name === id);
    if (rows.length === 0) throw new Error(`model ${id} is not in the gateway's model table`);
    let price: ModelPrice | null = null;
    let fell = false;
    for (const row of rows) {
      if (!isObject(row) || !isObject(row.model_info)) throw new Error(`model ${id} is not in the gateway's model table`);
      const info = row.model_info;
      const input = perToken(info.input_cost_per_token);
      const output = perToken(info.output_cost_per_token);
      if (input === null || output === null) throw new Error(`model ${id} has no input or output price in the gateway's model table`);
      const cachedRaw = perToken(info.cache_read_input_token_cost);
      const p: ModelPrice = { input: perMillion(input), cached_input: perMillion(cachedRaw ?? input), output: perMillion(output), source: GATEWAY_SOURCE, as_of: asOf };
      if (price !== null && (price.input !== p.input || price.cached_input !== p.cached_input || price.output !== p.output)) {
        throw new Error(`model ${id} has several entries with different prices in the gateway's model table`);
      }
      price = p;
      fell ||= cachedRaw === null;
    }
    if (fell) fellBack.push(id);
    out.set(id, price!);
  }
  return out;
}

/** The price table's text with `entries` merged in (replacing models of the same id), checked by `loadPrices` before it is written. */
export function mergePrices(path: string, entries: Map<string, ModelPrice>): string {
  const doc = JSON.parse(readRegular(path, 64 * 1024).toString('utf8')) as { format: string; driver: string; unit: string; models: Record<string, ModelPrice> };
  const models: Record<string, ModelPrice> = { ...doc.models };
  for (const [id, p] of entries) models[id] = { input: p.input, cached_input: p.cached_input, output: p.output, source: p.source, as_of: p.as_of };
  const lines = Object.keys(models).sort().map((id) => `    ${JSON.stringify(id)}: ${JSON.stringify(models[id]).replace(/^\{/, '{ ').replace(/\}$/, ' }').replace(/,"/g, ', "').replace(/":/g, '": ')}`);
  return `{\n  "format": ${JSON.stringify(PRICES_FORMAT)},\n  "driver": "codex",\n  "unit": ${JSON.stringify(doc.unit)},\n  "models": {\n${lines.join(',\n')}\n  }\n}\n`;
}

export interface PricesDeps { file?: string; today?: string }

/** The command. Returns the exit status: 0 written, 1 the gateway could not be read, 2 usage. */
export async function pricesCommand(args: string[], env: NodeJS.ProcessEnv, fetchImpl: Fetch, say: (fd: 1 | 2, text: string) => void, deps: PricesDeps = {}): Promise<number> {
  const models: string[] = [];
  let gateway = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    if (a === GATEWAY_FLAG) gateway = true;
    else if (a === '--model' && args[i + 1] !== undefined && !args[i + 1]!.startsWith('--')) models.push(args[++i]!);
    else { say(2, `prices: unknown or incomplete argument ${a}\nusage: pnpm bench prices ${GATEWAY_FLAG} --model <id>...`); return 2; }
  }
  if (!gateway || models.length === 0) { say(2, `usage: pnpm bench prices ${GATEWAY_FLAG} --model <id>...`); return 2; }
  const g = parseGatewayUrl(env[GATEWAY_URL_VAR]);
  if (typeof g === 'string') { say(2, `prices: ${g}`); return 2; }
  const key = env[CODEX_AUTH_VAR] ?? '';
  if (key === '') { say(2, `prices: ${CODEX_AUTH_VAR} is not set`); return 2; }
  const file = deps.file ?? join(REPO_ROOT, PRICES_FILE);
  const today = deps.today ?? new Date().toISOString().slice(0, 10);
  let reply: unknown;
  try {
    const res = await fetchImpl(`${g.base}/model/info`, { method: 'GET', headers: { Authorization: `Bearer ${key}` } });
    if (!res.ok) { say(2, `prices: the gateway answered HTTP ${res.status}`); return 1; }
    reply = await res.json();
  } catch {
    // The error text could hold the URL: only its kind is said.
    say(2, 'prices: the gateway could not be reached or did not answer JSON');
    return 1;
  }
  let text: string;
  try {
    const fellBack: string[] = [];
    const entries = gatewayPrices(reply, models, today, fellBack);
    for (const id of fellBack) say(1, `prices: ${id} has no cached price in the gateway's model table; its input price is used`);
    text = mergePrices(file, entries);
  } catch (e) { say(2, `prices: ${(e as Error).message}`); return 1; }
  writeAtomic(file, text);
  try { loadPrices(file); } catch (e) { say(2, `prices: the written table does not load: ${(e as Error).message}`); return 1; }
  say(1, `prices: ${models.join(', ')} written to ${PRICES_FILE} (source ${GATEWAY_SOURCE}, as of ${today})`);
  return 0;
}
