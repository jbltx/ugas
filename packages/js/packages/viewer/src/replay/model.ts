// The pure part of the replay page: a grade result in, positions out. No React, no DOM.
import type { GradeCheck, GradeResult, RunTrace, TraceEvent, TraceState } from '@ugas/runtime';

/** One step of the run: 0 is the initial state, i > 0 is the state after event i - 1. */
export interface Position {
  index: number;
  at: number;
  event: TraceEvent | null;
  states: Record<string, TraceState>;
}

/** A value that differs from the previous position. */
export interface Change {
  controller: string;
  kind: 'current' | 'base' | 'tags';
  key: string;
  previous: number | null;
  value: number | null;
}

export interface Replay {
  result: GradeResult;
  /** Null when the result was graded without `trace: true` (or was not executed). */
  positions: Position[] | null;
  /** The time of each check, from the scenario's `expect`; null when the check has none. */
  checkTimes: (number | null)[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Parses and checks a grade result; throws an Error with a readable message otherwise. */
export function parseResult(input: unknown): GradeResult {
  let v = input;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch (e) { throw new Error(`Not JSON: ${e instanceof Error ? e.message : String(e)}`); }
  }
  if (!isObj(v)) throw new Error('Not a grade result: expected a JSON object.');
  const missing = ['scenario', 'status', 'pass', 'checks', 'replay', 'runtime'].filter((k) => !(k in v));
  if (missing.length) throw new Error(`Not a grade result: missing ${missing.join(', ')}.`);
  if (!Array.isArray(v.checks)) throw new Error('Not a grade result: checks is not an array.');
  if (v.trace !== undefined) {
    const t = v.trace;
    if (!isObj(t) || !Array.isArray(t.events) || (!isObj(t.initial) && !isObj(t.initial_states))) {
      throw new Error('Not a grade result: trace has no events or no initial state.');
    }
  }
  return v as unknown as GradeResult;
}

/** Normalises a trace into positions, every state keyed by controller (`''` for one controller). */
export function positionsOf(trace: RunTrace): Position[] {
  const initial = trace.initial_states ?? (trace.initial ? { '': trace.initial } : {});
  const out: Position[] = [{ index: 0, at: 0, event: null, states: initial }];
  trace.events.forEach((e, i) => {
    out.push({ index: i + 1, at: e.at, event: e, states: e.states ?? (e.state ? { '': e.state } : {}) });
  });
  return out;
}

/** What changed from `prev` to `cur`, in controller, kind, key order. */
export function diffPositions(prev: Position | null, cur: Position): Change[] {
  if (!prev) return [];
  const out: Change[] = [];
  const ids = [...new Set([...Object.keys(prev.states), ...Object.keys(cur.states)])].sort();
  for (const controller of ids) {
    const a = prev.states[controller];
    const b = cur.states[controller];
    for (const kind of ['current', 'base', 'tags'] as const) {
      const pa = a?.[kind] ?? {};
      const pb = b?.[kind] ?? {};
      const keys = [...new Set([...Object.keys(pa), ...Object.keys(pb)])].sort();
      for (const key of keys) {
        const previous = pa[key] ?? null;
        const value = pb[key] ?? null;
        if (previous !== value) out.push({ controller, kind, key, previous, value });
      }
    }
  }
  return out;
}

/** The last position at or before time `t` (0 when no event is). */
export function positionAt(positions: Position[], t: number): number {
  let found = 0;
  for (const p of positions) if (p.index > 0 && p.at <= t) found = p.index;
  return found;
}

/** The time a check looks at: `at`, `until`, or the time of the timeline entry it names. */
export function checkTime(check: unknown, timeline: unknown[]): number | null {
  if (!isObj(check)) return null;
  if (typeof check.at === 'number') return check.at;
  if (typeof check.until === 'number') return check.until;
  const id = check.after ?? check.before ?? check.id;
  if (typeof id === 'string') {
    const entry = timeline.find((e) => isObj(e) && e.id === id);
    if (isObj(entry) && typeof entry.at === 'number') return entry.at;
  }
  if (Array.isArray(check.sequence) && check.sequence.length) {
    const last = check.sequence[check.sequence.length - 1];
    if (isObj(last) && typeof last.at === 'number') return last.at;
  }
  return null;
}

/** Builds the replay of a result (object or JSON string); throws for anything that is not one. */
export function buildReplay(input: unknown): Replay {
  const result = parseResult(input);
  const scenario = isObj(result.replay) && isObj(result.replay.scenario) ? result.replay.scenario : {};
  const timeline = Array.isArray(scenario.timeline) ? scenario.timeline : [];
  const checks = Array.isArray(scenario.expect) ? scenario.expect : [];
  return {
    result,
    positions: result.trace ? positionsOf(result.trace) : null,
    checkTimes: result.checks.map((c: GradeCheck) => checkTime(checks[c.index], timeline)),
  };
}

/** What `window.ugasReplay.summary()` returns. */
export function summaryOf(r: Replay) {
  return {
    scenario: r.result.scenario,
    status: r.result.status,
    pass: r.result.pass,
    checks: r.result.checks.map((c) => ({ index: c.index, pass: c.pass })),
    events: r.result.trace?.events.length ?? 0,
  };
}

/** What `window.ugasReplay.state()` returns at position `i`. */
export function stateAt(r: Replay, i: number) {
  const ps = r.positions;
  if (!ps) return null;
  const p = ps[i];
  return { position: i, at: p.at, event: p.event, states: p.states, changed: diffPositions(ps[i - 1] ?? null, p) };
}
