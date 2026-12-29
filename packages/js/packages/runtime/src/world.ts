import { gameCurves, longEntry, type Entity, type Game } from './game.ts';
import { AnchorStore } from './anchors.ts';
import { rethrown, SceneRefusedError, UgasError, wrongKind } from './errors.ts';
import {
  checkPlayer, checkRawValue, InputRouter, moveKeys, RawInput, type RawValue,
  type ActionEdge, type BindingInfo, type BindingOverride, type DeviceInput, type MoveKeys, type RemapOptions, type RemapResult,
} from './input.ts';
import { advanceWorldSave } from './offline.ts';
import type { ViewerPort } from './port.ts';
import { containsPoint, type RegionShape } from './region-geometry.ts';
import {
  type CueSnapshot,
  freeze,
  type InstanceSnapshot,
  type PlayerSnapshot,
  type Quat,
  type RegionSnapshot,
  type Snapshot,
  type SpawnPointSnapshot,
  type Vec3,
} from './snapshot.ts';
import { ControllerGroup, GameplayController, OWNED_TAGS_EFFECT, sameInstant, type EffectHandle } from './gc/controller.ts';
import type { EffectDefinition } from './gc/effects.ts';
import { controllerFromConfig } from './gc/from-config.ts';
import type { ExecutionCalculation } from './gc/executions.ts';
import { checkWorldSave, loadWorld, saveWorld, type WorldInstance, type WorldSave, type WorldState } from './world-save.ts';
import { checkLoadAllowed, refuse as refuseSave } from './persistence.ts';

export const DEFAULT_MOVE_SPEED = 5;
const IDENTITY: Quat = [0, 0, 0, 1];

/** Name of the generated effect holding a placement's `startupTags` (§18.2 rule 4); not a legal entity name. */
export const STARTUP_TAGS_EFFECT = '<StartupTags>';
/** Name of the generated effect holding a region's `grantedTags` (§17.4); not a legal entity name. */
export const regionTagsEffect = (region: string) => `<Region ${region} GrantedTags>`;

interface Instance extends WorldInstance {
  /** The local player that controls it (§11.9 rule 2), from its placement's `playerIndex`. */
  player: number | undefined;
  controlled: boolean;
  /** Detached from its placement by the host (§18.3): a scene unload does not destroy it. Not saved. */
  detached?: boolean;
}

/** A local player (§11.9): its raw input, its controlled instance and its input buffer (§11.7). */
interface LocalPlayer {
  index: number;
  inst: Instance | undefined;
  input: RawInput;
  /** Input buffer (§11.7): triggers that activated nothing, with the set they came through. */
  buffered: { action: string; set: string; at: number }[];
}

interface Region {
  name: string;
  shape: RegionShape;
  requireTags: string[];
  excludeTags: string[];
  effects: string[];
  tagsEffect: EffectDefinition | null;
  /** Instance id -> the effect instances this region applied to it on its current entry. */
  members: Map<string, EffectHandle[]>;
}

export interface World extends ViewerPort {
  readonly game: Game;
  readonly sceneName: string;
  /** The Gameplay Controller of a placed instance, by instance id. Throws on an unknown id. */
  controller(id: string): GameplayController;
  /** The instances' ids, in creation order: placement order, or the order of the last loaded save. */
  readonly instanceIds: readonly string[];
  /**
   * One region membership evaluation (§17.4) at the group's current time, outside `advance`: every
   * entry, then every exit. For a host that owns the clock (`WorldOptions.group`).
   */
  evaluateRegions(): void;
  /** The names of the regions an instance is a member of, in declared order. */
  regionsOf(id: string): string[];
  /**
   * Seam 2 for local player `player` (§11.9), 0 by default. An array of 2 or 3 numbers is the value of
   * a vector Device Input (`Gamepad.LeftStick`, [x, y]): one call that sets its `.X`, `.Y` (and `.Z`)
   * inputs together (§11.10 "Vector inputs").
   */
  setRawInput(input: string, value: number | readonly number[], player?: number): void;
  /**
   * §11.8 `GetBindingsForAction`: a player's bindings of an action (player 0 by default), in `set`
   * only when given, its remaps included as last asked for.
   */
  bindingsForAction(action: string, options?: { set?: string; player?: number }): BindingInfo[];
  /**
   * §11.8 `RemapBinding` for local player `options.player` (0 by default): every rebindable binding
   * of `action` (in `options.set` only, when given) that uses `oldInput` uses `newInput` instead. An
   * input is a `DeviceInput` or the name of a catalogued input. The result is decided at the call;
   * the bindings change at the next update, in call order with the input calls. A refused call
   * changes nothing and says why. Throws only on a bad player or mode.
   */
  remapBinding(action: string, oldInput: string | DeviceInput, newInput: string | DeviceInput, options?: RemapOptions): RemapResult;
  /** §11.8 `ResetToDefaults`: a player's remaps in `set` are dropped, in every platform's mapping, from the next update. An unknown set changes nothing. */
  resetBindings(set: string, player?: number): void;
  /** §11.8 `SaveMappings`: a player's remaps, as plain data a host can store, each naming its slot by content. */
  getBindingOverrides(player?: number): BindingOverride[];
  /**
   * §11.8 `LoadMappings`: saved remaps replace a player's remaps, from the next update. An entry
   * whose slot no longer exists or is not rebindable, or whose input is no longer valid, is dropped
   * silently.
   */
  setBindingOverrides(overrides: readonly BindingOverride[], player?: number): void;
  /**
   * §11.9 "A player changes GC": local player `player` controls instance `id` from the next update,
   * or nothing with null, in call order with the input calls. Its actions that are on turn off with
   * no `OnReleased`, its holds and buffer are dropped, and an input already held stays off until
   * released. Abilities active on the old instance go on. Throws on a bad player, an unknown
   * instance, or an instance another player controls.
   */
  setPlayerInstance(player: number, id: string | null): void;
  /**
   * Destroys an instance (§4.3): its GC runs the destruction cleanup (`GameplayController.destroy`;
   * calling that directly does the same). At step 5, after its attempts and effects are gone, the
   * instance leaves the world: the snapshot, `instanceIds`, the anchors, spatial queries, region
   * membership (no exit is reported: its effects went with the GC) and player control (its player
   * controls nothing, as after `setPlayerInstance(player, null)`, and a pending change of GC to it is
   * dropped). Requested inside an operation (a handler, a task), it is carried out when the
   * outermost operation completes. `save()` no longer lists it; a later `load()` rebuilds the world
   * from its save as for any placement. Throws on an unknown instance; a second call while the
   * first is pending does nothing.
   */
  destroy(id: string): void;
  /**
   * Unloads the scene (§18.3, §4.3). Until it is carried out the scene is unchanged. Carried out, its
   * spawn points go, every instance of one of its placements not detached (`detach`; read when the
   * unload starts) is destroyed in creation order, one whole cleanup after another (each with its
   * events, step 5 included, before the next starts), then its regions are torn down: a GC still a
   * member of one leaves it as by an exit (its region effects and granted tags are removed,
   * `onRegion` reports `left`). Any other instance (a detached one, one a world load created from a
   * `controller`) is not destroyed: it keeps its anchor and stays in `instanceIds`. From its first
   * cleanup to its last exit it counts as an open operation: `save()` throws `capture-refused`, a
   * restore and `load()` throw `load-too-early`.
   *
   * Requested between operations with nothing in progress, it is carried out inside the call. The
   * unload is one request: requested inside an operation (a handler, a task, an observer), or while
   * earlier destructions are being carried out (a `subscribe` listener), it returns at once and is
   * carried out whole after the requests before it; a destruction requested after it for an
   * instance it destroys does nothing. Such a deferred unload tells `subscribeUnload` once when
   * complete. A world load accepted while it is queued drops it. The `subscribe` listeners are told
   * once when any unload is complete. A call while one is queued or being carried out, or on a world
   * that holds no scene, does nothing. A controller the host keeps in the world's group but outside
   * the world is not destroyed; it loses its references to the destroyed ones as §4.3 step 2 says.
   *
   * Afterwards the world holds no scene: the snapshot has no region or spawn point, and lists only
   * the instances that stayed. `advance`, `evaluateRegions` (no region), the input and binding calls
   * work, and the calls that name an instance work on those that stayed. `save()` throws
   * `capture-refused` and changes nothing (§14.2). `load()` is an ordinary world load: it brings the
   * scene back inside the call (regions and spawn points from the scene, the save's instances), ends
   * the GCs the world held, and when refused leaves the world holding no scene, with nothing rebuilt.
   */
  unload(): void;
  /**
   * Called once each time a deferred unload completes (§18.3): one requested inside an operation,
   * or while earlier destructions were being carried out. Never for an unload carried out inside its
   * call, nor for a queued one a world load dropped. Returns an unsubscribe function.
   */
  subscribeUnload(listener: () => void): () => void;
  /**
   * Detaches a placed instance from its scene (§18.3): a later unload does not destroy it, and when
   * it removes a region the instance is a member of, the instance leaves it as by an exit. It keeps
   * its id and is still its placement's instance; a world save writes it as a placement entry.
   * Detachment is not saved. An unload reads which instances it destroys when it starts. Throws
   * `unknown-reference` for an unknown id. On an instance that is no placement's it does nothing (no
   * unload destroys it); twice is harmless.
   */
  detach(instanceId: string): void;
  /**
   * The world save (§14.6; docs/persistence.md). `captureTimestamp`: the host's clock reading,
   * written only when given. Input is not saved; an active ability is saved as if cancelled now,
   * and the world goes on unchanged. Throws `capture-refused` while an operation is open, and while
   * the world holds no scene or an unload is being carried out (§14.2, §18.3).
   */
  save(options?: { captureTimestamp?: number }): WorldSave;
  /**
   * Replaces the world with a save of its scene (§14.6). Every instance the save lists is a new
   * controller (`controller(id)` gives it); every controller the world held ends, as a destroyed one
   * (§4.3), with no event. Throws an `InvalidSavedStateError` (one of the §14.4.1 reasons) and
   * leaves nothing of the load when it is refused; throws `load-too-early` and changes nothing while
   * an operation or an unload is open; accepted, it drops a queued unload (§18.3); or for a save of another scene of the data. Listeners of `subscribeLoad`
   * are told once when it completes. A load is a change of GC for every player (§11.9): it clears
   * the router, pending input and buffer, and an input held now stays off until released; raw input
   * and binding remaps are the host's and stay. It keeps the cues not drained yet, ahead of later
   * ones, and emits none: `activeCues()` gives the looping cues of the loaded world.
   * After it, each placement left in the world with a `playerIndex` is the GC that player controls;
   * any other instance has no player. A host gives a reassigned player its GC again.
   * `options.elapsed`: seconds of tick time that passed offline since the save, advanced first
   * (§14.5, `advanceWorldSave`): the executions missed in the gap are discarded.
   * `options.expectedTime`: the host's own count of tick time for the save, such as a world tick it
   * keeps beside it (§14.6 rule 10). A save whose `time` is not this time is refused
   * (`clock-mismatch`): the next advance would otherwise run every execution due in the gap. With
   * `elapsed`, it is compared with the save as given, before the advance.
   */
  load(data: unknown, options?: WorldLoadOptions): void;
}

/** The options of `World.load`. */
export interface WorldLoadOptions {
  /** Tick time that passed offline since the save, advanced first (§14.5). */
  elapsed?: number;
  /** The host's own count of tick time for the save, compared with its `time` (§14.6 rule 10). */
  expectedTime?: number;
}

/** A region entry or exit, reported after its applications or its removals (§17.4). */
export interface RegionEvent { event: 'entered' | 'left'; region: string; instance: string }

export interface WorldOptions {
  /** A scene document to load in place of the game's scene entities (`sceneName` is then ignored). */
  scene?: Entity;
  /**
   * The group the placements' controllers join (its curves, observer and clock). When given, the
   * caller owns the clock: loading does not flush the group's events due at t = 0, and the caller
   * evaluates regions with `evaluateRegions()` instead of calling `advance`.
   */
  group?: ControllerGroup;
  /** Called at each region entry and exit, including those of the evaluation at load. */
  onRegion?: (e: RegionEvent) => void;
  /**
   * How many components (1 to 3) each Device Input outside the catalogue reports as the host
   * bridges it (§11.4): `{ 'MyPad.Stick': 2 }`. An input declared nothing for reports one; a
   * catalogued input keeps its catalogue count and cannot be declared with another (throws).
   */
  inputComponents?: Readonly<Record<string, number>>;
  /**
   * The Execution Calculations the game's effects name by `calculatorClass` (§9.5, §15.5),
   * registered on the world's group (also on a given `group`).
   */
  calculations?: Readonly<Record<string, ExecutionCalculation>>;
  /**
   * The Seed of each placed controller's stream (§9.5 rule 5, §18.6), by instance id, the same on
   * every machine. A controller it gives none takes the runtime's default (`ControllerOptions.seed`).
   */
  seeds?: (instanceId: string) => string | undefined;
  /**
   * The identity of a GC the host keeps outside the world on its clock (a member of the world's group
   * that is no instance), for `instigatorGC` (§14.3.2, §14.6 rule 8), as `captureController`'s
   * `actorId`. A save names such an instigator by it; a load resolves a name no instance of the save
   * has to the outside GC it names. Undefined: the GC has no identity, and a save of a record it
   * instigated on an instance throws `instigator-without-identity`.
   */
  actorId?: (gc: GameplayController) => string | undefined;
}

function tagsEffect(name: string, tags: readonly string[]): EffectDefinition {
  return {
    name, durationPolicy: 'Infinite', modifiers: [], grantedTags: [...tags],
    requiredTags: [], blockedTags: [], executionPolicy: 'RunInParallel', priority: 0,
  };
}

function regionShape(r: Entity, where: string): RegionShape {
  const origin = r.origin as Vec3;
  switch (r.shape) {
    case 'Sphere':
      return { shape: 'Sphere', origin, radius: r.radius };
    case 'Box':
      return { shape: 'Box', origin, halfExtents: r.halfExtents, ...(r.orientation && { orientation: r.orientation }) };
    case 'Capsule':
      return { shape: 'Capsule', origin, p0: r.p0, p1: r.p1, radius: r.radius };
    default:
      throw new Error(`${where}: unknown shape ${JSON.stringify(r.shape)}`);
  }
}

/**
 * A placement's `team` (§18.2 rule 6), replacing its configuration's (§17.2). Undefined when the
 * placement has none: the controller then takes the configuration's `team`, if any.
 */
function placementTeam(placement: Entity): string | undefined {
  return placement.team;
}

/** Load a scene (§18.3: regions, then placements in declaration order, then spawn points). */
export function createWorld(game: Game, sceneName?: string, options: WorldOptions = {}): World {
  const scenes = game.byType.scene ?? {};
  const name: string | undefined = options.scene ? options.scene.name : sceneName ?? Object.keys(scenes)[0];
  const scene = options.scene ?? (name === undefined ? undefined : scenes[name]);
  if (!scene || name === undefined) {
    throw new Error(sceneName ? `Unknown scene "${sceneName}"` : 'The game has no scene');
  }
  const configs = game.byType.gameplay_controller ?? {};
  const refuse = (message: string): never => {
    throw new SceneRefusedError(name, message);
  };
  const wrongScene = wrongKind(scene, 'scene', 'a scene');
  if (wrongScene) refuse(`Scene "${name}": kind: ${wrongScene}`);

  // §18.2 rule 11: a scene with an authoring error is not loaded at all, so every placement and
  // region is checked before anything is created.
  const seen = new Set<string>();
  const indexes = new Map<number, string>();
  (scene.placements ?? []).forEach((p: Entity, index: number) => {
    const where = `Scene "${name}" placement ${index}`;
    if (!configs[p.controller]) refuse(`${where}: unknown controller "${p.controller}"`);
    if (p.enabled === false) return;
    const id: string = p.instanceId ?? `${p.controller}#${index}`;
    if (seen.has(id)) refuse(`${where}: duplicate instanceId "${id}"`);
    seen.add(id);
    const known = new Set(controllerFromConfig(game, p.controller, { startupEffects: false }).attributeNames);
    for (const attr of Object.keys(p.attributeOverrides ?? {})) {
      if (!known.has(attr)) {
        refuse(`${where} ("${id}"): attributeOverrides names attribute "${attr}", which controller "${p.controller}" does not register`);
      }
    }
    // §18.2: a startupEffects entry is `{effectClass, Level?}`, `level` an integer of at least 1 (§9.9);
    // a string is the entry with only `effectClass`, as in a configuration (§4.6).
    const startup: unknown = p.startupEffects ?? [];
    if (!Array.isArray(startup)) refuse(`${where} ("${id}"): startupEffects must be a list`);
    (startup as unknown[]).forEach((short, i) => {
      const e = longEntry(short, 'effectClass');
      const entry = e as Entity;
      if (typeof e !== 'object' || e === null || Array.isArray(e) || typeof entry.effectClass !== 'string')
        refuse(`${where} ("${id}"): startupEffects[${i}] is not an {effectClass, level} entry`);
      const level: unknown = entry.level ?? 1;
      if (typeof level !== 'number' || !Number.isInteger(level) || level < 1)
        refuse(`${where} ("${id}"): startupEffects[${i}].level must be an integer >= 1 (§9.9)`);
    });
    // §18.2 rule 7: two enabled placements naming one playerIndex are an authoring error.
    if (p.playerIndex !== undefined) {
      const other = indexes.get(p.playerIndex);
      if (other !== undefined) refuse(`${where} ("${id}"): playerIndex ${p.playerIndex} is already given to "${other}" (§18.2)`);
      indexes.set(p.playerIndex, id);
    }
  });
  const regionNames = new Set<string>();
  for (const r of (scene.regions ?? []) as Entity[]) {
    // The regions of a scene have distinct Names: a save names a region by its Name (§17.4, §18.5).
    if (regionNames.has(r.name)) refuse(`Scene "${name}": duplicate region name "${r.name}" (§18.5)`);
    regionNames.add(r.name);
    // A region's Filter has only requireTags and excludeTags (§17.4).
    const extra = Object.keys(r.filter ?? {}).filter((k) => k !== 'requireTags' && k !== 'excludeTags');
    if (extra.length) refuse(`Scene "${name}" region "${r.name}": a region filter has only requireTags and excludeTags, not ${extra.join(', ')} (§17.4)`);
    if (!['Sphere', 'Box', 'Capsule'].includes(r.shape)) refuse(`Scene "${name}" region "${r.name}": unknown shape ${JSON.stringify(r.shape)}`);
    // A region applies its effects with no instigator, so it cannot make an area application: an
    // appliedEffects entry that names an effect with an `area` is an authoring error (§17.4, §18.2).
    for (const e of (r.appliedEffects ?? []) as string[])
      if ((game.byType.gameplay_effect ?? {})[e]?.area !== undefined)
        refuse(`Scene "${name}" region "${r.name}": appliedEffects names "${e}", an effect with an area, which a region cannot apply (§17.3, §17.4)`);
  }

  // 1. Regions.
  const regionList: Region[] = [];
  let regionSnapshots: readonly RegionSnapshot[] = [];
  // Regions and spawn points from the scene: at the load, and again when a world load brings back
  // an unloaded scene (§18.3, §14.6 rule 5).
  const buildRegions = () => (regionSnapshots = freeze((scene.regions ?? []).map((r: Entity) => {
    regionList.push({
      name: r.name,
      shape: regionShape(r, `Scene "${name}" region "${r.name}"`),
      requireTags: r.filter?.requireTags ?? [],
      excludeTags: r.filter?.excludeTags ?? [],
      effects: r.appliedEffects ?? [],
      tagsEffect: r.grantedTags?.length ? tagsEffect(regionTagsEffect(r.name), r.grantedTags) : null,
      members: new Map(),
    });
    return {
      name: r.name,
      shape: r.shape,
      origin: r.origin,
      ...(r.radius !== undefined && { radius: r.radius }),
      ...(r.halfExtents && { halfExtents: r.halfExtents }),
      ...(r.orientation && { orientation: r.orientation }),
      ...(r.p0 && { p0: r.p0 }),
      ...(r.p1 && { p1: r.p1 }),
      effects: r.appliedEffects ?? [],
      tags: r.grantedTags ?? [],
    };
  })));
  buildRegions();

  /** The declared position of the region whose grantedTags effect is `effect` (§4.3 step 3). */
  const regionIndex = new Map(regionList.map((r, i) => [regionTagsEffect(r.name), i] as const));
  const regionRank = (effect: string) => regionIndex.get(effect);

  // 2. Placements, in declaration order, each with its controller and startup state (§18.2). All
  // their controllers share one group: one clock and order of events (§9.3 rule 4), and the
  // candidates of each other's spatial queries (§17.2). Anchors are the poses the world stores.
  // The game's `curve` entities are the curves a magnitude reads (§9.4.2), unless the caller's
  // group brings its own.
  const curves = gameCurves(game);
  const group = options.group ?? new ControllerGroup(curves.length ? { curves } : {});
  for (const [n, calc] of Object.entries(options.calculations ?? {})) group.registerCalculation(n, calc);
  const anchors = new AnchorStore();
  const instances: Instance[] = [];
  const byId = new Map<string, Instance>();
  (scene.placements ?? []).forEach((p: Entity, index: number) => {
    const where = `Scene "${name}" placement ${index}`;
    if (p.enabled === false) return;
    const id: string = p.instanceId ?? `${p.controller}#${index}`;

    // §18.2 rule 2: a placement's Position is its anchor from creation, its Rotation the anchor's
    // orientation. The store is the one source of an instance's anchor from then on.
    if (p.position) anchors.set(id, p.position, p.rotation ?? IDENTITY);
    // Base initialisation, then attributeOverrides as Base Values (checked above).
    const overrides: Record<string, number> = p.attributeOverrides ?? {};
    const gc = controllerFromConfig(game, p.controller, {
      baseValues: overrides, group, team: placementTeam(p),
      ...(options.seeds?.(id) !== undefined && { seed: options.seeds(id)! }),
      anchor: () => anchors.get(id)?.position ?? null,
      orientation: () => anchors.get(id)?.rotation ?? null,
    });
    // startupTags: one generated Infinite effect, separate from the ownedTags one.
    if (p.startupTags?.length) gc.applyEffect(tagsEffect(STARTUP_TAGS_EFFECT, p.startupTags));
    // startupEffects, in listed order, each at its entry's Level (1 when absent, §18.2, §9.9).
    // Spec gap: one with an `area` queries now (§17.3 rule 1), so it finds only the placements created before it.
    (p.startupEffects ?? []).forEach((short: unknown, i: number) => {
      const entry = longEntry(short, 'effectClass') as Entity;
      try {
        gc.applyEffect(entry.effectClass, { level: entry.level ?? 1 });
      } catch (e) {
        throw new Error(`${where} ("${id}") startupEffects[${i}] (${entry.effectClass}): ${e instanceof Error ? e.message : String(e)}`);
      }
    });

    // §18.2 rule 7: the placement with `playerIndex` is the GC that local player controls.
    const player: number | undefined = p.playerIndex;
    const inst: Instance = {
      id,
      controller: p.controller,
      gc,
      player,
      controlled: player !== undefined,
      placement: true,
    };
    instances.push(inst);
    byId.set(id, inst);
    gc.onLeave = () => leaveWorld(inst);
    gc.regionRank = regionRank;
  });

  // 3. Spawn points.
  const sceneSpawnPoints = (): readonly SpawnPointSnapshot[] => freeze((scene.spawnPoints ?? []).map((s: Entity) => ({
    name: s.name,
    position: s.position,
    rotation: s.rotation ?? IDENTITY,
    tags: s.tags ?? [],
  })));
  let spawnPoints = sceneSpawnPoints();

  const keys: MoveKeys = moveKeys(game);
  // Input to abilities (§11). Each local player's input goes to the instance it controls (§11.9):
  // the placement with its `playerIndex`. A player with none receives no input; nor does an
  // instance no player controls. Player 0 always exists; another exists once it has a placement
  // or an input call.
  const router = new InputRouter(game, () => group.nextOrder(), options.inputComponents);
  const players = new Map<number, LocalPlayer>();
  const playerOf = (index: number): LocalPlayer => {
    let pl = players.get(index);
    if (!pl) players.set(index, (pl = { index, inst: undefined, input: new RawInput(), buffered: [] }));
    return pl;
  };
  playerOf(0);
  for (const inst of instances) if (inst.player !== undefined) playerOf(inst.player).inst = inst;
  /** The players with a controlled instance, by ascending index. */
  const live = () => [...players.values()].filter((pl) => pl.inst).sort((a, b) => a.index - b.index);
  const activeSetsOf = (inst: Instance | undefined) =>
    inst ? router.activeSets((t) => inst.gc.allTagCount(t) > 0) : [];
  /**
   * Outside calls since the last advance, in call order (§11.10 rule 1): raw input changes, each of
   * one player, and binding changes (§11.8). Processed at the next instant.
   */
  let pending: (
    | { player: number; input: string; value: RawValue }
    | { player: number; table: ReturnType<InputRouter['remapTable']> }
    | { player: number; control: Instance | null }
  )[] = [];
  /** Who controls each instance once the pending calls are processed: checked at call time. */
  const plannedOwner = new Map<Instance, number>();
  for (const inst of instances) if (inst.player !== undefined) plannedOwner.set(inst, inst.player);

  /** Attempts, in grant order and with no target, every grant whose inputId is the action's Name. */
  function fire(inst: Instance, action: string): { bound: boolean; activated: boolean } {
    let bound = false, activated = false;
    for (const g of inst.gc.grantedAbilities()) {
      if (g.inputId !== action) continue;
      bound = true;
      if (inst.gc.tryActivateAbility(g.handle).activated) activated = true;
    }
    return { bound, activated };
  }

  /**
   * Drains a player's input buffer at the current instant (§11.7), before this update's input calls:
   * expired entries are dropped, then entries are tried in order, skipping (and dropping) those whose
   * set is no longer active; the first that activates something clears the buffer. Entries that fail
   * stay for the next update until they expire.
   */
  function drainBuffer(pl: LocalPlayer): void {
    const inst = pl.inst!;
    if (!pl.buffered.length) return;
    const active = activeSetsOf(inst);
    pl.buffered = pl.buffered.filter((e) => {
      const set = active.find((s) => s.name === e.set);
      return set?.buffer !== undefined && group.advancedTo - e.at < set.buffer.window;
    });
    for (const e of pl.buffered) {
      if (fire(inst, e.action).activated) {
        pl.buffered = [];
        return;
      }
    }
  }

  /**
   * Routes the recorded calls at the current instant, as outside calls (§11.9, §11.10 rule 1): every
   * player's buffer is drained, then the calls are processed in call order, each by its player (an
   * input change, a binding change, a change of GC); then each player's update ends. Players in
   * ascending index wherever they are taken one by one (§11.10 "Several local players").
   */
  function processInput(): void {
    const calls = pending;
    pending = [];
    const all = live();
    for (const pl of all) drainBuffer(pl);
    for (const pl of all) router.beginUpdate(group.advancedTo, () => activeSetsOf(pl.inst), routeEdge(pl), pl.index);
    for (const c of calls) {
      const pl = playerOf(c.player);
      if ('table' in c) {
        router.applyOverrides(c.table, pl.index);
        if (pl.inst) router.rebound(() => activeSetsOf(pl.inst), routeEdge(pl), pl.index);
      } else if ('control' in c) {
        changeInstance(pl, c.control);
      } else if (pl.inst) {
        router.change(c.input, c.value, () => activeSetsOf(pl.inst), routeEdge(pl), pl.index);
      } else {
        router.setRaw(c.input, c.value, pl.index);
      }
    }
    for (const pl of live()) router.endUpdate(() => activeSetsOf(pl.inst), routeEdge(pl), pl.index);
  }

  /**
   * Step 5 of an instance's destruction cleanup (§4.3), once its attempts and effects are gone: its
   * player controls no GC (§11.9, as after `setPlayerInstance(player, null)`; a `WaitInputRelease`
   * has nothing left to complete), a pending change of GC to it becomes a change to nothing, and it
   * leaves the snapshot, `instanceIds`, the anchors and the regions' membership, with no exit
   * (§17.4). The world's `idOf` keeps it: the cues of its cleanup are drained under its id.
   */
  function leaveWorld(inst: Instance): void {
    if (byId.get(inst.id) !== inst) return;
    for (const pl of players.values()) if (pl.inst === inst) changeInstance(pl, null);
    plannedOwner.delete(inst);
    pending = pending.map((c) => ('control' in c && c.control === inst ? { player: c.player, control: null } : c));
    instances.splice(instances.indexOf(inst), 1);
    byId.delete(inst.id);
    anchors.poses.delete(inst.id);
    for (const r of regionList) r.members.delete(inst.id);
    ids = freeze(instances.map((i) => i.id));
    snapshot = null;
    for (const l of [...listeners]) l();
  }

  /**
   * §11.9 "A player changes GC": the player's actions that are on turn off on the old instance (no
   * `OnReleased`, a `WaitInputRelease` completes), holds are dropped and the buffer is cleared; then
   * its sets come from the new instance's tags, and an input already held stays off until released.
   * Abilities active on the old instance are not cancelled.
   */
  function changeInstance(pl: LocalPlayer, next: Instance | null): void {
    const old = pl.inst;
    if (old === (next ?? undefined)) return;
    if (old) router.release(() => activeSetsOf(old), routeEdge(pl), pl.index);
    pl.buffered = [];
    if (old) {
      old.player = undefined;
      old.controlled = false;
    }
    pl.inst = next ?? undefined;
    if (next) {
      next.player = pl.index;
      next.controlled = true;
      router.control(group.advancedTo, () => activeSetsOf(next), routeEdge(pl), pl.index);
    }
  }

  /**
   * Handles one edge of the router for a player's instance: held changes go to setInputHeld
   * (WaitInputRelease); each trigger attempts the instance's grants for the action (`fire`). A
   * trigger from an input call that activates none of its grants is buffered when the set it came
   * through has `inputBuffer` enabled; past that set's `maxBufferSize`, the oldest entry of that set
   * is dropped (one buffer per player, every set's entries).
   */
  function routeEdge(pl: LocalPlayer) {
    const inst = pl.inst!;
    return (edge: ActionEdge) => {
      if (edge.kind === 'held') {
        inst.gc.setInputHeld(edge.action, edge.held);
        return;
      }
      const r = fire(inst, edge.action);
      const config = edge.byInput && edge.set !== undefined ? router.sets.find((s) => s.name === edge.set)?.buffer : undefined;
      if (!config || !r.bound || r.activated) return;
      pl.buffered.push({ action: edge.action, set: edge.set!, at: group.advancedTo });
      if (pl.buffered.filter((e) => e.set === edge.set).length > config.max) {
        pl.buffered.splice(pl.buffered.findIndex((e) => e.set === edge.set), 1);
      }
    };
  }

  /** The next hold of any player: the earliest due, then the lowest key (keys are shared). */
  function nextHold(): { pl: LocalPlayer; h: { due: number; key: number } } | undefined {
    let best: { pl: LocalPlayer; h: { due: number; key: number } } | undefined;
    for (const pl of live()) {
      const h = router.nextHold(pl.index);
      if (h && (!best || h.due < best.h.due || (h.due === best.h.due && h.key < best.h.key))) best = { pl, h };
    }
    return best;
  }

  /**
   * Hold thresholds (§11.10): a hold that completes at `d` is processed at exactly `d`, like a wait
   * due then that began at its press: its key from the group's sequence, taken when the press was
   * routed, places it among the waits due at `d`. Holds due strictly before `until` split the
   * controllers' advance at their instant; with `until` itself (`atUpdate`), the holds due at the
   * update, after its input calls and regions. Every player's holds, in one order.
   */
  function processHolds(until: number, atUpdate: boolean): void {
    for (let n = nextHold(); n && (atUpdate ? n.h.due <= until : n.h.due < until); n = nextHold()) {
      const { pl, h } = n;
      group.advanceUntil(h.due, h.key);
      router.processHolds(h.due, h.key, () => activeSetsOf(pl.inst), routeEdge(pl), pl.index);
      if (!atUpdate && nextHold()?.h.due !== h.due) group.flush();
    }
  }
  const listeners = new Set<() => void>();
  let tick = 0;
  let snapshot: Snapshot | null = null;

  const anchor = (inst: Instance): Vec3 | null => anchors.get(inst.id)?.position ?? null;

  function inside(region: Region, inst: Instance): boolean {
    const p = anchor(inst);
    if (!p || !containsPoint(region.shape, p)) return false;
    return region.requireTags.every((t) => inst.gc.allTagCount(t) > 0) &&
      !region.excludeTags.some((t) => inst.gc.allTagCount(t) > 0);
  }

  /**
   * Region membership at the current instant (§17.4): every entry's applications first, then
   * every exit's removals. Regions in scene order, instances in placement order.
   */
  function evaluateRegions(): void {
    const exits: [Region, Instance][] = [];
    for (const region of regionList) {
      for (const inst of instances) {
        const isIn = inside(region, inst);
        const wasIn = region.members.has(inst.id);
        if (isIn && !wasIn) {
          const handles: EffectHandle[] = [];
          region.members.set(inst.id, handles);
          const apply = (effect: string | EffectDefinition) => {
            let result;
            try {
              result = inst.gc.applyEffect(effect, { source: null }); // a region has no instigator (§12.4, §17.4)
            } catch (e) {
              const n = typeof effect === 'string' ? effect : effect.name;
              throw rethrown(`Region "${region.name}" applying ${n} to "${inst.id}": ${e instanceof Error ? e.message : String(e)}`, e);
            }
            // A rejected application is not retried until the next entry. An Instant one leaves no
            // instance, so its handle is not kept: there is nothing to remove on exit.
            const handle = result.handle;
            if (handle === null) return;
            if (result.outcome === 'applied' && !inst.gc.activeEffects().some((e) => e.handle === handle)) return;
            handles.push(handle);
          };
          for (const effect of region.effects) apply(effect);
          if (region.tagsEffect) apply(region.tagsEffect);
          options.onRegion?.({ event: 'entered', region: region.name, instance: inst.id });
        } else if (!isIn && wasIn) {
          exits.push([region, inst]);
        }
      }
    }
    for (const [region, inst] of exits) {
      // Exactly the instances this region applied; one that already expired is simply gone.
      for (const h of region.members.get(inst.id)!) inst.gc.removeAnyEffect(h);
      region.members.delete(inst.id);
      options.onRegion?.({ event: 'left', region: region.name, instance: inst.id });
    }
  }

  // Load at t = 0: regions exist before placements, so instances spawned inside get their effects
  // on the first evaluation, before the first snapshot.
  evaluateRegions();
  if (!options.group) group.flush();

  // Cues (§12) are read off the group after the gameplay of a tick is done; nothing reads them back.
  const idOf = new Map(instances.map((inst) => [inst.gc, inst.id] as const));
  let pendingCues: CueSnapshot[] = [];
  let tickCues: CueSnapshot[] = [];
  const cuesOfGroup = (): CueSnapshot[] => group.drainCues().map(({ controller, cue }) => ({
    tag: cue.cue, type: cue.type, instance: idOf.get(controller) ?? '',
    source: cue.source ? idOf.get(cue.source) ?? null : null, effect: cue.effect, level: cue.level, at: cue.at,
  }));
  function collectCues(): void {
    tickCues = cuesOfGroup();
    pendingCues.push(...tickCues);
  }
  collectCues();

  /**
   * A controller's effects as the snapshot lists them. The generated ones have no rank (§9.7), so
   * their place is fixed, the same in a world that loaded as in one that never saved: `ownedTags`
   * and `startupTags` first, then every other in the order it became active, then each region's
   * `grantedTags` in declared order.
   */
  function listed(effects: readonly string[]): string[] {
    const place = (e: string) => (e === OWNED_TAGS_EFFECT ? 0 : e === STARTUP_TAGS_EFFECT ? 1 : regionRank(e) === undefined ? 2 : 3);
    return effects.map((e, i) => ({ e, i })).sort((a, b) => place(a.e) - place(b.e) || (place(a.e) === 3 ? regionRank(a.e)! - regionRank(b.e)! : a.i - b.i)).map((x) => x.e);
  }

  function build(): Snapshot {
    // The mover reads each player's Move action (Axis2D): the value of its binding that is on, after
    // modifiers (§11.10 "One value per Action"), from that player's raw input as set and its router
    // state (hidden, latched and holding bindings give none), in its controlled instance's active
    // sets. A game with no Move binding: WASD.
    const moveOf = (pl: LocalPlayer): [number, number] => {
      const value = router.vectorValue('Move', activeSetsOf(pl.inst), (i) => pl.input.get(i), pl.index);
      return value?.length === 2 ? [value[0], value[1]] : pl.input.move(keys);
    };
    const moves = new Map([...players.values()].map((pl) => [pl.index, moveOf(pl)] as const));
    const move = moves.get(0)!;
    const list: InstanceSnapshot[] = instances.map((inst) => {
      const pose = anchors.get(inst.id);
      const gc = inst.gc;
      const attributes: Record<string, number> = {};
      const base: Record<string, number> = {};
      for (const a of gc.attributeNames) {
        attributes[a] = gc.currentValue(a);
        base[a] = gc.baseValue(a);
      }
      let intent: InstanceSnapshot['intent'] = null;
      if (inst.player !== undefined) {
        const move = moves.get(inst.player)!;
        const speed = 'MoveSpeed' in attributes ? attributes.MoveSpeed! : DEFAULT_MOVE_SPEED;
        intent = { velocity: [move[0] * speed, 0, -move[1] * speed] };
      }
      return {
        id: inst.id,
        controller: inst.controller,
        team: gc.team ?? null,
        position: pose?.position ?? null,
        rotation: pose?.rotation ?? IDENTITY,
        tags: [...gc.explicitTags().keys()].sort(),
        attributes,
        base,
        effects: listed(gc.activeEffects().map((e) => e.effect)),
        regions: regionList.filter((r) => r.members.has(inst.id)).map((r) => r.name),
        controlled: inst.controlled,
        intent,
        abilities: gc.grantedAbilities().map((g) => ({
          ability: g.ability, level: g.level, ...(g.inputId !== undefined && { inputId: g.inputId }), active: g.active,
        })),
        refusedAbilities: gc.refusedGrants(),
      };
    });
    // Per-player data, only when a player other than 0 controls an instance.
    const others = live().filter((pl) => pl.index !== 0);
    const perPlayer: PlayerSnapshot[] = others.length === 0 ? [] : [playerOf(0), ...others].map((pl) => ({
      index: pl.index, instance: pl.inst?.id ?? null, actions: { Move: moves.get(pl.index)! }, actionSets: activeSetsOf(pl.inst).map((s) => s.name),
    }));
    const player0 = players.get(0)!;
    return freeze({
      tick,
      time: group.advancedTo,
      scene: name!,
      instances: list,
      regions: regionSnapshots,
      spawnPoints,
      actions: { Move: move },
      actionSets: activeSetsOf(player0.inst).map((s) => s.name),
      refusedBindings: router.refusedBindings().map((r) => ({ ...r })),
      cues: tickCues.map((c) => ({ ...c })),
      ...(perPlayer.length > 0 && { players: perPlayer }),
    });
  }

  const placements = new Map<string, Entity>();
  (scene.placements ?? []).forEach((p: Entity, index: number) => {
    if (p.enabled !== false) placements.set(p.instanceId ?? `${p.controller}#${index}`, p);
  });
  let ids = freeze(instances.map((i) => i.id));

  const loadListeners = new Set<() => void>();
  const state: WorldState = {
    game, scene: name, group, anchors, instances, regions: regionList, actorId: options.actorId, attemptIds: new Map(),
    isPlacement: (id) => placements.has(id),
    create(id, controller, team) {
      // An entry with `controller` is created from it and its `team`, also when the scene has a
      // placement of its id: that placement is then not instantiated (§14.6 rule 2).
      const p = controller === undefined ? placements.get(id) : undefined;
      // Creating emits nothing a load would show: no trace line, no event in the group's log.
      const observer = group.observer;
      const mark = group.eventMark();
      const cues = group.cueMark();
      group.observer = undefined;
      try {
        const gc = controllerFromConfig(game, p ? p.controller : controller!, {
          group, startupEffects: false, team: p ? placementTeam(p) : team,
          ...(options.seeds?.(id) !== undefined && { seed: options.seeds(id)! }),
          ...(p?.attributeOverrides && { baseValues: p.attributeOverrides }),
          // Its anchor is the one the load sets from the save, if any: the placement's Position is not read.
          anchor: () => anchors.get(id)?.position ?? null,
          orientation: () => anchors.get(id)?.rotation ?? null,
        });
        // A placement's startupTags effect is generated from its placement (§14.4 step 4).
        if (p?.startupTags?.length) gc.applyEffect(tagsEffect(STARTUP_TAGS_EFFECT, p.startupTags));
        const inst: Instance = {
          id, controller: p ? p.controller : controller!, gc,
          player: p?.playerIndex, controlled: p?.playerIndex !== undefined, placement: !!p,
        };
        gc.onLeave = () => leaveWorld(inst);
        gc.regionRank = regionRank;
        return inst;
      } finally {
        group.observer = observer;
        group.unwindEvents(mark);
        group.unwindCues(cues);
      }
    },
    setInstances(list) {
      const next = list as readonly Instance[];
      const kept = new Set(next.filter((i) => byId.get(i.id) === i));
      instances.splice(0, instances.length, ...next);
      byId.clear();
      for (const inst of instances) {
        byId.set(inst.id, inst);
        idOf.set(inst.gc, inst.id);
      }
      // Control after a load comes from the scene alone (§14.6, §11.9): each placement the load leaves
      // in the world is controlled by its playerIndex; any other instance by no player. What players
      // controlled before, and a host's setPlayerInstance, play no part.
      for (const pl of players.values()) pl.inst = undefined;
      for (const inst of instances) {
        inst.player = inst.placement ? placements.get(inst.id)?.playerIndex : undefined;
        inst.controlled = inst.player !== undefined;
        if (inst.player !== undefined) playerOf(inst.player).inst = inst;
      }
      ids = freeze(instances.map((i) => i.id));
      snapshot = null;
    },
    clock: () => ({ tick, time: group.advancedTo }),
    install(saved) {
      tick = saved.tick;
      // Input is not saved: every player's buffer, pending input and GC changes go; raw input and
      // pending remaps stay (they are the host's). A load is a change of GC for every player
      // (§11.9): held actions turn off, and an input held now stays off until released.
      // The raw input is the host's as of the load: raw changes not routed yet are recorded first, so
      // an input released before the load is not left held and waiting for a release.
      for (const c of pending) if ('input' in c) router.setRaw(c.input, c.value, c.player);
      pending = pending.filter((c) => 'table' in c);
      plannedOwner.clear();
      for (const inst of instances) if (inst.player !== undefined) plannedOwner.set(inst, inst.player);
      for (const pl of players.values()) pl.buffered = [];
      router.reset(group.advancedTo);
      // A load is not an application (§14.4): it emits no cue and takes none back. The cues sent
      // before it stand, with their times, in order, ahead of any sent after it (§14.6 rule 12).
      pendingCues.push(...cuesOfGroup());
      tickCues = [];
      snapshot = null;
      for (const l of [...listeners]) l();
      // Once for the load, before any later operation (§14.6 rule 4).
      for (const l of [...loadListeners]) l();
    },
  };

  /** Whether the world holds its scene (§18.3): from its load until the unload of it completes, then again from an accepted world load. */
  let holdsScene = true;
  /** The unload queued and not carried out yet (§18.3, §4.3); an accepted world load drops it. */
  let queuedUnload: { dropped: boolean } | null = null;
  /** Set while an unload is being carried out. */
  let unloading = false;
  const unloadListeners = new Set<() => void>();

  /**
   * §18.3 "Unloading a Scene", one request carried out whole between operations (§4.3): the spawn
   * points go, then the instances of the scene's placements not detached, read now, are destroyed in
   * creation order, one whole cleanup after another, inside this request, so no destruction requested
   * meanwhile comes between two of them; one requested for such an instance then does nothing. Then
   * the regions are torn down: a GC still a member of one leaves it as by an exit (§17.4), regions in
   * declared order, members in creation order. Any other GC stays in the world with its anchor. From
   * the first cleanup to the last exit it is one open operation for a capture, a restore and a load.
   */
  function unloadNow(deferred: boolean): void {
    unloading = true;
    try {
      group.holdOpen(() => {
        spawnPoints = freeze([]);
        for (const inst of instances.filter((i) => i.placement && !i.detached)) inst.gc.destroyWithin();
        for (const region of regionList) {
          for (const inst of instances.filter((i) => region.members.has(i.id))) {
            // Exactly the instances this region applied; one that already expired is simply gone.
            for (const h of region.members.get(inst.id)!) inst.gc.removeAnyEffect(h);
            region.members.delete(inst.id);
            options.onRegion?.({ event: 'left', region: region.name, instance: inst.id });
          }
        }
        regionList.length = 0;
        regionSnapshots = freeze([]);
        snapshot = null;
      });
    } finally {
      unloading = false;
    }
    holdsScene = false;
    // The host is told once, when the unload is complete.
    for (const l of [...listeners]) l();
    // A deferred unload tells its completion once (§18.3); one carried out inside the call does not.
    if (deferred) for (const l of [...unloadListeners]) l();
  }

  return {
    game,
    sceneName: name,
    save: (options) => {
      // A world save names its scene: with none loaded the capture is refused and changes nothing (§14.2, §18.3).
      if (!holdsScene) throw new UgasError('capture-refused', `save: the world holds no scene (§18.3); capture its GCs one by one (§14.2)`);
      return saveWorld(state, options);
    },
    // Offline time (§14.5) is advanced first; a refused save changes nothing.
    load: (data, options) => {
      // Too early is decided before anything, the offline advance included (§14.4).
      checkLoadAllowed(group);
      const elapsed = options?.elapsed;
      let expected = options?.expectedTime;
      if (expected !== undefined && !Number.isFinite(expected)) throw new Error(`load: expectedTime must be a finite number, got ${expected}`);
      let save = data;
      if (elapsed !== undefined) {
        // The expected time is of the save as given, compared before the advance (§14.5, §14.6 rule
        // 10): it does not depend on the advance, which moves `time` by `elapsed`, and a refused load
        // runs none. Read once the save's form is checked.
        if (expected !== undefined) {
          checkWorldSave(data);
          if (!sameInstant(expected, data.time))
            refuseSave('clock-mismatch', `the save's time is ${data.time} and the host expects ${expected}: the next advance would run every execution due between them (§14.6)`);
        }
        expected = undefined;
        save = advanceWorldSave(game, data, elapsed).save;
      }
      // An accepted load drops a queued unload: it is never carried out and tells nothing (§18.3).
      // A refused one drops nothing.
      const accepted = () => {
        if (queuedUnload) queuedUnload.dropped = true;
        queuedUnload = null;
      };
      if (holdsScene) {
        loadWorld(state, save, expected);
        return accepted();
      }
      // A world load into a world that holds no scene is an ordinary world load: the scene comes back
      // inside the call, its regions and spawn points rebuilt, and the GCs the world held end (§14.6
      // rule 5). A refused load leaves the world holding no scene, with nothing rebuilt.
      buildRegions();
      spawnPoints = sceneSpawnPoints();
      try {
        loadWorld(state, save, expected);
      } catch (e) {
        regionList.length = 0;
        regionSnapshots = freeze([]);
        spawnPoints = freeze([]);
        throw e;
      }
      holdsScene = true;
      accepted();
    },
    unload() {
      // An unload of a world that holds no scene, or one requested while another is queued or being
      // carried out, does nothing and tells nothing (§18.3).
      if (!holdsScene || queuedUnload || unloading) return;
      // §4.3, §18.3: requested inside an operation, or while earlier destructions are carried out, the
      // whole unload is one request, carried out after them; otherwise it is carried out inside the call.
      const deferred = group.operationOpen || group.carryingDestructions;
      const request = { dropped: false };
      queuedUnload = request;
      group.requestDestruction(() => {
        if (request.dropped) return;
        queuedUnload = null;
        unloadNow(deferred);
      });
    },
    subscribeUnload(listener) {
      unloadListeners.add(listener);
      return () => unloadListeners.delete(listener);
    },
    detach(id) {
      const inst = byId.get(id);
      if (!inst) throw new UgasError('unknown-reference', `detach: unknown instance "${id}"`);
      // Detaching a GC that is the instance of no placement does nothing: no unload destroys it (§18.3).
      if (inst.placement) inst.detached = true;
    },
    controller(id) {
      const inst = byId.get(id);
      if (!inst) throw new Error(`controller: unknown instance "${id}"`);
      return inst.gc;
    },
    get instanceIds() {
      return ids;
    },
    evaluateRegions() {
      evaluateRegions();
      snapshot = null;
    },
    regionsOf(id) {
      if (!byId.has(id)) throw new Error(`regionsOf: unknown instance "${id}"`);
      return regionList.filter((r) => r.members.has(id)).map((r) => r.name);
    },
    getSnapshot() {
      return (snapshot ??= build());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeLoad(listener) {
      loadListeners.add(listener);
      return () => loadListeners.delete(listener);
    },
    advance(dt) {
      if (!(dt >= 0)) throw new Error(`advance: dt must be a non-negative number, got ${dt}`);
      tick += 1;
      const target = group.advancedTo + dt;
      processHolds(target, false);
      // The host rule at one instant: every controller up to t, then region applications and
      // removals at t, then the events due at t. Input recorded since the last tick is routed at
      // t, after the controllers reach t and before the regions. A hold due at t is a wait due at t.
      group.advanceUntil(target);
      processInput();
      evaluateRegions();
      processHolds(target, true);
      group.flush();
      collectCues();
      snapshot = null;
      for (const l of [...listeners]) l();
    },
    setAnchorPose(id, position, rotation) {
      if (!byId.has(id)) throw new Error(`setAnchorPose: unknown instance "${id}"`);
      anchors.set(id, position, rotation);
      snapshot = null;
    },
    drainCues() {
      const out = pendingCues;
      pendingCues = [];
      return out;
    },
    activeCues() {
      return instances.flatMap((inst) => inst.gc.activeCues().map((c) => ({
        tag: c.cue, type: c.type, instance: inst.id, source: c.source ? idOf.get(c.source) ?? null : null, effect: c.effect, level: c.level, at: c.at, count: c.count,
      })));
    },
    setRawInput(name, value, player = 0) {
      checkPlayer(player, 'setRawInput');
      if (typeof value !== 'number') checkRawValue(value, `setRawInput("${name}")`);
      playerOf(player).input.set(name, value);
      pending.push({ player, input: name, value });
      snapshot = null;
    },
    bindingsForAction(action, options = {}) {
      return router.bindingsForAction(action, options.set, options.player ?? 0);
    },
    remapBinding(action, oldInput, newInput, options = {}) {
      const player = options.player ?? 0;
      const result = router.planRemap(action, oldInput, newInput, { ...options, player });
      if (result.applied) {
        playerOf(player);
        pending.push({ player, table: router.remapTable(player) });
      }
      return result;
    },
    resetBindings(set, player = 0) {
      router.planReset(set, player);
      playerOf(player);
      pending.push({ player, table: router.remapTable(player) });
    },
    getBindingOverrides(player = 0) {
      return router.bindingOverrides(player);
    },
    setBindingOverrides(overrides, player = 0) {
      router.planOverrides(overrides, player);
      playerOf(player);
      pending.push({ player, table: router.remapTable(player) });
    },
    destroy(id) {
      const inst = byId.get(id);
      if (!inst) throw new Error(`destroy: unknown instance "${id}"`);
      // The cleanup takes the instance out of the world at its step 5 (`leaveWorld`). Requested
      // inside an operation, it is carried out when that operation completes (§4.3).
      inst.gc.destroy();
    },
    setPlayerInstance(player, id) {
      checkPlayer(player, 'setPlayerInstance');
      const next = id === null ? null : byId.get(id);
      if (next === undefined) throw new Error(`setPlayerInstance: unknown instance "${id}"`);
      const owner = next && plannedOwner.get(next);
      if (next && owner !== undefined && owner !== player) throw new Error(`setPlayerInstance: instance "${id}" is controlled by player ${owner}`);
      for (const [inst, p] of plannedOwner) if (p === player) plannedOwner.delete(inst);
      if (next) plannedOwner.set(next, player);
      playerOf(player);
      pending.push({ player, control: next });
    },
  };
}
