// The scenario driver's `advance` entry, its `advance` and `missed` checks, the `saved` keys an advance
// changes and the `advanced` and `refused` trace events (conformance/core/README.md,
// "Saves and restores"). The package plays S54 to S68; the scenarios here are small and inline.
import { describe, expect, test } from 'vitest';
import { compareCore } from '../src/scenario/compare.ts';
import { gradeScenario } from '../src/index.ts';
import type { Game } from '../src/game.ts';
import { playCoreScenario, type Play } from '../src/scenario/driver.ts';
import { ScenarioError, type CoreScenario } from '../src/scenario/types.ts';

const play = (s: CoreScenario): Play => {
  const p = playCoreScenario(s, { trace: true });
  if (typeof p === 'symbol') throw new Error('unsupported');
  return p;
};
const scenario = (x: Record<string, unknown>) => ({ series: 'S', title: '', spec: ['14.5'], duration: 10, ...x }) as unknown as CoreScenario;
const world = {
  attributes: [{ name: 'Health', baseValue: 100 }],
  effects: [
    { name: 'Burn', durationPolicy: 'HasDuration', duration: 4, period: { period: 1 }, modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }] },
    { name: 'Ward', durationPolicy: 'HasDuration', duration: 3, modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: 10 }] },
  ],
};
const written = {
  version: 1, ownerActorId: 'controller',
  attributeSets: [{ name: 'attributes', attributes: [{ name: 'Health', baseValue: 100 }] }],
  activeEffects: [{ handle: '1', effectClass: 'Burn', durationPolicy: 'HasDuration', level: 1, instigatorGC: 'controller', remainingDuration: 2, periodicState: { periodElapsed: 0, executionCount: 0 } }],
  grantedAbilities: [],
};

describe('scenario advance entry', () => {
  test('advances a save, lists its executions by applying entry, and changes nothing in the controller', () => {
    const s = scenario({
      id: 'A01', world,
      timeline: [
        { at: 0, apply: 'Burn', id: 'burn' },
        { at: 0, apply: 'Ward' },
        { at: 1, save: 'mid' },
        { at: 1, advance: 'mid', by: 2.5, as: 'late', timestamp: 77 },
        { at: 1, advance: 'late', by: 5, as: 'later' },
      ],
      expect: [
        { check: 'advance', as: 'late', outcome: 'advanced', issues_grant_handles: false },
        { check: 'missed', as: 'late', list: [{ effect: 'Burn', apply: 'burn', first_at: 1, period: 1, count: 2, on_application: false }] },
        { check: 'saved', save: 'late', copies: false, capture_timestamp: 77, last_handles: { effect: 2, grant: null }, activation_order: false,
          effects: [{ effectClass: 'Burn', durationPolicy: 'HasDuration', level: 1, instigatorGC: 'controller', remainingDuration: 0.5, periodicState: { periodElapsed: 0.5, executionCount: 1 } }] },
        { check: 'saved', save: 'mid', copies: true, capture_timestamp: null },
        { check: 'missed', as: 'later', list: [{ effect: 'Burn', apply: 'burn', first_at: 0.5, period: 1, count: 1, on_application: false }] },
        { check: 'state', at: 1, current: { Health: 109 } },
      ],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    const ev = p.trace!.events.filter((e) => e.advance !== undefined);
    expect(ev.map((e) => [e.event, e.advance, e.timeline])).toEqual([['advanced', 'late', 3], ['advanced', 'later', 4]]);
    // The state of an advance is the state before it.
    expect(ev[0]!.state).toEqual(p.trace!.events[p.trace!.events.indexOf(ev[0]!) - 1]!.state);
  });

  test('an advance names no target: another owner, an unregistered set, a missing Base Value are advanced, and refused at the load', () => {
    const other = { ...written, ownerActorId: 'another-controller', activeEffects: [] };
    const extra = { ...written, attributeSets: [...written.attributeSets, { name: 'Other', attributes: [{ name: 'Mana', baseValue: 1 }] }] };
    const noBase = { ...written, attributeSets: [{ name: 'attributes', attributes: [] }] };
    const s = scenario({
      id: 'A04', world,
      timeline: [
        { at: 0, apply: 'Ward' },
        { at: 1, advance: other, by: 5, as: 'later' },
        { at: 1, advance: extra, by: 5, as: 'extra' },
        { at: 1, advance: noBase, by: 5, as: 'nobase' },
        { at: 2, load: other, id: 'l' },
      ],
      expect: [
        { check: 'advance', as: 'later', outcome: 'advanced', issues_grant_handles: false },
        { check: 'advance', as: 'extra', outcome: 'advanced' },
        { check: 'advance', as: 'nobase', outcome: 'advanced' },
        { check: 'load', id: 'l', outcome: 'refused', reason: 'unknown-reference' },
        { check: 'state', at: 2, current: { Health: 110 }, base: { Health: 100 } },
      ],
    });
    expect(compareCore(s, play(s).observations)).toEqual([]);
  });

  test('a written document lists null; a refused document has its reason, a negative by none', () => {
    const bad = { ...written, version: 99 };
    const s = scenario({
      id: 'A02', world,
      timeline: [
        { at: 0, advance: written, by: 3, as: 'w' },
        { at: 0, advance: 'w', by: 1, as: 'w2' },
        { at: 0, advance: bad, by: 1, as: 'bad' },
        { at: 0, advance: written, by: -1, as: 'neg' },
      ],
      expect: [
        { check: 'missed', as: 'w', list: [{ effect: 'Burn', apply: null, first_at: 1, period: 1, count: 2, on_application: false }] },
        { check: 'missed', as: 'w2', list: [] },
        { check: 'advance', as: 'bad', outcome: 'refused', reason: 'unsupported-version' },
        { check: 'advance', as: 'neg', outcome: 'refused' },
      ],
    });
    const p = play(s);
    expect(compareCore(s, p.observations)).toEqual([]);
    expect(p.trace!.events.map((e) => [e.event, e.advance, e.reason])).toEqual([
      ['advanced', 'w', undefined], ['advanced', 'w2', undefined], ['refused', 'bad', 'unsupported-version'], ['refused', 'neg', undefined]]);
  });

  test('a restore names an advance; checks report a wrong expectation', () => {
    const s = scenario({
      id: 'A03', world,
      timeline: [
        { at: 0, apply: 'Ward' },
        { at: 1, save: 'mid' },
        { at: 1, advance: 'mid', by: 5, as: 'late' },
        { at: 1, restore: 'late' },
      ],
      expect: [
        { check: 'state', at: 1, current: { Health: 100 } },
        { check: 'saved', save: 'late', copies: true, last_handles: { effect: null }, capture_timestamp: 3 },
        { check: 'missed', as: 'late', list: [{ effect: 'Ward', apply: null, first_at: 0, period: 0, count: 1, on_application: false }] },
      ],
    });
    expect(compareCore(s, play(s).observations)).toEqual([
      'expect[1] saved: copies: expected true, got false',
      'expect[1] saved: capture_timestamp: expected 3, got null',
      'expect[1] saved: last_handles.effect: expected null, got 1',
      'expect[2] missed: list: expected [{"effect":"Ward","apply":null,"first_at":0,"period":0,"count":1,"on_application":false}], got []',
    ]);
  });

  test('an advance of an unknown name, or a check of no advance, is scenario-invalid', () => {
    const a = scenario({ id: 'A04', world, timeline: [{ at: 0, advance: 'nope', by: 1, as: 'x' }], expect: [{ check: 'advance', as: 'x', outcome: 'advanced' }] });
    expect(() => play(a)).toThrow(ScenarioError);
    const b = scenario({ id: 'A05', world, timeline: [{ at: 0, save: 'mid' }], expect: [{ check: 'missed', as: 'mid', list: [] }] });
    expect(() => play(b)).toThrow(ScenarioError);
  });

  // The advance pass (conformance/core/README.md, "The advance pass", "report"): a reported check asserts no value.
  const pass = (extra: unknown[] = []) => scenario({
    id: 'A06', world,
    timeline: [
      { at: 0, apply: 'Burn', id: 'advance-pass-apply-0' },
      { at: 0, save: 'advance-pass-0' },
      { at: 3, save: 'advance-pass-1' },
      { at: 3, advance: 'advance-pass-0', by: 3, as: 'advance-pass-1-advanced' },
    ],
    expect: [
      { check: 'saved', save: 'advance-pass-1', report: true },
      { check: 'saved', save: 'advance-pass-1-advanced', report: true },
      { check: 'advance', as: 'advance-pass-1-advanced', outcome: 'advanced' },
      { check: 'missed', as: 'advance-pass-1-advanced', report: true },
      { check: 'executions', effect: 'Burn', until: 0, report: true },
      { check: 'executions', effect: 'Burn', until: 3, report: true },
      ...extra,
    ],
  });

  test('a reported executions, saved or missed check is observed as usual and asserts no value', () => {
    const p = play(pass());
    expect(compareCore(pass(), p.observations)).toEqual([]);
    expect(p.observations[3]).toEqual({ list: [expect.objectContaining({ effect: 'Burn', apply: 'advance-pass-apply-0', count: 3 })] });
    expect(p.observations[5]!.count! - p.observations[4]!.count!).toBe(3);
    expect(p.observations[1]).toHaveProperty('document.activeEffects');
  });

  test('a reported list still needs an effect and a positive count per entry, and a reported document is still checked', () => {
    const s = pass();
    const obs: unknown[] = [...play(s).observations];
    obs[1] = { document: { version: 1 } };
    obs[3] = { list: [{ effect: 'Burn', count: 0 }] };
    obs[4] = { count: 1.5 };
    const problems = compareCore(s, obs as Play["observations"]);
    expect(problems.some((x) => x.startsWith('expect[1] saved: document'))).toBe(true);
    expect(problems).toContain('expect[3] missed: list: expected "entries with an effect and a positive count", got [{"effect":"Burn","count":0}]');
    expect(problems).toContain('expect[4] executions: count: expected "an integer", got 1.5');
  });

  test('gradeScenario grades a scenario of the pass: the pinned format knows `report`', () => {
    const r = gradeScenario({} as Game, { ...pass(), id: 'S99-a-reported-pass', title: 'A reported pass' });
    expect(r.error).toBeUndefined();
    expect(r.status).toBe('graded');
    expect(r.pass).toBe(true);
  });
});
