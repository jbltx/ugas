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

/**
 * The document with every short form expanded: a number where a magnitude is taken becomes
 * `{type: ScalableFloat, value: n}`; a string entry of a controller's `attributeSets`,
 * `abilities` or `startupEffects`, of a scene placement's `startupEffects` and of a tag
 * registry's `tags` becomes its object. Returns a new value; the input is not changed.
 */
export function longForm<T = unknown>(document: T, type: EntityType): T {
  const root = schemas[type] as unknown as Schema;
  if (!root) throw new Error(`unknown document type ${String(type)}`);
  return walk(root, root, structuredClone(document), 0) as T;
}
