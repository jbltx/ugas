// HTML for the results site. Every value from a record, a timeline or an agent-written file is
// untrusted: it goes through `esc` (text and attributes), hrefs are built from slugs and step numbers
// only, and no page holds a style attribute or an inline script, so nothing a run wrote can become
// markup, a link target, a style or code. Each page also carries a content security policy that lets it
// load only the site's own style sheet and script.
import { readFileSync } from 'node:fs';
import { contaminationState, GUESSED_ROOT_KIND, type ResultRecord, type ScenarioResult } from '../result.ts';
import type { Timeline, TimelineEvent, ToolEvent } from '../timeline.ts';
import { scenarioView, shortName, fmtValue, type ScenarioView } from './behaviour.ts';
import { CATEGORY_LABEL, chartLegend, costChart, esc, fmtMs, placementLegend, placementMap, placementWords, scenarioChart, timelineStrip, yamlHtml } from './charts.ts';
import { compareStrings } from '../grader/util.ts';
import { COLUMNS, configView, DETAIL_RULE, EMPTY_HEAD, EMPTY_REST, fmtByTask, fmtCost, fmtInt, fmtNum, fmtPercent, fmtTime, introText, LOADS_NOTHING, PROJECT_RATES_RULE, reportOf, type ConfigView, type ProjectEntry, type ProjectReport, type Report } from './report.ts';
import { allowedTools, ATTEMPTED_WORDS, GUESSED_ROOT_WORDS, capText, cutPoint, failedStage, fmtCap, GRADED, GRADED_LABEL, gradedOf, groupBy, NOT_COUNTED_RULE, notCountedReasons, RUNNER_FAILURE_MEANS, UNSUPPORTED_MEANS, OUTCOME_LABEL, OUTCOMES, pairKey, PASS_RATE_RULE, shellWords, STAGES, TOKEN_TOTAL_RULE, totalTokens, tokenBreakdown, tokenSourcesNote, type Counts, type Graded, type MatrixCell, type TokenBreakdown, type Outcome, type RunEntry, type RunSummary, type SiteData } from './model.ts';

export { esc };
export const PREVIEW_BANNER = 'Preview. Not a benchmark result.';
/** Longest string from a record shown as is; the rest is cut with a visible note. */
export const MAX_TEXT = 2000;
/** Most scenarios shown on one run page; the rest is counted in a note. Presentation only. */
export const MAX_PAGE_SCENARIOS = 200;
/** Most checks shown for one scenario; failing ones come first, the rest is counted in a note. Presentation only. */
export const MAX_PAGE_CHECKS = 500;
/** Most failures shown for one grade stage; the rest is counted in a note. Presentation only. */
export const MAX_STAGE_FAILURES = 200;
/** Most scenarios drawn as a chart on one run page; later ones keep their checks table and say so. Presentation only. */
export const MAX_PAGE_CHARTS = 40;
/** Most runs drawn as squares in one leaderboard row; the rest is counted beside them. Presentation only. */
export const MAX_STRIP_RUNS = 40;
/** Most items of a record's list shown in one cell; the rest is counted. Presentation only. */
export const MAX_LIST_ITEMS = 40;

/**
 * Most cells (tasks times configurations) of the dense task by configuration table. A larger matrix is
 * shown as a sparse list, one row per task and configuration that has runs, so the index never holds the
 * cross product. 2,500 is a 50 by 50 table, far past what reads as a table.
 */
export const MAX_MATRIX_CELLS = 2_500;

/** The chart of pass rate against cost under the leaderboard, or nothing when no configuration can be drawn. */
export function costFigure(data: Pick<SiteData, 'leaderboard'>): string {
  const { svg, left_off, key } = costChart(data.leaderboard);
  if (svg === null) return '';
  const off = left_off === 0 ? '' : `<p class="note">${left_off === 1 ? '1 configuration is' : `${left_off} configurations are`} left off the chart because ${left_off === 1 ? 'it has' : 'they have'} no recorded cost or no pass rate by task.</p>\n`;
  return `<figure class="cost">${scrollBox('Chart of pass rate against cost', svg)}<ol class="cost-key">${key.map((k) => `<li>${esc(k)}</li>`).join('')}</ol><figcaption>Pass rate by task against median cost per run. Lines show the 95% interval. The numbers are in the leaderboard table above.</figcaption></figure>\n${off}`;
}

/** The pass rate by task with its interval, and the tasks that passed every repeat; empty with no counted run. */
export function passByTask(r: { task_pass_rate: number | null; pass_interval: [number, number] | null; tasks_all_repeats_passed: number; tasks_with_runs: number }): string {
  const byTask = fmtByTask(r.task_pass_rate, r.pass_interval);
  if (byTask === null) return '';
  return `<span class="sub">by task: ${byTask}</span>`
    + `<span class="sub">${r.tasks_all_repeats_passed} of ${r.tasks_with_runs} ${r.tasks_with_runs === 1 ? 'task' : 'tasks'} passed every repeat</span>`;
}

/** How much of a record one run page lists; tests pass small ones. */
export interface PageCaps { scenarios: number; checks: number; failures: number }
export const PAGE_CAPS: PageCaps = { scenarios: MAX_PAGE_SCENARIOS, checks: MAX_PAGE_CHECKS, failures: MAX_STAGE_FAILURES };

/**
 * The checks one scenario's table lists, at most `max`. When some must be left out, every failing
 * check (anything not passed) comes before any passing one, each group in record order, so a failure
 * is the last thing hidden; the note says how many are left out and how they were chosen.
 */
export function shownChecks<T extends { pass?: unknown }>(checks: T[], max: number): { shown: T[]; note: string | null } {
  if (checks.length <= max) return { shown: checks, note: null };
  const failing = checks.filter((c) => c.pass !== true);
  const shown = [...failing, ...checks.filter((c) => c.pass === true)].slice(0, max);
  const hiddenFailing = Math.max(0, failing.length - max);
  return { shown, note: `truncated: showing ${max} of ${checks.length} checks, failing checks first (${failing.length} failing${hiddenFailing > 0 ? `, ${hiddenFailing} of them not shown` : ', all shown'}); ${checks.length - max} more checks not shown` };
}

/**
 * Cut `s` to at most `max` characters (code points), with a note of how many were left out. The cut
 * stays out of an emoji sequence, a flag or a letter with its combining marks (`cutPoint`), so what is
 * kept does not end in half a character.
 */
export function bound(s: string, max: number = MAX_TEXT): string {
  const cps = [...s];
  if (cps.length <= max) return s;
  const cut = cutPoint(cps, max);
  return `${cps.slice(0, cut).join('')} [truncated: ${cps.length - cut} more characters]`;
}

/** Escaped and bounded text. */
export const t = (s: string | null | undefined, max?: number): string => (s === null || s === undefined ? '<span class="none">none</span>' : esc(bound(s, max)));
/**
 * Escaped and bounded text an agent or a record wrote, set inside a sentence or a label: `<bdi>` keeps
 * its direction to itself, so a name in a right-to-left script cannot reorder the words or numbers next to it.
 */
export const bdi = (s: string | null | undefined, max?: number): string => (s === null || s === undefined ? t(s) : `<bdi>${t(s, max)}</bdi>`);

export { fmtCost, fmtInt, fmtNum, fmtTime };
/** The driver's bundled skills and plugins the run loaded; set by the driver version, so not part of the configuration identity. */
export function builtinsCell(r: ResultRecord): string {
  const b = r.run.context?.driver_builtins;
  if (b === undefined) return '<span class="none">not recorded</span>';
  if (b === null) return '<span class="none">none: no entry for this driver version</span>';
  return `skills: ${t(b.skills.join(', ') || 'none')}<br>plugins: ${t(b.plugins.join(', ') || 'none')}`;
}
/** What the leak check concluded and what a clean verdict rests on; the basis and the counts are absent in older records. */
export function leakCell(r: ResultRecord): string {
  const state = contaminationState(r.run);
  const verdict = state === 'contaminated' ? 'a protected path was read' : state === 'attempted' ? ATTEMPTED_WORDS : state === 'clean' ? 'clean' : 'unknown';
  const basis = state === 'attempted' ? `<br>${fmtInt(r.run.contamination.length)} protected ${r.run.contamination.length === 1 ? 'path' : 'paths'} asked for; the proven sandbox denied reading them`
    : state === 'clean' && (r.run.unverified_accesses?.kinds ?? []).some((k) => k.kind === GUESSED_ROOT_KIND) ? `: ${GUESSED_ROOT_WORDS}`
    : r.run.contamination_basis === 'transcript' ? ': every access in the transcript was checked'
    : r.run.contamination_basis === 'sandbox' ? ': some accesses could not be checked, and the proven sandbox bounded them' : '';
  const u = r.run.unverified_accesses;
  const counts = u === undefined || u === null ? '' : `<br>${fmtInt(u.count)} ${u.count === 1 ? 'access' : 'accesses'} not verified (${u.covered_by_sandbox ? 'covered by the sandbox' : 'not covered by the sandbox'}; ${fmtInt(u.unrecognised)} of a kind the check does not know)`
    + `<ul class="tight">${u.kinds.slice(0, MAX_LIST_ITEMS).map((k) => `<li>${bdi(k.kind, 120)}: ${fmtInt(k.count)}</li>`).join('')}${u.kinds.length > MAX_LIST_ITEMS || u.more_kinds > 0 ? `<li class="note">and ${Math.max(0, u.kinds.length - MAX_LIST_ITEMS) + u.more_kinds} more kinds not shown</li>` : ''}</ul>`;
  return `${verdict}${basis}${counts}`;
}
/** What the agent was allowed, as the record holds it: the shell in words, the mode, each allowed tool, and any other field. */
export function permissionsCell(r: ResultRecord): string {
  const p = r.run.permissions;
  if (p === null || p === undefined) return none('not recorded');
  const tools = allowedTools(r);
  const items = [`<li>${esc(shellWords(r))}</li>`];
  if (typeof p.mode === 'string') items.push(`<li>mode: ${bdi(p.mode, 80)}</li>`);
  if (tools !== null) items.push(`<li>allowed tools:<ul class="tight">${tools.slice(0, MAX_LIST_ITEMS).map((x) => `<li><code>${t(x, 200)}</code></li>`).join('')}${tools.length > MAX_LIST_ITEMS ? `<li class="note">and ${tools.length - MAX_LIST_ITEMS} more not shown</li>` : ''}</ul></li>`);
  const rest = Object.keys(p).filter((k) => !(k === 'mode' && typeof p.mode === 'string') && !(k === 'allowedTools' && tools !== null)).sort(compareStrings);
  for (const k of rest.slice(0, MAX_LIST_ITEMS)) items.push(`<li>${bdi(k, 80)}: <code>${t(JSON.stringify(p[k]) ?? 'undefined', 200)}</code></li>`);
  if (rest.length > MAX_LIST_ITEMS) items.push(`<li class="note">and ${rest.length - MAX_LIST_ITEMS} more fields not shown</li>`);
  return `<ul class="tight">${items.join('')}</ul>`;
}
/** Where the token counts came from and, when several models ran, each one's counts; both absent in older records. */
export function tokenSourceCell(r: ResultRecord): string {
  const source = r.run.tokens_source === undefined ? '<span class="none">not recorded</span>' : r.run.tokens_source === null ? '<span class="none">none</span>' : t(r.run.tokens_source, 40);
  const by = r.run.tokens_by_model;
  if (by === undefined || by === null) return source;
  return `${source}<ul class="tight">${by.models.slice(0, MAX_LIST_ITEMS).map((m) => `<li>${bdi(m.model, 200)}: ${fmtNum(m.input + m.output + m.cache_read + m.cache_write)} (${fmtBreakdown(m)})</li>`).join('')}${by.more > 0 || by.models.length > MAX_LIST_ITEMS ? `<li class="note">and ${by.more + Math.max(0, by.models.length - MAX_LIST_ITEMS)} more models not shown</li>` : ''}</ul>`;
}
export { fmtCap };
export function fmtRate(p: { numerator: number; denominator: number; rate: number | null }): string {
  return `${p.numerator} / ${p.denominator}, ${fmtPercent(p.rate)}`;
}

/** The four token kinds, each shown as missing when not recorded. */
export const fmtBreakdown = (b: TokenBreakdown): string => `input ${fmtNum(b.input)}, output ${fmtNum(b.output)}, cache read ${fmtNum(b.cache_read)}, cache write ${fmtNum(b.cache_write)}`;

/** `bare`: a page of a site with no run, whose header links to no section. `layout`: the page frame; the plain one when absent. */
export interface PageContext { preview: boolean; depth: number; bare?: boolean; layout?: Layout }

const up = (ctx: PageContext) => '../'.repeat(ctx.depth);
const caption = (ctx: Pick<PageContext, 'preview'>, text: string) => `<caption>${ctx.preview ? `<span class="preview-mark">${PREVIEW_BANNER}</span> ` : ''}${esc(text)}</caption>`;
const badge = (o: Outcome) => `<span class="outcome outcome-${o.replace('_', '-')}">${OUTCOME_LABEL[o]}</span>`;
const gradedBadge = (g: Graded) => `<span class="graded graded-${g.replace('_', '-')}">grader: ${GRADED_LABEL[g]}</span>`;
const none = (text = 'none') => `<span class="none">${text}</span>`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The policy every page carries: nothing but this site's own style sheet, script and images may load, and nothing inline runs. */
export const CONTENT_POLICY = "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'";
/** The project's public pages, linked from the index only; every other page holds no absolute URL. */
const REPOSITORY_URL = 'https://github.com/jbltx/ugas/tree/main/packages/benchmark';
const SPEC_URL = 'https://ugas.jbltx.com';

export const DESCRIPTION = 'UGAS benchmark: how well coding agents write UGAS gameplay data, with what each run did, wrote and cost.';

/**
 * One page of the report, as a layout receives it. The layout returns the whole HTML document.
 * Every link inside `body` is relative to the page itself, so a layout must not set a `<base>`; its own
 * links start with `root` to reach the report's folder.
 */
export interface PageShell {
  /** The page title as text, not escaped: `UGAS benchmark: Results`, with `Preview. ` in front in a preview. */
  title: string;
  /** The page's own name, as text, not escaped: the title without the site's name and the preview mark, such as `Results`. */
  name: string;
  /** A description of the report as text, not escaped. */
  description: string;
  /** How many folders the page is below the report's folder, and the prefix that leads back to it (`../` each). */
  depth: number;
  root: string;
  preview: boolean;
  /** True on the page of a report with no run: it has no section to link to. */
  bare: boolean;
  /** The report's style sheet and script, as hrefs from this page. Both must be loaded, the script in the head without `defer`. */
  stylesheet: string;
  script: string;
  /** The content security policy the plain layout sets. A layout that loads more (a font, its own script) must widen it itself. */
  policy: string;
  /** The page's content: HTML for the inside of `<main>`, already escaped. It must sit inside an element of class `bench`. */
  body: string;
  /** The same content ready to place in a host page: one `<div class="bench bench-col">` holding the preview banner (in a preview), `body` and the closing note. */
  content: string;
}

/**
 * The frame every page of the report is set in. `palette` says which style sheet the build writes:
 * `own`, the report's colours and page frame with the content rules; `host`, the content rules alone,
 * for a page that defines the colour variables itself (see the head of assets/site.css).
 */
export interface Layout { palette: 'own' | 'host'; page: (shell: PageShell) => string }

/** The preview banner as the report's own pages show it; empty outside a preview. */
const bannerHtml = (preview: boolean) => (preview ? `<p class="banner" role="note"><strong>${PREVIEW_BANNER}</strong></p>\n` : '');

/** The standalone site's own frame: a small header, the content, a footer. Nothing but the report's two files is loaded. */
export const PLAIN_LAYOUT: Layout = {
  palette: 'own',
  page: (shell) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="description" content="${esc(shell.description)}">
<meta http-equiv="Content-Security-Policy" content="${shell.policy}">
<title>${esc(shell.title)}</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="${shell.stylesheet}">
<script src="${shell.script}"></script>
</head>
<body class="bench">
<a class="skip" href="#main">Skip to the content</a>
<header>
${bannerHtml(shell.preview)}<div class="top"><a class="brand" href="${shell.root}index.html"><span class="brand-mark">UGAS</span> benchmark</a>${shell.bare ? '' : `<nav aria-label="Site"><a href="${shell.root}index.html#leaderboard">Leaderboard</a><a href="${shell.root}index.html#matrix">Tasks</a><a href="${shell.root}index.html#provenance">Made with</a></nav>`}</div>
</header>
<main id="main">
${shell.body}
</main>
<footer class="foot"><p>Built from result records by <code>pnpm bench:site</code>. ${LOADS_NOTHING}</p></footer>
</body>
</html>
`,
};

export function page(ctx: PageContext, title: string, body: string): string {
  const root = up(ctx);
  const shell: PageShell = {
    title: `${ctx.preview ? 'Preview. ' : ''}UGAS benchmark: ${title}`, name: title, description: DESCRIPTION,
    depth: ctx.depth, root, preview: ctx.preview, bare: ctx.bare === true,
    stylesheet: `${root}style.css`, script: `${root}site.js`, policy: CONTENT_POLICY, body,
    content: `<div class="bench bench-col">\n${bannerHtml(ctx.preview)}${body}\n<p class="note colophon">Built from published result records. ${LOADS_NOTHING}</p>\n</div>`,
  };
  return (ctx.layout ?? PLAIN_LAYOUT).page(shell);
}

function countsText(c: Counts): string {
  return OUTCOMES.filter((o) => c[o] > 0).map((o) => `${c[o]} ${OUTCOME_LABEL[o].toLowerCase()}`).join(', ');
}

/** Behaviour checks as `passed / total`, or `not run` when the behaviour stage never ran. */
export function checksText(c: { passed: number; total: number }, ran: boolean): string {
  return ran ? `${c.passed} / ${c.total}` : 'not run';
}

/** A configuration label as two lines: the model (with its effort), then the agent program, the cap and whatever else the label says. Parts of one escaped label (`configView`). */
function configHtml(v: Pick<ConfigView, 'model' | 'rest'> | { model: string; text: { rest: string | null } }): string {
  const rest = 'text' in v ? v.text.rest : v.rest;
  return rest === null ? `<span class="cfg-model">${t(v.model)}</span>` : `<span class="cfg-model">${t(v.model)}</span> <span class="cfg-rest">${t(rest)}</span>`;
}

const GLYPH: Record<Outcome, string> = { pass: '✓', fail: '✗', unsupported: '?', runner_failure: '!' };
/** The sign in a runner failure's square: what the grader found in the files all the same. The square's dashed outline says it is not counted. */
const HELD_GLYPH: Record<Graded, string> = { pass: '✓', fail: '✗', unsupported: '?', not_graded: '!' };
/** What one run is in words: its outcome, and for a runner failure what the grader found all the same. */
const runWords = (r: { outcome: Outcome; graded: Graded }) => `${OUTCOME_LABEL[r.outcome]}${r.outcome === 'runner_failure' ? `, grader: ${GRADED_LABEL[r.graded]}` : ''}`;
const runNumbers = (r: { cost_usd: number | null; wall_time_s: number | null; tokens: number | null }) => `<span class="nums">${fmtCost(r.cost_usd)}, ${fmtTime(r.wall_time_s)}, ${r.tokens === null ? 'n/a' : fmtNum(r.tokens)} tokens</span>`;

const LEGEND = `<ul class="legend" aria-label="How a run is marked">
<li><span class="pip pip-pass">✓</span> pass</li>
<li><span class="pip pip-fail">✗</span> fail</li>
<li><span class="pip pip-unsupported">?</span> unsupported</li>
<li><span class="pip pip-runner-failure held-pass">✓</span><span class="pip pip-runner-failure held-fail">✗</span><span class="pip pip-runner-failure held-not-graded">!</span> dashed outline: a runner failure, not counted. The sign is what the grader found in the files all the same: a pass, a fail, or nothing it could grade</li>
</ul>`;

/** Most of the example's file the index shows; the rest is counted beside it. Presentation only. */
export const MAX_EXAMPLE_FILE_LINES = 14;
export const MAX_EXAMPLE_FILE_CHARS = 1000;
/** Most of the first paragraph of the example's brief the index shows, then most lines and characters after it; the rest is counted. Presentation only. */
export const MAX_EXAMPLE_HEAD_CHARS = 280;
export const MAX_EXAMPLE_BRIEF_LINES = 3;
export const MAX_EXAMPLE_BRIEF_CHARS = 420;

/**
 * One run the index shows from the brief to the grade, so that a first visitor sees what was asked, what
 * was written and whether it works. Bounded: an excerpt of one file, fixed words and numbers.
 */
export interface IndexExample {
  /** The run's folder under the results directory: the example is the run that comes first by it. */
  rel: string;
  slug: string;
  task: string;
  model: string | null;
  outcome: Outcome;
  graded: Graded;
  /** What the grader found, in the sentence the run page uses. */
  found: string;
  /** Why the run is not counted, in the runner's fixed words; empty when it counts. */
  reasons: string[];
  /** The start of the longest file kept: `shown` lines of `lines` (null when the file itself was cut, so its length is not known). */
  file: { rel: string; text: string; shown: number; lines: number | null };
  files: number;
  cost_usd: number | null;
  wall_time_s: number | null;
  tokens: number | null;
}

/** What the grader found, in a sentence. */
export function foundWords(r: ResultRecord, checks: { passed: number; total: number }): string {
  const graded = gradedOf(r);
  const stopped = failedStage(r);
  const passedStages = STAGES.filter((s) => r.grade.stages[s].status === 'pass').length;
  if (graded === 'pass') return `All ${STAGES.length} stages passed, with ${checks.passed} of ${checks.total} behaviour checks.`;
  if (graded === 'unsupported') return 'The runtime cannot play at least one scenario, so behaviour cannot be judged.';
  if (graded === 'not_graded') return 'The runner could not grade the output, so there is nothing of the agent\'s to report.';
  return stopped === null ? 'The grade is a fail.' : `Stopped at the ${stopped} stage: ${passedStages} of ${STAGES.length} stages passed${checks.total > 0 ? `, ${checks.passed} of ${checks.total} behaviour checks` : ''}.`;
}

/**
 * The example a run would make, or null when it cannot be one: the grader could not grade it, or no
 * file of it is kept as text. The file shown is the YAML file with the most lines (entity files are
 * YAML), the first of them in path order; a run that kept no YAML file shows its longest file of any kind.
 */
export function exampleOf(run: RunEntry, files: AgentFile[]): IndexExample | null {
  const r = run.record;
  const graded = gradedOf(r);
  if (graded === 'not_graded') return null;
  const withText = files.flatMap((f) => (f.text === null || f.text.trim() === '' ? [] : [{ f, lines: f.text.replace(/\n$/, '').split('\n') }]));
  const texts = withText.some((x) => isYaml(x.f.rel)) ? withText.filter((x) => isYaml(x.f.rel)) : withText;
  if (texts.length === 0) return null;
  const pick = texts.reduce((a, b) => (b.lines.length > a.lines.length ? b : a));
  const kept: string[] = [];
  let chars = 0;
  for (const line of pick.lines.slice(0, MAX_EXAMPLE_FILE_LINES)) {
    const n = Array.from(line).length + 1;
    if (kept.length > 0 && chars + n > MAX_EXAMPLE_FILE_CHARS) break;
    kept.push(line);
    chars += n;
  }
  return {
    rel: run.rel, slug: run.slug, task: capText(r.task), model: r.run.model === null ? null : capText(r.run.model), outcome: run.outcome, graded,
    found: foundWords(r, run.checks), reasons: notCountedReasons(r),
    file: { rel: bound(pick.f.rel, 300), text: bound(kept.join('\n'), MAX_EXAMPLE_FILE_CHARS), shown: kept.length, lines: pick.f.note === null ? pick.lines.length : null },
    files: files.length, cost_usd: r.run.cost_usd, wall_time_s: r.run.wall_time_s, tokens: totalTokens(r),
  };
}

/** The start of a brief for the index: its first paragraph, a few of the lines after it, and how many lines are left out. */
export interface BriefExcerpt { head: string; rest: string[]; more: number }
export function briefExcerpt(brief: string): BriefExcerpt {
  const lines = brief.split('\n').map((l) => l.trim());
  let i = 0;
  while (i < lines.length && lines[i] === '') i += 1;
  const head: string[] = [];
  while (i < lines.length && lines[i] !== '' && head.length < MAX_EXAMPLE_BRIEF_LINES) { head.push(lines[i]); i += 1; }
  const left = lines.slice(i).filter((l) => l !== '');
  const rest: string[] = [];
  let chars = 0;
  for (const line of left.slice(0, MAX_EXAMPLE_BRIEF_LINES)) {
    const n = Array.from(line).length;
    if (chars + n > MAX_EXAMPLE_BRIEF_CHARS) break;
    rest.push(line);
    chars += n;
  }
  return { head: bound(head.join(' '), MAX_EXAMPLE_HEAD_CHARS), rest, more: left.length - rest.length };
}

/** The example on the index: the brief, the start of a file the agent wrote, and what the grader found, as three steps. */
function exampleSection(ctx: PageContext, ex: IndexExample, brief: BriefExcerpt | null, taskSlug: string): string {
  const who = ex.model === null ? 'the agent' : bdi(ex.model, 120);
  const asked = brief === null
    ? `<p class="none">The brief this run was given is not in this checkout.</p>`
    : `<blockquote class="ask"><p class="ask-head">${t(brief.head)}</p>${brief.rest.length === 0 ? '' : `<p class="ask-rest">${brief.rest.map((l) => t(l)).join('\n')}</p>`}</blockquote>`;
  const askedNote = `${brief !== null && brief.more > 0 ? `${plural(brief.more, 'more line')} in the brief. ` : ''}<a href="tasks/${taskSlug}.html">Read the brief of <bdi>${t(ex.task, 80)}</bdi></a>`;
  const f = ex.file;
  const fileNote = `${f.lines === null ? `The first ${plural(f.shown, 'line')}` : f.shown >= f.lines ? `All ${plural(f.lines, 'line')}` : `The first ${f.shown} of ${f.lines} lines`} of <code>${t(f.rel)}</code>, ${ex.files === 1 ? `the one file ${who} wrote` : `the longest ${isYaml(f.rel) ? 'YAML file' : 'file'} of the ${ex.files} that ${who} wrote`}.`;
  const held = ex.outcome === 'runner_failure'
    ? `<p>This run is not counted. It is a runner failure: the benchmark itself went wrong, not the model. Here, ${esc(ex.reasons[0] ?? 'the runner gave no reason')}${ex.reasons.length > 1 ? `, and ${plural(ex.reasons.length - 1, 'more reason')}` : ''}.</p>`
    : ex.outcome === 'unsupported' ? '<p>This run is counted apart as unsupported, and left out of the pass rate.</p>' : '';
  return `<section class="example">
<h2 id="example">One run, from the brief to the grade</h2>
<p class="note">${ctx.preview ? `<span class="preview-mark">${PREVIEW_BANNER}</span> ` : ''}An example: the first run the grader could grade, in the order of the run folders.</p>
<ol class="steps steps-3">
<li class="step"><h3><span class="step-n">1</span> The agent gets a brief</h3>
${asked}
<p class="note">${askedNote}</p></li>
<li class="step"><h3><span class="step-n">2</span> It writes entity files</h3>
${codeBlock(f.rel, f.text)}
<p class="note">${fileNote}</p></li>
<li class="step"><h3><span class="step-n">3</span> The grader checks and plays them</h3>
<p class="verdict-a"><span class="result result-${ex.graded.replace('_', '-')}">${GRADED_LABEL[ex.graded]}</span></p>
<p>${esc(ex.found)}</p>
${held}<dl class="figures"><div><dt>Cost</dt><dd>${fmtCost(ex.cost_usd)}</dd></div><div><dt>Time</dt><dd>${fmtTime(ex.wall_time_s)}</dd></div><div><dt>Tokens</dt><dd>${fmtNum(ex.tokens)}</dd></div></dl>
<p><a href="runs/${ex.slug}.html">See every step of this run</a></p></li>
</ol>
</section>`;
}


/** Where a part of the report is shown: `base` leads from that page to the report's folder (empty on the report's own index). */
export interface FragmentPlace { base?: string }

/**
 * The leaderboard as the report's index shows it: what the two uncounted outcomes mean, the table with one
 * square a run, the legend and the rules. It needs the report's style sheet and an ancestor of class `bench`.
 */
export function boardHtml(report: Report, place: FragmentPlace = {}): string {
  const data = report.data;
  const base = place.base ?? '';
  const c = report.text.columns;
  // A bar under each median, as long as the median is of the largest in its column: the rows compare at a glance. One row has nothing to compare with.
  const largest = (f: (r: SiteData['leaderboard'][number]) => number | null) => data.leaderboard.reduce((m, r) => Math.max(m, f(r) ?? 0), 0);
  const most = { cost: largest((r) => r.median_cost_usd), time: largest((r) => r.median_wall_time_s), tokens: largest((r) => r.median_tokens) };
  const bar = (v: number | null, max: number) => (v === null || !(max > 0) || data.leaderboard.length < 2 ? '' : `<svg class="bar" dir="ltr" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect class="bar-bg" width="100" height="4"/><rect class="bar-fill" width="${Math.round((Math.max(0, v) / max) * 10000) / 100}" height="4"/></svg>`);
  const byConfig = groupBy([...data.runs].filter((r) => !r.project).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)), (r) => r.config_id);
  const lb = data.leaderboard.map((r, i) => {
    const e = report.leaderboard[i];
    const runs = byConfig.get(r.config_id) ?? [];
    const pips = runs.slice(0, MAX_STRIP_RUNS).map((x) => `<a class="pip pip-${x.outcome.replace('_', '-')}${x.outcome === 'runner_failure' ? ` held-${x.graded.replace('_', '-')}` : ''}" href="${esc(base)}runs/${x.slug}.html" title="${esc(`${bound(x.task, 80)}: ${runWords(x)}`)}" aria-label="${esc(`${bound(x.task, 80)}: ${runWords(x)}`)}">${x.outcome === 'runner_failure' ? HELD_GLYPH[x.graded] : GLYPH[x.outcome]}</a>`).join('');
    const more = runs.length > MAX_STRIP_RUNS ? `<span class="note">and ${runs.length - MAX_STRIP_RUNS} more</span>` : '';
    const held = GRADED.filter((g) => r.runner_failure_graded[g] > 0).map((g) => `${r.runner_failure_graded[g]} ${GRADED_LABEL[g]}`).join(', ');
    const sourcesNote = tokenSourcesNote(r.token_sources);
    return `<tr><th scope="row">${configHtml(e)}</th>`
      + `<td data-label="${c.runs}"><span class="big">${r.runs}</span><span class="pips">${pips}${more}</span>${r.attempted > 0 ? `<span class="sub">${r.attempted} ${ATTEMPTED_WORDS}</span>` : ''}</td>`
      + `<td data-label="${c.pass_rate}"><span class="big">${e.text.pass_rate}</span><span class="sub">${e.text.passed_graded} passed</span>${passByTask(r)}</td>`
      + `<td data-label="${c.unsupported}">${r.unsupported}</td>`
      + `<td data-label="${c.runner_failures}">${r.runner_failure}${r.runner_failure > 0 ? `<span class="sub">grader found: ${held}</span>` : ''}</td>`
      + `<td data-label="${c.checks}">${checksText(r.behaviour_checks, r.behaviour_run)}</td>`
      + `<td data-label="${c.cost}">${e.text.median_cost}${bar(r.median_cost_usd, most.cost)}</td>`
      + `<td data-label="${c.time}">${e.text.median_time}${bar(r.median_wall_time_s, most.time)}</td>`
      + `<td data-label="${c.tokens}">${e.text.median_tokens}${bar(r.median_tokens, most.tokens)}<span class="sub">${fmtBreakdown(r.median_token_breakdown)}</span>${sourcesNote === null ? '' : `<span class="sub row-note">${esc(sourcesNote)}</span>`}</td></tr>`;
  }).join('\n');
  const games = projectLines(report, base);
  if (data.leaderboard.length === 0) return games;
  return `<p class="note">${esc(report.text.rules.runner_failure)} ${esc(report.text.rules.unsupported)}</p>
<div class="scroll" data-label="Leaderboard table"><table class="board">
${caption({ preview: report.preview }, `One row per model and agent: the model and its effort, the agent program that ran it, and its cost cap. Each square is one run and links to it. ${report.text.rules.order}${data.leaderboard.length < 2 ? '' : ' The bar under a median compares it with the largest in its column.'}`)}
<thead><tr><th scope="col">${c.config}</th><th scope="col">${c.runs}</th><th scope="col">${c.pass_rate}</th><th scope="col">${c.unsupported}</th><th scope="col">${c.runner_failures}</th><th scope="col">${c.checks}</th><th scope="col">${c.cost}</th><th scope="col">${c.time}</th><th scope="col">${c.tokens}</th></tr></thead>
<tbody>
${lb}
</tbody>
</table></div>
${LEGEND}
<ul class="rules">
<li class="rule">${esc(report.text.rules.pass_rate)}</li>
<li class="rule">${esc(report.text.rules.pass_interval)}</li>
<li class="rule">${esc(report.text.rules.not_counted)}</li>
<li class="rule">${esc(report.text.rules.tokens)} Each kind's median is over the runs that recorded it, because the kinds cost differently.</li>
</ul>${games === '' ? '' : `\n${games}`}`;
}

/** Under the leaderboard: one line per game and model, with a link to the game's section. Empty with no project run. */
export function projectLines(report: Report, base = ''): string {
  if (report.projects.length === 0) return '';
  const items = report.projects.flatMap((g, i) => g.totals.map((e) => `<li><a href="${esc(base)}index.html#game-${i + 1}">${t(g.game)}</a>, ${t(e.model)}: ${e.text.passed_graded} runs passed (${e.text.pass_rate}), request done ${e.text.request}, nothing broken ${e.text.regressions}, median ${e.text.median_cost} and ${e.text.median_time} a run</li>`));
  return `<div class="project-lines"><p class="note">${esc(report.text.rules.projects)}</p><ul class="tight">${items.join('')}</ul></div>`;
}

const projectHead = (first: string) => `<thead><tr><th scope="col">${first}</th><th scope="col">${COLUMNS.config}</th><th scope="col">${COLUMNS.passed}</th><th scope="col">${COLUMNS.pass_rate}</th><th scope="col">Request done</th><th scope="col">Nothing broken</th><th scope="col">${COLUMNS.cost}</th><th scope="col">${COLUMNS.time}</th><th scope="col">${COLUMNS.tokens}</th></tr></thead>`;
const projectCells = (e: ProjectEntry) => `<td data-label="${COLUMNS.config}">${configHtml(e)}</td><td data-label="${COLUMNS.passed}">${e.text.passed_graded}</td><td data-label="${COLUMNS.pass_rate}">${e.text.pass_rate}</td><td data-label="Request done">${e.text.request}</td><td data-label="Nothing broken">${e.text.regressions}</td><td data-label="${COLUMNS.cost}">${e.text.median_cost}</td><td data-label="${COLUMNS.time}">${e.text.median_time}</td><td data-label="${COLUMNS.tokens}">${e.text.median_tokens}</td>`;

/** A game's section of the index: its steps in order, one row per model, then the whole game per model. */
export function gameSection(ctx: PageContext, g: ProjectReport, n: number, taskSlugs: Map<string, string>, runsOf: Map<string, string[]>, runsBySlug: Map<string, RunSummary>): string {
  const chips = (task: string, id: string) => (runsOf.get(pairKey(task, id)) ?? []).map((slug) => { const r = runsBySlug.get(slug)!; return `<a class="chip" href="runs/${slug}.html">${badge(r.outcome)}</a>`; }).join('');
  const steps = g.steps.map((s) => s.entries.map((e, i) => `<tr>${i === 0 ? `<th scope="rowgroup" rowspan="${s.entries.length}"><a href="tasks/${taskSlugs.get(s.task)}.html">${t(s.step)}</a></th>` : ''}${projectCells(e)}<td data-label="Runs">${chips(s.task, e.config_id)}</td></tr>`).join('\n')).join('\n');
  const totals = g.totals.map((e) => `<tr><th scope="row">all ${g.steps.length} steps</th>${projectCells(e)}<td class="empty"></td></tr>`).join('\n');
  return `<h3 id="game-${n}">${t(g.game)}</h3>
${g.title === null ? '' : `<p>${t(g.title)}</p>\n`}<div class="scroll" data-label="${esc(`Steps of ${bound(g.game, 80)}`)}"><table class="game">
${caption(ctx, 'Each step of the game in order, for each model and agent: steps passed, request done and nothing broken, with the median cost, time and tokens of a step. Each square links to its run.')}
${projectHead('Step').replace('</tr></thead>', '<th scope="col">Runs</th></tr></thead>')}
<tbody>
${steps}
${totals}
</tbody>
</table></div>`;
}

/**
 * The leaderboard in six columns, at most `limit` configurations in the leaderboard's order, for a page
 * that has room for a few lines: no square, no bar, no link. Empty when no result is published. It
 * carries its own class (`bench-compact`) and needs no style sheet of the report: the host styles it.
 */
export function compactBoardHtml(report: Report, limit: number = Infinity): string {
  if (report.leaderboard.length === 0) return '';
  const c = report.text.columns;
  const rows = report.leaderboard.slice(0, Math.max(0, limit)).map((e) => `<tr><th scope="row">${configHtml(e)}</th><td>${e.text.passed_graded}</td><td>${e.text.pass_rate}${e.text.by_task === null ? '' : `<span class="sub">by task: ${e.text.by_task}</span>`}</td><td>${e.text.median_cost}</td><td>${e.text.median_time}</td><td>${e.text.median_tokens}</td></tr>`).join('\n');
  return `<div class="bench-compact" tabindex="0" role="region" aria-label="Leaderboard"><table>
${report.preview ? `<caption><span class="preview-mark">${PREVIEW_BANNER}</span></caption>\n` : ''}<thead><tr><th scope="col">${c.config}</th><th scope="col">${c.passed}</th><th scope="col">${c.pass_rate}</th><th scope="col">${c.cost}</th><th scope="col">${c.time}</th><th scope="col">${c.tokens}</th></tr></thead>
<tbody>
${rows}
</tbody>
</table></div>`;
}

export function indexPage(ctx: PageContext, data: SiteData, runsBySlug: Map<string, RunSummary>, taskSlugs: Map<string, string>, matrixCells: number = MAX_MATRIX_CELLS, example: { run: IndexExample; brief: BriefExcerpt | null } | null = null): string {
  if (data.runs.length === 0) return emptyPage(ctx);
  const report = reportOf(data, [...runsBySlug.values()]);
  const cellHtml = (cell: MatrixCell) => {
    const links = cell.runs.map((slug, i) => {
      const r = runsBySlug.get(slug)!;
      return `<a class="chip" href="runs/${slug}.html">${cell.runs.length > 1 ? `<span class="chip-n">run ${i + 1}</span> ` : ''}${badge(r.outcome)}${r.outcome === 'runner_failure' ? ` ${gradedBadge(r.graded)}` : ''} ${runNumbers(r)}</a>`;
    }).join('');
    return `<td>${cell.runs.length > 1 ? `<span class="counts">${esc(countsText(cell.counts))}</span>` : ''}${links}</td>`;
  };
  const taskTh = (task: string) => `<th scope="row"><a href="tasks/${taskSlugs.get(task)}.html">${t(task)}</a></th>`;
  // The task table holds the leaderboard's runs: project steps have their own section.
  const boardTasks = [...new Set(data.matrix.map((m) => m.task))];
  const cells = boardTasks.length * data.leaderboard.length;
  let matrix: string;
  if (cells <= matrixCells) {
    const index = new Map(data.matrix.map((m) => [pairKey(m.task, m.config_id), m]));
    // The leaderboard holds one row per configuration, in the order of data.configs.
    const head = report.leaderboard.map((e) => `<th scope="col">${configHtml(e)}</th>`).join('');
    const rows = boardTasks.map((task) => `<tr>${taskTh(task)}${data.leaderboard.map((c) => {
      const cell = index.get(pairKey(task, c.config_id));
      return cell === undefined ? '<td><span class="none">no run</span></td>' : cellHtml(cell);
    }).join('')}</tr>`).join('\n');
    matrix = `<div class="scroll" data-label="Tasks by model table"><table class="matrix">
${caption(ctx, 'Each run of each task for each model and agent, with its cost, time and tokens. Each links to its run.')}
<thead><tr><th scope="col">Task</th>${head}</tr></thead>
<tbody>
${rows}
</tbody>
</table></div>`;
  } else {
    // data.matrix is sorted by task, then configuration: one row per occupied pair, grouped by task.
    const rows = data.matrix.map((m) => `<tr>${taskTh(m.task)}<td>${t(m.config)}</td>${cellHtml(m)}</tr>`).join('\n');
    matrix = `<p class="note">${boardTasks.length} tasks and ${data.leaderboard.length} configurations make ${cells} cells, more than ${matrixCells} (limit MAX_MATRIX_CELLS), so each task with a model and agent that has runs is listed on its own row instead of a full table. No run is left out.</p>
<div class="scroll" data-label="Tasks by model table"><table class="matrix">
${caption(ctx, 'Each run of each task for each model and agent that has runs, with its cost, time and tokens. Each links to its run.')}
<thead><tr><th scope="col">Task</th><th scope="col">${COLUMNS.config}</th><th scope="col">${COLUMNS.runs}</th></tr></thead>
<tbody>
${rows}
</tbody>
</table></div>`;
  }
  // A missing value is shown apart from any text, so a recorded "none" is never taken for it.
  // A digest is set as code; a version is plain text.
  const provValue = (name: string, v: string | null) => (v === null ? none() : name.endsWith('sha256') ? `<code>${t(v)}</code>` : bdi(v));
  const runsOf = new Map(data.projects.flatMap((g) => g.steps.flatMap((st) => st.rows.map((r) => [pairKey(st.task, r.config_id), r.runs_list] as [string, string[]]))));
  const projects = report.projects.length === 0 ? '' : `\n<section>
<h2 id="projects">Project games</h2>
<p class="note">${esc(report.text.rules.projects)} ${esc(PROJECT_RATES_RULE)}</p>
${report.projects.map((g, i) => gameSection(ctx, g, i + 1, taskSlugs, runsOf, runsBySlug)).join('\n')}
</section>`;
  const prov = data.provenance.map((f) => f.values.length === 1
    ? `<tr><th scope="row">${esc(f.name)}</th><td>${provValue(f.name, f.values[0].value)}</td></tr>`
    : `<tr><th scope="row">${esc(f.name)}</th><td><strong>mixed</strong><ul>${f.values.map((v) => `<li>${provValue(f.name, v.value)}: ${v.runs} ${v.runs === 1 ? 'run' : 'runs'}</li>`).join('')}</ul></td></tr>`).join('\n');
  return page(ctx, 'Results', `<section class="intro">
<h1>${esc(report.text.title)}</h1>
<p class="lede">${esc(report.text.intro)}</p>
<p class="tally">${esc(report.text.tally ?? '')}</p>
</section>
${example === null ? '' : `${exampleSection(ctx, example.run, example.brief, taskSlugs.get(example.run.task) ?? '')}\n`}<section>
<h2 id="leaderboard">Leaderboard</h2>
${boardHtml(report)}
${costFigure(data)}</section>
${data.matrix.length === 0 ? '' : `<section>
<h2 id="matrix">Tasks by model</h2>
${matrix}
</section>`}${projects}
<section>
<h2 id="provenance">What the runs were made with</h2>
<div class="scroll" data-label="Versions table"><table class="plain">
${caption(ctx, 'The versions and digests every run records. "mixed" lists each value and its number of runs.')}
<thead><tr><th scope="col">Item</th><th scope="col">Value</th></tr></thead>
<tbody>
${prov}
</tbody>
</table></div>
<p><a href="data.json">data.json</a> holds the numbers shown here. The <a href="${REPOSITORY_URL}" rel="noopener">repository</a> holds the tasks, the grader and the runner; the <a href="${SPEC_URL}" rel="noopener">UGAS site</a> holds the spec the agents write for.</p>
</section>`);
}

const NO_RUNS_TEXT = introText({ authoring: 0, repair: 0 });

/** The index of a site with no run: what the benchmark is and what will be shown, and plainly that nothing is yet. */
export function emptyPage(ctx: PageContext): string {
  return page({ ...ctx, bare: true }, 'Results', `<section class="intro empty">
<h1>${esc(NO_RUNS_TEXT.title)}</h1>
<p class="lede">${esc(NO_RUNS_TEXT.intro)}</p>
<p class="empty-state"><strong>${EMPTY_HEAD}</strong> ${EMPTY_REST}</p>
<h2>What each result will show</h2>
<ol class="steps steps-4">
<li class="step"><h3><span class="step-n">1</span> The brief</h3><p>The public task text the agent was given.</p></li>
<li class="step"><h3><span class="step-n">2</span> The run</h3><p>Each tool call in order, and each file as it was written.</p></li>
<li class="step"><h3><span class="step-n">3</span> The grade</h3><p>Files, schema, references and entities, then behaviour in hidden scenarios.</p></li>
<li class="step"><h3><span class="step-n">4</span> The cost</h3><p>Tokens by kind, cost and time, for each model.</p></li>
</ol>
<p>The <a href="${REPOSITORY_URL}" rel="noopener">repository</a> holds the tasks, the grader and the runner; the <a href="${SPEC_URL}" rel="noopener">UGAS site</a> holds the spec the agents write for.</p>
</section>`);
}

export interface AgentFile { rel: string; text: string | null; note: string | null }
export interface ReplayRef { scenario: string; href: string | null }
/** A run's timeline as read by the builder, or why there is none to show; `finals` maps a path in the work directory to the sha256 of the archived file. */
export interface TimelineView { timeline: Timeline | null; note: string | null; finals: Map<string, string> }
export const NO_TIMELINE: TimelineView = { timeline: null, note: null, finals: new Map() };

const isYaml = (rel: string) => /\.ya?ml$/i.test(rel);
/**
 * A file's text. The box scrolls both ways, so it takes keyboard focus (the arrow keys then scroll it in
 * every browser) and has a name.
 */
const codeBlock = (rel: string, text: string) => `<pre class="code" dir="ltr" tabindex="0" role="group" aria-label="${esc(`File contents: ${bound(rel, 300)}`)}"><code>${isYaml(rel) ? yamlHtml(text) : esc(text)}</code></pre>`;
/** Lines and characters above which a check's value gets a box of fixed height that scrolls; a shorter one is shown whole. */
const VALUE_CLIP_LINES = 10;
const VALUE_CLIP_CHARS = 400;
/** A check's observed or expected value as indented JSON. A long one is clipped to a box that scrolls and takes keyboard focus. */
function valueBlock(v: unknown): string {
  const text = bound(JSON.stringify(v ?? null, null, 1));
  const long = text.length > VALUE_CLIP_CHARS || text.split('\n').length > VALUE_CLIP_LINES;
  return `<pre dir="ltr"${long ? ' class="clip" tabindex="0" role="group" aria-label="Value, scrolls"' : ''}>${esc(text)}</pre>`;
}
/** A box that scrolls sideways when the page is narrower than what it holds. `label` names it for the script, which makes it focusable only while it does scroll. */
const scrollBox = (label: string, inner: string) => `<div class="scroll" data-label="${esc(label)}">${inner}</div>`;
const listOf = (items: string[], max: number, what: string) => (items.length === 0 ? none() : `<ul class="tight">${items.slice(0, max).map((x) => `<li>${t(x, 300)}</li>`).join('')}${items.length > max ? `<li class="note">[truncated: showing ${max} of ${items.length} ${what}; ${items.length - max} more not shown]</li>` : ''}</ul>`);

/** The timeline section of a run page: the strip, then every step in order with the file each write left. */
function timelineSection(view: TimelineView): string {
  const tl = view.timeline;
  if (tl === null) return `<p class="empty-state">No timeline for this run.${view.note === null ? ' The run has no timeline file: it was made without a transcript, or before the runner wrote timelines.' : ` ${esc(view.note)}`}</p>`;
  const c = tl.counts;
  const cuts = [
    ...(tl.cut.events > 0 ? [`${tl.cut.events} later events are not kept (limit MAX_TIMELINE_EVENTS)`] : []),
    ...(tl.cut.previews > 0 ? [`${tl.cut.previews} file previews are not kept (limits MAX_TIMELINE_PREVIEWS and MAX_PREVIEW_TOTAL_BYTES)`] : []),
    ...(tl.cut.redacted > 0 ? [`${tl.cut.redacted} strings are not shown because they looked like a credential`] : []),
    ...(c.unreadable_lines > 0 ? [`${c.unreadable_lines} transcript lines could not be read`] : []),
  ];
  let step = 0;
  const items: string[] = [];
  let open = false;
  const close = () => { if (open) items.push('</ol></li>'); open = false; };
  const call = (e: ToolEvent): string => {
    step += 1;
    const p = e.preview === null ? null : tl.previews[e.preview];
    const where = e.path !== null ? `<code class="call-path">${t(e.path, 300)}</code>` : e.outside ? '<span class="call-outside">a path outside the work directory</span>' : '';
    const took = e.duration_ms !== null && e.duration_ms >= 50 ? `took ${fmtMs(e.duration_ms)}` : '';
    const status = [e.status === 'ok' ? '' : e.status === 'error' ? 'failed' : e.status === 'denied' ? 'denied: the run did not allow it' : 'no result in the transcript', took].filter((x) => x !== '').join(', ');
    const preview = p === null
      ? (e.preview_cut ? '<p class="note">The file after this step is not kept in the timeline (a limit, or text that looked like a credential).</p>' : '')
      : `<details class="preview" data-path="${esc(p.path)}"><summary>The file after this step <span class="sub">${plural(p.lines, 'line')}, ${fmtNum(p.bytes)} bytes${view.finals.get(p.path) === p.sha256 ? ', the same as the final file' : ''}</span></summary>${p.cut ? `<p class="note">truncated: showing the first ${fmtNum(Buffer.byteLength(p.text))} of ${fmtNum(p.bytes)} bytes</p>` : ''}${p.scrubbed ? `<p class="note">Paths outside the work directory in this file are replaced by &lt;path&gt;${p.text.includes('[redacted]') ? ', and values of keys named like a credential by [redacted]' : ''}.</p>` : ''}${codeBlock(p.path, p.text)}</details>`;
    return `<li id="step-${step}" class="call call-${e.category} is-${e.status}"><div class="call-line"><span class="call-n">${step}</span><span class="call-t">${esc(fmtMs(e.t_ms))}</span><span class="call-tool">${esc(e.tool)}</span>${where}${status === '' ? '' : `<span class="call-status">${esc(status)}</span>`}${p === null ? '' : `<button type="button" class="call-open" aria-pressed="false" aria-label="Show file after step ${step}">Show file</button>`}</div>${e.detail === null ? '' : `<code class="call-detail">${t(e.detail, 400)}</code>`}${preview}</li>`;
  };
  const each = (e: TimelineEvent) => {
    if (e.kind === 'turn') {
      close();
      items.push(`<li class="turn"><p class="turn-head">Model response ${e.turn}<span class="sub">${[e.t_ms === null ? '' : `at ${fmtMs(e.t_ms)}`, e.context_tokens === null ? '' : `${fmtNum(e.context_tokens)} tokens of context`, e.thinking ? 'with thinking' : '', e.text_chars > 0 ? `${fmtNum(e.text_chars)} characters of text, not kept` : ''].filter((x) => x !== '').join(', ')}</span></p><ol class="calls">`);
      open = true;
    } else if (e.kind === 'tool') {
      if (!open) { items.push('<li class="turn"><ol class="calls">'); open = true; }
      items.push(call(e));
    } else {
      close();
      items.push(`<li class="turn end"><p class="turn-head">End: ${esc(e.outcome.replaceAll('_', ' '))}<span class="sub">${[e.t_ms === null ? '' : `at ${fmtMs(e.t_ms)}`, e.turns === null ? '' : `${plural(e.turns, 'turn')} reported`].filter((x) => x !== '').join(', ')}</span></p></li>`);
    }
  };
  tl.events.forEach(each);
  close();
  const used = (['write', 'run', 'read', 'learn', 'other'] as const).filter((k) => tl.events.some((e) => e.kind === 'tool' && e.category === k));
  // The pane is an empty slot the script fills: the style sheet reserves its place before the first paint, so nothing moves when it is filled.
  const hasPreviews = tl.events.some((e) => e.kind === 'tool' && e.preview !== null);
  return `<p>${plural(c.tool_calls, 'tool call')} in ${plural(c.turns, 'model response')}${tl.duration_ms === null ? '' : ` over ${fmtMs(tl.duration_ms)}`}: ${plural(c.writes, 'file write')}, ${plural(c.errors, 'failed call')}, ${plural(c.denials, 'denied call')}. ${tl.clock === 'transcript' ? 'Times are the transcript\'s own, counted from its first line.' : 'The transcript carries no times, so steps are in order only.'} Tool output and the model's own text are not kept.</p>
${cuts.length > 0 ? `<p class="note">${esc(cuts.join('; '))}.</p>\n` : ''}${c.tool_calls > 0 ? '<a class="skip skip-over" href="#steps">Skip the chart of tool calls</a>\n' : ''}${scrollBox('Chart of tool calls', timelineStrip(tl))}
<ul class="legend" aria-label="How a tool call is marked">${used.map((k) => `<li><span class="swatch swatch-${k}"></span>${CATEGORY_LABEL[k].toLowerCase()}</li>`).join('')}<li><span class="swatch swatch-bad"></span>a cross under a mark: the call failed or was denied</li></ul>
<div class="player${hasPreviews ? ' has-previews' : ''}" data-player${tl.cut.events + tl.cut.previews > 0 ? ' data-cut="1"' : ''}>
<ol class="turns" id="steps">
${items.join('\n')}
</ol>${hasPreviews ? '\n<div class="pane-col"><aside class="pane" aria-label="The file a step wrote" hidden></aside></div>' : ''}
</div>`;
}

/**
 * The readout under a chart: the values at one time, one fixed slot a column of the values table, filled
 * here with the first listed time. With the script, a pointer over the chart or the range input moves it
 * through the table's rows by changing the text of the slots alone, so nothing around it moves. Without
 * the script the style sheet does not show it: the table under it says the same.
 */
function readoutHtml(view: ScenarioView, name: string): string {
  if (view.rows.length === 0) return '';
  const first = view.rows[0];
  const next = view.rows.length > 1 ? view.rows[1].t : view.rowsUntil;
  const when = `From ${fmtValue(first.t)} s${next === null ? ' on' : ` until ${fmtValue(next)} s`}`;
  const last = view.columns.length - 1;
  // The longest text the last slot will hold, laid out unseen in the same place, so the slot is as tall from the start as it will ever be.
  const longest = view.rows.reduce((a, r) => ((r.cells[last] ?? '').length > a.length ? r.cells[last] : a), '');
  const slots = view.columns.map((c, k) => `<span class="ro-item${k === last ? ' ro-held' : ''}"><span class="ro-name">${t(c, 120)}</span> <b data-slot>${first.cells[k] === '' || first.cells[k] === undefined ? 'none' : t(first.cells[k], 300)}</b>${k === last && longest !== '' ? `<span class="ro-sizer" aria-hidden="true">${t(longest, 300)}</span>` : ''}</span>`).join('');
  const range = view.rows.length < 2 ? '' : `<label class="scrub-range"><span class="scrub-label">Step through the changes<span class="vh"> of scenario ${esc(shortName(name))}</span></span><input type="range" min="0" max="${view.rows.length - 1}" step="1" value="0" aria-valuetext="${esc(when)}"></label>`;
  return `<div class="scrub" data-scrub>${range}<p class="readout"><span class="ro-time">${esc(when)}</span>${slots}</p></div>`;
}

/** One scenario: its chart (when the record holds state frames), where it places its controllers, and its checks. `view` is null for a scenario past MAX_PAGE_CHARTS. */
function scenarioSection(ctx: PageContext, s: ScenarioResult, caps: PageCaps, view: ScenarioView | null): string {
  const name = bound(String(s.scenario), 200);
  const replay = (s as Record<string, unknown>).replay;
  const sc = typeof replay === 'object' && replay !== null ? (replay as Record<string, unknown>).scenario : null;
  const title = typeof sc === 'object' && sc !== null && typeof (sc as Record<string, unknown>).title === 'string' ? ((sc as Record<string, unknown>).title as string) : null;
  const { shown, note } = shownChecks(s.checks, caps.checks);
  const rows = shown.map((c) => `<tr><th scope="row">${t(String(c.check))}</th><td><span class="result result-${c.pass ? 'pass' : 'fail'}">${c.pass ? 'pass' : 'fail'}</span></td><td>${valueBlock(c.observed)}</td><td>${valueBlock(c.expected)}</td></tr>`).join('\n');
  const failing = s.checks.filter((c) => c.pass !== true).length;
  let drawing: string;
  if (view !== null) {
    const map = placementMap(view);
    const frames = view.rows.length === 0 ? '' : `<details class="frames"><summary>Values at each change</summary>${scrollBox(`Values of scenario ${shortName(name)}`, `<table class="plain frames-table"${view.rowsUntil === null ? '' : ` data-until="${esc(String(view.rowsUntil))}"`}>
${caption(ctx, `Scenario ${name}: the charted values at each time one of them changes`)}
<thead><tr><th scope="col">Time (s)</th>${view.columns.map((c) => `<th scope="col">${t(c, 120)}</th>`).join('')}</tr></thead>
<tbody>
${view.rows.map((r) => `<tr data-t="${esc(String(r.t))}"><th scope="row">${esc(fmtValue(r.t))}</th>${r.cells.map((c) => `<td>${c === '' ? '' : t(c, 300)}</td>`).join('')}</tr>`).join('\n')}
${view.rowsUntil === null ? '' : `<tr class="not-listed"><th scope="row">${esc(fmtValue(view.rowsUntil))}</th><td colspan="${view.columns.length}">Values from this time on are not listed (a limit; see the note above).</td></tr>\n`}</tbody>
</table>`)}</details>`;
    const drawn = view.controllers.length > 0 || view.steps.length > 0;
    drawing = !drawn
      ? ''
      : `<div class="scene${map === null ? '' : ' has-map'}">${scrollBox(`Chart of scenario ${shortName(name)}`, scenarioChart(view, `Scenario ${shortName(name)} over ${fmtValue(view.duration)} seconds: attribute values, effects held and checks. The table under the chart lists the same values.`))}${map === null ? '' : `<figure class="map">${map}${placementLegend(view)}<figcaption>Where the scenario places its controllers, seen from above: ${esc(placementWords(view))}.</figcaption></figure>`}</div>`;
    drawing += `${drawn ? readoutHtml(view, name) : ''}${view.notes.length > 0 ? `<p class="note">${esc(view.notes.join('; '))}.</p>` : ''}${frames}`;
  } else drawing = `<p class="note">No chart for this scenario: this page draws the first ${MAX_PAGE_CHARTS} (limit MAX_PAGE_CHARTS). Its checks are below.</p>`;
  const table = `${scrollBox(`Checks of scenario ${shortName(name)}`, `<table class="plain checks">
${caption(ctx, `Scenario ${name}: ${s.status}, ${s.pass ? 'pass' : 'fail'}`)}
<thead><tr><th scope="col">Check</th><th scope="col">Result</th><th scope="col">Observed</th><th scope="col">Expected</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>`)}${note === null ? '' : `\n<p class="note">${esc(note)}</p>`}`;
  return `<article class="scenario scenario-${s.pass ? 'pass' : 'fail'}">
<h3><span class="result result-${s.pass ? 'pass' : 'fail'}">${s.pass ? 'pass' : 'fail'}</span> <bdi>${esc(name)}</bdi>${s.status === 'graded' ? '' : ` <span class="sub">${esc(s.status)}</span>`}</h3>
${title === null ? '' : `<p class="scenario-title">${t(title, 300)}</p>`}
${drawing}
<details class="checks-box"${failing > 0 ? ' open' : ''}><summary>${plural(s.checks.length, 'check')}: ${failing === 0 ? 'all passed' : `${failing} failed`}</summary>
${table}
</details>
</article>`;
}

/** The one sentence that says which runs keep their replays, with a link to the published archives when the build knows where they are. */
export function detailRule(archives: string | null): string {
  return `<p class="note">${DETAIL_RULE}${archives === null ? '' : ` (<a href="${esc(archives)}">download the archives</a>)`}.</p>`;
}

/**
 * How much of a run its page shows. `full`: the charts and the replay links. `light`: the facts, the checks
 * and the files only; `archives` is where the complete records are (or null when the build was not told).
 */
export type RunDetail = { kind: 'full'; archives: string | null } | { kind: 'light'; archives: string | null };
export const FULL_DETAIL: RunDetail = { kind: 'full', archives: null };

export function runPage(ctx: PageContext, run: RunEntry, taskSlug: string, files: AgentFile[], filesNote: string | null, replays: ReplayRef[], caps: PageCaps = PAGE_CAPS, timeline: TimelineView = NO_TIMELINE, detail: RunDetail = FULL_DETAIL): string {
  const light = detail.kind === 'light';
  const r: ResultRecord = run.record;
  const checks = run.checks;
  const graded = gradedOf(r);
  const reasons = notCountedReasons(r);
  const stopped = failedStage(r);
  const counted = run.outcome === 'runner_failure'
    ? `<div class="verdict-box counted-no"><p class="verdict-q">Does it count?</p><p class="verdict-a">${badge('runner_failure')}</p><p>No. It is left out of the pass rate, because:</p>${listOf(reasons, MAX_LIST_ITEMS, 'reasons')}</div>`
    : run.outcome === 'unsupported'
      ? `<div class="verdict-box counted-no"><p class="verdict-q">Does it count?</p><p class="verdict-a">${badge('unsupported')}</p><p>It is counted in its own column and left out of the pass rate.</p></div>`
      : `<div class="verdict-box counted-yes"><p class="verdict-q">Does it count?</p><p class="verdict-a">${badge(run.outcome)}</p><p>Yes. It counts in the pass rate as a ${run.outcome === 'pass' ? 'pass' : 'fail'}.</p></div>`;
  const cap = r.run.max_cost_usd;
  const tiles = `<dl class="tiles">
<div><dt>Cost</dt><dd>${fmtCost(r.run.cost_usd)}</dd><dd class="sub">${cap === null ? 'no cost cap' : `cost cap ${esc(fmtCap(cap))}${r.run.exit === 'budget' ? ': stopped at the cap' : ''}`}</dd></div>
<div><dt>Time</dt><dd>${fmtTime(r.run.wall_time_s)}</dd><dd class="sub">${r.run.turns === null ? 'turns not reported' : plural(r.run.turns, 'turn')}</dd></div>
<div><dt>Tokens</dt><dd>${r.run.tokens === null ? 'n/a' : fmtNum(totalTokens(r))}</dd><dd class="sub">${r.run.tokens === null ? 'not reported' : esc(fmtBreakdown(tokenBreakdown(r)))}</dd></div>
<div><dt>Exit</dt><dd>${t(r.run.exit)}</dd><dd class="sub">${r.run.exit === 'ok' ? 'the agent ended by itself' : r.run.exit === 'budget' || r.run.exit === 'timeout' ? 'graded on what it left' : 'see the run record below'}</dd></div>
</dl>`;
  const stageItems = STAGES.map((s) => `<li class="stage stage-${r.grade.stages[s].status.replace('_', '-')}"><span class="stage-name">${s}</span><span class="stage-status">${esc(r.grade.stages[s].status.replace('_', ' '))}</span></li>`).join('');
  const stages = STAGES.map((s) => {
    const st = r.grade.stages[s];
    return `<tr><th scope="row">${s}</th><td>${esc(st.status.replace('_', ' '))}</td><td>${st.failures.length === 0 ? none() : `<ul class="tight">${st.failures.slice(0, caps.failures).map((f) => `<li>${t(f)}</li>`).join('')}${st.failures.length > caps.failures ? `<li class="note">[truncated: showing ${caps.failures} of ${st.failures.length} failures; ${st.failures.length - caps.failures} more not shown]</li>` : ''}</ul>`}</td></tr>`;
  }).join('\n');
  const scenarios = r.grade.scenarios;
  const scenNote = scenarios.length > caps.scenarios ? `<p class="note">truncated: showing ${caps.scenarios} of ${scenarios.length} scenarios; ${scenarios.length - caps.scenarios} more not shown. The behaviour check count above covers every scenario.</p>\n` : '';
  const views = light ? [] : scenarios.slice(0, caps.scenarios).map((s, i) => (i < MAX_PAGE_CHARTS ? scenarioView(s) : null));
  // A light page names each scenario's result and check counts; the checks themselves are in the published records.
  const lightList = () => `<p class="note">This run keeps a short page: each scenario's result and check counts, with no chart, check table or replay.</p>\n<ul class="tight">${scenarios.slice(0, caps.scenarios).map((s) => {
    const failing = s.checks.filter((c) => c.pass !== true).length;
    return `<li><span class="result result-${s.pass ? 'pass' : 'fail'}">${s.pass ? 'pass' : 'fail'}</span> <bdi>${esc(bound(String(s.scenario), 200))}</bdi>: ${plural(s.checks.length, 'check')}, ${failing === 0 ? 'all passed' : `${failing} failed`}</li>`;
  }).join('')}</ul>`;
  const scen = scenarios.length === 0 ? '' : light ? scenNote + lightList() : scenNote + chartLegend(views.filter((v) => v !== null)) + scenarios.slice(0, caps.scenarios).map((s, i) => scenarioSection(ctx, s, caps, views[i])).join('\n');
  const noScenario = `<p class="empty-state">No scenario was played.${stopped !== null && stopped !== 'behaviour' ? ` The ${stopped} stage did not pass, and a stage after a failing one is not run.` : ''}</p>`;
  const replayHtml = light
    ? `<p>Replay: not kept for this run.</p>${detailRule(detail.archives)}`
    : replays.length === 0 || replays.every((x) => x.href === null)
    ? `<p>Replay: not available yet</p>${detailRule(detail.archives)}`
    : `${detailRule(detail.archives)}<ul>${replays.map((x) => `<li>${bdi(x.scenario, 200)}: ${x.href === null ? 'not available yet' : `<a href="${esc(x.href)}">Replay this scenario</a>`}</li>`).join('')}</ul>`;
  const fileHtml = files.map((f) => `<details class="file"${files.length <= 3 ? ' open' : ''}><summary><code>${t(f.rel, 300)}</code></summary>${f.note ? `<p class="note">${esc(f.note)}</p>` : ''}${f.text === null ? '' : codeBlock(f.rel, f.text)}</details>`).join('\n');
  const flags = run.flags.length === 0 ? '<p>None.</p>' : `<ul class="tight">${run.flags.map((f) => `<li>${t(f)}</li>`).join('')}</ul>`;
  const unexpected = r.run.context?.unexpected ?? [];
  return page(ctx, `${bound(r.task, 200)} with ${bound(run.config, 200)}`, `<p class="crumbs"><a href="../index.html">Results</a> <span aria-hidden="true">/</span> <a href="../tasks/${taskSlug}.html">${bdi(r.task, 200)}</a></p>
<h1>${bdi(r.task, 200)} <span class="h1-sub">${bdi(run.config, 300)}</span></h1>
<p class="run-id">Run <code>${t(run.rel, 300)}</code></p>
<div class="verdict">
<div class="verdict-box found-${graded.replace('_', '-')}"><p class="verdict-q">What the grader found</p><p class="verdict-a"><span class="result result-${graded.replace('_', '-')}">${GRADED_LABEL[graded]}</span></p><p>${esc(foundWords(r, checks))}</p></div>
${counted}
</div>
${tiles}
<nav class="toc" aria-label="On this page"><a href="#stages">Grade stages</a><a href="#timeline">What the agent did</a><a href="#behaviour">Behaviour</a><a href="#files">Files</a><a href="#record">Run record</a></nav>
<section>
<h2 id="stages">Grade stages</h2>
<ol class="stages">${stageItems}</ol>
<div class="scroll" data-label="Stages table"><table class="plain">
${caption(ctx, 'Grade stages in order; a stage after a failing one is not run.')}
<thead><tr><th scope="col">Stage</th><th scope="col">Status</th><th scope="col">Failures</th></tr></thead>
<tbody>
${stages}
</tbody>
</table></div>
</section>
<section>
<h2 id="timeline">What the agent did</h2>
${light ? '<p>Not shown for this run. Its timeline is in the published records.</p>' : timelineSection(timeline)}
</section>
<section>
<h2 id="behaviour">Behaviour checks</h2>
${scen || noScenario}
<h3>Replay</h3>
${replayHtml}
</section>
<section>
<h2 id="files">Files the agent wrote</h2>
${filesNote ? `<p class="note">${esc(filesNote)}</p>` : ''}${fileHtml || '<p>None kept in the results directory.</p>'}
</section>
<section>
<h2 id="record">Run record</h2>
<h3>Flags</h3>
${flags}
<div class="scroll" data-label="Run record table"><table class="plain">
${caption(ctx, 'Run')}
<tbody>
<tr><th scope="row">Task</th><td><a href="../tasks/${taskSlug}.html">${t(r.task)}</a></td></tr>
<tr><th scope="row">${COLUMNS.config}</th><td>${t(run.config)}</td></tr>
<tr><th scope="row">Reported model</th><td>${t(r.run.reported_model)}</td></tr>
<tr><th scope="row">Outcome</th><td>${badge(run.outcome)}</td></tr>
<tr><th scope="row">Grader</th><td>${gradedBadge(graded)}</td></tr>
<tr><th scope="row">Behaviour checks passed</th><td>${checksText(checks, r.grade.stages.behaviour.status !== 'not_run')}</td></tr>
${r.grade.project ? `<tr><th scope="row">Project step</th><td>request: ${t(String(r.grade.project.request).replaceAll('_', ' '))}, regressions: ${t(String(r.grade.project.regressions).replaceAll('_', ' '))}</td></tr>` : ''}
<tr><th scope="row">Tokens</th><td>${r.run.tokens === null ? 'n/a' : `${fmtNum(totalTokens(r))} (${fmtBreakdown(tokenBreakdown(r))})`}</td></tr>
<tr><th scope="row">Token source</th><td>${tokenSourceCell(r)}</td></tr>
<tr><th scope="row">Permissions</th><td>${permissionsCell(r)}</td></tr>
<tr><th scope="row">Cost</th><td>${fmtCost(r.run.cost_usd)}</td></tr>
<tr><th scope="row">Driver built-ins</th><td>${builtinsCell(r)}</td></tr>
<tr><th scope="row">Cost cap</th><td>${cap === null ? none() : esc(fmtCap(cap))}</td></tr>
<tr><th scope="row">Time</th><td>${fmtTime(r.run.wall_time_s)}</td></tr>
<tr><th scope="row">Turns</th><td>${r.run.turns === null ? 'n/a' : fmtInt(r.run.turns)}</td></tr>
<tr><th scope="row">Exit</th><td>${t(r.run.exit)}</td></tr>
<tr><th scope="row">Error</th><td>${r.run.error === null ? none() : `<pre>${t(r.run.error)}</pre>`}</td></tr>
<tr><th scope="row">Leak check</th><td>${leakCell(r)}</td></tr>
<tr><th scope="row">Context the runner did not give</th><td>${listOf(unexpected, MAX_LIST_ITEMS, 'items')}</td></tr>
</tbody>
</table></div>
</section>`);
}

/** One task: its public brief, and every run of it with what each cost. */
export function taskPage(ctx: PageContext, task: string, title: string | null, brief: string | null, note: string | null, runs: RunSummary[] = [], labels: Map<string, string> = new Map()): string {
  const rows = runs.map((r) => `<tr><th scope="row"><a class="run-link" href="../runs/${r.slug}.html">${configHtml(configView(labels.get(r.config_id) ?? r.config, r.config_parts))} <span class="cfg-rest">run <bdi>${t(r.rel, 300)}</bdi></span></a></th><td>${badge(r.outcome)}</td><td>${gradedBadge(r.graded)}</td><td>${checksText(r.checks, r.behaviour_run)}</td><td>${fmtCost(r.cost_usd)}</td><td>${fmtTime(r.wall_time_s)}</td><td>${fmtNum(r.tokens)}</td></tr>`).join('\n');
  return page(ctx, `task ${bound(task, 200)}`, `<p class="crumbs"><a href="../index.html">Results</a> <span aria-hidden="true">/</span> task</p>
<h1>Task ${bdi(task)}</h1>
${title === null ? '' : `<p class="lede">${t(title)}</p>`}
<section>
<h2>Brief</h2>
${note ? `<p class="note">${esc(note)}</p>` : ''}${brief === null ? '<p>The brief is not available.</p>' : `<pre class="brief">${esc(bound(brief, 20000))}</pre>`}
</section>
${runs.length === 0 ? '' : `<section>
<h2>Runs</h2>
<div class="scroll" data-label="Runs table"><table class="plain">
${caption(ctx, 'Every run of this task. Each row links to its run, named by the folder its record is in.')}
<thead><tr><th scope="col">${COLUMNS.config}</th><th scope="col">Outcome</th><th scope="col">Grader</th><th scope="col">Behaviour checks passed</th><th scope="col">Cost</th><th scope="col">Time</th><th scope="col">Tokens (all kinds)</th></tr></thead>
<tbody>
${rows}
</tbody>
</table></div>
</section>`}`);
}

/** The content rules, every one nested in `.bench`: the whole style sheet of a report set in a host page (`palette: 'host'`). */
export const CONTENT_STYLE = readFileSync(new URL('./assets/site.css', import.meta.url), 'utf8');
/** The standalone site's style sheet: its colours and page frame, then the content rules. */
export const STYLE = readFileSync(new URL('./assets/standalone.css', import.meta.url), 'utf8') + CONTENT_STYLE;
/** The style sheet a layout's pages load. */
export const styleFor = (layout: Layout | undefined): string => ((layout ?? PLAIN_LAYOUT).palette === 'host' ? CONTENT_STYLE : STYLE);
/** The site's one script: a playhead on each chart and a file viewer beside the timeline. The pages read whole without it. */
export const SCRIPT = readFileSync(new URL('./assets/site.js', import.meta.url), 'utf8');
