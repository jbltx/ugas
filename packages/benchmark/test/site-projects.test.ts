// Project runs in the report: a section per game, steps in the game's order, kept out of the leaderboard
// and the task table. And a batch assembled by hand from two runs publishes as one batch.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { leaderboardFragment, reportOf } from '../src/site/index.ts';
import { siteData, type RunSummary } from '../src/site/model.ts';
import { indexPage } from '../src/site/render.ts';
import { sampleRuns } from '../src/site/sample.ts';
import { publishBatches } from '../src/site/publish.ts';

type Set = 'pass' | 'fail' | 'not_run';
function step(base: RunSummary, game: string, stepName: string, n: number, request: Set, regressions: Set): RunSummary {
  const task = `${game}-${stepName}`;
  const rel = `${base.rel.split('/')[0]}-p/${task}/${n}`;
  const pass = request === 'pass' && regressions === 'pass';
  return { ...base, rel, slug: rel.replaceAll('/', '-'), task, outcome: pass ? 'pass' : 'fail', graded: pass ? 'pass' : 'fail', project: { game, step: stepName, request, regressions } };
}

function runs(): RunSummary[] {
  const [small, , , , large] = sampleRuns();
  return [
    ...sampleRuns(),
    // Listed out of order: the game's order puts 01 first.
    step(small!, 'g', '02-two', 1, 'pass', 'fail'),
    step(small!, 'g', '01-one', 1, 'pass', 'pass'),
    step(small!, 'g', '01-one', 2, 'fail', 'pass'),
    step(large!, 'g', '01-one', 1, 'pass', 'pass'),
    step(large!, 'g', '02-two', 1, 'not_run', 'not_run'),
  ];
}
const games = new Map([['g', { title: 'A game', steps: ['01-one', '02-two'] }]]);

describe('project runs in the report', () => {
  it('keeps project runs out of the leaderboard and the task table, and reports each game', () => {
    const rs = runs();
    const plain = siteData(sampleRuns(), false);
    const data = siteData(rs, false, games);
    expect(data.leaderboard).toEqual(plain.leaderboard);
    expect(data.matrix).toEqual(plain.matrix);
    expect(data.projects).toHaveLength(1);
    const g = data.projects[0]!;
    expect(g.title).toBe('A game');
    expect(g.steps.map((s) => s.step)).toEqual(['01-one', '02-two']);
    const small = g.totals.find((r) => r.config.startsWith('sample-small'))!;
    expect(small.pass_rate).toMatchObject({ numerator: 1, denominator: 3 });
    expect(small.request).toMatchObject({ numerator: 2, denominator: 3 });
    expect(small.regressions).toMatchObject({ numerator: 2, denominator: 3 });
    const large = g.totals.find((r) => r.config.startsWith('sample-large'))!;
    expect(large.request).toMatchObject({ numerator: 1, denominator: 1 });

    const report = reportOf(data, rs);
    expect(report.kinds.project).toBe(5);
    expect(report.projects[0]!.totals[0]!.text.request).toMatch(/%/);
    const index = indexPage({ preview: false, depth: 0 }, data, new Map(rs.map((r) => [r.slug, r])), new Map(data.tasks.map((t) => [t, t])));
    expect(index).toContain('id="projects"');
    expect(index).toContain('A game');
    expect(index.indexOf('>01-one<')).toBeLessThan(index.indexOf('>02-two<'));
    const matrix = index.slice(index.indexOf('id="matrix"'), index.indexOf('id="projects"'));
    expect(matrix).not.toContain('g-01-one');
    expect(leaderboardFragment(report, { form: 'full' })).toContain('project-lines');
  });

  it('builds a report of project runs alone', () => {
    const rs = runs().filter((r) => r.project);
    const data = siteData(rs, false, games);
    const report = reportOf(data, rs);
    expect(data.leaderboard).toEqual([]);
    expect(report.text.title).toContain('change a small game');
    expect(leaderboardFragment(report, { form: 'full' })).toContain('project-lines');
    expect(leaderboardFragment(report, { form: 'compact' })).toBe('');
    const index = indexPage({ preview: false, depth: 0 }, data, new Map(rs.map((r) => [r.slug, r])), new Map(data.tasks.map((t) => [t, t])));
    expect(index).not.toContain('id="matrix"');
  });
});

describe('a batch assembled from two runs', () => {
  const made: string[] = [];
  afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
  const run = (dir: string, id: string) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'record.json'), JSON.stringify({ run: { run_id: id } })); };

  it('publishes step folders copied from two batches, with no summary.json', () => {
    const root = mkdtempSync(join(tmpdir(), 'ugas-assemble-test-'));
    made.push(root);
    for (const n of [1, 2]) { run(join(root, 'first', 'g-01-one', String(n)), 'first'); run(join(root, 'first', 'g-02-two', String(n)), 'first'); }
    writeFileSync(join(root, 'first', 'summary.json'), '{}');
    run(join(root, 'rerun', 'g-02-two', '1'), 'rerun');
    // As the README says: copy the first batch's steps, then the rerun's step in place of the old one.
    const merged = join(root, 'g-merged');
    mkdirSync(merged);
    cpSync(join(root, 'first', 'g-01-one'), join(merged, 'g-01-one'), { recursive: true });
    cpSync(join(root, 'rerun', 'g-02-two'), join(merged, 'g-02-two'), { recursive: true });
    const out = join(root, 'out');
    mkdirSync(out);
    expect(publishBatches([merged], out)[0]).toMatch(/3 runs/);
    const tar = gunzipSync(readFileSync(join(out, 'g-merged.tar.gz'))).toString('latin1');
    expect(tar).toContain('g-merged/g-02-two/1/record.json');
    expect(tar).not.toContain('g-merged/g-02-two/2');
    expect(tar).toContain('"run_id":"rerun"');
  });
});
