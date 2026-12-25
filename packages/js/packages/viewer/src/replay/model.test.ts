import { describe, expect, it } from 'vitest';
import { buildReplay, checkTime, diffPositions, positionAt, positionsOf, stateAt, summaryOf } from './model.ts';

const s = (h: number, tags: Record<string, number> = {}) => ({ current: { Health: h }, base: { Health: 100 }, tags });
const result = (trace?: object) => ({
  scenario: 'X01', status: 'graded', pass: false, observations: [], states: [], events: [], refusedGrants: [],
  checks: [{ index: 0, check: 'state', pass: true, expected: {}, observed: {}, diffs: [] },
    { index: 1, check: 'executions', pass: false, expected: {}, observed: {}, diffs: [{ path: 'count', expected: 2, observed: 1 }] }],
  replay: { format: 'ugas-js/grade@1', scenario: { timeline: [{ at: 0, apply: 'E', id: 'a' }], expect: [{ check: 'state', after: 'a' }, { check: 'executions', until: 1.5 }] }, files: [], options: {} },
  runtime: { name: '@ugas/runtime', version: '0', spec: '0' },
  ...(trace ? { trace } : {}),
});
const single = { scenario: 'X01', duration: 2, initial: s(100), events: [
  { at: 1, event: 'Executed', effect: 'E', timeline: 0, state: s(95) },
  { at: 2, event: 'Removed', effect: 'E', timeline: 0, state: s(95, { A: 1 }) },
] };

describe('replay model', () => {
  it('normalises a single-controller trace under the empty key', () => {
    const ps = positionsOf(single);
    expect(ps).toHaveLength(3);
    expect(ps[0]).toEqual({ index: 0, at: 0, event: null, states: { '': s(100) } });
    expect(ps[2].states['']).toEqual(s(95, { A: 1 }));
  });
  it('normalises a multi-controller trace', () => {
    const ps = positionsOf({ scenario: 'E', duration: 1, initial_states: { a: s(1), b: s(2) },
      events: [{ at: 1, event: 'Executed', effect: 'E', controller: 'b', states: { a: s(1), b: s(3) } }] });
    expect(Object.keys(ps[1].states)).toEqual(['a', 'b']);
    expect(diffPositions(ps[0], ps[1])).toEqual([{ controller: 'b', kind: 'current', key: 'Health', previous: 2, value: 3 }]);
  });
  it('diffs values and tags, including removed tags', () => {
    const ps = positionsOf(single);
    expect(diffPositions(null, ps[0])).toEqual([]);
    expect(diffPositions(ps[0], ps[1])).toEqual([{ controller: '', kind: 'current', key: 'Health', previous: 100, value: 95 }]);
    expect(diffPositions(ps[1], ps[2])).toEqual([{ controller: '', kind: 'tags', key: 'A', previous: null, value: 1 }]);
    expect(diffPositions(ps[2], ps[1])).toEqual([{ controller: '', kind: 'tags', key: 'A', previous: 1, value: null }]);
  });
  it('finds the last position at or before a time', () => {
    const ps = positionsOf(single);
    expect(positionAt(ps, 0.5)).toBe(0);
    expect(positionAt(ps, 1)).toBe(1);
    expect(positionAt(ps, 1.5)).toBe(1);
    expect(positionAt(ps, 9)).toBe(2);
  });
  it('reads check times from at, until and timeline ids', () => {
    const tl = [{ at: 3, id: 'x' }];
    expect(checkTime({ check: 'state', at: 2 }, tl)).toBe(2);
    expect(checkTime({ check: 'executions', until: 4 }, tl)).toBe(4);
    expect(checkTime({ check: 'application', id: 'x' }, tl)).toBe(3);
    expect(checkTime({ check: 'events', sequence: [{ event: 'a', at: 1 }, { event: 'b', at: 5 }] }, tl)).toBe(5);
    expect(checkTime({ check: 'executions' }, tl)).toBeNull();
  });
  it('builds a replay with state and summary', () => {
    const r = buildReplay(JSON.stringify(result(single)));
    expect(r.checkTimes).toEqual([0, 1.5]);
    expect(summaryOf(r)).toEqual({ scenario: 'X01', status: 'graded', pass: false, checks: [{ index: 0, pass: true }, { index: 1, pass: false }], events: 2 });
    expect(stateAt(r, 2)).toMatchObject({ position: 2, at: 2, event: { event: 'Removed' }, states: { '': s(95, { A: 1 }) } });
  });
  it('keeps a result without trace and refuses anything else', () => {
    const r = buildReplay(result());
    expect(r.positions).toBeNull();
    expect(summaryOf(r).events).toBe(0);
    expect(() => buildReplay('{nope')).toThrow(/Not JSON/);
    expect(() => buildReplay({ hello: 1 })).toThrow(/missing scenario/);
    expect(() => buildReplay([1])).toThrow(/JSON object/);
  });
});
