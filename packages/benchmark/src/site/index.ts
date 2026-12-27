// The results site as a library, for a page that shows the benchmark's results inside its own site.
// The command line (`pnpm bench:site`, cli.ts) is one caller; the project's website is another.
//
//   import { buildReport, leaderboardFragment } from '.../src/site/index.ts';
//   const { report } = buildReport({ results, out, preview: false, viewer: null, allowEmpty: true, layout });
//   leaderboardFragment(report, { form: 'compact', limit: 4 });
//
// - `buildReport` reads a results folder (published `<batch>.tar.gz` archives and plain batch folders),
//   applies the publishing gate, writes the report's pages through `layout` and returns the report.
//   `loadReport` gives the same report and refusals and writes nothing.
// - A `Report` holds each leaderboard value as text beside its raw number, and the words that go with
//   them (`report.text`). A host shows them as they are: it formats nothing and computes nothing.
// - A `Layout` is the frame each page is set in. `PLAIN_LAYOUT` is the standalone site's own.
// - `leaderboardFragment` is the leaderboard as HTML: the full table of the report's index, or a
//   compact one of a few configurations.
import { boardHtml, compactBoardHtml, type FragmentPlace } from './render.ts';
import type { Report } from './report.ts';

export { buildReport, buildSite, loadReport, parseArchivesUrl, SiteError, type BuildOptions, type Built } from './build.ts';
export { CONTENT_POLICY, CONTENT_STYLE, DESCRIPTION, PLAIN_LAYOUT, PREVIEW_BANNER, STYLE, type FragmentPlace, type Layout, type PageShell } from './render.ts';
export { COLUMNS, configView, fmtByTask, fmtCost, fmtNum, fmtPassed, fmtPercent, fmtTime, introText, leaderboardEntries, PROJECT_RATES_RULE, PROJECTS_RULE, projectReports, type ProjectEntry, type ProjectReport, LOADS_NOTHING, NOT_AVAILABLE, reportOf, type ConfigView, type LeaderboardEntry, type Report, type ReportText, type TaskKinds } from './report.ts';
export type { GameInfo, LeaderRow, ProjectGame, ProjectRow, SiteData } from './model.ts';
export { sampleReport, sampleRuns } from './sample.ts';

/**
 * The colour variables a host page must define on (or above) the element of class `bench` when its
 * layout has `palette: 'host'`. The report's style sheet reads them and sets none of them.
 */
export const HOST_COLOURS = ['--bg', '--surface', '--sunken', '--lane', '--ink', '--muted', '--line', '--accent', '--series', '--series-ink', '--pass', '--pass-bg', '--fail', '--fail-bg', '--hold', '--hold-bg', '--unsup', '--unsup-bg', '--cat-write', '--cat-run', '--cat-read', '--cat-learn', '--cat-learn-ink', '--cat-other', '--code-value'] as const;

/**
 * How the leaderboard is shown outside the report's index.
 * - `full`: every configuration, as the index shows them (one square a run, each a link into the report).
 *   `base` leads from the host page to the report's folder. The result is one `<div class="bench">`; the
 *   page must load the report's style sheet.
 * - `compact`: at most `limit` configurations in six columns, with no link. The result is one
 *   `<div class="bench-compact">` the host styles itself.
 * Both are empty text when no result is published.
 */
export type FragmentOptions = ({ form: 'full' } & FragmentPlace) | { form: 'compact'; limit?: number };

export function leaderboardFragment(report: Report, opts: FragmentOptions): string {
  if (opts.form === 'compact') {
    if (report.leaderboard.length === 0) return ''; return compactBoardHtml(report, opts.limit);
  }
  if (report.leaderboard.length === 0 && report.projects.length === 0) return '';
  return `<div class="bench">\n${boardHtml(report, opts)}\n</div>`;
}
