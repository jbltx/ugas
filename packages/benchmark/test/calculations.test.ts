import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { CALCULATIONS, calculationsFor } from '../src/calculations.ts';
import { gradeSolution } from '../src/grade.ts';
import type { ScenarioPlayer } from '../src/player.ts';
import { FixtureError, loadTask } from '../src/task.ts';

const STUN = fileURLToPath(new URL('../tasks/stun-immunity/', import.meta.url));

function sides(source: Record<string, number>, target: Record<string, number>) {
  const side = (values: Record<string, number>) => ({
    get: (a: string) => {
      if (!(a in values)) throw new Error(`not captured: ${a}`);
      return values[a]!;
    },
    has: (a: string) => a in values,
  });
  return [side(source), side(target)] as const;
}

function absorb(power: number, shield: number) {
  const [s, t] = sides({ Power: power }, { Shield: shield });
  const rng = { nextFloat: () => 0, nextInt: (min: number) => min };
  return CALCULATIONS.ExecCalc_ShieldAbsorb!.execute(s, t, { rng, effect: 'GE_Hit', level: 1, at: 0 });
}

describe('ExecCalc_ShieldAbsorb', () => {
  it('captures the source Power and the target Shield at execution', () => {
    const calc = CALCULATIONS.ExecCalc_ShieldAbsorb!;
    expect(calc.sourceCaptures).toEqual([{ attribute: 'Power', captureTime: 'OnExecution' }]);
    expect(calc.targetCaptures).toEqual([{ attribute: 'Shield', captureTime: 'OnExecution' }]);
  });

  it.each([
    [30, 60, 30, 0],
    [30, 30, 30, 0],
    [40, 30, 30, 10],
    [30, 0, 0, 30],
    [30, -5, 0, 30],
    [-10, 20, 0, 0],
  ])('Power %d on Shield %d absorbs %d and takes %d Health', (power, shield, absorbed, health) => {
    expect(absorb(power, shield)).toEqual([
      { attribute: 'Shield', operation: 'Add', magnitude: -absorbed },
      { attribute: 'Health', operation: 'Add', magnitude: -health },
    ]);
  });
});

describe('calculationsFor', () => {
  it('gives undefined for a task that names none', () => {
    expect(calculationsFor(undefined)).toBeUndefined();
    expect(calculationsFor([])).toBeUndefined();
  });

  it('picks the named calculations and refuses an unknown one', () => {
    expect(Object.keys(calculationsFor(['ExecCalc_ShieldAbsorb'])!)).toEqual(['ExecCalc_ShieldAbsorb']);
    expect(() => calculationsFor(['ExecCalc_Nope'])).toThrow(/unknown calculation "ExecCalc_Nope"/);
    expect(() => calculationsFor(['toString'])).toThrow(/unknown calculation/);
  });
});

describe('task calculations', () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  function copyWith(calculations: unknown): string {
    dir = mkdtempSync(join(tmpdir(), 'ugas-calc-'));
    const root = join(dir, 'stun-immunity');
    cpSync(STUN, root, { recursive: true });
    const task = JSON.parse(readFileSync(join(root, 'task.json'), 'utf8'));
    writeFileSync(join(root, 'task.json'), JSON.stringify({ ...task, calculations }));
    return root;
  }

  it('loadTask refuses a name the benchmark does not register', () => {
    expect(() => loadTask(copyWith(['ExecCalc_Nope']))).toThrow(FixtureError);
    expect(() => loadTask(copyWith(['ExecCalc_Nope']))).toThrow(/unknown calculation "ExecCalc_Nope"/);
  });

  it('the behaviour stage hands the task calculations to the player, and none when the task names none', () => {
    const seen: (string[] | undefined)[] = [];
    const player: ScenarioPlayer = {
      info: () => ({ name: 'fake', version: '0.0.0', commit: null, dirty: null }),
      play(_dir, scenario, calculations) {
        seen.push(calculations ? Object.keys(calculations) : undefined);
        const id = (scenario as { id: string }).id;
        return { scenario: id, status: 'graded', pass: true, checks: [], states: [], replay: {} };
      },
    };
    const withCalc = loadTask(copyWith(['ExecCalc_ShieldAbsorb']));
    gradeSolution({ task: withCalc, solutionRoot: withCalc.reference, solution: 'reference', player });
    expect(seen.length).toBe(withCalc.scenarios.length);
    expect(seen.every((s) => s?.join() === 'ExecCalc_ShieldAbsorb')).toBe(true);

    seen.length = 0;
    const plain = loadTask(STUN);
    gradeSolution({ task: plain, solutionRoot: plain.reference, solution: 'reference', player });
    expect(seen.every((s) => s === undefined)).toBe(true);
  });
});
