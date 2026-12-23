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
import { formNotes, schemaType, type ReferenceIssue } from './references.js';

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
    if ('period' in props && 'executeOnApplication' in props) return { period: v };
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

type Dict = Record<string, unknown>;
const isDict = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);
const isPositive = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** An object with `key` replaced by `entries`, in its place. */
function replaceKey(d: Dict, key: string, entries: Dict): Dict {
  const out: Dict = {};
  for (const [k, v] of Object.entries(d)) {
    if (k === key) Object.assign(out, entries);
    else out[k] = v;
  }
  return out;
}

/** The attribute a reference names: `Set.Attribute` is `Attribute` (§6.5). Two dots or more stay as written. */
function bare(name: unknown): unknown {
  if (typeof name !== 'string') return name;
  const parts = name.split('.');
  return parts.length === 2 ? parts[1] : name;
}

function bareMagnitude(m: unknown): unknown {
  return isDict(m) && 'backingAttribute' in m ? { ...m, backingAttribute: bare(m.backingAttribute) } : m;
}

/** The types whose root `description` is the short form of `metadata.description` (§1.3). */
const DESCRIBED: readonly EntityType[] = ['attribute_set', 'gameplay_effect', 'gameplay_ability', 'gameplay_controller'] as EntityType[];

/** A root `description` moved under `metadata`; left as written when `metadata` has one. */
function moveDescription(d: Dict): Dict {
  if (!('description' in d)) return d;
  const metadata = d.metadata;
  if (metadata !== undefined && (!isDict(metadata) || 'description' in metadata)) return d;
  const out: Dict = {};
  for (const [k, v] of Object.entries(d)) {
    if (k === 'description') continue;
    out[k] = k === 'metadata' ? { ...(v as Dict), description: d.description } : v;
  }
  if (metadata === undefined) out.metadata = { description: d.description };
  return out;
}

/** A `duration` group the expansion reads (§9.2): `policy` and/or `seconds`, valid, and no `durationPolicy` beside it. */
function readableGroup(d: Dict): Dict | undefined {
  const g = d.duration;
  if (!isDict(g) || 'type' in g || 'durationPolicy' in d) return undefined;
  const keys = Object.keys(g);
  if (!keys.length || keys.some((k) => k !== 'policy' && k !== 'seconds')) return undefined;
  if ('policy' in g && !['Instant', 'HasDuration', 'Infinite'].includes(g.policy as string)) return undefined;
  if ('seconds' in g && !isPositive(g.seconds)) return undefined;
  if (g.policy === 'HasDuration' && !('seconds' in g)) return undefined;
  return g;
}

/** The four operations (§9.4), each by its value written with a lower-case first letter. */
const OPERATIONS: Record<string, string> = { add: 'Add', addPost: 'AddPost', multiply: 'Multiply', override: 'Override' };

/** A modifier with `op` as `operation` and the operation's lower-case first letter upper-cased (§9.4); both keys written, or another value, are left as written. */
function modifierOperation(m: Dict): Dict {
  const out = renamed(m, ['op'], 'operation');
  const op = out.operation;
  if ('op' in out || typeof op !== 'string') return m;
  if (Object.hasOwn(OPERATIONS, op)) return { ...out, operation: OPERATIONS[op] };
  return Object.values(OPERATIONS).includes(op) ? out : m;
}

/** The effect-only expansions: the duration group, a period's `seconds`, qualified attribute names. */
function effectForms(d: Dict): Dict {
  let out = d;
  const group = readableGroup(out);
  if (group) {
    const entries: Dict = {};
    if ('policy' in group) entries.durationPolicy = group.policy;
    if ('seconds' in group) entries.duration = { type: 'ScalableFloat', value: group.seconds };
    out = replaceKey(out, 'duration', entries);
  }
  const period = out.period;
  if (isDict(period) && 'seconds' in period && !('period' in period)) {
    out = { ...out, period: replaceKey(period, 'seconds', { period: period.seconds }) };
  }
  if ('duration' in out) out = { ...out, duration: bareMagnitude(out.duration) };
  if (Array.isArray(out.modifiers)) {
    out = {
      ...out,
      modifiers: out.modifiers.map((m) => (isDict(m) ? { ...modifierOperation(m), ...('attribute' in m ? { attribute: bare(m.attribute) } : {}), ...('magnitude' in m ? { magnitude: bareMagnitude(m.magnitude) } : {}) } : m)),
    };
  }
  if (isDict(out.area) && 'radius' in out.area) out = { ...out, area: { ...out.area, radius: bareMagnitude(out.area.radius) } };
  return out;
}

/** The one key of `spellings` that `d` writes, renamed `to` in its place; left as written when it writes two or more. */
function renamed(d: Dict, spellings: readonly string[], to: string): Dict {
  const written = [to, ...spellings].filter((k) => k in d);
  if (written.length !== 1 || written[0] === to) return d;
  return replaceKey(d, written[0]!, { [to]: d[written[0]!] });
}

/** The types whose root `id` is a tolerated spelling of `name`: those whose root has a `name`. */
const ROOT_ID_TYPES: readonly string[] = [
  'attribute_set', 'curve', 'gameplay_ability', 'gameplay_controller', 'gameplay_effect',
  'gameplay_tag', 'input_action', 'input_action_set', 'input_modifier', 'scene',
];
const hasRootId = (type: EntityType): boolean => ROOT_ID_TYPES.includes(type);

/** An attribute's tolerated spellings of `defaultBaseValue` (§5.7). */
const BASE_VALUE_SPELLINGS = ['default', 'base', 'initial'] as const;

/** `attributes` written as a mapping (§6.5) as its list, each value named by its key, in written order; undefined when a value is not an object or writes `name`. */
function keyedAttributes(attributes: Dict): unknown[] | undefined {
  const values = Object.values(attributes);
  if (!values.every((v) => isDict(v) && !('name' in v))) return undefined;
  return Object.entries(attributes).map(([name, v]) => ({ name, ...(v as Dict) }));
}

/** A controller's `attributeSets` entry with `set` as `name` and `initial` as `attributes` (§4.6); a key written beside the one it stands for is left as written. */
function setEntryForms(entry: unknown): unknown {
  if (!isDict(entry)) return entry;
  const e = renamed(entry, ['set'], 'name');
  if (!isDict(e.initial) || 'attributes' in e) return e;
  return replaceKey(e, 'initial', { attributes: Object.entries(e.initial).map(([name, baseValue]) => ({ name, baseValue })) });
}

/** Qualified attribute names (§6.5) of the other types, written by the attribute's name alone. */
function bareNames(d: Dict, type: EntityType): Dict {
  if (type === 'attribute_set' && Array.isArray(d.attributes)) {
    return {
      ...d,
      attributes: d.attributes.map((a) => {
        if (!isDict(a)) return a;
        const out = { ...a };
        for (const bound of ['min', 'max']) if (typeof out[bound] === 'string') out[bound] = bare(out[bound]);
        return out;
      }),
    };
  }
  if (type === 'gameplay_controller' && Array.isArray(d.attributeSets)) {
    return {
      ...d,
      attributeSets: d.attributeSets.map((s) =>
        isDict(s) && Array.isArray(s.attributes)
          ? { ...s, attributes: s.attributes.map((a) => (isDict(a) && 'name' in a ? { ...a, name: bare(a.name) } : a)) }
          : s,
      ),
    };
  }
  if (type === 'scene' && Array.isArray(d.placements)) {
    return {
      ...d,
      placements: d.placements.map((p) =>
        isDict(p) && isDict(p.attributeOverrides)
          ? { ...p, attributeOverrides: Object.fromEntries(Object.entries(p.attributeOverrides).map(([k, v]) => [bare(k) as string, v])) }
          : p,
      ),
    };
  }
  return d;
}

/**
 * The expansions the schema walk does not make: renamed keys and inferred values. An ability's
 * `effects` is expanded only when every entry is a non-empty name or `{effect, target?}` with
 * `target` absent, `Self` or `Target`; otherwise it is left as written, so validation reports
 * the entry where the author wrote it. An effect with a `period` and neither `duration` nor
 * `durationPolicy` gets no inferred policy, for the same reason, and so does one whose `duration`
 * group is not one the expansion reads. A root `description` written beside
 * `metadata.description` stays where it is.
 */
function finish(doc: unknown, type: EntityType, written: unknown): unknown {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return doc;
  let d = doc as Record<string, unknown>;
  if (typeof d.kind === 'string' && Object.hasOwn(SHORT_KINDS, d.kind)) d.kind = SHORT_KINDS[d.kind];
  if (hasRootId(type)) d = renamed(d, ['id'], 'name');
  if (type === 'attribute_set' && isDict(d.attributes)) {
    const listed = keyedAttributes(d.attributes);
    if (listed) d = { ...d, attributes: listed };
  }
  if (type === 'gameplay_controller' && Array.isArray(d.attributeSets)) d = { ...d, attributeSets: d.attributeSets.map(setEntryForms) };
  if (type === 'gameplay_tag' && Array.isArray(d.tags)) d = { ...d, tags: d.tags.map((t) => (isDict(t) ? renamed(t, ['name'], 'tag') : t)) };
  if (type === 'attribute_set' && Array.isArray(d.attributes)) {
    d = { ...d, attributes: d.attributes.map((a) => (isDict(a) ? renamed(a, BASE_VALUE_SPELLINGS, 'defaultBaseValue') : a)) };
  }
  if (DESCRIBED.includes(type)) d = moveDescription(d);
  d = bareNames(d, type);
  if (type === 'gameplay_effect') {
    d = effectForms(d);
    // A duration group left as written (not one the expansion reads): nothing is inferred.
    const g = d.duration;
    if (isDict(g) && !('type' in g)) return d;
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
 * a short `kind` value becomes the long one; a `duration` group `{policy, seconds}` becomes
 * `durationPolicy` and `duration`, and a period's `seconds` its `period`; a root `description`
 * moves under `metadata`; an attribute reference `Set.Attribute` becomes `Attribute` (the
 * reference check, not this function, checks the set); a root `id` becomes `name`, and an
 * attribute's `default`, `base` or `initial` its `defaultBaseValue`; `attributes` written as a
 * mapping becomes the list, each value with `name` set to its key, in the order written; a
 * controller's `attributeSets` entry's `set` becomes `name` and its `initial` becomes
 * `attributes`; a tag entry's `name` becomes `tag`; a modifier's `op` becomes `operation`, and an
 * operation written with a lower-case first letter is written with its upper-case one. A document that writes two
 * spellings of one key is left as written there. `type` defaults to the document's own type (its
 * `kind`, else its `$schema`). Returns a new value; the input is not changed.
 */
export function longForm<T = unknown>(document: T, type?: EntityType): T {
  const { root, t } = schemaOf(document, type);
  return finish(walk(root, root, structuredClone(document), 0), t, document) as T;
}

function schemaOf(document: unknown, type?: EntityType): { root: Schema; t: EntityType } {
  const t = type ?? typeOf(document);
  if (!t) throw new Error('the document names no type: pass one, or give it a kind or a $schema');
  const root = schemas[t] as unknown as Schema;
  if (!root) throw new Error(`unknown document type ${String(t)}`);
  return { root, t };
}

/** The tolerated spellings of a document of `type` written as the format writes them; see `formatSpelling`. */
function toleratedSpellings(doc: unknown, type: EntityType): unknown {
  if (!isDict(doc)) return doc;
  let d = doc;
  if (hasRootId(type)) d = renamed(d, ['id'], 'name');
  if (type === 'attribute_set' && isDict(d.attributes)) {
    const listed = keyedAttributes(d.attributes);
    if (listed) d = { ...d, attributes: listed };
  }
  if (type === 'attribute_set' && Array.isArray(d.attributes)) {
    d = { ...d, attributes: d.attributes.map((a) => (isDict(a) ? renamed(a, BASE_VALUE_SPELLINGS, 'defaultBaseValue') : a)) };
  }
  if (type === 'gameplay_controller' && Array.isArray(d.attributeSets)) d = { ...d, attributeSets: d.attributeSets.map(setEntryForms) };
  if (type === 'gameplay_tag' && Array.isArray(d.tags)) d = { ...d, tags: d.tags.map((t) => (isDict(t) ? renamed(t, ['name'], 'tag') : t)) };
  if (type === 'gameplay_effect') {
    const group = readableGroup(d);
    if (group) {
      const entries: Dict = {};
      if ('policy' in group) entries.durationPolicy = group.policy;
      if ('seconds' in group) entries.duration = group.seconds;
      d = replaceKey(d, 'duration', entries);
    }
    const period = d.period;
    if (isDict(period) && 'seconds' in period && !('period' in period)) d = { ...d, period: replaceKey(period, 'seconds', { period: period.seconds }) };
    if (Array.isArray(d.modifiers)) d = { ...d, modifiers: d.modifiers.map((m) => (isDict(m) ? modifierOperation(m) : m)) };
  }
  return d;
}

/** The long `kind` value of a type, for notes on a document typed only by the caller. */
function kindOf(type: EntityType): string | undefined {
  const k = ((schemas[type] as Schema).properties as Record<string, Schema> | undefined)?.kind;
  const values = k ? (Array.isArray(k.enum) ? k.enum : [k.const]) : [];
  return typeof values[0] === 'string' ? values[0] : undefined;
}

/**
 * The document with each tolerated spelling written as the format writes it, and the notes that
 * name them. A tolerated spelling is one the schemas refuse and the tools read, because authors
 * guess it: a root `id` for `name`; an attribute's `default`, `base` or `initial` for
 * `defaultBaseValue`; `attributes` as a mapping keyed by name; a controller's `attributeSets`
 * entry's `set` for `name` and `initial` for `attributes`; a tag entry's `name` for `tag`; a
 * modifier's `op` for `operation`, and an operation written with a lower-case first letter; an
 * effect's `duration` group `{policy, seconds}` for `durationPolicy` and `duration`; a period's
 * `seconds` for `period`. Nothing else changes: the format's own short forms (a number magnitude,
 * a plain name, an inferred `durationPolicy`, ...) stay as written. Where the rewrite would hide an
 * error the place is left as written, so schema validation still refuses it: a key written beside
 * the one it stands for (`id` with `name`, `op` with `operation`, `tag` with `name`, ...), two
 * spellings of one key, an operation that is no operation (`op: ADD`, `operation: set`), a mapping
 * value that is not an Attribute or writes `name`, a `duration` group beside `durationPolicy` or
 * not one the format can say. `notes` is `formNotes` of the document as written, each at `path`.
 * `type` defaults to the document's own type; a document with no type (no `type` given, and
 * neither a `kind` nor a `$schema` that names one) is returned unchanged, with no notes. Returns a
 * new value; the input is not changed.
 */
export function formatSpelling<T = unknown>(document: T, type?: EntityType, path = ''): { document: T; notes: ReferenceIssue[] } {
  if (!(type ?? typeOf(document))) return { document: structuredClone(document), notes: [] };
  const { t } = schemaOf(document, type);
  const written = structuredClone(document);
  let entity: unknown = written;
  if (isDict(written) && schemaType(written) !== t) {
    const kind = kindOf(t);
    if (kind) entity = { ...written, kind };
  }
  return { document: toleratedSpellings(written, t) as T, notes: formNotes([{ path, entity }]) };
}
