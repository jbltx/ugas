// A made-up report, for the tests of a page that shows the benchmark's results: no record is read and
// nothing here is a result. Two configurations of invented names over two tasks, with one failed run,
// so every column has a value to show. Typed as run summaries, so a change to them is caught here.
import { identity, siteData, type Outcome, type RunSummary } from './model.ts';
import { indexPage, type Layout } from './render.ts';
import { reportOf, type Report } from './report.ts';

const NO_TOKENS = { input: null, output: null, cache_read: null, cache_write: null };

function run(batch: string, task: string, n: number, model: string, cap: string | null, outcome: Outcome, cost: number, time: number, tokens: number): RunSummary {
  const parts = { model, agent: 'sample-agent 1.0.0', cap };
  const config = `${parts.model}, ${parts.agent}${cap === null ? '' : `, cost cap ${cap}`}`;
  const rel = `${batch}/${task}/${n}`;
  return {
    rel, slug: rel.replaceAll('/', '-'), task, config, config_id: identity([config]), config_parts: parts, repair: false,
    config_words: ['shell: none', 'protocol 2', 'spec 1.0.0', 'runtime 1.0.0'], tokens_source: 'usage', outcome, graded: outcome === 'pass' ? 'pass' : 'fail', flags: [],
    contamination_state: 'clean', scenarios: 2, checks: { passed: outcome === 'pass' ? 8 : 5, total: 8 }, behaviour_run: true,
    tokens, token_breakdown: { ...NO_TOKENS, input: tokens - 1000, output: 1000 }, cost_usd: cost, wall_time_s: time, brief_sha256: null,
    provenance: [['1.0.0'], ['@ugas/runtime', '1.0.0'], null, null, null, null],
  };
}

/** The made-up runs: `sample-small` passes three of four, `sample-large (effort low)` passes four of four at a higher cost. */
export function sampleRuns(): RunSummary[] {
  return [
    run('sample-small', 'fireball', 1, 'sample-small', '$1.50', 'pass', 0.013610069, 66.108, 319004),
    run('sample-small', 'fireball', 2, 'sample-small', '$1.50', 'fail', 0.0151, 71.42, 331870),
    run('sample-small', 'healer', 1, 'sample-small', '$1.50', 'pass', 0.0122, 58.03, 301215),
    run('sample-small', 'healer', 2, 'sample-small', '$1.50', 'pass', 0.0139, 64.9, 318001),
    run('sample-large', 'fireball', 1, 'sample-large (effort low)', '$1.50', 'pass', 0.1836914, 31.596, 158542),
    run('sample-large', 'fireball', 2, 'sample-large (effort low)', '$1.50', 'pass', 0.1911, 33.02, 160377),
    run('sample-large', 'healer', 1, 'sample-large (effort low)', '$1.50', 'pass', 0.1702, 29.4, 151209),
    run('sample-large', 'healer', 2, 'sample-large (effort low)', '$1.50', 'pass', 0.1799, 30.87, 155990),
  ];
}

/** The report of the made-up runs, and its index page set in `layout` (the plain one when absent). */
export function sampleReport(layout?: Layout): { report: Report; index: string } {
  const runs = sampleRuns();
  const data = siteData(runs, false);
  const taskSlugs = new Map(data.tasks.map((t) => [t, t]));
  return { report: reportOf(data, runs), index: indexPage({ preview: false, depth: 0, layout }, data, new Map(runs.map((r) => [r.slug, r])), taskSlugs) };
}
