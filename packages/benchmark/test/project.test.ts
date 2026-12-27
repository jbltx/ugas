import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { CANARY } from '../src/canary.ts';
import { listGames, type LoadedGame } from '../src/game.ts';
import { gradeSolution } from '../src/grade.ts';
import { measure, measureProblem, splitExpect, type Measure } from '../src/grader/measure.ts';
import { loadUgasJsPlayer } from '../src/players/ugas-js.ts';
import { stableStringify, validateResult, type RunTrace } from '../src/result.ts';
import { FakeDriver } from '../src/runner/fake.ts';
import { buildPrompt } from '../src/runner/protocol.ts';
import { buildSite } from '../src/site/build.ts';
import { runOne } from '../src/runner/run.ts';
import { seedWorkdir, stripCanary } from '../src/runner/seed.ts';
import { listTasks, loadTask, projectLine, stepTask, type LoadedTask } from '../src/task.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = join(root, 'test', 'fixtures', 'project');
const player = await loadUgasJsPlayer();

const temps: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'ugas-bench-project-'));
  temps.push(d);
  return d;
};
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

function files(dir: string, prefix = ''): string[] {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((e) => {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    return e.isDirectory() ? files(dir, rel) : [rel];
  }).sort();
}

const tasks = listTasks(join(fixture, 'tasks'));
const step1 = tasks.find((t) => t.task.id === 'herb-garden-01-healing-herb')!;
const step2 = tasks.find((t) => t.task.id === 'herb-garden-02-sharper-thorns')!;
const sets = (t: LoadedTask) => t.scenarios.map((s) => `${s.set}:${s.scenario.id}`);

describe('project task loader', () => {
  it('resolves a step: pack, merged requirements, brief, reference and scenario sets', () => {
    expect(step1.task).toMatchObject({ pack: 'garden', spec: ['9.2', '9.3'], project: { game: 'herb-garden', step: '01-healing-herb' } });
    expect(step1.task.entities.map((e) => e.name)).toEqual(['GardenerAttributes', 'GE_Thorns', 'GC_Gardener', 'GE_HealingHerb']);
    expect(step1.brief).toBe(readFileSync(join(fixture, 'games/herb-garden/steps/01-healing-herb/brief.md'), 'utf8'));
    expect(step1.project?.seed).toBe(join(fixture, 'games/herb-garden/base'));
    expect(step2.project?.seed).toBe(step1.reference);
    expect(sets(step1)).toEqual(['regression:T01-thorns', 'regression:T02-pricked-tag', 'request:H01-herb-mid-thorns']);
    // T01 and H01 are retired; T01 comes back under the same id as part of the request.
    expect(sets(step2)).toEqual(['regression:T02-pricked-tag', 'request:H02-herb-mid-sharper-thorns', 'request:T01-thorns']);
    expect(projectLine(step1)).toBe('herb-garden-01-healing-herb: step 01-healing-herb of game herb-garden, seeded from base');
    expect(projectLine(step2)).toBe('herb-garden-02-sharper-thorns: step 02-sharper-thorns of game herb-garden, seeded from steps/01-healing-herb/reference');
  });

  function broken(edit: (dir: string) => void): () => LoadedTask {
    const dir = tmp();
    cpSync(fixture, dir, { recursive: true });
    edit(dir);
    return () => loadTask(join(dir, 'tasks', 'herb-garden-02-sharper-thorns'));
  }
  const game = (d: string) => join(d, 'games', 'herb-garden');
  const taskJson = (d: string) => join(d, 'tasks', 'herb-garden-02-sharper-thorns', 'task.json');
  const setProject = (d: string, project: object) => writeFileSync(taskJson(d), JSON.stringify({ ...JSON.parse(readFileSync(taskJson(d), 'utf8')), project }));

  it('refuses an unknown game', () => {
    expect(broken((d) => setProject(d, { game: 'no-such-game', step: '02-sharper-thorns' }))).toThrow(/unknown game "no-such-game"/);
  });
  it('refuses an unknown step', () => {
    expect(broken((d) => setProject(d, { game: 'herb-garden', step: '03-nothing' }))).toThrow(/has no step "03-nothing"/);
  });
  it('refuses a step with no reference', () => {
    expect(broken((d) => rmSync(join(game(d), 'steps/01-healing-herb/reference'), { recursive: true }))).toThrow(/missing garden\/entities/);
  });
  it('refuses to retire an unknown scenario', () => {
    expect(broken((d) => writeFileSync(join(game(d), 'steps/02-sharper-thorns/retire.json'), '{ "retire": ["Z99-nothing"] }'))).toThrow(/retires unknown scenario "Z99-nothing"/);
  });
  it('accumulates required entities along the steps and lets a step remove one', () => {
    expect(step2.task.entities.map((e) => e.name)).toEqual(['GardenerAttributes', 'GE_Thorns', 'GC_Gardener', 'GE_HealingHerb']);
    const dir = tmp();
    cpSync(fixture, dir, { recursive: true });
    writeFileSync(join(game(dir), 'steps/02-sharper-thorns/step.json'), JSON.stringify({ removeEntities: [{ kind: 'gameplay_effect', name: 'GE_Thorns' }] }));
    const t = loadTask(join(dir, 'tasks', 'herb-garden-02-sharper-thorns'));
    expect(t.task.entities.map((e) => e.name)).toEqual(['GardenerAttributes', 'GC_Gardener', 'GE_HealingHerb']);
  });
  it('refuses removing an entity that is not required', () => {
    expect(broken((d) => writeFileSync(join(game(d), 'steps/02-sharper-thorns/step.json'), JSON.stringify({ removeEntities: [{ kind: 'gameplay_effect', name: 'GE_Nope' }] })))).toThrow(/removes gameplay_effect "GE_Nope", which is not required/);
  });
  it('refuses a step named base', () => {
    expect(broken((d) => {
      const p = join(game(d), 'game.json');
      writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), steps: ['01-healing-herb', 'base'] }));
    })).toThrow(/cannot be named "base"/);
  });
  it('refuses a malformed measure', () => {
    expect(broken((d) => {
      const p = join(game(d), 'scenarios/T01-thorns.json');
      const s = JSON.parse(readFileSync(p, 'utf8'));
      s.expect.push({ measure: 'value', attribute: 'Health', between: [1, 0], at: 1 });
      writeFileSync(p, JSON.stringify(s));
    })).toThrow(/between/);
  });
});

describe('project seeding and runs', () => {
  it("seeds step 2 from step 1's reference, without the canary line", () => {
    const workdir = tmp();
    const written = seedWorkdir(step2, workdir);
    expect(files(join(workdir, 'ugas'))).toEqual(written);
    expect(written).toEqual(files(step1.reference));
    for (const f of written) {
      const text = readFileSync(join(workdir, 'ugas', f), 'utf8');
      expect(text, f).not.toContain(CANARY);
      expect(text).toBe(stripCanary(readFileSync(join(step1.reference, f), 'utf8')));
    }
  });

  it("seeds a step from its own seed/ when it has one, instead of the previous step's reference", () => {
    const dir = tmp();
    cpSync(fixture, dir, { recursive: true });
    const g = join(dir, 'games', 'herb-garden');
    const seed = join(g, 'steps/02-sharper-thorns/seed');
    cpSync(join(g, 'steps/01-healing-herb/reference'), seed, { recursive: true });
    const marker = join(seed, 'garden/entities/tag_registry.yaml');
    writeFileSync(marker, `${readFileSync(marker, 'utf8')}# planted\n`);
    const t = loadTask(join(dir, 'tasks', 'herb-garden-02-sharper-thorns'));
    expect(t.project?.seed).toBe(seed);
    expect(projectLine(t)).toBe('herb-garden-02-sharper-thorns: step 02-sharper-thorns of game herb-garden, seeded from steps/02-sharper-thorns/seed');
    const workdir = tmp();
    const written = seedWorkdir(t, workdir);
    expect(written).toEqual(files(seed));
    const text = readFileSync(join(workdir, 'ugas', 'garden/entities/tag_registry.yaml'), 'utf8');
    expect(text).toContain('# planted');
    expect(text).not.toContain(CANARY);
    // A seed folder without the pack's entities is refused.
    rmSync(join(seed, 'garden'), { recursive: true });
    expect(() => loadTask(join(dir, 'tasks', 'herb-garden-02-sharper-thorns'))).toThrow(/missing garden\/entities/);
  });

  it('a fake run starts from the seed, gets the step brief, records the project and passes on the reference', async () => {
    const base = tmp();
    let seen: string[] = [];
    let prompt = '';
    const driver = new FakeDriver(step2.reference);
    const run = driver.run.bind(driver);
    driver.run = async (req) => { seen = files(join(req.workdir, 'ugas')); prompt = req.prompt; return run(req); };
    const record = await runOne({ task: step2, driver, solution: 'reference', model: null, effort: null, skillsDir: null, workdir: join(base, 'work'), runDir: join(base, 'out', 'r', step2.task.id, '1'), runId: 'r', player, timeoutMs: 1000 });
    expect(seen).toEqual(files(step1.reference));
    expect(prompt).toBe(buildPrompt(step2.brief));
    expect(record.run.project).toEqual({ game: 'herb-garden', step: '02-sharper-thorns' });
    expect(record.grade.project).toEqual({ request: 'pass', regressions: 'pass' });
    expect(record.grade.pass).toBe(true);
    expect(validateResult(record), JSON.stringify(validateResult.errors)).toBe(true);

    // The site builds with a project record, and its run page shows both verdicts and the step's brief.
    const results = join(base, 'results');
    const dir = join(results, 'b', step2.task.id, '1');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'record.json'), stableStringify(record));
    const out = join(base, 'site');
    buildSite({ results, out, preview: true, viewer: null, tasksDir: join(fixture, 'tasks') });
    const pages = files(out).filter((f) => f.startsWith('runs/') && f.endsWith('.html'));
    expect(pages).toHaveLength(1);
    expect(readFileSync(join(out, pages[0]!), 'utf8')).toContain('request: pass, regressions: pass');
    const taskPages = files(out).filter((f) => f.startsWith('tasks/') && f.endsWith('.html')).map((f) => readFileSync(join(out, f), 'utf8')).join('');
    expect(taskPages).toContain('Each prick should now take 10 health');
  });

  it('a regression fails the run even when the request passes', () => {
    // Step 2's reference with the pricked tag gone breaks T02, a base scenario.
    const dir = tmp();
    cpSync(step2.reference, dir, { recursive: true });
    const p = join(dir, 'garden/entities/effect_thorns.yaml');
    writeFileSync(p, readFileSync(p, 'utf8').replace(/grantedTags:\n {2}- State\.Debuff\.Pricked\n/, ''));
    const record = gradeSolution({ task: step2, solutionRoot: dir, solution: 'regressed', player });
    expect(record.grade.project).toEqual({ request: 'pass', regressions: 'fail' });
    expect(record.grade.pass).toBe(false);
    expect(record.grade.scenarios.map((s) => `${s.set}:${s.scenario}:${s.pass}`)).toEqual(['regression:T02-pricked-tag:false', 'request:H02-herb-mid-sharper-thorns:true', 'request:T01-thorns:true']);
  });

  it('a failed measure fails its scenario and names the value and range', () => {
    const record = gradeSolution({ task: step2, solutionRoot: step1.reference, solution: 'seed', player });
    expect(record.grade.project).toEqual({ request: 'fail', regressions: 'pass' });
    expect(record.grade.stages.behaviour.failures).toContain('T01-thorns: measure 2: Health at 5 is 60, not within [45, 55]');
    expect(record.grade.stages.behaviour.failures).toContain('H02-herb-mid-sharper-thorns: measure 1: time for Health to reach <= 40: never reached, wanted within [8.5, 9.5]');
    const t01 = record.grade.scenarios.find((s) => s.scenario === 'T01-thorns')!;
    expect(t01.checks.at(-1)).toMatchObject({ index: 2, check: 'measure', pass: false, observed: 60 });
    // The runtime never sees a measure.
    expect(JSON.stringify((t01.replay as { scenario: unknown }).scenario)).not.toContain('measure');
    expect(validateResult(record), JSON.stringify(validateResult.errors)).toBe(true);
  });

  it('a scenario with measures fails when the player gives no trace', () => {
    const noTrace = { ...player, play: (...a: Parameters<typeof player.play>) => ({ ...player.play(...a), trace: undefined }) };
    const record = gradeSolution({ task: step2, solutionRoot: step2.reference, solution: 'reference', player: noTrace });
    expect(record.grade.pass).toBe(false);
    expect(record.grade.stages.behaviour.failures).toContain('T01-thorns: the player gave no trace, so its 1 measure(s) cannot be taken');
  });

  it('grading twice gives identical grade bytes', () => {
    const a = gradeSolution({ task: step2, solutionRoot: step2.reference, solution: 'reference', player });
    const b = gradeSolution({ task: step2, solutionRoot: step2.reference, solution: 'reference', player });
    expect(stableStringify(a.grade)).toBe(stableStringify(b.grade));
  });
});

describe('measures', () => {
  const single: RunTrace = {
    scenario: 's', initial: { current: { Health: 100 } },
    events: [
      { at: 1, event: 'executed', effect: 'GE_A', state: { current: { Health: 90 } } },
      { at: 2, event: 'executed', effect: 'GE_A', state: { current: { Health: 80 } } },
      { at: 2, event: 'activated', ability: 'GA_B', state: { current: { Health: 80 } } },
    ],
  };
  const multi: RunTrace = {
    scenario: 'm', initial_states: { a: { current: { Health: 10 } }, b: { current: { Health: 50 } } },
    events: [
      { at: 1, event: 'applied', effect: 'GE_A', controller: 'a', states: { a: { current: { Health: 20 } }, b: { current: { Health: 50 } } } },
      { at: 3, event: 'applied', effect: 'GE_A', controller: 'b', states: { a: { current: { Health: 20 } }, b: { current: { Health: 40 } } } },
    ],
  };
  const m = (x: Partial<Measure> & Pick<Measure, 'measure' | 'between'>) => x as Measure;

  it('value: the state after the last event at or before the time', () => {
    expect(measure(m({ measure: 'value', attribute: 'Health', at: 0.5, between: [100, 100] }), single)).toEqual({ observed: 100, message: null });
    expect(measure(m({ measure: 'value', attribute: 'Health', at: 2, between: [0, 50] }), single)).toEqual({ observed: 80, message: 'Health at 2 is 80, not within [0, 50]' });
    expect(measure(m({ measure: 'value', controller: 'b', attribute: 'Health', at: 5, between: [40, 40] }), multi).observed).toBe(40);
    expect(measure(m({ measure: 'value', attribute: 'Health', at: 5, between: [40, 40] }), multi).message).toMatch(/several controllers/);
  });

  it('time_until: down by default, up on request, from a start time, failing when never reached', () => {
    expect(measure(m({ measure: 'time_until', attribute: 'Health', reaches: 85, between: [2, 2] }), single).observed).toBe(2);
    expect(measure(m({ measure: 'time_until', attribute: 'Health', reaches: 100, from: 1.5, between: [0, 9] }), single).observed).toBe(1.5);
    expect(measure(m({ measure: 'time_until', controller: 'a', attribute: 'Health', reaches: 15, direction: 'up', between: [1, 1] }), multi).observed).toBe(1);
    expect(measure(m({ measure: 'time_until', attribute: 'Health', reaches: 0, between: [0, 9] }), single)).toEqual({ observed: null, message: 'time for Health to reach <= 0: never reached, wanted within [0, 9]' });
  });

  it('count: matching trace events, by controller in a multi-controller trace', () => {
    expect(measure(m({ measure: 'count', effect: 'GE_A', event: 'executed', between: [2, 2] }), single).observed).toBe(2);
    expect(measure(m({ measure: 'count', event: 'activated', ability: 'GA_B', between: [0, 0] }), single)).toEqual({ observed: 1, message: 'count of activated GA_B events is 1, not within [0, 0]' });
    expect(measure(m({ measure: 'count', controller: 'b', event: 'applied', effect: 'GE_A', between: [1, 1] }), multi).observed).toBe(1);
  });

  it('fails a measure naming a controller the scenario does not have', () => {
    expect(measure(m({ measure: 'count', controller: 'c', event: 'applied', between: [0, 0] }), multi).message).toMatch(/no controller "c" in the scenario/);
    expect(measure(m({ measure: 'value', controller: 'GC_Typo', attribute: 'Health', at: 0, between: [100, 100] }), single, 'GC_Gardener').message).toMatch(/no controller "GC_Typo".*one controller \(GC_Gardener\)/);
    expect(measure(m({ measure: 'value', controller: 'GC_Gardener', attribute: 'Health', at: 0, between: [100, 100] }), single, 'GC_Gardener').message).toBeNull();
  });

  it('refuses malformed entries and measures before a runtime check', () => {
    expect(measureProblem({ measure: 'average', between: [0, 1] })).toMatch(/unknown measure/);
    expect(measureProblem({ measure: 'count', between: [0, 1] })).toMatch(/missing "event"/);
    expect(measureProblem({ measure: 'count', effect: 'GE_A', between: [0, 1] })).toMatch(/missing "event"/);
    expect(measureProblem({ measure: 'count', event: 'exploded', between: [0, 1] })).toMatch(/unknown event/);
    expect(measureProblem({ measure: 'value', attribute: 'Health', between: [0, 1] })).toMatch(/missing "at"/);
    expect(measureProblem({ measure: 'value', attribute: 'Health', at: 1, between: [0, 1], extra: 1 })).toMatch(/unknown field/);
    expect(splitExpect([{ measure: 'count', event: 'applied', between: [0, 1] }, { check: 'state' }])).toBeNull();
    expect(splitExpect([{ check: 'state' }])).toEqual({ checks: [{ check: 'state' }], measures: [] });
  });
});

/**
 * The proof every game must give, per step: its reference and every alternative pass all its
 * scenarios; its seed fails at least one request scenario; the base passes the base scenarios.
 * Run on the repository's games (none yet is fine) and on the fixture game.
 */
function proveGames(label: string, games: LoadedGame[]): void {
  describe(`project proofs: ${label}`, () => {
    it('loads', () => expect(Array.isArray(games)).toBe(true));
    for (const game of games) {
      it(`${game.game.id}: base passes the base scenarios`, () => {
        const task: LoadedTask = {
          dir: game.dir, brief: '', reference: game.base, breaks: [], scenarios: game.scenarios.map((s) => ({ file: s.file, scenario: s.scenario as LoadedTask['scenarios'][number]['scenario'] })),
          task: { id: game.game.id, title: game.game.title, difficulty: 'easy', pack: game.game.pack, spec: game.game.spec ?? [], entities: game.game.entities ?? [], ...(game.game.calculations ? { calculations: game.game.calculations } : {}) },
        };
        const record = gradeSolution({ task, solutionRoot: game.base, solution: 'base', player });
        expect(record.grade.stages.behaviour.failures).toEqual([]);
        expect(record.grade.pass).toBe(true);
      });
      for (const step of game.steps) {
        const t = stepTask(game, step.id);
        for (const [solution, solutionRoot] of [['reference', step.reference], ...step.alternatives.map((a) => [`alternatives/${a.id}`, a.root])] as const) {
          it(`${game.game.id} ${step.id}: ${solution} passes every request and regression scenario`, () => {
            const record = gradeSolution({ task: t, solutionRoot, solution, player });
            expect(record.grade.stages.behaviour.failures).toEqual([]);
            expect(record.grade.project).toEqual({ request: 'pass', regressions: 'pass' });
            expect(record.grade.pass).toBe(true);
          });
        }
        it(`${game.game.id} ${step.id}: the seed fails at least one request scenario`, () => {
          // Required entities are left out so a seed that lacks a new entity still plays the scenarios.
          const loose: LoadedTask = { ...t, task: { ...t.task, entities: [] } };
          const record = gradeSolution({ task: loose, solutionRoot: t.project!.seed, solution: 'seed', player });
          expect(record.grade.stages.behaviour.status).not.toBe('not_run');
          expect(record.grade.scenarios.filter((s) => s.set === 'request' && !s.pass).length).toBeGreaterThan(0);
        });
      }
    }
  });
}

const repoGames = join(root, 'games');
proveGames('games/', existsSync(repoGames) ? listGames(repoGames) : []);
proveGames('fixture', listGames(join(fixture, 'games')));
