// Range checks the benchmark evaluates itself, on the runtime's run trace, after the runtime has
// played the scenario. They sit in a scenario's `expect` list as `{ "measure": ... }` entries, after
// every runtime check, and are taken out before the scenario is handed to the runtime.
import type { CheckResult, RunTrace } from '../result.ts';

export type MeasureKind = 'value' | 'time_until' | 'count';
export const MEASURE_KINDS: readonly MeasureKind[] = ['value', 'time_until', 'count'];
/** The trace event names a `count` measure may match. */
export const COUNT_EVENTS = ['applied', 'executed', 'expired', 'removed', 'refreshed', 'merged', 'rejected', 'activated', 'ended', 'cue'] as const;

export interface Measure {
  measure: MeasureKind;
  controller?: string;
  attribute?: string;
  at?: number;
  reaches?: number;
  from?: number;
  direction?: 'up' | 'down';
  effect?: string;
  ability?: string;
  event?: string;
  between: [number, number];
}

const KEYS: Record<MeasureKind, { required: string[]; optional: string[] }> = {
  value: { required: ['attribute', 'at'], optional: ['controller'] },
  time_until: { required: ['attribute', 'reaches'], optional: ['controller', 'from', 'direction'] },
  count: { required: ['event'], optional: ['controller', 'effect', 'ability'] },
};

export const isMeasure = (entry: unknown): boolean => typeof entry === 'object' && entry !== null && !Array.isArray(entry) && 'measure' in entry;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const text = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** Why an entry is not a valid measure, or null. */
export function measureProblem(entry: unknown): string | null {
  if (!isMeasure(entry)) return 'not a measure';
  const m = entry as Record<string, unknown>;
  const kind = m.measure as MeasureKind;
  if (!MEASURE_KINDS.includes(kind)) return `unknown measure "${String(m.measure)}"`;
  const { required, optional } = KEYS[kind];
  for (const k of Object.keys(m)) if (k !== 'measure' && k !== 'between' && !required.includes(k) && !optional.includes(k)) return `${kind}: unknown field "${k}"`;
  for (const k of required) if (!(k in m)) return `${kind}: missing "${k}"`;
  const b = m.between;
  if (!Array.isArray(b) || b.length !== 2 || !finite(b[0]) || !finite(b[1]) || b[0] > b[1]) return `${kind}: "between" must be [lo, hi] with lo <= hi`;
  for (const k of ['controller', 'attribute', 'effect', 'ability', 'event']) if (k in m && !text(m[k])) return `${kind}: "${k}" must be a non-empty string`;
  for (const k of ['at', 'reaches', 'from']) if (k in m && !finite(m[k])) return `${kind}: "${k}" must be a number`;
  if ('direction' in m && m.direction !== 'up' && m.direction !== 'down') return `${kind}: "direction" must be "up" or "down"`;
  if ('event' in m && !(COUNT_EVENTS as readonly string[]).includes(m.event as string)) return `${kind}: unknown event "${String(m.event)}"`;
  return null;
}

/** Splits a scenario's `expect` into the runtime's checks and the measures; null when a measure comes before a runtime check. */
export function splitExpect(expect: unknown[]): { checks: unknown[]; measures: Measure[] } | null {
  const first = expect.findIndex(isMeasure);
  if (first === -1) return { checks: expect, measures: [] };
  if (expect.slice(first).some((e) => !isMeasure(e))) return null;
  return { checks: expect.slice(0, first), measures: expect.slice(first) as Measure[] };
}

interface Frame { at: number; current: Record<string, unknown> | null }
type TraceEvent = { at?: unknown; event?: unknown; controller?: unknown; effect?: unknown; ability?: unknown; state?: unknown; states?: unknown };

function currentOf(state: unknown): Record<string, unknown> | null {
  const c = (state as { current?: unknown } | null | undefined)?.current;
  return typeof c === 'object' && c !== null ? (c as Record<string, unknown>) : null;
}

/**
 * The controller's state over time: its initial state at 0, then the state after every event. One
 * controller traces `initial` and `state`; several trace `initial_states` and `states` by id.
 */
/** Why `controller` does not name a controller of the trace, or null. `single` is the one controller's name, when known. */
function controllerProblem(trace: RunTrace, controller: string | undefined, single: string | undefined): string | null {
  if (controller === undefined) return null;
  if ('initial_states' in trace) {
    const ids = Object.keys((trace.initial_states as Record<string, unknown> | undefined) ?? {});
    return ids.includes(controller) ? null : `no controller "${controller}" in the scenario (it has ${ids.join(', ')})`;
  }
  if (controller === single) return null;
  return `no controller "${controller}" in the scenario: it has one controller${single === undefined ? '' : ` (${single})`}, so leave out "controller"`;
}

function frames(trace: RunTrace, controller: string | undefined): Frame[] | string {
  const multi = 'initial_states' in trace;
  if (multi && controller === undefined) return 'the scenario has several controllers: name one with "controller"';
  const pick = (one: unknown, many: unknown): unknown => (multi ? (many as Record<string, unknown> | undefined)?.[controller!] : one);
  const initial = pick(trace.initial, trace.initial_states);
  if (multi && initial === undefined) return `no controller "${controller}" in the trace`;
  const out: Frame[] = [{ at: 0, current: currentOf(initial) }];
  for (const e of trace.events as TraceEvent[]) {
    if (!finite(e?.at)) continue;
    const s = pick(e.state, e.states);
    if (s !== undefined) out.push({ at: e.at, current: currentOf(s) });
  }
  return out;
}

const valueIn = (f: Frame, attribute: string): number | null => (finite(f.current?.[attribute]) ? (f.current![attribute] as number) : null);

/** The state in force at `t`: after the last event at or before it. */
function frameAt(fs: Frame[], t: number): Frame {
  let found = fs[0]!;
  for (const f of fs) if (f.at <= t + 1e-9) found = f;
  return found;
}

const EPS = 1e-9;
const within = (v: number, [lo, hi]: [number, number]) => v >= lo - EPS && v <= hi + EPS;
const range = ([lo, hi]: [number, number]) => `[${lo}, ${hi}]`;
const on = (m: Measure) => (m.controller === undefined ? '' : ` on ${m.controller}`);

/** Measures one entry on a trace: the observed number (null when it cannot be measured) and its failure text, if any. */
export function measure(m: Measure, trace: RunTrace, single?: string): { observed: number | null; message: string | null } {
  const fail = (observed: number | null, why: string) => ({ observed, message: why });
  const bad = controllerProblem(trace, m.controller, single);
  if (bad !== null) return fail(null, `${m.measure}: ${bad}`);
  if (m.measure === 'count') {
    const n = (trace.events as TraceEvent[]).filter((e) =>
      (m.event === undefined || e?.event === m.event)
      && (m.effect === undefined || e?.effect === m.effect)
      && (m.ability === undefined || e?.ability === m.ability)
      && (m.controller === undefined || !('initial_states' in trace) || e?.controller === m.controller)).length;
    const what = [m.event, m.effect, m.ability].filter((x) => x !== undefined).join(' ');
    return within(n, m.between) ? { observed: n, message: null } : fail(n, `count of ${what} events${on(m)} is ${n}, not within ${range(m.between)}`);
  }
  const fs = frames(trace, m.controller);
  if (typeof fs === 'string') return fail(null, `${m.measure}: ${fs}`);
  const attribute = m.attribute!;
  if (m.measure === 'value') {
    const v = valueIn(frameAt(fs, m.at!), attribute);
    if (v === null) return fail(null, `${attribute}${on(m)} at ${m.at}: no such attribute`);
    return within(v, m.between) ? { observed: v, message: null } : fail(v, `${attribute}${on(m)} at ${m.at} is ${v}, not within ${range(m.between)}`);
  }
  const from = m.from ?? 0;
  const up = m.direction === 'up';
  const reached = (v: number | null) => v !== null && (up ? v >= m.reaches! - EPS : v <= m.reaches! + EPS);
  const goal = `${attribute}${on(m)} to reach ${up ? '>=' : '<='} ${m.reaches}${from === 0 ? '' : ` from ${from}`}`;
  const candidates: Frame[] = [{ ...frameAt(fs, from), at: from }, ...fs.filter((f) => f.at > from + EPS)];
  const hit = candidates.find((f) => reached(valueIn(f, attribute)));
  if (hit === undefined) return fail(null, `time for ${goal}: never reached, wanted within ${range(m.between)}`);
  return within(hit.at, m.between) ? { observed: hit.at, message: null } : fail(hit.at, `time for ${goal} is ${hit.at}, not within ${range(m.between)}`);
}

/** The check results of the measures, indexed after the runtime's checks as they stand in `expect`. */
export function measureChecks(measures: Measure[], firstIndex: number, trace: RunTrace, single?: string): (CheckResult & { message: string | null })[] {
  return measures.map((m, i) => {
    const { observed, message } = measure(m, trace, single);
    return { index: firstIndex + i, check: 'measure', pass: message === null, expected: m, observed, message };
  });
}
