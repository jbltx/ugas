import bundle from '@ugas/spec/schemas/bundle.json' with { type: 'json' };
import { schemaType } from '@ugas/spec/references';
import { UgasError, wrongKind } from './errors.ts';
import type { Game } from './game.ts';

export interface MoveKeys {
  up: string;
  down: string;
  left: string;
  right: string;
}

const WASD: MoveKeys = { up: 'Key.W', down: 'Key.S', left: 'Key.A', right: 'Key.D' };

/** The runtime's platform (§11.5). */
const PLATFORM = 'PC';

/**
 * The game's input mappings, grouped by (`actionSet`, `platform`) pair; a mapping with no `platform`
 * has the pair key `undefined`. A game has at most one mapping per pair: a repeated pair is an
 * authoring error and none of its mappings apply. Sets in order of their first mapping.
 */
function mappingPairs(game: Game): Map<string, Map<string | undefined, any[]>> {
  const pairs = new Map<string, Map<string | undefined, any[]>>();
  for (const { entity } of game.entities) {
    if (schemaType(entity) !== 'input_mapping') continue;
    const perSet = pairs.get(entity.actionSet) ?? new Map<string | undefined, any[]>();
    pairs.set(entity.actionSet, perSet);
    const platform = entity.platform as string | undefined;
    perSet.set(platform, [...(perSet.get(platform) ?? []), entity]);
  }
  return pairs;
}

/** Move keys from the game's PC input_mapping (compositeInputs of the `Move` binding), else WASD. */
export function moveKeys(game: Game): MoveKeys {
  for (const perSet of mappingPairs(game).values()) {
    const mappings = perSet.get(PLATFORM) ?? [];
    if (mappings.length !== 1) continue;
    const entity = mappings[0];
    const c = (entity.bindings ?? []).find((b: any) => b.action === 'Move')?.compositeInputs;
    if (c?.up && c.down && c.left && c.right) {
      return { up: c.up.input, down: c.down.input, left: c.left.input, right: c.right.input };
    }
  }
  return WASD;
}

/** A raw input value: a number, or the components of a vector Device Input (§11.10 "Vector inputs"). */
export type RawValue = number | readonly number[];

/** The component inputs of a vector value: `Gamepad.LeftStick`, [x, y] -> `.X` x, `.Y` y. */
export function rawComponents(input: string, value: RawValue): [string, number][] {
  if (typeof value === 'number') return [[input, value]];
  return value.map((c, i): [string, number] => [`${input}.${'XYZ'[i]}`, c]);
}

/** Throws unless `value` is a finite number or an array of 2 or 3 finite numbers. */
export function checkRawValue(value: unknown, where: string): asserts value is RawValue {
  const finite = (c: unknown) => typeof c === 'number' && Number.isFinite(c);
  if (finite(value)) return;
  if (Array.isArray(value) && (value.length === 2 || value.length === 3) && value.every(finite)) return;
  throw new Error(`${where}: value must be a finite number or an array of 2 or 3 finite numbers`);
}

/** Seam 2: raw input values by name ('Key.W' -> 1). A vector sets its `.X`, `.Y` (and `.Z`) inputs. */
export class RawInput {
  readonly values = new Map<string, number>();

  set(input: string, value: RawValue): void {
    for (const [name, c] of rawComponents(input, value)) {
      if (c === 0) this.values.delete(name);
      else this.values.set(name, c);
    }
  }

  get(input: string): number {
    return this.values.get(input) ?? 0;
  }

  /** The Axis2D `Move` value [x, y], normalised when longer than 1. */
  move(keys: MoveKeys): [number, number] {
    const x = this.get(keys.right) - this.get(keys.left);
    const y = this.get(keys.up) - this.get(keys.down);
    const len = Math.hypot(x, y);
    return len > 1 ? [x / len, y / len] : [x, y];
  }
}

// ------------------------------------------------------------------ actions (§11.2, §11.3, §11.5)

export type TriggerBehavior = 'OnPressed' | 'OnReleased' | 'WhileHeld' | 'OnTap' | 'OnDoubleTap';

export interface ActionDefinition {
  name: string;
  valueType: string;
  trigger: TriggerBehavior;
  /** `consumeInput` (§11.2), default true. */
  consume?: boolean;
  /** `tapThreshold` in seconds (schema default 0.2): the longest press a tap counts, inclusive (§11.2 "Taps"). */
  tapThreshold?: number;
  /** `doubleTapWindow` in seconds (schema default 0.3): first tap's release to second tap's press, inclusive. */
  doubleTapWindow?: number;
}

export interface ActionSetDefinition {
  name: string;
  actions: string[];
  priority: number;
  exclusive: boolean;
  requiredTags: string[];
  blockedTags: string[];
  /** `inputBuffer` (§11.7), present when `enabled`: window in seconds and maximum entries. */
  buffer?: { window: number; max: number };
}

/** A trigger or held-state change of one action, in the order the router produced it. */
export type ActionEdge =
  | { kind: 'trigger'; action: string; set?: string; byInput?: boolean }
  | { kind: 'held'; action: string; held: boolean };

/** A scalar step of a one-component binding's modifier pipeline (§11.6). */
type Step = (v: number) => number;

/**
 * One binding of an Action (§11.5). A chord is on when all its inputs are, any other binding when one
 * is. `steps`: the modifier pipeline each input value of a Digital or Axis1D binding goes through
 * (§11.6). `hold`: its `holdThreshold` in seconds.
 */
interface Binding {
  /** Its mapping, its index there, and `i` (its `inputs`) or `c` (its `compositeInputs`). */
  key: string;
  /** Its slots' Device Inputs, as text: a binding whose `sig` changed is a new binding (§11.8). */
  sig: string;
  inputs: string[]; chord: boolean; priority: number; order: number; steps: Step[]; hold?: number;
  /** An Axis2D or Axis3D binding: its raw vector from the inputs, and its modifier pipeline (§11.5, §11.6). */
  vector?: { read: (get: (input: string) => number) => number[]; steps: VectorStep[] };
}

/** A step of an Axis2D or Axis3D binding's modifier pipeline (§11.6), on a vector of 2 or 3 components. */
type VectorStep = (v: number[]) => number[];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Catalogued inputs that report a 2D vector (§11.4); the runtime reads their `.X` and `.Y` inputs. */
const VECTOR_INPUTS = new Set(['Mouse.Axis', 'Gamepad.LeftStick', 'Gamepad.RightStick', 'XR.LeftStick', 'XR.RightStick']);

/** Scales `v` to length `len`; the zero vector stays zero. */
const toLength = (v: number[], len: number) => {
  const m = Math.hypot(...v);
  return m === 0 ? v.map(() => 0) : v.map((c) => (c / m) * len);
};

/** `sign(c)`, with `sign(0)` `0` (§11.6 "Vector Values"). */
const sign = (c: number) => (c > 0 ? 1 : c < 0 ? -1 : 0);

/** `sign(c) × k`, with no negative zero. */
const signed = (c: number, k: number) => (k === 0 ? 0 : sign(c) * k);

/** The §11.6 `DeadZone` rescale of a length `a` from 0: 0 at or below `inner`, 1 at or above `outer`, linear between. */
const deadZoneScale = (a: number, inner: number, outer: number) =>
  a <= inner ? 0 : inner >= outer || a >= outer ? 1 : (a - inner) / (outer - inner);

/**
 * The §11.6 `Custom` curve of `curvePoints`, read in ascending `in` whatever their written order:
 * linear between the two points around `t`, the first `out` at or below the first `in`, the last
 * `out` at or above the last `in`; one point is a constant. A string for an authoring error: a
 * point without numeric `in` and `out`, or two points with the same `in`.
 */
function customCurve(points: readonly any[]): ((t: number) => number) | string {
  if (!points.every((q) => typeof q?.in === 'number' && typeof q?.out === 'number')) return 'a curvePoints point lacks a numeric in or out (§11.6)';
  const pts = [...points].sort((a, b) => a.in - b.in) as { in: number; out: number }[];
  for (let i = 1; i < pts.length; i++) if (pts[i].in === pts[i - 1].in) return `two curvePoints have in ${pts[i].in} (§11.6)`;
  return (t) => {
    if (t <= pts[0].in) return pts[0].out;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      if (t < b.in) return a.out + ((t - a.in) / (b.in - a.in)) * (b.out - a.out);
    }
    return pts[pts.length - 1].out;
  };
}

/**
 * The §11.6 response curve `f` of a non-negative length (`Custom` with no points is `Linear`); a
 * string for an authoring error in `curvePoints`, undefined for an unknown `curveType`.
 */
function responseCurve(p: Record<string, any>): ((t: number) => number) | string | undefined {
  const type = p.curveType ?? 'Linear';
  if (type === 'Linear') return (t) => t;
  if (type === 'Exponential') { const e = p.exponent ?? 1; return (t) => t ** e; }
  if (type === 'SCurve') return (t) => { const u = Math.min(t, 1); return u * u * (3 - 2 * u); };
  if (type === 'Custom') return (p.curvePoints ?? []).length ? customCurve(p.curvePoints) : (t) => t;
  return undefined;
}

/** The valid `swizzleOrder` strings (§11.6 "Vector Values"); `XY` and `YX` are `XYZ` and `YXZ`. */
const SWIZZLES = new Set(['XYZ', 'XZY', 'YXZ', 'YZX', 'ZXY', 'ZYX', 'XY', 'YX']);

/**
 * A modifier as a step on the vector of an Axis2D (`dims` 2) or Axis3D (`dims` 3) binding (§11.6
 * "Vector Values"), with the §11.6 parameter defaults; `m` is the length over all components. A
 * string instead for what §11.6 does not define on a vector, or this runtime does not implement
 * there: the reason it is refused, and whether the data is at fault.
 */
export function vectorModifierStep(m: { name: string; type: string; params?: Record<string, any> }, dims: 2 | 3): VectorStep | string {
  const p = m.params ?? {};
  switch (m.type) {
    case 'DeadZone': {
      const inner = p.innerThreshold ?? 0, outer = p.outerThreshold ?? 1;
      if ((p.deadZoneShape ?? 'Axial') === 'Axial') return (v) => v.map((c) => signed(c, deadZoneScale(Math.abs(c), inner, outer)));
      // Radial: on the length of the whole vector, direction kept.
      return (v) => toLength(v, deadZoneScale(Math.hypot(...v), inner, outer));
    }
    case 'Sensitivity': {
      const k = p.multiplier ?? 1;
      const ks = [p.multiplierX ?? k, p.multiplierY ?? k, p.multiplierZ ?? k];
      return (v) => v.map((c, i) => c * ks[i]);
    }
    case 'ResponseCurve': {
      const f = responseCurve(p);
      if (!f) return `a ${p.curveType} ResponseCurve is not implemented`;
      if (typeof f === 'string') return `data:${f}`;
      // On the length, direction kept: v × f(m) / m; the zero vector stays zero.
      return (v) => toLength(v, f(Math.hypot(...v)));
    }
    case 'AxisInvert': return (v) => v.map((c, i) => ((i === 0 && p.invertX) || (i === 1 && p.invertY) ? -c : c));
    case 'AxisScale': {
      const s = [p.scaleX ?? 1, p.scaleY ?? 1, p.scaleZ ?? 1];
      return (v) => v.map((c, i) => c * s[i]);
    }
    case 'AxisSwizzle': {
      const order = String(p.swizzleOrder ?? 'XYZ');
      if (!SWIZZLES.has(order)) return `data:swizzleOrder "${order}" is not one of ${[...SWIZZLES].join(', ')} (§11.6)`;
      const full = order.length === 2 ? `${order}Z` : order;
      // Letter i names the source of output i; a component the value lacks gives 0.
      const from = [...full].slice(0, dims).map((c) => 'XYZ'.indexOf(c));
      return (v) => from.map((f) => v[f] ?? 0);
    }
    case 'RadialScaling': {
      const r = p.maxRadius ?? 1;
      return (v) => (Math.hypot(...v) > r ? toLength(v, r) : v);
    }
    case 'Normalize': return (v) => toLength(v, 1);
    case 'TriggerThreshold': {
      const t = p.pressThreshold ?? 0.5;
      return (v) => v.map((c) => (Math.abs(c) > t ? sign(c) : 0));
    }
    case 'Clamp': {
      const lo = p.min ?? -Infinity, hi = p.max ?? Infinity;
      return (v) => v.map((c) => clamp(c, lo, hi));
    }
  }
  return `${m.type} is not implemented`;
}

/**
 * A modifier as a scalar step (§11.6 "One-Component Values", "Vector Values"), for the value of a
 * Digital or Axis1D binding, with the §11.6 parameter defaults. Undefined for a modifier this
 * runtime does not implement there: `Custom`. A string `data:<reason>` for an authoring error in
 * the modifier's data (`curvePoints`).
 */
export function modifierStep(m: { name: string; type: string; params?: Record<string, any> }): Step | string | undefined {
  const p = m.params ?? {};
  switch (m.type) {
    // Axial and Radial are the same on one component.
    case 'DeadZone': {
      const inner = p.innerThreshold ?? 0, outer = p.outerThreshold ?? 1;
      return (v) => signed(v, deadZoneScale(Math.abs(v), inner, outer));
    }
    case 'Sensitivity': return (v) => v * (p.multiplier ?? 1);
    case 'ResponseCurve': {
      const f = responseCurve(p);
      if (typeof f === 'string') return `data:${f}`;
      // sign(c) × f(|c|); zero stays zero.
      if (f) return (v) => (v === 0 ? 0 : signed(v, f(Math.abs(v))));
      break;
    }
    case 'AxisInvert': return (v) => (p.invertX ? -v : v);
    case 'AxisScale': return (v) => v * (p.scaleX ?? 1);
    // The value is (v, 0, 0): X takes the component named first.
    case 'AxisSwizzle': return (v) => (String(p.swizzleOrder ?? 'X')[0] === 'X' ? v : 0);
    case 'RadialScaling': { const r = p.maxRadius ?? 1; return (v) => clamp(v, -r, r); }
    case 'Normalize': return (v) => sign(v);
    case 'TriggerThreshold': return (v) => (Math.abs(v) > (p.pressThreshold ?? 0.5) ? sign(v) : 0);
    case 'Clamp': return (v) => clamp(v, p.min ?? -Infinity, p.max ?? Infinity);
  }
  return undefined;
}

/** A binding the runtime left out (compare refused grants, §4.3); its action never turns on through it. */
export interface RefusedBinding {
  readonly set: string;
  /** Absent when a whole mapping is refused (a repeated `actionSet` and `platform` pair). */
  readonly action?: string;
  /** The binding's first input, when it has one. */
  readonly input?: string;
  /** `not-implemented`: this runtime lacks a feature; `data-refused`: the data names something unknown. */
  readonly code: 'not-implemented' | 'data-refused';
  readonly reason: string;
}

/**
 * A Device Input (§11.4): its `device`, its `input` and, for `Custom`, its `customDeviceName`. Where
 * the API takes an input, a string is short for a catalogued input, its device read from the
 * catalogue: `'Key.Q'` is `{ device: 'Keyboard', input: 'Key.Q' }`.
 */
export interface DeviceInput {
  readonly device: string;
  readonly input: string;
  readonly customDeviceName?: string;
}

/** A composite slot (§11.5 `compositeInputs`). */
export type CompositeSlot = 'up' | 'down' | 'left' | 'right' | 'forward' | 'backward';

/**
 * §11.8 `BindingRef`: one input slot of one binding. `platform` is the mapping's `platform`, absent
 * for the mapping that names none; `bindingIndex` is the binding's position in that mapping's
 * `bindings` (not meant to be stored); `slot` an index into `inputs` or a `compositeInputs` key.
 */
export interface BindingRef {
  readonly actionSet: string;
  readonly platform?: string;
  readonly bindingIndex: number;
  readonly slot: number | CompositeSlot;
}

/** Why a remap changed nothing (§11.8 `RemapResult.Reason`). */
export type RemapReason = 'NoMatch' | 'ComponentMismatch' | 'InvalidInput' | 'SwapNotRebindable' | 'DuplicateInput';

/** §11.8 `RemapResult`. */
export interface RemapResult {
  /** False when the call was refused or matched no rebindable binding. */
  readonly applied: boolean;
  /** Why the call changed nothing, when `applied` is false. */
  readonly reason?: RemapReason;
  /** The slots whose input the call replaced, swapped slots included. */
  readonly changed: readonly BindingRef[];
  /** The slots of other Actions that use the new input (`report`), or that were swapped (`swap`). */
  readonly conflicts: readonly BindingRef[];
}

export interface RemapOptions {
  /** §11.8 `RemapConflictMode`: `report` (default) remaps and lists the conflicts; `swap` gives each conflicting slot the old input. */
  mode?: 'report' | 'swap';
  /** Only the bindings of this Action Set; by default every set. */
  set?: string;
  /** The local player whose bindings change (§11.9), 0 by default. */
  player?: number;
}

/**
 * One saved remap (§11.8 "A saved remap names its slot by content"): the slots of `action` in the
 * mapping of `actionSet` and `platform` (absent for the mapping that names none) whose authored
 * input is `from` use `to` instead. Plain data a host can store and give back.
 */
export interface BindingOverride {
  readonly actionSet: string;
  readonly platform?: string;
  readonly action: string;
  readonly from: DeviceInput;
  readonly to: DeviceInput;
}

/** A binding of an applying mapping as it is now for one player, remaps included (§11.8 `GetBindingsForAction`). */
export interface BindingInfo {
  readonly actionSet: string;
  readonly platform?: string;
  readonly bindingIndex: number;
  readonly action: string;
  /** `isRebindable` (default true): only these are changed by a remap. */
  readonly rebindable: boolean;
  readonly inputs: readonly ({ readonly slot: number | CompositeSlot } & DeviceInput)[];
}

/** An applying binding as authored: where it is, its action and its input slots with their default inputs. */
interface BindingSource {
  set: string;
  platform: string | null;
  binding: number;
  action: string;
  rebindable: boolean;
  slots: (number | CompositeSlot)[];
  defaults: Map<string, DeviceInput>;
  /** Left out at creation: never remapped, not listed. */
  refused: boolean;
  /** Its place among the sources, for ordering. */
  index: number;
}

const bindingKey = (set: string, platform: string | null, binding: number) => `${set}\u0000${platform ?? ''}\u0000${platform === null ? 0 : 1}\u0000${binding}`;
const slotKey = (s: BindingSource, slot: number | string) => `${bindingKey(s.set, s.platform, s.binding)}\u0000${slot}`;

/**
 * The schema's catalogue (§11.4): the valid inputs of each catalogued device, and the `Touch` notation.
 * A device whose list the pinned schema does not have yet (`XR` before spec 1.0.0-draft.41) is left out:
 * its inputs then fail as those of a device outside the schema do.
 */
const MAPPING_DEFS = (bundle as any).$defs.input_mapping.$defs;
const CATALOGUE = new Map<string, ReadonlySet<string>>(
  [['Keyboard', 'KeyboardInput'], ['Mouse', 'MouseInput'], ['Gamepad', 'GamepadInput'], ['Gyro', 'GyroInput'], ['XR', 'XRInput']]
    .filter(([, def]) => MAPPING_DEFS[def!] !== undefined)
    .map(([device, def]) => [device!, new Set<string>(MAPPING_DEFS[def!].enum)]),
);
const TOUCH = new RegExp((MAPPING_DEFS.DeviceInput.allOf as any[]).find((c) => c.if?.properties?.device?.const === 'Touch').then.properties.input.pattern);

/** A Device Input from the API's form; undefined for a string that names no catalogued input or a value of the wrong shape. */
function deviceInput(x: unknown): DeviceInput | undefined {
  if (typeof x === 'string') {
    for (const [device, inputs] of CATALOGUE) if (inputs.has(x)) return { device, input: x };
    return TOUCH.test(x) ? { device: 'Touch', input: x } : undefined;
  }
  if (typeof x !== 'object' || x === null) return undefined;
  const o = x as Record<string, unknown>;
  if (typeof o.device !== 'string' || typeof o.input !== 'string') return undefined;
  if (o.customDeviceName !== undefined && typeof o.customDeviceName !== 'string') return undefined;
  return { device: o.device, input: o.input, ...(o.customDeviceName !== undefined && { customDeviceName: o.customDeviceName as string }) };
}

/** A valid Device Input (§11.4): a catalogued input of its device, a `Touch` identifier, or a `Custom` input. */
function validInput(d: DeviceInput): boolean {
  const listed = CATALOGUE.get(d.device);
  if (listed) return listed.has(d.input) && d.customDeviceName === undefined;
  if (d.device === 'Touch') return TOUCH.test(d.input) && d.customDeviceName === undefined;
  return d.device === 'Custom' && d.input !== '';
}

const sameInput = (a: DeviceInput, b: DeviceInput) => a.device === b.device && a.input === b.input && a.customDeviceName === b.customDeviceName;

/** The count a catalogued input reports (§11.4), or undefined for an input outside the catalogue. */
const catalogueComponents = (device: string, input: string): number | undefined =>
  CATALOGUE.get(device)?.has(input) ? (VECTOR_INPUTS.has(input) ? 2 : 1) : undefined;

/** The count a catalogued input name reports on any device, or undefined: for checking a host's declarations. */
const catalogueNameComponents = (input: string): number | undefined => {
  for (const [device, inputs] of CATALOGUE) if (inputs.has(input)) return catalogueComponents(device, input);
  return undefined;
};

/**
 * Checks a host's declarations of how many components its own inputs report (§11.4: inputs outside
 * the catalogue are the title's, and the host bridges them). Throws on a count that is not an
 * integer from 1 to 3, or on a catalogued input declared with another count than the catalogue's.
 */
export function checkInputComponents(decl: unknown, where: string): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  if (decl === undefined) return out;
  if (typeof decl !== 'object' || decl === null || Array.isArray(decl)) throw new Error(`${where}: expected an object of input name -> component count`);
  for (const [name, n] of Object.entries(decl)) {
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 3) {
      throw new Error(`${where}: "${name}" must report an integer count of components from 1 to 3, got ${JSON.stringify(n)}`);
    }
    const listed = catalogueNameComponents(name);
    if (listed !== undefined && listed !== n) {
      throw new Error(`${where}: "${name}" is a catalogued input (§11.4) that reports ${listed} component${listed === 1 ? '' : 's'}; it cannot be declared with ${n}`);
    }
    out.set(name, n);
  }
  return out;
}

/** An authored `{ Device, Input, customDeviceName }`. */
const authoredInput = (x: any): DeviceInput => ({
  device: x.device, input: x.input, ...(x.customDeviceName !== undefined && { customDeviceName: x.customDeviceName }),
});

/** A slot -> input table of one player's remaps, by slot key; only inputs that differ from the authored one. */
type RemapTable = Map<string, DeviceInput>;

/** The router state of one local player (§11.9): its raw input, its actions, holds and latches. */
interface PlayerState {
  /** Raw values as the router has processed them (lags RawInput until the next advance). */
  raw: Map<string, number>;
  /** Actions currently on. */
  held: Set<string>;
  /** Actions currently on -> the tick time they turned on, for `OnTap`. */
  onSince: Map<string, number>;
  /**
   * Actions whose input was held when a set made them available (§11.10 rule 5): they stay off
   * until their bindings are all off, then the next press turns them on.
   */
  latched: Set<string>;
  /** Bindings that have been hidden (§11.10 "A hidden Action"): off until their value is zero. */
  hiddenLatch: Set<Binding>;
  /** Hold bindings whose value is on and not hidden -> the instant their hold completes and its ordering key. */
  holdDue: Map<Binding, { due: number; key: number }>;
  /** Hold bindings held when their set became active (§11.10 rule 5): no hold until their value is zero. */
  holdLatch: Set<Binding>;
  /** While a hold is processed: the key of the last hold that may complete at `now`. */
  holdLimit: number;
  /** Bindings on after the last evaluation. */
  onBindings: Set<Binding>;
  /** The tick time of the last evaluation. */
  now: number;
  /** Names of the active sets as last seen, to tell a set change from an input change. */
  lastSets: string | undefined;
  /** Actions that turned on during the current update. */
  turnedOn: Set<string>;
  /** `OnDoubleTap` actions with a pending first tap -> the tick time of its release (§11.2 "Taps"). */
  firstTap: Map<string, number>;
  /** Action set name -> action name -> its bindings for this player, its remaps in effect (§11.8). */
  bindings: Map<string, Map<string, Binding[]>>;
  /** The player's remaps as last asked for (§11.8); the bindings follow them from the next update. */
  latest: RemapTable;
  /** Loaded remaps of mappings for another platform: kept for a save, never compiled (§11.8). */
  inert: RemapTable;
  /** Actions with a binding the last `applyOverrides` changed, and the new bindings: `rebound` settles them. */
  reboundActions: Set<string>;
  fresh: Binding[];
}

/** A local player number (§11.9 rule 1): an integer from 0. */
export function checkPlayer(player: number, where: string): void {
  if (!Number.isInteger(player) || player < 0) throw new Error(`${where}: player must be an integer from 0, got ${player}`);
}

/**
 * Resolves raw device inputs to Actions through the game's Action Sets and PC mappings, following
 * §11.10: input changes are processed in call order, every edge triggers, several bindings of an
 * Action are alternatives and several `inputs` of one Digital binding are a chord.
 *
 * A Digital or Axis1D binding's `modifiers` process each input value; the input counts as on when
 * the result is nonzero (§11.6, §11.10 rule 2). An on binding of a `consumeInput` action hides its
 * inputs from the bindings of other actions with a lower binding `priority` (§11.2, §11.5). A binding
 * so hidden is off and stays off until its own value returns to zero; an action turned off by hiding
 * emits no `OnReleased` (§11.10 "A hidden Action"). A binding with `holdThreshold` turns on at its
 * press time plus the threshold, if it stayed on and not hidden until then (§11.10 "Hold
 * thresholds"): the world calls `processHolds` at that exact instant (`nextHold`). A hold is
 * ordered like a wait that began at its press: it takes an ordering key when it starts, from the
 * `order` given at creation (the world's group sequence). A hold of a set that became active while
 * its input was held never starts: off until release (§11.10 rule 5). Buffering
 * (§11.7) is done by the world, from the set named on each trigger.
 *
 * Within a set, the bindings of the PC mapping come first, then those of the mapping with no
 * `platform`, each in declaration order (§11.5). A repeated (`actionSet`, `platform`) pair gives no
 * bindings. A binding the router cannot honour (an unimplemented or unknown modifier) or a repeated
 * pair is left out and listed by `refusedBindings()`; the world is still created.
 *
 * An Axis2D or Axis3D binding carries a vector (§11.5 "Axis binding", "Composite binding"); its
 * `modifiers` process the vector (`vectorModifierStep`) and it is on when a component is nonzero.
 * `OnTap` triggers on the release edge when it comes no later than `tapThreshold` after the action
 * turned on; an action turned off without a release (hiding, its set stopping) gives no tap.
 *
 * Remapping (§11.8) is per local player: `planRemap`, `planReset` and `planOverrides` change the
 * player's remaps as asked for at call time (`remapTable`); `applyOverrides` makes its bindings
 * follow a table at the next update, and `rebound` settles its actions after it. A player with no
 * remaps uses the bindings compiled at creation; one with remaps has its own.
 *
 * Local players (§11.9): each player has its own state (raw input, actions on, holds, latches,
 * bindings); every method that reads or changes it takes the player, 0 by default. `release` and
 * `control` move a player to another GC.
 *
 * `OnDoubleTap` triggers at the release that completes a second tap (§11.2 "Taps"); its pending
 * first tap is per player and dropped when the action turns off without a release or is rebound.
 */
export class InputRouter {
  readonly actions = new Map<string, ActionDefinition>();
  readonly sets: ActionSetDefinition[] = [];
  /** Action set name -> action name -> its bindings, from every mapping that applies (§11.5), overrides in effect included. */
  private readonly base: Map<string, Map<string, Binding[]>>;
  private readonly players = new Map<number, PlayerState>();
  private readonly order: () => number;
  private readonly refused: RefusedBinding[] = [];
  /** Actions with a binding in a mapping that applies, refused or not. */
  private readonly declared = new Set<string>();
  /** The mappings that apply, PC first then no `platform` within a set, sets in order of their first mapping. */
  private readonly applying: any[] = [];
  private readonly modifiers: Record<string, any>;
  /** Every binding of an applying mapping, in compile order. */
  private readonly sources: BindingSource[] = [];
  /** Every binding of a mapping for another platform (one per set and platform), as authored: matched by a load only. */
  private readonly others: BindingSource[] = [];
  /** Slot key -> its binding and slot. */
  private readonly slotOf = new Map<string, { s: BindingSource; slot: number | CompositeSlot }>();

  /** The host's declared component counts of inputs outside the catalogue (§11.4). */
  private readonly declaredComponents: ReadonlyMap<string, number>;

  /**
   * `holdOrder`: ordering keys for holds (§10.7 "began waiting"); the world passes its group's sequence.
   * `inputComponents`: how many components each input outside the catalogue reports, as the host
   * bridges it (§11.4); an input it declares nothing for reports one.
   */
  constructor(game: Game, holdOrder?: () => number, inputComponents?: Readonly<Record<string, number>>) {
    this.declaredComponents = checkInputComponents(inputComponents, 'inputComponents');
    let n = 0;
    this.order = holdOrder ?? (() => n++);
    // §1.3: each document is read as the type its place expects; a `kind` of another type is refused.
    for (const [type, noun] of [['input_action', 'an input action'], ['input_action_set', 'an input action set'], ['input_modifier', 'an input modifier']] as const)
      for (const d of Object.values(game.byType[type] ?? {})) {
        const wrong = wrongKind(d, type, noun);
        if (wrong) throw new UgasError('data-refused', `${type} ${JSON.stringify(d.name)}: kind: ${wrong}`);
      }
    for (const a of Object.values(game.byType.input_action ?? {})) {
      this.actions.set(a.name, {
        name: a.name, valueType: a.valueType, trigger: a.triggerBehavior ?? 'OnPressed', consume: a.consumeInput !== false,
        tapThreshold: a.tapThreshold ?? 0.2, doubleTapWindow: a.doubleTapWindow ?? 0.3,
      });
    }
    for (const s of Object.values(game.byType.input_action_set ?? {})) {
      this.sets.push({
        name: s.name, actions: [...(s.actions ?? [])], priority: s.priority ?? 0, exclusive: s.exclusive === true,
        requiredTags: s.activationTags?.requiredTags ?? [], blockedTags: s.activationTags?.blockedTags ?? [],
        ...(s.inputBuffer?.enabled === true && {
          buffer: { window: s.inputBuffer.bufferWindow ?? 0.15, max: s.inputBuffer.maxBufferSize ?? 3 },
        }),
      });
    }
    this.modifiers = game.byType.input_modifier ?? {};
    const otherMappings: any[] = [];
    for (const [set, perSet] of mappingPairs(game)) {
      for (const [platform, mappings] of perSet) {
        if (mappings.length < 2) continue;
        const name = platform === undefined ? 'no Platform' : `Platform ${platform}`;
        this.refused.push({ set, code: 'data-refused', reason: `${mappings.length} mappings for set "${set}" with ${name}: none applies` });
      }
      // Platform filtering (§11.5): the PC mapping first, then the one with no Platform.
      for (const platform of [PLATFORM, undefined]) {
        const mappings = perSet.get(platform) ?? [];
        if (mappings.length === 1) this.applying.push(mappings[0]);
      }
      for (const [platform, mappings] of perSet) {
        if (platform !== PLATFORM && platform !== undefined && mappings.length === 1) otherMappings.push(mappings[0]);
      }
    }
    const base = this.compile(new Map());
    this.base = base.bindings;
    this.refused.push(...base.refused);
    for (const a of base.declared) this.declared.add(a);
    for (const entity of [...this.applying, ...otherMappings]) {
      const list = this.applying.includes(entity) ? this.sources : this.others;
      (entity.bindings ?? []).forEach((b: any, i: number) => {
        const platform: string | null = entity.platform ?? null;
        const defaults = new Map<string, DeviceInput>();
        (b.inputs ?? []).forEach((x: any, k: number) => defaults.set(String(k), authoredInput(x)));
        for (const [s, x] of Object.entries(b.compositeInputs ?? {})) defaults.set(s, authoredInput(x));
        const s: BindingSource = {
          set: entity.actionSet, platform, binding: i, action: b.action, rebindable: b.isRebindable !== false,
          slots: [...(b.inputs ?? []).map((_: unknown, k: number) => k), ...Object.keys(b.compositeInputs ?? {}) as CompositeSlot[]],
          defaults, refused: base.refusedKeys.has(bindingKey(entity.actionSet, platform, i)), index: list.length,
        };
        list.push(s);
        for (const slot of s.slots) this.slotOf.set(slotKey(s, slot), { s, slot });
      });
    }
  }

  /**
   * How many components a Device Input reports (§11.4): the catalogue's count for a catalogued input
   * (two for a stick or `Mouse.Axis`), else the host's declaration, else one. Never read from the name.
   */
  private components(d: DeviceInput): number {
    return catalogueComponents(d.device, d.input) ?? this.declaredComponents.get(d.input) ?? 1;
  }

  /**
   * Builds the bindings of the applying mappings with the inputs of `table` (slot key -> Device
   * Input) in place of their authored ones. `refused` lists the bindings left out, `refusedKeys`
   * names them with their first reason.
   */
  private compile(table: RemapTable) {
    const bindings = new Map<string, Map<string, Binding[]>>();
    const refused: RefusedBinding[] = [];
    const refusedKeys = new Map<string, string>();
    const declared = new Set<string>();
    const modifiers = this.modifiers;
    let order = 0;
    for (const entity of this.applying) {
      const perSet = bindings.get(entity.actionSet) ?? new Map<string, Binding[]>();
      bindings.set(entity.actionSet, perSet);
      const platform: string | null = entity.platform ?? null;
      (entity.bindings ?? []).forEach((authored: any, index: number) => {
        const key = bindingKey(entity.actionSet, platform, index);
        const put = (x: any, slot: string) => {
          const d = table.get(`${key}\u0000${slot}`);
          if (!d) return x;
          const { customDeviceName: _, ...rest } = x;
          return { ...rest, device: d.device, input: d.input, ...(d.customDeviceName !== undefined && { customDeviceName: d.customDeviceName }) };
        };
        const b = {
          ...authored,
          ...(authored.inputs && { inputs: authored.inputs.map((x: any, k: number) => put(x, String(k))) }),
          ...(authored.compositeInputs && {
            compositeInputs: Object.fromEntries(Object.entries(authored.compositeInputs).map(([s, x]) => [s, put(x, s)])),
          }),
        };
        const sig = JSON.stringify([
          ...(b.inputs ?? []).map(authoredInput), ...Object.entries(b.compositeInputs ?? {}).map(([s, x]) => [s, authoredInput(x)]),
        ]);
        const list = perSet.get(b.action) ?? [];
        // §11.5, §11.10 rule 2: the `inputs` of a Digital binding are a chord. For an Axis1D Action,
        // or a composite of one, the binding is on when one input is. An Axis2D or Axis3D binding
        // composes a vector, on when a component is nonzero after its modifiers.
        const digital = this.actions.get(b.action)?.valueType === 'Digital';
        const first = (b.inputs?.[0] ?? Object.values(b.compositeInputs ?? {})[0]) as { input: string } | undefined;
        const refuse = (code: RefusedBinding['code'], reason: string) => {
          refused.push({ set: entity.actionSet, action: b.action, ...(first && { input: first.input }), code, reason });
          if (!refusedKeys.has(key)) refusedKeys.set(key, reason);
        };
        const valueType = this.actions.get(b.action)?.valueType;
        const oneComponent = digital || valueType === 'Axis1D';
        const dims = valueType === 'Axis2D' ? 2 : valueType === 'Axis3D' ? 3 : undefined;
        perSet.set(b.action, list);
        declared.add(b.action);
        const steps: Step[] = [];
        const vsteps: VectorStep[] = [];
        let refusedHere = false;
        for (const n of oneComponent || dims ? (b.modifiers ?? []) as string[] : []) {
          const m = modifiers[n] as any;
          if (!m) { refuse('data-refused', `unknown modifier "${n}"`); refusedHere = true; break; }
          if (dims) {
            const step = vectorModifierStep(m, dims);
            if (typeof step === 'string') {
              const data = step.startsWith('data:');
              refuse(data ? 'data-refused' : 'not-implemented', `modifier "${n}" on a ${valueType} binding: ${data ? step.slice(5) : step}`);
              refusedHere = true;
              break;
            }
            vsteps.push(step);
            continue;
          }
          const step = modifierStep(m);
          if (typeof step === 'string') {
            refuse('data-refused', `modifier "${n}" on a ${valueType} binding: ${step.slice(5)}`);
            refusedHere = true;
            break;
          }
          if (!step) {
            refuse('not-implemented', `modifier "${n}": ${m.type}${m.type === 'ResponseCurve' ? ` ${m.params?.curveType}` : ''} is not implemented on a ${valueType} binding`);
            refusedHere = true;
            break;
          }
          steps.push(step);
        }
        if (refusedHere) return;
        // A vector Device Input on a one-component binding never gives a value: an authoring error.
        // Its component inputs (`Gamepad.LeftStick.X`) are valid there.
        const vectorInput = oneComponent && [...(b.inputs ?? []), ...Object.values(b.compositeInputs ?? {})]
          .map(authoredInput).find((i) => this.components(i) > 1);
        if (vectorInput) {
          const n = this.components(vectorInput);
          refuse('data-refused', `${vectorInput.input} reports a ${n}D vector; a ${valueType} binding reads one component, such as ${vectorInput.input}.X (§11.4, §11.5)`);
          return;
        }
        const priority = b.priority ?? 0;
        const hold = typeof b.holdThreshold === 'number' ? { hold: b.holdThreshold as number } : {};
        let inputs: string[] = (b.inputs ?? []).map((i: { input: string }) => i.input);
        const compositeSlots = b.compositeInputs ?? {};
        let composite = (Object.values(compositeSlots) as { input: string }[]).map((c) => c.input);
        let vector: Binding['vector'];
        if (dims) {
          // §11.5 "Axis binding": one input per component, or one input that reports the vector.
          if (inputs.length === 1 && this.components(authoredInput(b.inputs[0])) === dims) {
            const parts = [...'XYZ'.slice(0, dims)].map((c) => `${inputs[0]}.${c}`);
            inputs = [inputs[0], ...parts];
            vector = { read: (get) => parts.map(get), steps: vsteps };
          } else if (inputs.length === dims) {
            const own = inputs;
            vector = { read: (get) => own.map(get), steps: vsteps };
          } else if (inputs.length) {
            refuse('data-refused', `a ${valueType} binding needs ${dims} single-axis inputs or one input that reports a ${dims}D vector (§11.5)`);
            inputs = [];
          }
          const depth = Object.keys(compositeSlots).filter((s) => s === 'forward' || s === 'backward');
          if (composite.length && dims === 2 && depth.length) {
            refuse('data-refused', `an Axis2D composite with slot ${depth.join(', ')}: Forward and Backward are for Axis3D only (§11.5)`);
            composite = [];
          }
        }
        if (inputs.length) list.push({ key: key + '\u0000i', sig, inputs, chord: digital, priority, order: order++, steps, ...hold, ...(vector && { vector }) });
        if (composite.length) {
          const slot = (s: string) => (compositeSlots[s] as { input: string } | undefined)?.input;
          const [up, down, left, right, forward, backward] = ['up', 'down', 'left', 'right', 'forward', 'backward'].map(slot);
          // §11.5 "Composite binding": X = Right - Left, Y = Up - Down, Z = Forward - Backward (Axis3D),
          // scaled to length 1 when longer. A slot is 1 while its input is held (nonzero), else 0.
          const read = (get: (input: string) => number) => {
            const held = (i: string | undefined) => (i !== undefined && get(i) !== 0 ? 1 : 0);
            const v = [held(right) - held(left), held(up) - held(down), held(forward) - held(backward)].slice(0, dims);
            return Math.hypot(...v) > 1 ? toLength(v, 1) : v;
          };
          list.push({ key: key + '\u0000c', sig, inputs: composite, chord: false, priority, order: order++, steps, ...hold, ...(dims && { vector: { read, steps: vsteps } }) });
        }
      });
    }
    return { bindings, refused, refusedKeys, declared };
  }

  /**
   * Forgets every player's input: raw values, actions on, latches and pending holds, as at
   * creation, with the clock at `now`. A player's remaps are the host's (§11.8) and stay.
   */
  reset(now: number): void {
    for (const [player, st] of this.players) this.players.set(player, { ...this.newState(), bindings: st.bindings, latest: st.latest, inert: st.inert, raw: st.raw, now });
  }

  /** Bindings left out at creation, in mapping order. */
  refusedBindings(): readonly RefusedBinding[] {
    return this.refused;
  }

  // ---------------------------------------------------------------- remapping (§11.8)

  /** The input of a binding slot under `table`, else its authored input. */
  private inputOf(table: RemapTable, s: BindingSource, slot: number | string): DeviceInput {
    return table.get(slotKey(s, slot)) ?? s.defaults.get(String(slot))!;
  }

  private ref(s: BindingSource, slot: number | CompositeSlot): BindingRef {
    return { actionSet: s.set, ...(s.platform !== null && { platform: s.platform }), bindingIndex: s.binding, slot };
  }

  /** `table` in slot order, without the entries equal to the authored input. */
  private normalize(table: RemapTable, sources = this.sources): RemapTable {
    const out: RemapTable = new Map();
    for (const s of sources) {
      for (const slot of s.slots) {
        const input = this.inputOf(table, s, slot);
        if (!sameInput(input, s.defaults.get(String(slot))!)) out.set(slotKey(s, slot), input);
      }
    }
    return out;
  }

  /** Whether a binding of `touched` would use one Device Input in two slots under `table` (§11.8 `DuplicateInput`). */
  private duplicates(table: RemapTable, touched: Iterable<BindingSource>): boolean {
    for (const s of touched) {
      const inputs = s.slots.map((slot) => this.inputOf(table, s, slot));
      if (inputs.some((a, i) => inputs.some((b, k) => k > i && sameInput(a, b)))) return true;
    }
    return false;
  }

  /** Throws unless the bindings built with `table` leave out exactly the bindings left out at creation: a check of the runtime itself. */
  private checkCompiles(table: RemapTable): void {
    const { refusedKeys } = this.compile(table);
    const base = new Set(this.sources.filter((s) => s.refused).map((s) => bindingKey(s.set, s.platform, s.binding)));
    for (const [k, reason] of refusedKeys) {
      if (!base.has(k)) throw new Error(`a remapped binding would be refused, which the remap checks should have prevented: ${reason}`);
    }
  }

  /**
   * §11.8 `GetBindingsForAction`: the bindings of `action` in the mappings that apply, in `set` only
   * when given, with `player`'s remaps as last asked for. Refused bindings are not listed.
   */
  bindingsForAction(action: string, set?: string, player = 0): BindingInfo[] {
    checkPlayer(player, 'bindingsForAction');
    const table = this.state(player).latest;
    return this.sources.filter((s) => s.action === action && !s.refused && (set === undefined || s.set === set)).map((s) => ({
      actionSet: s.set, ...(s.platform !== null && { platform: s.platform }), bindingIndex: s.binding, action: s.action, rebindable: s.rebindable,
      inputs: s.slots.map((slot) => ({ slot, ...this.inputOf(table, s, slot) })),
    }));
  }

  /**
   * `player`'s remaps as last asked for, in the saved form (§11.8 "A saved remap names its slot by
   * content"): one entry per Action Set, platform, Action and authored input, in binding order.
   */
  bindingOverrides(player = 0): BindingOverride[] {
    checkPlayer(player, 'getBindingOverrides');
    const out: BindingOverride[] = [];
    const seen = new Set<string>();
    const st = this.state(player);
    for (const [k, to] of [...st.latest, ...st.inert]) {
      const { s, slot } = this.slotOf.get(k)!;
      const from = s.defaults.get(String(slot))!;
      const content = JSON.stringify([s.set, s.platform, s.action, from]);
      if (seen.has(content)) continue;
      seen.add(content);
      out.push({ actionSet: s.set, ...(s.platform !== null && { platform: s.platform }), action: s.action, from: { ...from }, to: { ...to } });
    }
    return out;
  }

  /** A copy of `player`'s remaps as last asked for, for `applyOverrides` at the next update. */
  remapTable(player = 0): RemapTable {
    return new Map(this.state(player).latest);
  }

  /**
   * Plans §11.8 `RemapBinding` for `options.player` (0 by default), against its remaps as last
   * asked for: every rebindable binding of `action` (in `options.set` only, when given) that uses
   * `oldInput` in a slot uses `newInput` there instead. Checked in this order, a refused call
   * changing nothing: `InvalidInput` (`newInput` is not a valid Device Input), `NoMatch` (no
   * rebindable binding of the action uses `oldInput`; an unknown action or set matches nothing),
   * `ComponentMismatch` (the inputs report different numbers of components), `SwapNotRebindable`,
   * `DuplicateInput` (a changed binding would use one input in two slots). Conflicts are the slots
   * of other Actions' bindings in the same sets that use `newInput`; with `swap` they take
   * `oldInput` and are also in `changed`. The table to apply is `remapTable(player)`. Throws only
   * on a bad player or mode.
   */
  planRemap(action: string, oldInput: string | DeviceInput, newInput: string | DeviceInput, options: RemapOptions = {}): RemapResult {
    const player = options.player ?? 0;
    checkPlayer(player, 'remapBinding');
    const mode = options.mode ?? 'report';
    if (mode !== 'report' && mode !== 'swap') throw new Error(`remapBinding: mode must be "report" or "swap", got ${JSON.stringify(mode)}`);
    const refuse = (reason: RemapReason): RemapResult => ({ applied: false, reason, changed: [], conflicts: [] });
    const to = deviceInput(newInput);
    if (!to || !validInput(to)) return refuse('InvalidInput');
    const from = deviceInput(oldInput);
    if (!from) return refuse('NoMatch');
    const st = this.state(player);
    const table = new Map(st.latest);
    type Slot = { s: BindingSource; slot: number | CompositeSlot };
    const matches: Slot[] = [];
    for (const s of this.sources) {
      if (s.action !== action || s.refused || !s.rebindable || (options.set !== undefined && s.set !== options.set)) continue;
      for (const slot of s.slots) if (sameInput(this.inputOf(table, s, slot), from)) matches.push({ s, slot });
    }
    if (!matches.length) return refuse('NoMatch');
    if (this.components(from) !== this.components(to)) return refuse('ComponentMismatch');
    const sets = new Set(matches.map((m) => m.s.set));
    const conflicts: Slot[] = [];
    for (const s of this.sources) {
      if (!sets.has(s.set) || s.refused || s.action === action) continue;
      for (const slot of s.slots) if (sameInput(this.inputOf(table, s, slot), to)) conflicts.push({ s, slot });
    }
    if (mode === 'swap' && conflicts.some((c) => !c.s.rebindable)) return refuse('SwapNotRebindable');
    for (const m of matches) table.set(slotKey(m.s, m.slot), to);
    if (mode === 'swap') for (const c of conflicts) table.set(slotKey(c.s, c.slot), from);
    const changed = mode === 'swap' ? [...matches, ...conflicts] : matches;
    if (this.duplicates(table, new Set(changed.map((c) => c.s)))) return refuse('DuplicateInput');
    const next = this.normalize(table);
    this.checkCompiles(next);
    st.latest = next;
    const slotIndex = (c: Slot) => c.s.slots.indexOf(c.slot);
    changed.sort((a, b) => a.s.index - b.s.index || slotIndex(a) - slotIndex(b));
    return { applied: true, changed: changed.map((c) => this.ref(c.s, c.slot)), conflicts: conflicts.map((c) => this.ref(c.s, c.slot)) };
  }

  /** Plans §11.8 `ResetToDefaults` for `player`: its remaps in `set` are dropped, in every platform's mapping. An unknown set changes nothing. */
  planReset(set: string, player = 0): void {
    checkPlayer(player, 'resetBindings');
    const st = this.state(player);
    st.latest = new Map([...st.latest].filter(([k]) => this.slotOf.get(k)!.s.set !== set));
    st.inert = new Map([...st.inert].filter(([k]) => this.slotOf.get(k)!.s.set !== set));
  }

  /**
   * Plans §11.8 `LoadMappings` for `player`: `list` (saved by `bindingOverrides`) replaces its
   * remaps. Each entry applies to every slot of its Action Set, platform and Action whose authored
   * input is `from`, if that binding is rebindable and was not refused. An entry is dropped silently
   * when no such slot exists, when `to` is not a valid Device Input or does not report as many
   * components as `from`, when it would make a binding use one input in two slots, or when it is not
   * an entry. Later entries win over earlier ones for the same slot. An entry for the mapping of
   * another platform is matched against that mapping and, when it matches, kept for the next save
   * without changing a binding here. Throws only when `list` is not an array.
   */
  planOverrides(list: readonly BindingOverride[], player = 0): void {
    checkPlayer(player, 'setBindingOverrides');
    if (!Array.isArray(list)) throw new Error('setBindingOverrides: expected an array of saved remaps');
    let table: RemapTable = new Map();
    for (const o of list as unknown[]) {
      if (typeof o !== 'object' || o === null) continue;
      const e = o as Record<string, unknown>;
      const from = deviceInput(e.from), to = deviceInput(e.to);
      if (!from || !to || !validInput(to) || this.components(from) !== this.components(to)) continue;
      if (e.platform !== undefined && typeof e.platform !== 'string') continue;
      const platform = (e.platform as string | undefined) ?? null;
      const trial = new Map(table);
      const touched = new Set<BindingSource>();
      for (const s of [...this.sources, ...this.others]) {
        if (s.set !== e.actionSet || s.platform !== platform || s.action !== e.action || s.refused || !s.rebindable) continue;
        for (const slot of s.slots) {
          if (!sameInput(s.defaults.get(String(slot))!, from)) continue;
          trial.set(slotKey(s, slot), to);
          touched.add(s);
        }
      }
      if (!touched.size || this.duplicates(trial, touched)) continue;
      table = trial;
    }
    const next = this.normalize(table);
    this.checkCompiles(next);
    const st = this.state(player);
    st.latest = next;
    st.inert = this.normalize(table, this.others);
  }

  /**
   * Makes `player`'s bindings follow `table` (from `remapTable` after a plan). A binding whose
   * inputs did not change keeps its state; a changed one is a new binding, whose hold, hidden and
   * set latches start empty. Call `rebound` for the player after it, when it controls a GC.
   */
  applyOverrides(table: RemapTable, player = 0): void {
    const st = this.state(player);
    const next = table.size ? this.compile(table).bindings : this.base;
    const old = new Map<string, Binding>();
    for (const perSet of st.bindings.values()) for (const list of perSet.values()) for (const b of list) old.set(b.key, b);
    const changed = new Set<string>();
    const fresh: Binding[] = [];
    const bindings = new Map<string, Map<string, Binding[]>>();
    for (const [set, perSet] of next) {
      const mine = new Map<string, Binding[]>();
      bindings.set(set, mine);
      for (const [action, list] of perSet) {
        mine.set(action, list.map((b) => {
          const o = old.get(b.key);
          if (o && o.sig === b.sig) return o;
          changed.add(action);
          fresh.push(b);
          return b;
        }));
      }
    }
    st.bindings = bindings;
    st.reboundActions = changed;
    st.fresh = fresh;
  }

  // ---------------------------------------------------------------- per player

  private state(player: number): PlayerState {
    let st = this.players.get(player);
    if (!st) {
      st = this.newState();
      this.players.set(player, st);
    }
    return st;
  }

  private newState(): PlayerState {
    return {
      raw: new Map(), held: new Set(), onSince: new Map(), latched: new Set(), hiddenLatch: new Set(), holdDue: new Map(),
      holdLatch: new Set(), holdLimit: -Infinity, onBindings: new Set(), now: 0, lastSets: undefined, turnedOn: new Set(),
      firstTap: new Map(), bindings: this.base, latest: new Map(), inert: new Map(), reboundActions: new Set(), fresh: [],
    };
  }

  /** The active sets (§11.3 rules 1, 2, 4), in declaration order, given the owner's tag test. */
  activeSets(hasTag: (tag: string) => boolean): ActionSetDefinition[] {
    const on = this.sets.filter((s) => s.requiredTags.every(hasTag) && !s.blockedTags.some(hasTag));
    // Rule 4: an active Exclusive set turns off every non-exclusive set at the same or lower priority.
    return on.filter((s) => s.exclusive || !on.some((x) => x.exclusive && x.priority >= s.priority));
  }

  /**
   * The set an action triggers through (§11.3 rule 3): the highest-priority active set listing it.
   * Equal priorities: the set whose `name` comes first in ordinal string order (§11.10 rule 7).
   */
  private winningSet(action: string, active: ActionSetDefinition[]): ActionSetDefinition | undefined {
    let best: ActionSetDefinition | undefined;
    for (const s of active) {
      if (!s.actions.includes(action)) continue;
      if (!best || s.priority > best.priority || (s.priority === best.priority && s.name < best.name)) best = s;
    }
    return best;
  }

  /**
   * Each action's state at `st.now` (§11.10 rule 2): `raw`, whether the value of a binding of its
   * winning set is nonzero after modifiers; `on`, whether one of those bindings is on; `hiddenOff`,
   * whether a binding that was on became hidden. Bindings are taken by `priority`, highest first; an
   * on binding of a consuming action hides its inputs from the strictly lower bindings of other
   * actions (§11.2). Equal priorities hide nothing; a binding that is not on hides nothing. Updates
   * the per-binding hidden latches and hold timers. Ignores the rule 5 latch. `read`: a dry
   * evaluation for `vectorValue`, on these raw values, of a copy of the state: no hold starts, and a
   * hold binding is on only if its hold has already completed.
   */
  private states(st: PlayerState, active: ActionSetDefinition[], byInput: boolean, read?: (input: string) => number): Map<string, { raw: boolean; on: boolean; hiddenOff: boolean }> {
    const get = read ?? ((input: string) => st.raw.get(input) ?? 0);
    const completed = st.onBindings;
    const all: { action: string; b: Binding; value: boolean; set: ActionSetDefinition }[] = [];
    const out = new Map<string, { raw: boolean; on: boolean; hiddenOff: boolean }>();
    for (const a of this.actions.values()) {
      const set = this.winningSet(a.name, active);
      let raw = false;
      for (const b of (set && st.bindings.get(set.name)?.get(a.name)) || []) {
        const value = this.valueOn(b, get);
        raw ||= value;
        all.push({ action: a.name, b, value, set: set! });
      }
      out.set(a.name, { raw, on: false, hiddenOff: false });
    }
    all.sort((x, y) => y.b.priority - x.b.priority || x.b.order - y.b.order);
    /** Input -> the priority and action of the bindings that consumed it. */
    const consumed = new Map<string, { priority: number; action: string }[]>();
    const seen = new Set<Binding>();
    const on = new Set<Binding>();
    const started: { b: Binding; set: ActionSetDefinition }[] = [];
    for (const { action, b, value, set } of all) {
      seen.add(b);
      const state = out.get(action)!;
      if (!value) {
        st.hiddenLatch.delete(b);
        st.holdDue.delete(b);
        st.holdLatch.delete(b);
        continue;
      }
      if (b.inputs.some((i) => consumed.get(i)?.some((c) => c.priority > b.priority && c.action !== action))) {
        // Hidden: off until its value returns to zero; a hold is interrupted.
        st.hiddenLatch.add(b);
        st.holdDue.delete(b);
        if (st.onBindings.has(b)) state.hiddenOff = true;
        continue;
      }
      if (st.hiddenLatch.has(b)) continue;
      if (b.hold !== undefined) {
        if (st.holdLatch.has(b)) continue;
        // A dry evaluation: on only once its hold has completed.
        if (read && !completed.has(b)) continue;
        const hold = st.holdDue.get(b);
        if (!read && hold === undefined) {
          // Held when its set became active: no hold until release (§11.10 rule 5).
          if (!byInput) st.holdLatch.add(b);
          else started.push({ b, set });
          continue;
        }
        // Due at `now`: completes only at its place among the waits, never in an input call.
        if (!read && (st.now < hold!.due || (st.now === hold!.due && hold!.key > st.holdLimit))) continue;
      }
      on.add(b);
      state.on = true;
      if (this.actions.get(action)!.consume === false) continue;
      for (const i of b.inputs) {
        const list = consumed.get(i) ?? [];
        list.push({ priority: b.priority, action });
        consumed.set(i, list);
      }
    }
    // A binding outside the winning sets is not evaluated: it starts afresh when it is again.
    for (const b of st.hiddenLatch) if (!seen.has(b)) st.hiddenLatch.delete(b);
    for (const b of st.holdDue.keys()) if (!seen.has(b)) st.holdDue.delete(b);
    for (const b of st.holdLatch) if (!seen.has(b)) st.holdLatch.delete(b);
    // Holds started together take their keys in Action order: sets by descending Priority, then
    // Name, then binding declaration order.
    started.sort((x, y) => y.set.priority - x.set.priority || (x.set.name < y.set.name ? -1 : x.set.name > y.set.name ? 1 : 0) || x.b.order - y.b.order);
    if (!read) for (const { b } of started) st.holdDue.set(b, { due: st.now + b.hold!, key: this.order() });
    st.onBindings = on;
    for (const s of out.values()) if (s.on) s.hiddenOff = false;
    return out;
  }

  /** Whether a binding's value is nonzero after its modifiers, for a chord every input's (§11.10 rule 2), from `get`. */
  private valueOn(b: Binding, get: (input: string) => number): boolean {
    const isOn = (i: string) => {
      const v = get(i);
      return v !== 0 && b.steps.reduce((x, f) => f(x), v) !== 0;
    };
    return b.vector ? this.vectorOf(b, get).some((c) => c !== 0) : b.chord ? b.inputs.every(isOn) : b.inputs.some(isOn);
  }

  /** The value of an Axis2D or Axis3D binding after its modifiers (§11.5, §11.6), from `get`. */
  private vectorOf(b: Binding, get: (input: string) => number): number[] {
    return b.vector!.steps.reduce((v, f) => f(v), b.vector!.read(get));
  }

  /**
   * The value of an Axis2D or Axis3D action after modifiers, given the active sets (§11.10 "One value
   * per Action"): the value of its highest-`priority` binding in its winning set that is on, the
   * first declared on a tie, else zeros. A binding is on as for the action's edges, with `player`'s
   * state: a hidden binding, one latched until release (rule 5, or hidden then released), and one
   * whose `holdThreshold` has not been reached give no value. `get` reads raw values, by default as
   * the router has processed them; values not yet routed are read as if routed now, with no hold
   * started. Undefined for an action that is not an axis of 2 or 3 components or that no applying
   * mapping binds; zeros when its bindings were all refused.
   */
  vectorValue(action: string, active: ActionSetDefinition[], get?: (input: string) => number, player = 0): number[] | undefined {
    const a = this.actions.get(action);
    const dims = a?.valueType === 'Axis2D' ? 2 : a?.valueType === 'Axis3D' ? 3 : 0;
    if (!dims || !this.declared.has(action)) return undefined;
    const st = this.state(player);
    const read = get ?? ((input: string) => st.raw.get(input) ?? 0);
    // A dry evaluation on a copy of the player's state: nothing of the router changes.
    const copy: PlayerState = {
      ...st, hiddenLatch: new Set(st.hiddenLatch), holdDue: new Map(st.holdDue), holdLatch: new Set(st.holdLatch),
    };
    const state = this.states(copy, active, true, read).get(action)!;
    // Rule 5: an action that turns on while latched stays off until its value returns to zero.
    const zero = new Array<number>(dims).fill(0);
    if (!state.on || (!st.held.has(action) && st.latched.has(action))) return zero;
    const set = this.winningSet(action, active);
    const list = [...((set && st.bindings.get(set.name)?.get(action)) || [])].filter((b) => b.vector && copy.onBindings.has(b));
    list.sort((x, y) => y.priority - x.priority || x.order - y.order);
    return list.length ? this.vectorOf(list[0], read) : zero;
  }

  /** The next hold of `player` not yet completed, if any (§11.10): the earliest due, then the lowest key. */
  nextHold(player = 0): { due: number; key: number } | undefined {
    const st = this.state(player);
    let next: { due: number; key: number } | undefined;
    for (const [b, h] of st.holdDue) {
      if (!st.onBindings.has(b) && (!next || h.due < next.due || (h.due === next.due && h.key < next.key))) next = h;
    }
    return next && { ...next };
  }

  /**
   * Re-evaluates every action of `player` at `now`, a hold instant between updates or at one
   * (§11.10 "Hold thresholds"): the holds due at `now` with a key up to `key` complete, each turning
   * its action on, with its edges, as an input call would.
   */
  processHolds(now: number, key: number, activeSets: () => ActionSetDefinition[], emit: (edge: ActionEdge) => void, player = 0): void {
    const st = this.state(player);
    st.now = now;
    const active = activeSets();
    const turnedOn = new Set<string>();
    this.settleSets(st, active, emit, turnedOn);
    st.holdLimit = key;
    try {
      this.evaluate(st, active, true, emit, turnedOn);
    } finally {
      st.holdLimit = -Infinity;
    }
  }

  /**
   * Re-evaluates every action, in action declaration order. `byInput`: after an input call, whose
   * edges trigger (rule 3). Otherwise after a change of the active sets or of the bindings: an
   * action that would turn on is latched off (rule 5), and one that turns off emits its held change
   * only (rule 6). `turnedOn` collects the actions that turned on.
   */
  private evaluate(st: PlayerState, active: ActionSetDefinition[], byInput: boolean, emit: (edge: ActionEdge) => void, turnedOn: Set<string>): void {
    const states = this.states(st, active, byInput);
    for (const a of this.callOrder(st, active)) {
      const { raw, on: bound, hiddenOff } = states.get(a.name)!;
      if (!raw) st.latched.delete(a.name);
      const was = st.held.has(a.name);
      if (bound && !was && (!byInput || st.latched.has(a.name))) {
        st.latched.add(a.name);
        continue;
      }
      if (bound === was) continue;
      if (bound) st.held.add(a.name);
      else st.held.delete(a.name);
      const since = st.onSince.get(a.name);
      if (bound) st.onSince.set(a.name, st.now);
      else st.onSince.delete(a.name);
      emit({ kind: 'held', action: a.name, held: bound });
      if (bound) turnedOn.add(a.name);
      // An action turned off by hiding emits no OnReleased (§11.10 "A hidden Action"), nor a tap;
      // turned off without a release, a pending first tap is dropped.
      if (!byInput || (!bound && hiddenOff)) {
        if (!bound) st.firstTap.delete(a.name);
        continue;
      }
      const set = this.winningSet(a.name, active)?.name;
      const trigger: ActionEdge = { kind: 'trigger', action: a.name, ...(set !== undefined && { set }), byInput: true };
      if (bound && (a.trigger === 'OnPressed' || a.trigger === 'WhileHeld')) emit(trigger);
      if (!bound && a.trigger === 'OnReleased') emit(trigger);
      // §11.2 "Taps": a tap is a press and the next release at most `tapThreshold` apart, inclusive.
      if (bound || since === undefined) continue;
      const tap = st.now <= since + a.tapThreshold!;
      if (a.trigger === 'OnTap' && tap) emit(trigger);
      if (a.trigger === 'OnDoubleTap') {
        const first = st.firstTap.get(a.name);
        if (!tap) st.firstTap.delete(a.name);
        else if (first !== undefined && since <= first + a.doubleTapWindow!) {
          // The second tap: triggers, and the count starts again.
          st.firstTap.delete(a.name);
          emit(trigger);
        } else st.firstTap.set(a.name, st.now);
      }
    }
  }

  /**
   * The actions in the order their edges trigger within one call (§11.10 "One call, several
   * Actions"): by winning set, descending `priority` then `name`, then by the declaration order of
   * the action's first binding in that set. Actions with no winning set or no binding come last, in
   * declaration order.
   */
  private callOrder(st: PlayerState, active: ActionSetDefinition[]): ActionDefinition[] {
    const keyed = [...this.actions.values()].map((a, i) => {
      const set = this.winningSet(a.name, active);
      const first = set && st.bindings.get(set.name)?.get(a.name)?.[0];
      return { a, i, set: first ? set : undefined, order: first ? first.order : 0 };
    });
    keyed.sort((x, y) => {
      if (!x.set || !y.set) return (x.set ? 0 : 1) - (y.set ? 0 : 1) || x.i - y.i;
      return y.set.priority - x.set.priority
        || (x.set.name < y.set.name ? -1 : x.set.name > y.set.name ? 1 : 0)
        || x.order - y.order || x.i - y.i;
    });
    return keyed.map((k) => k.a);
  }

  /** Applies a change of the active sets, if any, since the router last looked. */
  private settleSets(st: PlayerState, active: ActionSetDefinition[], emit: (edge: ActionEdge) => void, turnedOn: Set<string>): void {
    const key = active.map((s) => s.name).join('\n');
    if (key === st.lastSets) return;
    st.lastSets = key;
    this.evaluate(st, active, false, emit, turnedOn);
  }

  /** Starts an update of `player` at `now`: a change of the active sets is applied first. */
  beginUpdate(now: number, activeSets: () => ActionSetDefinition[], emit: (edge: ActionEdge) => void, player = 0): void {
    const st = this.state(player);
    st.now = now;
    st.turnedOn = new Set();
    this.settleSets(st, activeSets(), emit, st.turnedOn);
  }

  /**
   * One input call of `player` within an update (§11.10 rules 1 to 3). A vector value changes all the
   * components of a vector Device Input in this one call (§11.10 "Vector inputs"): one evaluation,
   * so a diagonal move makes no intermediate value and no extra edge.
   */
  change(input: string, value: RawValue, activeSets: () => ActionSetDefinition[], emit: (edge: ActionEdge) => void, player = 0): void {
    const st = this.state(player);
    for (const [name, c] of rawComponents(input, value)) {
      if (c === 0) st.raw.delete(name);
      else st.raw.set(name, c);
    }
    const active = activeSets();
    this.settleSets(st, active, emit, st.turnedOn);
    this.evaluate(st, active, true, emit, st.turnedOn);
  }

  /**
   * After `applyOverrides`, within an update (§11.8 "A changed binding is released, then new"): a
   * changed binding turns off. An action on only through changed bindings turns off with no
   * `OnReleased` and no tap (rule 6); a changed binding whose new input is already held stays off
   * until its value returns to zero, then the next press turns it on; a hold in progress on it is
   * dropped, and starts afresh at the next press. The buffer is not touched.
   */
  rebound(activeSets: () => ActionSetDefinition[], emit: (edge: ActionEdge) => void, player = 0): void {
    const st = this.state(player);
    // A changed binding drops its pending tap state, like a pending hold.
    for (const a of st.reboundActions) st.firstTap.delete(a);
    const get = (input: string) => st.raw.get(input) ?? 0;
    for (const b of st.fresh) if (this.valueOn(b, get)) st.hiddenLatch.add(b);
    st.fresh = [];
    const active = activeSets();
    this.settleSets(st, active, emit, st.turnedOn);
    this.evaluate(st, active, false, emit, st.turnedOn);
  }

  /** Records an input call of a player that controls no GC: its raw state follows, nothing is evaluated. */
  setRaw(input: string, value: RawValue, player = 0): void {
    const st = this.state(player);
    for (const [name, c] of rawComponents(input, value)) {
      if (c === 0) st.raw.delete(name);
      else st.raw.set(name, c);
    }
  }

  /**
   * §11.9 "A player changes GC", first half: every action of `player` that is on turns off, with its
   * held change only (no `OnReleased`, no tap), in the order of `activeSets` (the old GC's); holds in
   * progress, pending first taps and latches are dropped.
   */
  release(activeSets: () => ActionSetDefinition[], emit: (edge: ActionEdge) => void, player = 0): void {
    const st = this.state(player);
    const held = this.callOrder(st, activeSets()).filter((a) => st.held.has(a.name));
    st.held.clear();
    st.onSince.clear();
    st.firstTap.clear();
    st.latched.clear();
    st.holdDue.clear();
    st.holdLatch.clear();
    st.onBindings = new Set();
    st.lastSets = undefined;
    for (const a of held) emit({ kind: 'held', action: a.name, held: false });
  }

  /**
   * §11.9 "A player changes GC", second half: `player` now routes to a GC whose active sets are
   * `activeSets`, from `now` within an update. Its sets are activated from them, and an input already
   * held stays off until it is released (§11.10 rule 5).
   */
  control(now: number, activeSets: () => ActionSetDefinition[], emit: (edge: ActionEdge) => void, player = 0): void {
    const st = this.state(player);
    st.now = now;
    st.turnedOn = new Set();
    st.lastSets = undefined;
    this.settleSets(st, activeSets(), emit, st.turnedOn);
  }

  /** Ends an update of `player`: a change of the active sets, then the `WhileHeld` repeats (rule 4). */
  endUpdate(activeSets: () => ActionSetDefinition[], emit: (edge: ActionEdge) => void, player = 0): void {
    const st = this.state(player);
    this.settleSets(st, activeSets(), emit, st.turnedOn);
    for (const a of this.actions.values()) {
      if (a.trigger === 'WhileHeld' && st.held.has(a.name) && !st.turnedOn.has(a.name)) emit({ kind: 'trigger', action: a.name });
    }
  }

  /**
   * One update of `player`: processes the raw changes recorded since the last call, in call order,
   * emitting each edge as it happens (§11.10 rules 1 to 3), then one `WhileHeld` trigger per action
   * still on that did not turn on during this update (rule 4). Before each change and at the end, a
   * change of the active sets is applied first (rules 5, 6): `activeSets` is called each time, as
   * triggers may change the owner's tags.
   */
  process(
    changes: readonly (readonly [string, RawValue])[],
    activeSets: () => ActionSetDefinition[],
    emit: (edge: ActionEdge) => void,
    now?: number,
    player = 0,
  ): void {
    this.beginUpdate(now ?? this.state(player).now, activeSets, emit, player);
    for (const [input, value] of changes) this.change(input, value, activeSets, emit, player);
    this.endUpdate(activeSets, emit, player);
  }
}
