import { describe, expect, test } from 'vitest';
import type { BehaviorFixture, BehaviorObservation, CoreObservation, CoreScenario } from './adapter.ts';
import { compareBehavior, compareCore, jsonEqual } from './compare.ts';
import { baselineDiff, loadBaseline, loadBehavior, loadCore, loadEngine, passing, runAll } from './run.ts';

const core = loadCore();
const behavior = loadBehavior();
const clone = <T>(v: T): T => structuredClone(v);

describe('corpora', () => {
  test('are non-empty with unique ids', () => {
    for (const ids of [core.map((s) => s.id), behavior.map((f) => f.id), loadEngine().map((s) => s.id)]) {
      expect(ids.length).toBeGreaterThan(0);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

describe('scoreboard', () => {
  const report = runAll();
  const baseline = loadBaseline();

  test('the schema corpus is 100%', () => {
    expect(report.schema.filter((s) => !s.ok).map((s) => s.path)).toEqual([]);
  });

  test('the passing set equals baseline.json', () => {
    expect(baselineDiff(report, baseline)).toEqual([]);
    expect(passing(report.core)).toEqual([...baseline.core].sort());
    expect(passing(report.behavior)).toEqual([...baseline.behavior].sort());
    expect(passing(report.engine)).toEqual([...baseline.engine].sort());
  });

  test('a superseded scenario fails in its pinned form and is listed nowhere else', () => {
    const superseded = (baseline.superseded ?? []).map((s) => s.id);
    for (const s of baseline.superseded ?? []) expect(s.reason).not.toBe('');
    for (const id of superseded) {
      expect([...baseline.core, ...baseline.behavior, ...baseline.engine]).not.toContain(id);
      expect([...report.core, ...report.behavior, ...report.engine].find((r) => r.id === id)?.status).toBe('fail');
    }
    const passingReport = { ...report, behavior: report.behavior.map((r) => (superseded.includes(r.id) ? { ...r, status: 'pass' as const } : r)) };
    if (superseded.length) expect(baselineDiff(passingReport, baseline)).not.toEqual([]);
  });

  test('no engine scenario fails; those needing unsupported parts are unsupported', () => {
    expect(report.engine.filter((r) => r.status === 'fail').map((r) => r.id)).toEqual([]);
  });
});

// ---------------------------------------------------------------- core comparer
const scenario = (id: string): CoreScenario => {
  const s = core.find((x) => x.id.startsWith(id));
  if (!s) throw new Error(`no core scenario ${id}`);
  return s;
};

/** A perfect observation, built straight from the expectations. */
function coreObservations(s: CoreScenario): CoreObservation[] {
  return s.expect.map((e) => {
    switch (e.check) {
      case 'state': {
        const o: CoreObservation = {};
        for (const k of ['current', 'base', 'tags', 'all_tags'] as const) if (e[k]) o[k] = clone(e[k]);
        return o;
      }
      case 'executions': return { count: e.count };
      case 'application': return { outcome: e.outcome };
      case 'events': return { sequence: clone(e.sequence) };
      case 'cues': return { sequence: clone(e.sequence).map((c) => ({ ...c, effect: c.effect ?? 'Effect' })) };
      case 'active_cues': return { cues: clone(e.cues).map((c) => ({ effect: 'Effect', level: 1, ...c })) };
      case 'affordable': return { affordable: e.affordable };
      case 'activation': return { outcome: e.outcome };
      case 'active': return { active: e.active };
      case 'scene': return { loaded: e.loaded };
      case 'saved': throw new Error('the pinned corpus has no saved check');
      case 'load': return { outcome: e.outcome, ...(e.reason && { reason: e.reason }) };
      case 'grants': return { grants: clone(e.grants) };
      case 'ungrant': return { removed: e.removed };
      case 'advance': return { outcome: e.outcome, ...(e.reason && { reason: e.reason }), ...(e.issues_grant_handles !== undefined && { issues_grant_handles: e.issues_grant_handles }) };
      case 'missed': return { list: clone(e.list) };
    }
  });
}

describe('core comparer', () => {
  const ids = ['C01', 'B06', 'G03', 'B14'];

  test.each(ids)('%s passes on its own expectations', (id) => {
    const s = scenario(id);
    expect(compareCore(s, coreObservations(s))).toEqual([]);
  });

  test('a number off by 1e-12 passes, off by 1e-6 fails', () => {
    const s = scenario('C01');
    const obs = coreObservations(s);
    obs[0]!.current!.Damage = 487.5 + 1e-12;
    expect(compareCore(s, obs)).toEqual([]);
    obs[0]!.current!.Damage = 487.5 + 1e-6;
    expect(compareCore(s, obs)).toHaveLength(1);
  });

  test('a wrong tag count fails, and a tag count is never fractional', () => {
    const s = scenario('G03');
    const i = s.expect.findIndex((e) => e.check === 'state' && e.tags);
    const obs = coreObservations(s);
    const tags = obs[i]!.tags!;
    const tag = Object.keys(tags)[0]!;
    tags[tag]! += 1;
    expect(compareCore(s, obs)).not.toEqual([]);
    tags[tag]! -= 1 - 1e-12;
    expect(compareCore(s, obs)).not.toEqual([]);
  });

  test('a missing attribute name or missing key fails', () => {
    const s = scenario('B06');
    const obs = coreObservations(s);
    delete obs[0]!.current!.Health;
    expect(compareCore(s, obs)).not.toEqual([]);
    const obs2 = coreObservations(s);
    delete obs2[0]!.base;
    expect(compareCore(s, obs2)).not.toEqual([]);
  });

  test('an extra name is allowed, a short observation list is not', () => {
    const s = scenario('B06');
    const obs = coreObservations(s);
    obs[0]!.current!.Other = 1;
    expect(compareCore(s, obs)).toEqual([]);
    expect(compareCore(s, obs.slice(1))).not.toEqual([]);
  });

  test('event sequences: order, names and times matter', () => {
    const s = scenario('B14');
    const i = s.expect.findIndex((e) => e.check === 'events');
    const obs = coreObservations(s);
    const seq = obs[i]!.sequence!;
    expect(seq.length).toBeGreaterThan(1);
    obs[i]!.sequence = [...seq].reverse();
    expect(compareCore(s, obs)).not.toEqual([]);
    obs[i]!.sequence = seq.map((e, k) => (k === 0 ? { ...e, at: e.at + 1e-6 } : e));
    expect(compareCore(s, obs)).not.toEqual([]);
  });

  test('a boolean is never a number', () => {
    const s: CoreScenario = { ...scenario('C01'), expect: [{ check: 'affordable', at: 0, cost: 'X', affordable: true }] };
    expect(compareCore(s, [{ affordable: true }])).toEqual([]);
    expect(compareCore(s, [{ affordable: 1 as unknown as boolean }])).not.toEqual([]);
    const c = scenario('C01');
    expect(compareCore(c, [{ current: { Damage: true as unknown as number }, base: { Damage: 100 } }])).not.toEqual([]);
  });
});

// ----------------------------------------------------------- behaviour comparer
const fixture = (id: string): BehaviorFixture => {
  const f = behavior.find((x) => x.id === id);
  if (!f) throw new Error(`no behaviour fixture ${id}`);
  return f;
};

const behaviorObservations = (f: BehaviorFixture): BehaviorObservation[] =>
  f.steps.map((s) => ({ error: s.error ?? null, ...clone(s.expect ?? {}) }));

describe('behaviour comparer', () => {
  const ids = ['A1-identity-reuse', 'R4-authority-fallback', 'R1-float-and-integer'];

  test.each(ids)('%s passes on its own expectations', (id) => {
    const f = fixture(id);
    expect(compareBehavior(f, behaviorObservations(f))).toEqual([]);
  });

  test('a wrong error string fails, and success needs error null', () => {
    const f = fixture('A1-identity-reuse');
    const obs = behaviorObservations(f);
    obs[1]!.error = 'something else';
    expect(compareBehavior(f, obs)).not.toEqual([]);
    const obs2 = behaviorObservations(f);
    obs2[0]!.error = 'unexpected';
    expect(compareBehavior(f, obs2)).not.toEqual([]);
    const obs3 = behaviorObservations(f);
    delete (obs3[0] as Record<string, unknown>).error;
    expect(compareBehavior(f, obs3)).not.toEqual([]);
  });

  test('a reordered array fails', () => {
    const f = fixture('R4-authority-fallback');
    const obs = behaviorObservations(f);
    const last = obs.at(-1)!;
    last.trace = [...(last.trace as string[])].reverse();
    expect(compareBehavior(f, obs)).not.toEqual([]);
  });

  test('a missing key in an object fails, an extra key fails, a number off by 1e-6 fails', () => {
    const f = fixture('R4-authority-fallback');
    const i = f.steps.findIndex((s) => s.expect?.state);
    const obs = behaviorObservations(f);
    delete (obs[i]!.state as Record<string, unknown>).mana;
    expect(compareBehavior(f, obs)).not.toEqual([]);
    const obs2 = behaviorObservations(f);
    (obs2[i]!.state as Record<string, unknown>).extra = 1;
    expect(compareBehavior(f, obs2)).not.toEqual([]);
    const obs3 = behaviorObservations(f);
    (obs3[i]!.state as Record<string, number>).mana! += 1e-6;
    expect(compareBehavior(f, obs3)).not.toEqual([]);
  });

  test('numbers by value, booleans never numbers, object key order irrelevant', () => {
    expect(jsonEqual(1.0, 1)).toBe(true);
    expect(jsonEqual(true, 1)).toBe(false);
    expect(jsonEqual(1, true)).toBe(false);
    expect(jsonEqual([{ a: true }], [{ a: 1 }])).toBe(false);
    expect(jsonEqual({ b: 1, a: 2 }, { a: 2, b: 1 })).toBe(true);
    expect(jsonEqual(null, 0)).toBe(false);
    expect(jsonEqual('1', 1)).toBe(false);
  });
});
