// A driver says where its agent finds its configuration and skills; every runner step asks it.
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadUgasJsPlayer } from '../../src/players/ugas-js.ts';
import { decide, runRoots } from '../../src/runner/roots.ts';
import { runOne } from '../../src/runner/run.ts';
import { anchorWorkdir, takeSnapshot } from '../../src/runner/snapshot.ts';
import type { AgentDriver, AgentRunInfo } from '../../src/runner/types.ts';
import { listTasks } from '../../src/task.ts';
import { fakeSkills, tmp } from './helpers.ts';

const task = listTasks(fileURLToPath(new URL('../../tasks/', import.meta.url))).find((t) => t.task.id === 'fireball')!;
const player = await loadUgasJsPlayer();
const folders = { configDir: '.other-agent', skillsDir: '.other-agent/skills' };

const okInfo = (): AgentRunInfo => ({
  model: 'm', effort: null, tokens: null, cost_usd: null, wall_time_s: 0, turns: null, exit: 'ok', error: null,
  transcript: null, touchedPaths: [], unverifiedAccess: [],
});

function driver(act: (workdir: string) => void): AgentDriver {
  return {
    name: 'other', callsModel: false, permissions: null, folders, version: async () => '0',
    run: async ({ workdir }) => { cpSync(task.reference, join(workdir, 'ugas'), { recursive: true }); act(workdir); return okInfo(); },
  };
}

async function run(d: AgentDriver) {
  const base = tmp();
  const workdir = join(base, 'work');
  const record = await runOne({ task, driver: d, solution: 'agent', model: null, effort: null, skillsDir: fakeSkills(), workdir, runDir: join(base, 'out', '1'), runId: 'r', player, timeoutMs: 1000, keepWorkdir: true });
  return { record, workdir };
}

describe('a driver that declares its own folders', () => {
  it('gets its skills installed there and nothing under .claude', async () => {
    let seen: { skill: boolean; claude: boolean } | null = null;
    const { record } = await run(driver((w) => { seen = { skill: existsSync(join(w, '.other-agent', 'skills', 'ugas-author', 'SKILL.md')), claude: existsSync(join(w, '.claude')) }; }));
    expect(seen).toEqual({ skill: true, claude: false });
    expect(record.run.error).toBe(null);
    expect(record.grade.pass).toBe(true);
  });

  it('has a change in its folder caught as a change under .claude is', async () => {
    const { record } = await run(driver((w) => writeFileSync(join(w, '.other-agent', 'skills', 'ugas-author', 'SKILL.md'), 'changed\n')));
    expect(JSON.stringify(record.run)).toContain('.other-agent changed during the run');
  });

  it('is snapshotted from its folder', () => {
    const w = tmp();
    mkdirSync(join(w, '.other-agent'));
    writeFileSync(join(w, '.other-agent', 'x'), 'x');
    mkdirSync(join(w, '.claude'));
    const dest = tmp();
    takeSnapshot(anchorWorkdir(w), dest, { configDir: '.other-agent' });
    expect(existsSync(join(dest, '.other-agent', 'x'))).toBe(true);
    expect(existsSync(join(dest, '.claude'))).toBe(false);
  });

  it('has its folder kept read only by the leak rule, and .claude is then the run\'s own', () => {
    const roots = runRoots({ work: tmp(), private: null, setup: null, configDir: '.other-agent' });
    expect(decide(roots, join(roots.work!, '.other-agent', 'skills', 'x'), 'write')).toBe('read');
    expect(decide(roots, join(roots.work!, '.claude', 'x'), 'write')).toBe('own');
    const claude = runRoots({ work: roots.work, private: null, setup: null });
    expect(decide(claude, join(claude.work!, '.claude', 'x'), 'write')).toBe('read');
  });
});
