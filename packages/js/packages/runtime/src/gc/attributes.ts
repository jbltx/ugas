// Attributes (§5): Base and Current Values, the modifier pipeline (§5.3), clamping (§5.4)
// and the three-step Base Value write (§5.2).
import { UgasError } from '../errors.ts';
import { evaluateAttributeBased, type AttributeBasedMagnitude, type EffectModifier } from './effects.ts';

/** A bound is a number or the Name of another attribute (§5.4). */
export type Bound = number | string;

export interface AttributeDefinition {
  name: string;
  baseValue: number;
  min?: Bound;
  max?: Bound;
}

export type Operation = 'Add' | 'Multiply' | 'AddPost' | 'Override';

/** A modifier with its magnitude already resolved to a number. */
export interface ResolvedModifier {
  attribute: string;
  operation: Operation;
  magnitude: number;
  channel?: string;
}

/** A modifier as the pipeline reads it: resolved, with its effect's Priority. */
export interface PipelineModifier extends ResolvedModifier {
  priority: number;
}

/**
 * A modifier of one application, bound to the controller its `AttributeBased` magnitude reads (§9.4.2):
 * `from` is that controller's attributes, absent when it is the controller the effect is on. A
 * curve is already read at the application's level, so the magnitude is a number or `AttributeBased`.
 */
export interface BoundModifier extends Omit<EffectModifier, 'magnitude'> {
  magnitude: number | AttributeBasedMagnitude;
  from?: Attributes;
  /** A captured `snapshot` magnitude: the backing attribute's value it was captured from. */
  captured?: number;
  /** A late `source` read whose instigator is gone: its Attribute's kept value, now its value (§9.4.2, §14.3.2 `sourceLastValues`). */
  last?: number;
}

/** A Current-Value modifier of an active instance; an `AttributeBased` magnitude here is live (§9.4.2). */
interface ActiveModifier extends BoundModifier {
  owner: number;
  priority: number;
}

interface AttributeState {
  base: number;
  min?: Bound;
  max?: Bound;
  /** Current-Value modifiers of active effects, in the order they were added. */
  modifiers: ActiveModifier[];
  /**
   * Live magnitudes of instances waiting in a `RunInSequence` queue: they change no value, but
   * their dependencies stand from the moment the instance is queued (§9.4.2).
   */
  held: ActiveModifier[];
}

/** §5.3's clamp: max(min, min(max, x)), so Min wins when it exceeds Max. */
export function applyBounds(value: number, min: number | undefined, max: number | undefined): number {
  if (max !== undefined) value = Math.min(value, max);
  if (min !== undefined) value = Math.max(value, min);
  return value;
}

/** Steps 1-6 of the §5.3 pipeline, without the clamp. */
export function pipeline(base: number, modifiers: readonly PipelineModifier[]): number {
  let value = base;
  for (const m of modifiers) if (m.operation === 'Add') value += m.magnitude;
  // A Multiply magnitude is a factor. A channel that holds one modifier (a Multiply with no Channel
  // is its own channel) multiplies by its f as written; a named channel shared by two or more
  // multiplies by 1 + sum(f - 1), summed in modifier order. Channels multiply in first-appearance order.
  const groups = new Map<string | PipelineModifier, number[]>();
  for (const m of modifiers) {
    if (m.operation !== 'Multiply') continue;
    const key = m.channel === undefined ? m : m.channel;
    const g = groups.get(key);
    if (g) g.push(m.magnitude); else groups.set(key, [m.magnitude]);
  }
  const channels = new Map<string | PipelineModifier, number>();
  for (const [key, fs] of groups) {
    if (fs.length === 1) { channels.set(key, fs[0]!); continue; }
    let factor = 1;
    for (const f of fs) factor += f - 1;
    channels.set(key, factor);
  }
  for (const factor of channels.values()) value *= factor;
  for (const m of modifiers) if (m.operation === 'AddPost') value += m.magnitude;
  // Override: highest Priority wins, the last applied wins a tie.
  let winner: PipelineModifier | undefined;
  for (const m of modifiers) if (m.operation === 'Override' && (!winner || m.priority >= winner.priority)) winner = m;
  return winner ? winner.magnitude : value;
}

/** The attributes of one controller. */
export class Attributes {
  readonly names: readonly string[];
  private readonly state = new Map<string, AttributeState>();

  constructor(definitions: readonly AttributeDefinition[]) {
    for (const d of definitions) {
      if (this.state.has(d.name)) throw new UgasError('data-refused', `attribute ${JSON.stringify(d.name)} is declared twice`);
      if (!Number.isFinite(d.baseValue)) throw new UgasError('data-refused', `attribute ${JSON.stringify(d.name)}: baseValue must be a finite number`);
      this.state.set(d.name, { base: d.baseValue, min: d.min, max: d.max, modifiers: [], held: [] });
    }
    this.names = [...this.state.keys()];
    for (const [name, s] of this.state)
      for (const ref of [s.min, s.max])
        if (typeof ref === 'string' && !this.state.has(ref))
          throw new UgasError('data-refused', `attribute ${JSON.stringify(name)}: bound references unknown attribute ${JSON.stringify(ref)}`);
    for (const name of this.names) this.dependencies(name); // rejects cycles (§5.4 rule 3)
  }

  has(name: string): boolean {
    return this.state.has(name);
  }

  base(name: string): number {
    return this.get(name).base;
  }

  /**
   * The clamped Current Value (§5.3); an attribute-referenced bound is the referenced clamped
   * Current Value (§5.4). A live `AttributeBased` modifier reads its backing attribute's Current
   * Value now, on the controller it reads, so the value follows the backing attribute (§9.4.2),
   * also when that attribute is on another controller.
   */
  current(name: string): number {
    const s = this.get(name);
    const resolved = s.modifiers.map((m): PipelineModifier => typeof m.magnitude === 'number'
      ? (m as PipelineModifier)
      : { ...m, magnitude: evaluateAttributeBased(m.magnitude, (m.from ?? this).current(m.magnitude.backingAttribute)) });
    return applyBounds(pipeline(s.base, resolved), this.bound(s.min), this.bound(s.max));
  }

  /**
   * @internal A checkpoint restore: sets every Base Value as stored, unclamped, and drops every
   * Current-Value modifier (the restore adds the active instances' again).
   */
  restore(bases: Readonly<Record<string, number>>): void {
    for (const [name, s] of this.state) {
      s.base = bases[name]!;
      s.modifiers = [];
      s.held = [];
    }
  }

  /** Resolved `min`, or undefined when the attribute has none. */
  min(name: string): number | undefined {
    return this.bound(this.get(name).min);
  }

  /**
   * Adds the Current-Value modifiers of one effect instance. An `AttributeBased` magnitude stays
   * live, read from `from` when the modifier has one. Throws, adding nothing, when a live magnitude
   * would close a dependency cycle with other live magnitudes or attribute-referenced bounds
   * (§9.4.2), on this controller or through others, or names an unknown attribute.
   */
  addModifiers(owner: number, modifiers: readonly BoundModifier[], priority: number): void {
    for (const m of modifiers) {
      this.get(m.attribute);
      if (typeof m.magnitude !== 'number') (m.from ?? this).get(m.magnitude.backingAttribute);
    }
    for (const m of modifiers) this.get(m.attribute).modifiers.push({ ...m, owner, priority });
    if (!modifiers.some((m) => typeof m.magnitude !== 'number')) return;
    try {
      for (const m of modifiers) this.checkCycle(m.attribute);
    } catch (e) {
      this.removeModifiers(owner);
      throw e;
    }
  }

  /**
   * Replaces the magnitudes (and the controller a live one reads) of one effect instance's
   * Current-Value modifiers, keeping their place
   * in each attribute's list (a `RunInMerge` re-application, §9.6: the instance is not made the
   * last applied). `modifiers` are the instance's, in the order they were added.
   */
  replaceMagnitudes(owner: number, modifiers: readonly BoundModifier[]): void {
    for (const [name, s] of this.state) {
      const next = modifiers.filter((m) => m.attribute === name);
      let k = 0;
      s.modifiers = s.modifiers.map((m) => (m.owner === owner ? { ...m, magnitude: next[k]!.magnitude, from: next[k++]!.from } : m));
    }
  }

  /** Removes every Current-Value modifier of one effect instance, and the dependencies it holds while queued. */
  removeModifiers(owner: number): void {
    for (const s of this.state.values()) {
      s.modifiers = s.modifiers.filter((m) => m.owner !== owner);
      s.held = s.held.filter((m) => m.owner !== owner);
    }
  }

  /**
   * Holds the dependencies of a queued instance's live magnitudes (§9.4.2): they count for the
   * cycle check until the instance starts (its modifiers replace them) or leaves the queue.
   */
  hold(owner: number, modifiers: readonly BoundModifier[]): void {
    for (const m of modifiers) {
      if (typeof m.magnitude === 'number') continue;
      const s = this.get(m.attribute);
      s.held = [...s.held, { ...m, owner, priority: 0 }];
    }
  }

  /**
   * Whether the live magnitudes in `modifiers`, added for `owner` to the dependencies that stand
   * (live magnitudes, held ones, attribute-referenced bounds, on every controller), would close a
   * cycle (§9.4.2). With `replace`, `owner`'s own modifiers are left out first: a `RunInMerge`
   * re-application is checked against what the instance would have after the merge (§9.6).
   * Changes nothing.
   */
  closesCycle(owner: number, modifiers: readonly BoundModifier[], replace: boolean): boolean {
    const live = modifiers.filter((m) => typeof m.magnitude !== 'number');
    if (!live.length) return false;
    const saved = [...this.state.values()].map((s) => [s, s.modifiers, s.held] as const);
    try {
      if (replace) this.removeModifiers(owner);
      this.hold(owner, live);
      for (const m of live) this.checkCycle(m.attribute);
      return false;
    } catch (e) {
      if (e instanceof UgasError) return true;
      throw e;
    } finally {
      for (const [s, modifiers, held] of saved) { s.modifiers = modifiers; s.held = held; }
    }
  }

  /** Whether the standing dependencies (bounds, live and held magnitudes, on every controller) form a cycle (§9.4.2). Changes nothing. */
  hasCycle(): boolean {
    try {
      for (const n of this.names) this.checkCycle(n);
      return false;
    } catch (e) {
      if (e instanceof UgasError) return true;
      throw e;
    }
  }

  /**
   * One Base Value write (§5.2): re-clamp each target, operate in authored order, clamp.
   * An Instant `Multiply` multiplies by its factor f with no channel grouping; `Override` sets.
   */
  write(modifiers: readonly ResolvedModifier[]): void {
    const targets = [...new Set(modifiers.map((m) => m.attribute))];
    this.clampBases(targets);
    for (const m of modifiers) {
      const s = this.get(m.attribute);
      switch (m.operation) {
        case 'Add': case 'AddPost': s.base += m.magnitude; break;
        case 'Multiply': s.base *= m.magnitude; break;
        case 'Override': s.base = m.magnitude; break;
      }
    }
    this.clampBases(targets);
  }

  /** Clamps stored Base Values, a referenced attribute before the ones bounded by it. */
  private clampBases(names: readonly string[]): void {
    const pending = [...names];
    while (pending.length) {
      // The first (authored-order) attribute that depends on no other pending one.
      const i = pending.findIndex((n) => !pending.some((o) => o !== n && this.dependencies(n).has(o)));
      const [name] = pending.splice(i, 1) as [string];
      const s = this.get(name);
      s.base = applyBounds(s.base, this.bound(s.min), this.bound(s.max));
    }
  }

  /** Throws when the attributes `name` reads, on any controller, lead back to an attribute already on the path. */
  private checkCycle(name: string, path: [Attributes, string][] = []): void {
    if (path.some(([a, n]) => a === this && n === name))
      throw new UgasError('data-refused', `circular attribute dependency (bounds or live AttributeBased magnitudes) ${[...path.map(([, n]) => n), name].join(' -> ')}`);
    const s = this.get(name);
    const next = path.concat([[this, name]]);
    for (const b of [s.min, s.max]) if (typeof b === 'string') this.checkCycle(b, next);
    for (const m of [...s.modifiers, ...s.held])
      if (typeof m.magnitude !== 'number') (m.from ?? this).checkCycle(m.magnitude.backingAttribute, next);
  }

  /**
   * Every attribute of this controller that `name`'s bounds and live magnitudes reach, transitively
   * (a magnitude read from another controller is not followed). Throws on a cycle.
   */
  private dependencies(name: string, path: string[] = []): Set<string> {
    if (path.includes(name))
      throw new UgasError('data-refused', `circular attribute dependency (bounds or live AttributeBased magnitudes) ${[...path, name].join(' -> ')}`);
    const out = new Set<string>();
    const s = this.get(name);
    const live = s.modifiers.flatMap((m) => (typeof m.magnitude === 'number' || m.from ? [] : [m.magnitude.backingAttribute]));
    for (const ref of [s.min, s.max, ...live]) {
      if (typeof ref !== 'string') continue;
      out.add(ref);
      for (const r of this.dependencies(ref, [...path, name])) out.add(r);
    }
    return out;
  }

  private bound(b: Bound | undefined): number | undefined {
    return typeof b === 'string' ? this.current(b) : b;
  }

  private get(name: string): AttributeState {
    const s = this.state.get(name);
    if (!s) throw new Error(`unknown attribute ${JSON.stringify(name)}`);
    return s;
  }
}
