import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkAccess } from '../../src/runner/leak.ts';
import { anchorHiddenRoots, checkHiddenRoots, runRoots } from '../../src/runner/roots.ts';
import { runOne } from '../../src/runner/run.ts';
import { realish } from '../../src/runner/workdir.ts';
import { loadUgasJsPlayer } from '../../src/players/ugas-js.ts';
import type { AgentDriver } from '../../src/runner/types.ts';
import { listTasks } from '../../src/task.ts';
import { tmp } from './helpers.ts';

/** An unsandboxed run's roots: a work directory and a `--protect` root holding a reference file. */
function setup() {
  const base = realish(tmp());
  const work = join(base, 'work');
  const spec = join(base, 'spec');
  for (const d of [work, spec]) mkdirSync(d);
  writeFileSync(join(spec, 'reference.yaml'), 'x');
  writeFileSync(join(work, 'a.txt'), 'x');
  const roots = runRoots({ work, private: null, setup: null, protectedRoots: [spec] });
  return { base, work, spec, roots, ref: join(spec, 'reference.yaml'), anchors: anchorHiddenRoots(roots) };
}

describe('leak evidence when a hidden root is moved after the roots were captured', () => {
  it('the protected root renamed and a link left in its place: reading the original path is still a leak', () => {
    const s = setup();
    renameSync(s.spec, join(s.base, 'moved'));
    symlinkSync(join(s.base, 'moved'), s.spec);
    expect(checkAccess([s.ref], s.roots).leaks).toEqual([s.ref]);
    expect(checkHiddenRoots(s.roots, s.anchors)).toEqual(['protected root 1']);
  });

  it('the protected root renamed with no link left: reading the original path is still a leak, and the move is recorded', () => {
    const s = setup();
    renameSync(s.spec, join(s.base, 'moved'));
    expect(checkAccess([s.ref], s.roots).leaks).toEqual([s.ref]);
    expect(checkHiddenRoots(s.roots, s.anchors)).toEqual(['protected root 1']);
  });

  it('a path lexically under the work directory that resolves into a hidden root is a leak', () => {
    const s = setup();
    symlinkSync(s.spec, join(s.work, 'link'));
    expect(checkAccess([join(s.work, 'link', 'reference.yaml'), 'link/reference.yaml'], s.roots).leaks).toEqual([s.ref]);
  });

  it('a path lexically under a hidden root that resolves into the work directory is still a leak', () => {
    const s = setup();
    renameSync(s.spec, join(s.base, 'moved'));
    symlinkSync(s.work, s.spec);
    const p = join(s.spec, 'a.txt');
    expect(checkAccess([p], s.roots)).toEqual({ leaks: [p], outside: [] });
  });

  it('ordinary cases are unchanged: own paths clean, a protected path a leak, an unrelated one unknown, untouched roots pass', () => {
    const s = setup();
    expect(checkAccess([join(s.work, 'a.txt'), 'a.txt', 'sub/../a.txt'], s.roots)).toEqual({ leaks: [], outside: [] });
    expect(checkAccess([s.ref], s.roots).leaks).toEqual([s.ref]);
    expect(checkAccess([join(s.base, 'elsewhere')], s.roots)).toEqual({ leaks: [], outside: [join(s.base, 'elsewhere')] });
    expect(checkHiddenRoots(s.roots, s.anchors)).toEqual([]);
  });

  it('names a replaced checkout by its role, never by its path', () => {
    const s = setup();
    const ck = s.roots.hidden.find((h) => h.kind === 'checkout')!;
    const anchors = s.anchors.map((a) => (a.path === ck.path ? { ...a, ino: a.ino + 1 } : a));
    expect(checkHiddenRoots(s.roots, anchors)).toEqual(['checkout']);
  });
});

const tasks = listTasks(fileURLToPath(new URL('../../tasks/', import.meta.url)));
const player = await loadUgasJsPlayer();

describe('runOne, unsandboxed, when the agent moves a protected root', () => {
  it('records the move as contamination evidence by role, with no path', async () => {
    const base = realish(tmp());
    const spec = join(base, 'spec');
    mkdirSync(spec);
    writeFileSync(join(spec, 'reference.yaml'), 'x');
    const driver: AgentDriver = {
      name: 'mover', callsModel: false, permissions: null, usesPrivateDir: false, version: async () => '1',
      run: async () => {
        renameSync(spec, join(base, 'moved'));
        return { model: null, effort: null, tokens: null, cost_usd: null, wall_time_s: 0, turns: null, exit: 'ok', error: null, transcript: null, touchedPaths: [], unverifiedAccess: [] };
      },
    };
    const record = await runOne({ task: tasks[0]!, driver, solution: 'agent', model: null, effort: null, skillsDir: null, workdir: join(base, 'w'), runDir: join(base, 'o'), runId: 'r', player, timeoutMs: 1000, protectedRoots: [spec] });
    rmSync(join(base, 'moved'), { recursive: true });
    expect(record.run.contaminated).toBe(true);
    expect(record.run.contamination).toEqual(['hidden root moved, replaced or turned into a link during the run: protected root 1']);
    expect(JSON.stringify(record.run.contamination)).not.toContain(base);
  });
});
