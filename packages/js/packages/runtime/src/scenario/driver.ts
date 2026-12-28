// Drives one core conformance scenario on GameplayControllers and observes what its `expect`
// entries ask about. Expectations are read only for what to observe (which moment, names, effect,
// id), never for a value; comparing is compare.ts's job.
import { InvalidSavedStateError, SceneRefusedError, UgasError, type SaveRefusalReason } from '../errors.ts';
import { gameCurves, longDurationPolicy, longEntry, type Entity, type Game } from '../game.ts';
import { createWorld, regionTagsEffect, STARTUP_TAGS_EFFECT, type World } from '../world.ts';
import type { ActivationResult, AbilityHandle, GrantedAbility } from '../gc/abilities.ts';
import type { AttributeDefinition } from '../gc/attributes.ts';
import { activationOwnedTagsEffect } from '../gc/abilities.ts';
import {
  ControllerGroup, GameplayController, OWNED_TAGS_EFFECT, sameInstant, type ApplyResult, type AreaTarget, type CueEvent, type Vec3,
} from '../gc/controller.ts';
import { tagAndParents } from '../gc/tags.ts';
import type { ExecutionCalculation } from '../gc/executions.ts';
import { DeterministicRng, isValidSeed } from '../gc/rng.ts';
import { advanceSnapshot, advanceWorldSave, type MissedExecutions, type MissedExpiration } from '../offline.ts';
import type { WorldSave } from '../world-save.ts';
import { attributeSetsOf, captureController, restoreController, type AttributeSetLayout, type GCSnapshot } from '../persistence.ts';
import { packController, type PackSpec } from './pack.ts';
import { ScenarioError, UNSUPPORTED, type ActiveCueEntry, type CoreObservation, type CoreScenario, type GrantRef, type InlineConfiguration, type Json, type ObservedGrant } from './types.ts';

type Position = [number, number, number];

/** One controller's state in a frame. */
export interface ControllerState {
  current: Record<string, number>;
  base: Record<string, number>;
  /** Explicit tag counts, sorted by tag. */
  tags: Record<string, number>;
  /** Active effect instances by name, in application order (the generated owned-tags effect left out). */
  effects: string[];
  abilities: { ability: string; active: boolean }[];
  /** Every grant in grant order, as `grantedAbilities()` lists it; only when the world can hold a grant. */
  grants?: GrantedAbility[];
  /** What `activeCues()` returns (§12.4 `GetActiveCues`); only when the scenario has an `active_cues` check. */
  cues?: ActiveCueEntry[];
}

/** Every controller's state at one instant, keyed by controller id (`''` for a single controller). */
export interface Frame { at: number; controllers: Record<string, ControllerState> }

export interface EventRecord { at: number; controller: string; effect: string; event: string }

/**
 * One controller's state in a run trace (conformance/core/trace.schema.json). `position` when the
 * controller has an anchor, in every scenario; `regions` only in a scene scenario.
 */
export interface TraceState {
  current: Record<string, number>; base: Record<string, number>; tags: Record<string, number>;
  position?: Position; regions?: string[];
  /**
   * Every grant in grant order, only in a scenario whose world can hold a grant (README, "Run
   * traces"); `held_by` is the timeline position of the application whose instance holds it, null
   * for an instance no timeline entry applied (a region's, a startup effect's); a free grant has no
   * `held_by`.
   */
  grants?: { ability: string; level: number; input?: string; held_by?: number | null }[];
}

/** One event of a run trace: `state` with one controller, `controller` and `states` with several. */
export interface TraceEvent {
  at: number;
  event: string;
  effect?: string;
  ability?: string;
  /** `entered` and `left` (a scene scenario): the region's Name. */
  region?: string;
  /** `saved` and `restored`: the snapshot's name. */
  save?: string;
  /** `loaded` and `refused`: the `id` of the `load` entry. */
  load?: string;
  /** `advanced` and `refused` of an `advance` entry: the entry's `as`. */
  advance?: string;
  /** `refused`: the §14.4.1 reason. */
  reason?: SaveRefusalReason;
  /** `cue`: the cue tag and the notification (§12.4). */
  cue?: string;
  type?: CueEvent['type'];
  timeline?: number;
  controller?: string;
  state?: TraceState;
  states?: Record<string, TraceState>;
}

/** A run trace (conformance/core/README.md, "Run traces"): `initial` with one controller, `initial_states` with several. */
export interface RunTrace {
  scenario: string;
  duration: number;
  initial?: TraceState;
  initial_states?: Record<string, TraceState>;
  events: TraceEvent[];
}

export interface PlayOptions {
  /** The data a `pack` scenario is built from. Ignored by an inline `world`. */
  game?: Game;
  /** The host's update step; `Infinity` (default) jumps from one instant to the next. */
  step?: number;
  /** Also record a frame at every instant an event is due between the visited instants, and the run trace. */
  trace?: boolean;
  /** Called once the controllers exist, before anything is checked or played, with them by id. */
  onControllers?: (controllers: ReadonlyMap<string, GameplayController>) => void;
  /**
   * Execution Calculations the host registers on the scenario's group, by `calculatorClass`
   * (§9.5, §15.5), beside an inline world's `roll` ones. A name an inline `roll` already takes is
   * a `scenario-invalid` ScenarioError.
   */
  calculations?: Readonly<Record<string, ExecutionCalculation>>;
}

export interface Play { observations: CoreObservation[]; states: Frame[]; events: EventRecord[]; trace?: RunTrace }

/** The `ownerActorId` of a scenario's snapshot, and every record's `instigatorGC` (README, "Saves and restores"). */
const SNAPSHOT_OWNER = 'controller';

/** A save, a restore, a load or an advance: an entry processed at the end of its instant. */
const isCall = (e: CoreScenario['timeline'][number]): boolean =>
  e.save !== undefined || e.restore !== undefined || e.load !== undefined || e.advance !== undefined;

/**
 * The Attribute Sets a snapshot of the scenario's one controller holds, in order (README, "Saves
 * and restores"): an inline world registers one set, `attributes`; a pack world the sets its
 * controller registers, each with the attributes the scenario keeps and no other. `kept` is the
 * controller's attributes; without it, the scenario's own (`world.attributes`, `pack.attributes`).
 */
export function snapshotSets(s: CoreScenario, game?: Game, kept?: readonly string[], id?: string): AttributeSetLayout[] {
  if (s.pack) {
    if (!game) throw new Error(`${s.id}: a pack scenario needs a game`);
    // A controller of `pack.controllers` registers the sets of its own configuration.
    const entry = id === undefined ? undefined : (s.pack.controllers as unknown as PackEntry[] | undefined)?.find((c) => c.id === id);
    const sets = attributeSetsOf(game, entry?.controller ?? (s.pack as { controller: string }).controller);
    const keep = kept ?? (s.pack.attributes as string[] | undefined);
    return sets.map((x) => ({ name: x.name, attributes: keep ? x.attributes.filter((n) => keep.includes(n)) : [...x.attributes] }));
  }
  return [{ name: 'attributes', attributes: kept ? [...kept] : (s.world?.attributes ?? []).map((a) => (a as { name: string }).name) }];
}

/**
 * The abilities an inline world knows (README, "world"): the names its `grants`, its effects'
 * `grantedAbilities` and its `grant` entries name, in first-seen order. A pack world's are read
 * from its game (`packCanGrant`).
 */
export function worldAbilities(s: CoreScenario): string[] {
  if (!s.world) return [];
  const names = new Set<string>();
  for (const g of s.world.grants ?? []) names.add(g.abilityClass);
  for (const e of s.world.effects ?? [])
    for (const g of ((e as { grantedAbilities?: { abilityClass: string }[] } | null)?.grantedAbilities ?? [])) names.add(g.abilityClass);
  for (const e of s.timeline) if (e.grant !== undefined) names.add(e.grant);
  return [...names];
}

/**
 * Whether a pack world can hold a grant (README, "Run traces"): a controller's configuration has
 * `abilities`, an effect the scenario applies has `grantedAbilities`, or a `grant` entry.
 */
function packCanGrant(s: CoreScenario, game: Game): boolean {
  if (s.timeline.some((e) => e.grant !== undefined)) return true;
  const configs = s.pack!.controllers ? (s.pack!.controllers as unknown as PackEntry[]).map((c) => c.controller) : [s.pack!.controller as string];
  const grants = (doc: Entity | undefined) => Array.isArray(doc?.grantedAbilities) && doc.grantedAbilities.length > 0;
  if (configs.some((c) => { const a: unknown = game.byType.gameplay_controller?.[c]?.abilities; return Array.isArray(a) && a.length > 0; })) return true;
  const used = new Set<string>(s.timeline.flatMap((e) => (e.apply === undefined ? [] : [e.apply])));
  for (const c of configs)
    for (const st of (game.byType.gameplay_controller?.[c]?.startupEffects ?? []) as unknown[]) used.add((longEntry(st, 'effectClass') as Entity | null)?.effectClass);
  // An effect an expiry applies is used too (§9.2), and so on down its own list.
  for (const n of used) for (const x of (game.byType.gameplay_effect?.[n]?.expirationEffects ?? []) as string[]) used.add(x);
  return [...used].some((n) => grants(game.byType.gameplay_effect?.[n]));
}

/** A stub ability for a name a core world uses: no cost, no cooldown, no task (README, "Adapter"). */
const stubAbility = (name: string) => ({ name: name });

/**
 * The abilities an inline world writes (`world.abilities`, README "Ability activation"), as ability
 * entities, or undefined when it writes none.
 */
const inlineAbilities = (s: CoreScenario): Entity[] | undefined => s.world?.abilities as Entity[] | undefined;

/** The key of the one controller of a single-controller scenario. */
const ONLY = '';

/** A `pack.controllers` entry: a pack controller with its id and optional anchor and team. */
interface PackEntry extends Omit<PackSpec, 'name'> { id: string; position?: [number, number, number]; team?: string }

/**
 * The part of the format this driver does not run, or undefined: an activation or an input trigger
 * in an inline world that writes no `abilities` (it has no ability entities).
 */
/** The format's `roll` (series D): its fields as written. */
interface RollSpec { attribute: string; min: number; max: number; scale: number }

/**
 * The format's one calculation (series D), supplied as an Execution Calculation of the runtime:
 * at each execution it draws `NextInt(Min, Max)` from `context.rng` (the effect stream) and
 * returns one result, `Add` `Scale × roll` on `attribute`.
 */
export function rollCalculation(roll: RollSpec): ExecutionCalculation {
  return { execute: (_source, _target, context) => [{ attribute: roll.attribute, operation: 'Add', magnitude: roll.scale * context.rng.nextInt(roll.min, roll.max) }] };
}

/**
 * An inline world's effects with each `{ "roll": {...} }` entry of `executions` written as the
 * `calculatorClass` of a calculation registered on the scenario's group, the same registry a host
 * uses (§15.5). Equal rolls share one name. Also checks `world.seed`.
 */
function inlineCalculations(s: CoreScenario): { scenario: CoreScenario; calculations: Record<string, ExecutionCalculation> } {
  const calculations: Record<string, ExecutionCalculation> = {};
  if (!s.world) return { scenario: s, calculations };
  const bad = (why: string): never => { throw new ScenarioError('scenario-invalid', `${s.id}: ${why}`); };
  let rolls = false;
  const effects = (s.world.effects ?? []).map((e) => {
    const x = e as Entity;
    if (!x || typeof x !== 'object' || !Array.isArray(x.executions)) return e;
    rolls = rolls || x.executions.length > 0;
    if (longDurationPolicy(x) !== 'Instant' && x.period === undefined)
      bad(`effect ${JSON.stringify(x.name)}: executions on an effect neither Instant nor periodic`);
    return { ...x, executions: x.executions.map((entry: Entity, i: number) => {
      const r = entry?.roll as RollSpec | undefined;
      if (!r || Object.keys(entry).length !== 1) return bad(`effect ${JSON.stringify(x.name)}: executions[${i}] is not a Roll`);
      if (typeof r.attribute !== 'string' || ![r.min, r.max, r.scale].every((n) => typeof n === 'number' && Number.isFinite(n)))
        bad(`effect ${JSON.stringify(x.name)}: executions[${i}].roll needs Attribute, Min, Max and Scale`);
      if (!Number.isInteger(r.min) || !Number.isInteger(r.max) || r.min >= r.max)
        bad(`effect ${JSON.stringify(x.name)}: executions[${i}].roll needs integer Min below Max`);
      const name = `Roll ${JSON.stringify([r.attribute, r.min, r.max, r.scale])}`;
      calculations[name] ??= rollCalculation(r);
      return { calculatorClass: name };
    }) } as Json;
  });
  const w = s.world;
  const seed = w.seed;
  if (seed !== undefined && (w.controllers || w.scene)) bad('world.seed needs one controller: a world with controllers or a scene has none, each entry or configuration has its own seed');
  if (seed !== undefined && !isValidSeed(seed)) bad(`world.seed must be an unsigned 64-bit decimal, got ${JSON.stringify(seed)}`);
  // A seed per controller (README, "Random streams of several controllers and of activations").
  const holders: [string, { seed?: unknown }][] = w.scene
    ? (w.configurations ?? []).map((c) => [`configuration ${JSON.stringify(c.name)}`, c])
    : (w.controllers ?? []).map((c) => [`controller ${JSON.stringify(c.id)}`, c]);
  for (const [what, c] of holders) {
    if (c.seed !== undefined && !isValidSeed(c.seed as string)) bad(`${what}: seed must be an unsigned 64-bit decimal, got ${JSON.stringify(c.seed)}`);
    if (rolls && c.seed === undefined) bad(`${what}: a seed is required when an effect of the world has executions`);
  }
  if (rolls && !w.controllers && !w.scene && seed === undefined) bad('world.seed is required when an effect of the world has executions');
  return { scenario: { ...s, world: { ...s.world, effects } }, calculations };
}

/**
 * The Seeds outside `world` (README, "Random streams of several controllers and of activations"):
 * a `seed` on an `activate` entry, unsigned 64-bit decimal text. A `seed` on any other
 * timeline entry or on a `pack.controllers` entry is invalid.
 */
function checkSeeds(s: CoreScenario): void {
  const bad = (why: string): never => { throw new ScenarioError('scenario-invalid', `${s.id}: ${why}`); };
  for (const c of (s.pack?.controllers ?? []) as { id?: string; seed?: unknown }[])
    if (c.seed !== undefined) bad(`pack controller ${JSON.stringify(c.id)}: a pack controller takes no seed (nothing in a pack world draws)`);
  s.timeline.forEach((e, i) => {
    if (e.seed === undefined) return;
    if (e.activate === undefined) bad(`timeline[${i}]: a seed belongs to an activate entry`);
    if (!isValidSeed(e.seed)) bad(`timeline[${i}]: seed must be an unsigned 64-bit decimal, got ${JSON.stringify(e.seed)}`);
  });
}

const OUTCOMES = new Set(['applied', 'merged', 'queued', 'refreshed', 'rejected']);
const isVec3 = (v: unknown): v is Position => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

/**
 * The area entries and the unload entry (README, "Engine parts"): an `origin` is a point given to
 * an `apply` of an effect that declares `area`; an area entry has no `remove_at`; an `application`
 * check is `made`, with its `targets`, only for an area entry, and `applied`, `merged` or `queued`
 * only for an entry whose effect has no `area`. A placement's `rotation` is a quaternion
 * `[x, y, z, w]` beside a `position`, in a scenario with no `save`. An `unload` names the
 * scenario's scene and carries only `at`, `id` and `comment`; a second one does nothing. After one,
 * until the next `restore` or accepted `load`, no entry moves or triggers a placement's instance,
 * none saves and no `load` is expected `refused`. A `made` check lists each target once, and no
 * `handle` is `held_by` an area entry. A region, a Cost or a Cooldown naming an effect with `area`
 * is written only to state the runtime's refusal. `areaEffects`: the names of the effects that
 * declare `area`.
 */
function checkAreaAndUnload(s: CoreScenario, scene: Entity | undefined, areaEffects: ReadonlySet<string>, abilities: readonly Entity[]): void {
  const bad = (why: string): never => { throw new ScenarioError('scenario-invalid', `${s.id}: ${why}`); };
  s.timeline.forEach((e, i) => {
    const area = e.apply !== undefined && areaEffects.has(e.apply);
    if (e.origin !== undefined) {
      if (e.apply === undefined) bad(`timeline[${i}]: an origin belongs to an apply entry`);
      if (!isVec3(e.origin)) bad(`timeline[${i}]: origin must be three finite numbers`);
      if (!area) bad(`timeline[${i}]: an origin needs an effect that declares area`);
    }
    if (area && e.remove_at !== undefined) bad(`timeline[${i}]: an apply of an effect with area has no remove_at (there is no one instance to remove)`);
    const holder = (e.handle as { held_by?: unknown } | undefined)?.held_by;
    const held = typeof holder === 'string' ? s.timeline.find((x) => x.id === holder) : undefined;
    if (held?.apply !== undefined && areaEffects.has(held.apply))
      bad(`timeline[${i}]: handle held_by ${JSON.stringify(holder)} names an area entry: it creates one instance on each target, and none is the entry's`);
  });
  for (const x of s.expect) {
    if (x.check !== 'application') continue;
    const entry = s.timeline.find((e) => e.id === x.id);
    const area = entry?.apply !== undefined && areaEffects.has(entry.apply);
    if (x.outcome === 'made') {
      if (!area) bad(`application check ${JSON.stringify(x.id)}: made names an apply of an effect with area`);
      if (!Array.isArray(x.targets) || !x.targets.every((t) => typeof t?.controller === 'string' && OUTCOMES.has(t?.outcome)))
        bad(`application check ${JSON.stringify(x.id)}: made needs targets, each a controller and an outcome`);
      const names = x.targets!.map((t) => t.controller);
      const twice = names.find((n, k) => names.indexOf(n) !== k);
      if (twice !== undefined) bad(`application check ${JSON.stringify(x.id)}: targets lists ${JSON.stringify(twice)} twice`);
    } else {
      if (x.targets !== undefined) bad(`application check ${JSON.stringify(x.id)}: targets are written with made only`);
      if (area && x.outcome !== 'rejected') bad(`application check ${JSON.stringify(x.id)}: an area entry is made or rejected`);
    }
  }
  const placements = (scene?.placements ?? []) as Entity[];
  for (const p of placements) {
    if (p?.rotation === undefined) continue;
    const q: unknown = p.rotation;
    if (!Array.isArray(q) || q.length !== 4 || !q.every((n) => typeof n === 'number' && Number.isFinite(n)))
      bad(`placement ${JSON.stringify(p.instanceId)}: rotation must be four finite numbers [x, y, z, w]`);
    if (p.position === undefined) bad(`placement ${JSON.stringify(p.instanceId)}: a rotation needs a position`);
    if (s.timeline.some((e) => e.save !== undefined)) bad('a scenario with a placement rotation has no save');
  }
  for (const [i, e] of s.timeline.entries()) {
    if (e.unload === undefined) continue;
    if (!scene) bad(`timeline[${i}]: an unload entry needs a scene`);
    if (e.unload !== scene!.name) bad(`timeline[${i}]: unload names ${JSON.stringify(e.unload)}, not the scenario's scene`);
    const extra = Object.keys(e).filter((k) => !['at', 'id', 'comment', 'unload'].includes(k));
    if (extra.length) bad(`timeline[${i}]: an unload entry has only at, id and comment, got ${extra.join(', ')}`);
  }
  const refused = refusedLoads(s);
  for (const { i, e, unloaded, placed } of unloadWalk(s, scene)) {
    if (!unloaded || e.unload !== undefined) continue;
    if (e.load !== undefined && refused.has(e.id!))
      bad(`timeline[${i}]: after an unload, no load expected refused before the next accepted world load`);
    if ((e.move !== undefined && placed.has(e.move)) || (e.trigger !== undefined && placed.has(e.controller!)))
      bad(`timeline[${i}]: after an unload, no move or trigger of a placement's instance`);
    if (e.save !== undefined) bad(`timeline[${i}]: after an unload, no save (a world capture is refused then)`);
  }
  // A region, a Cost or a Cooldown naming an effect with Area is refused by a runtime: a scenario
  // writes one only to say so (README, "An area application").
  if (areaEffects.size === 0) return;
  const alone = s.expect.length === 1 && s.expect[0]!.check === 'scene' && (s.expect[0] as { loaded?: unknown }).loaded === false;
  if (alone) return;
  for (const r of (scene?.regions ?? []) as Entity[])
    for (const n of (r?.appliedEffects ?? []) as string[])
      if (areaEffects.has(n)) bad(`region ${JSON.stringify(r.name)} applies ${JSON.stringify(n)}, which declares area: the scenario expects the scene refused`);
  const outcomes = new Map<string, Set<string>>();
  for (const x of s.expect) {
    if (x.check !== 'activation') continue;
    const ability = s.timeline.find((e) => e.id === x.id)?.activate;
    if (ability !== undefined) outcomes.set(ability, (outcomes.get(ability) ?? new Set()).add(x.outcome as string));
  }
  const listed = s.expect.filter((x) => x.check === 'grants').map((x) => new Set(((x as { grants?: { ability?: string }[] }).grants ?? []).map((g) => g?.ability)));
  for (const a of abilities) for (const key of ['cost', 'cooldown'] as const) {
    if (!areaEffects.has(a?.[key] as string)) continue;
    const o = outcomes.get(a.name) ?? new Set();
    if (o.has('activated')) bad(`ability ${JSON.stringify(a.name)}: its ${key} declares area, so its grant is refused, and an activation of it is expected activated`);
    if (!o.has('rejected') && !listed.some((l) => !l.has(a.name)))
      bad(`ability ${JSON.stringify(a.name)}: its ${key} declares area: the scenario states the refused grant (an activation expected rejected, or a grants check that does not list it)`);
  }
}

/** The ids of the `load` entries the scenario expects `refused`. */
const refusedLoads = (s: CoreScenario): Set<string> =>
  new Set(s.expect.flatMap((x) => (x.check === 'load' && (x as { outcome?: unknown }).outcome === 'refused' ? [x.id as string] : [])));

/**
 * Walks the timeline (README, "Unloading a scene"): for each entry, whether the scene is unloaded
 * when it comes (for an `unload`, before it) and the ids that name a placement's instance then. A
 * `restore` and an accepted `load` load the scene again; a `load` expected `refused` changes
 * nothing. An id a loaded document lists with `controller` is the instance of no placement (§14.6
 * rule 2); a restore brings back the placements of the save it restores.
 */
function unloadWalk(s: CoreScenario, scene: Entity | undefined): { i: number; e: CoreScenario['timeline'][number]; unloaded: boolean; placed: ReadonlySet<string> }[] {
  const all = new Set(scene ? placementIds(scene) : []);
  const refused = refusedLoads(s);
  const displaced = (doc: unknown): Set<string> => new Set(((doc as { instances?: unknown } | null)?.instances as Entity[] | undefined ?? [])
    .flatMap((x) => (typeof x?.controller === 'string' && typeof x?.instanceId === 'string' ? [x.instanceId] : [])));
  const without = (doc: unknown) => { const d = displaced(doc); return new Set([...all].filter((id) => !d.has(id))); };
  let placed: ReadonlySet<string> = all;
  let unloaded = false;
  const kept = new Map<string, ReadonlySet<string>>();
  const out = [];
  for (const [i, e] of s.timeline.entries()) {
    out.push({ i, e, unloaded, placed });
    if (e.save !== undefined) kept.set(e.save, placed);
    if (e.advance !== undefined && e.as !== undefined)
      kept.set(e.as, typeof e.advance === 'object' ? without(e.advance) : kept.get(e.advance as string) ?? placed);
    if (e.restore !== undefined) { unloaded = false; placed = kept.get(e.restore) ?? placed; }
    if (e.load !== undefined && !refused.has(e.id!)) { unloaded = false; placed = without(e.load); }
    if (e.unload !== undefined) unloaded = true;
  }
  return out;
}

export function unsupportedPart(s: CoreScenario): string | undefined {
  return !s.pack && !inlineAbilities(s) && s.timeline.some((e) => e.activate !== undefined || e.trigger !== undefined)
    ? 'an ability activation in an inline world without abilities (it has no ability entities)' : undefined;
}

/**
 * The scenario's controllers by id, in declared order, all in one group (one clock, one order
 * of events, and each other's spatial candidates): written inline (`world`, one or several) or
 * built from `game` (`pack`, one or several). Each is created completely before the next.
 */
function controllersFor(s: CoreScenario, group: ControllerGroup, game: Game | undefined,
  positions: Map<string, Position>): Map<string, GameplayController> {
  if (s.pack) {
    if (!game) throw new Error(`${s.id}: a pack scenario needs a game`);
    if (s.pack.controllers) {
      const entries = s.pack.controllers as unknown as PackEntry[];
      // An anchor a `move` entry can set.
      for (const c of entries) if (c.position) positions.set(c.id, c.position);
      return new Map(entries.map((c) => [c.id, packController(s, game, { ...c, name: s.pack!.name }, {
        group, ...(c.position && { anchor: () => positions.get(c.id) as Vec3 }), ...(c.team !== undefined && { team: c.team }),
      })]));
    }
    return new Map([[ONLY, packController(s, game, undefined, { group })]]);
  }
  const world = s.world!;
  // The abilities as written, read by the runtime as ability entities, so it refuses what it must
  // (§4.3, §8.3); otherwise a stub per name.
  const abilities = inlineAbilities(s) ?? worldAbilities(s).map(stubAbility);
  const make = (attributes: Json[], ownedTags: string[] = [], seed = world.seed) => new GameplayController({
    attributes: attributes as unknown as AttributeDefinition[], effects: world.effects, ownedTags, group,
    ...(seed !== undefined && { seed }),
    ...(abilities.length && { abilities }),
  });
  if (!world.controllers) return new Map([[ONLY, make(world.attributes ?? [], world.owned_tags)]]);
  return new Map(world.controllers.map((c) => [c.id, make(c.attributes, c.owned_tags, c.seed)]));
}

/**
 * A scene scenario's scene and the game it is loaded from (engine part "Scenes, regions and
 * movement"). `setNames`: for an inline world whose configurations register different attributes,
 * the name each configuration's set has in the game, which a document names `attributes`.
 */
interface SceneSpec { game: Game; scene: Entity; curves?: readonly unknown[]; setNames?: ReadonlyMap<string, string> }

/** The name of the one Attribute Set of every controller of an inline world (README, "World saves"). */
const INLINE_SET = 'attributes';

/**
 * The scene a scenario states, or undefined. An inline world's configurations and effects become
 * a game of their own; a pack scene is the pack's entity of that `name` or a scene written inline
 * over the pack's entities. Every configuration of an inline world registers one set, `attributes`
 * (README, "World saves"). The game holds one set per name, so when the configurations register
 * different attributes each has its own set in the game, and a document crossing into or out of
 * the runtime is renamed (`worldDocument`).
 */
function sceneOf(s: CoreScenario, game: Game | undefined): SceneSpec | undefined {
  if (s.world?.scene) {
    const w = s.world;
    const sets: Record<string, Entity> = {};
    const configs: Record<string, Entity> = {};
    // One set in the game when every configuration declares the same attributes, values included.
    const layout = (c: InlineConfiguration) => JSON.stringify([...(c.attributes as Entity[])].sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0)));
    const all = w.configurations ?? [];
    const shared = all.every((c) => layout(c) === layout(all[0]!));
    const setNames = new Map<string, string>();
    for (const c of all) {
      const set = shared ? INLINE_SET : `${c.name} ${INLINE_SET}`;
      if (!shared) setNames.set(c.name, set);
      sets[set] = { name: set, attributes: (c.attributes as Entity[]).map(({ baseValue, ...a }) => ({ ...a, defaultBaseValue: baseValue })) };
      configs[c.name] = {
        name: c.name, attributeSets: [{ name: set }], ownedTags: c.owned_tags ?? [],
        startupEffects: (c.startup_effects ?? []).map((e) => ({ effectClass: e })), ...(c.team !== undefined && { team: c.team }),
      };
    }
    const effects = Object.fromEntries(((w.effects ?? []) as Entity[]).map((e) => [e.name, e]));
    const abilities = Object.fromEntries((inlineAbilities(s) ?? []).map((a) => [a.name, a]));
    return {
      game: { entities: [], byType: { attribute_set: sets, gameplay_controller: configs, gameplay_effect: effects,
        ...(inlineAbilities(s) && { gameplay_ability: abilities }) } },
      scene: w.scene as Entity, ...(w.curves && { curves: w.curves }), ...(setNames.size && { setNames }),
    };
  }
  const named = s.pack?.scene;
  if (named === undefined) return undefined;
  if (!game) throw new Error(`${s.id}: a pack scenario needs a game`);
  const scene = typeof named === 'string'
    ? game.byType.scene?.[named] ?? (() => { throw new ScenarioError('scenario-missing', `${s.id}: no scene named ${JSON.stringify(named)}`); })()
    : named as Entity;
  // The README's runner refuses a pack scene that extends another or has a disabled placement.
  if (scene.extends !== undefined || (scene.placements ?? []).some((p: Entity) => p.enabled === false))
    throw new ScenarioError('scenario-invalid', `${s.id}: scene ${JSON.stringify(scene.name)} extends another or has a disabled placement`);
  const curves = gameCurves(game);
  return { game, scene, ...(curves.length && { curves }) };
}

/**
 * A copy of a world save with each instance's set renamed: `in` from the format's `attributes` to
 * the configuration's set in the game, `out` back. The configuration is the placement's, or the
 * entry's `controller` for an instance that is no placement. A document of another shape, or a
 * scene with one set name, is copied as it is.
 */
function worldDocument(spec: SceneSpec, doc: unknown, to: 'in' | 'out'): unknown {
  const copy = JSON.parse(JSON.stringify(doc)) as unknown;
  const names = spec.setNames;
  const list = (copy as { instances?: unknown } | null)?.instances;
  if (!names || !Array.isArray(list)) return copy;
  const placed = new Map(((spec.scene.placements ?? []) as Entity[]).map((p) => [p.instanceId as string, p.controller as string]));
  for (const i of list as Entity[]) {
    const config = placed.get(i?.instanceId) ?? i?.controller;
    const inGame = names.get(config);
    const sets = i?.snapshot?.attributeSets;
    if (inGame === undefined || !Array.isArray(sets)) continue;
    for (const set of sets as Entity[]) {
      if (to === 'in' && set?.name === INLINE_SET) set.name = inGame;
      else if (to === 'out' && set?.name === inGame) set.name = INLINE_SET;
    }
  }
  return copy;
}

function controllerState(gc: GameplayController, withGrants = false, withCues = false): ControllerState {
  const current: Record<string, number> = {};
  const base: Record<string, number> = {};
  for (const n of gc.attributeNames) {
    current[n] = gc.currentValue(n);
    base[n] = gc.baseValue(n);
  }
  const tags: Record<string, number> = {};
  for (const [t, n] of [...gc.explicitTags()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) tags[t] = n;
  return {
    current, base, tags,
    effects: gc.activeEffects().filter((e) => e.effect !== OWNED_TAGS_EFFECT).map((e) => e.effect),
    abilities: gc.grantedAbilities().map((g) => ({ ability: g.ability, active: gc.isAbilityActive(g.handle) })),
    ...(withGrants && { grants: gc.grantedAbilities() }),
    ...(withCues && { cues: gc.activeCues().map((c) => ({ cue: c.cue, effect: c.effect, level: c.level })) }),
  };
}

/**
 * Plays one core scenario and observes every `expect` entry. Throws a `ScenarioError` for a name
 * the data does not have, a coded `UgasError` for data the runtime refuses or does not implement,
 * and returns UNSUPPORTED for a part of the format this driver does not run.
 */
export function playCoreScenario(scenario: CoreScenario, options: PlayOptions = {}): Play | typeof UNSUPPORTED {
  checkSeeds(scenario);
  if (unsupportedPart(scenario)) return UNSUPPORTED;
  const { scenario: s, calculations: inline } = inlineCalculations(scenario);
  for (const name of Object.keys(options.calculations ?? {}))
    if (Object.hasOwn(inline, name))
      throw new ScenarioError('scenario-invalid', `${s.id}: calculation ${JSON.stringify(name)} is the name of an inline Roll of the scenario`);
  const calculations = { ...inline, ...options.calculations };
  const step = options.step ?? Infinity;
  const trace = options.trace ?? false;
  // A scene, and whether the scenario asserts that it is refused (a `scene` check stands alone).
  const sceneSpec = sceneOf(s, options.game);
  const refusalChecked = s.expect.some((e) => e.check === 'scene');
  const areaEffects = new Set<string>(((s.world?.effects ?? []) as Entity[]).filter((x) => x?.area !== undefined).map((x) => x.name)
    .concat(s.pack && options.game ? Object.values(options.game.byType.gameplay_effect ?? {}).filter((x) => x?.area !== undefined).map((x) => x.name) : []));
  checkAreaAndUnload(s, sceneSpec?.scene, areaEffects, [...(s.world?.abilities ?? []) as Entity[],
    ...(s.pack && options.game ? Object.values(options.game.byType.gameplay_ability ?? {}) as Entity[] : [])]);
  if (refusalChecked && !sceneSpec) throw new ScenarioError('scenario-invalid', `${s.id}: a scene check needs a scene`);
  // An inline world's curves are shared by all its controllers (§9.4.2), and so are a pack's
  // `curve` entities ("pack": a pack scenario reads the pack's curves).
  const packCurves = options.game && !s.world ? gameCurves(options.game) : [];
  const curves = s.world?.curves ?? sceneSpec?.curves ?? (packCurves.length ? packCurves : undefined);
  const group = new ControllerGroup({ ...(curves && { curves }), calculations });
  // Only a world that can hold a grant observes grants: its trace states carry them (README, "Run traces").
  const withGrants = s.pack && options.game ? packCanGrant(s, options.game) : worldAbilities(s).length > 0;
  // Scenario time never jumps (README, "World saves"): from a world restore or load at scenario time
  // t of a document whose `time` is T, the world's clock reads scenario time less `off` = t − T. The
  // driver advances the group to scenario time less `off`, and adds `off` to every time the runtime
  // stamps, when it is stamped.
  let off = 0;
  const recorder = trace ? traceRecorder(group, sceneSpec, withGrants, () => off) : undefined;
  // Every cue notification of the group (§12.4), as the runtime records it, on scenario time: the
  // `cues` checks read it. The GC is resolved to its id when observed.
  const cueLog: { gc: GameplayController; at: number; cue: string; type: CueEvent['type']; effect: string }[] = [];
  const traced = group.observer;
  group.observer = {
    created: (gc) => traced?.created(gc), effect: (gc, e) => traced?.effect(gc, e), ability: (gc, e) => traced?.ability(gc, e),
    cue: (gc, c) => {
      cueLog.push({ gc, at: c.at + off, cue: c.cue, type: c.type, effect: c.effect });
      traced?.cue?.(gc, c);
    },
  };
  const withCues = s.expect.some((e) => e.check === 'active_cues');
  const positions = new Map<string, Position>();
  let world: World | undefined;
  let gcs: Map<string, GameplayController>;
  /** The Seed of the configuration of each instance a world load creates, by id. */
  const createdSeeds = new Map<string, string>();
  const seedOf = new Map((s.world?.configurations ?? []).map((c) => [c.name, c.seed]));
  if (sceneSpec) {
    // The harness owns the instants: one evaluation at load (in createWorld, §18.3 step 4), one per
    // `evaluate` entry, none else. Load does not flush the group: the t = 0 timeline comes first.
    const ids = placementIds(sceneSpec.scene);
    // Each placement gets its configuration's Seed (README, "Random streams of several controllers
    // and of activations"); a pack scene's placements get none. So does an instance a load creates
    // from `controller` (README, "World saves").
    const sceneSeeds = new Map(((sceneSpec.scene.placements ?? []) as Entity[])
      .map((p) => [p.instanceId as string, seedOf.get(p.controller as string)] as const)
      .filter((x): x is readonly [string, string] => x[1] !== undefined));
    const open = () => createWorld(sceneSpec.game, undefined, {
      scene: sceneSpec.scene, group, seeds: (id) => sceneSeeds.get(id) ?? createdSeeds.get(id),
      // While the scene loads, its placements are the group's members in order; then the world's.
      onRegion: (r) => { recorder?.region(world ? world.controller(r.instance) : group.controllers[ids.indexOf(r.instance)]!, r.event, r.region); },
    });
    try {
      world = open();
    } catch (e) {
      if (refusalChecked && e instanceof SceneRefusedError)
        return { observations: s.expect.map(() => ({ loaded: false })), states: [], events: [] };
      throw e;
    }
    const w = world;
    gcs = new Map(w.instanceIds.map((id) => [id, w.controller(id)]));
  } else gcs = controllersFor(s, group, options.game, positions);
  const grantsOk = !sceneSpec && gcs.size === 1;
  if ((s.world?.grants?.length || s.timeline.some((e) => e.grant !== undefined)) && !grantsOk)
    throw new ScenarioError('scenario-invalid', `${s.id}: grants and grant entries need one controller and no scene`);
  if (s.world?.grants?.length) {
    // The configuration's grants, made at creation in listed order (§4.3 step 4, §4.6): part of the
    // state the controller is created with.
    const gc = gcs.get(ONLY)!;
    for (const g of s.world.grants)
      gc.grantAbility(g.abilityClass, { ...(g.level !== undefined && { level: g.level }), ...(g.inputId !== undefined && { inputId: g.inputId }) });
    recorder?.created(gc);
  }
  options.onControllers?.(gcs);
  // A world load may give an id another GC (§4.2): every GC ever seen keeps its id, and the
  // controllers are looked up by id, never held across a load.
  const idOf = new Map([...gcs].map(([id, gc]) => [gc, id]));
  /** Each identity's GCs, each from the event it started at with the offset then (`events`, `executions`). */
  const segments = new Map([...gcs].map(([id, gc]) => [id, [{ gc, from: 0, off: 0 }]]));
  /** The offset from each position of the group's event log on. */
  const logOffsets: { from: number; off: number }[] = [{ from: 0, off: 0 }];
  /**
   * The `rejected` events of failed area entries (README, "application"): the format records one on
   * the controller the entry names as target, where the runtime logs none (§17.3 rule 7). Each is
   * kept with the GC and the length of its event log at the call, so it is listed in place.
   */
  const callEvents: { gc: GameplayController; pos: number; at: number; effect: string }[] = [];
  /** Every event of an identity, across the GCs that held it, on scenario time. */
  const eventsOf = (id: string): { at: number; event: string; effect: string }[] => {
    const list = segments.get(id) ?? [];
    return list.flatMap((sg, k) => {
      const next = list.slice(k + 1).find((x) => x.gc === sg.gc);
      const end = next ? next.from : sg.gc.events.length;
      const extra = callEvents.filter((c) => c.gc === sg.gc && c.pos >= sg.from && c.pos <= end);
      const out: { at: number; event: string; effect: string }[] = [];
      for (let n = sg.from; n <= end; n++) {
        for (const c of extra) if (c.pos === n) out.push({ at: c.at, event: 'rejected', effect: c.effect });
        const x = sg.gc.events[n];
        if (n < end && x) out.push({ at: x.at + sg.off, event: x.event, effect: x.effect });
      }
      return out;
    });
  };
  const several = !sceneSpec && gcs.size > 1;
  const gcOf = (id: string | undefined): GameplayController => {
    const gc = gcs.get(id ?? ONLY);
    if (!gc) throw new ScenarioError('scenario-missing', `${s.id}: unknown controller ${JSON.stringify(id)}`);
    return gc;
  };
  const idIndex = new Map(s.timeline.flatMap((e, i) => (e.id ? [[e.id, i] as const] : [])));
  const indexOf = (id: string) => {
    const i = idIndex.get(id);
    if (i === undefined) throw new ScenarioError('scenario-invalid', `${s.id}: unknown timeline id ${JSON.stringify(id)}`);
    return i;
  };
  /** The handle of the controller's one grant of an ability. */
  const grantOf = (gc: GameplayController, ability: string): number => {
    const grants = gc.grantedAbilities().filter((g) => g.ability === ability);
    // A refused grant (§4.3) is not played as a Granted failure: the scenario needs what this
    // runtime refused, so the whole scenario carries the refusal's code and reason.
    const refused = grants.length === 0 ? gc.refusedGrants().find((r) => r.ability === ability) : undefined;
    if (refused) throw new UgasError(refused.code, `${s.id}: ability ${JSON.stringify(ability)} was refused when granted: ${refused.reason}`);
    if (grants.length === 0)
      throw new ScenarioError('scenario-missing', `${s.id}: the controller holds 0 grants of ${JSON.stringify(ability)}`);
    if (grants.length > 1)
      throw new UgasError('data-refused', `${s.id}: the controller holds ${grants.length} grants of ${JSON.stringify(ability)}`);
    return grants[0]!.handle;
  };

  /** The handle a `grant` entry's `GrantAbility` returned, by timeline position. */
  const grantHandles = new Map<number, AbilityHandle | null>();
  /** The grant an activation names with `handle` (README, "activate"), or undefined when there is none now. */
  const grantRef = (gc: GameplayController, ability: string, ref: GrantRef): AbilityHandle | undefined => {
    const grants = gc.grantedAbilities().filter((g) => g.ability === ability);
    if ('position' in ref) return grants[ref.position]?.handle;
    if ('grant' in ref) return grantHandles.get(indexOf(ref.grant)) ?? undefined;
    const holder = results.get(indexOf(ref.held_by))?.handle;
    return grants.filter((g) => holder != null && g.sourceEffect?.handle === holder)[ref.entry ?? 0]?.handle;
  };

  // Everything the scenario names, before anything is played.
  const worldEffects = s.world ? new Set((s.world.effects ?? []).map((e) => (e as { name?: unknown } | null)?.name)) : undefined;
  const written = inlineAbilities(s);
  /** With `world.abilities`, every ability the scenario names is one of them (README, "Ability activation"). */
  const knownAbility = (name: string) => {
    if (written && !written.some((a) => a?.name === name))
      throw new ScenarioError('scenario-missing', `${s.id}: no ability named ${JSON.stringify(name)}`);
  };
  for (const n of worldAbilities(s)) knownAbility(n);
  /** Abilities a `grant` entry grants: their grants come and go with the timeline, so none is looked up before the run. */
  const timelineGrants = new Set(s.timeline.flatMap((e) => (e.grant === undefined ? [] : [e.grant])));
  // The ids a world save written in the scenario lists: an instance that is no placement is a
  // controller id from its load on (README, "World saves").
  const writtenIds = new Set(sceneSpec ? s.timeline.flatMap((e) => [e.load, e.advance])
    .flatMap((d) => (Array.isArray((d as { instances?: unknown } | null | undefined)?.instances) ? (d as { instances: { instanceId?: unknown }[] }).instances : []))
    .flatMap((i) => (typeof i?.instanceId === 'string' ? [i.instanceId] : [])) : []);
  /** Before the run: an id the scenario may name, whose GC exists now or only once a load created it (then undefined). */
  const named = (id: string | undefined): GameplayController | undefined => (gcs.has(id ?? ONLY) || !writtenIds.has(id!) ? gcOf(id) : undefined);
  // A destroyed controller's id stays usable afterwards, but not by a move or a trigger (README,
  // "Destroying a controller"), until a world restore or load gives it a GC again; a destruction
  // needs several controllers or a scene.
  const destroyedAt = new Map<string, number[]>();
  for (const e of s.timeline) {
    if (e.destroy === undefined) continue;
    named(e.destroy);
    if (gcs.size < 2 && !sceneSpec)
      throw new ScenarioError('scenario-invalid', `${s.id}: a destroy entry needs several controllers or a scene`);
    destroyedAt.set(e.destroy, [...(destroyedAt.get(e.destroy) ?? []), e.at]);
  }
  const worldLoads = sceneSpec ? s.timeline.filter((e) => e.restore !== undefined || e.load !== undefined).map((e) => e.at) : [];
  const gone = (id: string | undefined, at: number) => (destroyedAt.get(id ?? ONLY) ?? []).some((d) =>
    (at > d || sameInstant(at, d)) && !worldLoads.some((l) => (l > d || sameInstant(l, d)) && l < at && !sameInstant(l, at)));
  // An unload destroys every placement's instance (README, "Unloading a scene").
  // An unload of a scene that is not loaded does nothing; one that is destroys the instances of
  // its placements, not an id a loaded document lists with `controller` (§14.6 rule 2).
  const walk = sceneSpec ? unloadWalk(s, sceneSpec.scene) : [];
  const realUnloads = new Set(walk.filter((w) => w.e.unload !== undefined && !w.unloaded).map((w) => w.i));
  for (const w of walk) if (realUnloads.has(w.i))
    for (const id of w.placed) destroyedAt.set(id, [...(destroyedAt.get(id) ?? []), w.e.at]);
  for (const e of s.timeline) {
    if (e.destroy !== undefined || e.unload !== undefined) continue;
    if ((e.move !== undefined && gone(e.move, e.at)) || (e.trigger !== undefined && gone(e.controller, e.at)))
      throw new ScenarioError('scenario-invalid', `${s.id}: a move or a trigger names a destroyed controller`);
    for (const id of [e.controller, e.target, e.source]) if (id !== undefined) named(id);
    if (e.trigger !== undefined) {
      named(e.controller);
      continue;
    }
    if (e.ungrant !== undefined) {
      knownAbility(e.ungrant);
      if (!grantsOk) throw new ScenarioError('scenario-invalid', `${s.id}: an ungrant entry needs one controller and no scene`);
      const ref = e.handle as Record<string, unknown> | undefined;
      if (typeof ref?.held_by !== 'string' || s.timeline[indexOf(ref.held_by)]!.apply === undefined)
        throw new ScenarioError('scenario-invalid', `${s.id}: an ungrant entry needs a handle held_by an apply entry`);
      continue;
    }
    if (e.move !== undefined) {
      if (named(e.move)?.anchor === undefined && gcs.has(e.move))
        throw new ScenarioError('scenario-invalid', `${s.id}: move names ${JSON.stringify(e.move)}, which has no position`);
    } else if (e.evaluate !== undefined) {
      if (!world) throw new ScenarioError('scenario-invalid', `${s.id}: an evaluate entry needs a scene`);
    } else if (e.activate !== undefined) named(e.controller); else if (!isCall(e)) named(e.target);
    if (e.apply !== undefined && worldEffects && !worldEffects.has(e.apply))
      throw new ScenarioError('scenario-missing', `${s.id}: no effect named ${JSON.stringify(e.apply)}`);
    if (e.activate !== undefined) knownAbility(e.activate);
    // An inline world's grants come and go with its effects: activating by name with no grant now is
    // a rejected attempt (Granted, §8.3), not a scenario error.
    // So do the grants of a `grant` entry: the activation is played against the grants of its instant.
    if (e.activate !== undefined && e.handle === undefined && !written && !timelineGrants.has(e.activate)) {
      const gc = named(e.controller);
      if (gc && gc.grantedAbilities().filter((g) => g.ability === e.activate).length <= 1) grantOf(gc, e.activate);
    }
    if (e.handle !== undefined) {
      const ref = e.handle as Record<string, unknown>;
      if (typeof ref.held_by === 'string' && s.timeline[indexOf(ref.held_by)]!.apply === undefined)
        throw new ScenarioError('scenario-invalid', `${s.id}: handle held_by ${JSON.stringify(ref.held_by)} is not an apply entry`);
      if (typeof ref.grant === 'string' && s.timeline[indexOf(ref.grant)]!.grant === undefined)
        throw new ScenarioError('scenario-invalid', `${s.id}: handle grant ${JSON.stringify(ref.grant)} is not a grant entry`);
    }
    if (e.ungrant_at !== undefined && (e.grant === undefined || e.ungrant_at < e.at))
      throw new ScenarioError('scenario-invalid', `${s.id}: ungrant_at needs a grant entry and cannot be before it`);
  }
  // Saves, restores and loads (README, "Saves and restores", "World saves"): a restore of an earlier
  // save, a load with an id. With one controller, its snapshot. In a scene scenario, world saves
  // only: a `save` without `controller`, a `load` or an `advance` of a world save. With several
  // controllers and no scene, a snapshot of one controller (`save` with `controller`) and its
  // restore, and no `load` or `advance`.
  const saveAt = new Map<string, number>();
  const loadIds = new Set<string>();
  /** The `as` of each advance entry. */
  const advanceIds = new Set<string>();
  const invalid = (why: string): never => { throw new ScenarioError('scenario-invalid', `${s.id}: ${why}`); };
  for (const e of s.timeline) {
    if (!isCall(e)) continue;
    if (e.save !== undefined) {
      if (sceneSpec && e.controller !== undefined) invalid('in a scene scenario a save is a world save: it names no controller');
      if (several && e.controller === undefined) invalid('with several controllers and no scene, a save names the controller it captures');
      if (!sceneSpec && !several && e.controller !== undefined) invalid('a save names a controller only with several controllers and no scene');
      if (e.controller !== undefined) gcOf(e.controller);
    }
    if (several && (e.load !== undefined || e.advance !== undefined))
      invalid('with several controllers and no scene there is no world save: no load and no advance');
    for (const d of [e.load, e.advance])
      if (sceneSpec && d !== undefined && typeof d !== 'string' && !Array.isArray((d as { instances?: unknown } | null)?.instances))
        invalid('a load or an advance in a scene scenario takes a world save, a document with Instances');
    if (e.advance !== undefined) {
      if (typeof e.as !== 'string' || typeof e.by !== 'number' || saveAt.has(e.as))
        throw new ScenarioError('scenario-invalid', `${s.id}: an advance needs a number by and a new name as`);
      if (typeof e.advance === 'string' && !saveAt.has(e.advance))
        throw new ScenarioError('scenario-invalid', `${s.id}: advances ${JSON.stringify(e.advance)}, which no earlier entry saves or advances`);
      // A later restore, advance or saved check names it as a save (README, "An advance names a document").
      saveAt.set(e.as, e.at);
      advanceIds.add(e.as);
    } else if (e.load !== undefined) {
      if (e.id === undefined) throw new ScenarioError('scenario-invalid', `${s.id}: a load needs an id`);
      loadIds.add(e.id);
    } else if (e.save !== undefined) saveAt.set(e.save, e.at);
    else if (!saveAt.has(e.restore!))
      throw new ScenarioError('scenario-invalid', `${s.id}: restores ${JSON.stringify(e.restore)}, which no earlier entry saves`);
  }
  for (const e of s.expect) {
    if (e.check === 'scene') continue;
    if (e.check === 'saved') {
      if (!saveAt.has(e.save)) throw new ScenarioError('scenario-invalid', `${s.id}: no save named ${JSON.stringify(e.save)}`);
      continue;
    }
    if (e.check === 'advance' || e.check === 'missed') {
      if (!advanceIds.has(e.as)) throw new ScenarioError('scenario-invalid', `${s.id}: no advance named ${JSON.stringify(e.as)}`);
      continue;
    }
    if (e.check === 'load') {
      if (!loadIds.has(e.id)) throw new ScenarioError('scenario-invalid', `${s.id}: no load named ${JSON.stringify(e.id)}`);
      continue;
    }
    if (e.check === 'application' || e.check === 'activation') {
      indexOf(e.id);
      // Each target of a `made` check is a known controller (README, "An area application").
      for (const t of (e as { targets?: { controller?: string }[] }).targets ?? []) named(t.controller);
      continue;
    }
    if (e.check === 'ungrant') {
      if (s.timeline[indexOf(e.id)]!.ungrant === undefined)
        throw new ScenarioError('scenario-invalid', `${s.id}: ungrant check ${JSON.stringify(e.id)} names no ungrant entry`);
      continue;
    }
    if (e.check === 'grants') {
      if (!grantsOk) throw new ScenarioError('scenario-invalid', `${s.id}: a grants check needs one controller and no scene`);
      if (e.before !== undefined) indexOf(e.before);
      if (e.after !== undefined) indexOf(e.after);
      continue;
    }
    const gc = named(e.controller);
    if (e.check === 'state' || e.check === 'active_cues') {
      if (e.check === 'state') {
        const ht: unknown = e.has_tags;
        if (ht !== undefined && !(Array.isArray(ht) && ht.length > 0 && ht.every((t) => typeof t === 'string') && new Set(ht).size === ht.length))
          throw new ScenarioError('scenario-invalid', `${s.id}: a state check's has_tags must be a non-empty list of distinct tags, got ${JSON.stringify(ht)}`);
      }
      if (e.before !== undefined) indexOf(e.before);
      if (e.after !== undefined) indexOf(e.after);
      if (e.check === 'state') for (const n of [...Object.keys(e.current ?? {}), ...Object.keys(e.base ?? {})])
        if (gc && !gc.attributeNames.includes(n))
          throw new ScenarioError('scenario-missing', `${s.id}: controller ${JSON.stringify(e.controller ?? ONLY)} has no attribute ${JSON.stringify(n)}`);
    }
    if (e.check === 'affordable' && e.level !== undefined && !(Number.isInteger(e.level) && e.level >= 1))
      throw new ScenarioError('scenario-invalid', `${s.id}: an affordable check's level must be an integer of at least 1, got ${JSON.stringify(e.level)}`);
    if (e.check === 'affordable' && worldEffects && !worldEffects.has(e.cost))
      throw new ScenarioError('scenario-missing', `${s.id}: no effect named ${JSON.stringify(e.cost)}`);
    if (e.check === 'active') {
      knownAbility(e.ability);
      if (!written && gc && !timelineGrants.has(e.ability)) grantOf(gc, e.ability);
    }
  }

  const times = [0, s.duration, ...s.timeline.flatMap((e) => [e.at, ...(e.remove_at === undefined ? [] : [e.remove_at]),
    ...(e.cancel_at === undefined ? [] : [e.cancel_at]), ...(e.ungrant_at === undefined ? [] : [e.ungrant_at])])];
  for (const e of s.expect)
    if ((e.check === 'state' || e.check === 'affordable' || e.check === 'active' || e.check === 'grants' || e.check === 'active_cues') && e.at !== undefined) times.push(e.at);
  const instants = [...new Set(times)].sort((a, b) => a - b).filter((t, i, a) => i === 0 || !sameInstant(t, a[i - 1]!));

  /** A snapshot of every controller at one moment, by id. */
  type Moment = Map<string, ControllerState>;
  const snapAll = (): Moment => new Map([...gcs].map(([id, gc]) => [id, controllerState(gc, withGrants, withCues)]));
  const frames: Frame[] = [];
  const frame = (at: number, moment: Moment) => {
    const last = frames[frames.length - 1];
    if (last && sameInstant(last.at, at)) frames.pop();
    frames.push({ at, controllers: Object.fromEntries(moment) });
  };
  const before = new Map<number, Moment>();
  const after = new Map<number, Moment>();
  const atState = new Map<number, Moment>();
  const affordable = new Map<number, boolean>();
  // Each effect entry's result: an area application (§17.3) is `applied` with its targets when made,
  // `rejected` with none when not; any other application is its own result, with no targets.
  const results = new Map<number, ApplyResult & { targets?: readonly AreaTarget[] }>();
  const activations = new Map<number, ActivationResult>();
  const active = new Map<number, boolean>();
  /** What each `ungrant` entry's `RemoveAbility` returned, by timeline position. */
  const ungrants = new Map<number, boolean>();
  /** The grant an activation entry attempted, when it named one. */
  const activationGrant = new Map<number, AbilityHandle | undefined>();
  const wantBefore = new Set<number>();
  const wantAfter = new Set<number>();
  for (const e of s.expect) if (e.check === 'state' || e.check === 'grants' || e.check === 'active_cues') {
    if (e.before !== undefined) wantBefore.add(indexOf(e.before));
    if (e.after !== undefined) wantAfter.add(indexOf(e.after));
  }
  // A snapshot as JSON text, so that a restore reads the document alone and shares nothing with the
  // controller it was captured from. The handles a timeline entry was given stay in `results`.
  const saved = new Map<string, string>();
  /** Which saves (and advances) are world saves: the rest are snapshots of one controller. */
  const worldSaves = new Set<string>();
  /** `load`: the outcome of each `load` entry, by id. */
  const loads = new Map<string, { outcome: 'loaded' | 'refused'; reason?: SaveRefusalReason }>();
  /**
   * `advance` and `missed`: each advance by `as`. `written`: the document descends from one written in
   * the scenario, so its records were applied by no timeline entry. `issues`: the advanced document's
   * `lastGrantHandle` is above its source's.
   */
  const advances = new Map<string, { outcome: 'advanced' | 'refused'; reason?: SaveRefusalReason; written: boolean;
    issues?: boolean; missed?: MissedExecutions[]; expirations?: MissedExpiration[] }>();
  const snapshotOptions = (): { ownerActorId: string; attributeSets: AttributeSetLayout[] } =>
    ({ ownerActorId: SNAPSHOT_OWNER, attributeSets: snapshotSets(s, options.game, gcOf(ONLY).attributeNames) });
  /** The options of a snapshot of controller `id` among several (README, "World saves"): its id as identity, each other's for `instigatorGC`. */
  const controllerSnapshotOptions = (id: string) => ({
    ownerActorId: id, attributeSets: snapshotSets(s, options.game, gcOf(id).attributeNames, id),
    actorId: (gc: GameplayController) => idOf.get(gc), actor: (other: string) => gcs.get(other),
  });
  /** The next time an event is due on any controller, on scenario time. */
  const nextDue = (): number => {
    let d = Infinity;
    for (const gc of gcs.values()) d = Math.min(d, gc.nextDue ?? Infinity);
    return d + off;
  };
  /** The scene's game with the scene in it by name, for `advanceWorldSave` (§14.5 checks the save as a load of its scene). */
  const advanceGame = (): Game => {
    const g = sceneSpec!.game;
    return { ...g, byType: { ...g.byType, scene: { ...g.byType.scene, [sceneSpec!.scene.name as string]: sceneSpec!.scene } } };
  };
  /**
   * A world restore or load (§14.6) of a document in the format's form, at scenario time `t`: an
   * instance it creates gets the Seed of its configuration; the offset becomes t − Time; every id
   * names the GC the world now has for it, and an id the document does not list names none.
   */
  const loadWorld = (doc: unknown, t: number, expectedTime?: number) => {
    for (const i of ((doc as { instances?: unknown } | null)?.instances ?? []) as Entity[]) {
      const seed = typeof i?.controller === 'string' ? seedOf.get(i.controller) : undefined;
      if (typeof i?.instanceId === 'string' && seed !== undefined) createdSeeds.set(i.instanceId, seed);
    }
    // After an unload this is an ordinary world load into the same world: it brings the scene back
    // inside the call (§18.3, §14.6 rule 5).
    world!.load(worldDocument(sceneSpec!, doc, 'in'), expectedTime === undefined ? undefined : { expectedTime });
    off = t - (doc as WorldSave).time;
    logOffsets.push({ from: group.events.length, off });
    const w = world!;
    gcs = new Map(w.instanceIds.map((id) => [id, w.controller(id)]));
    for (const [id, gc] of gcs) {
      idOf.set(gc, id);
      segments.set(id, [...(segments.get(id) ?? []), { gc, from: gc.events.length, off }]);
    }
    recorder?.replaced([...gcs.values()], (gc) => w.regionsOf(idOf.get(gc)!));
  };

  /**
   * A save, restore, load or advance in a scene scenario (world saves) or with several controllers
   * and no scene (a snapshot of one controller), README "World saves". Its event has no
   * `controller` when it is of the world.
   */
  const worldCall = (e: CoreScenario['timeline'][number], i: number, t: number) => {
    if (e.save !== undefined && e.controller !== undefined) {
      const gc = gcOf(e.controller);
      saved.set(e.save, JSON.stringify(captureController(gc, controllerSnapshotOptions(e.controller))));
      recorder?.call(gc, t, 'saved', e.save, i);
    } else if (e.save !== undefined) {
      saved.set(e.save, JSON.stringify(worldDocument(sceneSpec!, world!.save(), 'out')));
      worldSaves.add(e.save);
      recorder?.call(undefined, t, 'saved', e.save, i);
    } else if (e.restore !== undefined) {
      const text = saved.get(e.restore);
      if (text === undefined) throw new ScenarioError('scenario-invalid', `${s.id}: restores ${JSON.stringify(e.restore)}, which a refused advance named`);
      const doc = JSON.parse(text) as Json;
      if (worldSaves.has(e.restore)) {
        loadWorld(doc, t);
        recorder?.call(undefined, t, 'restored', e.restore, i);
      } else {
        // One controller's snapshot replaces that controller's state in place (§14.4).
        const owner = (doc as { ownerActorId: string }).ownerActorId;
        const gc = gcOf(owner);
        restoreController(gc, doc, controllerSnapshotOptions(owner));
        recorder?.call(gc, t, 'restored', e.restore, i);
      }
    } else if (e.load !== undefined) {
      try {
        loadWorld(e.load, t, e.expected_time);
        loads.set(e.id!, { outcome: 'loaded' });
        recorder?.loaded(undefined, t, e.id!, i);
      } catch (err) {
        if (!(err instanceof InvalidSavedStateError)) throw err;
        loads.set(e.id!, { outcome: 'refused', reason: err.reason });
        recorder?.loaded(undefined, t, e.id!, i, err.reason);
      }
    } else {
      // §14.5 on the world save as one document; the world and the source are not touched.
      const isNamed = typeof e.advance === 'string';
      const source = isNamed ? JSON.parse(saved.get(e.advance as string)!) as WorldSave : e.advance as unknown as WorldSave;
      const written = !isNamed || advances.get(e.advance as string)?.written === true;
      try {
        const r = advanceWorldSave(advanceGame(), worldDocument(sceneSpec!, source, 'in'), e.by!, {
          calculations, ...(e.timestamp !== undefined && { captureTimestamp: e.timestamp }),
        });
        const out = worldDocument(sceneSpec!, r.save, 'out') as WorldSave;
        saved.set(e.as!, JSON.stringify(out));
        worldSaves.add(e.as!);
        const before = new Map(source.instances.map((x) => [x.instanceId, lastGrantHandle(x.snapshot)]));
        const issues = out.instances.some((x) => lastGrantHandle(x.snapshot) > (before.get(x.instanceId) ?? 0));
        advances.set(e.as!, { outcome: 'advanced', written, issues, missed: r.missed, expirations: r.expirations });
        recorder?.advanced(undefined, t, e.as!, i);
      } catch (err) {
        if (err instanceof InvalidSavedStateError) {
          advances.set(e.as!, { outcome: 'refused', reason: err.reason, written });
          recorder?.advanced(undefined, t, e.as!, i, true, err.reason);
        } else if (e.by! < 0) {
          advances.set(e.as!, { outcome: 'refused', written });
          recorder?.advanced(undefined, t, e.as!, i, true);
        } else throw err;
      }
    }
  };

  let now = 0;
  for (const [k, t] of instants.entries()) {
    // The host rule on one clock: every controller up to the instant, the calls, then the events due
    // at it. A trace also stops at each due instant before `t`, whatever the step.
    for (;;) {
      let stop = t;
      let due = false;
      if (Number.isFinite(step) && now + step < t && !sameInstant(now + step, t)) stop = now + step;
      if (trace) {
        const d = nextDue();
        if (d > now && d < t && !sameInstant(d, t) && (d < stop || sameInstant(d, stop))) {
          stop = d;
          due = true;
        }
      }
      if (stop === t) break;
      group.advanceUntil(stop - off);
      group.flush();
      now = stop;
      if (due) frame(stop, snapAll());
    }
    group.advanceUntil(t - off);
    now = t;
    // §9.3 and §10.7 rule 8 within one instant: applications and activations in file order, then
    // explicit removals and cancellations, then (flush) due waits, executions and expiries.
    s.timeline.forEach((e, i) => {
      if (!sameInstant(e.at, t) || isCall(e)) return;
      if (wantBefore.has(i)) before.set(i, snapAll());
      const mark = recorder?.events.length ?? 0;
      if (e.move !== undefined) {
        // Sets the anchor; nothing else happens until the next evaluation.
        const to: Position = [e.to![0], e.to![1], e.to![2]];
        if (world) world.setAnchorPose(e.move, to, [0, 0, 0, 1]); else positions.set(e.move, to);
        recorder?.moved(gcOf(e.move), t, i);
        if (wantAfter.has(i)) after.set(i, snapAll());
        return;
      }
      if (e.destroy !== undefined) {
        // The title's destruction, from outside any operation: carried out at once (§4.3). A second
        // one of the same controller does nothing and has no event.
        const gc = gcOf(e.destroy);
        if (!gc.destroyed) {
          if (world) world.destroy(e.destroy); else gc.destroy();
          recorder?.markAll(i, mark);
          recorder?.destroyed(gc, t, i);
        }
        if (wantAfter.has(i)) after.set(i, snapAll());
        return;
      }
      if (e.unload !== undefined) {
        // The title's unload, from outside any operation: carried out at once, inside the call
        // (§18.3). Each instance it destroyed has its `destroyed` event, in creation order, then the
        // world has its `unloaded` event.
        // The trace follows the runtime's order (§18.3): each placement's cleanup and its `destroyed`
        // event, in creation order, then the exits of the controllers that stay, then `unloaded`.
        // A destroyed instance leaves the world at its step 5, which tells the world's listeners.
        const alive = [...gcs.values()].filter((gc) => !gc.destroyed);
        const told = new Set<GameplayController>();
        const off = world!.subscribe(() => {
          for (const gc of alive) if (gc.destroyed && !told.has(gc)) { told.add(gc); recorder?.destroyed(gc, t, i); }
        });
        try { world!.unload(); } finally { off(); }
        recorder?.markAll(i, mark);
        // An unload of a scene that is not loaded has no event, `unloaded` included (§18.3).
        if (realUnloads.has(i)) recorder?.unloaded(t, i);
        if (wantAfter.has(i)) after.set(i, snapAll());
        return;
      }
      if (e.evaluate !== undefined) {
        world!.evaluateRegions();
        recorder?.markAll(i, mark);
        if (wantAfter.has(i)) after.set(i, snapAll());
        return;
      }
      if (e.grant !== undefined) {
        // Title code's GrantAbility (§4.5): the handle is kept for `ungrant_at`, across a restore too.
        const gc = gcOf(e.target);
        const handle = gc.grantAbility(e.grant, { ...(e.level !== undefined && { level: e.level }), ...(e.input !== undefined && { inputId: e.input }) });
        grantHandles.set(i, handle);
        recorder?.granted(gc, t, e.grant, i);
        if (wantAfter.has(i)) after.set(i, snapAll());
        return;
      }
      if (e.trigger !== undefined) {
        // The Action triggers (§11.9 rule 4): every grant bound to it, in grant order, each attempted
        // whether or not an earlier one activated. Each attempt's events are the trigger's.
        const gc = gcOf(e.controller);
        for (const g of gc.grantedAbilities()) {
          if (g.inputId !== e.trigger) continue;
          const from = recorder?.events.length ?? 0;
          gc.tryActivateAbility(g.handle);
          recorder?.markTimeline(i, from, 'ability');
        }
        if (wantAfter.has(i)) after.set(i, snapAll());
        return;
      }
      if (e.ungrant !== undefined) {
        // RemoveAbility on a grant an instance holds (§4.5); false and no event when nothing changed.
        const gc = gcOf(e.controller);
        const h = grantRef(gc, e.ungrant, e.handle!);
        const removed = gc.removeAbility(h ?? (0 as AbilityHandle));
        ungrants.set(i, removed);
        if (removed) recorder?.ungranted(gc, t, e.ungrant);
        if (wantAfter.has(i)) after.set(i, snapAll());
        return;
      }
      if (e.activate !== undefined) {
        const gc = gcOf(e.controller);
        const on = e.target === undefined ? undefined : gcOf(e.target);
        // A `seed` is the attempt's PredictionKey (Seed, Sub 0): its activation stream is that
        // stream (§13.8.1), given the way a prediction client gives it. Without one, none is given.
        const keyed = e.seed === undefined ? {} : { stream: new DeterministicRng(e.seed, 0) };
        if (e.seed !== undefined && e.handle === undefined && gc.grantedAbilities().filter((g) => g.ability === e.activate).length !== 1)
          throw new ScenarioError('scenario-invalid', `${s.id}: an activate entry with a seed names one grant (with handle, or the ability held once)`);
        if (e.handle !== undefined) {
          const h = grantRef(gc, e.activate, e.handle);
          activationGrant.set(i, h);
          // No such grant now: the Granted check fails, with the invalid handle.
          activations.set(i, gc.tryActivateAbility(h ?? (0 as AbilityHandle), on, keyed));
        } else if (gc.grantedAbilities().filter((g) => g.ability === e.activate).length !== 1) {
          // Two grants of the ability, or none: TryActivateAbilityByName, in grant order (§8.3).
          activations.set(i, gc.tryActivateAbilityByName(e.activate, on));
        } else {
          const h = grantOf(gc, e.activate);
          activationGrant.set(i, h);
          activations.set(i, gc.tryActivateAbility(h, on, keyed));
        }
      } else {
        const target = gcOf(e.target);
        const pos = target.events.length;
        const applied = target.applyAny(e.apply!, { source: e.source === undefined ? target : gcOf(e.source),
          ...(e.level !== undefined && { level: e.level }), ...(e.origin !== undefined && { worldOrigin: e.origin }) });
        results.set(i, !('area' in applied) ? applied.one
          : applied.area.made ? { outcome: 'applied', handle: null, targets: applied.area.targets }
          : { outcome: 'rejected', handle: null, targets: [] });
        const r = results.get(i)!;
        if (r.targets !== undefined && r.outcome === 'rejected') callEvents.push({ gc: target, pos, at: t, effect: e.apply! });
      }
      // A failed entry is one `rejected` step of the run (README, "Run traces"), whatever the reason:
      // written here when the runtime logged none (a destroyed controller, no grant of the ability).
      if (e.activate !== undefined) {
        if (!activations.get(i)!.activated) recorder?.rejected(gcOf(e.controller), t, mark, { ability: e.activate });
      } else if (results.get(i)!.outcome === 'rejected') recorder?.rejected(gcOf(e.target), t, mark, { effect: e.apply! });
      if (e.apply !== undefined && results.get(i)!.targets !== undefined)
        recorder?.markArea(i, mark, e.apply, results.get(i)!.targets!.filter((x) => x.result?.replaced !== undefined || x.result?.removed !== undefined).map((x) => x.target));
      // A ReplaceOldest application and the removal it makes are one operation (§9.6): the removal,
      // and under RunInSequence the successor's start, carry the entry's index (README, "Run traces").
      // So do the removals a removeEffectsWithTags application makes, with their cues (§9.1).
      else if (e.apply !== undefined && (results.get(i)!.replaced !== undefined || results.get(i)!.removed !== undefined)) recorder?.markAll(i, mark);
      else recorder?.markTimeline(i, mark, e.activate !== undefined ? 'ability' : 'effect');
      if (wantAfter.has(i)) after.set(i, snapAll());
    });
    s.timeline.forEach((e, i) => {
      const handle = results.get(i)?.handle;
      if (e.remove_at !== undefined && sameInstant(e.remove_at, t) && handle != null) gcOf(e.target).removeEffect(handle);
      // Cancelling the grant cancels this entry's attempt; nothing happens if it was rejected or has ended.
      if (e.cancel_at !== undefined && sameInstant(e.cancel_at, t) && activations.get(i)?.activated) {
        const gc = gcOf(e.controller);
        const h = activationGrant.has(i) ? activationGrant.get(i) : undefined;
        if (h === undefined)
          throw new ScenarioError('scenario-invalid', `${s.id}: cancel_at on an activation by name of an ability held twice`);
        gc.cancelAbility(h);
      }
      // RemoveAbility on the handle GrantAbility returned; nothing happens if the grant is gone.
      const granted = grantHandles.get(i);
      if (e.ungrant_at !== undefined && sameInstant(e.ungrant_at, t) && granted != null) {
        const gc = gcOf(e.target);
        if (gc.removeAbility(granted)) recorder?.ungranted(gc, t, e.grant!);
      }
    });
    group.flush();
    // Saves, restores and loads close their instant, after its expiries, in file order (README,
    // "Saves and restores"). A restore or a load replaces the controller's state from the document
    // alone: nothing is applied or executed, and the controller's clock and event log go on. A
    // refused load changes nothing (§14.4.1).
    s.timeline.forEach((e, i) => {
      if (!sameInstant(e.at, t) || !isCall(e)) return;
      if (wantBefore.has(i)) before.set(i, snapAll());
      if (sceneSpec || several) {
        worldCall(e, i, t);
        if (wantAfter.has(i)) after.set(i, snapAll());
        return;
      }
      const gc = gcOf(ONLY);
      if (e.load !== undefined) {
        try {
          restoreController(gc, JSON.parse(JSON.stringify(e.load)), snapshotOptions());
          loads.set(e.id!, { outcome: 'loaded' });
          recorder?.loaded(gc, t, e.id!, i);
        } catch (err) {
          if (!(err instanceof InvalidSavedStateError)) throw err;
          loads.set(e.id!, { outcome: 'refused', reason: err.reason });
          recorder?.loaded(gc, t, e.id!, i, err.reason);
        }
      } else if (e.advance !== undefined) {
        // §14.5 on the named or written document; the controller and the source are not touched.
        const named = typeof e.advance === 'string';
        const source = named ? JSON.parse(saved.get(e.advance as string)!) as GCSnapshot : JSON.parse(JSON.stringify(e.advance)) as GCSnapshot;
        const written = !named || advances.get(e.advance as string)?.written === true;
        try {
          const r = advanceSnapshot(gc, source, e.by!, { ...(s.pack && options.game && { game: options.game }), ...(e.timestamp !== undefined && { captureTimestamp: e.timestamp }) });
          saved.set(e.as!, JSON.stringify(r.snapshot));
          advances.set(e.as!, { outcome: 'advanced', written, issues: lastGrantHandle(r.snapshot) > lastGrantHandle(source), missed: r.missed, expirations: r.expirations });
          recorder?.advanced(gc, t, e.as!, i);
        } catch (err) {
          // A negative `by` is refused with no reason; a document the load check refuses, with its reason.
          if (err instanceof InvalidSavedStateError) {
            advances.set(e.as!, { outcome: 'refused', reason: err.reason, written });
            recorder?.advanced(gc, t, e.as!, i, true, err.reason);
          } else if (e.by! < 0) {
            advances.set(e.as!, { outcome: 'refused', written });
            recorder?.advanced(gc, t, e.as!, i, true);
          } else throw err;
        }
      } else if (e.save !== undefined) {
        saved.set(e.save, JSON.stringify(captureController(gc, snapshotOptions())));
        recorder?.call(gc, t, 'saved', e.save, i);
      } else {
        const doc = saved.get(e.restore!);
        if (doc === undefined) throw new ScenarioError('scenario-invalid', `${s.id}: restores ${JSON.stringify(e.restore)}, which a refused advance named`);
        restoreController(gc, JSON.parse(doc) as GCSnapshot, snapshotOptions());
        recorder?.call(gc, t, 'restored', e.restore!, i);
      }
      if (wantAfter.has(i)) after.set(i, snapAll());
    });
    const moment = snapAll();
    atState.set(k, moment);
    frame(t, moment);
    s.expect.forEach((e, j) => {
      if (e.check === 'affordable' && sameInstant(e.at, t)) affordable.set(j, gcOf(e.controller).canAfford(e.cost, e.level));
      if (e.check === 'active' && sameInstant(e.at, t)) {
        const gc = gcOf(e.controller);
        // False when the controller holds no grant of the ability (README, "active").
        const none = (written || timelineGrants.has(e.ability)) && !gc.grantedAbilities().some((g) => g.ability === e.ability);
        active.set(j, none ? false : gc.isAbilityActive(grantOf(gc, e.ability)));
      }
    });
  }

  const stateAt = (t: number): Moment => {
    const k = instants.findIndex((x) => sameInstant(x, t));
    return atState.get(k)!;
  };
  const pick = <V>(names: Record<string, unknown>, read: (n: string) => V) =>
    Object.fromEntries(Object.keys(names).map((n) => [n, read(n)]));

  /**
   * The timeline position of the application that created the instance of this handle: the entry
   * that started or queued it, for a merge the one that started it (README, "grants"); undefined
   * for an instance no entry applied (a region's), whose grants a trace lists with `held_by: null`.
   */
  const holderOf = (handle: number, owner?: string): number | undefined => {
    for (const [i, r] of [...results].sort(([a], [b]) => a - b))
      if (r.handle === handle && r.outcome !== 'merged' && r.outcome !== 'refreshed' && (owner === undefined || s.timeline[i]!.target === owner)) return i;
    return undefined;
  };

  const observations = s.expect.map((e, j): CoreObservation => {
    switch (e.check) {
      case 'state': {
        const moment = e.at !== undefined ? stateAt(e.at)
          : e.after !== undefined ? after.get(indexOf(e.after)) : before.get(indexOf(e.before!));
        const snap = moment?.get(e.controller ?? ONLY);
        if (!snap) throw new Error(`${s.id}: expect[${j}] names a moment that was never reached`);
        const allTags = new Map<string, number>();
        for (const [tag, n] of Object.entries(snap.tags)) for (const t of tagAndParents(tag)) allTags.set(t, (allTags.get(t) ?? 0) + n);
        const o: CoreObservation = {};
        if (e.current) o.current = pick(e.current, (n) => snap.current[n]!);
        if (e.base) o.base = pick(e.base, (n) => snap.base[n]!);
        if (e.tags) o.tags = pick(e.tags, (n) => (Object.hasOwn(snap.tags, n) ? snap.tags[n]! : 0));
        if (e.all_tags) o.all_tags = pick(e.all_tags, (n) => allTags.get(n) ?? 0);
        if (e.has_tags) o.all_tags = { ...o.all_tags, ...Object.fromEntries(e.has_tags.map((n) => [n, allTags.get(n) ?? 0])) };
        return o;
      }
      case 'grants': {
        const moment = e.at !== undefined ? stateAt(e.at)
          : e.after !== undefined ? after.get(indexOf(e.after)) : before.get(indexOf(e.before!));
        const snap = moment?.get(e.controller ?? ONLY);
        if (!snap) throw new Error(`${s.id}: expect[${j}] names a moment that was never reached`);
        // A grant held by an instance no entry applied (a startup effect's, a region's) is listed with
        // `held_by: null` (README, "grants").
        return { grants: snap.grants!.map((g) => listedGrant(g, (h): string | null => {
          const p = holderOf(h);
          if (p === undefined) return null;
          const id = s.timeline[p]!.id;
          if (id === undefined) throw new ScenarioError('scenario-invalid', `${s.id}: timeline[${p}] holds a grant a grants check lists, and has no id`);
          return id;
        })) };
      }
      case 'executions': {
        // By identity, on scenario time: every GC that held the id (README, "World saves").
        gcOf(e.controller);
        const until = e.until ?? Infinity;
        return { count: eventsOf(e.controller ?? ONLY).filter((x) => x.event === 'executed' && x.effect === e.effect &&
          (x.at <= until || sameInstant(x.at, until))).length };
      }
      case 'application': {
        const r = results.get(indexOf(e.id));
        if (!r) throw new Error(`${s.id}: timeline entry ${JSON.stringify(e.id)} was never applied`);
        // An area application (§17.3) made (kept as `applied` above): `made`, with
        // each target's controller and outcome in order. A failed one is `rejected` with no targets.
        // An ordinary application or a target's own is never `area`.
        if (r.targets === undefined || r.outcome === 'rejected') return { outcome: r.outcome as Exclude<typeof r.outcome, 'area'> };
        return { outcome: 'made', targets: r.targets.map((x) => {
          // A target shown as another controller's prediction overlay (§13.8.4) has no outcome of
          // its own; the format has no prediction, so a scenario cannot reach one.
          if (!x.result) throw new Error(`${s.id}: timeline entry ${JSON.stringify(e.id)} has a target shown as a prediction overlay`);
          return { controller: idOf.get(x.target)!, outcome: x.result.outcome as Exclude<typeof x.result.outcome, 'area'> };
        }) };
      }
      case 'events':
        gcOf(e.controller);
        return { sequence: eventsOf(e.controller ?? ONLY).filter((x) => x.effect === e.effect).map((x) => ({ event: x.event, at: x.at })) };
      case 'cues':
        // Every notification of the controller in the order sent, or those of one tag (README, "cues").
        gcOf(e.controller);
        return { sequence: cueLog.filter((c) => idOf.get(c.gc) === (e.controller ?? ONLY) && (e.cue === undefined || c.cue === e.cue))
          .map((c) => ({ at: c.at, cue: c.cue, type: c.type, effect: c.effect })) };
      case 'active_cues': {
        const moment = e.at !== undefined ? stateAt(e.at)
          : e.after !== undefined ? after.get(indexOf(e.after)) : before.get(indexOf(e.before!));
        const snap = moment?.get(e.controller ?? ONLY);
        if (!snap) throw new Error(`${s.id}: expect[${j}] names a moment that was never reached`);
        return { cues: snap.cues! };
      }
      case 'affordable': return { affordable: affordable.get(j)! };
      case 'activation': {
        const r = activations.get(indexOf(e.id));
        if (!r) throw new Error(`${s.id}: timeline entry ${JSON.stringify(e.id)} was never activated`);
        return { outcome: r.activated ? 'activated' : 'rejected' };
      }
      case 'active': return { active: active.get(j)! };
      case 'ungrant': return { removed: ungrants.get(indexOf(e.id))! };
      case 'scene': return { loaded: true };
      case 'saved': {
        const doc = saved.get(e.save);
        if (doc === undefined) throw new ScenarioError('scenario-invalid', `${s.id}: saved names ${JSON.stringify(e.save)}, which a refused advance named`);
        return { document: JSON.parse(doc) as Json };
      }
      case 'advance': {
        const r = advances.get(e.as);
        if (!r) throw new Error(`${s.id}: advance ${JSON.stringify(e.as)} was never reached`);
        return r.outcome === 'advanced' ? { outcome: 'advanced', issues_grant_handles: r.issues! }
          : { outcome: 'refused', ...(r.reason !== undefined && { reason: r.reason }) };
      }
      case 'missed': {
        const r = advances.get(e.as);
        if (!r) throw new Error(`${s.id}: advance ${JSON.stringify(e.as)} was never reached`);
        // `apply`: the entry whose application returned the record's handle, as for `held_by`; null
        // for a record of a written document or one no entry applied.
        // In a scene scenario each entry has its `owner`, and its handle is read on that controller:
        // handles repeat across controllers (README, "World saves").
        const applyOf = (m: { Owner: string; Record: { handle: string } }): string | null => {
          const p = r.written ? undefined : holderOf(Number(m.Record.handle), sceneSpec ? m.Owner : undefined);
          const id = p === undefined ? null : s.timeline[p]!.id;
          if (id === undefined) throw new ScenarioError('scenario-invalid', `${s.id}: timeline[${p}] made an instance a missed check lists, and has no id`);
          return id;
        };
        const list = (r.missed ?? []).map((m) =>
          ({ ...(sceneSpec && { owner: m.Owner }), effect: m.Record.effectClass, apply: applyOf(m), first_at: m.FirstAt, period: m.Period, count: m.Count, on_application: m.OnApplication }));
        // The second list (MissedExpiration, §14.5), observed when the check asks for it (README, "missed").
        if ((e as { expirations?: unknown }).expirations === undefined) return { list };
        const expirations = (r.expirations ?? []).map((m) =>
          ({ ...(sceneSpec && { owner: m.Owner }), effect: m.Record.effectClass, apply: applyOf(m), at: m.At, effects: [...m.Effects] }));
        return { list, expirations };
      }
      case 'load': {
        const r = loads.get(e.id);
        if (!r) throw new Error(`${s.id}: load ${JSON.stringify(e.id)} was never reached`);
        return { ...r };
      }
    }
  });

  // The group's log is in processing order, which is also time order; on scenario time.
  const offsetAt = (n: number) => logOffsets.findLast((x) => x.from <= n)!.off;
  const events = group.events.map(({ controller, event }, n) =>
    ({ at: event.at + offsetAt(n), controller: idOf.get(controller)!, effect: event.effect, event: event.event }));
  return { observations, states: frames, events, ...(recorder && { trace: recorder.finish(s, idOf, holderOf) }) };
}

/** A document's grant handle sequence (§14.2 `lastGrantHandle`, or its default: the greatest grant handle, 0 for none). */
function lastGrantHandle(d: GCSnapshot): number {
  if (d.lastGrantHandle !== undefined) return Number(d.lastGrantHandle);
  return Math.max(0, ...d.grantedAbilities.map((g) => Number(g.handle)), ...d.activeEffects.flatMap((r) => r.grantHandles ?? []).map(Number));
}

/** One grant as a `grants` check (`held_by` an id) or a trace (`held_by` a position) lists it. */
function listedGrant<H>(g: GrantedAbility, holder: (instance: number) => H | undefined): { ability: string; level: number; input?: string; held_by?: H } {
  const by = g.sourceEffect === undefined ? undefined : holder(g.sourceEffect.handle);
  return {
    ability: g.ability, level: g.level, ...(g.inputId !== undefined && { input: g.inputId }),
    ...(by !== undefined && { held_by: by }),
  };
}

/** The ids a scene's placements get (`instanceId`, as `createWorld` names them), in order. */
const placementIds = (scene: Entity): string[] =>
  ((scene.placements ?? []) as Entity[]).flatMap((p, i) => (p.enabled === false ? [] : [p.instanceId ?? `${p.controller}#${i}`]));

const REGION_TAGS = regionTagsEffect('').slice(0, regionTagsEffect('').indexOf(' ') + 1);
/** The prefix of an ability's generated owned-tags effect: `activationOwnedTagsEffect('')` without its closing `>`. */
const ACTIVATION_OWNED_TAGS = activationOwnedTagsEffect('').slice(0, -1);

/** The effects generated for owned tags (§9.7), a placement's `startupTags` and a region's `grantedTags`. */
const generated = (effect: string): boolean =>
  effect === OWNED_TAGS_EFFECT || effect === STARTUP_TAGS_EFFECT || effect.startsWith(REGION_TAGS) ||
  effect.startsWith(ACTIVATION_OWNED_TAGS);

/** One recorded event: `gc` the controller it is of (none for an event of the world), `roster` the controllers its states list. */
interface Recorded { gc?: GameplayController; event: TraceEvent; roster: readonly GameplayController[]; states: Map<GameplayController, TraceState>;
  /** The `cue` events this event caused (§12.4), in the order sent: written right after it, with its state and `timeline`. */
  cues?: TraceEvent[] }

/**
 * Records a run trace from the group's events as they are processed: every controller's state after
 * each event. The generated effects have no event. A state has the controller's `position` when it
 * has an anchor, in every scenario. With a scene, it also has its `regions`, which follow the
 * `entered` and `left` events.
 */
function traceRecorder(group: ControllerGroup, scene: SceneSpec | undefined, withGrants: boolean, offset: () => number) {
  const initial = new Map<GameplayController, TraceState>();
  /** The grants of each recorded state, kept as the runtime lists them until `finish` names their holders. */
  const held = new WeakMap<TraceState, GrantedAbility[]>();
  const events: Recorded[] = [];
  const declared: string[] = ((scene?.scene.regions ?? []) as Entity[]).map((r) => r.name);
  const members = new Map<GameplayController, Set<string>>();
  /** Every controller in creation order: a destroyed one leaves the group, and stays in the trace with its final state. */
  const everyone: GameplayController[] = [];
  /**
   * The controllers an event's states list: `everyone`, until a world restore or load makes them the
   * instances its document lists (README, "Run traces", "World saves").
   */
  let roster: readonly GameplayController[] = everyone;
  const traceState = (gc: GameplayController): TraceState => {
    const { current, base, tags } = controllerState(gc);
    const a = gc.anchor;
    const position = a && { position: [a[0], a[1], a[2]] as Position };
    const inside = members.get(gc);
    const out: TraceState = scene ? { current, base, tags, ...position, regions: declared.filter((r) => inside?.has(r)) }
      : { current, base, tags, ...position };
    if (withGrants) held.set(out, gc.grantedAbilities());
    return out;
  };
  const push = (gc: GameplayController | undefined, event: TraceEvent) =>
    events.push({ ...(gc && { gc }), event, roster, states: new Map(roster.map((c) => [c, traceState(c)])) });
  // The runtime stamps its times on the world's clock; a trace is on scenario time.
  group.observer = {
    created: (gc) => { if (roster === everyone && !initial.has(gc)) everyone.push(gc); if (roster === everyone) initial.set(gc, traceState(gc)); },
    effect: (gc, e) => { if (!generated(e.effect)) push(gc, { at: e.at + offset(), event: e.event, effect: e.effect }); },
    ability: (gc, e) => push(gc, { at: e.at + offset(), event: e.event, ability: e.ability }),
    // A notification is sent right after the effect event that caused it (README, "Run traces").
    cue: (gc, c) => {
      const last = events[events.length - 1];
      if (!last || last.gc !== gc || last.event.effect !== c.effect)
        throw new Error(`cue ${c.type} ${c.cue} of ${c.effect} follows no effect event of ${c.effect}`);
      (last.cues ??= []).push({ at: c.at + offset(), event: 'cue', effect: c.effect, cue: c.cue, type: c.type });
    },
  };
  return {
    events,
    /** The state a controller is created with, again: after the configuration's grants. */
    created(gc: GameplayController) { initial.set(gc, traceState(gc)); },
    /** A world restore or load: from now on the states list `list`, each in the regions the load restored. */
    replaced(list: readonly GameplayController[], regionsOf: (gc: GameplayController) => readonly string[]) {
      roster = list;
      for (const gc of list) members.set(gc, new Set(regionsOf(gc)));
    },
    /** A `grant` entry's `granted` event, with the state once GrantAbility returned. */
    granted(gc: GameplayController, at: number, ability: string, i: number) {
      push(gc, { at, event: 'granted', ability, timeline: i });
    },
    /** An `ungrant_at` removal's `ungranted` event. */
    ungranted(gc: GameplayController, at: number, ability: string) {
      push(gc, { at, event: 'ungranted', ability });
    },
    /** A region entry or exit, after its applications or removals. */
    region(gc: GameplayController, event: 'entered' | 'left', region: string) {
      const set = members.get(gc) ?? new Set<string>();
      members.set(gc, set);
      if (event === 'entered') set.add(region); else set.delete(region);
      push(gc, { at: gc.time + offset(), event, region });
    },
    /** A `save` or `restore` entry's event, with the state after it. */
    call(gc: GameplayController | undefined, at: number, event: 'saved' | 'restored', save: string, i: number) {
      push(gc, { at, event, save, timeline: i });
    },
    /** A `load` entry's one event: `loaded`, or `refused` with its reason and the state before it. */
    loaded(gc: GameplayController | undefined, at: number, load: string, i: number, reason?: SaveRefusalReason) {
      push(gc, { at, event: reason === undefined ? 'loaded' : 'refused', load, timeline: i, ...(reason !== undefined && { reason }) });
    },
    /** An `advance` entry's one event: `advanced`, or `refused` (with its reason when the document was refused); the state is unchanged. */
    advanced(gc: GameplayController | undefined, at: number, as: string, i: number, refused = false, reason?: SaveRefusalReason) {
      push(gc, { at, event: refused ? 'refused' : 'advanced', advance: as, timeline: i, ...(reason !== undefined && { reason }) });
    },
    /** One `rejected` event on `gc` for a failed entry, unless one was recorded since `from`. */
    rejected(gc: GameplayController, at: number, from: number, what: { ability: string } | { effect: string }) {
      const kind = 'ability' in what ? 'ability' : 'effect';
      if (events.slice(from).some((r) => r.event.event === 'rejected' && r.event[kind] !== undefined)) return;
      push(gc, { at, event: 'rejected', ...what });
    },
    /** A `destroy` entry's last event, after its cleanup's: the controller is in no region now. */
    destroyed(gc: GameplayController, at: number, i: number) {
      members.delete(gc);
      push(gc, { at, event: 'destroyed', timeline: i });
    },
    /** An `unload` entry's last event, of the world: no controller is in a region now. */
    unloaded(at: number, i: number) {
      members.clear();
      push(undefined, { at, event: 'unloaded', timeline: i });
    },
    /**
     * Timeline entry `i` is an area application: every target's own outcome event since `from`
     * (`applied`, `merged`, `queued`, `rejected`), in target order, and an execution on application
     * right after an `applied`. A target in `replacing` made a ReplaceOldest application (§9.6): every
     * event of its controller since `from` is of that one operation, the removal included.
     */
    markArea(i: number, from: number, effect: string, replacing: readonly GameplayController[] = []) {
      const made = events.slice(from);
      made.forEach((r, k) => {
        if (r.gc !== undefined && replacing.includes(r.gc)) { r.event.timeline = i; return; }
        if (r.event.effect !== effect) return;
        if (['applied', 'merged', 'queued', 'refreshed', 'rejected'].includes(r.event.event)) r.event.timeline = i;
        const prev = made[k - 1];
        if (r.event.event === 'executed' && prev?.event.event === 'applied' && prev.gc === r.gc &&
          prev.event.effect === effect && prev.event.at === r.event.at) r.event.timeline = i;
      });
    },
    /** A `move` entry's event, with the new position in its state. */
    moved(gc: GameplayController, at: number, i: number) {
      push(gc, { at, event: 'moved', timeline: i });
    },
    /** Every event since `from` belongs to timeline entry `i` (an evaluation's entries and exits). */
    markAll(i: number, from: number) {
      for (const r of events.slice(from)) r.event.timeline = i;
    },
    /**
     * Timeline entry `i` directly caused, among the events since `from`: an application, the first
     * event and an execution on application right after it; an activation, every event up to its
     * `activated` or `rejected` (the Commit).
     */
    markTimeline(i: number, from: number, kind: 'effect' | 'ability') {
      const made = events.slice(from);
      if (kind === 'ability') {
        const last = made.findIndex((r) => r.event.ability !== undefined);
        for (const r of made.slice(0, last + 1)) r.event.timeline = i;
        return;
      }
      const [first, second] = made;
      if (!first) return;
      first.event.timeline = i;
      if (first.event.event === 'applied' && second?.event.event === 'executed' && second.gc === first.gc &&
        second.event.effect === first.event.effect && second.event.at === first.event.at) second.event.timeline = i;
    },
    finish(s: CoreScenario, idOf: ReadonlyMap<GameplayController, string>, holder: (instance: number) => number | undefined): RunTrace {
      group.observer = undefined;
      // `grants` goes last in a state, as the reference writes it.
      const named = new Map<TraceState, TraceState>();
      const name = (st: TraceState): TraceState => {
        const raw = held.get(st);
        if (!raw) return st;
        let out = named.get(st);
        if (!out) named.set(st, out = { ...st, grants: raw.map((g) => listedGrant(g, (h) => holder(h) ?? null)) });
        return out;
      };
      for (const r of events) for (const [c, st] of r.states) r.states.set(c, name(st));
      for (const [c, st] of initial) initial.set(c, name(st));
      const many = everyone.length > 1 || scene !== undefined;
      // A controller created after an event has, in that event's states, the state it is created with.
      const statesOf = (list: readonly GameplayController[], m: Map<GameplayController, TraceState>) =>
        Object.fromEntries(list.map((c) => [idOf.get(c)!, m.get(c) ?? initial.get(c)!]));
      // An event of a world save has no `controller` (README, "Run traces").
      const write = (gc: GameplayController | undefined, event: TraceEvent, list: readonly GameplayController[], states: Map<GameplayController, TraceState>): TraceEvent => many
        ? { ...event, ...(gc && { controller: idOf.get(gc)! }), states: statesOf(list, states) }
        : { ...event, state: states.get(gc!)! };
      const out = events.flatMap(({ gc, event, roster: list, states, cues }) => [write(gc, event, list, states),
        ...(cues ?? []).map((c) => write(gc, { ...c, ...(event.timeline !== undefined && { timeline: event.timeline }) }, list, states))]);
      const only = everyone[0]!;
      return many
        ? { scenario: s.id, duration: s.duration, initial_states: statesOf(everyone, new Map()), events: out }
        : { scenario: s.id, duration: s.duration, initial: initial.get(only)!, events: out };
    },
  };
}

/**
 * Runs one core scenario and returns one observation per `expect` entry, or UNSUPPORTED. `step` is
 * the host's update step: the clock moves by `advance(step)` between the instants the scenario acts
 * or observes at, and `Infinity` jumps straight from one instant to the next.
 */
export function runCoreScenario(s: CoreScenario, game?: Game, step = Infinity): CoreObservation[] | typeof UNSUPPORTED {
  const play = playCoreScenario(s, { ...(game && { game }), step });
  return play === UNSUPPORTED ? UNSUPPORTED : play.observations;
}
