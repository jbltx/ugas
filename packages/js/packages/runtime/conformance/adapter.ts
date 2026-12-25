// The seam between the UGAS conformance corpora and this runtime. The core driver is the
// runtime's own (src/scenario/driver.ts, also behind the grading API); this file adds the corpus
// side: genre packs loaded by name from the installed spec package, and the behaviour corpus.
import { runCoreScenario as drive } from '../src/scenario/driver.ts';
import { UNSUPPORTED, type CoreObservation, type CoreScenario, type Json } from '../src/scenario/types.ts';
import { loadPack } from './pack.ts';
import { runAsyncFixture } from './async-model.ts';
import { runRngFixture } from './rng-model.ts';
import { runPredictionFixture } from './prediction-model.ts';

export {
  UNSUPPORTED,
  type ActivationOutcome, type CoreExpectation, type CoreObservation, type CoreScenario, type InlineController, type Outcome,
} from '../src/scenario/types.ts';

/** One fixture of conformance/behavior (see its README). */
export interface BehaviorFixture {
  version: number;
  id: string;
  description: string;
  model: 'async' | 'prediction' | 'rng';
  initial?: Record<string, Json>;
  steps: { op: string; args?: Record<string, Json>; expect?: Record<string, Json>; error?: string }[];
}

/** The model's observation after one step, plus `error` (null on success). */
export type BehaviorObservation = { error: string | null; [field: string]: Json };

export interface ConformanceAdapter {
  core(scenario: CoreScenario): CoreObservation[] | typeof UNSUPPORTED;
  behavior(fixture: BehaviorFixture): BehaviorObservation[] | typeof UNSUPPORTED;
}

/** Runs one core or engine scenario, a `pack` one on the named genre pack of the installed spec package. */
export function runCoreScenario(s: CoreScenario, step = Infinity): CoreObservation[] | typeof UNSUPPORTED {
  return drive(s, s.pack ? loadPack(s.pack.name) : undefined, step);
}

/**
 * Every core scenario, inline or pack, runs on the GameplayController; so do the engine scenarios without abilities.
 * Behaviour fixtures of model `rng` run on DeterministicRng, model `async` on a GameplayController's
 * asynchronous activation (§8.8 Path A), model `prediction` on a GameplayController through PredictionClient (§13.4, §13.5, §13.8).
 */
export const adapter: ConformanceAdapter = {
  core: (s) => runCoreScenario(s),
  behavior: (f) => (f.model === 'rng' ? runRngFixture(f) : f.model === 'async' ? runAsyncFixture(f) : f.model === 'prediction' ? runPredictionFixture(f) : UNSUPPORTED),
};
