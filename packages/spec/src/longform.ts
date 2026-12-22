/**
 * Short forms expanded: a tool that reads a document's structure itself calls `longForm`
 * first, so `abilities: [GA_Fireball]` reads like `abilities: [{abilityClass: GA_Fireball}]`.
 *
 * Schema-driven: walking the document with its type's schema, a value that is a number or a
 * string where the schema takes an object or that primitive is a short form. A number becomes
 * `{type: ScalableFloat, value: n}` (a magnitude, §9.4.2); a string becomes an object whose
 * first required property (or first property) is that string (§4.6, §7). The input is not
 * mutated, and expanding an expanded document changes nothing.
 */
import { schemas } from './generated/data.js';
import type { EntityType } from './generated/meta.js';

type Schema = Record<string, unknown>;

function resolve(root: Schema, s: Schema): Schema {
  let cur = s;
  for (let i = 0; i < 32 && typeof cur.$ref === 'string'; i++) {
    const ref = cur.$ref as string;
    if (!ref.startsWith('#/')) break;
    let t: unknown = root;
    for (const part of ref.slice(2).split('/')) t = (t as Schema)?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
    if (!t || typeof t !== 'object') break;
    const { $ref: _ignored, ...rest } = cur;
    cur = { ...(t as Schema), ...rest };
  }
  return cur;
}

const types = (s: Schema): string[] => (Array.isArray(s.type) ? (s.type as string[]) : typeof s.type === 'string' ? [s.type] : []);

/** The object a short form stands for, or undefined when `v` is not one at this place. */
function expandShort(s: Schema, v: unknown): Record<string, unknown> | undefined {
  const t = types(s);
  if (!t.includes('object')) return undefined;
  const props = (s.properties ?? {}) as Record<string, unknown>;
  if (typeof v === 'number' && (t.includes('number') || t.includes('integer'))) {
    if ('type' in props && 'value' in props) return { type: 'ScalableFloat', value: v };
    // An effect's period (§9.3): a number n is {period: n}.
    if (Array.isArray(s.required) && s.required.length === 1 && s.required[0] === 'period' && 'period' in props) return { period: v };
    return undefined;
  }
  if (typeof v === 'string' && t.includes('string')) {
    const key = (Array.isArray(s.required) && typeof s.required[0] === 'string' ? s.required[0] : Object.keys(props)[0]) as string | undefined;
    return key ? { [key]: v } : undefined;
  }
  return undefined;
}

/** The sub-schemas that also apply at this place. */
function branches(s: Schema): Schema[] {
  const out: Schema[] = [];
  for (const k of ['allOf', 'anyOf', 'oneOf']) if (Array.isArray(s[k])) out.push(...(s[k] as Schema[]));
  for (const k of ['then', 'else']) if (s[k] && typeof s[k] === 'object') out.push(s[k] as Schema);
  return out;
}

function walk(root: Schema, schema: Schema, v: unknown, depth: number): unknown {
  if (depth > 64 || !schema || typeof schema !== 'object') return v;
  const s = resolve(root, schema);
  const short = expandShort(s, v);
  if (short) return walk(root, s, short, depth + 1);
  let out = v;
  if (Array.isArray(v)) {
    const items = s.items;
    if (items && typeof items === 'object' && !Array.isArray(items)) {
      out = v.map((item) => walk(root, items as Schema, item, depth + 1));
    } else if (Array.isArray(items)) {
      out = v.map((item, i) => (items[i] ? walk(root, items[i] as Schema, item, depth + 1) : item));
    }
  } else if (v && typeof v === 'object') {
    const props = (s.properties ?? {}) as Record<string, Schema>;
    const patterns = Object.entries((s.patternProperties ?? {}) as Record<string, Schema>);
    const extra = s.additionalProperties && typeof s.additionalProperties === 'object' ? (s.additionalProperties as Schema) : undefined;
    const obj: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      const sub = Object.hasOwn(props, k) ? props[k] : (patterns.find(([p]) => new RegExp(p, 'u').test(k))?.[1] ?? extra);
      obj[k] = sub ? walk(root, sub, val, depth + 1) : val;
    }
    out = obj;
  }
  for (const b of branches(s)) out = walk(root, b, out, depth + 1);
  return out;
}

/** Short kind values (§1.3) and the long value each stands for. */
const SHORT_KINDS: Record<string, string> = { Effect: 'GameplayEffect', Ability: 'GameplayAbility', Controller: 'GameplayController' };

/** The type a document names: its `kind` (long or short value), else its `$schema`. */
function typeOf(document: unknown): EntityType | undefined {
  if (!document || typeof document !== 'object' || Array.isArray(document)) return undefined;
  const d = document as Record<string, unknown>;
  if (typeof d.kind === 'string') {
    const kind = SHORT_KINDS[d.kind] ?? d.kind;
    for (const [t, s] of Object.entries(schemas)) {
      const k = ((s as Schema).properties as Record<string, Schema> | undefined)?.kind;
      const values = k ? (Array.isArray(k.enum) ? k.enum : [k.const]) : [];
      if (values.includes(kind)) return t as EntityType;
    }
    return undefined;
  }
  const m = typeof d.$schema === 'string' ? /\/schemas\/([a-z_]+)\.json$/.exec(d.$schema) : null;
  return m && Object.hasOwn(schemas, m[1]) ? (m[1] as EntityType) : undefined;
}

/** An `effects` entry the expansion reads: a non-empty name, or `{effect, target?}` with `target` `Self` or `Target`. */
function isEffectEntry(e: unknown): boolean {
  if (typeof e === 'string') return e.length > 0;
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false;
  const entry = e as Record<string, unknown>;
  return typeof entry.effect === 'string' && (!('target' in entry) || entry.target === 'Self' || entry.target === 'Target');
}

/**
 * The expansions the schema walk does not make: renamed keys and inferred values. An ability's
 * `effects` is expanded only when every entry is a non-empty name or `{effect, target?}` with
 * `target` absent, `Self` or `Target`; otherwise it is left as written, so validation reports
 * the entry where the author wrote it. An effect with a `period` and neither `duration` nor
 * `durationPolicy` gets no inferred policy, for the same reason.
 */
function finish(doc: unknown, type: EntityType, written: unknown): unknown {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return doc;
  const d = doc as Record<string, unknown>;
  if (typeof d.kind === 'string' && Object.hasOwn(SHORT_KINDS, d.kind)) d.kind = SHORT_KINDS[d.kind];
  if (type === 'gameplay_effect') {
    // §9.2: an absent durationPolicy is HasDuration with a duration, else Instant. A period
    // with neither is invalid, so nothing is inferred and validation reports it.
    if (!('durationPolicy' in d) && ('duration' in d || !('period' in d))) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(d)) {
        out[k] = v;
        if (k === 'name') out.durationPolicy = 'duration' in d ? 'HasDuration' : 'Instant';
      }
      if (!('durationPolicy' in out)) out.durationPolicy = 'duration' in d ? 'HasDuration' : 'Instant';
      return out;
    }
  }
  const writtenEffects = (written as Record<string, unknown>).effects;
  if (type === 'gameplay_ability' && Array.isArray(writtenEffects) && !writtenEffects.every(isEffectEntry)) {
    // The walk has already rewritten the entries: put back the list as written.
    d.effects = structuredClone(writtenEffects);
    return d;
  }
  if (type === 'gameplay_ability' && Array.isArray(d.effects) && !('tasks' in d)) {
    // §8, §10.8: the effects list is one ApplyEffectTo* task per entry, in listed order.
    const tasks = d.effects.map((e) => {
      const entry = (e && typeof e === 'object' ? e : { effect: e }) as Record<string, unknown>;
      const type = entry.target === 'Target' ? 'ApplyEffectToTarget' : 'ApplyEffectToOwner';
      return { type, params: { effectClass: entry.effect } };
    });
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(d)) {
      if (k === 'effects') out.tasks = tasks;
      else out[k] = v;
    }
    return out;
  }
  return d;
}

/**
 * The document with every short form expanded: a number where a magnitude is taken becomes
 * `{type: ScalableFloat, value: n}`; a number `period` of an effect becomes `{period: n}`; a
 * string entry of a controller's `attributeSets`, `abilities` or `startupEffects`, of a scene
 * placement's `startupEffects` and of a tag registry's `tags` becomes its object; an effect
 * without `durationPolicy` gets the inferred one (none when it has a `period` and no `duration`);
 * an ability's `effects` becomes its `tasks` (left as written when an entry is not one it reads);
 * a short `kind` value becomes the long one. `type` defaults to the document's own type (its
 * `kind`, else its `$schema`). Returns a new value; the input is not changed.
 */
export function longForm<T = unknown>(document: T, type?: EntityType): T {
  const t = type ?? typeOf(document);
  if (!t) throw new Error('the document names no type: pass one, or give it a kind or a $schema');
  const root = schemas[t] as unknown as Schema;
  if (!root) throw new Error(`unknown document type ${String(t)}`);
  return finish(walk(root, root, structuredClone(document), 0), t, document) as T;
}
