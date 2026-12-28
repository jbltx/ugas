// A world save (§14.6): the scene, the clock, and every instance in creation order with its anchor
// and its §14 `GCSnapshot`. Region membership is in each snapshot; the order of events across
// controllers is each running record's `activationOrder`.
import type { AnchorStore } from './anchors.ts';
import type { Game } from './game.ts';
import { GameplayController, sameInstant, type ControllerGroup, type EffectHandle } from './gc/controller.ts';
import type { EffectDefinition } from './gc/effects.ts';
import {
  asIfCancelled, attributeSetsOf, captureOne, checkCaptureAllowed, checkCaptureWindow, checkLoadAllowed, checkSnapshot, installPlans, isWaiting, keepControllerStream, OLD_FORMAT, only, planRestore, refuse, SAVE_VERSION,
  type Capture, type GCSnapshot, type RestorePlan,
} from './persistence.ts';
import { UgasError } from './errors.ts';
import type { AsyncRequestState } from './gc/checkpoint.ts';
import type { Quat, Vec3 } from './snapshot.ts';
import { worldSaveSchemaErrors } from './save-schemas.ts';

/** The key of this runtime's own data in `extensions` (§14.6): `{ Tick }`, the world's tick count. */
export const WORLD_SAVE_EXTENSION = '@ugas/runtime';

/** §14.6 `SavedInstance`. */
export interface SavedInstance {
  instanceId: string;
  /**
   * The controller configuration, written only for an instance that is not the instance of a
   * placement of the scene (one a load created from a `controller`). A placement's entry has none.
   * Read first: an entry with one is created from it, also when the scene has a placement of its id.
   */
  controller?: string;
  /** The team of an instance that is not a placement, as `controller`. */
  team?: string;
  /** The anchor the host last reported; absent for none. */
  position?: Vec3;
  /** The anchor's orientation, a quaternion [x, y, z, w]; identity when absent. */
  rotation?: Quat;
  snapshot: GCSnapshot;
}

/** §14.6 `WorldSave`, the form of `schemas/world_save.json`. Every field is plain JSON. See docs/persistence.md. */
export interface WorldSave {
  /** The schema URL the document declares; written by no save, ignored by a load. */
  $schema?: string;
  /** The document type, `WorldSave` when present; written by no save, ignored by a load. */
  kind?: 'WorldSave';
  version: number;
  contentVersion?: string;
  /** The host's clock reading at capture; written only when the host gives one. Not tick time. */
  captureTimestamp?: number;
  scene: string;
  /** The world's tick-time clock at capture. A load sets the clock to it. */
  time: number;
  /** Every instance, in creation order. */
  instances: SavedInstance[];
  /** Runtime data by runtime name; this runtime writes `{ "@ugas/runtime": { Tick } }`. */
  extensions?: Record<string, unknown>;
}

/** @internal One instance of a world: `placement` when the scene places it. */
export interface WorldInstance { id: string; controller: string; gc: GameplayController; placement: boolean }

/** @internal What a world hands to its save and load. */
export interface WorldState {
  game: Game;
  scene: string;
  group: ControllerGroup;
  anchors: AnchorStore;
  /** The instances, in creation order. */
  instances: readonly WorldInstance[];
  /** Whether `id` is an enabled placement of the scene. */
  isPlacement(id: string): boolean;
  /**
   * Creates the controller of an instance that is not in the world, in the world's group: a
   * placement from its placement (controller, team, startupTags; no startup effect), another from
   * the configuration `controller` and `team`. Emits nothing; the world does not list it yet.
   */
  create(id: string, controller?: string, team?: string): WorldInstance;
  /** How the host names a GC it keeps outside the world, for `instigatorGC` (`WorldOptions.actorId`). */
  actorId?: ((gc: GameplayController) => string | undefined) | undefined;
  /** The attempt IDs each identity's controllers have known (§8.8.1), kept across the loads that end them. */
  attemptIds: Map<string, AsyncRequestState[]>;
  /** Makes `list` the world's instances, in that order (players, lookups, ids); the group is the caller's. */
  setInstances(list: readonly WorldInstance[]): void;
  regions: readonly { name: string; tagsEffect: EffectDefinition | null; members: Map<string, EffectHandle[]> }[];
  /** The world's tick count and its time, the group's clock. */
  clock(): { tick: number; time: number };
  /** Sets the tick count (the time is the group's, set by the load), clears the input state (router, pending input, buffer), keeps the cues not collected yet, and tells the listeners, then the load listeners once. */
  install(saved: { tick: number }): void;
}

export function saveWorld(w: WorldState, options: { captureTimestamp?: number } = {}): WorldSave {
  checkCaptureAllowed(w.group);
  checkCaptureWindow(w.instances.map((i) => i.gc));
  // One instant, closed once for the whole world (§14.6 rule 1).
  w.group.flush();
  const { tick, time } = w.clock();
  const stamp = options.captureTimestamp;
  if (stamp !== undefined && !Number.isFinite(stamp)) throw new Error(`save: captureTimestamp must be a finite number, got ${stamp}`);
  const idOf = new Map(w.instances.map((i) => [i.gc, i.id]));
  // §14.6: "as if cancelled" applies to the whole world at once. Every controller with an active
  // attempt is put in that state first (no event, nothing called back), then every controller is
  // captured, so each derived copy (currentValue, sourceLastValues) is of the saved state, also
  // one that reads another controller. The live state comes back after.
  const live = w.instances.map((i) => i.gc.captureState());
  const asIf = w.instances.map((i, k) => asIfCancelled(i.gc, live[k]!));
  let captures: Capture[];
  try {
    asIf.forEach((cp, k) => { if (cp) w.instances[k]!.gc.restoreState(cp, { keepOrder: true }); });
    captures = w.instances.map((inst) => captureOne(inst.gc, {
      ownerActorId: inst.id, attributeSets: attributeSetsOf(w.game, inst.controller), actorId: (gc) => idOf.get(gc) ?? w.actorId?.(gc),
      ...(stamp !== undefined && { captureTimestamp: stamp }),
      regions: w.regions.filter((r) => r.members.has(inst.id)).map((r) => ({ region: r.name, applied: r.members.get(inst.id)! })),
    }));
  } finally {
    asIf.forEach((cp, k) => { if (cp) w.instances[k]!.gc.restoreState(live[k]!, { keepOrder: true }); });
  }
  // §14.3.5: every running record ranks among the world's, in the order they became active.
  const running = captures.flatMap((c) => c.snapshot.activeEffects.filter((r) => !isWaiting(r)).map((r, i) => ({ r, key: c.keys[i]! })));
  running.sort((a, b) => a.key - b.key).forEach((x, rank) => { x.r.activationOrder = rank; });
  return {
    version: SAVE_VERSION,
    ...(stamp !== undefined && { captureTimestamp: stamp }),
    scene: w.scene,
    time: time,
    instances: w.instances.map((inst, i): SavedInstance => {
      const pose = w.anchors.get(inst.id);
      const team = inst.gc.team;
      return {
        instanceId: inst.id,
        ...(!inst.placement && { controller: inst.controller, ...(team !== undefined && { team: team }) }),
        ...(pose && { position: [...pose.position] as unknown as Vec3, rotation: [...pose.rotation] as unknown as Quat }),
        snapshot: captures[i]!.snapshot,
      };
    }),
    extensions: { [WORLD_SAVE_EXTENSION]: { Tick: tick } },
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isVec = (v: unknown, n: number) => Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));
const malformed = (why: string): never => refuse('malformed', why);

/** The world save's form (§14.4.1 `unsupported-version`, `malformed`), every snapshot included. */
export function checkWorldSave(data: unknown): asserts data is WorldSave {
  if (!isObj(data)) return malformed('not a world save');
  if (data.version === undefined && 'Version' in data) malformed(`version must be an integer: ${OLD_FORMAT}`);
  if (!Number.isInteger(data.version)) malformed('version must be an integer');
  if (data.version !== SAVE_VERSION) refuse('unsupported-version', `version ${data.version as number} is not ${SAVE_VERSION}, the only one this runtime reads`);
  // The package's `world_save.json` first; the checks below also hold the rules it cannot say
  // (§14.4.1): unique instance ids and activation orders, each snapshot's own rules.
  const schemaErrors = worldSaveSchemaErrors(data);
  if (schemaErrors !== undefined) malformed(`does not validate against world_save.json: ${schemaErrors}`);
  only(data, 'world save', ['$schema', 'kind', 'version', 'contentVersion', 'captureTimestamp', 'scene', 'time', 'instances', 'extensions']);
  if (data.$schema !== undefined && typeof data.$schema !== 'string') malformed('$schema must be a string');
  if (typeof data.scene !== 'string') malformed('scene must be a string');
  if (typeof data.time !== 'number' || !Number.isFinite(data.time) || data.time < 0) malformed('time must be a time');
  if (data.contentVersion !== undefined && typeof data.contentVersion !== 'string') malformed('contentVersion must be a string');
  if (data.captureTimestamp !== undefined && !(typeof data.captureTimestamp === 'number' && Number.isFinite(data.captureTimestamp))) malformed('captureTimestamp must be a number');
  if (data.extensions !== undefined && !isObj(data.extensions)) malformed('Extensions must be an object');
  if (!Array.isArray(data.instances)) malformed('instances must be a list');
  const ids = new Set<string>();
  const orders = new Set<number>();
  (data.instances as unknown[]).forEach((i, n) => {
    const at = `instances[${n}]`;
    if (!isObj(i) || typeof i.instanceId !== 'string') return malformed(`${at} names no instanceId`);
    only(i, at, ['instanceId', 'controller', 'team', 'position', 'rotation', 'snapshot']);
    if (i.snapshot === undefined) malformed(`${at} has no snapshot`);
    if (ids.has(i.instanceId)) malformed(`instanceId ${JSON.stringify(i.instanceId)} is used twice`);
    ids.add(i.instanceId);
    for (const k of ['controller', 'team'] as const) if (i[k] !== undefined && typeof i[k] !== 'string') malformed(`${at}.${k} must be a string`);
    if (i.position !== undefined && !isVec(i.position, 3)) malformed(`${at}.position must be three numbers`);
    if (i.rotation !== undefined && !isVec(i.rotation, 4)) malformed(`${at}.rotation must be four numbers`);
    // A Rotation is the orientation of an anchor: with no Position there is none to orient.
    if (i.rotation !== undefined && i.position === undefined) malformed(`${at} has a rotation and no position`);
    checkSnapshot(i.snapshot, `instance ${JSON.stringify(i.instanceId)}`);
    if (i.snapshot.ownerActorId !== i.instanceId) malformed(`${at}: ownerActorId ${JSON.stringify(i.snapshot.ownerActorId)} is not the instanceId`);
    for (const r of i.snapshot.activeEffects) {
      if (isWaiting(r)) continue;
      if (r.activationOrder === undefined) malformed(`${at}: running record ${r.handle} has no activationOrder`);
      if (orders.has(r.activationOrder!)) malformed(`activationOrder ${r.activationOrder} is used twice`);
      orders.add(r.activationOrder!);
    }
  });
}

/**
 * Loads a world save (§14.6): checks the whole document, every snapshot included, then replaces the
 * world. Every instance the save lists is created again, in the order of `instances`, after the GCs
 * the host keeps outside the world in creation order, and restored from its snapshot; every
 * controller the world held ends with no event (`endQuietly`). The clock is set to `time`, each
 * instance takes its anchor, memberships come from the snapshots; no region is evaluated and
 * nothing is emitted. A load is accepted or refused as a whole: a refusal throws an
 * `InvalidSavedStateError` (§14.4.1) and leaves nothing of what it created. Requested while an
 * operation is open, or with the save of another scene of the data, it throws `load-too-early`
 * and changes nothing. `expectedTime`: the host's own count of tick time for the save (§14.6 rule
 * 10); a `time` that is not the same instant is refused (`clock-mismatch`).
 */
export function loadWorld(w: WorldState, data: unknown, expectedTime?: number): void {
  checkLoadAllowed(w.group);
  if (expectedTime !== undefined && !Number.isFinite(expectedTime)) throw new Error(`load: expectedTime must be a finite number, got ${expectedTime}`);
  checkWorldSave(data);
  const s = data;
  if (s.scene !== w.scene) {
    // A scene the data has is not an invalid saved state: this world holds another (§14.4, §14.4.1).
    if (w.game.byType.scene?.[s.scene])
      throw new UgasError('load-too-early', `load: the save is of scene ${JSON.stringify(s.scene)}, and this world holds ${JSON.stringify(w.scene)}: load it into a world of that scene (§14.4)`);
    refuse('unknown-reference', `the save is of scene ${JSON.stringify(s.scene)}, which the data does not have`);
  }
  const configs = w.game.byType.gameplay_controller ?? {};
  for (const i of s.instances) {
    // An entry with Controller is created from it, also when the scene has a placement of its id (§14.6 rule 2).
    if (i.controller === undefined && w.isPlacement(i.instanceId)) continue;
    // An entry with no Controller is read as a placement; the scene has none of that id (§14.4.1 "a placement").
    if (i.controller === undefined) refuse('unknown-reference', `instance ${JSON.stringify(i.instanceId)} names no controller, and scene ${JSON.stringify(w.scene)} has no placement of that id`);
    if (!configs[i.controller!]) refuse('unknown-reference', `instance ${JSON.stringify(i.instanceId)}: no controller configuration ${JSON.stringify(i.controller)}`);
  }

  // §14.6 rule 10: the host's own count of time is the clock the save was captured at. Checked
  // before any instance is created, so a refusal calls nothing of the host's (§14.4.1).
  if (expectedTime !== undefined && !sameInstant(expectedTime, s.time))
    refuse('clock-mismatch', `the save's time is ${s.time} and the host expects ${expectedTime}: the next advance would run every execution due between them (§14.6)`);

  // The GCs the host keeps outside the world on its clock: the other members of its group (§14.6 rule 11).
  const outsideNow = () => w.group.controllers.filter((m) => !w.instances.some((i) => i.gc === m));
  let outside = outsideNow();
  // Creates the instances, plans and checks them, and installs them into the created controllers.
  // Everything the created controllers consume is put back when the load is refused (§14.4.1).
  const build = () => {
    const mark = w.group.mark();
    try {
      // Created in the order of `instances`, each a new controller given its Seed again (rule 8); they
      // join the group after its members, so after the GCs outside the world in creation order.
      const list = s.instances.map((i) => w.create(i.instanceId, i.controller, i.team));
      const ids = new Map(list.map((i) => [i.id, i]));
      // An instigatorGC names an instance of the save first, then a GC outside the world on its clock
      // that the host names so (`WorldOptions.actorId`); any other name is a GC that no longer exists.
      const actor = (id: string) => ids.get(id)?.gc ?? outside.find((m) => w.actorId?.(m) === id);
      const plans = new Map<string, RestorePlan>();
      s.instances.forEach((saved, n) => {
        const inst = list[n]!;
        plans.set(inst.id, planRestore(inst.gc, saved.snapshot, {
          ownerActorId: inst.id, attributeSets: attributeSetsOf(w.game, inst.controller), actor, regions: w.regions,
        }, s.time, `instance ${JSON.stringify(inst.id)}`));
      });
      // §14.4 step 6: a record reads late, as its Source, a GC outside the world, which the save does
      // not restore: no copy of the save is compared.
      const outsideSet = new Set(outside);
      if ([...plans.values()].some((p) => [...p.lateSources].some((g) => outsideSet.has(g))))
        for (const p of plans.values()) p.expected.clear();

      // Input is not saved (§14.2): the controllers' held inputs start released.
      for (const p of plans.values()) p.checkpoint.abilities.heldInputs = [];
      // §14.6 rule 3: the restored instances of every controller rank by activationOrder, after every
      // instance active on a GC outside the world; the generated effects, which have no rank, after them.
      const ranked = [...plans.values()].flatMap((p) => p.ranked).sort((a, b) => a.order! - b.order!);
      for (const x of ranked) x.entry.order = w.group.nextOrder();
      for (const p of plans.values()) {
        for (const e of p.checkpoint.effects) if (e.state === 'active' && e.order < 0) e.order = w.group.nextOrder();
        const active = p.checkpoint.effects.filter((e) => e.state === 'active').sort((a, b) => a.order - b.order);
        p.checkpoint.effects = [...active, ...p.checkpoint.effects.filter((e) => e.state === 'queued')];
      }
      // Installed into the created controllers only: a refusal discards them (§14.4.1).
      installPlans([...plans.values()], true, list.map((i) => i.gc), () => {});
      return { list, plans, mark };
    } catch (e) {
      w.group.rewind(mark);
      throw e;
    }
  };
  // §14.6 rule 10: a refused load closes nothing. Whether the save is accepted does not depend on the
  // GCs outside the world, so it is checked first and everything it created is put back.
  w.group.rewind(build().mark);
  // Accepted: the instant is closed first for the GCs outside the world on its clock, as a capture
  // closes it (§14.2). Their events due now are events of the instant before the load, processed
  // while the instances the load replaces still exist and before the load takes any handle or order.
  GameplayController.flushTogether(outside);
  // The flush may have ended a GC: the world and the GCs outside it are read again.
  const oldList = [...w.instances];
  const replaced = new Set(oldList.map((i) => i.gc));
  outside = outsideNow();
  const { list, plans } = build();

  // Accepted. Seen from a GC outside the world, every controller the load ends no longer exists (rule 11): an
  // effect one of them instigated has no instigator, and its late Source reads keep the value just
  // before the load. Then they end, quietly (rule 4).
  for (const m of outside) m.detachFrom(replaced);
  for (const inst of oldList) {
    w.attemptIds.set(inst.id, inst.gc.knownAttemptIds());
    inst.gc.endQuietly();
  }
  // The attempt IDs of an identity stay used across the controllers that bear it (§8.8.1).
  for (const inst of list) {
    const used = w.attemptIds.get(inst.id);
    if (used) inst.gc.adoptAttemptIds(used);
  }
  w.group.resetClock(s.time);
  // One clock (§14.6 rule 10): a GC the host keeps outside the world on the world's clock is on it
  // after the load too. It is moved to Time, not advanced to it: every tick-time deadline on it keeps
  // the time it had left, and nothing executes or expires because of the move.
  for (const m of outside) m.moveClock(s.time);
  w.anchors.poses.clear();
  for (const i of s.instances) if (i.position) w.anchors.set(i.instanceId, i.position, i.rotation ?? [0, 0, 0, 1]);
  for (const r of w.regions) r.members.clear();
  // Region membership maps are kept in instance order, as an evaluation fills them.
  for (const inst of list)
    for (const m of plans.get(inst.id)!.regions) w.regions.find((r) => r.name === m.region)!.members.set(inst.id, m.handles);
  w.setInstances(list);
  // §14.3.6: a snapshot's controller stream, as it is; none leaves the stream of the created
  // controller's Seed, with no word drawn (rule 8).
  s.instances.forEach((saved, n) => keepControllerStream(list[n]!.gc, saved.snapshot.stream));
  const ext = s.extensions?.[WORLD_SAVE_EXTENSION];
  const tick = isObj(ext) && Number.isInteger(ext.Tick) && (ext.Tick as number) >= 0 ? ext.Tick as number : 0;
  w.install({ tick });
}
