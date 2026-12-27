// A project game: a small game in `games/<game-id>/` and a series of requests against it. Each step's
// reference is the game after that request; step k starts from step k-1's reference (step 1 from
// `base`). A project task names one game and one step.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CALCULATIONS } from './calculations.ts';
import { measureProblem, splitExpect } from './grader/measure.ts';
import type { EntityRequirement } from './grader/types.ts';

export class GameError extends Error {
  override name = 'GameError';
}

export interface GameScenario { file: string; scenario: { id: string; expect: unknown[]; [key: string]: unknown } }

/** Game-wide (`game.json`) or per step (`step.json`): added to what the task requires. */
export interface Requirements { spec?: string[]; entities?: EntityRequirement[]; calculations?: string[] }

/** A `step.json`: its requirements, and the required entities it drops from those in force. */
export interface StepRequirements extends Requirements { removeEntities?: EntityRequirement[] }

export interface GameJson extends Requirements { id: string; title: string; pack: string; steps: string[] }

export interface LoadedStep {
  id: string;
  dir: string;
  brief: string;
  /** Directory that holds `<pack>/entities/`. */
  reference: string;
  scenarios: GameScenario[];
  retire: string[];
  alternatives: { id: string; root: string }[];
  requirements: StepRequirements;
  /** Directory that holds `<pack>/entities/` when the step has its own `seed/`: it starts from it instead of the previous step's reference. */
  seed?: string;
}

export interface LoadedGame {
  dir: string;
  game: GameJson;
  /** Directory that holds `<pack>/entities/`. */
  base: string;
  scenarios: GameScenario[];
  steps: LoadedStep[];
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const isDir = (p: string) => statSync(p, { throwIfNoEntry: false })?.isDirectory() === true;
const isFile = (p: string) => statSync(p, { throwIfNoEntry: false })?.isFile() === true;
const subdirs = (p: string) => (isDir(p) ? readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort() : []);

function readJson(path: string): Record<string, unknown> {
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new GameError(`${path}: cannot read JSON: ${(error as Error).message}`);
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new GameError(`${path}: not a JSON object`);
  return v as Record<string, unknown>;
}

const strings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string' && s !== '');

function requirements(json: Record<string, unknown>, path: string): Requirements {
  const out: Requirements = {};
  if (json.spec !== undefined) {
    if (!strings(json.spec)) throw new GameError(`${path}: "spec" must be a list of strings`);
    out.spec = json.spec as string[];
  }
  if (json.calculations !== undefined) {
    if (!strings(json.calculations)) throw new GameError(`${path}: "calculations" must be a list of strings`);
    for (const c of json.calculations as string[]) if (!Object.hasOwn(CALCULATIONS, c)) throw new GameError(`${path}: unknown calculation "${c}"`);
    out.calculations = json.calculations as string[];
  }
  if (json.entities !== undefined) {
    const ok = Array.isArray(json.entities) && json.entities.every((e) => typeof e?.kind === 'string' && typeof e?.name === 'string');
    if (!ok) throw new GameError(`${path}: "entities" must be a list of { kind, name }`);
    out.entities = json.entities as EntityRequirement[];
  }
  return out;
}

const entityKey = (e: EntityRequirement) => `${e.kind}\u0000${e.name}`;

/**
 * The required entities in force after each step of `chain`: the game's, then each step's in order,
 * a step entity replacing one of the same kind and name and `removeEntities` dropping one. Throws
 * when a step removes an entity that is not required at that point.
 */
export function chainEntities(game: Requirements, chain: { id: string; requirements: StepRequirements }[]): EntityRequirement[] {
  let entities = [...(game.entities ?? [])];
  for (const step of chain) {
    for (const e of step.requirements.removeEntities ?? []) {
      if (!entities.some((x) => entityKey(x) === entityKey(e))) throw new GameError(`step "${step.id}": removes ${e.kind} "${e.name}", which is not required`);
      entities = entities.filter((x) => entityKey(x) !== entityKey(e));
    }
    const added = new Set((step.requirements.entities ?? []).map(entityKey));
    entities = [...entities.filter((e) => !added.has(entityKey(e))), ...(step.requirements.entities ?? [])];
  }
  return entities;
}

/**
 * What step `chain.at(-1)` requires: the game's and that step's spec sections and calculations, and
 * the required entities accumulated along the whole chain (see `chainEntities`).
 */
export function mergeRequirements(game: Requirements, chain: { id: string; requirements: StepRequirements }[]): Required<Requirements> {
  const step = chain.at(-1)?.requirements ?? {};
  return {
    spec: [...new Set([...(game.spec ?? []), ...(step.spec ?? [])])],
    entities: chainEntities(game, chain),
    calculations: [...new Set([...(game.calculations ?? []), ...(step.calculations ?? [])])],
  };
}

function requireEntities(root: string, pack: string): void {
  if (!isDir(join(root, pack, 'entities'))) throw new GameError(`${root}: missing ${pack}/entities/`);
}

function readScenarios(dir: string, label: string, required: boolean): GameScenario[] {
  const files = isDir(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];
  if (required && files.length === 0) throw new GameError(`${dir}: holds no scenario`);
  const seen = new Set<string>();
  return files.map((f) => {
    const path = join(dir, f);
    const scenario = readJson(path) as GameScenario['scenario'];
    if (typeof scenario.id !== 'string' || !Array.isArray(scenario.expect)) throw new GameError(`${path}: not a scenario (needs id and expect)`);
    if (seen.has(scenario.id)) throw new GameError(`${path}: scenario id "${scenario.id}" appears twice in ${label}`);
    seen.add(scenario.id);
    if (splitExpect(scenario.expect) === null) throw new GameError(`${path}: every measure must come after the runtime checks`);
    for (const e of scenario.expect) {
      if (typeof e === 'object' && e !== null && 'measure' in e) {
        const problem = measureProblem(e);
        if (problem !== null) throw new GameError(`${path}: ${problem}`);
      }
    }
    return { file: `${label}/${f}`, scenario };
  });
}

export function loadGame(dir: string): LoadedGame {
  const abs = resolve(dir);
  const folder = abs.split(/[\\/]/).pop() ?? '';
  const path = join(abs, 'game.json');
  const json = readJson(path);
  const { id, title, pack, steps } = json;
  if (typeof id !== 'string' || id !== folder) throw new GameError(`${path}: id "${String(id)}" does not equal folder "${folder}"`);
  if (typeof title !== 'string' || title === '') throw new GameError(`${path}: needs a title`);
  if (typeof pack !== 'string' || !/^[a-z0-9_-]+$/.test(pack)) throw new GameError(`${path}: needs a pack name`);
  if (!Array.isArray(steps) || steps.length === 0 || !steps.every((s) => typeof s === 'string' && SLUG.test(s))) throw new GameError(`${path}: "steps" must be a non-empty list of step folder names`);
  if (steps.includes('base')) throw new GameError(`${path}: a step cannot be named "base", the label of the base scenarios`);
  if (new Set(steps).size !== steps.length) throw new GameError(`${path}: a step is listed twice`);
  for (const k of Object.keys(json)) if (!['id', 'title', 'pack', 'steps', 'spec', 'entities', 'calculations'].includes(k)) throw new GameError(`${path}: unknown field "${k}"`);
  const game: GameJson = { id, title, pack, steps: steps as string[], ...requirements(json, path) };

  const base = join(abs, 'base');
  requireEntities(base, pack);
  const scenarios = readScenarios(join(abs, 'scenarios'), 'base', true);
  const known = new Set(scenarios.map((s) => s.scenario.id));

  const loaded = game.steps.map((stepId): LoadedStep => {
    const sdir = join(abs, 'steps', stepId);
    if (!isDir(sdir)) throw new GameError(`${path}: step "${stepId}" has no folder steps/${stepId}`);
    const briefPath = join(sdir, 'brief.md');
    if (!isFile(briefPath)) throw new GameError(`${briefPath}: missing`);
    const reference = join(sdir, 'reference');
    requireEntities(reference, pack);
    const own = readScenarios(join(sdir, 'scenarios'), stepId, true);
    const retirePath = join(sdir, 'retire.json');
    let retire: string[] = [];
    if (isFile(retirePath)) {
      const r = readJson(retirePath).retire;
      if (!strings(r)) throw new GameError(`${retirePath}: "retire" must be a list of scenario ids`);
      retire = r as string[];
      for (const rid of retire) if (!known.has(rid)) throw new GameError(`${retirePath}: retires unknown scenario "${rid}"`);
    }
    const stepPath = join(sdir, 'step.json');
    let reqs: StepRequirements = {};
    if (isFile(stepPath)) {
      const sj = readJson(stepPath);
      for (const k of Object.keys(sj)) if (!['spec', 'entities', 'calculations', 'removeEntities'].includes(k)) throw new GameError(`${stepPath}: unknown field "${k}"`);
      reqs = requirements(sj, stepPath);
      if (sj.removeEntities !== undefined) {
        const ok = Array.isArray(sj.removeEntities) && sj.removeEntities.every((e) => typeof e?.kind === 'string' && typeof e?.name === 'string');
        if (!ok) throw new GameError(`${stepPath}: "removeEntities" must be a list of { kind, name }`);
        reqs.removeEntities = sj.removeEntities as EntityRequirement[];
      }
    }
    const alternatives = subdirs(join(sdir, 'alternatives')).map((a) => {
      const root = join(sdir, 'alternatives', a);
      requireEntities(root, pack);
      return { id: a, root };
    });
    const seedDir = join(sdir, 'seed');
    if (isDir(seedDir)) requireEntities(seedDir, pack);
    for (const s of own) known.add(s.scenario.id);
    return { id: stepId, dir: sdir, brief: readFileSync(briefPath, 'utf8'), reference, scenarios: own, retire, alternatives, requirements: reqs, ...(isDir(seedDir) ? { seed: seedDir } : {}) };
  });
  // Refuses a step that removes an entity not required at that point.
  try {
    chainEntities(game, loaded);
  } catch (error) {
    throw new GameError(`${path}: ${(error as Error).message}`);
  }
  return { dir: abs, game, base, scenarios, steps: loaded };
}

/** Every game under `gamesDir`, by id; none when the folder is missing. */
export function listGames(gamesDir: string): LoadedGame[] {
  return subdirs(gamesDir).map((name) => loadGame(join(gamesDir, name)));
}

export interface StepPlan {
  step: LoadedStep;
  /** The root the step starts from: its own `seed/` when it has one, else the previous step's reference, or `base` for the first. */
  seed: string;
  /** The base's and every earlier step's scenarios, less the retired ones and those a later step re-added. */
  regression: GameScenario[];
  /** The step's own scenarios. */
  request: GameScenario[];
}

/** What step `stepId` of the game starts from and is graded on. */
export function planStep(game: LoadedGame, stepId: string): StepPlan {
  const index = game.steps.findIndex((s) => s.id === stepId);
  if (index === -1) throw new GameError(`${game.dir}: game "${game.game.id}" has no step "${stepId}"`);
  const live = new Map<string, GameScenario>(game.scenarios.map((s) => [s.scenario.id, s]));
  for (const s of game.steps.slice(0, index + 1)) {
    for (const rid of s.retire) live.delete(rid);
    if (s === game.steps[index]) break;
    for (const sc of s.scenarios) live.set(sc.scenario.id, sc);
  }
  const step = game.steps[index]!;
  const own = new Set(step.scenarios.map((s) => s.scenario.id));
  // Base scenarios first, then each step's in order: the map keeps first-insertion order, so a re-added id moves to its step.
  const regression = [...live.values()].filter((s) => !own.has(s.scenario.id));
  const order = (s: GameScenario) => {
    const label = s.file.split('/')[0]!;
    return label === 'base' ? -1 : game.game.steps.indexOf(label);
  };
  regression.sort((a, b) => order(a) - order(b) || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return { step, seed: step.seed ?? (index === 0 ? game.base : game.steps[index - 1]!.reference), regression, request: step.scenarios };
}
