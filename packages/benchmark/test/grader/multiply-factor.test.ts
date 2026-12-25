import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { gradeSolution } from '../../src/grade.ts';
import { loadUgasJsPlayer } from '../../src/players/ugas-js.ts';
import { listTasks } from '../../src/task.ts';

// Since draft.34 a `Multiply` magnitude is a factor: `1.5` is x1.5, where `0.5` used to mean +50%.
// The kitchen-rush brief says the dash makes MoveSpeed "50% higher", so the reference writes 1.5,
// and the old bonus form 0.5 must now play as a slower cook and fail the behaviour stage.

const made: string[] = [];
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const tasks = listTasks(fileURLToPath(new URL('../../tasks/', import.meta.url)));
const player = await loadUgasJsPlayer();
const dash = '  - attribute: MoveSpeed\n    operation: Multiply\n    magnitude:\n      type: ScalableFloat\n      value: ';

function kitchen(value: string) {
  const t = tasks.find((x) => x.task.id === 'kitchen-rush')!;
  const root = mkdtempSync(join(tmpdir(), 'ugas-multiply-'));
  made.push(root);
  cpSync(join('tasks', 'kitchen-rush', 'reference'), root, { recursive: true });
  const path = join(root, t.task.pack, 'entities', 'effects.yaml');
  const text = readFileSync(path, 'utf8');
  expect(text.includes(`${dash}1.5\n`), 'the reference dash is Multiply 1.5').toBe(true);
  writeFileSync(path, text.replace(`${dash}1.5\n`, `${dash}${value}\n`));
  return gradeSolution({ task: t, solutionRoot: root, solution: 'reference', player }).grade;
}

describe('a Multiply magnitude is a factor', () => {
  it('the reference writes 50% higher as 1.5 and passes', () => {
    const grade = kitchen('1.5');
    expect(grade.pass, JSON.stringify(grade.stages)).toBe(true);
  });

  it('the old bonus form 0.5 passes the static stages and fails the behaviour stage', () => {
    const grade = kitchen('0.5');
    const { behaviour, ...statics } = grade.stages;
    for (const [name, stage] of Object.entries(statics)) expect(stage.status, name).toBe('pass');
    expect(behaviour.status).toBe('fail');
  });
});
