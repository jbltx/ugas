// A controller checkpoint (§13.8.3): one controller's whole gameplay state as plain JSON data, no
// class instances and no functions, so it can be copied, stored and restored. Tags and attribute
// modifiers are not in it: they are derived from the active instances, and rebuilt on restore.
// A random stream is on its holder (§9.5 rule 3, §13.8.3): the controller, an attempt or an effect instance.
// There is no table of streams. A checkpoint written before streams were kept holds none.
import type { AbilityDefinition, AttemptOutcome, AttemptPhase, RejectionReason } from './abilities.ts';
import type { AttributeBasedMagnitude, EffectDefinition } from './effects.ts';
import type { Operation } from './attributes.ts';
import type { RngState } from './rng.ts';

/**
 * A modifier of one effect instance, as bound when it was applied: a captured magnitude (a
 * Snapshot, a curve already read) is a number; a live one is `AttributeBased`. `from` names the
 * controller a live magnitude reads by its number in the group (`ControllerGroup.idOf`); absent, the
 * controller the instance is on. A number is never given twice in a group, and is not a position in
 * creation order: restored after that controller was destroyed, it names a controller that no longer
 * exists, and the magnitude keeps `read` (§13.8.3, §4.2).
 */
export interface ModifierState {
  attribute: string;
  operation: Operation;
  magnitude: number | AttributeBasedMagnitude;
  channel?: string;
  from?: number;
  /**
   * With `from` on another controller: the Current Value of the Attribute it reads when the
   * checkpoint was taken, kept when that controller no longer exists at the restore. Every modifier
   * of an instance that reads that Attribute holds the same value.
   */
  read?: number;
  /** A `snapshot` magnitude: the backing attribute's value it was captured from (§14.3 `capturedAttributes`). */
  captured?: number;
  /**
   * A late `source` read (a live magnitude, or one evaluated at a periodic execution) whose
   * instigator is gone: its Attribute's kept value (§9.4.2, §14.3.2 `sourceLastValues`).
   */
  last?: number;
}

/** One active or queued effect instance with its timers. Times are on the controller's clock. */
export interface EffectInstanceState {
  handle: number;
  /** A registered effect's `name`, or the whole definition (generated and inline effects). */
  effect: string | EffectDefinition;
  state: 'active' | 'queued';
  /** The `level` of its application (§9.9). */
  level: number;
  /** When it became active (a queued one: when it was applied). */
  start: number;
  /** Scheduled executions done. */
  ticks: number;
  /** A HasDuration instance's evaluated duration. */
  duration?: number;
  expireAt?: number;
  /** Ordering key in the group's one sequence; -1 for a queued instance. */
  order: number;
  /**
   * The instigator's number in the group (§9.9, `ControllerGroup.idOf`); absent or null when the
   * instance has none. Restored after that controller was destroyed, the instance has none.
   */
  source?: number | null;
  /** `sourceAbility` (§14.3.2): the ability whose Commit or task applied it, when one did. */
  ability?: string;
  modifiers: ModifierState[];
  /**
   * The instance's effect stream (§9.5 rule 3), where it is now: absent when the instance holds
   * none. An authoritative State may leave it out (§13.8.6): the instance then runs no calculation.
   */
  stream?: RngState;
  /** What its calculations captured `OnApplication` (§9.5), by side and Attribute. */
  captures?: { source?: Record<string, number>; target?: Record<string, number> };
  /**
   * Each `OnExecution` `source` capture of its calculations on an instigator that is another
   * controller: that Attribute's Current Value at the checkpoint, or its kept value once the
   * instigator is gone (§9.4.2). Read at the restore only when the instigator no longer exists.
   */
  sourceLast?: Record<string, number>;
  /**
   * The handles of the grants a running instance holds (§9.8), in declaration order; absent when it
   * holds none. A checkpoint written before effects granted has none.
   */
  grants?: number[];
}

/** One ability grant. Which instance holds it is on the instance (`EffectInstanceState.grants`). `ability` is a registered ability's `name`, or the whole definition. */
export interface GrantState { handle: number; ability: string | AbilityDefinition; level: number; inputId?: string }

/** What a waiting task waits for; `began` is its ordering key, `due` a delay's due time. */
export interface WaitState { began: number; due?: number; tagAdded: string[]; tagRemoved: string[]; events: string[]; inputs: string[] }

/**
 * One active attempt. `target` is the supplied target's number in the group (`ControllerGroup.idOf`),
 * null for a supplied target that no longer exists (§10.8 rule 1); a number whose controller was
 * destroyed since restores as null too. `request` the attempt ID it
 * committed from; `attemptId` the attempt ID a synchronous activation was given (a predicted node's
 * `(base, sub)`, §13.8.5).
 */
export interface AttemptState {
  id: number; grant: number; cursor: number; wait?: WaitState; ownedTags: number | null; target?: number | null; request?: string; attemptId?: string;
  /** The attempt's activation stream (§9.5 rule 3), where it is now; absent when it holds none. */
  stream?: RngState;
}

/** One known asynchronous attempt ID. `deadline` is on the group's monotonic clock (ms). `grant`: the grant's handle when it is still granted. */
export interface AsyncRequestState {
  id: string;
  ability: string;
  timeoutMs: number;
  deadline: number;
  started: number;
  key: number;
  phase: AttemptPhase;
  /** The grant handle the request named, when it named one: a retransmission names it again (§8.8.1). */
  named?: number;
  grant?: number;
  outcome?: AttemptOutcome;
  rejected?: RejectionReason;
}

export interface ControllerCheckpoint {
  /** The controller clock. */
  time: number;
  /** Base Values by attribute name. */
  attributes: Record<string, number>;
  /** Active instances in activation order, then queued ones in queue order. */
  effects: EffectInstanceState[];
  nextEffectHandle: number;
  /** The next handle of a runtime-generated effect: below zero, outside the controller's sequence. Absent: below every handle held. */
  nextGeneratedHandle?: number;
  /** The controller stream (§9.5 rule 3). Absent (a checkpoint written before it was kept): a restore leaves it. */
  stream?: RngState;
  abilities: {
    grants: GrantState[];
    nextHandle: number;
    nextAttempt: number;
    /** Active attempts in activation order, with their task cursor and pending wait. */
    active: AttemptState[];
    /** Every known asynchronous attempt ID (§8.8.1) in start order, pending ones with their deadlines. */
    requests: AsyncRequestState[];
    /** Inputs held for `WaitInputRelease` (§10.8). */
    heldInputs: string[];
  };
}

export interface RestoreOptions {
  /**
   * The controller time the checkpoint's `time` maps to; every absolute time in it (instance
   * starts and expiries, delay waits) is shifted by the difference. Default: its own `time`.
   * Validation deadlines are on the group's monotonic clock and are not shifted.
   */
  at?: number;
  /**
   * Keep the checkpoint's ordering keys (effect instances, waits). Default false: fresh keys are
   * taken from the group's sequence, in the checkpoint's own order, so the restored state comes
   * after everything already ordered in the group.
   */
  keepOrder?: boolean;
}
