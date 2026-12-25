import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TIMELINE_FILE } from '../../src/timeline.ts';
import { tmp } from './helpers.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const timeline = (...args: string[]) => spawnSync(process.execPath, ['src/runner/timeline-cli.ts', ...args], { cwd: root, encoding: 'utf8', timeout: 20_000 });

const at = (ms: number) => new Date(Date.UTC(2030, 0, 1, 0, 0, 0, ms)).toISOString();
const transcript = [
  { type: 'system', subtype: 'init', cwd: '/srv/work', model: 'm', apiKeySource: 'none', written_at: at(0) },
  { type: 'result', subtype: 'success', num_turns: 1, written_at: at(1000), result: 'done' },
].map((l) => JSON.stringify(l)).join('\n');

/** A run directory under `<results>/b/fireball/<n>/` with a transcript and a record naming `driver`. */
function run(results: string, n: number, driver: string | null): string {
  const dir = join(results, 'b', 'fireball', String(n));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'record.json'), JSON.stringify({ run: { driver: driver === null ? null : { name: driver, version: '1' } } }));
  writeFileSync(join(dir, 'transcript.jsonl'), transcript);
  return dir;
}

describe('bench:timeline', () => {
  it('skips a run whose driver derives no timeline, as the runner does, and still writes the others', () => {
    const results = tmp();
    const codex = run(results, 1, 'codex');
    const claude = run(results, 2, 'claude-code');
    const r = timeline('--results', results);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`${codex}: driver codex derives no timeline, skipped`);
    expect(existsSync(join(codex, TIMELINE_FILE))).toBe(false);
    expect(existsSync(join(claude, TIMELINE_FILE))).toBe(true);
    expect(r.stdout).toContain('1 of 2 timelines written');
  }, 30_000);

  it('skips a codex run named directly, even with --force', () => {
    const codex = run(tmp(), 1, 'codex');
    const r = timeline(codex, '--force');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('derives no timeline, skipped');
    expect(existsSync(join(codex, TIMELINE_FILE))).toBe(false);
  }, 30_000);

  it('does not block on a FIFO in place of record.json: the driver is unknown and the timeline is written', () => {
    const dir = run(tmp(), 1, 'codex');
    rmSync(join(dir, 'record.json'));
    execFileSync('mkfifo', [join(dir, 'record.json')]);
    const started = Date.now();
    const r = timeline(dir);
    expect(r.error, 'the command blocked on the FIFO and was killed').toBeUndefined();
    expect(r.status, r.stderr).toBe(0);
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(existsSync(join(dir, TIMELINE_FILE))).toBe(true);
  }, 30_000);
});
