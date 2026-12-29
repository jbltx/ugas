// The Gameplay Controller (§4): one owner of attributes, tags and active effects, and its clock.
import { errorCode, isDataErrorCode, UgasError, type DataErrorCode } from '../errors.ts';
import { Attributes, type AttributeDefinition, type BoundModifier, type ResolvedModifier } from './attributes.ts';
import { evaluateAttributeBased, isEffectDefinition, normalizeEffect, type AttributeBasedMagnitude, type EffectDefinition, type EffectModifier, type Magnitude } from './effects.ts';
import { CurveTable, curveValue, type RefusedCurve } from './curves.ts';
import { TagContainer } from './tags.ts';
import { forwardOf, overlapCone, overlapSphere } from './spatial.ts';
import type { Quat } from '../snapshot.ts';
import { longDurationPolicy } from '../game.ts';
import { DeterministicRng, isValidSeed, type RngState } from './rng.ts';
import { captured, checkCalculation, checkResult, type ExecutionCalculation, type ModifierResult } from './executions.ts';
import type { AsyncRequestState, ControllerCheckpoint, EffectInstanceState, RestoreOptions } from './checkpoint.ts';
import {
  AbilitySystem, isAbilityDefinition, normalizeAbility,
  type AbilityDefinition, type AbilityHandle, type ActivationCheck, type ActivationResult, type GrantedAbility, type GrantOptions,
  type AsyncActivationRequest, type AsyncValidationOptions, type AttemptEvent, type AttemptStatus, type RefusedGrant,
} from './abilities.ts';
import type { EffectAbilityGrant } from './effects.ts';

/**
 * Time resolution (§9.3 rule 7). Two due times are the same instant when they differ by at most
 * 5e-11 absolutely or 1e-12 relatively, whichever is larger. It does not depend on how long an
 * effect has been active, and it is far below any period this runtime is expected to see.
 */
export const TIME_RESOLUTION = { absolute: 5e-11, relative: 1e-12 } as const;

export function sameInstant(a: number, b: number): boolean {
  const bound = Math.max(TIME_RESOLUTION.relative * Math.max(Math.abs(a), Math.abs(b)), TIME_RESOLUTION.absolute);
  return Math.abs(a - b) <= bound;
}

/** The time resolution at clock `t` (§9.3 rule 7, `sameInstant`): infinite for a time that is not finite. */
export const timeResolution = (t: number): number =>
  Number.isFinite(t) ? Math.max(TIME_RESOLUTION.relative * Math.abs(t), TIME_RESOLUTION.absolute) : Infinity;

export type EffectEventKind = 'applied' | 'executed' | 'expired' | 'removed' | 'merged' | 'queued' | 'refreshed' | 'rejected';
export type Outcome =
  | 'applied' | 'merged' | 'queued' | 'refreshed' | 'rejected'
  /** An area application (§17.3): it has no handle and no outcome of its own; `applyEffectInArea` gives its result. */
  | 'area';
/** Refers to one instance: running, waiting in a queue, or ended. */
export type EffectHandle = number;

export interface EffectEvent {
  event: EffectEventKind;
  effect: string;
  at: number;
  /** The instance, the handle an Instant application took, or null for a rejected application. */
  handle: EffectHandle | null;
}

/**
 * A Gameplay Cue notification (§12.4): `Execute` a burst, `Add`/`Remove` a looping cue whose count
 * of active carrying effects on the controller went 0 → 1 / 1 → 0. Presentation only.
 */
export type CueType = 'Execute' | 'Add' | 'Remove';
/**
 * A looping cue that is on (§12.4 `GetActiveCues`): an `Add` cue context, `at` the controller's
 * current time, plus its count, so a host can feed it to the handler it uses for drained cues.
 */
export type ActiveCue = CueEvent & {
  type: 'Add';
  /** Running instances on the controller carrying the tag. */
  count: number;
};

export interface CueEvent {
  /** The cue tag (`GameplayCue.*`). */
  cue: string;
  type: CueType;
  /** The effect that triggered it. */
  effect: string;
  /** The `level` of the effect instance that caused it (§9.9). */
  level: number;
  at: number;
  /**
   * The instigator of the effect instance that caused it (§12.4 Context): the application, the
   * periodic execution, the start of a queued instance; for `Remove`, the instance whose end took
   * the count to 0. Null when the instance has none (a region's application, §17.4).
   */
  source: GameplayController | null;
}

/** An `expirationEffects` entry the runtime could not apply (§9.2 "An unknown name"): `effect` lists `entry`. */
export interface RefusedExpirationEffect { effect: string; entry: string; code: DataErrorCode; reason: string }

export interface ApplyResult {
  outcome: Outcome;
  /**
   * The started, queued or merged-into instance, or the handle an Instant application took (it
   * names no instance). Null for a rejected application, which takes no number, and for an area
   * application (`area`), whose targets take their own. For `refreshed`, the oldest instance (§9.6).
   */
  handle: EffectHandle | null;
  /** `ReplaceOldest` at the cap (§9.6): the oldest instance this application removed. */
  replaced?: EffectHandle;
  /** `removeEffectsWithTags` (§9.1): the instances this application removed, in removal order; absent when none. */
  removed?: EffectHandle[];
}

/**
 * The result of `applyEffectInArea` (§17.3, §4 `AreaApplicationResult`). `made` is false when the
 * area application was not made: it changed nothing, and `targets` is empty. Otherwise `targets`
 * are the targets its query returned, in the order the effect was applied to them; empty when the
 * query found nobody.
 */
export interface AreaResult { made: boolean; targets: readonly AreaTarget[] }

/**
 * One target of an area application (§17.3). `handle` is the handle its application returned, null
 * for one that failed. `result` is that application's own result, null for a target another
 * controller's prediction shows as an overlay instead (§13.8.4), whose `handle` is then null too.
 */
export interface AreaTarget { target: GameplayController; handle: EffectHandle | null; result: ApplyResult | null }

export interface ApplyOptions {
  /**
   * The instigator (§9.9 `instigatorGC`): the controller an `AttributeBased` magnitude with
   * `Source: Source` reads (§9.4.2). Default: the target itself, as for a self-applied effect or
   * one without an instigator. `null`: the application has no instigator (a region's, §17.4); a
   * `Source: Source` magnitude then reads the target. One whose clock is not at the target's time
   * fails the application: it is rejected and changes nothing (§9.3 rule 4).
   */
  source?: GameplayController | null;
  /**
   * The application's `level` (§9.9), an integer of at least 1 that a curve reads (§9.4.2).
   * Default 1.
   */
  level?: number;
  /**
   * @internal The activation that makes the application (§9.5 rule 3): a Commit or a task. An
   * effect with `executions` then takes its seed from `stream`, the activation stream; an attempt
   * that holds none (a State that left it out, §13.8.6) gives no seed, and the instance holds no
   * stream and runs no calculation. Absent: the seed comes from the target's controller stream.
   */
  activation?: { stream?: DeterministicRng | undefined; attempt?: number };
  /** `sourceAbility` (§14.3.2): the `name` of the ability whose Commit or task makes the application. */
  sourceAbility?: string;
  /**
   * `EffectContext.WorldOrigin` (§9.9): the point of a positional application (a ground-targeted
   * cast, an impact). Only an effect with an `area` reads it, as the origin of its query (§17.3 rule 3).
   */
  worldOrigin?: Vec3;
}

/** An application's level (§9.9): 1 when none is given; anything but an integer >= 1 throws. */
function levelOf(level: number | undefined): number {
  if (level === undefined) return 1;
  if (!Number.isInteger(level) || level < 1) throw new Error(`level must be an integer >= 1, got ${JSON.stringify(level)} (§9.9)`);
  return level;
}

export interface ControllerOptions {
  attributes: readonly AttributeDefinition[];
  /** Effect definitions by `name`, in entity-schema form or already normalised. */
  effects?: readonly unknown[];
  /**
   * Looks up an effect by `name` that is not in `effects`, in entity-schema form or normalised.
   * It is normalised and registered on first use, so an effect this runtime cannot express only
   * throws when something applies it.
   */
  resolveEffect?: (name: string) => unknown;
  /** The controller's `ownedTags`: one grant of a generated Infinite effect applied at t = 0 (§9.7). */
  ownedTags?: readonly string[];
  /** Ability definitions by `name`, in entity-schema form or already normalised (§8.7). */
  abilities?: readonly unknown[];
  /** Looks up an ability by `name` that is not in `abilities`; normalised on first grant. */
  resolveAbility?: (name: string) => unknown;
  /**
   * The group the controller is created into: controllers that can affect one another share one
   * clock and one order of events (§9.3 rule 4), and spatial queries run over a group's members
   * (§17.2). Default: a new group of its own.
   */
  group?: ControllerGroup;
  /**
   * The controller's spatial anchor position (§17.1), or a function read each time a query is
   * evaluated, so it can follow an Avatar. Absent, or a function returning undefined or null: the
   * controller is non-spatial and no spatial query returns it.
   */
  anchor?: Vec3 | (() => Vec3 | null | undefined);
  /**
   * The anchor's orientation (§17.1), a quaternion [x, y, z, w], or a function read each time a
   * directional query needs it. Absent, or a function returning undefined or null: the identity.
   */
  orientation?: Quat | (() => Quat | null | undefined);
  /** The controller's `team` (§17.2 team model): a non-empty string, fixed for its lifetime. */
  team?: string;
  /** Asynchronous activation (§8.8): the default timeout and the bound on known attempt IDs. */
  asyncValidation?: AsyncValidationOptions;
  /**
   * The data set's curves (§9.4.2), as `curve` entities or an already read table. Default: the
   * group's. A refused curve does not stop the controller from being created: it is listed by
   * `refusedCurves()`, and a magnitude naming it fails its application.
   */
  curves?: readonly unknown[] | CurveTable;
  /**
   * The Seed of the controller stream (§9.5 rules 3 and 5): an unsigned 64-bit decimal. The stream
   * is the stream of (Seed, Sub 0). Absent: the runtime picks the controller's number in its group
   * (`ControllerGroup.idOf`: every controller created in the group counts, from 0) as the Seed, so two runs
   * that create their controllers in the same order draw the same words.
   */
  seed?: string;
}

/** A position in engine units (§17.1); the frame is the host's. */
export type Vec3 = readonly [number, number, number];

/** What a team model answers for two different controllers (§17.2). */
export type Relation = 'Allied' | 'Hostile' | 'Neutral';
/** A team model (§17.2, replaceable through the §15.5 seam). Only consulted for two different controllers. */
export type TeamModel = (a: GameplayController, b: GameplayController) => Relation;

/**
 * The default team model (§17.2 "Team model"): Allied when both have a `team` and they are equal,
 * Hostile when both have one and they differ, Neutral when at least one has none.
 */
export const defaultTeamModel: TeamModel = (a, b) =>
  a.team === undefined || b.team === undefined ? 'Neutral' : a.team === b.team ? 'Allied' : 'Hostile';

/**
 * Controllers that share one clock (§9.3 rule 4). Members are kept in creation order, which is
 * also their identifier for deterministic tie-breaks (§17.2 rule 3). Every effect instance and
 * every wait of every member takes its ordering key from the group's one sequence, so at one due
 * instant the group processes every due wait, then every periodic execution, then every expiry,
 * each in the order they began or became active across all members; creation order plays no part.
 */
export class ControllerGroup {
  private readonly members: GameplayController[] = [];
  private sequence = 0;
  private now = 0;
  private readonly calcs = new Map<string, ExecutionCalculation>();

  /**
   * Registers the Execution Calculation an effect names by `calculatorClass` (§9.5, §15.5), for
   * every member. A name is registered once; a malformed calculation or a second registration of a
   * name throws `data-refused`. Register before creating the controllers whose effects name it:
   * an effect naming a calculation nobody registered is refused (`unknown-calculation`).
   */
  registerCalculation(name: string, calculation: ExecutionCalculation): void {
    checkCalculation(name, calculation);
    if (this.calcs.has(name)) throw new UgasError('data-refused', `calculation ${JSON.stringify(name)} is registered twice`);
    this.calcs.set(name, calculation);
  }

  /** The calculation registered under `name`, or undefined. */
  calculation(name: string): ExecutionCalculation | undefined {
    return this.calcs.get(name);
  }

  /** The installed team model (§17.2, §15.5). */
  teamModel: TeamModel;
  /** Who moves the monotonic clock: `advance` (the gameplay clock, dt × 1000 ms) or `host` (only `advanceMonotonic`). */
  readonly monotonicClock: 'advance' | 'host';
  private monotonic = 0;
  /** In `advance` mode: the gameplay time the monotonic clock was last coupled to. */
  private coupledAt = 0;

  /** The data set's curves (§9.4.2), shared by the members that are not given their own. */
  readonly curves: CurveTable;

  /**
   * `monotonicClock`: by default (`advance`) moving gameplay time moves the monotonic clock by
   * dt × 1000 ms and every flush delivers the timeouts due. With `host` the host drives it alone
   * through `advanceMonotonic`; gameplay time, pause and step size then never move it.
   */
  constructor(options: { teamModel?: TeamModel; monotonicClock?: 'advance' | 'host'; curves?: readonly unknown[] | CurveTable;
    calculations?: Readonly<Record<string, ExecutionCalculation>> } = {}) {
    for (const [name, calc] of Object.entries(options.calculations ?? {})) this.registerCalculation(name, calc);
    this.teamModel = options.teamModel ?? defaultTeamModel;
    this.monotonicClock = options.monotonicClock ?? 'advance';
    this.curves = options.curves instanceof CurveTable ? options.curves : new CurveTable(options.curves);
  }

  /**
   * The group's monotonic clock, in milliseconds of real time (§8.8.1). Validation deadlines are
   * set and checked on it. The runtime reads no wall clock: the host moves it.
   */
  get monotonicMs(): number {
    return this.monotonic + (this.monotonicClock === 'advance' ? this.coupledAt * 1000 : 0);
  }

  /**
   * Moves the monotonic clock forward by `ms`, then, unless `deliver` is false, delivers the
   * timeouts due (see `deliverTimeouts`). With `deliver: false` the clock moves and a result at or
   * after a deadline already fails, but the timeouts are delivered by a later call.
   * Throws `time-backwards` on a negative or non-finite `ms`.
   */
  advanceMonotonic(ms: number, options: { deliver?: boolean } = {}): void {
    if (!(ms >= 0) || !Number.isFinite(ms)) throw new UgasError('time-backwards', `advanceMonotonic(${ms}): time cannot move backwards`);
    this.monotonic += ms;
    if (options.deliver ?? true) this.deliverTimeouts();
  }

  /**
   * Rejects every pending attempt of every member whose deadline is at or before `monotonicMs`,
   * in deadline order, then in the order they became pending across the group.
   */
  deliverTimeouts(): void {
    const now = this.monotonicMs;
    for (;;) {
      let first: { gc: GameplayController; attemptId: string; deadline: number; key: number } | undefined;
      for (const gc of this.members)
        for (const d of gc.dueTimeouts(now))
          if (!first || d.deadline < first.deadline || (d.deadline === first.deadline && d.key < first.key)) first = { gc, ...d };
      if (!first) return;
      first.gc.expireTimeout(first.attemptId);
    }
  }

  /** @internal In `advance` mode, carries the monotonic clock along with gameplay time. */
  coupleMonotonic(): void {
    if (this.monotonicClock === 'advance') this.coupledAt = Math.max(this.coupledAt, this.time);
  }

  /**
   * @internal The instant the group was last advanced to (`advanceUntil`) or set to (`resetClock`):
   * a world's time (§9.2). `time` also reads the members' clocks, which an event due within the
   * same instant (§9.3 rule 7) can leave a rounding error past it.
   */
  get advancedTo(): number {
    return this.now;
  }

  /** Members in creation order. */
  get controllers(): readonly GameplayController[] {
    return this.members;
  }

  get time(): number {
    let t = this.now;
    for (const m of this.members) t = Math.max(t, m.time);
    return t;
  }

  /**
   * The number this group gave the controller when it was created, -1 for a non-member. Numbers
   * are never used again in the group: a checkpoint names another controller by it (§13.8.3), so a
   * reference still means that controller once others were destroyed, and means a controller that
   * no longer exists once it was (§4.2 "Identity"). It is a name of this runtime, not an order:
   * the order of the members is `controllers`, their creation order (§17.2).
   */
  idOf(gc: GameplayController): number {
    return this.members.includes(gc) ? this.numbers.get(gc) ?? -1 : -1;
  }

  /**
   * @internal What a controller number of a checkpoint names: the member that has it; `gone` for a
   * number this group gave to a controller that is no longer a member (destroyed, or replaced by a
   * world load); undefined for a number it never gave.
   */
  memberNumbered(n: number): GameplayController | 'gone' | undefined {
    if (!Number.isInteger(n) || n < 0 || n >= this.nextNumber) return undefined;
    return this.members.find((m) => this.numbers.get(m) === n) ?? 'gone';
  }

  private nextNumber = 0;
  private readonly numbers = new WeakMap<GameplayController, number>();

  /** The relation of `other` to `self`: `Allied` for the controller itself, else the team model's answer. */
  relation(self: GameplayController, other: GameplayController): Relation {
    return self === other ? 'Allied' : this.teamModel(self, other);
  }

  /**
   * Processes every member's events due strictly before `t`, in the one order, then sets every clock to `t`.
   * With `waitsBefore`, also the waits due at `t` whose ordering key is lower: what comes before an
   * outside wait at `t` that took that key from `nextOrder()` (a hold of the world's input, §11.10).
   */
  advanceUntil(t: number, waitsBefore?: number): void {
    GameplayController.advanceTogether(this.members, t, waitsBefore);
    this.now = Math.max(this.now, t);
    this.coupleMonotonic();
  }

  /** Processes every member's events due at or before the current time, in the one order. */
  flush(): void {
    GameplayController.flushTogether(this.members);
  }

  /** `advanceUntil(time + dt)` then `flush()`. */
  advance(dt: number): void {
    if (!(dt >= 0)) throw new Error(`advance(${dt}): dt must be >= 0`);
    this.advanceUntil(this.time + dt);
    this.flush();
  }

  /** @internal Called by the controller constructor. */
  join(gc: GameplayController): void {
    this.members.push(gc);
    if (!this.numbers.has(gc)) this.numbers.set(gc, this.nextNumber++);
  }

  /** @internal A destroyed controller leaves the group (§4.3); the others keep their creation order. */
  leave(gc: GameplayController): void {
    const i = this.members.indexOf(gc);
    if (i >= 0) this.members.splice(i, 1);
  }

  /**
   * @internal A world load (§14.6): the members become `list`, in that order. A controller left out
   * is no longer a member; the order is the creation order, so the identifiers.
   */
  setMembers(list: readonly GameplayController[]): void {
    this.members.splice(0, this.members.length, ...list);
  }

  /**
   * @internal What a world load may consume before it is accepted (§14.4.1): the members, the
   * controller numbers, the ordering sequence and the event and cue logs. `rewind` puts them back,
   * so a refused load leaves nothing of the controllers it created.
   */
  mark(): { members: GameplayController[]; nextNumber: number; sequence: number; log: number; cues: number } {
    return { members: [...this.members], nextNumber: this.nextNumber, sequence: this.sequence, log: this.log.length, cues: this.cueLog.length };
  }

  /** @internal Puts back what `mark` took (see there). */
  rewind(m: ReturnType<ControllerGroup['mark']>): void {
    this.members.splice(0, this.members.length, ...m.members);
    this.nextNumber = m.nextNumber;
    this.sequence = m.sequence;
    this.log.length = Math.min(m.log, this.log.length);
    this.cueLog.length = Math.min(m.cues, this.cueLog.length);
  }

  /** Operations open now (§14.2): an application, execution, removal or expiry, a task run, and the callbacks inside them. */
  private open = 0;

  /**
   * Whether an operation is open (§14.2): the runtime is inside an application, an execution, a
   * removal or an expiry, a wait's continuation, or a callback it makes from one of them. A capture
   * is refused then.
   */
  get operationOpen(): boolean {
    return this.open > 0 || this.held > 0;
  }

  /** Calls being carried out that count as one open operation for a capture, a restore and a world load (a scene unload, §18.3). */
  private held = 0;

  /**
   * @internal Runs `fn` as one open operation for a capture, a restore and a world load only
   * (`operationOpen`): the destructions it requests are still carried out as between operations.
   */
  holdOpen<T>(fn: () => T): T {
    this.held++;
    try {
      return fn();
    } finally {
      this.held--;
    }
  }

  /** @internal Whether destructions requested earlier are being carried out now (§4.3). */
  get carryingDestructions(): boolean {
    return this.carrying;
  }

  /**
   * @internal Runs `fn` as one operation (see `operationOpen`). When the outermost open operation
   * completes, the destructions requested inside it are carried out, in the order they were
   * requested, before anything else happens (§4.3).
   */
  operate<T>(fn: () => T): T {
    this.open++;
    try {
      return fn();
    } finally {
      this.open--;
      if (this.open === 0) this.carryOutDestructions();
    }
  }

  /** Destructions requested while an operation was open, waiting for it to complete (§4.3). */
  private readonly doomed: (() => void)[] = [];
  private carrying = false;

  /** @internal A destruction (§4.3): carried out now when no operation is open, else when the outermost one completes. */
  requestDestruction(cleanup: () => void): void {
    this.doomed.push(cleanup);
    if (this.open === 0) this.carryOutDestructions();
  }

  private carryOutDestructions(): void {
    if (this.carrying) return;
    this.carrying = true;
    try {
      // A cleanup that requests another destruction queues it behind itself.
      for (let next = this.doomed.shift(); next; next = this.doomed.shift()) next();
    } finally {
      this.carrying = false;
    }
  }

  /** @internal A world load (§14.6): the group's clock reads `t`; the members are restored to it. */
  resetClock(t: number): void {
    this.now = t;
    // The monotonic clock is real time and never goes back: it keeps its reading, coupled from `t` on.
    if (this.monotonicClock === 'advance' && this.coupledAt > t) {
      this.monotonic += (this.coupledAt - t) * 1000;
      this.coupledAt = t;
    }
  }

  /** The group's one ordering sequence: the next key, also for an outside wait (see `advanceUntil`). */
  nextOrder(): number {
    return this.sequence++;
  }

  private readonly log: { controller: GameplayController; event: EffectEvent }[] = [];
  private cueLog: { controller: GameplayController; cue: CueEvent }[] = [];

  /** @internal Called by a member for each cue it triggers (§12). Never read by gameplay. */
  recordCue(controller: GameplayController, cue: CueEvent): void {
    this.cueLog.push({ controller, cue });
    this.observer?.cue?.(controller, cue);
  }

  /** @internal The next key of the ordering sequence, to unwind back to (see `unwindOrder`). */
  orderMark(): number {
    return this.sequence;
  }

  /**
   * @internal Gives back the keys taken since `mark`: an unwound prediction took them for state that
   * is gone, so the next ones are those a client that never predicted it takes (§9.5 rule 4).
   */
  unwindOrder(mark: number): void {
    this.sequence = Math.min(mark, this.sequence);
  }

  /** @internal The length of the cue log, to unwind back to (see `unwindCues`). */
  cueMark(): number {
    return this.cueLog.length;
  }

  /** @internal Forgets the cues recorded since `mark`: an unwound prediction leaves none (§13.8.5). */
  unwindCues(mark: number): void {
    this.cueLog.length = Math.min(mark, this.cueLog.length);
  }

  /** The cues triggered since the last call, in processing order; the group forgets them (§12). */
  drainCues(): { controller: GameplayController; cue: CueEvent }[] {
    const out = this.cueLog;
    this.cueLog = [];
    return out;
  }

  /** Every member's effect events, in the one order they were processed in across the group. */
  get events(): readonly { controller: GameplayController; event: EffectEvent }[] {
    return this.log;
  }

  /** @internal The length of the event log, to unwind back to (see `unwindEvents`). */
  eventMark(): number {
    return this.log.length;
  }

  /** @internal Forgets the events logged since `mark` (a world load's created controllers). */
  unwindEvents(mark: number): void {
    this.log.length = Math.min(mark, this.log.length);
  }

  /** @internal Called by a member for each event it logs. */
  record(controller: GameplayController, event: EffectEvent): void {
    this.log.push({ controller, event });
    this.observer?.effect(controller, event);
  }

  /**
   * @internal Watches the group for a run trace: `created` once a member is constructed (its Base
   * Values and owned tags, before anything else is applied to it), `effect` after every effect event,
   * `ability` after every ability event, each with the state already changed; `cue` for every cue
   * the group records (§12.4), as it is recorded, so right after the event that caused it.
   */
  observer?: {
    created(controller: GameplayController): void;
    effect(controller: GameplayController, event: EffectEvent): void;
    ability(controller: GameplayController, event: AbilityEvent): void;
    cue?(controller: GameplayController, cue: CueEvent): void;
  };
}

/** An ability event of a run trace: `activated` once Commit is done, `ended`/`cancelled` once the owned tags are gone. */
/**
 * Set on a controller while a prediction client runs it speculatively (§13.8.4). An ability task's
 * application on another controller is then handed to `overlay` instead of being made, and an
 * effect tagged `Gameplay.Effect.AuthoritativeOnly` is refused (§13.7).
 */
export interface Speculation {
  /** An application the attempt `attempt` would make on `target`, recorded instead of applied. */
  overlay(attempt: number, target: GameplayController, def: EffectDefinition): void;
  /** True while replaying what was already shown (§13.8.5): no cue is recorded. */
  quiet?: boolean;
  /**
   * Called, instead of the application, when an effect with a calculation that is not predictable
   * is applied (§9.5 rule 4), with the attempt whose Commit or task makes the application when one
   * does. Either it throws, and the caller unwinds the speculation, or it returns `'stop'` for an
   * attempt that cannot be unwound (§13.4 rule 5): the application is not made and the attempt runs
   * no further task, and no cleanup task when it ends, while what it did before stands.
   */
  nonPredictable?(def: EffectDefinition, attempt: number | undefined): 'stop';
}

export interface AbilityEvent { event: 'activated' | 'rejected' | 'ended' | 'cancelled'; ability: string; at: number }

/** Name of the generated effect holding the owned tags; not a legal entity name. */
export const OWNED_TAGS_EFFECT = '<OwnedTags>';
/** Name of a placement's generated `startupTags` effect (the world's `STARTUP_TAGS_EFFECT`). */
const STARTUP_TAGS = '<StartupTags>';

interface Instance {
  handle: EffectHandle;
  def: EffectDefinition;
  state: 'queued' | 'active' | 'ended';
  start: number;
  /** Ordering key: when it became active, from the group's one ordering sequence. */
  order: number;
  /** The `level` of its application, replaced by a `RunInMerge` re-application (§9.6, §9.9). */
  level: number;
  /** The instigator of its application (§9.9), replaced by a `RunInMerge` re-application; null when none. */
  source: GameplayController | null;
  /** `sourceAbility` of its application (§14.3.2), replaced by a `RunInMerge` re-application. */
  ability?: string;
  expireAt?: number;
  /** A HasDuration instance's duration, evaluated when it was applied; its clock starts when it starts. */
  duration?: number;
  /** Scheduled executions done (an execution on application is not counted here). */
  ticks: number;
  /**
   * The definition's modifiers on attributes this controller registers (the others are skipped,
   * §9.1), with `Snapshot: true` magnitudes captured at application, also for a queued instance, and
   * each live magnitude bound to the controller it reads (§9.4.2).
   */
  modifiers: readonly BoundModifier[];
  /** Its effect stream (§9.5 rule 3), when it holds one. */
  stream?: DeterministicRng;
  /** Values its calculations capture `OnApplication` (§9.5), by side, taken at its (latest) application. */
  captures?: { source?: Record<string, number>; target?: Record<string, number> };
  /** The kept value of each `OnExecution` `source` capture once the instigator is gone (§9.4.2 late read). */
  sourceLast?: Record<string, number>;
  /** The handles of the grants it holds (§9.8), in declaration order; empty unless it runs. */
  grants: AbilityHandle[];
  /**
   * The instant of the expiry whose `expirationEffects` made this instance (§9.2 "Chains"), when
   * one did: its due time and the clock it was processed at (an expiry due at the same instant as an
   * advance's end is processed at that end, and §9.3 rule 7 is not transitive, so both are kept). A `RunInMerge` merge does not set or clear it: the merged instance is the one first
   * applied, and an expiry applied it only if an expiry made it.
   */
  expiryApplied?: { at: number; clock: number };
}

/** One `grantedAbilities` entry the runtime grants on this controller (§9.8 rule 7: refused ones are left out). */
export interface PlannedGrant { def: AbilityDefinition; entry: EffectAbilityGrant }

/**
 * One Gameplay Controller, headless and deterministic.
 *
 * Time is seconds passed in by the host. Every timed event is scheduled by its due time, so the
 * results do not depend on the update step. A host that applies effects or removes instances at
 * time `t` calls `advanceUntil(t)`, then applies, then removes, then `flush()`: that is the §9.3
 * order within one instant (applications, explicit removals, executions, expiries).
 */
export class GameplayController {
  private readonly attributes: Attributes;
  private readonly tags = new TagContainer();
  private readonly registry = new Map<string, EffectDefinition>();
  private readonly instances = new Map<EffectHandle, Instance>();
  /** Active instances in the order they became active. */
  private active: Instance[] = [];
  private readonly queues = new Map<string, Instance[]>();
  private readonly log: EffectEvent[] = [];
  private nextHandle = 1;
  /** Runtime-generated effects (a name in angle brackets) take handles below zero: the sequence counts only addressable effects. */
  private nextGenerated = -1;
  private now = 0;
  private readonly resolveEffect?: (name: string) => unknown;
  private readonly abilityRegistry = new Map<string, AbilityDefinition>();
  /** Abilities given to the constructor that cannot be read: refused when granted (§4.3). */
  private readonly unreadableAbilities = new Map<string, { code: DataErrorCode; reason: string }>();
  private readonly refused: RefusedGrant[] = [];
  private readonly refusedExpirations: RefusedExpirationEffect[] = [];
  /** While an expiry applies its `expirationEffects`: that expiry's instant (§9.2 "Chains"). */
  private expiryApplying: { at: number; clock: number } | undefined;
  /** Per effect definition, the entries of its `grantedAbilities` this controller grants (§9.8 rule 7). */
  private readonly grantPlans = new WeakMap<EffectDefinition, { plan: PlannedGrant[]; refused: RefusedGrant[] }>();
  /** The effect definitions whose refused entries `refusedGrants()` already lists: each is reported once. */
  private readonly reportedPlans = new WeakSet<EffectDefinition>();
  private readonly resolveAbility?: (name: string) => unknown;
  private readonly abilities: AbilitySystem;
  /**
   * The group sharing this controller's clock. Effect instances take an ordering key from its one
   * sequence when they become active, waits when they begin (§9.3 rule 4, §10.7 rules 8 and 9).
   */
  readonly group: ControllerGroup;
  /** `team` (§17.2), fixed for the controller's lifetime. */
  readonly team: string | undefined;
  private readonly anchorSource: Vec3 | (() => Vec3 | null | undefined) | undefined;
  private readonly orientationSource: Quat | (() => Quat | null | undefined) | undefined;
  /** The curves a magnitude of an effect on this controller reads (§9.4.2). */
  private readonly curves: CurveTable;
  /** The controller stream (§9.5 rule 3): the stream of its Seed and Sub 0. */
  private stream: DeterministicRng;
  /** `cleaning`: steps 1 and 2 of the cleanup; `severed`: after the cut of step 2 (§4.3). */
  private lifecycle: 'alive' | 'requested' | 'cleaning' | 'severed' | 'destroyed' = 'alive';

  constructor(options: ControllerOptions) {
    if (options.team !== undefined && (typeof options.team !== 'string' || !options.team))
      throw new Error(`team must be a non-empty string, got ${JSON.stringify(options.team)} (§17.2)`);
    this.team = options.team;
    this.anchorSource = options.anchor;
    this.orientationSource = options.orientation;
    this.attributes = new Attributes(options.attributes);
    this.resolveEffect = options.resolveEffect;
    this.resolveAbility = options.resolveAbility;
    this.group = options.group ?? new ControllerGroup();
    this.now = this.group.time;
    this.group.join(this);
    if (options.seed !== undefined && !isValidSeed(options.seed)) throw new UgasError('data-refused', `seed must be an unsigned 64-bit decimal, got ${JSON.stringify(options.seed)} (§9.5 rule 5)`);
    this.stream = new DeterministicRng(options.seed ?? String(this.group.idOf(this)), 0);
    this.curves = options.curves === undefined ? this.group.curves
      : options.curves instanceof CurveTable ? options.curves : new CurveTable(options.curves);
    this.abilities = new AbilitySystem(this, () => this.group.nextOrder(), options.asyncValidation);
    for (const raw of options.effects ?? []) this.register(raw);
    for (const raw of options.abilities ?? []) {
      // An ability that cannot be read is refused when granted, not when registered (§4.3).
      try {
        this.registerAbility(raw);
      } catch (e) {
        const code = errorCode(e);
        const name = (raw as { name?: unknown } | null)?.name;
        if (!isDataErrorCode(code) || typeof name !== 'string' || this.abilityRegistry.has(name) || this.unreadableAbilities.has(name)) throw e;
        this.unreadableAbilities.set(name, { code, reason: (e as Error).message });
      }
    }
    if (options.ownedTags?.length)
      this.applyEffect({
        name: OWNED_TAGS_EFFECT, durationPolicy: 'Infinite', modifiers: [], grantedTags: [...options.ownedTags],
        requiredTags: [], blockedTags: [], executionPolicy: 'RunInParallel', priority: 0,
      });
    this.group.observer?.created(this);
  }

  // ------------------------------------------------------------ lifecycle
  /**
   * Whether the controller no longer exists (§4.3): true from the start of its destruction cleanup.
   * A destruction requested inside an operation leaves it false until it is carried out.
   */
  get destroyed(): boolean {
    return this.lifecycle === 'cleaning' || this.lifecycle === 'severed' || this.lifecycle === 'destroyed';
  }

  /**
   * @internal Called at step 5 of the cleanup (§4.3), when the controller leaves its world: the
   * world takes its instance out and releases the player that controlled it (§11.9).
   */
  onLeave?: () => void;

  /**
   * @internal The rank of a region's `grantedTags` effect among the regions of its world, by effect
   * name: the order the regions are declared (§4.3 step 3, §17.4). Undefined for any other name.
   */
  regionRank?: (effect: string) => number | undefined;

  /**
   * @internal A world load ends this controller (§14.6 "Load"): it no longer exists, as a destroyed
   * controller does not (§4.3), and holds nothing: no effect, grant or tag, its Attributes read as
   * their Base Values. It ends with no event, no cleanup task, no end handler and no cue; its pending
   * attempts are dropped with no outcome (§8.8.1); it leaves its group, and the references other
   * groups' controllers hold to it are cut as at a destruction (§4.3 step 2). `onLeave` is not called.
   */
  endQuietly(): void {
    if (this.lifecycle === 'destroyed') return;
    for (const m of this.outsideHolders) m.detachFrom(new Set([this]));
    this.outsideHolders.clear();
    for (const inst of this.instances.values()) {
      this.attributes.removeModifiers(inst.handle);
      inst.state = 'ended';
    }
    this.instances.clear();
    this.active = [];
    this.queues.clear();
    this.tags.clear();
    this.abilities.endQuietly();
    this.group.leave(this);
    this.lifecycle = 'destroyed';
  }

  /** @internal Every attempt ID this controller knows (§8.8.1), a pending one dropped: for the controller of its identity a world load creates. */
  knownAttemptIds(): AsyncRequestState[] {
    return this.abilities.knownRequests();
  }

  /** @internal Takes the attempt IDs of the controller of the same identity a world load ended (§8.8.1): they stay used. */
  adoptAttemptIds(list: readonly AsyncRequestState[]): void {
    this.abilities.adoptRequests(list);
  }

  /**
   * Destroys the controller (§4.3 "Destruction Cleanup"). Requested while an operation is open (a
   * task, an end handler, an execution callback, an observer), it is carried out when the outermost
   * open operation completes, before the next event of the instant; until then the controller is
   * unchanged. Requested between operations, it is carried out now. A second request, or one for a
   * controller whose destruction is requested or under way, does nothing.
   *
   * From the start of the cleanup the controller accepts nothing: an application to it is rejected,
   * a grant returns null, an activation fails, and no task selects it. Then, in order:
   * 1. every active attempt is cancelled and every pending one retired, in attempt order (start
   *    order, §8.6, §8.8.1); cleanup tasks and end handlers run;
   * 2. every reference another member holds to it ends: an instance it instigated has no instigator,
   *    every late `source` read of it (a live magnitude, one evaluated at a periodic execution) keeps
   *    the Current Value its Attribute has now, and a supplied target that is this
   *    controller is not selected (§9.4.2, §9.9, §10.8);
   * 3. every effect instance on it is removed, as instances removed together (§9.6): the waiting ones,
   *    then the running ones in activation order, then the generated ones in their fixed order (each
   *    region's `grantedTags` in declared order, `startupTags`, `ownedTags`), each with its events and cues;
   * 4. the grants that remain are removed, in grant order;
   * 5. it leaves its group (and its world, through `onLeave`); held inputs are dropped.
   *
   * Afterwards each call answers as on a controller that holds nothing; none throws. An application
   * to it or with it as the source returns the rejected result, `grantAbility` returns null, and a
   * restore into it is refused (`unknown-reference`). Deciding when to destroy is the title's (§8.6
   * case 4): nothing calls this by itself.
   */
  destroy(): void {
    if (this.lifecycle !== 'alive') return;
    this.lifecycle = 'requested';
    // A request for a GC another request has destroyed meanwhile does nothing (§4.3).
    this.group.requestDestruction(() => { if (this.lifecycle === 'requested') this.cleanup(); });
  }

  /**
   * @internal One cleanup of a call that destroys several GCs as one request (§4.3, a scene
   * unload §18.3), carried out now, inside that request: a destruction requested for this GC
   * meanwhile then does nothing. Does nothing for a GC whose cleanup has begun.
   */
  destroyWithin(): void {
    if (this.lifecycle === 'alive' || this.lifecycle === 'requested') this.cleanup();
  }

  private cleanup(): void {
    this.lifecycle = 'cleaning';
    this.group.operate(() => {
      // 1.
      this.abilities.retireAll();
      // 2. One cut, after the cancel and before this controller's own effects go (§9.4.2).
      // It reaches every holder, in its group or outside it.
      const self = new Set<GameplayController>([this]);
      for (const m of new Set([...this.group.controllers, ...this.outsideHolders])) if (m !== this) m.detachFrom(self);
      this.outsideHolders.clear();
      // From here no application names it as instigator: such a reference would never be cut.
      this.lifecycle = 'severed';
      // 3.
      // The others first, as instances removed together; then the generated ones, which have no
      // rank, in their fixed order: each region's grantedTags in declared order, then startupTags,
      // then ownedTags (§4.3 step 3, §9.7).
      const generated = (i: Instance) => i.def.name.startsWith('<');
      for (let left = this.live().filter((i) => !generated(i)); left.length; left = this.live().filter((i) => !generated(i))) this.removeTogether(left);
      for (let left = this.live(); left.length; left = this.live()) this.removeNow(this.generatedInOrder(left)[0]!.handle);
      // 4.
      this.abilities.revokeAll();
      // 5.
      this.group.leave(this);
      this.abilities.clearSubscriptions();
      this.lifecycle = 'destroyed';
    });
    // Its world lets go of it once the operation is closed, so the world's listeners can capture.
    this.onLeave?.();
  }

  /**
   * The controllers of other groups this one is linked from: an instance it instigated, a live
   * magnitude that reads it, an attempt it is the supplied target of. A host moves such controllers
   * together (`advanceAllUntil`), so they share a clock; its destruction reaches them too (§4.3 step 2).
   */
  private readonly outsideHolders = new Set<GameplayController>();

  /** @internal `holder` may now hold a reference to this controller. */
  heldBy(holder: GameplayController): void {
    if (holder.group !== this.group) this.outsideHolders.add(holder);
  }

  /**
   * The generated instances in their fixed order (§4.3 step 3): each region's `grantedTags` effect in
   * the order the regions are declared, then the placement's `startupTags`, then the configuration's
   * `ownedTags`; any other (none is left at a destruction) first, in activation order.
   */
  private generatedInOrder(list: readonly Instance[]): Instance[] {
    const rank = (i: Instance): [number, number] => {
      if (i.def.name === OWNED_TAGS_EFFECT) return [3, 0];
      if (i.def.name === STARTUP_TAGS) return [2, 0];
      const r = this.regionRank?.(i.def.name);
      return r === undefined ? [0, i.order] : [1, r];
    };
    return [...list].sort((a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1]; });
  }

  /** The instances that run or wait. */
  private live(): Instance[] {
    return [...this.instances.values()].filter((i) => i.state !== 'ended');
  }

  // ------------------------------------------------------------------ space
  /** The spatial anchor position now (§17.1), or undefined for a non-spatial controller. */
  get anchor(): Vec3 | undefined {
    // A controller that no longer exists has no anchor (§4.3, §17.2): no query finds it, and it is out of any range.
    if (this.destroyed) return undefined;
    const a = typeof this.anchorSource === 'function' ? this.anchorSource() : this.anchorSource;
    return a ?? undefined;
  }

  /** The anchor a GC has until step 5 of its cleanup (§4.3), whatever its cleanup has begun. */
  private placedAt(): Vec3 | undefined {
    if (this.lifecycle === 'destroyed') return undefined;
    const a = typeof this.anchorSource === 'function' ? this.anchorSource() : this.anchorSource;
    return a ?? undefined;
  }

  /** The anchor's orientation now (§17.1), or undefined for the identity. */
  get orientation(): Quat | undefined {
    const q = typeof this.orientationSource === 'function' ? this.orientationSource() : this.orientationSource;
    return q ?? undefined;
  }

  // ------------------------------------------------------------------ clock
  get time(): number {
    return this.now;
  }

  /**
   * Moves several controllers that share an ordering sequence (one group) up to `t`, processing
   * the events due strictly before `t` in the one order of §9.3 rule 4, then sets every clock to `t`.
   */
  static advanceTogether(controllers: readonly GameplayController[], t: number, waitsBefore?: number): void {
    for (const gc of controllers)
      if (!Number.isFinite(t) || (t < gc.now && !sameInstant(t, gc.now)))
        throw new Error(`advanceUntil(${t}): time cannot go back from ${gc.now}`);
    const at = (due: number) => sameInstant(due, t);
    GameplayController.processTogether(
      controllers,
      (due) => (due < t && !at(due)) || (waitsBefore !== undefined && at(due)),
      waitsBefore === undefined ? undefined : (due, step) => !at(due) || (step.rank === 0 && step.key < waitsBefore),
    );
    for (const gc of controllers) gc.now = Math.max(gc.now, t);
    for (const g of new Set(controllers.map((gc) => gc.group))) g.coupleMonotonic();
  }

  /** Processes the events due at or before the controllers' current time, in the one order. */
  static flushTogether(controllers: readonly GameplayController[]): void {
    let now = -Infinity;
    for (const gc of controllers) now = Math.max(now, gc.now);
    GameplayController.processTogether(controllers, (due) => due <= now || sameInstant(due, now));
    // A timeout is not a tick-time event: the tick-time events first, then the timeouts due.
    for (const g of new Set(controllers.map((gc) => gc.group))) if (g.monotonicClock === 'advance') g.deliverTimeouts();
  }

  /**
   * Runs due events by due time across controllers (§9.3 rule 4, §10.7 rule 8). At one instant:
   * every due wait in the order they began, each with the tasks after it; then every execution;
   * then every expiry, each in activation order across all the controllers. Every clock is at the
   * instant while it is processed, so what a task or a read does happens then.
   */
  private static processTogether(
    controllers: readonly GameplayController[],
    isDue: (due: number) => boolean,
    accept?: (due: number, step: { rank: number; key: number }) => boolean,
  ): void {
    for (;;) {
      let first = Infinity;
      for (const gc of controllers) first = Math.min(first, gc.nextDue ?? Infinity);
      if (first === Infinity || !isDue(first)) return;
      for (const gc of controllers) gc.now = Math.max(gc.now, first);
      let best: { gc: GameplayController; rank: number; key: number } | undefined;
      for (const gc of controllers) {
        const step = gc.dueStep(first);
        if (step && (!best || step.rank < best.rank || (step.rank === best.rank && step.key < best.key))) best = { gc, ...step };
      }
      if (accept && !accept(first, best!)) return;
      const step = best!.gc;
      step.group.operate(() => step.processInstantStep(first));
    }
  }

  /**
   * Processes this controller's events due strictly before `t` (not the same instant), then sets
   * its clock to `t`. For a controller alone in its group; members of a shared group are moved
   * together with `group.advanceUntil`.
   */
  advanceUntil(t: number): void {
    GameplayController.advanceTogether([this], t);
  }

  /** Processes this controller's events due at or before its current time (see `advanceUntil`). */
  flush(): void {
    GameplayController.flushTogether([this]);
  }

  /** When the next scheduled execution or expiry is due, or undefined when nothing is scheduled. */
  get nextDue(): number | undefined {
    let first = this.abilities.nextDue ?? Infinity;
    for (const i of this.active) first = Math.min(first, this.nextExecution(i) ?? Infinity, i.expireAt ?? Infinity);
    return first === Infinity ? undefined : first;
  }

  /** `advanceUntil(time + dt)` then `flush()`. */
  advance(dt: number): void {
    if (!(dt >= 0)) throw new Error(`advance(${dt}): dt must be >= 0`);
    this.advanceUntil(this.now + dt);
    this.flush();
  }

  // ---------------------------------------------------------- speculation
  /** Set while the controller runs speculatively (§13.8.4); undefined otherwise. */
  speculation?: Speculation;
  /** @internal Set by a `PredictionClient`: the controller is a predicting client's (§13.4). */
  predicted = false;
  /** Set when a late find stops the application being made (§13.4 rule 5): an area application then makes no further one. */
  private stoppedAt = false;

  /**
   * An application an ability task of this controller makes on `target` (§10.8): made at once,
   * unless the controller is speculating and `target` is another controller, when it is handed to
   * `speculation.overlay` and nothing is applied (§13.8.4).
   */
  applyToOther(target: GameplayController, def: EffectDefinition, level: number, attempt: number, sourceAbility?: string, stream?: DeterministicRng): void {
    // An area application is resolved first: each of its targets is then made or shown as one
    // application is here (§17.3 rule 7, §13.8.4).
    if (def.area) {
      target.applyEffect(def, { source: this, level, ...(sourceAbility !== undefined && { sourceAbility }), activation: { stream, attempt } });
      return;
    }
    if (this.speculation && target !== this) {
      // A predicted application to a GC the client does not own still draws its seed (§13.8.4),
      // then counts as a find of a calculation that cannot be predicted (§9.5 rule 4).
      if (def.executions && stream) stream.deriveSeed();
      if (this.refuseNonPredictable(def, attempt)) return;
      this.speculation.overlay(attempt, target, def);
      return;
    }
    target.applyEffect(def, { source: this, level, ...(sourceAbility !== undefined && { sourceAbility }), activation: { stream, attempt } });
  }

  // ----------------------------------------------------------- checkpoint
  /**
   * The controller's whole gameplay state as plain JSON data (§13.8.3): Base Values, effect
   * instances with their timers, levels and captured magnitudes, grants, active and asynchronous
   * attempts, handle counters and the clock. The event logs are not part of it. A live magnitude
   * or a target on another controller is named by its id in the group; throws
   * `checkpoint-unresolved` when that controller is not a member.
   */
  captureState(): ControllerCheckpoint {
    const members = this.group.controllers;
    // Another controller is named by the number the group gave it (`ControllerGroup.idOf`), never
    // by its position in creation order (§13.8.3): the number still means it once others are gone.
    const id = (gc: GameplayController | undefined, what: string): number => {
      const i = gc ? this.group.idOf(gc) : -1;
      if (i < 0) throw new UgasError('checkpoint-unresolved', `captureState: ${what} reads a controller outside the group`);
      return i;
    };
    const encode = (i: Instance): EffectInstanceState => ({
      handle: i.handle, effect: this.registry.get(i.def.name) === i.def ? i.def.name : i.def,
      state: i.state as 'active' | 'queued', level: i.level, start: i.start, ticks: i.ticks,
      ...(i.duration !== undefined && { duration: i.duration }), ...(i.expireAt !== undefined && { expireAt: i.expireAt }),
      order: i.order,
      // An instigator outside the group is gone: the instance has none (§12.4).
      ...(i.source && { source: members.includes(i.source) ? this.group.idOf(i.source) : null }),
      ...(i.ability !== undefined && { ability: i.ability }),
      modifiers: i.modifiers.map((m) => ({
        attribute: m.attribute, operation: m.operation, magnitude: m.magnitude,
        ...(m.channel !== undefined && { channel: m.channel }),
        ...(m.from && { from: id(members.find((c) => c.attributes === m.from), `effect ${JSON.stringify(i.def.name)}`) }),
        // The value it reads now, kept when the controller it reads no longer exists at the restore (§13.8.3).
        ...(m.from && m.from !== this.attributes && typeof m.magnitude !== 'number' && { read: m.from.current(m.magnitude.backingAttribute) }),
        ...(m.captured !== undefined && { captured: m.captured }),
        ...(m.last !== undefined && { last: m.last }),
      })),
      ...(i.stream && { stream: i.stream.save() }),
      ...(i.captures && { captures: i.captures }),
      ...(this.sourceReads(i) && { sourceLast: this.sourceReads(i) }),
      ...(i.grants.length > 0 && { grants: [...i.grants] }),
    });
    // A deep copy, shared with nothing the controller keeps; the data is JSON throughout.
    return JSON.parse(JSON.stringify({
      time: this.now,
      attributes: Object.fromEntries(this.attributes.names.map((n) => [n, this.attributes.base(n)])),
      effects: [...this.active.map(encode), ...[...this.queues.values()].flat().map(encode)],
      nextEffectHandle: this.nextHandle,
      nextGeneratedHandle: this.nextGenerated,
      stream: this.stream.save(),
      abilities: this.abilities.captureState({
        ability: (def) => (this.abilityRegistry.get(def.name) === def ? def.name : def),
        id: (gc) => id(gc, 'an ability target'),
      }),
    } satisfies ControllerCheckpoint)) as ControllerCheckpoint;
  }

  /**
   * Installs a checkpoint from `captureState` (§13.8.3), replacing the whole gameplay state; tags
   * and attribute modifiers are rebuilt from the active instances. Emits no event, applies nothing,
   * runs no task and calls nothing back. See `RestoreOptions` for `at` and `keepOrder`. Throws
   * `checkpoint-unresolved`, changing nothing, when a reference cannot be resolved: a controller id
   * that is not a member, an effect, ability or attribute this controller does not know.
   */
  restoreState(cp: ControllerCheckpoint, options: RestoreOptions = {}): void {
    // A destroyed controller is not restored into (§14.4, §14.4.1): the restore is refused.
    if (this.lifecycle !== 'alive' && this.lifecycle !== 'requested')
      throw new UgasError('unknown-reference', 'restoreState: the controller no longer exists (§4.3)');
    const fail = (why: string, cause?: unknown): never => {
      throw new UgasError('checkpoint-unresolved', `restoreState: ${why}`, { cause });
    };
    // A controller number names a member, or a controller that no longer exists (destroyed or
    // replaced by a world load since): the restore does not bring it back (§13.8.3, §4.2).
    const numbered = (i: number): GameplayController | 'gone' => this.group.memberNumbered(i) ?? fail(`controller ${i} was never a member of the group`);
    const member = (i: number): GameplayController | null => { const m = numbered(i); return m === 'gone' ? null : m; };
    for (const n of this.attributes.names)
      if (typeof cp.attributes[n] !== 'number') fail(`the checkpoint has no Base Value for ${JSON.stringify(n)}`);
    const effect = (e: string | EffectDefinition): EffectDefinition => {
      try { return this.definition(e); } catch (x) { return fail(`effect ${JSON.stringify(e)}: ${(x as Error).message}`, x); }
    };
    const ability = (a: string | AbilityDefinition): AbilityDefinition => {
      try { return typeof a === 'string' ? this.abilityDefinition(a) : a; } catch (x) { return fail(`ability ${JSON.stringify(a)}: ${(x as Error).message}`, x); }
    };
    // Every reference is resolved before anything changes.
    const restored = cp.effects.map((e): Instance => {
      const def = effect(e.effect);
      const modifiers = e.modifiers.map((m): BoundModifier => {
        const { from, read, ...rest } = m;
        const by = from === undefined ? this : member(from);
        if (!by) {
          // The controller it reads no longer exists: it keeps the value the checkpoint holds (§9.9).
          if (typeof m.magnitude === 'number' || read === undefined) return fail(`effect ${JSON.stringify(def.name)} reads controller ${from}, which no longer exists, and holds no value for it`);
          if (!this.attributes.has(m.attribute)) fail(`effect ${JSON.stringify(def.name)} modifies unknown attribute ${JSON.stringify(m.attribute)}`);
          return { ...rest, magnitude: evaluateAttributeBased(m.magnitude, read), last: read };
        }
        const reads = by.attributes;
        if (!this.attributes.has(m.attribute)) fail(`effect ${JSON.stringify(def.name)} modifies unknown attribute ${JSON.stringify(m.attribute)}`);
        if (typeof m.magnitude !== 'number' && !reads.has(m.magnitude.backingAttribute))
          fail(`effect ${JSON.stringify(def.name)} reads unknown attribute ${JSON.stringify(m.magnitude.backingAttribute)}`);
        return from === undefined ? rest : { ...rest, from: reads };
      });
      try { this.calculationsOf(def); } catch (x) { fail(`effect ${JSON.stringify(def.name)}: ${(x as Error).message}`, x); }
      let stream: DeterministicRng | undefined;
      try { if (e.stream) stream = DeterministicRng.fromState(e.stream); } catch (x) { fail(`effect ${JSON.stringify(def.name)}: ${(x as Error).message}`, x); }
      return {
        handle: e.handle, def, state: e.state, start: e.start, order: e.order, level: e.level, ticks: e.ticks, modifiers, ...(stream && { stream }),
        // A checkpoint without `source` (none, or one older than the field) restores no instigator.
        source: typeof e.source === 'number' ? member(e.source) : null,
        ...(e.ability !== undefined && { ability: e.ability }),
        ...(e.captures && { captures: e.captures }),
        // The kept values serve only an instance whose instigator no longer exists.
        ...(e.sourceLast && !(typeof e.source === 'number' && member(e.source)) && { sourceLast: e.sourceLast }),
        ...(e.duration !== undefined && { duration: e.duration }), ...(e.expireAt !== undefined && { expireAt: e.expireAt }),
        // A checkpoint written before grants were held restores none held.
        grants: e.state === 'active' ? [...e.grants ?? []] : [],
      };
    });
    const grants = new Map(cp.abilities.grants.map((g) => [g.handle, ability(g.ability)]));
    const holders = new Map<number, { handle: number; effect: string }>();
    restored.forEach((inst, i) => {
      // §9.8: a waiting instance holds no grant.
      if (cp.effects[i]!.state === 'queued' && cp.effects[i]!.grants?.length) fail(`queued effect ${JSON.stringify(inst.def.name)} (handle ${inst.handle}) holds grants`);
      for (const h of inst.grants) {
        if (!grants.has(h)) fail(`effect ${JSON.stringify(inst.def.name)} (handle ${inst.handle}) holds unknown grant ${h}`);
        if (holders.has(h)) fail(`grant ${h} is held twice`);
        holders.set(h, { handle: inst.handle, effect: inst.def.name });
      }
    });
    for (const a of cp.abilities.active) {
      if (!grants.has(a.grant)) fail(`attempt ${a.id} names unknown grant ${a.grant}`);
      if (a.target != null) numbered(a.target);
      try { if (a.stream) DeterministicRng.fromState(a.stream); } catch (x) { fail(`attempt ${a.id}: ${(x as Error).message}`, x); }
    }
    let controllerStream: DeterministicRng | undefined;
    try { if (cp.stream) controllerStream = DeterministicRng.fromState(cp.stream); } catch (x) { fail(`controller stream: ${(x as Error).message}`, x); }

    const at = options.at ?? cp.time;
    const shift = at - cp.time;
    this.now = at;
    if (controllerStream) this.stream = controllerStream;
    this.attributes.restore(cp.attributes);
    this.tags.clear();
    this.instances.clear();
    this.active = [];
    this.queues.clear();
    this.nextHandle = cp.nextEffectHandle;
    this.nextGenerated = cp.nextGeneratedHandle ?? Math.min(0, ...cp.effects.map((e) => e.handle)) - 1;
    // Handle order is application order, which removeEffectsNamed follows.
    for (const inst of [...restored].sort((x, y) => x.handle - y.handle)) this.instances.set(inst.handle, inst);
    for (const inst of restored) {
      if (shift !== 0) {
        inst.start += shift;
        if (inst.expireAt !== undefined) inst.expireAt += shift;
      }
      if (inst.state === 'queued') {
        this.queue(inst.def.name).push(inst);
        this.attributes.hold(inst.handle, this.currentValueModifiers(inst));
        continue;
      }
      const def = inst.def;
      this.attributes.addModifiers(inst.handle, this.currentValueModifiers(inst), def.priority);
      if (!options.keepOrder) inst.order = this.group.nextOrder();
      this.active.push(inst);
      for (const t of def.grantedTags) this.tags.add(t);
    }
    this.abilities.restoreState(cp.abilities, { ability: (a) => ability(a), member, holder: (h) => holders.get(h) }, shift, options.keepOrder ?? false);
  }

  /**
   * @internal A world load (§14.6) that sets the clock of this controller's group: moves this
   * controller's clock to `t` with every tick-time deadline on it shifted by the same amount
   * (effect starts and expiries, so remaining durations and period progress; delay waits). Nothing
   * is processed, emitted or called back; handles, ordering keys, streams and pending asynchronous
   * attempts (on the monotonic clock) are kept. The event log keeps the times it recorded.
   */
  moveClock(t: number): void {
    const shift = t - this.now;
    this.now = t;
    if (shift === 0) return;
    for (const inst of this.instances.values()) {
      inst.start += shift;
      if (inst.expireAt !== undefined) inst.expireAt += shift;
    }
    this.abilities.shiftWaits(shift);
  }

  // -------------------------------------------------------------- effects
  /**
   * Applies an effect to this controller, by registered `name` or as a definition, at the current
   * time (§9.1, §9.6). `options.source` is the instigator; without it the effect is self-applied.
   * An effect with an `area` makes the area application (§17.3) and returns `{ outcome: 'area',
   * handle: null }`, made or not: `applyEffectInArea` gives its result.
   */
  applyEffect(effect: string | EffectDefinition, options: ApplyOptions = {}): ApplyResult {
    const r = this.applyAny(effect, options);
    return 'area' in r ? { outcome: 'area', handle: null } : r.one;
  }

  /**
   * `ApplyGameplayEffectInArea` (§4, §17.3): the same application as `applyEffect`, with the area
   * application's result. An effect with no `area` makes one ordinary application to this
   * controller: `made` with this one target and the handle its application returned (null when it
   * failed), or not made, with no target, when §9.1 makes no application (this controller no
   * longer exists, the instigator no longer exists or is on another clock).
   */
  applyEffectInArea(effect: string | EffectDefinition, options: ApplyOptions = {}): AreaResult {
    const r = this.applyAny(effect, options);
    if ('area' in r) return r.area;
    if (!r.made) return { made: false, targets: [] };
    return { made: true, targets: [{ target: this, handle: r.one.handle, result: r.one }] };
  }

  /**
   * @internal The one implementation of `applyEffect` and `applyEffectInArea`: an area application,
   * or one ordinary application and whether §9.1 made it.
   */
  applyAny(effect: string | EffectDefinition, options: ApplyOptions): { area: AreaResult } | { one: ApplyResult; made: boolean } {
    return this.group.operate(() => this.applyNow(effect, options));
  }

  private applyNow(effect: string | EffectDefinition, options: ApplyOptions): { area: AreaResult } | { one: ApplyResult; made: boolean } {
    const notMade = { one: { outcome: 'rejected' as const, handle: null }, made: false };
    // An area application made to a GC whose cleanup has begun is not an application to it: it is
    // a query at its anchor, made while the GC has one (§4.3, until step 5; §17.3). Any other
    // application to it is not made (§4.3). A name not resolved yet is not resolved for a GC gone.
    if (this.lifecycle === 'destroyed' && typeof effect === 'string' && !this.registry.has(effect)) return notMade;
    const def = this.definition(effect);
    if (def.area) return { area: this.lifecycle === 'destroyed' ? { made: false, targets: [] } : this.applyArea(def, def.area, options) };
    if (this.destroyed) return notMade;
    const instigator = options.source === undefined ? this : options.source;
    // §9.1: an instigator that no longer exists, or on another clock, makes no application.
    const made = !(instigator && instigator !== this &&
      (instigator.lifecycle === 'severed' || instigator.lifecycle === 'destroyed' || !sameInstant(instigator.now, this.now)));
    return { one: this.applyOne(def, options), made };
  }

  /**
   * An area application (§17.3): one query at application, then one ordinary application to each
   * target in order. The area application itself takes no handle, draws no seed and logs no event:
   * each target's application does (§9.1, §9.5 rule 3).
   */
  private applyArea(def: EffectDefinition, area: NonNullable<EffectDefinition['area']>, options: ApplyOptions): AreaResult {
    const failed: AreaResult = { made: false, targets: [] };
    const instigator = options.source === undefined ? this : options.source;
    // An area application needs an instigator: its filter and a Cone's direction are relative to
    // it (§17.3 rules 3 and 4). A scene whose region names an effect with an `area` is not loaded
    // (§17.4, §18.2), so no region reaches this; a host call with `source: null` still does, and
    // the application fails.
    if (!instigator) return failed;
    // As for one application (§9.1, §9.3 rule 4): an instigator that no longer exists, or whose
    // clock is at another time, fails it.
    // A GC in its cleanup instigates until its step 2 cut, as for one application (§4.3).
    if (instigator.lifecycle === 'severed' || instigator.lifecycle === 'destroyed') return failed;
    if (!sameInstant(instigator.now, this.now)) return failed;
    const level = levelOf(options.level);
    // Rule 3: the origin is WorldOrigin, else the anchor of the GC the application is made to,
    // which a GC in its cleanup keeps until step 5 (§4.3). With neither the application fails: the
    // instigator's anchor never stands in (§17.3).
    const origin = options.worldOrigin ?? this.placedAt();
    if (!origin) return failed;
    // A Cone points along the facing of the instigator's anchor; with no anchor there is no
    // facing, and the application fails (§17.1, §17.3).
    if (area.shape === 'Cone' && !instigator.placedAt()) return failed;
    // Rule 2: the radius is evaluated once, here. Spec gap: `Source: Target` reads the GC the
    // effect was applied to. A radius that is not finite and above zero fails the application, as
    // a Duration does (§9.1 test 3).
    const r = area.radius;
    let radius: number | undefined;
    if (typeof r === 'number') radius = r;
    else if (isCurve(r)) radius = this.curveAt(r, level);
    else {
      const from = (r.source === 'Source' ? instigator : this).attributes;
      if (from.has(r.backingAttribute)) radius = evaluateAttributeBased(r, from.current(r.backingAttribute));
    }
    if (radius === undefined || !Number.isFinite(radius) || !(radius > 0)) return failed;
    // Rules 1, 4 and 5: one query relative to the instigator, ordered by distance then creation
    // order, truncated to maxTargets.
    const filter = { requireTags: area.requireTags, excludeTags: area.excludeTags, affiliation: area.affiliation, maxResults: area.maxTargets };
    const hits = area.shape === 'Cone'
      ? overlapCone(instigator, origin, forwardOf(instigator.orientation), radius, area.halfAngleDeg!, filter)
      : overlapSphere(instigator, origin, radius, filter);
    // Rule 6: each target's application is an ordinary one. Spec gap: its instigator is the
    // area application's instigator; its WorldOrigin is the origin of the area application, also
    // when that came from an anchor. The area application is made once its query ran, whatever
    // each target's result, and logs no event of its own, made or not.
    const targets: AreaTarget[] = [];
    const stream = options.activation?.stream;
    for (const t of hits) {
      if (instigator.speculation && t !== instigator) {
        // Under prediction an application to another controller is shown, not made, and still
        // draws its seed (§13.8.4, §17.3 rule 7), then counts as a find of a calculation that
        // cannot be predicted, as on the predicting controller (§9.5 rule 4). A stopped attempt
        // makes no further application, so the remaining targets get none.
        if (def.executions && stream) stream.deriveSeed();
        if (instigator.refuseNonPredictable(def, options.activation?.attempt)) break;
        instigator.speculation.overlay(options.activation?.attempt ?? -1, t, def);
        targets.push({ target: t, handle: null, result: null });
        continue;
      }
      instigator.stoppedAt = false;
      const result = t.group.operate(() => t.applyOne(def, { ...options, source: instigator, worldOrigin: origin }));
      targets.push({ target: t, handle: result.handle, result });
      // §13.4 rule 5: a find on the instigator's own target stopped the attempt: no further application.
      if (instigator.stoppedAt) break;
    }
    return { made: true, targets };
  }

  /**
   * §9.5 rule 4: an application of an effect with a calculation that cannot be predicted, found
   * while speculating, whatever its result, once its seed is drawn and unless it is refused as
   * AuthoritativeOnly (§13.7: none of its calculations runs). The client either unwinds the
   * speculation (the hook throws) or stops the attempt (§13.4 rule 5): then true, the application
   * is not made and the attempt runs no further task. Without a hook, it is refused.
   */
  private refuseNonPredictable(def: EffectDefinition, attempt: number | undefined, calcs?: { calc: ExecutionCalculation }[]): boolean {
    if (!this.speculation || def.authoritativeOnly || !(calcs ?? this.calculationsOf(def)).some((c) => c.calc.predictable === false)) return false;
    if (this.speculation.nonPredictable?.(def, attempt) === 'stop') {
      if (attempt !== undefined) this.abilities.stop(attempt);
      this.stoppedAt = true;
      return true;
    }
    throw new UgasError('not-implemented', `effect ${JSON.stringify(def.name)}: a calculation with Predictable false cannot run under a PredictionClient; this runtime does not fall back to the authority outside a request's prediction (§9.5 rule 4)`);
  }

  /**
   * One application (§9.1), then, when it succeeded and its effect lists `removeEffectsWithTags`,
   * the removals it makes, in the same operation ("Removal on application"): the application is
   * complete first, events dispatched, then the matching instances held now are removed together
   * (§9.6 rule 5). A merge, a queued and a refreshed application remove too; a failed one does not.
   */
  private applyOne(def: EffectDefinition, options: ApplyOptions): ApplyResult {
    const result = this.applyOneMade(def, options);
    if (!def.removeEffectsWithTags || result.outcome === 'rejected') return result;
    const removed = this.removeTogether(this.matchingRemoval(def, def.removeEffectsWithTags));
    return removed.length ? { ...result, removed } : result;
  }

  /**
   * The instances a removal on application matches (§9.1 rule 1): running or waiting, of an effect
   * whose `grantedTags` or `effectTags` list one of `tags` or a descendant (whole segments). Never
   * an instance of the applying effect itself, nor of a runtime-generated effect (§9.7).
   */
  private matchingRemoval(def: EffectDefinition, tags: readonly string[]): Instance[] {
    const under = (t: string): boolean => tags.some((r) => t === r || t.startsWith(`${r}.`));
    return [...this.instances.values()].filter((i) => i.state !== 'ended' && i.def.name !== def.name &&
      !i.def.name.startsWith('<') && (i.def.grantedTags.some(under) || (i.def.effectTags ?? []).some(under)));
  }

  private applyOneMade(def: EffectDefinition, options: ApplyOptions): ApplyResult {
    // An application is made to a controller that exists (§9.1, §4.3): to one that no longer does,
    // none is made. It takes no handle, draws nothing and logs nothing: the controller changes no more.
    if (this.destroyed) return { outcome: 'rejected', handle: null };
    const now = this.now;
    const instigator = options.source === undefined ? this : options.source;
    // ... in the name of an instigator that exists (§9.1): otherwise it fails and changes nothing.
    // While its attempts are cancelled (step 1) a GC being destroyed still instigates: what its
    // cleanup tasks and end handlers apply to others is cut with the rest at step 2.
    if (instigator && instigator !== this && (instigator.lifecycle === 'severed' || instigator.lifecycle === 'destroyed')) return this.reject(def, now);
    // ... and one on the same clock (§9.3 rule 4): an instigator whose clock is at another time
    // fails the application, which changes nothing.
    if (instigator && !sameInstant(instigator.now, now)) return this.reject(def, now);
    const calcs = this.calculationsOf(def);
    // §9.5 rule 3: the applier draws the seed of an effect with Executions before the §9.1 tests,
    // whatever their result: from the activation's stream for a Commit or a task, else from this
    // controller's stream. The one place every application draws it.
    let stream: DeterministicRng | undefined;
    if (def.executions) {
      const parent = options.activation ? options.activation.stream : this.stream;
      if (parent) stream = parent.derive();
    }
    instigator?.heldBy(this);
    const source = instigator ?? this;
    const level = levelOf(options.level);
    if (this.speculation && def.authoritativeOnly) return this.reject(def, now);
    // §9.5 rule 4: found after the seed and the AuthoritativeOnly refusal, before the §9.1 tests.
    // A stopped attempt's application is not made: nothing is logged.
    if (this.refuseNonPredictable(def, options.activation?.attempt, calcs)) return { outcome: 'rejected', handle: null };

    // Application tag tests (§9.1), for every policy; a failed application changes nothing.
    if (!def.requiredTags.every((t) => this.tags.matches(t)) || def.blockedTags.some((t) => this.tags.matches(t)))
      return this.reject(def, now);

    // Test 3 (§9.1): every magnitude that is evaluated at application, and a HasDuration
    // `duration`, must evaluate. Modifiers on attributes this controller lacks are skipped first.
    const evaluated = this.evaluateApplication(def, source, level);
    if (!evaluated) return this.reject(def, now);
    const { modifiers, duration } = evaluated;
    const captures = this.captureOnApplication(calcs, source);
    if (!captures) return this.reject(def, now);

    if (def.durationPolicy === 'Instant') {
      // Every magnitude is evaluated, and every calculation run, before the write starts (§9.4.2:
      // at the execution). It takes the next number of the sequence (§9.1, §9.9) but leaves no
      // instance: the handle names nothing once the application returned. Its stream lives for
      // this one execution.
      const resolved = modifiers.map((m) => this.resolve(m));
      const results = stream ? this.runCalculations(calcs, { def, level, source: instigator, captures, stream }, now) : [];
      const handle = this.nextHandle++;
      this.attributes.write([...resolved, ...results]);
      this.emit('applied', def.name, now, handle);
      this.cues(def, 'Execute', now, level, instigator);
      return { outcome: 'applied', handle };
    }

    // Test 6 (§9.1, §9.3 rule 7): a period the time resolution at this instant does not exceed is
    // not accepted. Tested here, before anything changes; every failing test has the same outcome.
    if (def.period && !(timeResolution(now) < def.period.period)) return this.reject(def, now);
    const running = this.active.filter((i) => i.def.name === def.name);
    const queue = this.queue(def.name);
    // Test 4 (§9.1, §9.4.2): the live magnitudes must not close a dependency cycle. A merge is
    // checked against the instance's dependencies after the merge (§9.6).
    const merging = def.executionPolicy === 'RunInMerge' ? running[0] : undefined;
    if (this.closesCycle(def, modifiers, merging)) return this.reject(def, now);
    if (merging) {
      // One logical instance: only the end time moves, to the later of the two (§9.6).
      const inst = merging;
      if (inst.expireAt !== undefined) {
        if (def.durationPolicy === 'Infinite') inst.expireAt = undefined;
        else inst.expireAt = Math.max(inst.expireAt, now + duration!);
      }
      // A merge is an application: its Level replaces the instance's and every magnitude is
      // evaluated again from its context (a Snapshot captured again, a live one bound to its
      // source), in place: the merge does not make the instance the last applied (§9.6, §9.4.2).
      inst.level = level;
      inst.source = instigator;
      if (options.sourceAbility !== undefined) inst.ability = options.sourceAbility;
      else delete inst.ability;
      inst.modifiers = modifiers;
      // Its OnApplication captures are taken again; it keeps the stream of its first application (§9.5 rule 3).
      if (calcs.length) setCaptures(inst, captures);
      this.attributes.replaceMagnitudes(inst.handle, def.period ? modifiers.filter((m) => m.operation === 'Multiply') : modifiers);
      this.emit('merged', def.name, now, inst.handle);
      return { outcome: 'merged', handle: inst.handle };
    }
    // At the cap (§9.6): the tests above came first. The oldest instance is the first running one
    // in activation order, else the first waiting one.
    let oldest: Instance | undefined;
    if (def.maxInstances !== undefined && running.length + queue.length >= def.maxInstances) {
      if (!def.overflowPolicy) return this.reject(def, now);
      oldest = [...running].sort((a, b) => a.order - b.order)[0] ?? queue[0]!;
      if (def.overflowPolicy === 'RefreshDuration') {
        // No new instance: each running end becomes max(end, now + D); nothing else changes, no
        // tag event, no cue, no handle number taken. A waiting instance is not changed.
        if (duration !== undefined)
          for (const i of running) if (i.expireAt !== undefined) i.expireAt = Math.max(i.expireAt, now + duration);
        this.emit('refreshed', def.name, now, oldest.handle);
        return { outcome: 'refreshed', handle: oldest.handle };
      }
    }

    const inst: Instance = { handle: def.name.startsWith('<') ? this.nextGenerated-- : this.nextHandle++, def, state: 'queued', start: now, order: -1, level, source: instigator, ticks: 0, duration, modifiers, grants: [] };
    if (stream) inst.stream = stream;
    if (calcs.length) setCaptures(inst, captures);
    if (options.sourceAbility !== undefined) inst.ability = options.sourceAbility;
    if (this.expiryApplying !== undefined) inst.expiryApplied = this.expiryApplying;
    this.instances.set(inst.handle, inst);
    // An instance whose removal has begun is not running (§9.8 rule 6): an application made then
    // goes behind the instances already waiting, and runs at once only when none waits.
    let outcome: 'queued' | 'applied' = 'applied';
    if (def.executionPolicy === 'RunInSequence' && (running.length || queue.length)) {
      queue.push(inst);
      this.attributes.hold(inst.handle, this.currentValueModifiers(inst));
      this.emit('queued', def.name, now, inst.handle);
      outcome = 'queued';
    } else this.start(inst, now);
    if (!oldest) return { outcome, handle: inst.handle };
    // ReplaceOldest (§9.6): made as below the cap, then the instance that was the oldest is removed
    // as RemoveActiveGameplayEffect removes it, in the same operation. Under RunInParallel the new
    // instance already holds its tags and cue counts, so none reaches 0.
    this.removeNow(oldest.handle);
    return { outcome, handle: inst.handle, replaced: oldest.handle };
  }

  /** The activation stream of the active attempt named `attemptId` (§9.5 rule 3); undefined when it holds none or is not active. */
  attemptStream(attemptId: string): DeterministicRng | undefined {
    return this.abilities.attemptStream(attemptId);
  }

  /** @internal The numbers of the stopped attempts (§13.4 rule 5), for a prediction client's own captures. */
  stoppedAttempts(): number[] {
    return this.abilities.stoppedIds();
  }

  /** @internal Stops again the attempts numbered in `ids` after a client-side restore. */
  markStopped(ids: readonly number[]): void {
    this.abilities.markStopped(ids);
  }

  /** @internal Whether the active attempt named `attemptId` is stopped (§13.4 rule 5). */
  isAttemptStopped(attemptId: string): boolean {
    return this.abilities.isStoppedNamed(attemptId);
  }

  /** @internal Stops the active attempt named `attemptId`: it then ends with no cleanup task (§13.4 rule 5). */
  stopAttempt(attemptId: string): void {
    this.abilities.stopNamed(attemptId);
  }

  /** @internal The attempt ID (§8.8.1) of the running attempt numbered `attempt`; undefined when it has none. */
  attemptIdOf(attempt: number): string | undefined {
    return this.abilities.attemptIdOf(attempt);
  }

  /** The effect stream an active or queued instance holds (§9.5 rule 3); undefined when it holds none. */
  effectStream(handle: EffectHandle): DeterministicRng | undefined {
    const inst = this.instances.get(handle);
    return inst && inst.state !== 'ended' ? inst.stream : undefined;
  }

  /**
   * Removes an instance explicitly (§9.3 rule 6). Returns false when there is nothing to remove:
   * a handle never issued, one an Instant application took, or one already ended. Also false for
   * a handle below 1: a generated effect restored by a load is not addressable (§14.4).
   */
  removeEffect(handle: EffectHandle): boolean {
    if (!(handle >= 1)) return false;
    return this.group.operate(() => this.removeNow(handle));
  }

  /**
   * @internal A world load replaced the controllers of `gone` (§14.6 "Load"): an instance they
   * instigated has an instigator that no longer exists (§9.9), and each late `source` read of one of
   * them (a live magnitude, one evaluated at a periodic execution) keeps the Current Value its
   * Attribute has now (§9.4.2): one value per Attribute, the same for every modifier that reads it.
   * An active attempt that targets one of them keeps a target that is not selected (§10 rule 1).
   * Also used when a controller is destroyed (§4.3). Emits nothing; no value changes.
   */
  detachFrom(gone: ReadonlySet<GameplayController>): void {
    this.abilities.forgetTargets(gone);
    const goneAttributes = new Map([...gone].map((gc) => [gc.attributes, gc]));
    for (const inst of [...this.active, ...[...this.queues.values()].flat()]) {
      if (inst.source && gone.has(inst.source)) {
        const kept = this.sourceReads(inst);
        if (kept) inst.sourceLast = kept;
        inst.source = null;
      }
      if (!inst.modifiers.some((m) => m.from && goneAttributes.has(m.from))) continue;
      inst.modifiers = inst.modifiers.map((m) => {
        if (!m.from || !goneAttributes.has(m.from) || typeof m.magnitude === 'number') return m;
        const last = m.from.current(m.magnitude.backingAttribute);
        const { from: _from, ...rest } = m;
        return { ...rest, magnitude: evaluateAttributeBased(m.magnitude, last), last };
      });
      if (inst.state === 'queued') {
        this.attributes.removeModifiers(inst.handle);
        this.attributes.hold(inst.handle, this.currentValueModifiers(inst));
      } else this.attributes.replaceMagnitudes(inst.handle, this.currentValueModifiers(inst));
    }
  }

  /** @internal Removes any instance, a generated one restored by a load included (a world's region exit). */
  removeAnyEffect(handle: EffectHandle): boolean {
    return this.group.operate(() => this.removeNow(handle));
  }

  private removeNow(handle: EffectHandle): boolean {
    const inst = this.instances.get(handle);
    if (!inst || inst.state === 'ended') return false;
    if (inst.state === 'active') {
      this.end(inst, 'removed', this.now);
      return true;
    }
    const queue = this.queue(inst.def.name);
    queue.splice(queue.indexOf(inst), 1);
    this.attributes.removeModifiers(handle);
    inst.state = 'ended';
    this.emit('removed', inst.def.name, this.now, handle);
    return true;
  }

  /**
   * Removes every active and queued instance of the effect, whoever applied it (§10.8
   * `RemoveEffectFromOwner`), as instances removed together (§9.6): the waiting ones first, in the
   * order they were applied, then the running ones in the order they became active. No waiting
   * instance starts. Returns how many were removed.
   */
  removeEffectsNamed(effect: string): number {
    const named = [...this.instances.values()].filter((i) => i.def.name === effect && i.state !== 'ended');
    this.group.operate(() => this.removeTogether(named));
    return named.length;
  }

  /**
   * Instances removed together (§9.6): the waiting ones first, in the order they were applied, then
   * the running ones in the order they became active. With the waiting ones gone first, removing a
   * running `RunInSequence` instance finds its queue empty, so no successor starts. Each removal is
   * otherwise an ordinary one (§9.8 rule 4).
   */
  private removeTogether(list: readonly Instance[]): EffectHandle[] {
    // `instances` is kept in application order (insertion; a restore inserts by handle).
    const applied = [...this.instances.values()];
    const waiting = list.filter((i) => i.state === 'queued').sort((a, b) => applied.indexOf(a) - applied.indexOf(b));
    const running = list.filter((i) => i.state === 'active').sort((a, b) => a.order - b.order);
    return [...waiting, ...running].filter((i) => this.removeNow(i.handle)).map((i) => i.handle);
  }

  /**
   * An effect's `durationPolicy` and `grantedTags`, without registering or normalizing it: the
   * grant-time cost and cooldown check (§8.3) needs only these, and must not fail on a field this
   * runtime cannot model (such as a `CustomCalculation` duration) until the effect is applied.
   */
  effectShape(effect: string): { durationPolicy: unknown; grantedTags: string[]; area: boolean; removes: boolean } {
    const known = this.registry.get(effect);
    if (known) return { durationPolicy: known.durationPolicy, grantedTags: known.grantedTags, area: known.area !== undefined, removes: known.removeEffectsWithTags !== undefined };
    const raw = this.resolveEffect?.(effect);
    if (raw === undefined || raw === null) throw new Error(`unknown effect ${JSON.stringify(effect)}`);
    if (isEffectDefinition(raw)) return { durationPolicy: raw.durationPolicy, grantedTags: raw.grantedTags, area: raw.area !== undefined, removes: raw.removeEffectsWithTags !== undefined };
    const r = raw as { durationPolicy?: unknown; grantedTags?: unknown; area?: unknown; removeEffectsWithTags?: unknown };
    const tags = Array.isArray(r.grantedTags) ? r.grantedTags.filter((t): t is string => typeof t === 'string') : [];
    return { durationPolicy: longDurationPolicy(r), grantedTags: tags, area: r.area !== undefined,
      removes: Array.isArray(r.removeEffectsWithTags) && r.removeEffectsWithTags.length > 0 };
  }

  /** The registered definition of an effect, resolving it on first use. */
  effectDefinition(effect: string): EffectDefinition {
    return this.definition(effect);
  }

  /**
   * @internal The first running, then waiting, instance of a periodic effect whose period the time
   * resolution at the clock does not exceed: its record would be, or would be when it starts, outside the
   * window of the capture clock (§14.2, §14.3.3). A running instance's activation time was in the window
   * when it was applied or restored; only the clock moves.
   */
  outgrownPeriodic(): { name: string; handle: EffectHandle; period: number } | undefined {
    const resolution = timeResolution(this.now);
    const outgrown = (x: Instance) => x.def.period !== undefined && !(resolution < x.def.period.period);
    const i = this.active.find(outgrown) ?? [...this.queues.values()].flat().find(outgrown);
    return i && { name: i.def.name, handle: i.handle, period: i.def.period!.period };
  }

  /** Whether `applyEffect` would accept the application now (§9.1 tests, `maxInstances`); changes nothing. */
  wouldAccept(effect: string | EffectDefinition, options: ApplyOptions = {}): boolean {
    const def = this.definition(effect);
    // An area application has no single answer: each target's is its own (§17.3 rule 6).
    if (def.area) throw new UgasError('not-implemented', `effect ${JSON.stringify(def.name)}: wouldAccept has no answer for an effect with an area (§17.3)`);
    if (!def.requiredTags.every((t) => this.tags.matches(t)) || def.blockedTags.some((t) => this.tags.matches(t))) return false;
    const evaluated = this.evaluateApplication(def, options.source ?? this, levelOf(options.level));
    if (!evaluated) return false;
    if (!this.captureOnApplication(this.calculationsOf(def), options.source ?? this)) return false;
    if (def.durationPolicy === 'Instant') return true;
    if (def.period && !(timeResolution(this.now) < def.period.period)) return false;
    const running = this.active.filter((i) => i.def.name === def.name);
    const merging = def.executionPolicy === 'RunInMerge' ? running[0] : undefined;
    if (this.closesCycle(def, evaluated.modifiers, merging)) return false;
    if (merging || def.maxInstances === undefined || def.overflowPolicy) return true;
    return running.length + this.queue(def.name).length < def.maxInstances;
  }

  // ------------------------------------------------------------ abilities
  /**
   * Grants an ability by registered `name` or as a definition (§4.5 `GrantAbility`). A grant the
   * runtime refuses (§4.3: an extension task it does not implement, a cost or cooldown of the wrong
   * kind, an ability it cannot find or read) returns `null`, the invalid handle, is listed by
   * `refusedGrants()`, and changes nothing else. Only a programming error throws.
   */
  grantAbility(ability: string | AbilityDefinition, options: GrantOptions = {}): AbilityHandle | null {
    // A controller that no longer exists is granted nothing (§4.3): the invalid handle, nothing changes.
    if (this.destroyed) return null;
    const name = typeof ability === 'string' ? ability : ability.name;
    try {
      return this.abilities.grant(typeof ability === 'string' ? this.abilityDefinition(ability) : ability, options);
    } catch (e) {
      const code = errorCode(e);
      if (!isDataErrorCode(code)) throw e;
      this.refused.push({ ability: name, code, reason: (e as Error).message });
      return null;
    }
  }

  /**
   * `RemoveAbility` (§4.5): removes a grant, cancelling its active attempts and retiring its pending
   * ones first (§8.6 case 5, §8.8.1). Returns false and changes nothing for a handle the controller
   * does not hold, or for a grant an effect instance holds: remove the instance instead (§9.8 rule 5).
   */
  removeAbility(handle: AbilityHandle): boolean {
    return this.group.operate(() => this.abilities.remove(handle));
  }

  /**
   * `TryActivateAbilityByName` (§4.5, §8.3) at the current time: the controller's grants of the
   * ability, in grant order, stopping at the first that activates. With no grant of it, the
   * Granted check fails once. When grants exist and none activates, the result is the last attempt's.
   */
  /**
   * The §8.3 checks of one grant now, without activating: the first that fails, or undefined when
   * all pass. Nothing is committed, logged or cued.
   */
  checkAbilityActivation(handle: AbilityHandle, target?: GameplayController): ActivationCheck | undefined {
    return this.abilities.checkOnly(handle, target);
  }

  tryActivateAbilityByName(ability: string, target?: GameplayController): ActivationResult {
    return this.group.operate(() => this.abilities.tryActivateByName(ability, target));
  }

  /**
   * @internal The entries of an effect's `grantedAbilities` this controller grants, in declaration
   * order, with the ability each names (§9.8 rule 7: an entry whose ability the runtime refuses is
   * left out). Computed once per definition. `report`: list the refused entries in
   * `refusedGrants()`, once per definition.
   */
  effectGrants(def: EffectDefinition, report = false): readonly PlannedGrant[] {
    let known = this.grantPlans.get(def);
    if (!known) {
      known = { plan: [], refused: [] };
      for (const entry of def.grantedAbilities ?? []) {
        try {
          const ability = this.abilityDefinition(entry.ability);
          this.abilities.checkGrant(ability, { level: entry.level });
          known.plan.push({ def: ability, entry });
        } catch (e) {
          const code = errorCode(e);
          if (!isDataErrorCode(code)) throw e;
          known.refused.push({ ability: entry.ability, code, reason: (e as Error).message, effect: def.name });
        }
      }
      this.grantPlans.set(def, known);
    }
    if (report && !this.reportedPlans.has(def)) {
      this.reportedPlans.add(def);
      this.refused.push(...known.refused);
    }
    return known.plan;
  }

  /**
   * Reads the `grantedAbilities` of an effect now and lists its refused entries in
   * `refusedGrants()` (§9.8 rule 7), as a load does for each effect of the game that grants.
   * An application reports nothing again. Throws as `applyEffect` does for an effect it cannot read.
   */
  checkEffectGrants(effect: string | EffectDefinition): RefusedGrant[] {
    const def = this.definition(effect);
    this.effectGrants(def, true);
    return this.grantPlans.get(def)!.refused.map((r) => ({ ...r }));
  }

  /** §9.8 rule 1: a starting instance makes one grant per granted entry, in declaration order, and holds them. */
  private makeGrants(inst: Instance): void {
    // §13.7: only the authority makes grants; a predicted application makes none.
    if (!inst.def.grantedAbilities || this.speculation) return;
    const holder = { handle: inst.handle, effect: inst.def.name };
    inst.grants = this.effectGrants(inst.def, true).map(({ def, entry }) =>
      this.abilities.grant(def, { level: entry.level, ...(entry.inputId !== undefined && { inputId: entry.inputId }) }, holder));
  }

  /** Every curve of the data set this controller reads that the runtime refused (§9.4.2), in data order. */
  refusedCurves(): RefusedCurve[] {
    return this.curves.refused();
  }

  /** Every refused grant (§4.3), in the order it was attempted. */
  refusedGrants(): RefusedGrant[] {
    return this.refused.map((r) => ({ ...r }));
  }

  /** The same as `removeAbility`, its earlier name. */
  ungrantAbility(handle: AbilityHandle): boolean {
    return this.removeAbility(handle);
  }

  /**
   * `TryActivateAbility` (§4.5) at the current time: the §8.3 checks in order, Commit (§8.4), then
   * the task sequence up to its first wait (§10.7). On rejection nothing changed and `failed`
   * names the first check that failed. `options.attemptId` names the attempt (§8.8.1);
   * `options.stream` is its activation stream (§9.5 rule 3), held by the attempt from Commit and
   * kept in its checkpoints while it is active.
   */
  tryActivateAbility(handle: AbilityHandle | null, target?: GameplayController, options: { attemptId?: string; stream?: DeterministicRng } = {}): ActivationResult {
    // The invalid handle of a refused grant fails the Granted check (§4.3, §8.3 check 1).
    if (handle === null) return { activated: false, failed: 'Granted' };
    return this.group.operate(() => this.abilities.tryActivate(handle, target, options.attemptId, options.stream));
  }

  /** `CancelAbility` (§8.6): cancels the grant's active attempts. */
  cancelAbility(handle: AbilityHandle): void {
    this.group.operate(() => this.abilities.cancel(handle));
  }

  isAbilityActive(handle: AbilityHandle): boolean {
    return this.abilities.isActive(handle);
  }

  /** `GetGrantedAbilities` (§4.5): every grant, in grant order (§8.1), with the instance that holds it, if any (§9.8). */
  grantedAbilities(): GrantedAbility[] {
    return this.abilities.list();
  }

  /**
   * Removes several grants at once; their attempts, active or pending, are retired in start order
   * (§8.6, §8.8.1). A grant an effect instance holds is left as it is (§9.8 rule 5). Returns how many went.
   */
  ungrantAbilities(handles: readonly AbilityHandle[]): number {
    return this.group.operate(() => this.abilities.ungrantAll(handles));
  }

  /**
   * `StartAsyncActivation` (§8.8.3): the §8.3 checks now, then `PendingConfirmation` until a
   * validation result, a cancellation, an ungrant or the timeout: `timeoutMs` of real time on the
   * group's monotonic clock (`ControllerGroup.monotonicMs`), never gameplay time.
   * A retransmitted request (known ID, same payload) changes nothing. Throws a `UgasError` coded
   * `invalid-timeout`, `request-identity-reused` or `request-budget-exhausted`, changing nothing.
   */
  startAsyncActivation(request: AsyncActivationRequest): AttemptStatus {
    return this.group.operate(() => this.abilities.startAsync(request));
  }

  /** Delivers the validation result of a pending attempt (§8.8.3); ignored for any other. */
  resolveAsyncValidation(attemptId: string, ok: boolean): void {
    this.group.operate(() => this.abilities.resolveAsync(attemptId, ok));
  }

  /** Cancels an attempt by ID: pending (§8.8.5) or active (§8.6), also an active one a synchronous activation was given that ID. Ignored for an unknown or ended one. */
  cancelAttempt(attemptId: string): void {
    this.group.operate(() => this.abilities.cancelAttempt(attemptId));
  }

  /** @internal For `ControllerGroup.deliverTimeouts`. */
  dueTimeouts(nowMs: number): { attemptId: string; deadline: number; key: number }[] {
    return this.abilities.dueTimeouts(nowMs);
  }

  /** @internal For `ControllerGroup.deliverTimeouts`. */
  expireTimeout(attemptId: string): void {
    this.group.operate(() => this.abilities.expireTimeout(attemptId));
  }

  /** Every asynchronous attempt this controller knows, in start order. */
  attempts(): AttemptStatus[] {
    return this.abilities.attempts();
  }

  /** Every asynchronous attempt transition so far, in order. */
  get attemptEvents(): readonly AttemptEvent[] {
    return this.abilities.attemptEvents;
  }

  /** Delivers a gameplay event to this controller (§10.8 `WaitGameplayEvent`). */
  sendGameplayEvent(tag: string): void {
    this.group.operate(() => this.abilities.sendEvent(tag));
  }

  /** Host-driven input state for `WaitInputRelease` (§10.8). Inputs start released. */
  setInputHeld(inputId: string, held: boolean): void {
    if (this.destroyed) return;
    this.group.operate(() => this.abilities.setInputHeld(inputId, held));
  }

  // ---------------------------------------------------------------- reads
  get attributeNames(): readonly string[] {
    return this.attributes.names;
  }

  currentValue(attribute: string): number {
    return this.attributes.current(attribute);
  }

  baseValue(attribute: string): number {
    return this.attributes.base(attribute);
  }

  /** `ExplicitTagCounts` of one tag (§7.2). */
  tagCount(tag: string): number {
    return this.tags.count(tag);
  }

  /** `AllTagCounts` of one tag: its own grants and those of its descendants (§7.2). */
  allTagCount(tag: string): number {
    return this.tags.allCount(tag);
  }

  /** Every held tag with its explicit count. */
  explicitTags(): Map<string, number> {
    return this.tags.explicitCounts();
  }

  /** Active effect instances, in the order they became active. */
  activeEffects(): { handle: EffectHandle; effect: string }[] {
    return this.active.map((i) => ({ handle: i.handle, effect: i.def.name }));
  }

  /** Periodic executions of every instance of an effect, including executions on application, due at or before `until`. */
  executions(effect: string, until = Infinity): number {
    return this.log.filter((e) => e.event === 'executed' && e.effect === effect &&
      (e.at <= until || sameInstant(e.at, until))).length;
  }

  /** Every effect event so far, in the order processed. */
  get events(): readonly EffectEvent[] {
    return this.log;
  }

  /**
   * The §8.3 cost check for an Instant cost effect: its modifiers applied to each Base Value in
   * authored order, without clamping, leave it at or above the attribute's resolved `min` (0 when none).
   * A cost that cannot be worked out is not affordable: a modifier on an attribute this controller
   * does not register, or a magnitude whose backing attribute it does not register, answers `false`.
   * Unlike an ordinary application (§9.1), such a modifier is not skipped. A curve is read at
   * `level` (the grant's, §9.9; default 1); one the runtime cannot resolve answers `false`.
   *
   * The cost effect's `executions` run too, after the modifiers, as the Commit would run them: on a
   * copy of the streams, with the numbers the Commit would draw (§8.3). `activation` is the attempt's
   * activation stream when it has one (a `PredictionKey`, §13.8.1); without it, the copy takes the
   * derived seed the Commit would take from the controller stream. The check draws nothing itself.
   * A capture or a result on an attribute this controller does not register answers `false`.
   */
  canAfford(cost: string | EffectDefinition, level?: number, activation?: DeterministicRng): boolean {
    const def = this.definition(cost);
    if (def.durationPolicy !== 'Instant') throw new UgasError('data-refused', `cost effect ${JSON.stringify(def.name)} is not Instant (§8.3)`);
    const at = levelOf(level);
    const scratch = new Map<string, number>();
    const bound: BoundModifier[] = [];
    for (const m of def.modifiers) {
      if (!this.attributes.has(m.attribute)) return false;
      if (isCurve(m.magnitude)) {
        const v = this.curveAt(m.magnitude, at);
        if (v === undefined) return false;
        bound.push({ ...m, magnitude: v });
        continue;
      }
      if (typeof m.magnitude !== 'number' && !this.attributes.has(m.magnitude.backingAttribute)) return false;
      bound.push(m as BoundModifier);
    }
    // Every calculation is run on copies: the activation stream the Commit would hold, and the
    // effect stream it would derive from it for the cost (§9.5 rule 3). Nothing here is drawn.
    const calcs = this.calculationsOf(def);
    let results: ResolvedModifier[] = [];
    // A predicting client runs no calculation that cannot be predicted (§9.5 rule 4): the activation
    // is not predicted, and the client's check reads the Modifiers alone.
    if (calcs.length && !((this.predicted || this.speculation) && calcs.some((c) => c.calc.predictable === false))) {
      const captures = this.captureOnApplication(calcs, this);
      if (!captures) return false;
      const parent = activation ? DeterministicRng.fromState(activation.save()) : DeterministicRng.fromState(this.stream.save()).derive();
      const stream = parent.derive();
      const all = this.runCalculations(calcs, { def, level: at, source: this, captures, stream }, this.time, true);
      if (all.some((r) => !this.attributes.has(r.attribute))) return false;
      results = all;
    }
    // Magnitudes are evaluated as they would be on application (§8.3, §9.4.2); the results follow
    // the modifiers, as in an execution (§9.5).
    for (const m of [...bound.map((x) => this.resolve(x)), ...results]) {
      let v = scratch.get(m.attribute) ?? this.attributes.base(m.attribute);
      if (m.operation === 'Add' || m.operation === 'AddPost') v += m.magnitude;
      else if (m.operation === 'Multiply') v *= m.magnitude;
      else v = m.magnitude;
      scratch.set(m.attribute, v);
    }
    for (const [attribute, v] of scratch) if (v < (this.attributes.min(attribute) ?? 0)) return false;
    return true;
  }

  // ------------------------------------------------------------ internals
  private start(inst: Instance, now: number): void {
    const def = inst.def;
    // The cycle was checked at application (§9.4.2); a queued instance's held dependencies
    // become its modifiers.
    this.attributes.removeModifiers(inst.handle);
    this.attributes.addModifiers(inst.handle, this.currentValueModifiers(inst), def.priority);
    inst.state = 'active';
    inst.start = now;
    inst.order = this.group.nextOrder();
    if (def.durationPolicy === 'HasDuration') inst.expireAt = now + inst.duration!;
    this.active.push(inst);
    for (const t of def.grantedTags) this.tags.add(t);
    this.makeGrants(inst);
    this.emit('applied', def.name, now, inst.handle);
    for (const c of def.cues ?? []) if (this.cueCount(c) === 1) this.cue(c, 'Add', def, now, inst.level, inst.source);
    if (def.period?.executeOnApplication) this.execute(inst, now);
    this.abilities.settleTagWaits();
  }

  private execute(inst: Instance, at: number): void {
    // A live magnitude is evaluated, an OnExecution capture read and every calculation run at each
    // execution (§9.4.2, §9.5), all before the write starts. Then the effect's Modifiers, then the
    // results, calculations in declaration order. An instance without a stream runs no calculation
    // (§13.8.6), nor, on a predicting client, one whose effect has a calculation that cannot be
    // predicted: none of its calculations runs and nothing is drawn.
    const resolved = periodicWrites(inst.modifiers).map((m) => this.resolve(m));
    const calcs = this.calculationsOf(inst.def);
    const results = inst.stream && !(this.speculation && calcs.some((c) => c.calc.predictable === false))
      ? this.runCalculations(calcs, { def: inst.def, level: inst.level, source: inst.source, captures: inst.captures ?? {}, stream: inst.stream, ...(inst.sourceLast && { sourceLast: inst.sourceLast }) }, at)
      : [];
    this.attributes.write([...resolved, ...results]);
    this.emit('executed', inst.def.name, at, inst.handle);
    this.cues(inst.def, 'Execute', at, inst.level, inst.source);
  }

  /**
   * The late `source` reads of an instance's calculations (`OnExecution` Source captures, §9.4.2)
   * on an instigator that is another controller: each Attribute's Current Value now, or its kept
   * value once the instigator is gone. Undefined when there are none.
   */
  private sourceReads(inst: Instance): Record<string, number> | undefined {
    if (!inst.def.executions) return undefined;
    if (!inst.source) return inst.sourceLast;
    if (inst.source === this) return undefined;
    const out: Record<string, number> = {};
    for (const { calc } of this.calculationsOf(inst.def))
      for (const c of calc.sourceCaptures ?? [])
        if (c.captureTime === 'OnExecution') out[c.attribute] = inst.source.attributes.current(c.attribute);
    return Object.keys(out).length ? out : undefined;
  }

  /** The calculations an effect names, in declaration order; throws `unknown-calculation` for one nobody registered. */
  private calculationsOf(def: EffectDefinition): { name: string; calc: ExecutionCalculation }[] {
    return (def.executions ?? []).map((name) => {
      const calc = this.group.calculation(name);
      if (!calc) throw new UgasError('unknown-calculation', `effect ${JSON.stringify(def.name)}: executions names calculation ${JSON.stringify(name)}, which is not registered (§9.5, §15.5)`);
      return { name, calc };
    });
  }

  /**
   * The `OnApplication` captures of an application (§9.5): Source from the instigator, Target from
   * this controller, Current Values. Null when a captured Attribute, of either capture time, is not
   * registered on the side it reads: the magnitude cannot be evaluated (§9.1 test 3).
   */
  private captureOnApplication(calcs: readonly { calc: ExecutionCalculation }[], source: GameplayController): { source?: Record<string, number>; target?: Record<string, number> } | null {
    const out: { source?: Record<string, number>; target?: Record<string, number> } = {};
    for (const { calc } of calcs)
      for (const [side, list, gc] of [['source', calc.sourceCaptures, source], ['target', calc.targetCaptures, this]] as const)
        for (const c of list ?? []) {
          if (!gc.attributes.has(c.attribute)) return null;
          if (c.captureTime === 'OnApplication') (out[side] ??= {})[c.attribute] = gc.attributes.current(c.attribute);
        }
    return out;
  }

  /**
   * Runs the calculations of one execution, in declaration order, with the effect stream as
   * `context.rng`, and returns their results in order. Results on an Attribute this controller
   * does not register are skipped, as a Modifier's are (§9.1), unless `keepAll` (the cost check, §8.3).
   */
  private runCalculations(calcs: readonly { name: string; calc: ExecutionCalculation }[],
    x: { def: EffectDefinition; level: number; source: GameplayController | null; captures: { source?: Record<string, number>; target?: Record<string, number> }; stream: DeterministicRng; sourceLast?: Record<string, number> },
    at: number, keepAll = false): ResolvedModifier[] {
    const rng = x.stream;
    const context = { rng: { nextFloat: () => rng.nextFloat(), nextInt: (a: number, b: number) => rng.nextInt(a, b) }, effect: x.def.name, level: x.level, at };
    const out: ResolvedModifier[] = [];
    for (const { name, calc } of calcs) {
      const side = (which: 'Source' | 'Target') => {
        const values = new Map<string, number>();
        for (const c of (which === 'Source' ? calc.sourceCaptures : calc.targetCaptures) ?? []) {
          if (c.captureTime === 'OnApplication') { const v = x.captures[which === 'Source' ? 'source' : 'target']?.[c.attribute]; if (v !== undefined) values.set(c.attribute, v); continue; }
          // OnExecution: read now. A Source read once the instigator is gone is its kept value (§9.4.2).
          if (which === 'Target') values.set(c.attribute, this.attributes.current(c.attribute));
          else if (x.source) values.set(c.attribute, x.source.attributes.current(c.attribute));
          else if (x.sourceLast?.[c.attribute] !== undefined) values.set(c.attribute, x.sourceLast[c.attribute]!);
          else values.set(c.attribute, this.attributes.current(c.attribute));
        }
        return captured(name, values);
      };
      const results: readonly ModifierResult[] = calc.execute(side('Source'), side('Target'), context);
      for (const r of results) {
        checkResult(name, r);
        if (keepAll || this.attributes.has(r.attribute)) out.push({ attribute: r.attribute, operation: r.operation, magnitude: r.magnitude });
      }
    }
    return out;
  }

  /** The controller stream's position (§9.5 rule 3): plain data, as a checkpoint and a save hold it. */
  controllerStreamState(): RngState {
    return this.stream.save();
  }

  /** @internal Installs a controller stream position (a load, §14.3.6; a failed Commit's rollback, §9.5 rule 3). */
  setControllerStream(state: RngState): void {
    this.stream = DeterministicRng.fromState(state);
  }

  /** @internal The controller stream itself: an attempt with no `PredictionKey` derives its activation stream from it at Commit. */
  get controllerStream(): DeterministicRng {
    return this.stream;
  }

  /** When the next scheduled execution is due: `start + n × period`, put on the expiry when it is the same instant. */
  private nextExecution(inst: Instance): number | undefined {
    if (!inst.def.period) return undefined;
    const due = inst.start + (inst.ticks + 1) * inst.def.period.period;
    return inst.expireAt !== undefined && sameInstant(due, inst.expireAt) ? inst.expireAt : due;
  }

  /**
   * What this controller would process next at `instant`: rank 0 a due wait, 1 an execution,
   * 2 an expiry, with the ordering key from the group's sequence; undefined when nothing is due.
   */
  private dueStep(instant: number): { rank: number; key: number } | undefined {
    const wait = this.abilities.dueWaitKey(instant, sameInstant);
    if (wait !== undefined) return { rank: 0, key: wait };
    for (const i of this.active) {
      const due = this.nextExecution(i);
      if (due !== undefined && sameInstant(due, instant)) return { rank: 1, key: i.order };
    }
    for (const i of this.active) if (i.expireAt !== undefined && sameInstant(i.expireAt, instant)) return { rank: 2, key: i.order };
    return undefined;
  }

  /** Processes one event due at `first`: a wait, else an execution, else an expiry (see `dueStep`). */
  private processInstantStep(first: number): void {
    {
      if (this.abilities.completeDueWait(first, sameInstant)) return;
      const ticking = this.active.find((i) => {
        const due = this.nextExecution(i);
        return due !== undefined && sameInstant(due, first);
      });
      if (ticking) {
        const due = this.nextExecution(ticking)!;
        ticking.ticks++;
        this.execute(ticking, due);
        return;
      }
      const expiring = this.active.find((i) => i.expireAt !== undefined && sameInstant(i.expireAt, first));
      if (expiring) {
        const at = expiring.expireAt!;
        this.end(expiring, 'expired', at);
        this.applyExpirationEffects(expiring, at);
      }
    }
  }

  /**
   * §9.2 "Expiration effects": after an expiry is complete (its execution, its removal with events
   * and cues, a `RunInSequence` successor's start, all done by `end`), each listed effect is applied
   * to this controller, in listed order, in the same operation, before the next expiry of the
   * instant. Only an expiry calls this; no removal does. Each is an ordinary application with the
   * instance's `level`, instigator and source ability; no activation, so a seed comes from this
   * controller's stream (§9.5 rule 3). An instance with no instigator (a region's, or one whose
   * instigator is gone, `detachFrom`) applies with none: `source` reads the target and an `area` is
   * not made. The results are returned to nobody. §13.7: a client's simulated step applies none.
   * An entry that names no effect this runtime has is reported (`refusedExpirationEffects`) and
   * applies nothing; the next entry is applied.
   *
   * §9.2 "Chains": an instance an expiry applied that expires at the same instant as that expiry
   * (§9.3 rule 7) applies none of its list, so a chain makes at most one link in an instant.
   */
  private applyExpirationEffects(inst: Instance, at: number): void {
    const names = inst.def.expirationEffects;
    if (!names || this.speculation || this.destroyed) return;
    const by = inst.expiryApplied;
    if (by && (sameInstant(by.at, at) || sameInstant(by.clock, at))) return;
    const outer = this.expiryApplying;
    this.expiryApplying = { at, clock: this.now };
    try {
      this.applyExpirationList(inst, names);
    } finally {
      this.expiryApplying = outer;
    }
  }

  private applyExpirationList(inst: Instance, names: readonly string[]): void {
    for (const name of names) {
      if (!this.registry.has(name) && (this.resolveEffect?.(name) ?? undefined) === undefined) {
        this.reportExpirationEntry(inst.def.name, name, 'data-refused', `effect ${JSON.stringify(inst.def.name)}: expirationEffects names ${JSON.stringify(name)}, an effect the runtime does not have (§9.2)`);
        continue;
      }
      let def: EffectDefinition;
      try {
        def = this.definition(name);
      } catch (e) {
        // An effect the runtime refuses to read is not one it has.
        const code = errorCode(e);
        if (!isDataErrorCode(code)) throw e;
        this.reportExpirationEntry(inst.def.name, name, code, (e as Error).message);
        continue;
      }
      this.applyNow(def, {
        source: inst.source, level: inst.level, ...(inst.ability !== undefined && { sourceAbility: inst.ability }),
      });
    }
  }

  private reportExpirationEntry(effect: string, entry: string, code: DataErrorCode, reason: string): void {
    if (this.refusedExpirations.some((r) => r.effect === effect && r.entry === entry)) return;
    this.refusedExpirations.push({ effect, entry, code, reason });
  }

  /**
   * Every `expirationEffects` entry this controller could not apply (§9.2 "An unknown name"): an
   * authoring error, reported once per effect and entry, in the order found (at an expiry). The
   * entry applies nothing; the effect behaves as if it were absent.
   */
  refusedExpirationEffects(): RefusedExpirationEffect[] {
    return this.refusedExpirations.map((r) => ({ ...r }));
  }

  private end(inst: Instance, kind: 'expired' | 'removed', at: number): void {
    // From here the instance is no longer an instance of its effect (§9.8 rule 6): removing it
    // again returns false, a merge does not find it, and it counts toward no cap.
    inst.state = 'ended';
    this.active = this.active.filter((i) => i !== inst);
    // §9.8 rule 4: the attempts of its grants are cancelled, in activation order across them, and
    // its pending ones retired; then its grants go; then its modifiers and tags, events and cues.
    if (inst.grants.length) {
      const held = inst.grants;
      inst.grants = [];
      this.abilities.ungrantAll(held, true);
    }
    this.attributes.removeModifiers(inst.handle);
    for (const t of inst.def.grantedTags) this.tags.remove(t);
    this.emit(kind, inst.def.name, at, inst.handle);
    for (const c of inst.def.cues ?? []) if (this.cueCount(c) === 0) this.cue(c, 'Remove', inst.def, at, inst.level, inst.source);
    // RunInSequence: the next queued application starts the instant this one ends, unless an
    // application made during the removal already runs (§9.8 rule 6: none waited then).
    const next = this.active.some((i) => i.def.name === inst.def.name) ? undefined : this.queue(inst.def.name).shift();
    if (next) this.start(next, at);
    this.abilities.settleTagWaits();
  }

  /**
   * A periodic effect's Add, AddPost and Override are written on executions; only its Multiply
   * stays a Current-Value modifier, and only those make live dependencies (§5.2, §9.3 rule 5, §9.4.2).
   */
  private currentValueModifiers(inst: { def: EffectDefinition; modifiers: readonly BoundModifier[] }): readonly BoundModifier[] {
    return inst.def.period ? inst.modifiers.filter((m) => m.operation === 'Multiply') : inst.modifiers;
  }

  /** §9.1 test 4: whether the application's live magnitudes would close a dependency cycle; `merging` is the instance a RunInMerge re-application merges into. */
  private closesCycle(def: EffectDefinition, modifiers: readonly BoundModifier[], merging: Instance | undefined): boolean {
    const cv = this.currentValueModifiers({ def, modifiers });
    return this.attributes.closesCycle(merging?.handle ?? (def.name.startsWith('<') ? this.nextGenerated : this.nextHandle), cv, merging !== undefined);
  }

  private reject(def: EffectDefinition, now: number): ApplyResult {
    this.emit('rejected', def.name, now, null);
    return { outcome: 'rejected', handle: null };
  }

  private queue(name: string): Instance[] {
    let q = this.queues.get(name);
    if (!q) this.queues.set(name, (q = []));
    return q;
  }

  /** Active instances on this controller whose effect carries cue tag `cue` (§12.4 reference count). */
  private cueCount(cue: string): number {
    let n = 0;
    for (const i of this.active) if (i.def.cues?.includes(cue)) n++;
    return n;
  }

  /**
   * The looping cues that are on (§12.4 `GetActiveCues`): for each tag, an `Add` with the controller's
   * current time, the context of the first-activated running instance carrying it, and its count.
   * Order: the order those instances became active; tags whose first instance is the same one follow
   * the order of that effect's cue list. Sends nothing. A host reads it to start looping cues from
   * restored state, after a load or a rollback.
   */
  activeCues(): ActiveCue[] {
    const at = this.time;
    return [...this.loopingCues()].map(([cue, c]) => ({ cue, type: 'Add', effect: c.effect, level: c.level, at, source: c.source, count: c.count }));
  }

  /**
   * @internal Each looping cue tag on this controller with its count (§12.4) and the context of the
   * first-activated active instance carrying it, in the order those instances became active (ties: the
   * effect's cue list order). Read by `activeCues` and by the prediction client around a quiet rollback.
   */
  loopingCues(): Map<string, { count: number; effect: string; level: number; source: GameplayController | null }> {
    const out = new Map<string, { count: number; effect: string; level: number; source: GameplayController | null }>();
    for (const i of [...this.active].sort((a, b) => a.order - b.order))
      for (const c of new Set(i.def.cues ?? [])) {
        const known = out.get(c);
        if (known) known.count++;
        else out.set(c, { count: 1, effect: i.def.name, level: i.level, source: i.source });
      }
    return out;
  }

  /** @internal Records an `Add` or `Remove` the prediction client sends after a quiet rollback (§13.8.5). */
  reconcileCue(cue: string, type: 'Add' | 'Remove', ctx: { effect: string; level: number; source: GameplayController | null }, at: number): void {
    this.group.recordCue(this, { cue, type, effect: ctx.effect, level: ctx.level, at, source: ctx.source });
  }

  private cues(def: EffectDefinition, type: CueType, at: number, level: number, source: GameplayController | null): void {
    for (const c of def.cues ?? []) this.cue(c, type, def, at, level, source);
  }

  private cue(cue: string, type: CueType, def: EffectDefinition, at: number, level: number, source: GameplayController | null): void {
    if (this.speculation?.quiet) return;
    this.group.recordCue(this, { cue, type, effect: def.name, level, at, source });
  }

  private emit(event: EffectEventKind, effect: string, at: number, handle: EffectHandle | null): void {
    const e: EffectEvent = { event, effect, at, handle };
    this.log.push(e);
    this.group.record(this, e);
  }

  /** A modifier with its magnitude evaluated now, on the controller it reads (§9.4.2). */
  private resolve(m: BoundModifier): ResolvedModifier {
    if (typeof m.magnitude === 'number') return { attribute: m.attribute, operation: m.operation, magnitude: m.magnitude, ...(m.channel !== undefined && { channel: m.channel }) };
    const from = m.from ?? this.attributes;
    return { attribute: m.attribute, operation: m.operation, ...(m.channel !== undefined && { channel: m.channel }),
      magnitude: evaluateAttributeBased(m.magnitude, from.current(m.magnitude.backingAttribute)) };
  }

  private register(raw: unknown): EffectDefinition {
    const def = isEffectDefinition(raw) ? raw : normalizeEffect(raw);
    if (this.registry.has(def.name)) throw new UgasError('data-refused', `effect ${JSON.stringify(def.name)} is registered twice`);
    this.calculationsOf(def);
    this.registry.set(def.name, def);
    return def;
  }

  /** Modifiers whose target attribute this controller registers; the others are skipped (§9.1). */
  private applicable(modifiers: readonly EffectModifier[]): EffectModifier[] {
    return modifiers.filter((m) => this.attributes.has(m.attribute));
  }

  /**
   * What one application evaluates when it is made (§9.4.2), also for an instance that then waits
   * in a RunInSequence queue: the applicable modifiers with `Snapshot: true` magnitudes captured,
   * and a HasDuration effect's `duration`; every other `AttributeBased` magnitude is bound to the
   * controller it reads: `Source: Source` the instigator `source`, `target` this one. Null when
   * test 3 of §9.1 fails: a magnitude reads an attribute that controller does not register, or the
   * duration is not finite and above zero.
   */
  private evaluateApplication(def: EffectDefinition, source: GameplayController, level: number): { modifiers: BoundModifier[]; duration?: number } | null {
    const readFrom = (m: AttributeBasedMagnitude): Attributes => (m.source === 'Source' ? source : this).attributes;
    const modifiers: BoundModifier[] = [];
    for (const m of this.applicable(def.modifiers)) {
      if (isCurve(m.magnitude)) {
        const v = this.curveAt(m.magnitude, level);
        if (v === undefined) return null;
        modifiers.push({ ...m, magnitude: v });
        continue;
      }
      if (typeof m.magnitude === 'number') { modifiers.push(m as BoundModifier); continue; }
      const from = readFrom(m.magnitude);
      if (!from.has(m.magnitude.backingAttribute)) return null;
      const bound: BoundModifier = from === this.attributes ? m as BoundModifier : { ...m, magnitude: m.magnitude, from };
      modifiers.push(m.magnitude.snapshot && def.durationPolicy !== 'Instant'
        ? { ...this.resolve(bound), captured: from.current(m.magnitude.backingAttribute) } : bound);
    }
    if (def.durationPolicy !== 'HasDuration') return { modifiers };
    const d = def.duration!;
    if (typeof d === 'number') return { modifiers, duration: d };
    if (isCurve(d)) {
      const duration = this.curveAt(d, level);
      return duration !== undefined && Number.isFinite(duration) && duration > 0 ? { modifiers, duration } : null;
    }
    const from = readFrom(d);
    if (!from.has(d.backingAttribute)) return null;
    const duration = evaluateAttributeBased(d, from.current(d.backingAttribute));
    return Number.isFinite(duration) && duration > 0 ? { modifiers, duration } : null;
  }

  /** @internal Whether the standing dependencies (bounds, live and held magnitudes) form a cycle (§9.4.2); changes nothing. */
  hasDependencyCycle(): boolean {
    return this.attributes.hasCycle();
  }

  /** @internal The definition of an ability by `name` (§14.2: a capture reads an active attempt's cleanup tasks). */
  abilityDefinitionOf(name: string): AbilityDefinition {
    return this.abilityDefinition(name);
  }

  /** @internal Whether some data defines an ability `name`, readable or not (§14.4.1 `unknown-reference`). */
  definesAbility(name: string): boolean {
    try {
      return this.findAbility(name) !== undefined;
    } catch {
      return true;
    }
  }

  /** @internal Throws the refusal granting `name` with `options` would make (§4.3, §8.3); changes nothing. */
  checkAbilityGrant(name: string, options: GrantOptions): void {
    this.abilities.checkGrant(this.abilityDefinition(name), options);
  }

  /** @internal A curve magnitude at a level (§9.4.2) for a restore (§14.4); undefined when the curve is unknown or refused. */
  curveMagnitude(m: { curve: string; value?: number }, level: number): number | undefined {
    return this.curveAt(m, level);
  }

  /** A curve magnitude at a level (§9.4.2), or undefined when the curve is unknown or refused. */
  private curveAt(m: { curve: string; value?: number }, level: number): number | undefined {
    const points = this.curves.points(m.curve);
    if (!points) return undefined;
    const y = curveValue(points, level);
    return m.value === undefined ? y : m.value * y;
  }

  private registerAbility(raw: unknown): AbilityDefinition {
    const def = isAbilityDefinition(raw) ? raw : normalizeAbility(raw);
    if (this.abilityRegistry.has(def.name)) throw new UgasError('data-refused', `ability ${JSON.stringify(def.name)} is registered twice`);
    this.abilityRegistry.set(def.name, def);
    return def;
  }

  private abilityDefinition(name: string): AbilityDefinition {
    // Spec silent on a name nothing defines: refused like any grant the data does not allow.
    return this.findAbility(name) ?? (() => { throw new UgasError('data-refused', `unknown ability ${JSON.stringify(name)}`); })();
  }

  /** The ability `name`, undefined when nothing defines it; throws when the data has it but it cannot be read (§4.3). */
  private findAbility(name: string): AbilityDefinition | undefined {
    const known = this.abilityRegistry.get(name);
    if (known) return known;
    const unreadable = this.unreadableAbilities.get(name);
    if (unreadable) throw new UgasError(unreadable.code, unreadable.reason);
    const raw = this.resolveAbility?.(name);
    if (raw === undefined || raw === null) return undefined;
    const def = this.registerAbility(raw);
    if (def.name !== name) {
      this.abilityRegistry.delete(def.name);
      throw new Error(`resolveAbility(${JSON.stringify(name)}) returned ability ${JSON.stringify(def.name)}`);
    }
    return def;
  }

  private definition(effect: string | EffectDefinition): EffectDefinition {
    if (typeof effect !== 'string') return effect;
    const known = this.registry.get(effect);
    if (known) return known;
    const raw = this.resolveEffect?.(effect);
    if (raw === undefined || raw === null) throw new Error(`unknown effect ${JSON.stringify(effect)}`);
    const def = this.register(raw);
    if (def.name !== effect) {
      this.registry.delete(def.name);
      throw new Error(`resolveEffect(${JSON.stringify(effect)}) returned effect ${JSON.stringify(def.name)}`);
    }
    return def;
  }
}

/** A periodic execution writes Add, AddPost and Override, never Multiply (§5.2). */
function periodicWrites<M extends EffectModifier>(modifiers: readonly M[]): M[] {
  return modifiers.filter((m) => m.operation !== 'Multiply');
}

function isCurve(m: Magnitude | undefined): m is { type: 'Curve'; curve: string; value?: number } {
  return typeof m === 'object' && m.type === 'Curve';
}


function setCaptures(inst: Instance, captures: { source?: Record<string, number>; target?: Record<string, number> }): void {
  if (captures.source || captures.target) inst.captures = captures;
  else delete inst.captures;
}
