import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CANARY } from '../../src/canary.ts';
import { gradeSolution } from '../../src/grade.ts';
import { loadUgasJsPlayer } from '../../src/players/ugas-js.ts';
import { type ResultRecord, validateResult } from '../../src/result.ts';
import { FakeDriver } from '../../src/runner/fake.ts';
import { runOne } from '../../src/runner/run.ts';
import { seedWorkdir, stripCanary } from '../../src/runner/seed.ts';
import { loadTask, repairLine, validateTaskJson } from '../../src/task.ts';
import { fakeSkills, tmp } from './helpers.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const tasksDir = join(root, 'tasks');
const PARENT = 'boss-encounter';
const player = await loadUgasJsPlayer();

// Three variants of the parent, each in its own file.
const FAULTS: Record<string, string> = {
  'awaken-repeatable': 'boss/entities/abilities.yaml',
  'brace-lasts-5': 'boss/entities/effects_guardian.yaml',
  'cleanse-ends-doom': 'boss/entities/effects_mender.yaml',
};

function files(dir: string, prefix = ''): string[] {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((e) => {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    return e.isDirectory() ? files(dir, rel) : [rel];
  }).sort();
}

/** A tasks folder with a copy of the parent and one repair task listing `broken`. Returns the tasks folder. */
function fixture(broken: unknown, id = 'repair-x'): string {
  const dir = tmp();
  cpSync(join(tasksDir, PARENT), join(dir, PARENT), { recursive: true });
  mkdirSync(join(dir, id));
  writeFileSync(join(dir, id, 'task.json'), JSON.stringify({ id, title: 't', difficulty: 'hard', repair: { of: PARENT, broken } }));
  writeFileSync(join(dir, id, 'brief.md'), 'Fix it.\n');
  return dir;
}

const failingChecks = (r: ResultRecord): Set<string> =>
  new Set(r.grade.scenarios.flatMap((s) => s.checks.flatMap((c, i) => (c.pass ? [] : [`${s.scenario}#${i}`]))));

describe.each([
  ['two', ['awaken-repeatable', 'brace-lasts-5']],
  ['three', Object.keys(FAULTS)],
])('a %s-fault repair task', (_, ids) => {
  const dir = fixture(ids);
  const task = loadTask(join(dir, 'repair-x'));
  const parent = loadTask(join(dir, PARENT));

  it('loads with the parent reference as its base and one file per fault', () => {
    expect(task.repair).toMatchObject({ of: PARENT, broken: ids, seed: parent.reference });
    expect(task.repair!.faults!.map((f) => [f.broken, f.file])).toEqual(ids.map((id) => [id, FAULTS[id]]));
    expect(repairLine(task)).toBe(`repair-x: repair of ${PARENT}, seeded from ${ids.map((id) => `broken/${id}`).join(' + ')}`);
  });

  it('seeds the reference with exactly the listed files changed, no canary line and no break.json', () => {
    const workdir = tmp();
    const written = seedWorkdir(task, workdir);
    const ugas = join(workdir, 'ugas');
    expect(files(ugas)).toEqual(written);
    expect(written).toEqual(files(parent.reference));
    const byFile = new Map(ids.map((id) => [FAULTS[id], id]));
    for (const f of written) {
      const text = readFileSync(join(ugas, f), 'utf8');
      expect(text, f).not.toContain(CANARY);
      const id = byFile.get(f);
      const from = id === undefined ? parent.reference : join(dir, PARENT, 'broken', id);
      expect(text, f).toBe(stripCanary(readFileSync(join(from, f), 'utf8')));
      if (id !== undefined) expect(text, f).not.toBe(stripCanary(readFileSync(join(parent.reference, f), 'utf8')));
    }
    expect(existsSync(join(ugas, 'break.json'))).toBe(false);
  });

  it("fails at the behaviour stage only, with failures from each fault, and the parent's reference passes", () => {
    const workdir = tmp();
    seedWorkdir(task, workdir);
    const record = gradeSolution({ task, solutionRoot: join(workdir, 'ugas'), solution: 'seed', player });
    const { files: f, schema, references, entities, behaviour } = record.grade.stages;
    expect([f.status, schema.status, references.status, entities.status, behaviour.status]).toEqual(['pass', 'pass', 'pass', 'pass', 'fail']);
    const failing = failingChecks(record);
    for (const id of ids) {
      const own = failingChecks(gradeSolution({ task: parent, solutionRoot: join(dir, PARENT, 'broken', id), solution: `broken/${id}`, player }));
      expect(own.size, id).toBeGreaterThan(0);
      expect([...own].some((c) => failing.has(c)), id).toBe(true);
    }
    expect(gradeSolution({ task, solutionRoot: parent.reference, solution: 'reference', player }).grade.pass).toBe(true);
  });

  it('records the list on a fake run, and the record validates', async () => {
    const base = tmp();
    const record = await runOne({ task, driver: new FakeDriver(parent.reference), solution: 'reference', model: null, effort: null, skillsDir: fakeSkills(), workdir: join(base, 'work'), runDir: join(base, 'out', 'r', 'repair-x', '1'), runId: 'r', player, timeoutMs: 1000 });
    expect(record.run.repair).toEqual({ of: PARENT, broken: ids });
    expect(record.grade.pass).toBe(true);
    expect(validateResult(record), JSON.stringify(validateResult.errors)).toBe(true);
  });
});

describe('a single-id repair task is unchanged', () => {
  it('seeds the variant pack as it is and records a string', async () => {
    const dir = fixture('brace-lasts-5');
    const task = loadTask(join(dir, 'repair-x'));
    const variant = join(dir, PARENT, 'broken', 'brace-lasts-5');
    expect(task.repair).toEqual({ of: PARENT, broken: 'brace-lasts-5', seed: variant });
    const workdir = tmp();
    const written = seedWorkdir(task, workdir);
    expect(written).toEqual(files(variant).filter((f) => f !== 'break.json'));
    for (const f of written) expect(readFileSync(join(workdir, 'ugas', f), 'utf8')).toBe(stripCanary(readFileSync(join(variant, f), 'utf8')));
    const base = tmp();
    const record = await runOne({ task, driver: new FakeDriver(variant), solution: 'broken/brace-lasts-5', model: null, effort: null, skillsDir: fakeSkills(), workdir: join(base, 'work'), runDir: join(base, 'out', 'r', 'repair-x', '1'), runId: 'r', player, timeoutMs: 1000 });
    expect(record.run.repair).toEqual({ of: PARENT, broken: 'brace-lasts-5' });
    expect(validateResult(record)).toBe(true);
    // The record schema takes a list of two or more distinct ids, not one.
    const withBroken = (broken: unknown) => validateResult({ ...record, run: { ...record.run, repair: { of: PARENT, broken } } });
    expect(withBroken(['a', 'b'])).toBe(true);
    expect(withBroken(['a'])).toBe(false);
    expect(withBroken(['a', 'a'])).toBe(false);
  });
});

describe('multi-fault refusals', () => {
  const load = (broken: unknown, edit?: (dir: string) => void) => {
    const dir = fixture(broken);
    edit?.(dir);
    return () => loadTask(join(dir, 'repair-x'));
  };

  it('refuses a list of fewer than two', () => {
    expect(load(['awaken-repeatable'])).toThrow(/does not match its schema/);
    expect(load([])).toThrow(/does not match its schema/);
  });

  it('refuses an unknown variant', () => {
    expect(load(['awaken-repeatable', 'no-such-break'])).toThrow(/has no broken variant "no-such-break"/);
  });

  it('refuses a variant listed twice', () => {
    expect(load(['awaken-repeatable', 'brace-lasts-5', 'awaken-repeatable'])).toThrow(/lists broken variant "awaken-repeatable" more than once/);
  });

  it('refuses two variants that change the same file', () => {
    expect(load(['cleave-cooldown-2', 'doom-no-cue'])).toThrow(/"cleave-cooldown-2" and "doom-no-cue" of "boss-encounter" both change boss\/entities\/effects_boss.yaml/);
  });

  it('refuses a variant that differs in more or fewer than one file', () => {
    const v = (dir: string, id: string) => join(dir, PARENT, 'broken', id);
    expect(load(['awaken-repeatable', 'brace-lasts-5'], (dir) => {
      cpSync(join(v(dir, 'cleanse-ends-doom'), 'boss/entities/effects_mender.yaml'), join(v(dir, 'brace-lasts-5'), 'boss/entities/effects_mender.yaml'));
    })).toThrow(/"brace-lasts-5" of "boss-encounter" differs from the reference in 2 files .*not exactly one/);
    expect(load(['awaken-repeatable', 'brace-lasts-5'], (dir) => {
      cpSync(join(dir, PARENT, 'reference', 'boss/entities/abilities.yaml'), join(v(dir, 'awaken-repeatable'), 'boss/entities/abilities.yaml'));
    })).toThrow(/"awaken-repeatable" of "boss-encounter" differs from the reference in 0 files \(none\)/);
  });

  it('lays an added file over the reference, and takes a removed one out', () => {
    const dir = fixture(['awaken-repeatable', 'brace-lasts-5']);
    writeFileSync(join(dir, PARENT, 'broken', 'awaken-repeatable', 'boss/entities/abilities.yaml'), readFileSync(join(dir, PARENT, 'reference', 'boss/entities/abilities.yaml')));
    writeFileSync(join(dir, PARENT, 'broken', 'awaken-repeatable', 'boss/entities/extra.yaml'), `# ${CANARY}\nx: 1\n`);
    const task = loadTask(join(dir, 'repair-x'));
    expect(task.repair!.faults!.map((f) => f.file)).toEqual(['boss/entities/extra.yaml', 'boss/entities/effects_guardian.yaml']);
    const workdir = tmp();
    const written = seedWorkdir(task, workdir);
    expect(written).toContain('boss/entities/extra.yaml');
    expect(readFileSync(join(workdir, 'ugas', 'boss/entities/extra.yaml'), 'utf8')).toBe('x: 1\n');
    const removed = fixture(['awaken-repeatable', 'brace-lasts-5']);
    const v = join(removed, PARENT, 'broken', 'awaken-repeatable', 'boss/entities');
    writeFileSync(join(v, 'abilities.yaml'), readFileSync(join(removed, PARENT, 'reference', 'boss/entities/abilities.yaml')));
    rmSync(join(v, 'effects_mender.yaml'));
    const w2 = tmp();
    expect(seedWorkdir(loadTask(join(removed, 'repair-x')), w2)).not.toContain('boss/entities/effects_mender.yaml');
    expect(existsSync(join(w2, 'ugas', 'boss/entities/effects_mender.yaml'))).toBe(false);
  });

  it('the task schema takes a string or a list of two or more', () => {
    const t = (broken: unknown) => validateTaskJson({ id: 'r', title: 't', difficulty: 'easy', repair: { of: 'p', broken } });
    expect(t('a')).toBe(true);
    expect(t(['a', 'b'])).toBe(true);
    expect(t(['a'])).toBe(false);
    expect(t(['A', 'b'])).toBe(false);
  });
});

describe('dry run and preflight', () => {
  // Both print repairLine for every repair task; the CLI reads only the repository's tasks folder, so the line is checked directly above.
  it('the existing single-id line is unchanged', () => {
    // Harmless if it failed: --dry-run with the fake driver starts nothing and calls no model.
    const id = 'repair-boss-encounter-roar-ends-enrage';
    const r = spawnSync(process.execPath, ['src/runner/cli.ts', 'run', '--driver', 'fake', '--solution', 'reference', '--task', id, '--out', tmp(), '--dry-run'], { cwd: root, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(new RegExp(`repair task ${id}: repair of boss-encounter, seeded from broken/[a-z0-9-]+\\n`));
  });
});
