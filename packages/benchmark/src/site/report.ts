// The report as another page reads it: each value of the leaderboard as text, made by the one formatter
// the report's own pages use, with the raw number beside it, and the words that go with the numbers.
// Pure: no file access. A host page shows these texts as they are and never formats a number itself.
import { capWords, partsPrefix, RUNNER_FAILURE_MEANS, UNSUPPORTED_MEANS, type ConfigParts, type ProjectRow, type RunSummary, type SiteData } from './model.ts';

/** What stands for a value no run recorded. */
export const NOT_AVAILABLE = 'n/a';
export const fmtInt = (n: number | null): string => (n === null ? NOT_AVAILABLE : String(Math.round(n)));
/** A whole number with a comma every three digits, whatever the machine's locale. */
export const fmtNum = (n: number | null): string => (n === null ? NOT_AVAILABLE : String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','));
export const fmtCost = (n: number | null): string => (n === null ? NOT_AVAILABLE : `$${n.toFixed(4)}`);
export const fmtTime = (n: number | null): string => (n === null ? NOT_AVAILABLE : `${n.toFixed(1)} s`);
/** A share between 0 and 1 as a whole percentage. */
export const fmtPercent = (rate: number | null): string => (rate === null ? NOT_AVAILABLE : `${Math.round(rate * 100)}%`);
/** Passed runs over graded runs (passed plus failed), as the leaderboard writes them. */
export const fmtPassed = (p: { numerator: number; denominator: number }): string => `${p.numerator} / ${p.denominator}`;
/** The pass rate by task with its 95% interval, such as `85% (63 to 95)`; null when no run was passed or failed. */
export function fmtByTask(rate: number | null, interval: [number, number] | null): string | null {
  if (rate === null || interval === null) return null;
  return `${fmtPercent(rate)} (${Math.round(interval[0] * 100)} to ${Math.round(interval[1] * 100)})`;
}

/**
 * A configuration label in its parts. `model` and `rest` are the label cut after the model, so
 * `model, rest` is always the whole label. `agent` and `cap` are the next two parts; `extra` is what the
 * label says after them (the words that tell two configurations apart, `no skills`, a digest).
 * A label that does not start with its record's parts (one cut for length) is kept whole as `model`.
 */
export interface ConfigView { label: string; model: string; agent: string | null; cap: string | null; extra: string | null; rest: string | null }
export function configView(label: string, parts: ConfigParts | undefined): ConfigView {
  const whole: ConfigView = { label, model: label, agent: null, cap: null, extra: null, rest: null };
  if (parts === undefined) return whole;
  const prefix = partsPrefix(parts);
  if (!label.startsWith(prefix)) return whole;
  const tail = label.slice(prefix.length);
  const extra = tail.startsWith(', ') ? tail.slice(2) : tail.trim();
  return { label, model: parts.model, agent: parts.agent, cap: parts.cap, extra: extra === '' ? null : extra, rest: label.slice(parts.model.length + 2) };
}

/** One row of the leaderboard: the raw values, and `text`, the same values as every page shows them. */
export interface LeaderboardEntry {
  config_id: string;
  /** The whole label, as `data.json` has it. */
  label: string;
  /** The model with its effort. */
  model: string;
  /** The agent program and its version; null when the label could not be split. */
  agent: string | null;
  /** The cost cap as money, such as `$1.50`; null when the runs had none. */
  cap: string | null;
  /** What the label says after the model, the agent and the cap; null when nothing. */
  extra: string | null;
  runs: number;
  /** Passed runs, and graded runs: passed plus failed. Unsupported runs and runner failures are in neither. */
  passed: number;
  graded: number;
  pass_rate: number | null;
  task_pass_rate: number | null;
  pass_interval: [number, number] | null;
  median_cost_usd: number | null;
  median_wall_time_s: number | null;
  median_tokens: number | null;
  text: {
    /** Everything the label says after the model, on one line: the agent, the cap, and `extra`. Null when the label could not be split. */
    rest: string | null;
    /** The cap in words, such as `cost cap $1.50`; null when the runs had none. */
    cap: string | null;
    passed_graded: string;
    pass_rate: string;
    /** Such as `85% (63 to 95)`: the pass rate by task and its 95% interval. Null when no run was passed or failed. */
    by_task: string | null;
    median_cost: string;
    median_time: string;
    median_tokens: string;
  };
}

/** The column names of the leaderboard, wherever it is shown. */
export const COLUMNS = {
  config: 'Model and agent',
  runs: 'Runs',
  passed: 'Passed / graded',
  pass_rate: 'Pass rate',
  unsupported: 'Unsupported',
  runner_failures: 'Runner failures',
  checks: 'Behaviour checks passed',
  cost: 'Median cost',
  time: 'Median time',
  tokens: 'Median tokens (all kinds)',
} as const;

/** How many of the published runs are of each kind of task. */
export interface TaskKinds { authoring: number; repair: number; project?: number }

const WRITES = 'Each agent gets a short brief and writes the rules of a small game, its attributes, abilities and effects, as UGAS entity files.';
const REPAIRS = 'Each agent gets a bug report and the rules of a small game with a fault, as UGAS entity files, and fixes them.';
const ALSO_REPAIRS = 'In a repair task it gets a bug report and files with a fault instead, and fixes them.';
const PROJECTS = 'In a project task it gets one request to change a small game that already works, and must not break what worked before.';
const GRADES = 'A grader checks the files, then plays hidden scenarios against them in a headless runtime to see whether the game behaves as the brief asked. Every run shows what the agent did, what it wrote and what it cost.';

/**
 * The question the report answers and the paragraph under it. They name repair only when the data holds
 * a repair run, and writing only when it holds a run that is not one; with no run they describe an
 * authoring task, the kind every first batch is.
 */
export function introText(kinds: TaskKinds): { title: string; intro: string } {
  const repair = kinds.repair > 0;
  const authoring = kinds.authoring > 0 || !repair;
  const project = (kinds.project ?? 0) > 0;
  if (project && kinds.authoring === 0 && !repair) return { title: 'How well do coding agents change a small game?', intro: `Each agent gets one request to change a small game that already works, written as UGAS entity files, and must not break what worked before. ${GRADES}` };
  return {
    title: `How well do coding agents ${authoring && repair ? 'write and repair' : repair ? 'repair' : 'write'} gameplay data?`,
    intro: `${authoring ? WRITES : REPAIRS}${authoring && repair ? ` ${ALSO_REPAIRS}` : ''}${project ? ` ${PROJECTS}` : ''} ${GRADES}`,
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Which runs keep their replays, in one sentence. */
export const DETAIL_RULE = 'Replays are kept for every failed run and for one passing run per task; the complete records are in the published archives';
/** What a site with no run says. */
export const EMPTY_HEAD = 'No results are published yet.';
export const EMPTY_REST = 'The first batches are calibration runs: they check the runner and the grader, not the models.';
/** What every page of the report says about what it loads. */
export const LOADS_NOTHING = 'These pages load nothing from another site.';

/** The words of the report, one source for every page that shows a part of it. */
export interface ReportText {
  title: string;
  intro: string;
  /** How many runs, tasks and configurations; null with no run. */
  tally: string | null;
  /** What to say when no result is published. */
  empty: { head: string; rest: string };
  columns: typeof COLUMNS;
  /** The rules the numbers follow, each one sentence or two. */
  rules: { order: string; pass_rate: string; pass_interval: string; not_counted: string; tokens: string; runner_failure: string; unsupported: string; detail: string; projects: string };
}

/** Where project runs are counted, in one sentence. */
export const PROJECTS_RULE = 'Project steps are reported per game in their own section: they are counted in the number of runs above, but not in the leaderboard, its pass rates or the task table.';
/** What the two project rates mean. */
export const PROJECT_RATES_RULE = 'A step passes when its request is done and nothing broken. Request done is the share of runs whose new scenarios pass; nothing broken is the share whose earlier scenarios still pass. Each rate leaves out runs whose set was not run or unsupported, and runner failures.';

/** One configuration's project numbers, raw and as every page writes them. */
export interface ProjectEntry {
  config_id: string;
  label: string;
  model: string;
  rest: string | null;
  runs: number;
  pass_rate: number | null;
  request_rate: number | null;
  regressions_rate: number | null;
  median_cost_usd: number | null;
  median_wall_time_s: number | null;
  median_tokens: number | null;
  text: { rest: string | null; passed_graded: string; pass_rate: string; request: string; regressions: string; median_cost: string; median_time: string; median_tokens: string };
}
/** A game's project numbers: per step, and over all its steps. */
export interface ProjectReport { game: string; title: string | null; steps: Array<{ step: string; task: string; entries: ProjectEntry[] }>; totals: ProjectEntry[] }

export function projectEntry(r: ProjectRow, parts: ReadonlyMap<string, ConfigParts>): ProjectEntry {
  const v = configView(r.config, parts.get(r.config_id));
  const rate = (x: { numerator: number; denominator: number; rate: number | null }) => `${fmtPercent(x.rate)} (${fmtPassed(x)})`;
  return {
    config_id: r.config_id, label: r.config, model: v.model, rest: v.rest, runs: r.runs,
    pass_rate: r.pass_rate.rate, request_rate: r.request.rate, regressions_rate: r.regressions.rate,
    median_cost_usd: r.median_cost_usd, median_wall_time_s: r.median_wall_time_s, median_tokens: r.median_tokens,
    text: {
      rest: v.rest, passed_graded: fmtPassed(r.pass_rate), pass_rate: fmtPercent(r.pass_rate.rate), request: rate(r.request), regressions: rate(r.regressions),
      median_cost: fmtCost(r.median_cost_usd), median_time: fmtTime(r.median_wall_time_s), median_tokens: fmtNum(r.median_tokens),
    },
  };
}

export function projectReports(data: Pick<SiteData, 'projects'>, parts: ReadonlyMap<string, ConfigParts>): ProjectReport[] {
  return data.projects.map((g) => ({
    game: g.game, title: g.title,
    steps: g.steps.map((s) => ({ step: s.step, task: s.task, entries: s.rows.map((r) => projectEntry(r, parts)) })),
    totals: g.totals.map((r) => projectEntry(r, parts)),
  }));
}

/** The report as a host page reads it. `data` is what `data.json` holds, apart from its `replay_page` field. */
export interface Report {
  format: 'ugas-benchmark/report@1';
  preview: boolean;
  /** True when no result is published. */
  empty: boolean;
  counts: { runs: number; tasks: number; configurations: number };
  kinds: TaskKinds;
  text: ReportText;
  /** One entry per configuration, in the leaderboard's order. Authoring and repair runs only. */
  leaderboard: LeaderboardEntry[];
  /** One entry per game with project runs. */
  projects: ProjectReport[];
  data: SiteData;
}

/** The entries of the leaderboard, from the site data and each configuration's parts. */
export function leaderboardEntries(data: Pick<SiteData, 'leaderboard'>, parts: ReadonlyMap<string, ConfigParts>): LeaderboardEntry[] {
  return data.leaderboard.map((r) => {
    const v = configView(r.config, parts.get(r.config_id));
    return {
      config_id: r.config_id, label: r.config, model: v.model, agent: v.agent, cap: v.cap, extra: v.extra,
      runs: r.runs, passed: r.pass_rate.numerator, graded: r.pass_rate.denominator,
      pass_rate: r.pass_rate.rate, task_pass_rate: r.task_pass_rate, pass_interval: r.pass_interval,
      median_cost_usd: r.median_cost_usd, median_wall_time_s: r.median_wall_time_s, median_tokens: r.median_tokens,
      text: {
        rest: v.rest, cap: v.cap === null ? null : capWords(v.cap),
        passed_graded: fmtPassed(r.pass_rate), pass_rate: fmtPercent(r.pass_rate.rate), by_task: fmtByTask(r.task_pass_rate, r.pass_interval),
        median_cost: fmtCost(r.median_cost_usd), median_time: fmtTime(r.median_wall_time_s), median_tokens: fmtNum(r.median_tokens),
      },
    };
  });
}

/** Each configuration's parts, from its runs: every run of one configuration has the same. */
export function partsByConfig(runs: Iterable<Pick<RunSummary, 'config_id' | 'config_parts'>>): Map<string, ConfigParts> {
  const m = new Map<string, ConfigParts>();
  for (const r of runs) if (r.config_parts !== undefined && !m.has(r.config_id)) m.set(r.config_id, r.config_parts);
  return m;
}

/** The report of these runs: `data` is `siteData` of the same runs. */
export function reportOf(data: SiteData, runs: RunSummary[]): Report {
  const kinds: TaskKinds = { authoring: runs.filter((r) => r.repair !== true && !r.project).length, repair: runs.filter((r) => r.repair === true).length, ...(runs.some((r) => r.project) ? { project: runs.filter((r) => !!r.project).length } : {}) };
  const counts = { runs: data.runs.length, tasks: data.tasks.length, configurations: data.configs.length };
  return {
    format: 'ugas-benchmark/report@1', preview: data.preview, empty: data.runs.length === 0, counts, kinds,
    text: {
      ...introText(kinds),
      tally: data.runs.length === 0 ? null : `${plural(counts.runs, 'run')} of ${plural(counts.tasks, 'task')} by ${plural(counts.configurations, 'configuration')} of model and agent.`,
      empty: { head: EMPTY_HEAD, rest: EMPTY_REST },
      columns: COLUMNS,
      rules: { order: data.config_order_rule, pass_rate: data.pass_rate_rule, pass_interval: data.pass_interval_rule, not_counted: data.not_counted_rule, tokens: data.token_total_rule, runner_failure: RUNNER_FAILURE_MEANS, unsupported: UNSUPPORTED_MEANS, detail: `${DETAIL_RULE}.`, projects: PROJECTS_RULE },
    },
    leaderboard: leaderboardEntries(data, partsByConfig(runs)),
    projects: projectReports(data, partsByConfig(runs)),
    data,
  };
}
