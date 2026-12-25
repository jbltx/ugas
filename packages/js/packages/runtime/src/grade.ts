// The grading API: UGAS data plus a scenario in the spec's core conformance format in, per-check
// pass or fail with observed and expected values out. Environment-neutral; `gradeScenarioDir`
// (src/node) reads a directory and hashes its files.
import { Ajv } from 'ajv';
import format from '@ugas/spec/conformance/core/format.schema.json' with { type: 'json' };
import spec from '@ugas/spec/package.json' with { type: 'json' };
import own from '../package.json' with { type: 'json' };
import { errorCode } from './errors.ts';
import type { Game, Issue } from './game.ts';
import type { ExecutionCalculation } from './gc/executions.ts';
import { expectedValue, judgeCoreExpectation, TOL } from './scenario/compare.ts';
import { playCoreScenario, snapshotSets, unsupportedPart, type ControllerState, type RunTrace } from './scenario/driver.ts';
import { duplicateNames } from './scenario/pack.ts';
import { ScenarioError, UNSUPPORTED, type CoreExpectation, type CoreScenario } from './scenario/types.ts';

export interface GradeOptions {
  /** The host's update step in seconds, > 0. Default: one jump per instant. */
  step?: number;
  /** Relative tolerance for attribute values and event times; not below 1e-9 (the default). */
  relTol?: number;
  /** Absolute tolerance for attribute values and event times; not below 1e-9 (the default). */
  absTol?: number;
  /**
   * Also give the run trace (`GradeResult.trace`) and record a state frame at every instant an
   * event is due. Default false.
   */
  trace?: boolean;
  /**
   * Execution Calculations by `calculatorClass` (§9.5, §15.5), registered on the scenario's group.
   * An effect naming one not given grades as `unsupported`. Only the names are recorded
   * (`replay.options.calculations`). A name an inline `roll` takes is `scenario-invalid`.
   */
  calculations?: Readonly<Record<string, ExecutionCalculation>>;
}

export type GradeErrorCode =
  | 'data-invalid' | 'data-refused' | 'not-implemented' | 'scenario-invalid' | 'scenario-missing' | 'runtime-error';

export interface GradeError {
  stage: 'data' | 'scenario' | 'runtime';
  code: GradeErrorCode;
  message: string;
  issues?: Issue[];
}

export interface GradeCheck {
  index: number;
  check: string;
  pass: boolean;
  expected: object;
  observed: object | null;
  diffs: { path: string; expected: unknown; observed: unknown }[];
}

export interface GradeResult {
  scenario: string;
  status: 'graded' | 'unsupported' | 'error';
  error?: GradeError;
  pass: boolean;
  observations: object[] | null;
  checks: GradeCheck[];
  /**
   * @deprecated Use `trace`, the spec's run trace. Kept unchanged for results saved in this shape.
   * Every controller's state at each instant the scenario visits (also at every event's instant
   * with `options.trace`).
   */
  states: { at: number; controllers: Record<string, ControllerState> }[];
  /**
   * Grants the runtime refused while creating the scenario's controllers (§4.3), in controller then
   * configuration order; `controller` is the scenario's id for it (`''` for a single controller).
   * Always present, empty when none.
   */
  refusedGrants: RefusedGrantRecord[];
  /**
   * @deprecated Use `trace`, the spec's run trace. Kept unchanged for results saved in this shape.
   * Every controller's effect events, in processing order.
   */
  events: { at: number; controller: string; effect: string; event: string }[];
  /**
   * The run trace (`@ugas/spec/conformance/core/trace.schema.json`): every event in processing
   * order, each with the complete state after it. Only with `options.trace` and a run that was
   * executed, and none for a scene the runtime refused.
   */
  trace?: RunTrace;
  replay: {
    format: 'ugas-js/grade@1';
    scenario: unknown;
    files: { path: string; sha256: string }[];
    options: { step: number | null; relTol: number; absTol: number; trace: boolean; calculations: string[] };
  };
  runtime: RuntimeInfo;
}

export interface RefusedGrantRecord { controller: string; ability: string; code: string; reason: string }

export interface RuntimeInfo { name: '@ugas/runtime'; version: string; spec: string }

/** This runtime and the version of the `@ugas/spec` it runs with. */
export function runtimeInfo(): RuntimeInfo {
  return { name: '@ugas/runtime', version: own.version, spec: spec.version };
}

const validateFormat = new Ajv({ strict: false, allErrors: true }).compile(format);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** How the data was obtained: its issues when loaded from files, and the files' hashes. */
export interface GradeSource { issues?: Issue[]; files?: { path: string; sha256: string }[] }

/**
 * Grades `game` against one scenario. Never throws for bad data, a bad scenario or an unsupported
 * part; throws a RangeError only for invalid `options`. The result is deterministic: the same
 * data, scenario and options give a byte-identical `JSON.stringify(result)`.
 */
export function gradeScenario(game: Game, scenario: unknown, options: GradeOptions = {}): GradeResult {
  return gradeWith(game, scenario, options, {});
}

/** @internal `gradeScenario` with the issues and file hashes of a loaded directory. */
export function gradeWith(game: Game, scenario: unknown, options: GradeOptions, source: GradeSource): GradeResult {
  const step = options.step;
  if (step !== undefined && !(step > 0 && Number.isFinite(step)))
    throw new RangeError(`step must be a finite number > 0, got ${step}`);
  const tol = (v: number | undefined, name: string) => {
    if (v === undefined) return TOL;
    if (typeof v !== 'number' || Number.isNaN(v)) throw new RangeError(`${name} must be a number, got ${v}`);
    return Math.max(TOL, v);
  };
  const relTol = tol(options.relTol, 'relTol');
  const absTol = tol(options.absTol, 'absTol');
  const trace = options.trace === true;

  const id = isObj(scenario) && typeof scenario.id === 'string' ? scenario.id : '';
  const expect: unknown[] = isObj(scenario) && Array.isArray(scenario.expect) ? scenario.expect : [];
  const base = {
    replay: {
      format: 'ugas-js/grade@1' as const, scenario, files: [...(source.files ?? [])],
      options: { step: step ?? null, relTol, absTol, trace, calculations: Object.keys(options.calculations ?? {}).sort() },
    },
    runtime: runtimeInfo(),
  };

  let refusedGrants: RefusedGrantRecord[] = [];
  const stop = (status: 'unsupported' | 'error', error: GradeError): GradeResult => ({
    scenario: id, status, error, pass: false, observations: null,
    checks: expect.map((e, index) => ({
      index, check: isObj(e) && typeof e.check === 'string' ? e.check : '', pass: false,
      expected: isObj(e) ? expectedValue(e as unknown as CoreExpectation) : {}, observed: null, diffs: [],
    })),
    states: [], refusedGrants, events: [], ...base,
  });

  const inline = isObj(scenario) && scenario.world !== undefined && scenario.pack === undefined;
  if (!inline && source.issues?.length)
    return stop('error', { stage: 'data', code: 'data-invalid', message: `the data has ${source.issues.length} issue(s)`, issues: source.issues });
  if (!validateFormat(scenario)) {
    const issues = (validateFormat.errors ?? []).map((e) => ({ path: e.instancePath || '/', message: e.message ?? 'is invalid' }));
    return stop('error', { stage: 'scenario', code: 'scenario-invalid', message: 'the scenario does not match the core conformance format', issues });
  }
  const s = scenario as unknown as CoreScenario;
  if (!inline) {
    const dup = duplicateNames(game);
    if (dup.length) return stop('error', { stage: 'data', code: 'data-refused', message: 'two entities of one type share a Name', issues: dup });
  }
  const part = unsupportedPart(s);
  if (part) return stop('unsupported', { stage: 'scenario', code: 'not-implemented', message: `the scenario driver does not run ${part}` });

  let play;
  try {
    play = playCoreScenario(s, {
      game, ...(step !== undefined && { step }), trace,
      ...(options.calculations && { calculations: options.calculations }),
      onControllers: (gcs) => {
        refusedGrants = [...gcs].flatMap(([controller, gc]) => gc.refusedGrants().map((r) => ({ controller, ...r })));
      },
    });
  } catch (e) {
    if (e instanceof ScenarioError) return stop('error', { stage: 'scenario', code: e.code, message: e.message });
    const code = errorCode(e);
    if (code === 'not-implemented' || code === 'unknown-calculation') return stop('unsupported', { stage: 'data', code: 'not-implemented', message: messageOf(e) });
    if (code === 'data-refused') return stop('error', { stage: 'data', code, message: messageOf(e) });
    return stop('error', { stage: 'runtime', code: 'runtime-error', message: messageOf(e) });
  }
  if (play === UNSUPPORTED) return stop('unsupported', { stage: 'scenario', code: 'not-implemented', message: 'the scenario driver does not run this scenario' });

  // A `saved` check compares the snapshot's Attribute Sets with the ones the scenario registers.
  const sets = s.expect.some((e) => e.check === 'saved') ? snapshotSets(s, game) : undefined;
  const checks = s.expect.map((e, index): GradeCheck => {
    const observed = play.observations[index]!;
    const { diffs } = judgeCoreExpectation(e, observed, { relTol, absTol }, sets, s);
    return { index, check: e.check, pass: diffs.length === 0, expected: expectedValue(e), observed, diffs };
  });
  return {
    scenario: id, status: 'graded', pass: checks.every((c) => c.pass), observations: play.observations, checks,
    states: play.states, refusedGrants, events: play.events, ...(play.trace && { trace: play.trace }), ...base,
  };
}
