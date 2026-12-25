// Execution Calculations (§9.5): code the host supplies, named by an effect's `calculatorClass`
// (§15.5). The runtime calls it at each execution of an effect that lists it, with the effect
// stream of the application as `context.rng` (§9.5 rule 3), and writes what it returns to Base
// Values (§5.2).
import { UgasError } from '../errors.ts';
import type { Operation } from './attributes.ts';

/** When a captured Attribute is read (§9.5): once at the application, or at each execution. */
export type CaptureTime = 'OnApplication' | 'OnExecution';

/** One Attribute a calculation captures (§9.5 `AttributeCapture`). */
export interface AttributeCapture {
  attribute: string;
  captureTime: CaptureTime;
}

/** The captured values of one side (§9.5 `capturedAttributes`). `get` throws for an Attribute the calculation did not capture. */
export interface CapturedAttributes {
  get(attribute: string): number;
  has(attribute: string): boolean;
}

/** The `DeterministicRNG` of §9.5: the effect stream of the application being executed. */
export interface ExecutionRng {
  /** One raw word, `(word >> 8) / 2^24`: a float in [0, 1). */
  nextFloat(): number;
  /** An unbiased integer in [min, maxExclusive) (§9.5.1). */
  nextInt(min: number, maxExclusive: number): number;
}

/** What `execute` is given besides the captures (§9.5, §9.9 `EffectContext`). */
export interface ExecutionContext {
  readonly rng: ExecutionRng;
  /** The effect's `name`. */
  readonly effect: string;
  /** The application's `level` (§9.9). */
  readonly level: number;
  /** The tick time of the execution. */
  readonly at: number;
}

/** One write a calculation returns (§9.5 `ModifierResult`), made on the target's Base Value as an Instant modifier is (§5.2). */
export interface ModifierResult {
  attribute: string;
  operation: Operation;
  magnitude: number;
}

/** An Execution Calculation (§9.5). */
export interface ExecutionCalculation {
  /** Attributes read from the instigator (§9.5 `SourceCaptureDefinitions`). Default none. */
  sourceCaptures?: readonly AttributeCapture[];
  /** Attributes read from the target (§9.5 `TargetCaptureDefinitions`). Default none. */
  targetCaptures?: readonly AttributeCapture[];
  /**
   * Whether it may run inside a client-side prediction (§9.5 rule 4). Default true. A
   * `PredictionClient` sends a request that applies one to the authority unpredicted: found before
   * the speculative commit, or later, when the request's speculation is unwound first; found once
   * the request stands, the request is predicted no more. Applied by no predicted request under a
   * `PredictionClient`, it throws `not-implemented`.
   */
  predictable?: boolean;
  execute(source: CapturedAttributes, target: CapturedAttributes, context: ExecutionContext): readonly ModifierResult[];
}

const OPERATIONS = new Set(['Add', 'Multiply', 'AddPost', 'Override']);

/** Checks a calculation a host registers; throws `invalid-argument`-like `data-refused` on a malformed one. */
export function checkCalculation(name: string, calc: ExecutionCalculation): ExecutionCalculation {
  const fail = (why: string): never => { throw new UgasError('data-refused', `calculation ${JSON.stringify(name)}: ${why}`); };
  if (typeof name !== 'string' || !name) fail('a calculation needs a non-empty name');
  if (typeof calc !== 'object' || calc === null || typeof calc.execute !== 'function') fail('must be an object with an execute function');
  for (const side of ['sourceCaptures', 'targetCaptures'] as const)
    for (const c of calc[side] ?? []) {
      if (typeof c?.attribute !== 'string' || !c.attribute) fail(`${side}: an entry names no attribute`);
      if (c.captureTime !== 'OnApplication' && c.captureTime !== 'OnExecution') fail(`${side}: captureTime must be OnApplication or OnExecution`);
    }
  if (calc.predictable !== undefined && typeof calc.predictable !== 'boolean') fail('predictable must be a boolean');
  return calc;
}

/** Checks one result `execute` returned. */
export function checkResult(name: string, r: ModifierResult): ModifierResult {
  if (typeof r !== 'object' || r === null || typeof r.attribute !== 'string' || !OPERATIONS.has(r.operation) ||
    typeof r.magnitude !== 'number' || !Number.isFinite(r.magnitude))
    throw new UgasError('data-refused', `calculation ${JSON.stringify(name)} returned ${JSON.stringify(r)}: a result is { attribute, operation, magnitude } with a finite magnitude`);
  return r;
}

/** A side's captured values: `get` of an Attribute not captured throws. */
export function captured(name: string, values: ReadonlyMap<string, number>): CapturedAttributes {
  return {
    has: (a) => values.has(a),
    get: (a) => {
      const v = values.get(a);
      if (v === undefined) throw new UgasError('data-refused', `calculation ${JSON.stringify(name)} reads ${JSON.stringify(a)}, which it does not capture`);
      return v;
    },
  };
}
