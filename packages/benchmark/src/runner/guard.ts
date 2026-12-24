export const ALLOW_FLAG = '--allow-model-runs';
export const ALLOW_ENV = 'UGAS_BENCH_ALLOW_MODEL_RUNS';

/** Null when a model-calling run may start, otherwise the refusal message. Both opt-ins are required. */
export function spendGuard(callsModel: boolean, flag: boolean, env: NodeJS.ProcessEnv): string | null {
  if (!callsModel) return null;
  const missing: string[] = [];
  if (!flag) missing.push(`the ${ALLOW_FLAG} flag`);
  if (env[ALLOW_ENV] !== '1') missing.push(`${ALLOW_ENV}=1 in the environment`);
  if (missing.length === 0) return null;
  return `refusing to start: this driver calls a model and costs money. It needs ${missing.join(' and ')}.`;
}

export const COST_FLAG = '--max-cost-usd';
/** The highest cap the runner accepts for one agent run, in US cents. */
const MAX_CAP_CENTS = 10_000;

/** The most one agent run may spend: whole cents, and the one text that is printed and passed to the agent. */
export interface CostCap { cents: number; usd: number; text: string }

/** Whole cents as a plain decimal with no trailing zeros: 50 is "0.5", 200 is "2", 1234 is "12.34". */
export function formatCents(cents: number): string {
  const whole = Math.floor(cents / 100);
  const frac = String(cents % 100).padStart(2, '0').replace(/0+$/, '');
  return frac === '' ? String(whole) : `${whole}.${frac}`;
}

/**
 * The cap from its option text, or why it is refused. Only a plain decimal is read (`0.5`, `2`, `12.34`):
 * no sign, exponent, hex, comma, leading zero or blank, at most two decimal places, above 0 and at most 100.
 */
export function parseCostCap(text: string): CostCap | string {
  const m = /^(0|[1-9][0-9]{0,2})(?:\.([0-9]{1,2}))?$/.exec(text);
  const refused = `${COST_FLAG} must be a plain decimal number of US dollars above 0 and at most ${formatCents(MAX_CAP_CENTS)}, with at most two decimal places (for example 0.5 or 2); got ${JSON.stringify(text)}`;
  if (m === null) return refused;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  if (cents <= 0 || cents > MAX_CAP_CENTS) return refused;
  return { cents, usd: cents / 100, text: formatCents(cents) };
}

/** The variables a model run can authenticate with, checked by name only. */
export const AUTH_VARS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'] as const;

/** The one variable a codex run authenticates with: an OpenAI API key, passed to the Codex process only. */
export const CODEX_AUTH_VAR = 'CODEX_API_KEY';

/** The names of the authentication variables set to a non-empty value. Never a value or its length. */
export function authVarsPresent(env: NodeJS.ProcessEnv): string[] {
  return AUTH_VARS.filter((k) => typeof env[k] === 'string' && env[k] !== '');
}
