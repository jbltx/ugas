// The owning client's network prediction of one GameplayController (§13.4, §13.5, §13.8, §8.8.4,
// §8.8.5). The client predicts the requests it sends, journals every simulated frame, and on an
// authoritative update installs the authority's controller checkpoint and replays the journal on
// top of it. The authority is not simulated here, and there is no transport or wire format: the
// host hands `receive` the update already decoded.
//
// Rolled back on an update: the owning controller's gameplay state, through its checkpoint. Not
// rolled back: request identities, terminal outcomes, the watermark, the revision, cancellation
// records, the event logs, the group's monotonic clock and ordering sequence.
//
// Cancellation (§8.8.5): `cancel` ends the request's predicted attempts as §8.6 does, inside the
// speculation (cost and cooldown stay), and records their attempt IDs. A record is not undone by a
// rollback: whenever the attempt is replayed, and whenever an installed checkpoint still holds it
// active (`AttemptState.attemptId`), it is ended again, without cues. A record is retired once the
// watermark has passed its Base and an installed checkpoint no longer holds the attempt active, or
// on reconnect. A node's attempt ID is `predictedAttemptId(base, sub)`.
//
// Random streams (§9.5 rule 3, §9.5.1, §13.8.6): a stream has one holder and is part of its state.
// Each applied node's attempt holds its activation stream, the stream of (the request's `seed`,
// its Sub), given at Commit and started again each time the node is applied (its first prediction
// and every replay), so a replay run from the start draws the same words. The attempt keeps it in
// the controller's checkpoints while it is active; an effect with `executions` that the Commit or a
// task applies takes its seed from it, and the instance keeps its effect stream the same way.
// Installing an update's State
// installs the positions it carries, on the attempts and instances it lists: a stream State leaves
// out is not on the client, and its holder runs no calculation. `onApply` hands the host the node
// and its activation stream; `stream` finds it later. The client also keeps the stream of each node
// it applied in the current speculation, so an attempt that already ended (cancelled, or with no
// waiting task) still shows it; an unwound prediction, a rollback, an incorporated Base and a
// discard drop that copy. The client holds no controller stream: nothing it predicts draws one.
//
// Cues (§13.8.5): the first prediction and the first cancellation emit cues; a replay, an installed
// checkpoint and a re-applied cancellation emit none of their own. After each, the looping cues
// follow the net result: `Add` for a count that went 0 → 1 or more, `Remove` for 1 or more → 0.
//
// The group clock: the predicted controller's group must have `monotonicClock: 'host'`, and the
// client moves only the controller's own clock (`gc.advance`, `gc.advanceUntil`), never the
// group's (`group.advance` would also move the other members). The group's own clock and ordering
// sequence are not in a checkpoint and are not rolled back. `group.time` is the latest of the
// group's own clock and its members' clocks: it is the controller's when the client is made
// (checked), the client never moves the group's own clock, so after a rollback to an earlier time
// `group.time` reads the controller's restored time again, unless the host has moved another
// member past it. The client itself reads only the controller's clock. Other members (the targets
// a checkpoint names by group id) are never simulated, changed or rolled back by the client: an
// application on them while predicting is an overlay (§13.8.4). The monotonic clock is real time
// and is never rolled back; the ordering sequence only grows, and a restore takes fresh keys.
import { errorCode, isDataErrorCode, UgasError, type PredictionErrorCode } from '../errors.ts';
import type { ControllerCheckpoint } from './checkpoint.ts';
import type { AbilityHandle, TaskDefinition } from './abilities.ts';
import type { GameplayController } from './controller.ts';
import type { EffectDefinition } from './effects.ts';
import { DeterministicRng, isValidSeed, RNG_PROFILE } from './rng.ts';

/**
 * Thrown through the speculation when a non-predictable calculation is found late (§9.5 rule 4).
 * `attemptId` names the predicted attempt whose task made the application, when one did.
 */
class LateNonPredictable extends Error {
  readonly def: EffectDefinition;
  readonly attemptId: string | undefined;
  constructor(def: EffectDefinition, attemptId: string | undefined) {
    super(`effect ${JSON.stringify(def.name)}: non-predictable calculation found while predicting (§9.5 rule 4)`);
    this.def = def;
    this.attemptId = attemptId;
  }
}

/**
 * One node of an activation request: `sub` its index, `parent` an earlier node's `sub` (null for
 * the root). `grant` names the grant the node activates by its handle (§8.8.1); a handle that is no
 * grant of `ability` makes the node ineligible (Granted). Without it, `submit` resolves it before the
 * request is kept: a predicted node attempts the grants of `ability` in grant order and records the
 * one that activated; none activated, the first; not predicted, the first grant whose §8.3 checks
 * pass on the client's state, else the first. A root with no grant of `ability`: `submit` makes no
 * request (`SubmitRefusal`). A dependent with none, and its descendants, are left out (`SubmitDropped`). From then on the request
 * names that handle, on a replay too.
 */
/**
 * A request sent without some of its declared nodes (§8.8.1): each by-name dependent of an ability
 * the controller holds no grant of failed the Granted check locally and is no node, nor is any
 * descendant of it. `dropped` lists their Subs; the others keep their declared Subs.
 */
export interface SubmitDropped { failed: 'Granted'; dropped: number[] }

/**
 * A `submit` refused locally: its root (`sub` 0) names, by name, an ability the controller holds
 * no grant of, so it fails the Granted check and no request is made (§8.8.1).
 */
export interface SubmitRefusal { failed: 'Granted'; sub: number }

export interface RequestNode { sub: number; parent: number | null; ability: string; grant?: AbilityHandle; target?: string }

/**
 * An activation request (§13.4): one per independent input, sent once with all its nodes. `base`
 * is its identity, allocated 1, 2, 3, … per epoch with no gaps; a node's attempt ID on the wire is
 * `(base, sub)` (§8.8.1). Every ability this runtime accepts may be predicted: `asyncValidation`
 * with `Required: true`, the only kind `predicted` gates (§8.8), is refused at grant. `seed` is the request's RNG seed, the server-assigned
 * `PredictionKey.Seed` of its Base as unsigned decimal text: without one (or with another
 * `rngProfile`) the request is not predicted and waits for the authority. Each node draws from the
 * stream of (`seed`, its `sub`), see `PredictionOptions.onApply`.
 */
export interface ActivationRequest { base: number; nodes: RequestNode[]; seed?: string; rngProfile?: string }

/** An authoritative update (§13.5): the owning controller's checkpoint and the outcomes resolved. */
export interface PredictionUpdate {
  epoch: number;
  owner: string;
  revision: number;
  /** `Frame` of the last client step the checkpoint represents; 0 when it represents none. Above the client's `frame`, the update is `checkpoint-beyond-frame`. */
  checkpointFrame: number;
  /** The highest Base B such that every Base <= B of the epoch is terminal; 0 for none. */
  resolvedThrough: number;
  /** Per request, whether each listed node was accepted, in the request's order (`request(base)`). */
  outcomes: { base: number; accepted: boolean[] }[];
  /** Bases the checkpoint represents that have no outcome in this update (`IncludedBases`). A Base with an outcome is incorporated without being listed. A Base the client never allocated is `unknown-request`; one at or below the watermark is ignored. */
  includedBases: number[];
  /** False when the authority cannot vouch for the client's whole history: a resync. */
  completeHistory: boolean;
  state: ControllerCheckpoint;
}

export type PredictionEvent =
  | { type: 'predict' | 'authority' | 'unwind' | 'send' | 'replay' | 'cancel'; base: number }
  | { type: 'ineligible'; base: number; sub: number }
  | { type: 'replay-step'; frame: number }
  | { type: 'update'; revision: number }
  | { type: 'expired' | 'resync' | 'reconnect' };

export type UpdateResult = { status: 'ignored' | 'applied' } | { status: 'resync'; reason: PredictionErrorCode | 'history-gap' };

export interface PredictionOptions {
  epoch: number;
  owner: string;
  /** `MaxPredictionMillis` (default 250): a step at or past this many monotonic milliseconds after the window origin is not simulated. */
  maxMillis?: number;
  /** `MaxPredictionFrames` (default 16): the step that would be the `maxFrames`-th since the window origin is not simulated. */
  maxFrames?: number;
  /** Nodes predicted per frame (default 8). */
  maxActions?: number;
  /** Request identities known at once (default 64). */
  maxRequests?: number;
  /** The controller a node's `target` names; unresolved targets activate with no target. */
  resolveTarget?: (id: string) => GameplayController | undefined;
  /**
   * Called each time a node is applied while predicting: on its first prediction and on every
   * replay (`replay` true), after its activation. `node.rng` is the node's ACTIVATION stream
   * (§9.5 rule 3): the stream of the request's `seed` and the node's `sub`, started again at every
   * application and held by the node's attempt while it is active. It is not an effect stream:
   * a calculation draws from the stream of the instance it belongs to, whose seed the applier has
   * already taken from this one (two raw words per application of an effect with `executions`,
   * §9.5.1), in the order the activation applied them. Draws belong to the speculation: nothing here may leave the client (no
   * cue, no message). After an update, an unwind or a discard, read `client.stream` again: a restore rebuilds it.
   */
  onApply?: (node: AppliedNode) => void;
}

/** A node as `onApply` sees it. */
export interface AppliedNode { base: number; sub: number; attemptId: string; replay: boolean; readonly rng: DeterministicRng }

interface Since { ms: number; frame: number }
type Action =
  | { kind: 'request'; base: number; subs: number[]; since: Since }
  | { kind: 'step'; dt: number; simStart: number; simEnd: number; since: Since };
interface JournalRecord { frame: number; actions: Action[] }
/** A public call's capture (see `mark`): the controller's state and stopped attempts, and `undo`. */
interface Mark { state: ControllerCheckpoint; stopped: number[]; undo: () => void }
/** What a late non-predictable find does while speculating: unwind a journaled request, or stop every attempt. */
type Late = 'unwind' | 'stop';

/** The attempt ID of node `sub` of request `base` (§8.8.1), as a predicted attempt and a checkpoint carry it. */
export const predictedAttemptId = (base: number, sub: number): string => `${base}:${sub}`;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const fail = (code: PredictionErrorCode | 'request-identity-reused' | 'request-budget-exhausted' | 'time-backwards', message: string): never => {
  throw new UgasError(code, message);
};

export class PredictionClient {
  readonly limits: { maxMillis: number; maxFrames: number; maxActions: number; maxRequests: number };
  epoch: number;
  owner: string;
  /** The last authoritative revision applied. */
  revision = 0;
  /** Every Base at or below it is resolved and forgotten. */
  watermark = 0;
  /** False once speculation is discarded (window expired, resync, reconnect), until an update is applied. */
  ready = true;
  /** Frames simulated. */
  frame = 0;
  /** What the client did, in order. */
  readonly events: PredictionEvent[] = [];
  private readonly gc: GameplayController;
  private readonly resolveTarget: (id: string) => GameplayController | undefined;
  private readonly retiredEpochs = new Set<number>();
  private nextBase = 1;
  private frameActions = 0;
  private readonly requests = new Map<number, ActivationRequest>();
  /** Each kept request as `submit` was given it, for retransmissions: by-name nodes get a handle and some are left out. */
  private readonly declared = new Map<number, string>();
  /** Nodes by name an attempt found no grant for while predicting: they and their descendants are no nodes. */
  private readonly noGrant = new Set<number>();
  private readonly terminal = new Map<number, boolean[]>();
  private journal: JournalRecord[] = [];
  /** The last authoritative state (at first: the controller as given), installed when speculation is discarded. */
  private baseline: ControllerCheckpoint;
  /** The state the journal is replayed on: the last installed checkpoint as the client holds it (at first: the controller as given). */
  private installed: ControllerCheckpoint;
  /** `checkpointFrame` of the last update installed; 0 before any. */
  private checkpointFrame = 0;
  private overlayLabels = new Set<string>();
  /** Attempt IDs of locally cancelled nodes (§8.8.5). */
  private readonly cancelled = new Set<string>();
  /** Cancellation records of attempts that were stopped when cancelled (§13.4 rule 5): ended again with no cleanup task. */
  private readonly stoppedCancels = new Set<string>();
  private current = '';
  /** The Base being predicted by `predict`, not journaled yet; NaN otherwise. */
  private predicting = NaN;
  /** While `rebuild` runs: the Bases an update incorporated, still in the journal but not replayed. */
  private incorporating: ReadonlySet<number> = new Set();
  private readonly onApply: ((node: AppliedNode) => void) | undefined;
  /** The activation stream of each node applied in the current speculation, by attempt ID. */
  private readonly streams = new Map<string, DeterministicRng>();

  constructor(gc: GameplayController, o: PredictionOptions) {
    const group = gc.group;
    if (group.monotonicClock !== 'host' || group.time !== gc.time)
      throw new Error('PredictionClient: the predicted controller needs a group with a host-driven monotonic clock, and no group clock ahead of its own');
    this.gc = gc;
    gc.predicted = true;
    this.limits = { maxMillis: o.maxMillis ?? 250, maxFrames: o.maxFrames ?? 16, maxActions: o.maxActions ?? 8, maxRequests: o.maxRequests ?? 64 };
    this.epoch = o.epoch;
    this.owner = o.owner;
    this.resolveTarget = o.resolveTarget ?? (() => undefined);
    this.onApply = o.onApply;
    this.baseline = gc.captureState();
    this.installed = this.baseline;
  }

  private get now(): number {
    return this.gc.group.monotonicMs;
  }

  /** Known Bases without a terminal outcome, ascending. */
  pending(): number[] {
    return [...this.requests.keys()].filter((b) => !this.terminal.has(b)).sort((a, b) => a - b);
  }

  /** The Bases the journal holds, in journal order. */
  /**
   * The request of this Base as it goes on the wire (§13.4), a copy: every node names its grant by
   * its handle (§8.8.1), including a node sent by ability name. Undefined for an unknown Base.
   */
  request(base: number): ActivationRequest | undefined {
    const r = this.requests.get(base);
    return r && (JSON.parse(JSON.stringify(r)) as ActivationRequest);
  }

  journalBases(): number[] {
    return this.journal.flatMap((r) => r.actions.flatMap((a) => (a.kind === 'request' ? [a.base] : [])));
  }

  /** Journal records retained. */
  get historyFrames(): number {
    return this.journal.length;
  }

  /** The `base:sub` labels of the nodes whose application on another controller is shown as an overlay (§13.8.4). */
  overlays(): string[] {
    const key = (l: string) => l.split(':').map(Number) as [number, number];
    return [...this.overlayLabels].sort((x, y) => key(x)[0] - key(y)[0] || key(x)[1] - key(y)[1]);
  }

  /**
   * The activation stream of node `sub` of request `base` (§9.5 rule 3): the one its active attempt
   * holds, else the one the client gave it in the current speculation. Undefined when neither has
   * one: the node was not predicted, was unwound or rolled back, or was incorporated by an update
   * whose State does not carry its stream.
   */
  stream(base: number, sub: number): DeterministicRng | undefined {
    const id = predictedAttemptId(base, sub);
    return this.gc.attemptStream(id) ?? this.streams.get(id);
  }

  /**
   * Sends a request: allocates its identity and predicts it when it can. A Base at or below the
   * watermark is ignored; a known Base with the same payload is a retransmission (ignored), with
   * another throws `request-identity-reused`.
   */
  submit(req: ActivationRequest): SubmitRefusal | SubmitDropped | undefined {
    if (req.base <= this.watermark) return undefined;
    const payload = JSON.parse(JSON.stringify({
      base: req.base, nodes: req.nodes.map((n) => ({ sub: n.sub, parent: n.parent, ability: n.ability, ...(n.grant !== undefined && { grant: n.grant }), target: n.target ?? null })),
      seed: req.seed ?? null, rngProfile: req.rngProfile ?? RNG_PROFILE,
    })) as ActivationRequest;
    const known = this.requests.get(req.base);
    if (known) {
      // The same request as declared, whichever grants its by-name nodes were resolved to.
      if (this.declared.get(req.base) !== JSON.stringify(payload)) fail('request-identity-reused', `submit: Base ${req.base} reused with a different payload`);
      return undefined;
    }
    if (req.base !== this.nextBase || req.base > 0xffffffff) fail('invalid-base', `submit: Base ${req.base} is not the next one (${this.nextBase})`);
    if (this.requests.size >= this.limits.maxRequests) fail('request-budget-exhausted', `submit: ${this.requests.size} requests already known`);
    const seen = new Set<number>();
    req.nodes.forEach((n, i) => {
      if (n.sub !== i || n.sub >= 65535) fail('invalid-sub', `submit: node ${i} has Sub ${n.sub}`);
      if (i === 0 ? n.parent !== null : n.parent === null || !seen.has(n.parent)) fail('invalid-parent', `submit: node ${i} has parent ${n.parent}`);
      seen.add(n.sub);
    });
    // A by-name activation of an ability the controller holds no grant of fails the Granted check
    // locally (§8.8.1). A root: no request is made (no Base, no journal, nothing to send). A
    // dependent: it adds no node and takes no Sub, and its descendants never run, so they are no
    // nodes either. The root and the other nodes go, with their declared Subs.
    const held = (ability: string) => this.gc.grantedAbilities().some((g) => g.ability === ability);
    const root = payload.nodes[0]!;
    if (root.grant === undefined && !held(root.ability)) return { failed: 'Granted', sub: 0 };
    const dropped = new Set<number>();
    for (const n of payload.nodes)
      if ((n.parent !== null && dropped.has(n.parent)) || (n.grant === undefined && !held(n.ability))) dropped.add(n.sub);
    const declared = JSON.stringify(payload);
    payload.nodes = payload.nodes.filter((n) => !dropped.has(n.sub));
    const m = this.mark();
    this.nextBase++;
    this.requests.set(req.base, payload);
    this.declared.set(req.base, declared);
    this.noGrant.clear();
    this.predict(payload, m);
    // A grant an earlier node's prediction removed: that node found none, and goes as above.
    for (const n of payload.nodes) if (n.parent !== null && this.noGrant.has(n.parent)) this.noGrant.add(n.sub);
    for (const sub of this.noGrant) dropped.add(sub);
    payload.nodes = payload.nodes.filter((n) => !dropped.has(n.sub));
    // The request names a grant by its handle, always (§8.8.1). A node not predicted: the first
    // grant whose §8.3 checks pass on the client's state, tested without activating; none
    // passing, the first.
    for (const n of payload.nodes) {
      if (n.grant !== undefined) continue;
      const grants = this.gc.grantedAbilities().filter((g) => g.ability === n.ability);
      const target = n.target == null ? undefined : this.resolveTarget(n.target);
      n.grant = (grants.find((g) => this.gc.checkAbilityActivation(g.handle, target) === undefined) ?? grants[0]!).handle;
    }
    this.events.push({ type: 'send', base: req.base });
    return dropped.size ? { failed: 'Granted', dropped: [...dropped].sort((a, b) => a - b) } : undefined;
  }

  /**
   * Whether a node's ability applies, at its Commit or by a task, an effect with a calculation that
   * is not predictable (§9.5 rule 4). A name that cannot be read is left to the activation.
   */
  private nonPredictable(req: ActivationRequest): boolean {
    const effects = (tasks: readonly TaskDefinition[]): string[] => tasks.flatMap((t) =>
      t.type === 'WaitAny' ? effects(t.tasks) : 'effect' in t && t.type !== 'RemoveEffectFromOwner' ? [t.effect] : []);
    for (const node of req.nodes) {
      let ability;
      try { ability = this.gc.abilityDefinitionOf(node.ability); } catch { continue; }
      for (const name of [ability.cost, ability.cooldown, ...effects(ability.tasks)]) {
        if (name === undefined) continue;
        let def;
        try { def = this.gc.effectDefinition(name); } catch { continue; }
        // Refused as AuthoritativeOnly (§13.7), it runs no calculation: not a dependency.
        if (def.authoritativeOnly) continue;
        if ((def.executions ?? []).some((c) => this.gc.group.calculation(c)?.predictable === false)) return true;
      }
    }
    return false;
  }

  private predict(req: ActivationRequest, m: Mark): void {
    const n = req.nodes.length;
    // An invalid Seed counts as missing: the request is not predicted (§13.4).
    // A known calculation with `Predictable: false` is checked before the speculative commit: the
    // request goes to the authority unpredicted (§9.5 rule 4).
    const can = this.ready && isValidSeed(req.seed) && req.rngProfile === RNG_PROFILE && this.frameActions + n <= this.limits.maxActions &&
      !this.nonPredictable(req);
    if (!can) {
      this.events.push({ type: 'authority', base: req.base });
      return;
    }
    this.frameActions += n;
    const overlays = new Set(this.overlayLabels);
    const logged = this.gc.events.length;
    const reported = this.events.length;
    const cues = this.gc.group.cueMark();
    const order = this.gc.group.orderMark();
    let subs: number[];
    this.predicting = req.base;
    try {
      subs = this.speculate(() => this.apply(req, undefined, false), false, 'unwind');
    } catch (e) {
      this.predicting = NaN;
      // Data the runtime refuses partway: the request is unwound to the state before its root.
      const mutated = this.gc.events.length !== logged;
      this.gc.restoreState(m.state, { keepOrder: true });
      this.gc.markStopped(m.stopped);
      // The restore rebuilt the streams of the attempts still active: the client's copies follow.
      for (const id of this.streams.keys()) {
        const held = this.gc.attemptStream(id);
        if (held) this.streams.set(id, held);
      }
      // Nor any cue: the state they describe is gone (§13.8.5).
      this.gc.group.unwindCues(cues);
      this.overlayLabels = overlays;
      for (const node of req.nodes) this.streams.delete(predictedAttemptId(req.base, node.sub));
      if (e instanceof LateNonPredictable) {
        // Nor the ordering keys it took: they belong to state that is gone.
        this.gc.group.unwindOrder(order);
        const other = e.attemptId === undefined ? req.base : Number(e.attemptId.split(':')[0]);
        if (other !== req.base) {
          // §13.4 rule 1: found in another journaled request's activation (a wait this prediction
          // set off). That request is unwound, this one is not: it is predicted again on the
          // speculation rebuilt without the other.
          this.frameActions -= n;
          this.noGrant.clear();
          this.events.length = reported;
          this.unpredict(other, this.looping(), m);
          this.predict(req, { ...m, state: this.gc.captureState(), stopped: this.gc.stoppedAttempts() });
          return;
        }
        // §9.5 rule 4, §13.4: a non-predictable calculation the check above missed. The whole request
        // is unwound (the activation that found it and its dependants must be; the other activations
        // of the request may be) and goes to the authority unpredicted, once, as if the check had
        // found it: no prediction is counted and no grant is taken as missing.
        this.frameActions -= n;
        this.noGrant.clear();
        if (mutated) this.events.push({ type: 'predict', base: req.base });
        this.events.push({ type: 'unwind', base: req.base });
        return;
      }
      if (!isDataErrorCode(errorCode(e))) throw e;
      if (mutated) this.events.push({ type: 'predict', base: req.base });
      this.events.push({ type: 'unwind', base: req.base });
      return;
    }
    this.predicting = NaN;
    if (subs.length) this.record({ kind: 'request', base: req.base, subs, since: { ms: this.now, frame: this.frame } });
  }

  /**
   * Whether `attemptId` names an activation this client can unwind for a late find (§13.4): a node
   * of the request being predicted, or of a journaled request the current replay does not take
   * from State. Any other activation (an incorporated Base going on from State, an attempt the
   * authority started) is stopped where it is instead (§13.4 rule 5).
   */
  private unwindable(attemptId: string | undefined): boolean {
    if (attemptId === undefined) return false;
    const base = Number(attemptId.split(':')[0]);
    if (!this.requests.get(base)?.nodes.some((n) => predictedAttemptId(base, n.sub) === attemptId)) return false;
    if (base === this.predicting) return true;
    return !this.incorporating.has(base) && this.journal.some((r) => r.actions.some((a) => a.kind === 'request' && a.base === base));
  }

  private speculate<T>(run: () => T, quiet: boolean, late: Late): T {
    this.gc.speculation = {
      // A discard unwinds nothing: everything there comes from State, so every find stops its
      // attempt (§13.4 rule 5).
      ...(late === 'stop' && { nonPredictable: (): 'stop' => 'stop' }),
      // A request's prediction or replay can be unwound for a late non-predictable find (§9.5 rule 4).
      ...(late === 'unwind' && {
        nonPredictable: (def: EffectDefinition, attempt: number | undefined): 'stop' => {
          const id = attempt === undefined ? undefined : this.gc.attemptIdOf(attempt);
          // §13.4 rule 5: an activation that is not in the journal is stopped, nothing is unwound.
          if (attempt !== undefined && !this.unwindable(id)) return 'stop';
          throw new LateNonPredictable(def, id);
        },
      }),
      // An AuthoritativeOnly application is not shown either (§13.7).
      overlay: (_attempt, _target, def) => {
        if (!def.authoritativeOnly && !this.cancelled.has(this.current)) this.overlayLabels.add(this.current);
      },
      quiet,
    };
    try {
      return run();
    } finally {
      this.gc.speculation = undefined;
    }
  }

  /**
   * Runs `run` quietly (an install, a replay, a re-applied cancellation: no cue of its own), then
   * reconciles the looping cues (§13.8.5, §12.4): for each group member and cue tag, `Add` when the
   * count went from 0 to at least 1, `Remove` when it went from at least 1 to 0, nothing otherwise.
   * An `Add` carries the context of the first-activated instance carrying the tag after; a `Remove`
   * the one before. `at` is the member's time once reconciled. Order: members in group order, then
   * tags in ordinal string order. Every member is compared, though only the predicted controller is
   * rolled back: an application on another one while predicting is an overlay, so the others stay
   * unchanged and send nothing.
   */
  private quietly(run: () => void, late: Late, before = this.looping()): void {
    this.speculate(run, true, late);
    this.reconcile(before);
  }

  /** The `Add` and `Remove` looping cues from `before` to now (see `quietly`). */
  private reconcile(before: ReturnType<PredictionClient['looping']>): void {
    for (const m of this.gc.group.controllers) {
      const was = before.get(m) ?? new Map();
      const now = m.loopingCues();
      for (const tag of [...new Set([...was.keys(), ...now.keys()])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
        const old = was.get(tag);
        const cur = now.get(tag);
        if (old && !cur) m.reconcileCue(tag, 'Remove', old, m.time);
        else if (!old && cur) m.reconcileCue(tag, 'Add', cur, m.time);
      }
    }
  }

  /** Each group member's looping cues now, to reconcile against (see `quietly`). */
  private looping(): Map<GameplayController, ReturnType<GameplayController['loopingCues']>> {
    return new Map(this.gc.group.controllers.map((m) => [m, m.loopingCues()]));
  }

  /**
   * The Base of the journaled request whose predicted attempt made a late non-predictable
   * application. An application with no activation at all (the host applying an effect by hand
   * under prediction) has no request to unwind and no attempt to stop: `not-implemented`, once
   * `undo` has put the controller back as it was before the call.
   */
  private owning(e: unknown, undo: () => void): number {
    if (!(e instanceof LateNonPredictable)) throw e;
    if (e.attemptId === undefined) {
      undo();
      throw new UgasError('not-implemented', `effect ${JSON.stringify(e.def.name)}: a calculation with Predictable false applied under a PredictionClient by no activation; this runtime does not fall back to the authority for it (§9.5 rule 4)`);
    }
    return Number(e.attemptId.split(':')[0]);
  }

  /**
   * One capture per public call, taken at its top: `undo` puts back the controller's state (its
   * stopped attempts included), cue log and ordering sequence, and everything the client holds: its
   * journal, installed checkpoint and frame, baseline, revision, watermark, outcomes, requests,
   * stream copies, overlays, cancellation records, frame counters and event log. Not the group's
   * monotonic clock, which is never rolled back.
   */
  private mark(): Mark {
    const state = this.gc.captureState();
    const stopped = this.gc.stoppedAttempts();
    const cues = this.gc.group.cueMark();
    const order = this.gc.group.orderMark();
    const streams = new Map(this.streams);
    const overlays = new Set(this.overlayLabels);
    const cancelled = [...this.cancelled];
    const stoppedCancels = [...this.stoppedCancels];
    const journal = this.journal.map((r) => ({ frame: r.frame, actions: [...r.actions] }));
    const { installed, checkpointFrame, baseline, revision, watermark, ready, frame, frameActions, nextBase } = this;
    const requests = JSON.stringify([...this.requests]);
    const declared = [...this.declared];
    const terminal = [...this.terminal];
    const noGrant = [...this.noGrant];
    const events = this.events.length;
    const undo = () => {
      this.gc.restoreState(state, { keepOrder: true });
      this.gc.markStopped(stopped);
      this.gc.group.unwindCues(cues);
      this.gc.group.unwindOrder(order);
      this.streams.clear();
      for (const [id, rng] of streams) this.streams.set(id, this.gc.attemptStream(id) ?? rng);
      this.overlayLabels = overlays;
      const refill = <T>(set: Set<T>, from: T[]) => { set.clear(); for (const x of from) set.add(x); };
      refill(this.cancelled, cancelled);
      refill(this.stoppedCancels, stoppedCancels);
      refill(this.noGrant, noGrant);
      this.journal = journal.map((r) => ({ frame: r.frame, actions: [...r.actions] }));
      Object.assign(this, { installed, checkpointFrame, baseline, revision, watermark, ready, frame, frameActions, nextBase });
      this.requests.clear();
      for (const [b, r] of JSON.parse(requests) as [number, ActivationRequest][]) this.requests.set(b, r);
      this.declared.clear();
      for (const [b, d] of declared) this.declared.set(b, d);
      this.terminal.clear();
      for (const [b, t] of terminal) this.terminal.set(b, t);
      this.events.length = events;
    };
    return { state, stopped, undo };
  }

  /**
   * §9.5 rule 4, §13.4: a request whose non-predictable dependency is found once it stands (in a
   * step, a cancellation, a replay) is predicted no more. It leaves the journal and keeps its
   * identity; it was sent already and is not sent again. Then the speculation is rebuilt as a
   * rollback rebuilds it: the installed checkpoint, then the journal replayed (§13.8.5).
   * Spec gap: rule 4 says to unwind speculation and preserve the request, not what to do with a
   * request already sent predicted. It is left to its authoritative result, never resubmitted.
   */
  private unpredict(base: number, looping: ReturnType<PredictionClient['looping']>, m: Mark, loud?: Action): void {
    this.events.push({ type: 'unwind', base });
    this.dropFromJournal(base);
    this.rebuild(this.installed, this.checkpointFrame, new Set(), looping, m, loud);
  }

  private dropFromJournal(base: number): void {
    for (const rec of this.journal) rec.actions = rec.actions.filter((a) => a.kind !== 'request' || a.base !== base);
    this.journal = this.journal.filter((r) => r.actions.length);
  }

  /**
   * Installs `state` and replays the journal on it without cues of its own (§13.8.5): a step if its
   * frame is after `checkpointFrame`, a request unless it is `incorporated`. A request found late
   * to be non-predictable (§9.5 rule 4) leaves the journal and the replay starts again. `loud` is
   * the step whose cues were withdrawn when it found late: it is replayed with its cues (those of
   * what stays predicted, once), after the looping cues are reconciled up to its start.
   */
  private rebuild(state: ControllerCheckpoint, checkpointFrame: number, incorporated: ReadonlySet<number>, looping: ReturnType<PredictionClient['looping']>, m: Mark, loud?: Action): void {
    this.incorporating = incorporated;
    try {
      this.replayJournal(state, checkpointFrame, incorporated, looping, this.events.length, loud, m.undo);
    } finally {
      this.incorporating = new Set();
    }
  }

  private replayJournal(state: ControllerCheckpoint, checkpointFrame: number, incorporated: ReadonlySet<number>, looping: ReturnType<PredictionClient['looping']>, events: number, loud: Action | undefined, undo: () => void): void {
    for (let from = state; ;) {
      const cues = this.gc.group.cueMark();
      this.overlayLabels.clear();
      this.streams.clear();
      // Installed at the local game time the first replayed step started from, so the replayed
      // suffix ends at the present; with nothing to replay, at the present.
      const first = this.journal.flatMap((r) => (r.frame > checkpointFrame ? r.actions.filter((a) => a.kind === 'step') : []))[0];
      const kept: JournalRecord[] = [];
      try {
        // A cancelled attempt the checkpoint holds active is ended again first.
        this.quietly(() => {
          this.gc.restoreState(from, { at: first?.kind === 'step' ? first.simStart : this.gc.time });
          // The state as installed, controller stream included, for the next rebuild.
          this.installed = from = this.gc.captureState();
          this.endCancelled();
          for (const rec of this.journal) {
            const actions: Action[] = [];
            for (const a of rec.actions) {
              if (a.kind === 'request') {
                if (incorporated.has(a.base)) continue;
                const req = this.requests.get(a.base)!;
                const before = this.gc.captureState();
                const stopped = this.gc.stoppedAttempts();
                const order = this.gc.group.orderMark();
                let subs: number[];
                try {
                  subs = this.apply(req, a.subs, true);
                } catch (e) {
                  // Found in another request's activation (a wait it set off): that one goes, below.
                  if (!(e instanceof LateNonPredictable) || (e.attemptId !== undefined && Number(e.attemptId.split(':')[0]) !== a.base)) throw e;
                  // §9.5 rule 4, §13.4: found while the request is replayed: its replay is unwound
                  // and it leaves the journal (see `unpredict`). Spec gap: as there, the request was
                  // sent predicted already; it is not sent again.
                  this.gc.restoreState(before, { keepOrder: true });
                  this.gc.markStopped(stopped);
                  this.gc.group.unwindOrder(order);
                  this.events.push({ type: 'unwind', base: a.base });
                  for (const id of this.streams.keys()) {
                    const held = this.gc.attemptStream(id);
                    if (held) this.streams.set(id, held);
                  }
                  for (const node of req.nodes) {
                    this.streams.delete(predictedAttemptId(a.base, node.sub));
                    this.overlayLabels.delete(predictedAttemptId(a.base, node.sub));
                  }
                  continue;
                }
                if (subs.length) actions.push({ ...a, subs });
              } else if (rec.frame > checkpointFrame) {
                const speculation = this.gc.speculation!;
                if (a === loud) {
                  this.reconcile(looping);
                  speculation.quiet = false;
                }
                try {
                  this.gc.advanceUntil(a.simEnd);
                  this.gc.flush();
                } finally {
                  speculation.quiet = true;
                }
                // Its own cues were sent: the looping cues are reconciled from its end only.
                if (a === loud) for (const m of this.gc.group.controllers) looping.set(m, m.loopingCues());
                this.events.push({ type: 'replay-step', frame: rec.frame });
                actions.push(a);
              }
            }
            if (actions.length) kept.push({ frame: rec.frame, actions });
          }
        }, 'unwind', looping);
      } catch (e) {
        // Found in a replayed step: that request leaves the journal, and the replay starts again.
        this.gc.group.unwindCues(cues);
        const base = this.owning(e, undo);
        this.events.length = events;
        this.events.push({ type: 'unwind', base });
        events = this.events.length;
        this.dropFromJournal(base);
        continue;
      }
      this.journal = kept;
      return;
    }
  }

  /** The grant a node activates (§8.8.1), or null when it names none the controller holds. */
  private grantOf(node: RequestNode): AbilityHandle | null {
    const grants = this.gc.grantedAbilities().filter((g) => g.ability === node.ability);
    return grants.some((g) => g.handle === node.grant) ? node.grant! : null;
  }

  /** Activates the request's nodes (only `allowed` ones on a replay); a child needs its parent applied. */
  private apply(req: ActivationRequest, allowed: number[] | undefined, replay: boolean): number[] {
    const applied: number[] = [];
    for (const node of req.nodes) {
      if (allowed && !allowed.includes(node.sub)) continue;
      // Below a node that found no grant: no node, no event (submit leaves them out).
      if (!replay && node.parent !== null && this.noGrant.has(node.parent)) { this.noGrant.add(node.sub); continue; }
      let ok = node.parent === null || applied.includes(node.parent);
      // Started again on every application (§9.5.1): a replay draws the same words.
      const rng = new DeterministicRng(req.seed!, node.sub);
      if (ok) {
        this.current = predictedAttemptId(req.base, node.sub);
        const target = node.target == null ? undefined : this.resolveTarget(node.target);
        if (node.grant === undefined) {
          // Sent by name: the grants of the ability in grant order, locally; the request is for
          // the one that activated (§8.3, §8.8.1).
          ok = false;
          const grants = this.gc.grantedAbilities().filter((x) => x.ability === node.ability);
          // No grant now (an earlier node's prediction removed it): no node (§8.8.1).
          if (!grants.length && !replay) { this.noGrant.add(node.sub); continue; }
          for (const g of grants) {
            ok = this.gc.tryActivateAbility(g.handle, target, { attemptId: this.current, stream: rng }).activated;
            if (ok) { node.grant = g.handle; break; }
          }
          // None activated: the first grant.
          if (!ok) node.grant = grants[0]!.handle;
        } else ok = this.gc.tryActivateAbility(this.grantOf(node), target, { attemptId: this.current, stream: rng }).activated;
      }
      if (!ok) {
        this.events.push({ type: 'ineligible', base: req.base, sub: node.sub });
        continue;
      }
      applied.push(node.sub);
      const id = predictedAttemptId(req.base, node.sub);
      this.streams.set(id, rng);
      this.onApply?.({ base: req.base, sub: node.sub, attemptId: id, replay, rng });
    }
    // A cancelled request is ended again once all its nodes are replayed, in Sub order (§8.8.5).
    if (replay) for (const node of req.nodes) if (this.cancelled.has(predictedAttemptId(req.base, node.sub))) this.endRecorded(predictedAttemptId(req.base, node.sub));
    if (applied.length) this.events.push({ type: replay ? 'replay' : 'predict', base: req.base });
    return applied;
  }

  /** Ends every active attempt with a cancellation record (§8.6), in record order. */
  private endCancelled(): void {
    for (const id of this.cancelled) this.endRecorded(id);
  }

  /** Ends the attempt of a cancellation record; one that was stopped when cancelled runs no cleanup task (§13.4 rule 5). */
  private endRecorded(id: string): void {
    if (this.stoppedCancels.has(id)) this.gc.stopAttempt(id);
    this.gc.cancelAttempt(id);
  }

  private record(action: Action): void {
    let rec = this.journal.at(-1);
    if (!rec || rec.frame !== this.frame) this.journal.push((rec = { frame: this.frame, actions: [] }));
    rec.actions.push(action);
  }

  /**
   * The window origin (§13.8.2) is where the oldest retained record began: the time and frame just
   * before its step, or when its first activation was made. Measured at the time the step runs and
   * the frame it would produce; reaching either limit (equality included) is expiry.
   */
  private expired(since?: Since): boolean {
    const start = this.journal[0]?.actions[0]!.since ?? since!;
    return this.now - start.ms >= this.limits.maxMillis || this.frame - start.frame >= this.limits.maxFrames;
  }

  private discard(reason: 'expired' | 'resync' | 'reconnect'): void {
    // Everything here comes from State: a find stops its attempt (§13.4 rule 5).
    this.quietly(() => {
      this.gc.restoreState(this.baseline, { at: this.gc.time });
      this.endCancelled();
    }, 'stop');
    this.overlayLabels.clear();
    this.streams.clear();
    this.journal = [];
    this.ready = false;
    this.events.push({ type: reason });
  }

  /** One simulated frame: `wallMs` of the host's monotonic time, then `dt` of game time, journaled. */
  step(wallMs: number, dt: number): void {
    if (!(wallMs >= 0) || !(dt >= 0)) fail('time-backwards', `step(${wallMs}, ${dt}): time cannot move backwards`);
    if (!this.ready) {
      this.gc.group.advanceMonotonic(wallMs);
      this.frame++;
      this.frameActions = 0;
      return;
    }
    // The one capture of the call, used only when a find cannot be handled (see `owning`).
    const m = this.mark();
    const since = { ms: this.now, frame: this.frame };
    this.gc.group.advanceMonotonic(wallMs);
    this.frame++;
    this.frameActions = 0;
    if (this.expired(since)) {
      this.discard('expired');
      return;
    }
    const simStart = this.gc.time;
    const looping = this.looping();
    const cues = this.gc.group.cueMark();
    try {
      this.speculate(() => this.gc.advance(dt), false, 'unwind');
    } catch (e) {
      // §9.5 rule 4: a task of a predicted attempt reached a non-predictable calculation. The
      // step's cues go; the step is journaled and the speculation rebuilt without that request.
      // An activation not in the journal was stopped instead (§13.4 rule 5) and threw nothing.
      const base = this.owning(e, m.undo);
      this.gc.group.unwindCues(cues);
      const step: Action = { kind: 'step', dt, simStart, simEnd: simStart + dt, since };
      this.record(step);
      // The step is replayed with its cues (§13.8.5): those of what stays predicted go out once.
      this.unpredict(base, looping, m, step);
      return;
    }
    this.record({ kind: 'step', dt, simStart, simEnd: this.gc.time, since });
  }

  /** Moves the monotonic clock only, and discards speculation once the window is over; simulates nothing. */
  checkClock(wallMs: number): void {
    if (!(wallMs >= 0)) fail('time-backwards', `checkClock(${wallMs}): time cannot move backwards`);
    this.gc.group.advanceMonotonic(wallMs);
    if (this.journal.length && this.expired()) this.discard('expired');
  }

  /** The authority's receipt of a request; throws `unknown-request` for a Base the client does not know. */
  receipt(base: number): void {
    if (!this.requests.has(base)) fail('unknown-request', `receipt: unknown Base ${base}`);
  }

  /**
   * Cancels a request locally (§8.8.5): each node's attempt, in Sub order, ends as §8.6 ends an
   * active ability (cleanup tasks run, owned tags go, cost and cooldown stay) and its overlays go.
   * The cancellation is recorded and applied again on every replay and every installed checkpoint
   * that holds the attempt active. Ignored for an unknown Base (also one at or below the watermark).
   * The host sends the authority the cancel; the authority decides between cancel and commit.
   */
  cancel(base: number): void {
    const req = this.requests.get(base);
    if (!req) return;
    const m = this.mark();
    for (;;) {
      const added: string[] = [];
      for (const n of req.nodes) {
        const id = predictedAttemptId(base, n.sub);
        if (!this.cancelled.has(id)) { this.cancelled.add(id); added.push(id); }
        // A stopped attempt ends with no cleanup task, now and whenever the record ends it again (§13.4 rule 5).
        if (this.gc.isAttemptStopped(id)) this.stoppedCancels.add(id);
        this.overlayLabels.delete(id);
      }
      const looping = this.looping();
      const cues = this.gc.group.cueMark();
      try {
        this.speculate(() => {
          for (const n of req.nodes) this.gc.cancelAttempt(predictedAttemptId(base, n.sub));
        }, false, 'unwind');
        break;
      } catch (e) {
        // §9.5 rule 4: what the cancellation set off reached a non-predictable calculation in a
        // predicted attempt. Its cues go and its new records are taken back; the speculation is
        // rebuilt without that request, then the cancellation runs again on it with its cues, so
        // those of what stays predicted go out once. An activation not in the journal was stopped
        // instead (§13.4 rule 5) and threw nothing.
        const owner = this.owning(e, m.undo);
        this.gc.group.unwindCues(cues);
        for (const id of added) { this.cancelled.delete(id); this.stoppedCancels.delete(id); }
        this.unpredict(owner, looping, m);
      }
    }
    this.events.push({ type: 'cancel', base });
  }

  /** A new session epoch (§13.4.3): identities restart, speculation is discarded until the next update. */
  reconnect(epoch: number, owner?: string): void {
    if (epoch === this.epoch) fail('epoch-unchanged', `reconnect: already in epoch ${epoch}`);
    if (this.retiredEpochs.has(epoch)) fail('epoch-retired', `reconnect: epoch ${epoch} is retired`);
    this.retiredEpochs.add(this.epoch);
    this.epoch = epoch;
    if (owner !== undefined) this.owner = owner;
    this.requests.clear();
    this.declared.clear();
    this.terminal.clear();
    this.cancelled.clear();
    this.stoppedCancels.clear();
    this.revision = this.watermark = 0;
    this.nextBase = 1;
    this.discard('reconnect');
  }

  /**
   * An authoritative update. Another epoch or owner, or an old revision, is ignored. An invalid one
   * discards speculation and answers `resync` with the reason. Otherwise the checkpoint is
   * installed and the journal replayed on top of it: a step if its frame is after the checkpoint
   * frame, a request unless its Base has an outcome or is in `includedBases`; each node runs every §8.3
   * check again through a real activation (its own pending attempt is no conflict), and a dropped
   * one stays dropped. Cancelled attempts are ended again, and nothing installed or replayed emits a cue of its own;
   * the looping cues are then reconciled (see `quietly`).
   */
  receive(u: PredictionUpdate): UpdateResult {
    if (u.epoch !== this.epoch || u.owner !== this.owner || u.revision <= this.revision) return { status: 'ignored' };
    const resolved = new Map<number, boolean[]>();
    const invalid = ((): PredictionErrorCode | undefined => {
      if (u.resolvedThrough < this.watermark) return 'watermark-decreasing';
      if (u.resolvedThrough >= this.nextBase) return 'watermark-beyond-allocation';
      for (const group of u.outcomes) {
        if (group.base <= this.watermark) continue; // retired: ignored whatever its result (§13.8.6)
        const req = this.requests.get(group.base);
        if (resolved.has(group.base) || !req) return 'outcome-group-unknown-or-duplicate';
        if (group.accepted.length !== req.nodes.length) return 'outcome-partial';
        // One outcome per listed node, in order; a Sub left out of the request has none.
        const at = new Map(req.nodes.map((n, i) => [n.sub, i]));
        for (const [i, n] of req.nodes.entries())
          if (group.accepted[i] && n.parent !== null && !group.accepted[at.get(n.parent)!]) return 'outcome-dependency';
        const known = this.terminal.get(group.base);
        if (known && !same(known, group.accepted)) return 'outcome-changed';
        resolved.set(group.base, [...group.accepted]);
      }
      for (const base of this.requests.keys())
        if (base <= u.resolvedThrough && !resolved.has(base) && !this.terminal.has(base)) return 'watermark-crossed-pending';
      // §13.8.6: an included Base the client never allocated names no request; one at or below
      // the watermark is retired and ignored, as a repeated outcome for it is.
      for (const base of u.includedBases)
        if (!(Number.isInteger(base) && base >= 1 && (base <= this.watermark || this.requests.has(base)))) return 'unknown-request';
      // §13.8.6: State cannot represent a step the client has not taken.
      if (u.checkpointFrame > this.frame) return 'checkpoint-beyond-frame';
      return undefined;
    })();
    if (invalid) {
      this.discard('resync');
      return { status: 'resync', reason: invalid };
    }
    const m = this.mark();

    this.revision = u.revision;
    this.watermark = u.resolvedThrough;
    this.baseline = u.state;
    this.overlayLabels.clear();
    this.streams.clear();
    const incorporated = new Set([...u.includedBases, ...resolved.keys()]);
    for (const [base, accepted] of resolved) this.terminal.set(base, accepted);
    for (const base of [...this.requests.keys()]) {
      if (base > u.resolvedThrough) continue;
      this.requests.delete(base);
    this.declared.delete(base);
      this.terminal.delete(base);
    }
    // A record stays while its Base is above the watermark or the checkpoint holds the attempt active.
    const held = new Set(u.state.abilities.active.flatMap((a) => (a.attemptId === undefined ? [] : [a.attemptId])));
    for (const id of [...this.cancelled])
      if (Number(id.split(':')[0]) <= u.resolvedThrough && !held.has(id)) this.cancelled.delete(id);
    // State replaces every stopped attempt (§13.4 rule 5): a record ends it again as any attempt.
    this.stoppedCancels.clear();
    if (!u.completeHistory) {
      this.discard('resync');
      return { status: 'resync', reason: 'history-gap' };
    }
    this.ready = true;

    // State does not carry the controller stream (§13.8.6): the client keeps its own.
    const { stream: _controllerStream, ...state } = u.state;
    this.checkpointFrame = u.checkpointFrame;
    this.rebuild(state, u.checkpointFrame, incorporated, this.looping(), m);
    this.events.push({ type: 'update', revision: u.revision });
    return { status: 'applied' };
  }
}
