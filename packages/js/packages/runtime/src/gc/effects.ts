// Gameplay Effect definitions (§9), normalised from the entity-schema field names.
import { UgasError, wrongKind, type RuntimeErrorCode } from '../errors.ts';
import { longDurationPolicy, longPeriod } from '../game.ts';
import { longForm } from '../long-form.ts';
import type { Operation } from './attributes.ts';

export type DurationPolicy = 'Instant' | 'HasDuration' | 'Infinite';
export type ExecutionPolicy = 'RunInParallel' | 'RunInSequence' | 'RunInMerge';
/** What an application at `maxInstances` does (§9.6 "At the cap"). */
export type OverflowPolicy = 'Reject' | 'RefreshDuration' | 'ReplaceOldest';

/**
 * An `AttributeBased` magnitude (§9.4.2): `(AttributeValue + preMultiplyAdditive) × coefficient +
 * postMultiplyAdditive`, where `AttributeValue` is the backing attribute's clamped Current Value.
 */
export interface AttributeBasedMagnitude {
  type: 'AttributeBased';
  backingAttribute: string;
  /** Which GC the backing attribute is read from: `source` the instigator (default), `target` the GC the effect is on. */
  source: 'Source' | 'Target';
  coefficient: number;
  preMultiplyAdditive: number;
  postMultiplyAdditive: number;
  /** True: evaluated once when the instance starts. False (default): live on a durational modifier. */
  snapshot: boolean;
}

/**
 * A `ScalableFloat` that reads a curve (§9.4.2): `Curve(Level)`, or `value × Curve(Level)` when
 * `value` is given, at the Level of the application (§9.9). Resolved to a number when the
 * application is made, from the curves of the controller the effect is on.
 */
export interface CurveMagnitude {
  type: 'Curve';
  curve: string;
  value?: number;
}

/** A static number, an `AttributeBased` magnitude, or a curve read at the application's level. */
export type Magnitude = number | AttributeBasedMagnitude | CurveMagnitude;

export interface EffectModifier {
  attribute: string;
  operation: Operation;
  magnitude: Magnitude;
  channel?: string;
}

/** §9.4.2's formula, given the backing attribute's value. */
export function evaluateAttributeBased(m: AttributeBasedMagnitude, attributeValue: number): number {
  return (attributeValue + m.preMultiplyAdditive) * m.coefficient + m.postMultiplyAdditive;
}

/** An effect with every default filled in; magnitudes are numbers or `AttributeBased`. */
export interface EffectDefinition {
  name: string;
  durationPolicy: DurationPolicy;
  /**
   * Only for HasDuration. A static number, or an `AttributeBased` magnitude evaluated once, when
   * the effect is applied (§9.4.2); its `snapshot` flag has no effect there.
   */
  duration?: Magnitude;
  /** Only for a periodic durational effect. */
  period?: { period: number; executeOnApplication: boolean };
  modifiers: EffectModifier[];
  grantedTags: string[];
  requiredTags: string[];
  blockedTags: string[];
  executionPolicy: ExecutionPolicy;
  maxInstances?: number;
  /** `overflowPolicy` (§9.6): absent means `Reject`. Only written with `maxInstances`. */
  overflowPolicy?: Exclude<OverflowPolicy, 'Reject'>;
  priority: number;
  /** `effectTags` (§9.1): describe the effect, never granted; read to match a removal on application. Absent when none. */
  effectTags?: readonly string[];
  /** `removeEffectsWithTags` (§9.1 "Removal on application"); absent when the effect lists none. */
  removeEffectsWithTags?: readonly string[];
  /**
   * `expirationEffects` (§9.2 "Expiration effects"): the names of the effects applied to the target
   * when an instance expires, in listed order, a name listed twice kept twice. HasDuration only;
   * absent when the effect lists none. A name is resolved at the expiry, not here.
   */
  expirationEffects?: readonly string[];
  /** `effectTags` lists `Gameplay.Effect.AuthoritativeOnly`: never applied speculatively (§13.7, §13.8.4). */
  authoritativeOnly?: boolean;
  /** `gameplayCues` (§12.2): cue tags, presentation only; absent when the effect lists none. */
  cues?: readonly string[];
  /** `grantedAbilities` (§9.8): one grant per entry while an instance runs; absent when the effect lists none. */
  grantedAbilities?: readonly EffectAbilityGrant[];
  /**
   * `executions` (§9.5): the `calculatorClass` of each calculation, in declaration order; absent
   * when the effect lists none. The host registers the code of each name (`ControllerGroup.registerCalculation`).
   */
  executions?: readonly string[];
  /** `area` (§17.3): the effect is applied to every anchor its query returns; absent for a single-target effect. */
  area?: AreaDefinition;
}

/** An effect's `area` (§17.3, schema §9), with its defaults filled in. */
export interface AreaDefinition {
  shape: 'Sphere' | 'Cone';
  /** Sphere radius or cone range, evaluated once at application (§17.3 rule 2). */
  radius: Magnitude;
  /** Cone half-angle in degrees, 0 to 180; only for a Cone. */
  halfAngleDeg?: number;
  requireTags: readonly string[];
  excludeTags: readonly string[];
  /** Relative to the instigator (§17.3 rule 4). Default `ExcludeSelf`. */
  affiliation: 'Any' | 'Allied' | 'Hostile' | 'Neutral' | 'SelfOnly' | 'ExcludeSelf';
  /** 0: unbounded. */
  maxTargets: number;
}

/** One `grantedAbilities` entry of an effect (§9.8 `AbilityGrant`), its `level` defaulted to 1. */
export interface EffectAbilityGrant { ability: string; level: number; inputId?: string }

/** The `effectTags` entry marking an effect only the server applies (§13.7). */
export const AUTHORITATIVE_ONLY_TAG = 'Gameplay.Effect.AuthoritativeOnly';

type Raw = Record<string, unknown>;

const IGNORED = new Set(['$schema', 'kind', 'metadata']);

/** The definitions `normalizeEffect` made: told apart from a raw document by identity, not by a key. */
const NORMALIZED = new WeakSet<EffectDefinition>();

/** True when `v` is an `EffectDefinition` that `normalizeEffect` returned (a raw document never is). */
export function isEffectDefinition(v: unknown): v is EffectDefinition {
  return typeof v === 'object' && v !== null && NORMALIZED.has(v as EffectDefinition);
}
const KNOWN = new Set(['area', 'name', 'durationPolicy', 'duration', 'period', 'modifiers', 'grantedTags',
  'applicationRequiredTags', 'applicationBlockedTags', 'executionPolicy', 'maxInstances', 'overflowPolicy', 'priority', 'effectTags', 'removeEffectsWithTags', 'expirationEffects', 'gameplayCues', 'grantedAbilities', 'executions']);
const OPERATIONS = new Set<Operation>(['Add', 'Multiply', 'AddPost', 'Override']);
const DURATION_POLICIES = new Set<DurationPolicy>(['Instant', 'HasDuration', 'Infinite']);
const EXECUTION_POLICIES = new Set<ExecutionPolicy>(['RunInParallel', 'RunInSequence', 'RunInMerge']);

const AB_FIELDS = new Set(['type', 'backingAttribute', 'source', 'coefficient', 'preMultiplyAdditive', 'postMultiplyAdditive', 'snapshot']);

const SF_FIELDS = new Set(['type', 'value', 'curve', 'curveInput']);

const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Converts an effect in entity-schema form (or the conformance corpus's simplified form) to an
 * `EffectDefinition`. A `duration` or `period` is a number or a `ScalableFloat` with a static
 * `value`; a `duration` or a modifier `magnitude` may also be `AttributeBased` or a `ScalableFloat`
 * that reads a `curve` (§9.4.2); a `period` reads no curve. Anything this runtime
 * cannot express (`SetByCaller`, `CustomCalculation`, ...) throws, naming
 * the effect and the field.
 */
export function normalizeEffect(input: unknown): EffectDefinition {
  if (!isObj(input)) throw new UgasError('data-refused', `effect must be an object, got ${JSON.stringify(input)}`);
  // Every short form of the pinned spec (a `duration` group, `seconds`, `Set.Attribute`, a root
  // `description`) written out first, by the spec's own `longForm`.
  const raw = longForm(input, 'gameplay_effect') as Raw;
  const name = raw.name;
  if (typeof name !== 'string' || !name) throw new UgasError('data-refused', `effect has no name: ${JSON.stringify(raw)}`);
  const fail = (field: string, why: string, code: RuntimeErrorCode = 'data-refused'): never => {
    throw new UgasError(code, `effect ${JSON.stringify(name)}: ${field}: ${why}`);
  };
  const wrong = wrongKind(input, 'gameplay_effect', 'an effect');
  if (wrong) fail('kind', wrong);
  for (const key of Object.keys(raw)) {
    if (!IGNORED.has(key) && !KNOWN.has(key)) fail(key, 'unknown field');
  }

  const scalar = (v: unknown, field: string): number => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : fail(field, 'must be finite');
    if (!isObj(v)) return fail(field, `expected a number or a magnitude definition, got ${JSON.stringify(v)}`);
    if (v.type !== 'ScalableFloat') return fail(field, `magnitude type ${JSON.stringify(v.type)} is not supported here`, 'not-implemented');
    if ('curve' in v) return fail(field, 'reads no curve (§9.4.2)');
    for (const k of Object.keys(v)) if (k !== 'type' && k !== 'value') fail(`${field}.${k}`, 'not supported on a static ScalableFloat', 'not-implemented');
    if (typeof v.value !== 'number' || !Number.isFinite(v.value)) return fail(field, 'ScalableFloat needs a finite value');
    return v.value;
  };
  const magnitude = (v: unknown, field: string): Magnitude => {
    if (isObj(v) && v.type === 'ScalableFloat' && 'curve' in v) {
      for (const k of Object.keys(v))
        if (!SF_FIELDS.has(k)) fail(`${field}.${k}`, 'not supported on a ScalableFloat', 'not-implemented');
      if ((v.curveInput ?? 'Level') !== 'Level') fail(`${field}.curveInput`, `only Level is supported, got ${JSON.stringify(v.curveInput)}`, 'not-implemented');
      if (typeof v.curve !== 'string' || !v.curve) return fail(`${field}.curve`, 'must be a curve name');
      if (v.value !== undefined && (typeof v.value !== 'number' || !Number.isFinite(v.value))) fail(`${field}.value`, 'must be a finite number');
      return { type: 'Curve', curve: v.curve, ...(v.value !== undefined && { value: v.value as number }) };
    }
    if (!isObj(v) || v.type !== 'AttributeBased') return scalar(v, field);
    for (const k of Object.keys(v))
      if (!AB_FIELDS.has(k)) fail(`${field}.${k}`, 'not a field of an AttributeBased magnitude');
    if (typeof v.backingAttribute !== 'string' || !v.backingAttribute) return fail(`${field}.backingAttribute`, 'must be an attribute name');
    const num = (k: string, dflt: number): number => {
      const x = v[k] ?? dflt;
      return typeof x === 'number' && Number.isFinite(x) ? x : fail(`${field}.${k}`, 'must be a finite number');
    };
    const source = v.source ?? 'Source';
    if (source !== 'Source' && source !== 'Target') fail(`${field}.source`, `unknown value ${JSON.stringify(v.source)}`);
    const snapshot = v.snapshot ?? false;
    if (typeof snapshot !== 'boolean') fail(`${field}.snapshot`, 'must be a boolean');
    return {
      type: 'AttributeBased', backingAttribute: v.backingAttribute, source: source as 'Source' | 'Target',
      coefficient: num('coefficient', 1), preMultiplyAdditive: num('preMultiplyAdditive', 0),
      postMultiplyAdditive: num('postMultiplyAdditive', 0), snapshot: snapshot as boolean,
    };
  };
  const tags = (field: string): string[] => {
    const v = raw[field] ?? [];
    if (!Array.isArray(v) || !v.every((t) => typeof t === 'string')) return fail(field, 'must be a list of tags');
    return v as string[];
  };

  // §9.2: a period does not infer a policy; with neither duration nor policy the effect is refused.
  if (input.period !== undefined && input.duration === undefined && input.durationPolicy === undefined)
    fail('period', 'an effect with a period writes a duration or durationPolicy: Infinite (§9.2)');
  const durationPolicy = longDurationPolicy(raw) as DurationPolicy;
  if (!DURATION_POLICIES.has(durationPolicy)) fail('durationPolicy', `unknown value ${JSON.stringify(raw.durationPolicy)}`);
  const executionPolicy = (raw.executionPolicy ?? 'RunInParallel') as ExecutionPolicy;
  if (!EXECUTION_POLICIES.has(executionPolicy)) fail('executionPolicy', `unknown value ${JSON.stringify(raw.executionPolicy)}`);

  const def: EffectDefinition = {
    name, durationPolicy, executionPolicy, modifiers: [],
    grantedTags: tags('grantedTags'),
    requiredTags: tags('applicationRequiredTags'),
    blockedTags: tags('applicationBlockedTags'),
    priority: 0,
  };
  const cues = tags('gameplayCues');
  if (cues.length) def.cues = [...new Set(cues)];
  const effectTags = tags('effectTags');
  if (effectTags.length) def.effectTags = effectTags;
  if (effectTags.includes(AUTHORITATIVE_ONLY_TAG)) def.authoritativeOnly = true;
  const removes = tags('removeEffectsWithTags');
  if (removes.length) def.removeEffectsWithTags = removes;
  if (raw.expirationEffects !== undefined) {
    const list = raw.expirationEffects;
    if (!Array.isArray(list) || !list.every((n) => typeof n === 'string' && n.length > 0)) fail('expirationEffects', 'must be a list of effect names');
    // The schema allows the field on a HasDuration effect only (§9.2).
    if (durationPolicy !== 'HasDuration') fail('expirationEffects', 'only a HasDuration effect lists expirationEffects (§9.2)');
    if ((list as string[]).length) def.expirationEffects = [...(list as string[])];
  }
  if (raw.priority !== undefined) {
    if (typeof raw.priority !== 'number' || !Number.isFinite(raw.priority)) fail('priority', 'must be a number');
    def.priority = raw.priority as number;
  }

  if (durationPolicy === 'HasDuration') {
    if (raw.duration === undefined) fail('duration', 'required for HasDuration');
    const duration = magnitude(raw.duration, 'duration');
    if (typeof duration === 'number' && duration <= 0) fail('duration', 'must be positive');
    def.duration = duration;
  }
  if (raw.period !== undefined && durationPolicy !== 'Instant') {
    const p = longPeriod(raw.period);
    if (!isObj(p)) return fail('period', 'must be a number or an object');
    // A number period names the path as written (§9.3).
    const at = typeof input.period === 'number' ? 'period'
      : isObj(input.period) && input.period.period === undefined && input.period.seconds !== undefined ? 'period.seconds' : 'period.period';
    const period = scalar(p.period, at);
    if (period <= 0) fail(at, 'must be positive');
    const eoa = p.executeOnApplication ?? false;
    if (typeof eoa !== 'boolean') fail('period.executeOnApplication', 'must be a boolean');
    def.period = { period, executeOnApplication: eoa as boolean };
  }
  if (raw.maxInstances !== undefined) {
    const n = raw.maxInstances;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) fail('maxInstances', 'must be a positive integer');
    def.maxInstances = n as number;
  }
  if (raw.overflowPolicy !== undefined) {
    const o = raw.overflowPolicy;
    if (o !== 'Reject' && o !== 'RefreshDuration' && o !== 'ReplaceOldest') fail('overflowPolicy', `unknown value ${JSON.stringify(o)}`);
    // The schema requires maxInstances with it (§9.6).
    if (raw.maxInstances === undefined) fail('overflowPolicy', 'requires maxInstances');
    if (o !== 'Reject') def.overflowPolicy = o as Exclude<OverflowPolicy, 'Reject'>;
  }

  if (raw.grantedAbilities !== undefined) {
    // An Instant effect is never active, so it cannot grant (§9.8); the schema refuses the key.
    if (durationPolicy === 'Instant') fail('grantedAbilities', 'an Instant effect grants no ability (§9.8)');
    const list = raw.grantedAbilities;
    if (!Array.isArray(list)) return fail('grantedAbilities', 'must be a list');
    const grants = list.map((g: unknown, i): EffectAbilityGrant => {
      const field = `grantedAbilities[${i}]`;
      if (!isObj(g)) return fail(field, 'must be an object');
      for (const k of Object.keys(g)) if (k !== 'abilityClass' && k !== 'level' && k !== 'inputId') fail(`${field}.${k}`, 'unknown field');
      if (typeof g.abilityClass !== 'string' || !g.abilityClass) return fail(`${field}.abilityClass`, 'must be an ability name');
      const level = g.level ?? 1;
      if (typeof level !== 'number' || !Number.isInteger(level) || level < 1) fail(`${field}.level`, 'must be an integer >= 1');
      if (g.inputId !== undefined && typeof g.inputId !== 'string') fail(`${field}.inputId`, 'must be a string');
      return { ability: g.abilityClass, level: level as number, ...(g.inputId !== undefined && { inputId: g.inputId as string }) };
    });
    if (grants.length) def.grantedAbilities = grants;
  }

  if (raw.executions !== undefined) {
    const list = raw.executions;
    if (!Array.isArray(list)) return fail('executions', 'must be a list');
    const names = list.map((x: unknown, i): string => {
      if (!isObj(x)) return fail(`executions[${i}]`, 'must be an object');
      for (const k of Object.keys(x)) if (k !== 'calculatorClass') fail(`executions[${i}].${k}`, 'unknown field');
      if (typeof x.calculatorClass !== 'string' || !x.calculatorClass) return fail(`executions[${i}].calculatorClass`, 'must be a calculation name');
      return x.calculatorClass;
    });
    if (names.length) def.executions = names;
  }

  if (raw.area !== undefined) def.area = area(raw.area, magnitude, fail);

  const mods = raw.modifiers ?? [];
  if (!Array.isArray(mods)) return fail('modifiers', 'must be a list');
  mods.forEach((m: unknown, i) => {
    const field = `modifiers[${i}]`;
    if (!isObj(m)) return fail(field, 'must be an object');
    if (typeof m.attribute !== 'string') fail(`${field}.attribute`, 'must be a string');
    if (!OPERATIONS.has(m.operation as Operation)) fail(`${field}.operation`, `unknown operation ${JSON.stringify(m.operation)}`);
    if (m.channel !== undefined && typeof m.channel !== 'string') fail(`${field}.channel`, 'must be a string');
    const mod: EffectModifier = {
      attribute: m.attribute as string,
      operation: m.operation as Operation,
      magnitude: magnitude(m.magnitude, `${field}.magnitude`),
    };
    if (m.channel !== undefined) mod.channel = m.channel as string;
    def.modifiers.push(mod);
  });
  NORMALIZED.add(def);
  return def;
}

const TAG = /^[A-Z][a-zA-Z0-9]*(\.[A-Z][a-zA-Z0-9]*)*$/;
const AREA_FIELDS = new Set(['shape', 'radius', 'halfAngleDeg', 'requireTags', 'excludeTags', 'affiliation', 'maxTargets']);
const AFFILIATIONS = new Set(['Any', 'Allied', 'Hostile', 'Neutral', 'SelfOnly', 'ExcludeSelf']);

/** An effect's `area` (§17.3), with every check the schema makes. */
function area(a: unknown, magnitude: (v: unknown, field: string) => Magnitude, fail: (field: string, why: string) => never): AreaDefinition {
  if (!isObj(a)) return fail('area', 'must be an object');
  for (const k of Object.keys(a)) if (!AREA_FIELDS.has(k)) fail(`area.${k}`, 'unknown field');
  const shape = a.shape;
  if (shape !== 'Sphere' && shape !== 'Cone') return fail('area.shape', `must be Sphere or Cone, got ${JSON.stringify(shape)}`);
  if (a.radius === undefined) fail('area.radius', `required for a ${shape}`);
  // The schema puts a positive minimum on a static radius, and on the Value of a ScalableFloat.
  if (isObj(a.radius) && a.radius.value !== undefined && typeof a.radius.value === 'number' && !(a.radius.value > 0)) fail('area.radius.value', 'must be positive');
  const radius = magnitude(a.radius, 'area.radius');
  if (typeof radius === 'number' && !(radius > 0)) fail('area.radius', 'must be positive');
  const tags = (k: string): string[] => {
    const v = a[k] ?? [];
    if (!Array.isArray(v) || !v.every((t) => typeof t === 'string' && TAG.test(t))) return fail(`area.${k}`, 'must be a list of tags');
    return v as string[];
  };
  const affiliation = a.affiliation ?? 'ExcludeSelf';
  if (typeof affiliation !== 'string' || !AFFILIATIONS.has(affiliation)) fail('area.affiliation', `unknown value ${JSON.stringify(a.affiliation)}`);
  const maxTargets = a.maxTargets ?? 0;
  if (typeof maxTargets !== 'number' || !Number.isInteger(maxTargets) || maxTargets < 0) fail('area.maxTargets', 'must be an integer >= 0');
  const def: AreaDefinition = {
    shape, radius, requireTags: tags('requireTags'), excludeTags: tags('excludeTags'),
    affiliation: affiliation as AreaDefinition['affiliation'], maxTargets: maxTargets as number,
  };
  if (shape === 'Cone') {
    const h = a.halfAngleDeg;
    if (h === undefined) fail('area.halfAngleDeg', 'required for a Cone');
    if (typeof h !== 'number' || !(h >= 0 && h <= 180)) return fail('area.halfAngleDeg', 'must be a number from 0 to 180');
    def.halfAngleDeg = h;
  } else if (a.halfAngleDeg !== undefined) {
    // The schema allows it on a Sphere ("Cone shape only" is a description); a Sphere does not read it.
    const h = a.halfAngleDeg;
    if (typeof h !== 'number' || !(h >= 0 && h <= 180)) fail('area.halfAngleDeg', 'must be a number from 0 to 180');
  }
  return def;
}
