// Gameplay Abilities (§8) and their data-authored task sequences (§10.7, §10.8).
import { errorCode, rethrown, UgasError, wrongKind, type DataErrorCode } from '../errors.ts';
import { sameInstant, type EffectHandle, type GameplayController } from './controller.ts';
import type { EffectDefinition } from './effects.ts';
import type { AsyncRequestState, ControllerCheckpoint } from './checkpoint.ts';
import { DeterministicRng } from './rng.ts';
import { tagAndParents } from './tags.ts';
import { nearest, overlapSphere, passesFilter, withinRange, type Affiliation } from './spatial.ts';

export type { Affiliation };
/** The §17.2 `SpatialFilter` fields a targeting task carries. */
export interface TargetFilter { affiliation: Affiliation; requireTags: string[]; excludeTags: string[] }

/** One task of a sequence, normalised (§10.8). Presentation tasks keep only their type. */
export type TaskDefinition =
  | { type: 'WaitDelay'; duration: number }
  | { type: 'WaitInputRelease'; inputId: string }
  | { type: 'WaitGameplayEvent'; eventTag: string }
  | { type: 'WaitTagAdded'; tag: string }
  | { type: 'WaitTagRemoved'; tag: string }
  | { type: 'WaitAny'; tasks: TaskDefinition[] }
  | { type: 'ApplyEffectToOwner'; effect: string }
  | { type: 'RemoveEffectFromOwner'; effect: string }
  | { type: 'ApplyEffectToTarget'; effect: string; maxRange?: number; filter: TargetFilter }
  | { type: 'ApplyEffectToActorsInRadius'; effect: string; radius: number; maxTargets: number; filter: TargetFilter }
  | { type: 'Presentation'; name: PresentationType };

export type PresentationType = 'PlayMontage' | 'PlayMontageAndWait' | 'SpawnProjectile' | 'WaitTargetData' | 'WaitConfirm';
const PRESENTATION = new Set<string>(['PlayMontage', 'PlayMontageAndWait', 'SpawnProjectile', 'WaitTargetData', 'WaitConfirm']);
const WAITS = new Set<string>(['WaitDelay', 'WaitInputRelease', 'WaitGameplayEvent', 'WaitTagAdded', 'WaitTagRemoved', 'WaitAny']);

/** An ability with every default filled in (§8.7). */
export interface AbilityDefinition {
  name: string;
  abilityTags: string[];
  blockAbilitiesWithTags: string[];
  cancelAbilitiesWithTags: string[];
  activationRequiredTags: string[];
  activationBlockedTags: string[];
  activationOwnedTags: string[];
  /** Name of an Instant effect. */
  cost?: string;
  /** Name of a durational effect granting a `Cooldown.*` tag. */
  cooldown?: string;
  instancing: 'Single' | 'Multiple';
  /** 0: no range gate. */
  maxRange: number;
  /** §8.7 root `target`: check 9 of §8.3, and the affiliation of a targeting task without its own (§10.8). */
  target?: Affiliation;
  tasks: TaskDefinition[];
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

const TAG_FIELDS = ['abilityTags', 'blockAbilitiesWithTags', 'cancelAbilitiesWithTags',
  'activationRequiredTags', 'activationBlockedTags', 'activationOwnedTags'] as const;
const KNOWN = new Set<string>(['name', ...TAG_FIELDS, 'cost', 'cooldown', 'instancing', 'maxRange', 'target', 'tasks', 'effects', 'asyncValidation']);
const IGNORED = new Set(['$schema', 'kind', 'metadata']);

/** The definitions `normalizeAbility` made: told apart from a raw document by identity, not by a key. */
const NORMALIZED = new WeakSet<AbilityDefinition>();

/** True when `v` is an `AbilityDefinition` that `normalizeAbility` returned (a raw document never is). */
export function isAbilityDefinition(v: unknown): v is AbilityDefinition {
  return typeof v === 'object' && v !== null && NORMALIZED.has(v as AbilityDefinition);
}
const AFFILIATIONS = new Set<string>(['Any', 'Allied', 'Hostile', 'Neutral', 'SelfOnly', 'ExcludeSelf']);
/** Conventional task-entry fields (§10.6); they only matter for ticking tasks, of which the core vocabulary has none. */
const TASK_FIELDS = new Set(['type', 'params', 'tickInterval', 'priority']);

/**
 * Converts an ability in entity-schema form (§8.7, `gameplay_ability`) to an `AbilityDefinition`.
 * Every core and presentation task type is accepted; an extension type is refused, as §10.7
 * requires of a runtime that does not implement it. `asyncValidation` with `required: true` (§8.8)
 * is refused: activation here is synchronous. Anything else this runtime cannot express throws,
 * naming the ability and the field. Effects are referred to by name and resolved when used.
 */
export function normalizeAbility(raw: unknown): AbilityDefinition {
  if (!isObj(raw)) throw new UgasError('data-refused', `ability must be an object, got ${JSON.stringify(raw)}`);
  const name = raw.name;
  if (typeof name !== 'string' || !name) throw new UgasError('data-refused', `ability has no name: ${JSON.stringify(raw)}`);
  const fail = (field: string, why: string, code: DataErrorCode = 'data-refused'): never => {
    throw new UgasError(code, `ability ${JSON.stringify(name)}: ${field}: ${why}`);
  };
  const wrong = wrongKind(raw, 'gameplay_ability', 'an ability');
  if (wrong) fail('kind', wrong);
  for (const key of Object.keys(raw)) if (!KNOWN.has(key) && !IGNORED.has(key)) fail(key, 'unknown field');

  const tagList = (v: unknown, field: string): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || !v.every((t) => typeof t === 'string')) return fail(field, 'must be a list of tags');
    return [...v] as string[];
  };
  const effectName = (v: unknown, field: string): string =>
    typeof v === 'string' && v ? v : fail(field, 'must be an effect name');

  const def: AbilityDefinition = {
    name, abilityTags: [], blockAbilitiesWithTags: [], cancelAbilitiesWithTags: [], activationRequiredTags: [],
    activationBlockedTags: [], activationOwnedTags: [], instancing: 'Single', maxRange: 0, tasks: [],
  };
  for (const key of TAG_FIELDS) def[key] = tagList(raw[key], key);
  if (raw.cost !== undefined) def.cost = effectName(raw.cost, 'cost');
  if (raw.cooldown !== undefined) def.cooldown = effectName(raw.cooldown, 'cooldown');
  if (raw.instancing !== undefined) {
    if (raw.instancing !== 'Single' && raw.instancing !== 'Multiple') fail('instancing', `unknown value ${JSON.stringify(raw.instancing)}`);
    def.instancing = raw.instancing as 'Single' | 'Multiple';
  }
  if (raw.maxRange !== undefined) {
    if (typeof raw.maxRange !== 'number' || !Number.isFinite(raw.maxRange) || raw.maxRange < 0) fail('maxRange', 'must be a number >= 0');
    def.maxRange = raw.maxRange as number;
  }
  if (raw.target !== undefined) {
    if (typeof raw.target !== 'string' || !AFFILIATIONS.has(raw.target)) fail('target', `unknown value ${JSON.stringify(raw.target)}`);
    def.target = raw.target as Affiliation;
  }
  if (raw.asyncValidation !== undefined) {
    const a = raw.asyncValidation;
    if (!isObj(a)) return fail('asyncValidation', 'must be an object');
    if (a.required === true) fail('asyncValidation.required', 'asynchronous validation (§8.8) is not supported by this runtime', 'not-implemented');
  }
  if (raw.effects !== undefined) {
    // §8.7, §10.8: `effects` is the short form of a `tasks` list, one apply task per entry.
    if (raw.tasks !== undefined) fail('effects', 'an ability writes effects or tasks, not both (§8.7)');
    if (!Array.isArray(raw.effects) || !raw.effects.length) return fail('effects', 'must be a non-empty list');
    def.tasks = raw.effects.map((e: unknown, i) => normalizeTask(longEffectTask(e, `effects[${i}]`, fail), `effects[${i}]`, fail, def.target));
  } else {
    const tasks = raw.tasks ?? [];
    if (!Array.isArray(tasks)) return fail('tasks', 'must be a list');
    def.tasks = tasks.map((t: unknown, i) => normalizeTask(t, `tasks[${i}]`, fail, def.target));
  }
  NORMALIZED.add(def);
  return def;
}

/**
 * §10.8: an `effects` entry in its long form, the task it is short for: a name, or `{effect, target}`
 * with `target` `Self` (the default, `ApplyEffectToOwner`) or `Target` (`ApplyEffectToTarget`).
 */
function longEffectTask(e: unknown, field: string, fail: (field: string, why: string) => never): Raw {
  const entry = typeof e === 'string' ? { effect: e } : e;
  if (!isObj(entry)) return fail(field, 'must be an effect name or an {effect, target} entry');
  for (const k of Object.keys(entry)) if (k !== 'effect' && k !== 'target') fail(`${field}.${k}`, 'unknown field');
  if (typeof entry.effect !== 'string' || !entry.effect) return fail(`${field}.effect`, 'must be an effect name');
  const target = entry.target ?? 'Self';
  if (target !== 'Self' && target !== 'Target') fail(`${field}.target`, `unknown value ${JSON.stringify(entry.target)}`);
  return { type: target === 'Self' ? 'ApplyEffectToOwner' : 'ApplyEffectToTarget', params: { effectClass: entry.effect } };
}

function normalizeTask(t: unknown, field: string, fail: (field: string, why: string, code?: DataErrorCode) => never, abilityTarget?: Affiliation): TaskDefinition {
  if (!isObj(t)) return fail(field, 'must be an object');
  for (const k of Object.keys(t)) if (!TASK_FIELDS.has(k)) fail(`${field}.${k}`, 'unknown field');
  const type = t.type;
  if (typeof type !== 'string') return fail(`${field}.type`, 'must be a string');
  if (t.tickInterval !== undefined && (typeof t.tickInterval !== 'number' || !(t.tickInterval >= 0))) fail(`${field}.tickInterval`, 'must be a number >= 0');
  if (t.priority !== undefined && !Number.isInteger(t.priority)) fail(`${field}.priority`, 'must be an integer');
  if (PRESENTATION.has(type)) return { type: 'Presentation', name: type as PresentationType };

  const params = t.params ?? {};
  if (!isObj(params)) return fail(`${field}.params`, 'must be an object');
  const at = `${field}.params`;
  const allow = (required: string[], optional: string[] = []): void => {
    for (const k of required) if (params[k] === undefined) fail(`${at}.${k}`, `required by ${type}`);
    for (const k of Object.keys(params)) if (!required.includes(k) && !optional.includes(k)) fail(`${at}.${k}`, `not a parameter of ${type} (§10.8)`);
  };
  const str = (k: string): string => (typeof params[k] === 'string' && params[k] ? params[k] as string : fail(`${at}.${k}`, 'must be a non-empty string'));
  const tags = (k: string): string[] => {
    const v = params[k] ?? [];
    return Array.isArray(v) && v.every((x) => typeof x === 'string') ? [...v] as string[] : fail(`${at}.${k}`, 'must be a list of tags');
  };
  const filter = (): TargetFilter => {
    // §10.8: the task's own affiliation, else the ability's `target` (§8.7), else ExcludeSelf.
    const affiliation = params.affiliation ?? abilityTarget ?? 'ExcludeSelf';
    if (typeof affiliation !== 'string' || !AFFILIATIONS.has(affiliation)) fail(`${at}.affiliation`, `unknown value ${JSON.stringify(affiliation)}`);
    return { affiliation: affiliation as Affiliation, requireTags: tags('requireTags'), excludeTags: tags('excludeTags') };
  };
  const nonNegative = (k: string): number => {
    const v = params[k];
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fail(`${at}.${k}`, 'must be a finite number >= 0');
  };

  switch (type) {
    case 'WaitDelay': allow(['duration']); return { type, duration: nonNegative('duration') };
    case 'WaitInputRelease': allow(['inputId']); return { type, inputId: str('inputId') };
    case 'WaitGameplayEvent': allow(['eventTag']); return { type, eventTag: str('eventTag') };
    case 'WaitTagAdded': allow(['tag']); return { type, tag: str('tag') };
    case 'WaitTagRemoved': allow(['tag']); return { type, tag: str('tag') };
    case 'ApplyEffectToOwner': allow(['effectClass']); return { type, effect: str('effectClass') };
    case 'RemoveEffectFromOwner': allow(['effectClass']); return { type, effect: str('effectClass') };
    case 'ApplyEffectToTarget': {
      allow(['effectClass'], ['maxRange', 'affiliation', 'requireTags', 'excludeTags']);
      const task: TaskDefinition = { type, effect: str('effectClass'), filter: filter() };
      if (params.maxRange !== undefined) task.maxRange = nonNegative('maxRange');
      return task;
    }
    case 'ApplyEffectToActorsInRadius': {
      allow(['effectClass', 'radius'], ['affiliation', 'requireTags', 'excludeTags', 'maxTargets']);
      const radius = nonNegative('radius');
      if (radius <= 0) fail(`${at}.radius`, 'must be > 0');
      const maxTargets = params.maxTargets ?? 0;
      if (!Number.isInteger(maxTargets) || (maxTargets as number) < 0) fail(`${at}.maxTargets`, 'must be an integer >= 0');
      return { type, effect: str('effectClass'), radius, maxTargets: maxTargets as number, filter: filter() };
    }
    case 'WaitAny': {
      allow(['tasks']);
      const children = params.tasks;
      if (!Array.isArray(children) || !children.length) return fail(`${at}.tasks`, 'must be a non-empty list of tasks');
      const tasks = children.map((c: unknown, i) => normalizeTask(c, `${at}.tasks[${i}]`, fail, abilityTarget));
      tasks.forEach((c, i) => {
        if (!WAITS.has(c.type) && c.type !== 'Presentation')
          fail(`${at}.tasks[${i}].type`, `${c.type} is an instantaneous task, not a valid WaitAny child; the ability cannot be granted (§10.7)`);
      });
      return { type, tasks };
    }
    default:
      return fail(`${field}.type`, `extension task type ${JSON.stringify(type)} is not implemented by this runtime; the ability cannot be granted (§10.7)`, 'not-implemented');
  }
}

// ------------------------------------------------------------------ runtime

export type AbilityHandle = number;
export type AttemptId = number;

/** The §8.3 check that refused an activation, in check order; `Commit` when the §8.4 transaction failed. */
export type ActivationCheck =
  | 'Granted' | 'ConflictingActivation' | 'RequiredTags' | 'BlockedTags' | 'BlockedByAbility'
  | 'Cooldown' | 'Cost' | 'Range' | 'Target' | 'Commit';

export interface ActivationResult {
  /** True when the attempt committed and the ability became active, even if it has ended since. */
  activated: boolean;
  /** On rejection, the first check that failed. */
  failed?: ActivationCheck;
  attempt?: AttemptId;
}

export interface GrantOptions { level?: number; inputId?: string }

/** The effect instance that holds a grant (§9.8, `AbilitySpec.SourceEffect`): its handle and its effect's `name`. */
export interface GrantHolder { handle: number; effect: string }

/** One grant, as `GetGrantedAbilities` lists it (§4.5). `sourceEffect`: the instance that holds it; absent when none does. */
export interface GrantedAbility { handle: AbilityHandle; ability: string; level: number; inputId?: string; active: boolean; sourceEffect?: GrantHolder }

/**
 * A grant the runtime refused (§4.3): the ability, whether this runtime does not implement it or the
 * specification refuses it, and the reason. The controller exists without the ability.
 */
export interface RefusedGrant {
  ability: string; code: DataErrorCode; reason: string;
  /** The effect whose `grantedAbilities` entry names the ability (§9.8 "A refused grant"); absent for any other grant. */
  effect?: string;
}

interface Grant { handle: AbilityHandle; def: AbilityDefinition; level: number; inputId?: string; holder?: GrantHolder }

/** What one waiting task is waiting for. A `WaitAny` is the union of its children's conditions. */
interface Wait {
  /** Ordering key among waits (§10.7 rules 8 and 9), from the group's one ordering sequence. */
  began: number;
  due?: number;
  tagAdded: string[];
  tagRemoved: string[];
  events: string[];
  inputs: string[];
}

interface Attempt {
  id: AttemptId;
  grant: Grant;
  /** The supplied target; null once it no longer exists (destroyed or replaced by a world load, §10 rule 1). */
  target?: GameplayController | null;
  /** `TaskCursor` (§8.1). */
  cursor: number;
  state: 'active' | 'ended';
  wait?: Wait;
  ownedTags: EffectHandle | null;
  /** The asynchronous request this attempt committed from (§8.8), if any. */
  request?: AsyncRequest;
  /** The attempt ID a synchronous activation was given (§8.8.1), e.g. a predicted node's `(base, sub)`; absent when none. */
  attemptId?: string;
  /** Its activation stream (§9.5 rule 3), given at Commit; released with the attempt. */
  stream?: DeterministicRng;
  /**
   * Stopped by a prediction client at a non-predictable application it cannot unwind (§13.4 rule
   * 5): it runs no further task, and whoever ends it, no cleanup task runs. Not in a checkpoint:
   * the client carries it in its own captures (`stoppedIds`, `markStopped`).
   */
  stopped?: boolean;
}

// ------------------------------------------------------------ asynchronous validation (§8.8 Path A)

/** A request to activate an ability through `PendingConfirmation` (§8.8.1, §8.8.3). */
export interface AsyncActivationRequest {
  /** The immutable attempt ID, distinct from the grant handle; the request's identity. */
  attemptId: string;
  /** The ability, by name. */
  ability: string;
  /**
   * The grant the request activates, by its handle (§8.8.1). A handle that is no grant of `ability`
   * fails the Granted check. Without it, a convenience resolved before the request exists: the
   * grants of the ability in grant order, the first that passes the §8.3 checks is the one; with
   * none passing, the request is for the last one tried and reports its failure, and with no grant
   * of the ability it fails the Granted check.
   */
  grant?: AbilityHandle;
  /** `timeoutMs`: real time in milliseconds on the group's monotonic clock; finite and above zero. Default: the controller's `defaultTimeoutMs`. */
  timeoutMs?: number;
}

/** Where an attempt is: waiting for its validation result, committed and running, or over. */
export type AttemptPhase = 'PendingConfirmation' | 'Active' | 'Ended';
/** The one terminal result of a request (§8.8.2). An accepted attempt stays `Accepted` after its activation ends. */
export type AttemptOutcome = 'Accepted' | 'Rejected' | 'Cancelled';
/** Why an attempt was rejected: a §8.3 check (at start or at the recheck), a failed result, the deadline, or the §8.4 transaction (`Commit`). */
export type RejectionReason = ActivationCheck | 'Validation' | 'Deadline';

export interface AttemptStatus {
  attemptId: string;
  ability: string;
  phase: AttemptPhase;
  outcome?: AttemptOutcome;
  /** On rejection, why. */
  rejected?: RejectionReason;
  /** The deadline on the group's monotonic clock, in milliseconds: the monotonic time at start + `timeoutMs`. */
  deadline: number;
  /** Whether its `activationOwnedTags` effect is held. */
  holdsOwnedTags: boolean;
}

/**
 * One transition of an asynchronous attempt, in the order they happened: `pending` (entered
 * PendingConfirmation), `rejected` (at start, by result, by recheck, by a failed commit or by the
 * deadline), `accepted` (committed), `cancelled` (cancelled or retired while pending), `ended` (a
 * committed activation ended, by cancellation, ungrant or its own tasks).
 */
export interface AttemptEvent {
  event: 'pending' | 'rejected' | 'accepted' | 'cancelled' | 'ended';
  attemptId: string;
  at: number;
  rejected?: RejectionReason;
}

export interface AsyncValidationOptions {
  /** The `timeoutMs` of a request that gives none, in milliseconds of real time. Default 5000. */
  defaultTimeoutMs?: number;
  /** How many attempt IDs the controller knows at most; a request with a new ID beyond it throws. Default 64. */
  maxAttemptIds?: number;
}

interface AsyncRequest {
  id: string;
  ability: string;
  /** The handle the request named, when it named one. */
  named?: AbilityHandle;
  timeoutMs: number;
  deadline: number;
  /** Start order on this controller, shared with synchronous activations (`Attempt.id`). */
  started: number;
  /** Ordering key among same-instant deadlines across the group: the group's sequence at start. */
  key: number;
  grant?: Grant;
  phase: AttemptPhase;
  outcome?: AttemptOutcome;
  rejected?: RejectionReason;
  attempt?: Attempt;
}

/**
 * @internal A known attempt ID as a restore or a world load leaves it (§8.8.1, §14.4): a pending
 * attempt is dropped, with no outcome and no event; an active one ended with no event. The ID stays
 * known (`Ended`): a request with it is a known ID, a result for it applies to nothing, and no
 * deadline is delivered for it. It names no grant.
 */
export function dropRequest(r: AsyncRequestState): AsyncRequestState {
  const { grant: _grant, ...rest } = r;
  return { ...rest, phase: 'Ended' };
}

const positiveFinite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;

/** `MatchesTag` between a held (or listed-by-another-ability) tag and a queried one (§7.3). */
const tagMatches = (held: string, query: string): boolean => held === query || held.startsWith(`${query}.`);

const isCooldownTag = (t: string): boolean => tagAndParents(t)[0] === 'Cooldown';

/** Name of the generated effect granting an ability's `activationOwnedTags`; not a legal entity name. */
export const activationOwnedTagsEffect = (ability: string): string => `<ActivationOwnedTags ${ability}>`;

/**
 * The abilities of one Gameplay Controller. It drives the controller only through its public API;
 * the controller calls back for due waits (`nextDue`, `completeDueWait`) and after every tag change
 * (`settleTagWaits`). `order()` is the controller's one ordering sequence, shared with effect
 * instances, so a later world-wide ordering only needs to compare these keys across controllers.
 */
export class AbilitySystem {
  private readonly grants = new Map<AbilityHandle, Grant>();
  /** Active attempts, in activation order. */
  private active: Attempt[] = [];
  private readonly heldInputs = new Set<string>();
  private nextHandle = 1;
  private nextAttempt = 1;
  private settling = false;
  /** Every attempt ID this controller knows (§8.8.1), in start order. */
  private readonly requests = new Map<string, AsyncRequest>();
  private readonly attemptLog: AttemptEvent[] = [];
  private readonly defaultTimeoutMs: number;
  private readonly maxAttemptIds: number;

  private readonly owner: GameplayController;
  private readonly order: () => number;

  constructor(owner: GameplayController, order: () => number, options: AsyncValidationOptions = {}) {
    this.owner = owner;
    this.order = order;
    const { defaultTimeoutMs = 5000, maxAttemptIds = 64 } = options;
    if (!positiveFinite(defaultTimeoutMs)) throw new UgasError('invalid-timeout', `defaultTimeoutMs must be finite and above zero, got ${defaultTimeoutMs} (§8.8.1)`);
    if (!Number.isInteger(maxAttemptIds) || maxAttemptIds < 0) throw new Error(`maxAttemptIds must be an integer >= 0, got ${maxAttemptIds}`);
    this.defaultTimeoutMs = defaultTimeoutMs;
    this.maxAttemptIds = maxAttemptIds;
  }

  /**
   * Grants an ability. A `cooldown` effect that is not durational or grants no `Cooldown.*` tag, or a
   * `cost` effect that is not `Instant`, is an authoring error: the grant is refused with the reason (§8.3).
   */
  grant(def: AbilityDefinition, options: GrantOptions = {}, holder?: GrantHolder): AbilityHandle {
    this.checkGrant(def, options);
    const g: Grant = { handle: this.nextHandle++, def, level: options.level ?? 1 };
    if (options.inputId !== undefined) g.inputId = options.inputId;
    if (holder) g.holder = holder;
    this.grants.set(g.handle, g);
    return g.handle;
  }

  /** Throws the refusal `grant` would make (§4.3, §8.3); takes no handle and changes nothing. */
  checkGrant(def: AbilityDefinition, options: GrantOptions = {}): void {
    const refuse = (why: string): never => {
      throw new UgasError('data-refused', `ability ${JSON.stringify(def.name)} cannot be granted: ${why} (§8.3)`);
    };
    const level = options.level ?? 1;
    if (!Number.isInteger(level) || level < 1)
      throw new UgasError('data-refused', `ability ${JSON.stringify(def.name)} cannot be granted: level must be an integer >= 1, got ${JSON.stringify(level)} (§9.9)`);
    const shape = (role: string, name: string) => {
      try {
        return this.owner.effectShape(name);
      } catch (e) {
        // An effect that cannot be found or read is of no valid kind: a data refusal unless it carries
        // its own code (spec silent on an unknown name; §8.3 covers the wrong kind).
        const message = `ability ${JSON.stringify(def.name)} cannot be granted: ${role} ${JSON.stringify(name)}: ${(e as Error).message} (§8.3)`;
        throw errorCode(e) ? rethrown(message, e) : new UgasError('data-refused', message, { cause: e });
      }
    };
    if (def.cooldown !== undefined) {
      const cd = shape('Cooldown', def.cooldown);
      if (cd.durationPolicy !== 'HasDuration' && cd.durationPolicy !== 'Infinite')
        refuse(`Cooldown ${JSON.stringify(def.cooldown)} must be durational, not ${JSON.stringify(cd.durationPolicy)}`);
      if (!cd.grantedTags.some(isCooldownTag))
        refuse(`Cooldown ${JSON.stringify(def.cooldown)} must grant a Cooldown.* tag`);
    }
    if (def.cost !== undefined) {
      const cost = shape('Cost', def.cost);
      if (cost.durationPolicy !== 'Instant')
        refuse(`Cost ${JSON.stringify(def.cost)} must be Instant, not ${JSON.stringify(cost.durationPolicy)}`);
    }
    // A Cost and a Cooldown effect are applied to the owner, so one that declares an `area` is an
    // authoring error of the same kind: the ability is not granted (§8.3, §17.3).
    for (const [role, name] of [['Cost', def.cost], ['Cooldown', def.cooldown]] as const)
      if (name !== undefined && shape(role, name).area)
        refuse(`${role} ${JSON.stringify(name)} must not declare an area: it is applied to the owner (§17.3)`);
    // One that lists removeEffectsWithTags too: a Commit cannot stage the removals it would make (§8.3, §8.4, §9.1).
    for (const [role, name] of [['Cost', def.cost], ['Cooldown', def.cooldown]] as const)
      if (name !== undefined && shape(role, name).removes)
        refuse(`${role} ${JSON.stringify(name)} must not list removeEffectsWithTags: a Commit cannot stage its removals (§8.3)`);
  }

  /**
   * `RemoveAbility` (§4.5): removes a grant no effect instance holds; its active attempts are
   * cancelled and its pending ones retired first (§8.6 case 5, §8.8.1). False, changing nothing,
   * for an unknown handle or a grant an instance holds (§9.8 rule 5).
   */
  remove(handle: AbilityHandle): boolean {
    return this.ungrantAll([handle]) > 0;
  }

  /**
   * Removes several grants at once. Their attempts, active or pending, are retired in the order
   * they were started, across the grants: an active one is cancelled (§8.6), a pending one
   * terminalizes as `Cancelled` (§8.8.2). A grant an instance holds is skipped unless `held` (the
   * instance's own removal, §9.8 rule 4). Returns how many grants went.
   */
  ungrantAll(handles: readonly AbilityHandle[], held = false): number {
    const gone = new Set(handles.map((h) => this.grants.get(h)).filter((g): g is Grant => !!g && (held || !g.holder)));
    const retiring: { started: number; retire: () => void }[] = [];
    for (const a of this.active)
      if (gone.has(a.grant)) retiring.push({ started: a.id, retire: () => { if (a.state === 'active') this.end(a, true); } });
    for (const r of this.requests.values())
      if (r.phase === 'PendingConfirmation' && r.grant && gone.has(r.grant))
        retiring.push({ started: r.started, retire: () => { if (r.phase === 'PendingConfirmation') this.terminalize(r, 'Cancelled'); } });
    for (const x of retiring.sort((p, q) => p.started - q.started)) x.retire();
    for (const g of gone) this.grants.delete(g.handle);
    return gone.size;
  }

  /** Every grant in grant order: ascending handle (§8.1). */
  list(): GrantedAbility[] {
    return this.inOrder().map((g) => ({
      handle: g.handle, ability: g.def.name, level: g.level, ...(g.inputId !== undefined && { inputId: g.inputId }),
      active: this.isActive(g.handle), ...(g.holder && { sourceEffect: { ...g.holder } }),
    }));
  }

  private inOrder(): Grant[] {
    return [...this.grants.values()].sort((a, b) => a.handle - b.handle);
  }

  /**
   * `TryActivateAbilityByName` (§8.3): the grants of the ability in grant order, stopping at the
   * first that activates. Each failed attempt reports its own failure. No grant of it: the Granted
   * check fails once. When none activates, the result is the last attempt's.
   */
  tryActivateByName(name: string, target?: GameplayController): ActivationResult {
    const handles = this.inOrder().filter((g) => g.def.name === name).map((g) => g.handle);
    let result: ActivationResult = { activated: false, failed: 'Granted' };
    for (const h of handles) {
      // A grant an earlier attempt removed fails Granted, as any removed grant does.
      result = this.tryActivate(h, target);
      if (result.activated) return result;
    }
    return result;
  }

  isActive(handle: AbilityHandle): boolean {
    return this.active.some((a) => a.grant.handle === handle);
  }

  /**
   * §8.3 checks in order, then Commit (§8.4), then the task sequence (§10.7). `attemptId` names the
   * attempt: a pending request with that ID is the same attempt, not a conflicting activation
   * (§13.8.5), and the active attempt carries it, so `cancelAttempt` can end it. `stream` is the
   * attempt's activation stream (§9.5 rule 3), held from Commit while the attempt is active.
   */
  tryActivate(handle: AbilityHandle, target?: GameplayController, attemptId?: string, stream?: DeterministicRng): ActivationResult {
    const grant = this.grants.get(handle);
    const reject = (failed: ActivationCheck): ActivationResult => {
      if (grant) this.owner.group.observer?.ability(this.owner, { event: 'rejected', ability: grant.def.name, at: this.owner.time });
      return { activated: false, failed };
    };
    if (!grant) return reject('Granted');
    const failed = this.check(grant, target, attemptId === undefined ? undefined : this.requests.get(attemptId), stream);
    if (failed) return reject(failed);
    // Activation is synchronous, so the recheck before Commit is the checks above.
    const attempt = this.commit(grant, target, this.nextAttempt++, attemptId === undefined ? undefined : (a) => {
      a.attemptId = attemptId;
    }, stream);
    return attempt ? { activated: true, attempt: attempt.id } : reject('Commit');
  }

  /** §8.3 checks 2 to 8 in order; the first that fails, or undefined. `current` is excluded from the pending conflict (§8.4). */
  /** The §8.3 checks of a grant, with nothing activated or changed; `Granted` for an unknown handle. */
  checkOnly(handle: AbilityHandle, target?: GameplayController): ActivationCheck | undefined {
    const grant = this.grants.get(handle);
    return grant ? this.check(grant, target) : 'Granted';
  }

  private check(grant: Grant, target?: GameplayController, current?: AsyncRequest, stream?: DeterministicRng): ActivationCheck | undefined {
    const def = grant.def;
    const gc = this.owner;
    // From the start of its destruction cleanup the controller accepts no activation (§4.3).
    if (gc.destroyed) return 'Granted';
    if (def.instancing === 'Single' && (this.isActive(grant.handle) || this.hasPending(grant, current))) return 'ConflictingActivation';
    if (!def.activationRequiredTags.every((t) => gc.allTagCount(t) > 0)) return 'RequiredTags';
    if (def.activationBlockedTags.some((t) => gc.allTagCount(t) > 0)) return 'BlockedTags';
    // Check 5 counts other grants only: a grant never blocks its own attempts (§8.3).
    if (this.active.some((o) => o.grant !== grant && o.grant.def.blockAbilitiesWithTags.some((b) => def.abilityTags.some((a) => tagMatches(a, b)))))
      return 'BlockedByAbility';
    const cooldown = def.cooldown === undefined ? undefined : this.cooldownDefinition(def);
    if (cooldown && cooldown.grantedTags.some((t) => gc.allTagCount(t) > 0)) return 'Cooldown';
    // The cost's executions run on a copy of the stream the Commit would use (§8.3).
    if (def.cost !== undefined && !gc.canAfford(def.cost, grant.level, stream)) return 'Cost';
    // §8.3 check 8 and §17.3: an instigator or target without an anchor is out of range. A target
    // that no longer exists has none (§10.8 rule 1).
    // A target on another clock (§9.3 rule 4) is treated as one that no longer exists.
    if (target && def.maxRange > 0 && (!reachable(gc, target) || !withinRange(gc, target, def.maxRange))) return 'Range';
    // §8.3 check 9: affiliation only, never tags; a target that no longer exists matches none.
    if (target && def.target && (!reachable(gc, target) || !passesFilter(gc, target, { affiliation: def.target }))) return 'Target';
    return undefined;
  }

  private hasPending(grant: Grant, except?: AsyncRequest): boolean {
    for (const r of this.requests.values()) if (r !== except && r.grant === grant && r.phase === 'PendingConfirmation') return true;
    return false;
  }

  /**
   * Commit (§8.4), right after a passing check, then the task sequence (§10.7). Nothing is applied
   * unless every staged application would be accepted: a failed commit leaves nothing and returns
   * null. `accepted` runs once the commit is durable, before the tasks start.
   *
   * `given` is the activation stream of an attempt with a `PredictionKey` (§13.8.1). Without one,
   * the attempt takes a derived seed from the controller stream at the start of Commit and its
   * stream is that seed's (§9.5 rule 3). A Commit that fails gives the seed back: the controller
   * stream returns to where it was.
   */
  private commit(grant: Grant, target: GameplayController | undefined, id: AttemptId, accepted?: (a: Attempt) => void, given?: DeterministicRng): Attempt | null {
    const def = grant.def;
    const gc = this.owner;
    const before = given ? undefined : gc.controllerStreamState();
    const stream = given ?? gc.controllerStream.derive();
    const rollback = (): null => {
      if (before) gc.setControllerStream(before);
      return null;
    };
    const cooldown = def.cooldown === undefined ? undefined : this.cooldownDefinition(def);
    const cost = def.cost === undefined ? undefined : gc.effectDefinition(def.cost);
    // Cost and Cooldown are applied at the level of the grant (§9.9), with seeds from the activation stream.
    const level = { level: grant.level, sourceAbility: def.name, activation: { stream } };
    if (cost && !gc.wouldAccept(cost, level)) return rollback();
    if (cooldown && !gc.wouldAccept(cooldown, level)) return rollback();
    if (cost) gc.applyEffect(cost, level);
    if (cooldown) gc.applyEffect(cooldown, level);
    const attempt: Attempt = { id, grant, cursor: 0, state: 'active', ownedTags: null, stream };
    // A supplied target that no longer exists is made like any other, and is not selected (§10.8 rule 1).
    // So is a target whose clock is not at the owner's time (§9.3 rule 4): it is never linked.
    if (target) attempt.target = reachable(gc, target) ? target : null;
    if (attempt.target) attempt.target.heldBy(gc);
    this.active.push(attempt);
    if (def.activationOwnedTags.length)
      attempt.ownedTags = gc.applyEffect({
        name: activationOwnedTagsEffect(def.name), durationPolicy: 'Infinite', modifiers: [],
        grantedTags: [...def.activationOwnedTags], requiredTags: [], blockedTags: [], executionPolicy: 'RunInParallel', priority: 0,
      }).handle;
    gc.group.observer?.ability(gc, { event: 'activated', ability: def.name, at: gc.time });
    // Every active attempt of every other matching grant, in attempt order (§8.4 step 4, §8.6).
    for (const other of this.inAttemptOrder())
      if (other.grant !== grant && other.state === 'active' &&
        def.cancelAbilitiesWithTags.some((c) => other.grant.def.abilityTags.some((a) => tagMatches(a, c))))
        this.end(other, true);
    accepted?.(attempt);
    this.run(attempt);
    return attempt;
  }

  // ------------------------------------------------ asynchronous validation (§8.8 Path A)

  /**
   * `StartAsyncActivation` (§8.8.3) at the current time. A known attempt ID with the same payload
   * (ability and effective timeout) is a retransmission: nothing happens and its status is returned,
   * whatever became of it. Otherwise the §8.3 checks run at once: a failure rejects the attempt; a
   * pass enters `PendingConfirmation` with a deadline of the group's monotonic time + `timeoutMs`. Nothing is consumed while
   * pending. Every new ID is kept for the controller's lifetime, whatever its outcome.
   * Throws `invalid-timeout`, `request-identity-reused` or `request-budget-exhausted`, changing nothing.
   */
  startAsync(request: AsyncActivationRequest): AttemptStatus {
    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    if (!positiveFinite(timeoutMs)) throw new UgasError('invalid-timeout', `attempt ${JSON.stringify(request.attemptId)}: timeoutMs must be finite and above zero, got ${timeoutMs} (§8.8.1)`);
    const known = this.requests.get(request.attemptId);
    if (known) {
      if (known.ability !== request.ability || known.named !== request.grant || known.timeoutMs !== timeoutMs)
        throw new UgasError('request-identity-reused', `attempt ${JSON.stringify(request.attemptId)} is known with another payload (§8.8.1)`);
      return this.status(known);
    }
    if (this.requests.size >= this.maxAttemptIds)
      throw new UgasError('request-budget-exhausted', `attempt ${JSON.stringify(request.attemptId)}: the controller already knows ${this.maxAttemptIds} attempt IDs`);
    const r: AsyncRequest = {
      id: request.attemptId, ability: request.ability, timeoutMs, deadline: this.owner.group.monotonicMs + timeoutMs,
      started: this.nextAttempt++, key: this.order(), phase: 'PendingConfirmation',
    };
    if (request.grant !== undefined) r.named = request.grant;
    // A request names one grant (§8.8.1). By name, the grant is resolved first: the grants of the
    // ability in grant order (§8.3), the first that passes the checks, else the last one tried.
    let failed: ActivationCheck | undefined = 'Granted';
    if (request.grant !== undefined) {
      const g = this.grants.get(request.grant);
      if (g && g.def.name === request.ability) { r.grant = g; failed = this.check(g, undefined, r); }
    } else
      for (const g of this.inOrder().filter((x) => x.def.name === request.ability)) {
        r.grant = g;
        failed = this.check(g, undefined, r);
        if (!failed) break;
      }
    this.requests.set(r.id, r);
    if (failed) this.terminalize(r, 'Rejected', failed);
    else this.log('pending', r);
    return this.status(r);
  }

  /**
   * Delivers the validation result of an attempt (`ResolveValidation`, §8.8.3). Ignored unless the
   * attempt is pending. It commits only when `ok`, before the deadline, with every §8.3 requirement
   * still holding (the attempt itself excluded from the conflict check) and the §8.4 transaction
   * succeeding; otherwise the attempt is rejected. A result at or after the deadline on the
   * monotonic clock is a failure even when the timeout has not been delivered yet.
   */
  resolveAsync(attemptId: string, ok: boolean): void {
    const r = this.requests.get(attemptId);
    if (!r || r.phase !== 'PendingConfirmation') return;
    const now = this.owner.group.monotonicMs;
    if (!ok) return this.terminalize(r, 'Rejected', 'Validation');
    if (now >= r.deadline || sameInstant(now, r.deadline)) return this.terminalize(r, 'Rejected', 'Deadline');
    const grant = r.grant!;
    const failed = this.check(grant, undefined, r);
    if (failed) return this.terminalize(r, 'Rejected', failed);
    const attempt = this.commit(grant, undefined, r.started, (a) => {
      a.request = r;
      r.attempt = a;
      this.terminalize(r, 'Accepted');
    });
    if (!attempt) this.terminalize(r, 'Rejected', 'Commit');
  }

  /**
   * Cancels an attempt by ID (§8.8.5): a pending one terminalizes as `Cancelled` and consumes
   * nothing; an active one is cancelled as §8.6 says, keeping its cost and cooldown. An active
   * attempt a synchronous activation was given that ID is cancelled too (§8.6). Ignored for an
   * unknown or ended attempt.
   */
  cancelAttempt(attemptId: string): void {
    const r = this.requests.get(attemptId);
    if (r?.phase === 'PendingConfirmation') this.terminalize(r, 'Cancelled');
    else if (r?.phase === 'Active' && r.attempt?.state === 'active') this.end(r.attempt, true);
    const a = this.active.find((x) => x.attemptId === attemptId && x.state === 'active');
    if (a) this.end(a, true);
  }

  /** Every known attempt ID's status, in start order. */
  attempts(): AttemptStatus[] {
    return [...this.requests.values()].map((r) => this.status(r));
  }

  get attemptEvents(): readonly AttemptEvent[] {
    return this.attemptLog;
  }

  private status(r: AsyncRequest): AttemptStatus {
    return {
      attemptId: r.id, ability: r.ability, phase: r.phase, deadline: r.deadline,
      ...(r.outcome && { outcome: r.outcome }), ...(r.rejected && { rejected: r.rejected }),
      holdsOwnedTags: !!r.attempt && r.attempt.ownedTags !== null,
    };
  }

  /** Terminalizes a pending attempt exactly once (§8.8.2). */
  private terminalize(r: AsyncRequest, outcome: AttemptOutcome, rejected?: RejectionReason, at = this.owner.time): void {
    r.outcome = outcome;
    r.phase = outcome === 'Accepted' ? 'Active' : 'Ended';
    if (rejected) r.rejected = rejected;
    this.log(outcome === 'Accepted' ? 'accepted' : outcome === 'Rejected' ? 'rejected' : 'cancelled', r, at);
  }

  private log(event: AttemptEvent['event'], r: AsyncRequest, at = this.owner.time): void {
    this.attemptLog.push({ event, attemptId: r.id, at, ...(event === 'rejected' && r.rejected && { rejected: r.rejected }) });
  }

  /** @internal The pending attempts whose deadline is at or before `nowMs` on the monotonic clock. */
  dueTimeouts(nowMs: number): { attemptId: string; deadline: number; key: number }[] {
    const due = [];
    for (const r of this.requests.values())
      if (r.phase === 'PendingConfirmation' && (r.deadline <= nowMs || sameInstant(r.deadline, nowMs))) due.push({ attemptId: r.id, deadline: r.deadline, key: r.key });
    return due;
  }

  /** @internal Delivers the timeout of a pending attempt: it is rejected (§8.8.1). */
  expireTimeout(attemptId: string): void {
    const r = this.requests.get(attemptId);
    if (r?.phase === 'PendingConfirmation') this.terminalize(r, 'Rejected', 'Deadline');
  }

  /**
   * @internal Owner teardown (§4.3 step 1, §8.6 case 4): every active attempt is cancelled and every
   * pending one retired (§8.8.1), in the order they were started, as when grants are removed
   * together. The grants stay.
   */
  retireAll(): void {
    const retiring: { started: number; retire: () => void }[] = [];
    for (const a of this.active) retiring.push({ started: a.id, retire: () => { if (a.state === 'active') this.end(a, true); } });
    for (const r of this.requests.values())
      if (r.phase === 'PendingConfirmation')
        retiring.push({ started: r.started, retire: () => { if (r.phase === 'PendingConfirmation') this.terminalize(r, 'Cancelled'); } });
    for (const x of retiring.sort((p, q) => p.started - q.started)) x.retire();
  }

  /**
   * @internal A world load ends the owner (§14.6): every attempt is dropped with no event and no
   * task, every pending one with no outcome (§8.8.1), the grants and held inputs go. The known IDs
   * stay known: `knownRequests` gives them to the controller of the same identity the load creates.
   */
  endQuietly(): void {
    this.active = [];
    for (const r of this.requests.values()) {
      delete r.attempt;
      delete r.grant;
      if (r.phase !== 'Ended') r.phase = 'Ended';
    }
    this.grants.clear();
    this.heldInputs.clear();
  }

  /** @internal Every known attempt ID as plain data, a pending one dropped (see `dropRequest`). */
  knownRequests(): AsyncRequestState[] {
    return [...this.requests.values()].map((r) => dropRequest({
      id: r.id, ability: r.ability, timeoutMs: r.timeoutMs, deadline: r.deadline, started: r.started, key: r.key, phase: r.phase,
      ...(r.named !== undefined && { named: r.named }), ...(r.outcome && { outcome: r.outcome }), ...(r.rejected && { rejected: r.rejected }),
    }));
  }

  /**
   * @internal The known attempt IDs of the GC of the same identity a world load ended (§8.8.1):
   * they stay used, so a request with one of them is a known ID here, and a result for one applies
   * to nothing. Added before any of this controller's own.
   */
  adoptRequests(list: readonly AsyncRequestState[]): void {
    const own = [...this.requests.values()];
    this.requests.clear();
    for (const x of list) {
      const r: AsyncRequest = { id: x.id, ability: x.ability, timeoutMs: x.timeoutMs, deadline: x.deadline, started: x.started, key: x.key, phase: 'Ended' };
      if (x.named !== undefined) r.named = x.named;
      if (x.outcome) r.outcome = x.outcome;
      if (x.rejected) r.rejected = x.rejected;
      this.requests.set(r.id, r);
    }
    for (const r of own) if (!this.requests.has(r.id)) this.requests.set(r.id, r);
  }

  /** @internal Owner teardown (§4.3 step 3): every grant that remains is revoked, held ones included. */
  revokeAll(): void {
    this.ungrantAll(this.inOrder().map((g) => g.handle), true);
  }

  /** @internal Owner teardown (§4.3 step 4): the held inputs the controller listens to are dropped. */
  clearSubscriptions(): void {
    this.heldInputs.clear();
  }

  /** @internal The controllers of `gone` no longer exist: an attempt that targets one keeps a target that is not selected (§10 rule 1). */
  forgetTargets(gone: ReadonlySet<GameplayController>): void {
    for (const a of this.active) if (a.target && gone.has(a.target)) a.target = null;
  }

  /** `CancelAbility` (§8.6): every active attempt of the grant, in attempt order. */
  cancel(handle: AbilityHandle): void {
    for (const a of this.inAttemptOrder().filter((x) => x.grant.handle === handle)) if (a.state === 'active') this.end(a, true);
  }

  /**
   * The active attempts in attempt order (§8.6): the order they were started. An attempt that
   * committed after waiting in `PendingConfirmation` keeps the place of its start: its id is its start.
   */
  private inAttemptOrder(): Attempt[] {
    return this.active.slice().sort((a, b) => a.id - b.id);
  }

  /** Delivers a gameplay event (§10.8 `WaitGameplayEvent`); the waits it meets complete within this call. */
  sendEvent(tag: string): void {
    const meets = (a: Attempt) => a.state === 'active' && !!a.wait && a.wait.events.some((e) => tagMatches(tag, e));
    // Only the waits that were waiting when the event arrived count.
    for (const a of this.waiting().filter(meets)) if (meets(a)) this.complete(a);
  }

  /** Host-driven input state (§10.8 `WaitInputRelease`). A release completes the waits on it within this call. */
  setInputHeld(inputId: string, held: boolean): void {
    if (held) { this.heldInputs.add(inputId); return; }
    if (!this.heldInputs.delete(inputId)) return;
    const meets = (a: Attempt) => a.state === 'active' && !!a.wait && a.wait.inputs.includes(inputId);
    for (const a of this.waiting().filter(meets)) if (meets(a)) this.complete(a);
  }

  isInputHeld(inputId: string): boolean {
    return this.heldInputs.has(inputId);
  }

  /** The earliest due `WaitDelay`, or undefined. Validation timeouts are not tick-time events (see `ControllerGroup`). */
  get nextDue(): number | undefined {
    let first = Infinity;
    for (const a of this.active) if (a.wait?.due !== undefined) first = Math.min(first, a.wait.due);
    return first === Infinity ? undefined : first;
  }

  /** The ordering key of the earliest-begun wait due at `instant`, or undefined. */
  dueWaitKey(instant: number, same: (a: number, b: number) => boolean): number | undefined {
    return this.dueWait(instant, same)?.wait!.began;
  }

  /** Completes the earliest-begun wait due at `instant`, with the tasks after it; false when none is. */
  completeDueWait(instant: number, same: (a: number, b: number) => boolean): boolean {
    const a = this.dueWait(instant, same);
    if (!a) return false;
    this.complete(a);
    return true;
  }

  /**
   * §10.7 rule 9: completes the tag waits whose condition now holds, in the order they began,
   * each with the tasks after it, before the controller processes its next event.
   */
  settleTagWaits(): void {
    if (this.settling) return;
    this.settling = true;
    try {
      for (;;) {
        const a = this.waiting().find((x) => this.tagConditionMet(x.wait!));
        if (!a) return;
        this.complete(a);
      }
    } finally {
      this.settling = false;
    }
  }

  // ------------------------------------------------------------ checkpoint (§13.8.3)
  /** The attempt ID of the attempt numbered `id` that is still running; undefined when it has none. */
  attemptIdOf(id: number): string | undefined {
    return this.active.find((a) => a.id === id)?.attemptId;
  }

  /** @internal Stops the running attempt numbered `id` where it is (§13.4 rule 5; see `Attempt.stopped`). */
  stop(id: number): void {
    const a = this.active.find((x) => x.id === id && x.state === 'active');
    if (a) a.stopped = true;
  }

  /** @internal The numbers of the stopped attempts still active. */
  stoppedIds(): number[] {
    return this.active.filter((a) => a.state === 'active' && a.stopped).map((a) => a.id);
  }

  /** @internal Stops again the active attempts numbered in `ids` (a client-side restore keeps the stop). */
  markStopped(ids: readonly number[]): void {
    for (const id of ids) this.stop(id);
  }

  /** @internal Whether the active attempt named `attemptId` is stopped. */
  isStoppedNamed(attemptId: string): boolean {
    return this.active.some((a) => a.attemptId === attemptId && a.state === 'active' && !!a.stopped);
  }

  /** @internal Stops the active attempt named `attemptId`. */
  stopNamed(attemptId: string): void {
    const a = this.active.find((x) => x.attemptId === attemptId && x.state === 'active');
    if (a) a.stopped = true;
  }

  /** The activation stream of the active attempt named `attemptId` (§9.5 rule 3); undefined when none holds one. */
  attemptStream(attemptId: string): DeterministicRng | undefined {
    return this.active.find((a) => a.attemptId === attemptId && a.state === 'active')?.stream;
  }

  /** @internal The abilities part of `GameplayController.captureState`. */
  captureState(ref: { ability(def: AbilityDefinition): string | AbilityDefinition; id(gc: GameplayController): number }): ControllerCheckpoint['abilities'] {
    return {
      grants: this.inOrder().map((g) => ({
        handle: g.handle, ability: ref.ability(g.def), level: g.level, ...(g.inputId !== undefined && { inputId: g.inputId }),
      })),
      nextHandle: this.nextHandle,
      nextAttempt: this.nextAttempt,
      active: this.active.map((a) => ({
        id: a.id, grant: a.grant.handle, cursor: a.cursor, ownedTags: a.ownedTags,
        ...(a.wait && { wait: { ...a.wait, tagAdded: [...a.wait.tagAdded], tagRemoved: [...a.wait.tagRemoved], events: [...a.wait.events], inputs: [...a.wait.inputs] } }),
        ...(a.target !== undefined && { target: a.target === null ? null : ref.id(a.target) }),
        ...(a.request && { request: a.request.id }),
        ...(a.attemptId !== undefined && { attemptId: a.attemptId }),
        ...(a.stream && { stream: a.stream.save() }),
      })),
      requests: [...this.requests.values()].map((r) => ({
        id: r.id, ability: r.ability, timeoutMs: r.timeoutMs, deadline: r.deadline, started: r.started, key: r.key, phase: r.phase,
        ...(r.named !== undefined && { named: r.named }),
        // A grant removed since is never compared equal to a current one: it is left out.
        ...(r.grant && this.grants.get(r.grant.handle) === r.grant && { grant: r.grant.handle }),
        ...(r.outcome && { outcome: r.outcome }), ...(r.rejected && { rejected: r.rejected }),
      })),
      heldInputs: [...this.heldInputs],
    };
  }

  /**
   * @internal The abilities part of `GameplayController.restoreState`; the controller has checked
   * every reference. `shift` moves delay due times; without `keepOrder` waits take fresh keys in the
   * order they began. Runs no task and emits nothing.
   */
  restoreState(
    cp: ControllerCheckpoint['abilities'],
    ref: { ability(a: string | AbilityDefinition): AbilityDefinition; member(id: number): GameplayController | null; holder(grant: number): GrantHolder | undefined },
    shift: number, keepOrder: boolean,
  ): void {
    this.grants.clear();
    for (const x of [...cp.grants].sort((a, b) => a.handle - b.handle)) {
      const g: Grant = { handle: x.handle, def: ref.ability(x.ability), level: x.level };
      if (x.inputId !== undefined) g.inputId = x.inputId;
      const holder = ref.holder(x.handle);
      if (holder) g.holder = holder;
      this.grants.set(g.handle, g);
    }
    this.nextHandle = cp.nextHandle;
    this.nextAttempt = cp.nextAttempt;
    this.requests.clear();
    for (const x of cp.requests) {
      const r: AsyncRequest = { id: x.id, ability: x.ability, timeoutMs: x.timeoutMs, deadline: x.deadline, started: x.started, key: x.key, phase: x.phase };
      if (x.named !== undefined) r.named = x.named;
      const grant = x.grant === undefined ? undefined : this.grants.get(x.grant);
      if (grant) r.grant = grant;
      if (x.outcome) r.outcome = x.outcome;
      if (x.rejected) r.rejected = x.rejected;
      this.requests.set(r.id, r);
    }
    this.active = cp.active.map((x) => {
      const a: Attempt = { id: x.id, grant: this.grants.get(x.grant)!, cursor: x.cursor, state: 'active', ownedTags: x.ownedTags };
      if (x.target !== undefined) a.target = x.target === null ? null : ref.member(x.target);
      if (x.attemptId !== undefined) a.attemptId = x.attemptId;
      if (x.stream) a.stream = DeterministicRng.fromState(x.stream);
      if (x.wait) a.wait = { ...x.wait, tagAdded: [...x.wait.tagAdded], tagRemoved: [...x.wait.tagRemoved], events: [...x.wait.events], inputs: [...x.wait.inputs],
        ...(x.wait.due !== undefined && { due: x.wait.due + shift }) };
      const r = x.request === undefined ? undefined : this.requests.get(x.request);
      if (r) { a.request = r; r.attempt = a; }
      return a;
    });
    if (!keepOrder) for (const a of this.waiting()) a.wait!.began = this.order();
    this.heldInputs.clear();
    for (const i of cp.heldInputs) this.heldInputs.add(i);
  }

  /** @internal Moves every delay wait's due time by `shift` (`GameplayController.moveClock`). */
  shiftWaits(shift: number): void {
    for (const a of this.active) if (a.wait?.due !== undefined) a.wait.due += shift;
  }

  // ------------------------------------------------------------ internals
  private dueWait(instant: number, same: (a: number, b: number) => boolean): Attempt | undefined {
    return this.waiting().find((x) => x.wait!.due !== undefined && same(x.wait!.due, instant));
  }

  private waiting(): Attempt[] {
    return this.active.filter((a) => a.state === 'active' && a.wait).sort((x, y) => x.wait!.began - y.wait!.began);
  }

  private tagConditionMet(w: Wait): boolean {
    return w.tagAdded.some((t) => this.owner.allTagCount(t) > 0) || w.tagRemoved.some((t) => this.owner.allTagCount(t) === 0);
  }

  private complete(a: Attempt): void {
    a.wait = undefined;
    a.cursor++;
    this.run(a);
  }

  /** `AdvanceTasks` (§10.7): runs from the cursor up to the next task that waits, or ends the ability. */
  private run(a: Attempt): void {
    const tasks = a.grant.def.tasks;
    while (a.state === 'active' && !a.stopped && a.cursor < tasks.length) {
      const task = tasks[a.cursor]!;
      if (WAITS.has(task.type)) {
        const wait = this.startWait(a, task);
        if (wait) {
          a.wait = wait;
          return;
        }
      } else {
        this.runInstant(a, task);
        if (a.stopped) return;
      }
      a.cursor++;
    }
    if (a.state === 'active' && !a.stopped) this.end(a, false);
  }

  /** The wait a task starts, or null when its condition already holds (§10.7 rule 2). */
  private startWait(a: Attempt, task: TaskDefinition): Wait | null {
    const w: Wait = { began: 0, tagAdded: [], tagRemoved: [], events: [], inputs: [] };
    const now = this.owner.time;
    const where = `ability ${JSON.stringify(a.grant.def.name)}, task ${a.cursor}`;
    const add = (t: TaskDefinition): boolean => {
      switch (t.type) {
        case 'WaitDelay':
          // A zero delay is due at its activation time: its condition holds when it activates.
          if (t.duration === 0) return true;
          w.due = Math.min(w.due ?? Infinity, now + t.duration);
          return false;
        case 'WaitInputRelease':
          if (!this.heldInputs.has(t.inputId)) return true;
          w.inputs.push(t.inputId);
          return false;
        case 'WaitGameplayEvent': w.events.push(t.eventTag); return false;
        case 'WaitTagAdded':
          if (this.owner.allTagCount(t.tag) > 0) return true;
          w.tagAdded.push(t.tag);
          return false;
        case 'WaitTagRemoved':
          if (this.owner.allTagCount(t.tag) === 0) return true;
          w.tagRemoved.push(t.tag);
          return false;
        case 'WaitAny': {
          // Declaration order; a child that completes during its own activation completes the
          // WaitAny, and the children after it are not activated (§10.7).
          for (const c of t.tasks) if (add(c)) return true;
          return false;
        }
        case 'Presentation': return true;
        default:
          // Refused when the ability is read (normalizeTask); reached only by a hand-built definition.
          throw new Error(`${where}: a WaitAny child of type ${t.type} is an instantaneous task, not a valid child (§10.7)`);
      }
    };
    if (add(task)) return null;
    w.began = this.order();
    return w;
  }

  private runInstant(a: Attempt, task: TaskDefinition): void {
    const gc = this.owner;
    const where = `ability ${JSON.stringify(a.grant.def.name)}, task ${a.cursor} (${task.type})`;
    // A task's effect is applied at the level of the grant (§9.9).
    const level = a.grant.level;
    switch (task.type) {
      case 'Presentation': return; // completes at once (§10.7, presentation class)
      case 'ApplyEffectToOwner': gc.applyEffect(task.effect, { level, sourceAbility: a.grant.def.name, activation: { stream: a.stream, attempt: a.id } }); return; // a rejection does not stop the sequence
      case 'RemoveEffectFromOwner': gc.removeEffectsNamed(task.effect); return;
      case 'ApplyEffectToTarget': {
        // Range: the task's maxRange, else the ability's; 0 is unbounded (§10.8).
        const range = task.maxRange ?? a.grant.def.maxRange;
        const inRange = (t: GameplayController) => range <= 0 || withinRange(gc, t, range);
        let target = a.target;
        // Rule 1: a supplied target that no longer exists is not selected; the sequence continues.
        if (target === null) return;
        if (target) {
          // Rule 1: the supplied target is the only candidate; rule 2 does not apply.
          if (target.destroyed || !passesFilter(gc, target, task.filter) || !inRange(target)) return;
        } else {
          // Rule 2: the first result of Nearest(ownerAnchor, 1, filter), when within range. An
          // owner without an anchor has no candidate.
          const at = gc.anchor;
          if (!at) return;
          target = nearest(gc, at, 1, task.filter)[0];
          if (!target || !inRange(target)) return;
        }
        gc.applyToOther(target, gc.effectDefinition(task.effect), level, a.id, a.grant.def.name, a.stream);
        return;
      }
      case 'ApplyEffectToActorsInRadius': {
        // "An owner without an anchor affects nobody" (§10.8). One query, then each in the §17.3 order.
        const at = gc.anchor;
        if (!at) return;
        const def = gc.effectDefinition(task.effect);
        // Spec gap: an effect with an `area` is then one area application per actor, each from
        // that actor's anchor (§17.3 rule 3).
        for (const t of overlapSphere(gc, at, task.radius, { ...task.filter, maxResults: task.maxTargets })) {
          gc.applyToOther(t, def, level, a.id, a.grant.def.name, a.stream);
          if (a.stopped) return; // §13.4 rule 5: no further application
        }
        return;
      }
      default:
        throw new Error(`${where}: not an instantaneous task`);
    }
  }

  /**
   * Ends an attempt: on cancel, the remaining cleanup tasks run first (§8.6, §10.7 rule 5), unless
   * the attempt is stopped (§13.4 rule 5: whoever ends it, the authority runs them); then the
   * owned-tags effect goes.
   */
  private end(a: Attempt, cancelled: boolean): void {
    const waitingAt = a.cursor;
    a.state = 'ended';
    a.wait = undefined;
    this.active = this.active.filter((x) => x !== a);
    if (cancelled && !a.stopped) {
      const tasks = a.grant.def.tasks;
      for (let i = waitingAt + 1; i < tasks.length; i++) {
        const t = tasks[i]!;
        if (t.type === 'RemoveEffectFromOwner') this.owner.removeEffectsNamed(t.effect);
      }
    }
    if (a.ownedTags !== null) this.owner.removeAnyEffect(a.ownedTags);
    a.ownedTags = null;
    this.owner.group.observer?.ability(this.owner, { event: cancelled ? 'cancelled' : 'ended', ability: a.grant.def.name, at: this.owner.time });
    if (a.request) {
      a.request.phase = 'Ended';
      this.log('ended', a.request);
    }
  }

  private cooldownDefinition(def: AbilityDefinition): EffectDefinition {
    const cd = this.owner.effectDefinition(def.cooldown!);
    if (cd.durationPolicy === 'Instant' || !cd.grantedTags.some(isCooldownTag))
      throw new UgasError('data-refused', `ability ${JSON.stringify(def.name)}: Cooldown ${JSON.stringify(cd.name)} must be durational and grant a Cooldown.* tag (§8.3)`);
    return cd;
  }
}

/** A supplied target that exists and is on the owner's clock (§9.3 rule 4, §10 rule 1). */
function reachable(owner: GameplayController, target: GameplayController): boolean {
  return !target.destroyed && sameInstant(target.time, owner.time);
}
