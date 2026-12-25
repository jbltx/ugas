// Comparing observations with core expectations, after the run (conformance/core/README.md,
// "Tolerance"). Mirrors the spec's scripts/run_core_conformance.py.
import { checkSnapshot, isWaiting, type AttributeSetLayout, type GCSnapshot } from '../persistence.ts';
import { checkWorldSave } from '../world-save.ts';
import type { CoreExpectation, CoreObservation, CoreScenario } from './types.ts';

/** The corpus's own tolerance, and the floor of any other. */
export const TOL = 1e-9;

export interface Tolerance { relTol: number; absTol: number }

const DEFAULT: Tolerance = { relTol: TOL, absTol: TOL };

/** One differing field: `path` such as `current.Health`, `tags.State.Burning`, `count`, `sequence[2].at`. */
export interface Diff { path: string; expected: unknown; observed: unknown }

const isNum = (v: unknown): v is number => typeof v === 'number';
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
/** A missing observed value is `null`, so it survives JSON. */
const seen = (v: unknown): unknown => (v === undefined ? null : v);

/** Within `absTol` absolute or `relTol` relative, whichever is larger. A boolean is never a number. */
export function numbersEqual(actual: unknown, expected: number, tol: Tolerance = DEFAULT): boolean {
  if (!isNum(actual) || !Number.isFinite(actual)) return false;
  const bound = Math.max(tol.relTol * Math.max(Math.abs(actual), Math.abs(expected)), tol.absTol);
  return Math.abs(actual - expected) <= bound;
}

const intEqual = (actual: unknown, expected: number) =>
  isNum(actual) && Number.isInteger(actual) && actual === expected;

/** The value part of an expectation: what it asserts, without what locates it. */
export function expectedValue(exp: CoreExpectation): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const e = exp as unknown as Record<string, unknown>;
  for (const k of ['current', 'base', 'tags', 'all_tags', 'has_tags', 'count', 'outcome', 'targets', 'reason', 'sequence', 'cues', 'affordable', 'active', 'removed', 'effects', 'grants',
    'issues_grant_handles', 'list', 'expirations', 'copies', 'activation_order', 'capture_timestamp', 'last_handles', 'stream'])
    if (e[k] !== undefined) out[k] = e[k];
  return out;
}

/**
 * The comparison of one expectation with its observation: structured `diffs`, one per differing
 * field, and the `problems` the conformance scoreboard prints. Both are empty on a pass. `sets` is
 * the Attribute Sets a snapshot of the scenario holds (driver.ts `snapshotSets`): a `saved` check
 * compares the document's set names and each set's attribute names with them.
 */
export function judgeCoreExpectation(exp: CoreExpectation, obs: unknown, tol: Tolerance = DEFAULT,
  sets?: readonly AttributeSetLayout[], scenario?: CoreScenario): { diffs: Diff[]; problems: string[] } {
  if (!isObj(obs))
    return { diffs: [{ path: '', expected: expectedValue(exp), observed: seen(obs) }],
      problems: [`observation must be an object, got ${JSON.stringify(obs)}`] };
  const diffs: Diff[] = [];
  const problems: string[] = [];
  const diff = (path: string, want: unknown, got: unknown) => {
    diffs.push({ path, expected: want, observed: seen(got) });
    problems.push(`${path}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  };
  const exact = (path: string, want: unknown, got: unknown) => { if (got !== want) diff(path, want, got); };
  switch (exp.check) {
    case 'state':
      for (const key of ['current', 'base', 'tags', 'all_tags'] as const) {
        const want = exp[key];
        if (!want) continue;
        const got = obs[key];
        if (!isObj(got)) {
          diffs.push({ path: key, expected: want, observed: seen(got) });
          problems.push(`${key}: missing from the observation`);
          continue;
        }
        const isExact = key === 'tags' || key === 'all_tags';
        for (const [name, w] of Object.entries(want)) {
          const g = Object.hasOwn(got, name) ? got[name] : undefined;
          const ok = isExact ? intEqual(g, w) : numbersEqual(g, w, tol);
          if (!ok) diff(`${key}.${name}`, w, g);
        }
      }
      // has_tags: each listed tag held whatever its count, its AllTagCounts entry at least 1 (§7.2, §7.3).
      if (exp.has_tags) {
        const got = obs.all_tags;
        if (!isObj(got)) {
          diffs.push({ path: 'has_tags', expected: exp.has_tags, observed: seen(got) });
          problems.push('has_tags: all_tags missing from the observation');
        } else for (const tag of exp.has_tags) {
          const g = Object.hasOwn(got, tag) ? got[tag] : undefined;
          if (!(isNum(g) && Number.isInteger(g) && g >= 1)) {
            diffs.push({ path: `has_tags.${tag}`, expected: 'held (AllTagCounts at least 1)', observed: seen(g) });
            problems.push(`has_tags.${tag}: expected the tag held, got an AllTagCounts of ${JSON.stringify(g)}`);
          }
        }
      }
      break;
    case 'executions':
      // A reported count asserts nothing: the advance pass compares it with the run's other observations.
      if (exp.report) { if (!isNum(obs.count) || !Number.isInteger(obs.count)) diff('count', 'an integer', obs.count); }
      else if (exp.count === undefined || !intEqual(obs.count, exp.count)) diff('count', exp.count ?? null, obs.count);
      break;
    case 'application':
      exact('outcome', exp.outcome, obs.outcome);
      // An area application's targets, in order, each with its controller and outcome (§17.3).
      if (exp.targets !== undefined) {
        const got = obs.targets;
        const same = Array.isArray(got) && got.length === exp.targets.length &&
          exp.targets.every((w, i) => isObj(got[i]) && got[i].controller === w.controller && got[i].outcome === w.outcome);
        if (!same) diff('targets', exp.targets, got);
      }
      break;
    case 'activation':
      exact('outcome', exp.outcome, obs.outcome);
      break;
    case 'events': {
      const got = obs.sequence;
      const want = exp.sequence;
      const ok = Array.isArray(got) && got.length === want.length &&
        want.every((w, i) => isObj(got[i]) && got[i].event === w.event && numbersEqual(got[i].at, w.at, tol));
      if (ok) break;
      // One problem for the whole sequence (the scoreboard's form); a diff per differing element.
      problems.push(`sequence: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
      if (!Array.isArray(got)) { diffs.push({ path: 'sequence', expected: want, observed: seen(got) }); break; }
      for (let i = 0; i < Math.max(want.length, got.length); i++) {
        const w = want[i];
        const g: unknown = got[i];
        if (w === undefined || !isObj(g)) { diffs.push({ path: `sequence[${i}]`, expected: seen(w), observed: seen(g) }); continue; }
        if (g.event !== w.event) diffs.push({ path: `sequence[${i}].event`, expected: w.event, observed: seen(g.event) });
        if (!numbersEqual(g.at, w.at, tol)) diffs.push({ path: `sequence[${i}].at`, expected: w.at, observed: seen(g.at) });
      }
      break;
    }
    case 'cues': {
      // Every notification in the order sent, compared exactly; `at` within the tolerance; `effect`
      // only when the expected entry has it (README, "cues").
      const got = obs.sequence;
      const want = exp.sequence;
      const same = (g: unknown, w: (typeof want)[number]) => isObj(g) && Object.keys(g).length === 4 &&
        g.cue === w.cue && g.type === w.type && (w.effect === undefined || g.effect === w.effect) && numbersEqual(g.at, w.at, tol);
      if (Array.isArray(got) && got.length === want.length && want.every((w, i) => same(got[i], w))) break;
      problems.push(`sequence: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
      if (!Array.isArray(got)) { diffs.push({ path: 'sequence', expected: want, observed: seen(got) }); break; }
      for (let i = 0; i < Math.max(want.length, got.length); i++)
        if (want[i] === undefined || !same(got[i], want[i]!)) diffs.push({ path: `sequence[${i}]`, expected: seen(want[i]), observed: seen(got[i]) });
      break;
    }
    case 'active_cues': {
      // What GetActiveCues returns, in order; `effect` and `level` (an integer) only when the expected
      // entry has them (README, "active_cues").
      const got = obs.cues;
      const want = exp.cues;
      const same = (g: unknown, w: (typeof want)[number]) => isObj(g) && Object.keys(g).length === 3 &&
        g.cue === w.cue && (w.effect === undefined || g.effect === w.effect) && (w.level === undefined || intEqual(g.level, w.level));
      if (!(Array.isArray(got) && got.length === want.length && want.every((w, i) => same(got[i], w)))) diff('cues', want, got);
      break;
    }
    case 'affordable':
      exact('affordable', exp.affordable, obs.affordable);
      break;
    case 'active':
      exact('active', exp.active, obs.active);
      break;
    case 'ungrant':
      exact('removed', exp.removed, obs.removed);
      break;
    case 'scene':
      exact('loaded', exp.loaded, obs.loaded);
      break;
    case 'grants':
      // The whole list in grant order; handle numbers never appear (README, "grants").
      if (!grantsEqual(exp.grants, obs.grants)) diff('grants', exp.grants, obs.grants);
      break;
    case 'saved': {
      // What the document is (README, "World saves"): a world save in a scene scenario; with several
      // controllers and no scene, the snapshot of the controller its save names; else the one controller's.
      const kind = scenario ? savedKind(scenario, exp.save) : undefined;
      if (kind?.world) judgeWorldSaved(exp, obs.document, tol, diff, problems, scenario!);
      else if (kind?.owner !== undefined) judgeSaved(exp, obs.document, tol, diff, problems, kind.sets ?? sets, kind.owner);
      else judgeSaved(exp, obs.document, tol, diff, problems, sets);
      break;
    }
    case 'load':
      exact('outcome', exp.outcome, obs.outcome);
      exact('reason', seen(exp.reason), seen(obs.reason));
      break;
    case 'advance':
      exact('outcome', exp.outcome, obs.outcome);
      exact('reason', seen(exp.reason), seen(obs.reason));
      if (exp.issues_grant_handles !== undefined) exact('issues_grant_handles', exp.issues_grant_handles, obs.issues_grant_handles);
      break;
    case 'missed': {
      // In order; `first_at` and `period` within the tolerance, the rest exactly (README, "missed").
      const got = obs.list;
      if (exp.report || exp.list === undefined) {
        // A reported list: each entry needs its `effect` and a positive `count` (README, "report").
        const ok = Array.isArray(got) && got.every((g) => isObj(g) && typeof g.effect === 'string' && isNum(g.count) && Number.isInteger(g.count) && g.count > 0);
        if (!ok) diff('list', 'entries with an effect and a positive count', got);
        break;
      }
      const want = exp.list;
      const ok = Array.isArray(got) && got.length === want.length && want.every((w, i) => {
        const g: unknown = got[i];
        return isObj(g) && g.owner === w.owner && g.effect === w.effect && g.apply === w.apply && numbersEqual(g.first_at, w.first_at, tol) &&
          numbersEqual(g.period, w.period, tol) && intEqual(g.count, w.count) && g.on_application === w.on_application;
      });
      if (!ok) diff('list', want, got);
      // Optional second list (MissedExpiration): in order, `at` within the tolerance, the rest exactly.
      if (exp.expirations !== undefined) {
        const wx = exp.expirations, gx = obs.expirations;
        const same = Array.isArray(gx) && gx.length === wx.length && wx.every((w, i) => {
          const g: unknown = gx[i];
          return isObj(g) && g.owner === w.owner && g.effect === w.effect && g.apply === w.apply && numbersEqual(g.at, w.at, tol) &&
            Array.isArray(g.effects) && g.effects.length === w.effects.length && w.effects.every((n, k) => (g.effects as unknown[])[k] === n);
        });
        if (!same) diff('expirations', wx, gx);
      }
      break;
    }
  }
  return { diffs, problems };
}

/**
 * The fields of an expected record a `saved` check compares (README, "Expectations"); `handle`,
 * `activationOrder` and `sourceLastValues` are never compared. `queueIndex` is written flat.
 */
const RECORD_FIELDS = ['effectClass', 'durationPolicy', 'level', 'instigatorGC', 'sourceAbility', 'remainingDuration',
  'periodicState', 'queueIndex', 'capturedAttributes', 'setByCallerMagnitudes', 'stream', 'grantHandles'] as const;
/** Integer record fields, compared exactly; every other number within the tolerance. */
const INTEGER_FIELDS = new Set(['level', 'executionCount', 'queueIndex']);

function valuesEqual(want: unknown, got: unknown, tol: Tolerance, key: string): boolean {
  if (isObj(want)) {
    if (!isObj(got)) return false;
    const w = Object.keys(want), g = Object.keys(got);
    return w.length === g.length && w.every((k) => Object.hasOwn(got, k) && valuesEqual(want[k], got[k], tol, k));
  }
  if (isNum(want)) return INTEGER_FIELDS.has(key) ? intEqual(got, want) : numbersEqual(got, want, tol);
  if (Array.isArray(want)) return Array.isArray(got) && got.length === want.length && want.every((w, i) => valuesEqual(w, got[i], tol, key));
  return got === want;
}

/** A `saved` check: a well-formed snapshot (§14.4.1 rules that need no game data), then `base` and `effects`. */
function judgeSaved(exp: Extract<CoreExpectation, { check: 'saved' }>, doc: unknown, tol: Tolerance,
  diff: (path: string, want: unknown, got: unknown) => void, problems: string[], sets?: readonly AttributeSetLayout[], owner = 'controller'): void {
  try {
    checkSnapshot(doc, 'document');
  } catch (e) {
    diff('document', 'a GCSnapshot', doc);
    problems.push(`document: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  if (doc.ownerActorId !== owner) diff('document.ownerActorId', owner, doc.ownerActorId);
  if (sets) {
    const names = doc.attributeSets.map((x) => x.name);
    const want = sets.map((x) => x.name);
    if (names.length !== want.length || names.some((n, i) => n !== want[i])) diff('document.attributeSets', want, names);
    else sets.forEach((x, i) => {
      const held = doc.attributeSets[i]!.attributes.map((a) => a.name).sort();
      const wanted = [...x.attributes].sort();
      if (held.length !== wanted.length || held.some((n, k) => n !== wanted[k])) diff(`document.attributeSets.${x.name}`, wanted, held);
    });
  }
  // What an advance changes (§14.5).
  if (exp.copies !== undefined) {
    const copies = doc.attributeSets.some((set) => set.attributes.some((a) => a.currentValue !== undefined));
    if (copies !== exp.copies) diff('copies', exp.copies, copies);
  }
  if (exp.activation_order !== undefined) {
    const running = doc.activeEffects.filter((r) => !isWaiting(r));
    const ok = exp.activation_order ? running.every((r) => r.activationOrder !== undefined) : running.every((r) => r.activationOrder === undefined);
    if (!ok) diff('activation_order', exp.activation_order, running.map((r) => r.activationOrder ?? null));
  }
  if (exp.capture_timestamp !== undefined) {
    const got = doc.captureTimestamp ?? null;
    if (exp.capture_timestamp === null ? got !== null : !numbersEqual(got, exp.capture_timestamp, tol)) diff('capture_timestamp', exp.capture_timestamp, got);
  }
  if (exp.last_handles !== undefined) {
    for (const [key, field] of [['effect', 'lastEffectHandle'], ['grant', 'lastGrantHandle']] as const) {
      const want = exp.last_handles[key];
      if (want === undefined) continue;
      const raw = doc[field];
      const got = raw === undefined ? null : Number(raw);
      if (want === null ? got !== null : !intEqual(got, want)) diff(`last_handles.${key}`, want, got);
    }
  }
  // The controller stream (§14.3.6): State and Draws exactly, Profile and Increment not.
  if (exp.stream !== undefined) judgeStream('stream', exp.stream, doc.stream, diff);
  if (exp.base) {
    const bases = new Map(doc.attributeSets.flatMap((set) => set.attributes.map((a) => [a.name, a.baseValue] as const)));
    for (const [name, w] of Object.entries(exp.base)) if (!numbersEqual(bases.get(name), w, tol)) diff(`base.${name}`, w, bases.get(name));
  }
  // Grant order is ascending Handle (§8.1, §14.2), and a record's grantHandles are in declaration order.
  const handles = doc.grantedAbilities.map((g) => Number(g.handle));
  if (handles.some((h, i) => i > 0 && h <= handles[i - 1]!)) diff('document.grantedAbilities', 'grant order (ascending handle)', handles);
  for (const r of doc.activeEffects as unknown as { handle: string; grantHandles?: string[] }[]) {
    const held = (r.grantHandles ?? []).map(Number);
    if (held.some((h, i) => i > 0 && h <= held[i - 1]!)) diff(`document.activeEffects[${r.handle}].grantHandles`, 'ascending', held);
  }
  if (exp.grants) {
    const got = doc.grantedAbilities.map(({ handle: _, ...g }) => g);
    if (!grantsEqual(exp.grants, got)) diff('grants', exp.grants, got);
  }
  if (exp.effects) {
    const got = doc.activeEffects as unknown as Record<string, unknown>[];
    if (got.length !== exp.effects.length) {
      diff('effects', exp.effects.map((r) => r.effectClass), got.map((r) => r.effectClass));
      return;
    }
    exp.effects.forEach((w, i) => {
      const g = got[i]!;
      for (const field of RECORD_FIELDS) {
        const key = field === 'queueIndex' ? 'executionPolicyState' : field;
        const want = field === 'queueIndex' ? (w.queueIndex === undefined ? undefined : { queueIndex: w.queueIndex }) : w[field];
        if (key === 'stream') {
          // Left out asserts nothing; null: the record has none.
          if (want === null) { if (Object.hasOwn(g, key)) diff(`effects[${i}].stream`, null, g[key]); }
          else if (want !== undefined) judgeStream(`effects[${i}].stream`, want, g[key], diff);
        } else if (want === undefined) {
          if (Object.hasOwn(g, key)) diff(`effects[${i}].${key}`, null, g[key]);
        } else if (key === 'grantHandles') {
          // A count: the handle numbers are the runtime's.
          const n = Array.isArray(g[key]) ? (g[key] as unknown[]).length : undefined;
          if (n !== want) diff(`effects[${i}].grantHandles`, want, n);
        } else if (!valuesEqual(want, g[key], tol, key)) diff(`effects[${i}].${key}`, want, g[key]);
      }
    });
  }
}

/**
 * A saved stream (§9.5.1, §14.3.6) against `{ State, Draws }`: `state` as decimal text and `draws`
 * as an integer, both exactly; `profile` and `increment` are not compared.
 */
function judgeStream(path: string, want: unknown, got: unknown, diff: (path: string, want: unknown, got: unknown) => void): void {
  const w = want as { state?: unknown; draws?: unknown };
  if (!isObj(got)) { diff(path, want, got ?? null); return; }
  if (got.state !== w.state) diff(`${path}.state`, w.state, got.state);
  if (!intEqual(got.draws, w.draws as number)) diff(`${path}.draws`, w.draws, got.draws);
}

/** Two grant lists: the same entries in the same order, each with the same keys and values. */
function grantsEqual(want: readonly unknown[], got: unknown): boolean {
  if (!Array.isArray(got) || got.length !== want.length) return false;
  return want.every((w, i) => {
    const g: unknown = got[i];
    if (!isObj(w) || !isObj(g)) return false;
    const wk = Object.keys(w), gk = Object.keys(g);
    return wk.length === gk.length && wk.every((k) => Object.hasOwn(g, k) && (k === 'level' ? intEqual(g[k], w[k] as number) : g[k] === w[k]));
  });
}

/** Differences between one core expectation and its observation; empty means pass. */
export function compareCoreExpectation(exp: CoreExpectation, obs: unknown, tol: Tolerance = DEFAULT,
  sets?: readonly AttributeSetLayout[], scenario?: CoreScenario): string[] {
  return judgeCoreExpectation(exp, obs, tol, sets, scenario).problems;
}

const hasScene = (s: CoreScenario) => s.world?.scene !== undefined || s.pack?.scene !== undefined;

/**
 * What the document of save `name` is: a world save in a scene scenario; with several controllers
 * and no scene, the snapshot of the controller its `save` entry names (`owner`), whose one set in an
 * inline world is `attributes` with that controller's attributes; undefined for one controller.
 */
function savedKind(s: CoreScenario, name: string): { world?: true; owner?: string; sets?: AttributeSetLayout[] } | undefined {
  if (hasScene(s)) return { world: true };
  if (!s.world?.controllers && !s.pack?.controllers) return undefined;
  const owner = s.timeline.find((e) => e.save === name)?.controller;
  if (owner === undefined) return undefined;
  const entry = s.world?.controllers?.find((c) => c.id === owner);
  return { owner, ...(entry && { sets: [{ name: 'attributes', attributes: entry.attributes.map((a) => (a as { name: string }).name) }] }) };
}

/**
 * The one set of an instance of an inline scene world (README, "World saves"): `attributes`, with
 * the attributes of its placement's configuration, or of the configuration its entry names.
 * Undefined for a pack world, whose sets are its configurations'.
 */
function inlineInstanceSets(s: CoreScenario, entry: { instanceId: string; controller?: string }): AttributeSetLayout[] | undefined {
  if (!s.world) return undefined;
  const placement = ((s.world.scene?.placements ?? []) as { instanceId?: string; controller?: string }[]).find((p) => p.instanceId === entry.instanceId);
  const config = (s.world.configurations ?? []).find((c) => c.name === (placement?.controller ?? entry.controller));
  return config && [{ name: 'attributes', attributes: config.attributes.map((a) => (a as { name: string }).name) }];
}

/**
 * A `saved` check of a world save (README, "World saves"; the spec runner's `saved_problems`): a
 * well-formed world save of the scenario's scene; without `controller` its `time`, `instances`,
 * `order`, `copies` and `capture_timestamp`; with `controller` that instance's snapshot, read as one
 * controller's (its id as owner) with `regions`.
 */
function judgeWorldSaved(exp: Extract<CoreExpectation, { check: 'saved' }>, doc: unknown, tol: Tolerance,
  diff: (path: string, want: unknown, got: unknown) => void, problems: string[], s: CoreScenario): void {
  try {
    checkWorldSave(doc);
  } catch (e) {
    diff('document', 'a WorldSave', doc);
    problems.push(`document: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  const scene = s.world?.scene ?? s.pack?.scene;
  const sceneName = typeof scene === 'string' ? scene : (scene as { name?: string } | undefined)?.name;
  if (sceneName !== undefined && doc.scene !== sceneName) diff('document.scene', sceneName, doc.scene);
  if (exp.controller !== undefined) {
    const entry = doc.instances.find((i) => i.instanceId === exp.controller);
    if (!entry) { diff('document.instances', `an instance ${exp.controller}`, doc.instances.map((i) => i.instanceId)); return; }
    judgeSaved(exp, entry.snapshot, tol, diff, problems, inlineInstanceSets(s, entry), entry.instanceId);
    if (exp.regions !== undefined) judgeRegions(exp.regions, entry.snapshot, diff);
    return;
  }
  if (exp.time !== undefined && !numbersEqual(doc.time, exp.time, tol)) diff('time', exp.time, doc.time);
  if (exp.instances !== undefined) {
    const got = doc.instances;
    if (got.length !== exp.instances.length || got.some((g, i) => g.instanceId !== exp.instances![i]!.id))
      diff('instances', exp.instances.map((w) => w.id), got.map((g) => g.instanceId));
    else exp.instances.forEach((w, i) => {
      const g = got[i]!;
      if (w.position !== undefined) {
        const have = g.position ?? null;
        const ok = w.position === null ? have === null : have !== null && w.position.every((x, d) => numbersEqual(have[d], x, tol));
        if (!ok) diff(`instances.${w.id}.position`, w.position, have);
      }
      if ((g.controller ?? null) !== (w.controller ?? null)) diff(`instances.${w.id}.controller`, w.controller ?? null, g.controller ?? null);
      if ((g.team ?? null) !== (w.team ?? null)) diff(`instances.${w.id}.team`, w.team ?? null, g.team ?? null);
    });
  }
  if (exp.order !== undefined) {
    const got = doc.instances.flatMap((i) => i.snapshot.activeEffects.filter((r) => !isWaiting(r))
      .map((r) => ({ rank: r.activationOrder ?? -1, controller: i.instanceId, effect: r.effectClass })))
      .sort((a, b) => a.rank - b.rank).map(({ controller, effect }) => ({ controller, effect }));
    if (got.length !== exp.order.length || got.some((g, i) => g.controller !== exp.order![i]!.controller || g.effect !== exp.order![i]!.effect))
      diff('order', exp.order, got);
  }
  if (exp.copies !== undefined) {
    const copies = doc.instances.some((i) => i.snapshot.attributeSets.some((set) => set.attributes.some((a) => a.currentValue !== undefined)));
    if (copies !== exp.copies) diff('copies', exp.copies, copies);
  }
  if (exp.capture_timestamp !== undefined) {
    // The world save and every snapshot in it carry the value, or none has one.
    const want = exp.capture_timestamp;
    const held: [string, number | null][] = [['document', doc.captureTimestamp ?? null],
      ...doc.instances.map((i): [string, number | null] => [`instances.${i.instanceId}`, i.snapshot.captureTimestamp ?? null])];
    for (const [where, have] of held)
      if (want === null ? have !== null : !numbersEqual(have, want, tol)) diff(`capture_timestamp (${where})`, want, have);
  }
}

/** The `regions` of a `saved` check against a snapshot's `regions`: each handle read as a position in `activeEffects`. */
function judgeRegions(want: readonly { region: string; appliedEffects: number[] }[], snap: GCSnapshot,
  diff: (path: string, want: unknown, got: unknown) => void): void {
  const at = new Map(snap.activeEffects.map((r, i) => [r.handle, i]));
  const got = (snap.regions ?? []).map((m) => ({ region: m.region, appliedEffects: m.appliedEffects.map((h) => at.get(h) ?? null) }));
  if (JSON.stringify(got) !== JSON.stringify(want)) diff('regions', want, got);
}

/**
 * All differences for one core scenario; empty means pass. `sets` as for `judgeCoreExpectation`;
 * an inline world with one controller has its own (one set, `attributes`, with its attributes).
 */
export function compareCore(scenario: CoreScenario, observations: readonly CoreObservation[], tol: Tolerance = DEFAULT,
  sets: readonly AttributeSetLayout[] | undefined = inlineSets(scenario)): string[] {
  if (!Array.isArray(observations) || observations.length !== scenario.expect.length)
    return [`expected ${scenario.expect.length} observations, got ${Array.isArray(observations) ? observations.length : 'none'}`];
  return scenario.expect.flatMap((e, i) =>
    compareCoreExpectation(e, observations[i], tol, sets, scenario).map((p) => `expect[${i}] ${e.check}: ${p}`));
}

/** The one Attribute Set of an inline world's snapshot (README, "Saves and restores"), or undefined. */
function inlineSets(s: CoreScenario): AttributeSetLayout[] | undefined {
  if (!s.world || s.world.controllers || s.world.scene) return undefined;
  return [{ name: 'attributes', attributes: (s.world.attributes ?? []).map((a) => (a as { name: string }).name) }];
}
