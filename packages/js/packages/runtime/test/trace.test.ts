// The run trace of the grading API (the spec's conformance/core, "Run traces").
import { Ajv } from 'ajv';
import { describe, expect, test } from 'vitest';
import { loadPack } from '../conformance/pack.ts';
import { loadCore, loadEngine } from '../conformance/run.ts';
import { gradeScenario } from '../src/index.ts';
import { runCoreScenario } from '../conformance/adapter.ts';
import type { Game } from '../src/game.ts';
import type { CoreScenario } from '../src/scenario/types.ts';
import schema from '@ugas/spec/conformance/core/trace.schema.json' with { type: 'json' };

const validate = new Ajv({ strict: false, allErrors: true }).compile(schema);
const all = [...loadCore(), ...loadEngine()];
const byId = (id: string): CoreScenario => {
  const s = all.find((x) => x.id.startsWith(id));
  if (!s) throw new Error(`no scenario ${id}`);
  return structuredClone(s);
};
const gameOf = (s: CoreScenario): Game => (s.pack ? loadPack(s.pack.name) : ({ byType: {} } as unknown as Game));
const grade = (s: CoreScenario, options: { step?: number; trace?: boolean } = {}) => gradeScenario(gameOf(s), s, options);

/** Whether the value at a JSON pointer of the trace is null. */
describe('run trace', () => {
  test.each(['P01', 'X01', 'G01', 'E03', 'E04', 'E05'])('%s: the trace validates against trace.schema.json', (id) => {
    const r = grade(byId(id), { trace: true });
    expect(r.status).toBe('graded');
    expect(r.trace).toBeDefined();
    expect(validate(r.trace), JSON.stringify(validate.errors)).toBe(true);
    expect(r.trace!.scenario).toBe(r.scenario);
    expect(r.trace!.events.length).toBeGreaterThan(0);
  });

  test('every scenario that runs gives a valid trace', () => {
    let graded = 0;
    for (const s of all) {
      const r = grade(structuredClone(s), { trace: true });
      expect(r.status, `${s.id}: ${JSON.stringify(r.error)}`).toBe('graded');
      graded++;
      // A scenario of a refused scene has no trace (conformance/core/README.md, "Scenes").
      if (s.expect.some((e) => e.check === 'scene')) { expect(r).not.toHaveProperty('trace'); continue; }
      expect(validate(r.trace), `${s.id}: ${JSON.stringify(validate.errors)}`).toBe(true);
    }
    expect(graded).toBe(243 + 133); // every core scenario and every engine scenario
  });

  test('absent without the option', () => {
    expect(grade(byId('P01'))).not.toHaveProperty('trace');
    expect(grade(byId('P01'), { trace: false })).not.toHaveProperty('trace');
  });

  test.each(['P01', 'G01', 'E05', 'E07'])('%s: two runs give byte-identical traces, whatever the step', (id) => {
    const s = byId(id);
    const first = JSON.stringify(grade(s, { trace: true }).trace);
    expect(JSON.stringify(grade(s, { trace: true }).trace)).toBe(first);
    for (const step of [0.1, 1 / 60, 0.37, 1]) expect(JSON.stringify(grade(s, { step, trace: true }).trace)).toBe(first);
  });

  test('one controller: initial and state, no controller named', () => {
    const t = grade(byId('P01'), { trace: true }).trace!;
    expect(t.initial).toBeDefined();
    expect(t).not.toHaveProperty('initial_states');
    for (const e of t.events) {
      expect(e.state).toBeDefined();
      expect(e).not.toHaveProperty('controller');
      expect(e).not.toHaveProperty('states');
    }
  });

  test('several controllers: initial_states, and controller and states on every event', () => {
    const s = byId('E07');
    const ids = (s.world?.controllers ?? s.pack!.controllers! as unknown as { id: string }[]).map((c) => c.id);
    const t = grade(s, { trace: true }).trace!;
    expect(t).not.toHaveProperty('initial');
    expect(Object.keys(t.initial_states!)).toEqual(ids);
    for (const e of t.events) {
      expect(ids).toContain(e.controller);
      expect(Object.keys(e.states!)).toEqual(ids);
      expect(e).not.toHaveProperty('state');
    }
  });

  test('an activation: cost and cooldown applied, then activated, with its timeline entry; its tasks follow without one', () => {
    const t = grade(byId('E03'), { trace: true }).trace!;
    const at2 = t.events.filter((e) => e.at === 2).map((e) => [e.event, e.effect ?? e.ability, e.timeline]);
    expect(at2).toEqual([
      ['applied', 'GE_NitroCost', 2], ['applied', 'GE_NitroCooldown', 2], ['activated', 'GA_NitroBoost', 2],
      // GE_NitroBoost lists GameplayCue.Vehicle.NitroFlame: its Add follows its applied (§12.4).
      ['applied', 'GE_NitroBoost', undefined], ['cue', 'GE_NitroBoost', undefined], ['ended', 'GA_NitroBoost', undefined],
    ]);
    expect(t.events.find((e) => e.at === 0.5)).toMatchObject({ event: 'rejected', ability: 'GA_NitroBoost', timeline: 0 });
    // Generated owned-tags effects have no event.
    expect(t.events.some((e) => e.effect?.startsWith('<'))).toBe(false);
  });

  test.each(['E04', 'E09'])('%s: every anchored controller has a position in every state, without a scene', (id) => {
    const s = byId(id);
    const t = grade(s, { trace: true }).trace!;
    expect(validate(t), JSON.stringify(validate.errors)).toBe(true);
    const anchored = (s.pack!.controllers! as unknown as { id: string; position?: number[] }[]).filter((c) => c.position);
    expect(anchored.length).toBeGreaterThan(0);
    for (const states of [t.initial_states!, ...t.events.map((e) => e.states!)])
      for (const c of anchored) expect(states[c.id]!.position).toEqual(expect.any(Array));
    for (const c of anchored) expect(t.initial_states![c.id]!.position).toEqual(c.position);
    expect(t.events.some((e) => Object.values(e.states!).some((x) => 'regions' in x))).toBe(false);
  });

  test('no anchor, no position key', () => {
    const t = grade(byId('E07'), { trace: true }).trace!;
    for (const states of [t.initial_states!, ...t.events.map((e) => e.states!)])
      for (const x of Object.values(states)) expect(x).not.toHaveProperty('position');
    for (const e of grade(byId('P01'), { trace: true }).trace!.events) expect(e.state).not.toHaveProperty('position');
  });

  test('E23: entered is the first event that lists the region, left the first that does not', () => {
    const t = grade(byId('E23'), { trace: true }).trace!;
    const walker = t.events.map((e, i) => ({ e, i, regions: e.states!.walker!.regions })).filter(({ e }) => e.controller === 'walker');
    const entered = walker.find(({ e }) => e.event === 'entered')!;
    const left = walker.find(({ e }) => e.event === 'left')!;
    expect(entered.regions).toEqual(['Swamp']);
    expect(left.regions).toEqual([]);
    const before = (x: typeof entered) => walker.filter(({ i, e }) => i < x.i && e.at === x.e.at && e.effect !== undefined);
    // The applications of the entry do not list it yet; the removals of the exit still do.
    expect(before(entered).length).toBeGreaterThan(0);
    for (const { regions } of before(entered)) expect(regions).toEqual([]);
    const removed = before(left).filter(({ e }) => e.event === 'removed');
    expect(removed.length).toBeGreaterThan(0);
    for (const { regions } of removed) expect(regions).toEqual(['Swamp']);
  });

  test('a scene check observes loaded true for a scene that loads, false for a refused one', () => {
    const refused = byId('E22');
    expect(runCoreScenario(refused, Infinity)).toEqual([{ loaded: false }]);
    const loads = byId('E19');
    loads.expect = [{ check: 'scene', loaded: true }];
    expect(runCoreScenario(loads, Infinity)).toEqual([{ loaded: true }]);
  });

  test('E19: a scene with one placement uses the several-controllers form', () => {
    const t = grade(byId('E19'), { trace: true }).trace!;
    expect(validate(t), JSON.stringify(validate.errors)).toBe(true);
    expect(t).not.toHaveProperty('initial');
    expect(Object.keys(t.initial_states!)).toHaveLength(1);
    for (const e of t.events) { expect(e).toHaveProperty('controller'); expect(e).toHaveProperty('states'); }
  });
});
