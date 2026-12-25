// The grading API: a directory of UGAS data plus a core conformance scenario in, per-check results out.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileUrl } from '@ugas/spec';
import { afterAll, describe, expect, test } from 'vitest';
import { runCoreScenario } from '../conformance/adapter.ts';
import { loadCore, loadEngine } from '../conformance/run.ts';
import { gradeScenario, runtimeInfo, type GradeResult } from '../src/index.ts';
import { gradeScenarioDir, loadGameDir } from '../src/node/index.ts';
import type { CoreScenario } from '../src/scenario/types.ts';

const tmp = mkdtempSync(join(tmpdir(), 'ugas-grade-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let copies = 0;
/** A fresh copy of a genre pack's `entities/` from the installed spec package. */
function copyPack(name: string): string {
  const dir = join(tmp, `${name}-${copies++}`);
  cpSync(fileURLToPath(fileUrl(`genres/${name}/entities`)), join(dir, 'entities'), { recursive: true });
  return dir;
}
const packDirs = new Map<string, string>();
const packDir = (name: string) => packDirs.get(name) ?? packDirs.set(name, copyPack(name)).get(name)!;

const core = loadCore();
const engine = loadEngine();
const byId = (id: string): CoreScenario => {
  const s = [...core, ...engine].find((x) => x.id.startsWith(id));
  if (!s) throw new Error(`no scenario ${id}`);
  return structuredClone(s);
};
const G = core.filter((s) => s.series === 'G');

describe('genre pack scenarios through gradeScenarioDir', () => {
  test('there are G scenarios', () => expect(G.length).toBeGreaterThan(0));

  test.each(G.map((s) => [s.id, s] as const))('%s grades and passes like the conformance driver', (_id, s) => {
    const r = gradeScenarioDir(packDir(s.pack!.name), s);
    expect(r.error).toBeUndefined();
    expect(r.status).toBe('graded');
    expect(r.pass).toBe(true);
    expect(r.checks.every((c) => c.pass && c.diffs.length === 0)).toBe(true);
    expect({ [s.id]: r.observations }).toEqual({ [s.id]: runCoreScenario(s) });
    expect(r.scenario).toBe(s.id);
    expect(r.states[0]!.at).toBe(0);
    expect(Object.keys(r.states[0]!.controllers)).toEqual(['']);
    expect(r.replay.files.length).toBeGreaterThan(0);
    expect(r.replay.files.map((f) => f.path)).toEqual([...r.replay.files.map((f) => f.path)].sort());
    expect(r.replay.files.every((f) => f.path.startsWith('entities/') && /^[0-9a-f]{64}$/.test(f.sha256))).toBe(true);
  });
});

describe('a broken copy', () => {
  test('fails exactly the expected check, with its diffs', () => {
    const dir = copyPack('casual');
    const file = join(dir, 'entities/effect_double_income.yaml');
    writeFileSync(file, readFileSync(file, 'utf8').replace('value: 60.0', 'value: 65.0'));
    const r = gradeScenarioDir(dir, byId('G09'));
    expect(r.status).toBe('graded');
    expect(r.pass).toBe(false);
    expect(r.checks.map((c) => c.pass)).toEqual([true, true, true, false]);
    expect(r.checks[3]!.diffs).toEqual([
      { path: 'current.CurrencyPerSecond', expected: 195, observed: 390 },
      { path: 'tags.Booster.State.DoubleIncome', expected: 0, observed: 1 },
    ]);
    expect(r.checks[3]!.expected).toEqual({ current: { CurrencyPerSecond: 195 }, tags: { 'Booster.State.DoubleIncome': 0 } });
    expect(r.checks[3]!.observed).toEqual({ current: { CurrencyPerSecond: 390 }, tags: { 'Booster.State.DoubleIncome': 1 } });
  });
});

describe('a refused grant (§4.3)', () => {
  const withRefused = (ability: string, change: (a: Record<string, unknown>) => void) => {
    const { game } = loadGameDir(packDir('combat'));
    const copy = structuredClone(game);
    change(copy.byType.gameplay_ability![ability]!);
    return copy;
  };
  const teleport = (a: Record<string, unknown>) => { a.tasks = [{ type: 'Teleport' }]; };

  test('a scenario that never activates it grades normally and lists it', () => {
    const r = gradeScenario(withRefused('GA_Block', teleport), byId('E05'));
    expect(r.status).toBe('graded');
    expect(r.pass).toBe(true);
    expect(r.refusedGrants).toEqual([
      { controller: '', ability: 'GA_Block', code: 'not-implemented', reason: expect.stringMatching(/Teleport/) },
    ]);
  });

  test('a scenario that activates an unimplemented one is unsupported', () => {
    const r = gradeScenario(withRefused('GA_HeavyAttack', teleport), byId('E05'));
    expect(r.status).toBe('unsupported');
    expect(r.error).toMatchObject({ stage: 'data', code: 'not-implemented' });
    expect(r.error!.message).toMatch(/GA_HeavyAttack" was refused when granted: .*Teleport/);
    expect(r.refusedGrants.map((g) => g.ability)).toEqual(['GA_HeavyAttack']);
  });

  test('a scenario that activates one the specification refuses is a data error', () => {
    const r = gradeScenario(withRefused('GA_HeavyAttack', (a) => { a.cost = 'GE_Blocking'; }), byId('E05'));
    expect(r.status).toBe('error');
    expect(r.error).toMatchObject({ stage: 'data', code: 'data-refused' });
    expect(r.error!.message).toMatch(/must be Instant/);
  });

  test('refusedGrants is always present', () => {
    expect(gradeScenarioDir(packDir('combat'), byId('E05')).refusedGrants).toEqual([]);
    expect(gradeScenarioDir(packDir('casual'), null).refusedGrants).toEqual([]);
  });
});

describe('errors never throw', () => {
  const failing = (r: GradeResult, n: number) => {
    expect(r.pass).toBe(false);
    expect(r.observations).toBeNull();
    expect(r.checks).toHaveLength(n);
    expect(r.checks.every((c) => !c.pass && c.observed === null)).toBe(true);
  };

  test('bad YAML is a data error with the file', () => {
    const dir = copyPack('casual');
    writeFileSync(join(dir, 'entities/effect_double_income.yaml'), 'name: [unclosed\n');
    const r = gradeScenarioDir(dir, byId('G09'));
    expect(r.status).toBe('error');
    expect(r.error).toMatchObject({ stage: 'data', code: 'data-invalid' });
    expect(r.error!.issues!.some((i) => i.path === 'entities/effect_double_income.yaml')).toBe(true);
    failing(r, 4);
  });

  test('a schema error is a data error with the file', () => {
    const dir = copyPack('casual');
    const file = join(dir, 'entities/effect_double_income.yaml');
    writeFileSync(file, readFileSync(file, 'utf8').replace('durationPolicy: HasDuration', 'durationPolicy: Sometimes'));
    const r = gradeScenarioDir(dir, byId('G09'));
    expect(r.error).toMatchObject({ stage: 'data', code: 'data-invalid' });
    expect(r.error!.issues!.map((i) => i.path)).toContain('entities/effect_double_income.yaml');
  });

  test('a missing directory is a data error', () => {
    const r = gradeScenarioDir(join(tmp, 'nope'), byId('G09'));
    expect(r.error).toMatchObject({ stage: 'data', code: 'data-invalid' });
    expect(JSON.stringify(r)).not.toContain(tmp);
  });

  test('an unknown controller is a scenario error', () => {
    const s = byId('G09');
    s.pack!.controller = 'GC_Nobody';
    const r = gradeScenarioDir(packDir('casual'), s);
    expect(r.status).toBe('error');
    expect(r.error).toMatchObject({ stage: 'scenario', code: 'scenario-missing' });
    failing(r, 4);
  });

  test('an unknown effect and an unknown attribute are scenario errors', () => {
    const s = byId('G09');
    s.timeline[0]!.apply = 'GE_Nothing';
    expect(gradeScenarioDir(packDir('casual'), s).error).toMatchObject({ stage: 'scenario', code: 'scenario-missing' });
    const t = byId('G09');
    (t.expect[1] as { current: Record<string, number> }).current = { Gold: 1 };
    expect(gradeScenarioDir(packDir('casual'), t).error).toMatchObject({ stage: 'scenario', code: 'scenario-missing' });
  });

  test('an invalid scenario is a scenario error', () => {
    const s = byId('G09') as Partial<CoreScenario>;
    delete s.duration;
    const r = gradeScenarioDir(packDir('casual'), s);
    expect(r.error).toMatchObject({ stage: 'scenario', code: 'scenario-invalid' });
    expect(r.scenario).toBe('G09-casual-income-rate');
    failing(r, 4);
    for (const bad of [null, 42, 'x', [], { id: 7 }]) {
      const x = gradeScenarioDir(packDir('casual'), bad);
      expect(x.error?.code).toBe('scenario-invalid');
      expect(x.checks).toEqual([]);
    }
  });

  test('a feature the runtime does not implement is unsupported, not a data mistake', () => {
    const { game } = loadGameDir(packDir('casual'));
    const copy = structuredClone(game);
    copy.byType.gameplay_effect!.GE_DoubleIncome!.executions = [{ calculatorClass: 'X' }];
    const r = gradeScenario(copy, byId('G09'));
    expect(r.status).toBe('unsupported');
    expect(r.error).toMatchObject({ stage: 'data', code: 'not-implemented' });
    expect(r.error!.message).toContain('executions');
    failing(r, 4);
  });

  test('an Executions entry other than { CalculatorClass } is a data error', () => {
    const { game } = loadGameDir(packDir('casual'));
    const copy = structuredClone(game);
    copy.byType.gameplay_effect!.GE_DoubleIncome!.executions = [{ calculationClass: 'X' }];
    const r = gradeScenario(copy, byId('G09'));
    expect(r.status).toBe('error');
    expect(r.error).toMatchObject({ stage: 'data', code: 'data-refused' });
  });

  test('data the specification refuses is a data error', () => {
    const s = byId('G09');
    s.expect.push({ check: 'affordable', at: 0, cost: 'GE_DoubleIncome', affordable: true });
    const r = gradeScenarioDir(packDir('casual'), s);
    expect(r.status).toBe('error');
    expect(r.error).toMatchObject({ stage: 'data', code: 'data-refused' });
    expect(r.error!.message).toContain('is not Instant');
  });
});

describe('determinism', () => {
  const s = byId('G12');
  const dir = packDir(s.pack!.name);
  const steps = [undefined, 0.1, 1 / 60];

  test('two runs are byte-identical', () => {
    expect(JSON.stringify(gradeScenarioDir(dir, s))).toBe(JSON.stringify(gradeScenarioDir(dir, s)));
    expect(JSON.stringify(gradeScenarioDir(dir, s, { trace: true }))).toBe(JSON.stringify(gradeScenarioDir(dir, s, { trace: true })));
  });

  test.each([...G, byId('E04'), byId('E07')].map((x) => [x.id, x] as const))('%s: checks and observations at every step, with and without trace', (_id, x) => {
    const d = x.pack ? packDir(x.pack.name) : join(tmp, 'none');
    const runs = steps.flatMap((step) => [false, true].map((trace) => gradeScenarioDir(d, x, { ...(step !== undefined && { step }), trace })));
    const key = (r: GradeResult) => JSON.stringify({ checks: r.checks, observations: r.observations });
    for (const r of runs) expect(key(r)).toBe(key(runs[0]!));
    // A trace has the same frames whatever the step.
    const traced = runs.filter((r) => r.replay.options.trace).map((r) => JSON.stringify(r.states));
    for (const t of traced) expect(t).toBe(traced[0]);
  });

  test('a trace adds frames at the instants events occur', () => {
    const plain = gradeScenarioDir(dir, s);
    const traced = gradeScenarioDir(dir, s, { trace: true });
    expect(traced.states.length).toBeGreaterThan(plain.states.length);
    const ats = traced.states.map((f) => f.at);
    expect(ats).toEqual([...ats].sort((a, b) => a - b));
    expect(new Set(ats).size).toBe(ats.length);
    for (const e of traced.events.filter((e) => e.at <= s.duration)) expect(ats.some((a) => Math.abs(a - e.at) < 1e-9)).toBe(true);
    expect(traced.replay.options).toEqual({ step: null, relTol: 1e-9, absTol: 1e-9, trace: true, calculations: [] });
  });

  test('tolerances cannot go below 1e-9', () => {
    expect(gradeScenarioDir(dir, s, { relTol: 0, absTol: 1e-3 }).replay.options).toMatchObject({ relTol: 1e-9, absTol: 1e-3 });
  });
});

describe('inline and multi-controller scenarios', () => {
  test('an inline world grades and ignores the game', () => {
    const s = byId('C01');
    const r = gradeScenario(loadGameDir(packDir('casual')).game, s);
    expect(r.status).toBe('graded');
    expect(r.pass).toBe(true);
    expect(r.observations).toEqual(runCoreScenario(s));
    expect(gradeScenarioDir(join(tmp, 'none'), s).pass).toBe(true);
  });

  test.each(['E04', 'E07'])('engine scenario %s grades with every controller keyed by id', (id) => {
    const s = byId(id);
    const ids = ((s.pack?.controllers ?? s.world?.controllers) as { id: string }[]).map((c) => c.id);
    const r = gradeScenarioDir(s.pack ? packDir(s.pack.name) : join(tmp, 'none'), s);
    expect(r.status).toBe('graded');
    expect(r.pass).toBe(true);
    expect(r.observations).toEqual(runCoreScenario(s));
    expect(Object.keys(r.states[0]!.controllers).sort()).toEqual([...ids].sort());
    expect(r.events.every((e) => ids.includes(e.controller))).toBe(true);
    const ats = r.events.map((e) => e.at);
    expect(ats).toEqual([...ats].sort((a, b) => a - b));
  });
});

describe('levels, curves and scenes', () => {
  test.each(core.filter((s) => s.series === 'M').map((s) => [s.id] as const))('%s (world.curves, a timeline level) grades and passes', (id) => {
    const r = gradeScenarioDir(join(tmp, 'none'), byId(id));
    expect(r.error).toBeUndefined();
    expect(r.status).toBe('graded');
    expect(r.pass).toBe(true);
  });

  test.each(['E19', 'E23', 'E36'])('scene scenario %s grades and passes', (id) => {
    const s = byId(id);
    const r = gradeScenarioDir(s.pack ? packDir(s.pack.name) : join(tmp, 'none'), s);
    expect(r.error).toBeUndefined();
    expect(r.status).toBe('graded');
    expect(r.pass).toBe(true);
  });

  test('a refused scene grades as loaded: false', () => {
    const r = gradeScenarioDir(join(tmp, 'none'), byId('E22'));
    expect(r.status).toBe('graded');
    expect(r.observations).toEqual([{ loaded: false }]);
    expect(r.pass).toBe(true);
  });

  test('a save scenario (series S, §14) grades: the saved document is observed', () => {
    const r = gradeScenarioDir(join(tmp, 'none'), byId('S01'));
    expect(r.status).toBe('graded');
    expect(r.pass).toBe(true);
    expect(r.checks.length).toBeGreaterThan(0);
    expect(r.checks.every((c) => c.pass && c.diffs.length === 0)).toBe(true);
    expect(r.observations![0]).toHaveProperty('document.activeEffects');
  });

  test('a refused load grades with its reason', () => {
    const r = gradeScenarioDir(join(tmp, 'none'), byId('S20'));
    expect(r.status).toBe('graded');
    expect(r.pass).toBe(true);
    const load = r.checks.find((c) => (c.expected as { outcome?: string }).outcome === 'refused');
    expect(load?.observed).toMatchObject({ outcome: 'refused', reason: 'unsupported-version' });
  });
});

test('runtimeInfo names the runtime and the spec it runs with', () => {
  const spec = JSON.parse(readFileSync(fileUrl('package.json'), 'utf8')) as { version: string };
  // The package version moves at every release, so it is read, not written here.
  const own = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  expect(runtimeInfo()).toEqual({ name: '@ugas/runtime', version: own.version, spec: spec.version });
});
