import { documentType, KINDS } from '@ugas/spec/format';

// Typed markers on the runtime's throws, so a caller can tell a limit of this runtime from data the
// specification refuses without reading messages. The messages themselves are unchanged.

/**
 * - `not-implemented`: the data uses something this runtime does not implement (a `cost`
 *   with an `area`, a `curveInput` other than `level`, an extension task type, ...).
 * - `unknown-calculation`: an effect's `executions` names a `calculatorClass` no calculation was
 *   registered for (§9.5, §15.5): the host supplies that code.
 * - `data-refused`: valid for the schema, refused by a rule of the specification (a non-Instant
 *   cost, a circular attribute dependency, ...).
 * - `invalid-timeout`: an asynchronous activation request (§8.8.1) whose `timeoutMs` is not finite and above zero.
 * - `request-identity-reused`: an attempt ID repeated with a different payload (§8.8.1: IDs are never reused).
 * - `request-budget-exhausted`: a new attempt ID beyond the controller's bound on the IDs it knows.
 * - `time-backwards`: the monotonic clock asked to move backwards (or by a non-finite amount).
 * - `checkpoint-unresolved`: a controller checkpoint (§13.8.3) that cannot be captured or restored
 *   as it is: a reference to a controller outside the group, or a name or attribute the controller lacks.
 * - The `SaveRefusalReason`s: a save (§14) refused on load (§14.4.1), thrown as an
 *   `InvalidSavedStateError`. A refused load changes nothing.
 * - `capture-refused`: a capture requested while an operation is open (§14.2); it changes nothing.
 * - `load-too-early`: a restore or a world load requested while an operation is open, or a world
 *   load of a save whose scene (one the data has) is not the world's (§14.4). The call was made too
 *   early: no reason of §14.4.1, not an invalid saved state. It changes nothing.
 * - `capture-unsupported`: state a save cannot name (an effect or ability given as an inline
 *   definition); it changes nothing.
 * - `instigator-without-identity`: a capture with a record whose instigator exists and has no
 *   stable identity (§14.2, §14.3.2); it changes nothing.
 * - `capture-outside-window`: a capture with a running periodic record outside the window of the
 *   capture clock (§14.2, §14.3.3); it changes nothing.
 * - The `PredictionErrorCode`s: a request or an authoritative update the prediction client
 *   (§13.4, §13.5) refuses; see `src/gc/prediction.ts`.
 */
export type RuntimeErrorCode = DataErrorCode | 'invalid-timeout' | 'request-identity-reused' | 'request-budget-exhausted' | 'time-backwards' | 'checkpoint-unresolved' | SaveRefusalReason | 'capture-refused' | 'load-too-early' | 'capture-unsupported' | 'instigator-without-identity' | 'capture-outside-window' | PredictionErrorCode;
/**
 * Why a load is refused (§14.4.1), in the order the checks run: a `version` this runtime does not
 * read; a document that breaks a rule of its form; a name the data does not have; a record that
 * disagrees with its definition; times that do not fit the clock restored onto (§14.3.3, §14.6);
 * restored dependencies that form a cycle; a recomputed Current Value that differs from the save's
 * copy.
 */
export type SaveRefusalReason = 'unsupported-version' | 'malformed' | 'unknown-reference' | 'content-mismatch' | 'clock-mismatch' | 'dependency-cycle' | 'value-mismatch';
/**
 * The prediction client's refusals: a Base out of sequence (`invalid-base`), a Sub or parent out of
 * order (`invalid-sub`, `invalid-parent`), an update whose watermark goes back or past what was
 * allocated, an outcome group unknown, repeated, partial, accepting a child of a rejected parent or
 * changing a terminal outcome, a watermark crossing a pending request, a receipt or an included
 * Base for an unknown request, a checkpoint frame the client has not reached, and a reconnect to
 * the same or a retired epoch.
 */
export type PredictionErrorCode =
  | 'invalid-base' | 'invalid-sub' | 'invalid-parent' | 'watermark-decreasing' | 'watermark-beyond-allocation'
  | 'outcome-group-unknown-or-duplicate' | 'outcome-partial' | 'outcome-dependency' | 'outcome-changed'
  | 'watermark-crossed-pending' | 'unknown-request' | 'checkpoint-beyond-frame' | 'epoch-unchanged' | 'epoch-retired';
/** The codes that say data cannot be used: a limit of this runtime, or a rule of the specification. */
export type DataErrorCode = 'not-implemented' | 'data-refused' | 'unknown-calculation';
export const isDataErrorCode = (c: RuntimeErrorCode | undefined): c is DataErrorCode => c === 'not-implemented' || c === 'data-refused' || c === 'unknown-calculation';

/** An Error with a machine-readable `code`. */
export class UgasError extends Error {
  readonly code: RuntimeErrorCode;
  constructor(code: RuntimeErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}

/** An invalid saved state (§14.4.1): the load was refused and the target is unchanged. `code` is the reason. */
export class InvalidSavedStateError extends UgasError {
  readonly reason: SaveRefusalReason;
  constructor(reason: SaveRefusalReason, message: string, options?: { cause?: unknown }) {
    super(reason, message, options);
    this.reason = reason;
  }
}

/**
 * A scene the runtime refuses to load (§18.2): an authoring error, such as an override on an
 * attribute the controller does not register. A scene with one is not loaded at all (§18.2 rule
 * 11): no placement and no region of it exists. Code `data-refused`.
 */
export class SceneRefusedError extends UgasError {
  readonly scene: string;
  constructor(scene: string, message: string, options?: { cause?: unknown }) {
    super('data-refused', message, options);
    this.scene = scene;
  }
}

/** The code of an error or of the first coded error in its `cause` chain. */
export function errorCode(e: unknown): RuntimeErrorCode | undefined {
  for (let x = e, depth = 0; x instanceof Error && depth < 32; x = x.cause, depth++)
    if (x instanceof UgasError) return x.code;
  return undefined;
}

/** A new Error with `message` that keeps the code of `cause` (a wrapping rethrow). */
export function rethrown(message: string, cause: unknown): Error {
  const code = errorCode(cause);
  return code ? new UgasError(code, message, { cause }) : new Error(message, { cause });
}

/**
 * §1.3: a reader is a place that expects one type. When `doc` has a `kind` that is not the kind of
 * `type` (a schema type, `gameplay_effect`, ...), why it is refused, naming both kinds, as
 * `is "GameplayAbility", an effect is "GameplayEffect"` (the reader puts it after `kind: `); undefined for the right `kind` or none.
 * `noun` names what the reader reads (`an effect`).
 */
export function wrongKind(doc: unknown, type: string, noun: string): string | undefined {
  if (typeof doc !== 'object' || doc === null || !('kind' in doc)) return undefined;
  const kind = (doc as { kind: unknown }).kind;
  const want = KINDS[type]!;
  // §1.3: a short kind (`Effect`, `Ability`, `Controller`) is its long one.
  const is = kindType(kind);
  if (is === type) return undefined;
  const known = is !== null;
  return `is ${JSON.stringify(kind)}${known ? '' : ', no known type'}, ${noun} is ${JSON.stringify(want)}`;
}

/** The schema type a `kind` value names, a short kind (§1.3) included; null for none. */
export function kindType(kind: unknown): string | null {
  const t = documentType({ kind });
  return t.by === 'kind' ? t.type : null;
}
