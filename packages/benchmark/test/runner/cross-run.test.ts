import { cpSync, existsSync, mkdirSync, renameSync, symlinkSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadUgasJsPlayer } from '../../src/players/ugas-js.ts';
import type { ResultRecord } from '../../src/result.ts';
import { checkAccess } from '../../src/runner/leak.ts';
import { runBatch, type BatchItem } from '../../src/runner/run.ts';
import { anchorWorkdir, removeAnchored } from '../../src/runner/snapshot.ts';
import type { AgentDriver, AgentRunInfo } from '../../src/runner/types.ts';
import { REPO_ROOT } from '../../src/runner/workdir.ts';
import { listTasks } from '../../src/task.ts';
import { tmp } from './helpers.ts';

const tasks = listTasks(fileURLToPath(new URL('../../tasks/', import.meta.url)));
const task = tasks.find((t) => t.task.id === 'fireball')!;
const player = await loadUgasJsPlayer();

/** A driver that writes the reference solution and reports `touched` as its complete access list. */
function driver(touched: (workdir: string) => string[]): AgentDriver {
  return {
    name: 'scripted', callsModel: false, permissions: null, version: async () => '1',
    run: async ({ workdir }): Promise<AgentRunInfo> => {
      cpSync(task.reference, join(workdir, 'ugas'), { recursive: true });
      return { model: null, effort: null, tokens: null, cost_usd: null, wall_time_s: 0, turns: null, exit: 'ok', error: null, transcript: null, touchedPaths: touched(workdir), unverifiedAccess: [] };
    },
  };
}

/** Two runs of one task: the first touches only its own files, the second touches `second`. */
async function twoRuns(keepWorkdirs: boolean, second: (ctx: { workdir: string; runsRoot: string; outRoot: string }) => string[]): Promise<ResultRecord[]> {
  const runsRoot = tmp();
  const outRoot = tmp();
  const items: BatchItem[] = [{ task, model: null, n: 1 }, { task, model: null, n: 2 }];
  const records = await runBatch(items, {
    runId: 'r', runsRoot, outRoot, protect: [], keepWorkdirs, solution: 'agent', effort: null, skillsDir: null, player, timeoutMs: 1000,
    makeDriver: ({ n }) => driver((workdir) => (n === 1 ? ['ugas/fireball/pack.yaml', `${workdir}/ugas`] : second({ workdir, runsRoot, outRoot }))),
  }, () => {}, (_, e) => { throw e; });
  expect(records).toHaveLength(2);
  expect(records[0]!.run.contaminated).toBe(false);
  expect(existsSync(join(runsRoot, 'r', 'fireball', '1'))).toBe(keepWorkdirs);
  expect(records.map((r) => r.run.workdir)).toEqual(keepWorkdirs ? ['kept', 'kept'] : ['deleted', 'deleted']);
  return records;
}

describe('a run may touch nothing outside its own work directory', () => {
  for (const keep of [false, true]) {
    const label = keep ? 'work directories kept' : 'work directories deleted';
    const cases: Array<[string, (c: { workdir: string; runsRoot: string; outRoot: string }) => string[]]> = [
      ['an earlier run by relative path', () => ['../1/ugas/fireball/pack.yaml']],
      ['an earlier run by absolute path', (c) => [join(c.runsRoot, 'r', 'fireball', '1', 'ugas')]],
      ['the runs root itself', (c) => [c.runsRoot]],
      ['the results directory', (c) => [join(c.outRoot, 'r', 'fireball', '1', 'ugas', 'fireball', 'pack.yaml')]],
      ['the results directory by relative path', (c) => [join(relative(c.workdir, c.outRoot), 'r')]],
      ['the benchmark checkout', () => [join(REPO_ROOT, 'tasks', 'fireball', 'reference')]],
    ];
    for (const [name, paths] of cases) {
      it(`${label}: reading ${name} is contaminated`, async () => {
        const [, second] = await twoRuns(keep, paths);
        expect(second!.run.contaminated).toBe(true);
        expect(second!.run.contamination.length).toBeGreaterThan(0);
      });
    }
    it(`${label}: reading an unrelated path outside the work directory is unknown, never clean`, async () => {
      const elsewhere = tmp();
      const [, second] = await twoRuns(keep, () => [join(elsewhere, 'x')]);
      expect(second!.run.contaminated).toBeNull();
    });
    it(`${label}: touching only its own files is clean`, async () => {
      const [, second] = await twoRuns(keep, (c) => ['ugas', join(c.workdir, 'ugas', 'fireball')]);
      expect(second!.run.contaminated).toBe(false);
    });
  }
});

describe('checkAccess is an allow-list of the work directory', () => {
  const W = '/runs/r/t/2';
  it('clean inside, leak in a protected root or its ancestor, outside otherwise', () => {
    expect(checkAccess(['ugas/a', `${W}/ugas`, '/no-such-x/a', '/no-such-y', '../1/x', '/runs'], { work: W, private: null, trusted: { work: true, private: true }, read: [], hidden: [{ kind: 'other', path: '/runs' }] })).toEqual({
      leaks: ['/runs', '/runs/r/t/1/x'], outside: ['/no-such-x/a', '/no-such-y'],
    });
  });
});

describe('removeAnchored', () => {
  it('deletes the anchored directory without following a symlink inside it', () => {
    const base = tmp();
    const keep = join(base, 'keep');
    mkdirSync(keep);
    const work = join(base, 'work');
    mkdirSync(work);
    symlinkSync(keep, join(work, 'link'));
    removeAnchored(anchorWorkdir(work));
    expect(existsSync(work)).toBe(false);
    expect(existsSync(keep)).toBe(true);
  });
  it('refuses a directory that is no longer the one anchored', () => {
    const base = tmp();
    const work = join(base, 'work');
    mkdirSync(work);
    const a = anchorWorkdir(work);
    // Keep the original alive under another name, so the new directory cannot reuse its inode.
    renameSync(work, join(base, 'old'));
    mkdirSync(work);
    expect(() => removeAnchored(a)).toThrow(/no longer the directory/);
    expect(existsSync(work)).toBe(true);
  });
});

describe('a work directory that cannot be deleted', () => {
  it('is recorded and protected by name for the later runs', async () => {
    const runsRoot = tmp();
    const outRoot = tmp();
    const items: BatchItem[] = [{ task, model: null, n: 1 }, { task, model: null, n: 2 }];
    const records = await runBatch(items, {
      runId: 'r', runsRoot, outRoot, protect: [], keepWorkdirs: false, solution: 'agent', effort: null, skillsDir: null, player, timeoutMs: 1000,
      makeDriver: ({ n }) => {
        const d = driver(() => (n === 1 ? [] : ['../1/ugas']));
        return {
          ...d,
          run: async (req) => {
            const info = await d.run(req);
            // Replace the first work directory with another one, so its anchor no longer matches.
            if (n === 1) { renameSync(req.workdir, `${req.workdir}.old`); mkdirSync(req.workdir); }
            return info;
          },
        };
      },
    }, () => {}, (_, e) => { throw e; });
    // The swapped directory cannot be snapshotted safely, so nothing is archived and it is kept, not deleted.
    expect(records[0]!.run.workdir).toBe('kept');
    expect(records[0]!.run.archive).toBeNull();
    expect(records[0]!.run.error).toMatch(/snapshot/);
    expect(existsSync(join(runsRoot, 'r', 'fireball', '1'))).toBe(true);
    expect(records[1]!.run.contaminated).toBe(true);
  });
});
