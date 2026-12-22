/**
 * The camelCase format migration of a JSON Schema file (YAML or JSON), on its source text.
 *
 * - property names under every `properties`, the entries of `required`, the keys and
 *   entries of `dependencies` and the names a `propertyNames` lists lose their capital
 *   first letter (with the exceptions of the map), at every depth: `if`/`then`/`else`,
 *   `not`, `allOf`/`anyOf`/`oneOf`, `items`, `$defs`;
 * - the root `properties.GrantedAbilities` of the controller schema is `abilities`;
 * - an attribute's `Clamping` and an ability's `Tags` are replaced by the properties they
 *   declare;
 * - an entity schema gains an optional root `kind` with its fixed value, after `$schema`.
 *
 * Descriptions are prose and are left as they are.
 */
import { isMap, isScalar, isSeq, parseDocument, type Node as YNode, type Pair, type YAMLMap } from 'yaml';
import { camelKey, KINDS } from './convert.js';

export interface SchemaTextOptions {
  format: 'json' | 'yaml';
  /** The entity type (file name without extension), or `scenario` for a scenario format. */
  type: string;
}

export interface SchemaTextResult {
  text: string;
  renamed: number;
  moved: string[];
  /** Whether a root `kind` was added. */
  kindAdded: boolean;
  /** Descriptions (or titles) that mention an old property name of their schema. */
  descriptionsWithOldNames: number;
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

const SCHEMA_MAP_KEYWORDS = ['properties', 'patternProperties', '$defs', 'definitions'];
const SCHEMA_KEYWORDS = ['additionalProperties', 'items', 'additionalItems', 'not', 'if', 'then', 'else', 'contains', 'propertyNames'];
const SCHEMA_LIST_KEYWORDS = ['allOf', 'anyOf', 'oneOf', 'items'];

const range = (n: unknown) => (n as YNode).range as [number, number, number];
const keyOf = (p: Pair) => String(isScalar(p.key) ? p.key.value : p.key);
const get = (m: YAMLMap, k: string) => m.items.find((p) => keyOf(p as Pair) === k) as Pair<YNode, YNode | null> | undefined;

function applyEdits(text: string, edits: Edit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = text;
  let last = Infinity;
  for (const e of sorted) {
    if (e.end > last) throw new Error('overlapping edits');
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    last = e.start;
  }
  return out;
}

const lineStart = (t: string, i: number) => t.lastIndexOf('\n', i - 1) + 1;
const lineEnd = (t: string, i: number) => {
  const j = t.indexOf('\n', i);
  return j < 0 ? t.length : j;
};
const column = (t: string, i: number) => i - lineStart(t, i);

function tokenEdit(text: string, node: YNode, from: string, to: string): Edit | null {
  if (from === to) return null;
  const [start, end] = range(node);
  const at = text.slice(start, end).indexOf(from);
  if (at < 0) throw new Error(`token ${text.slice(start, end)} does not spell ${from}`);
  return { start: start + at, end: start + at + from.length, text: to };
}

function moveOf(name: string, value: YNode | null): string | null {
  if (!isMap(value)) return null;
  const props = get(value, 'properties')?.value;
  if (!isMap(props)) return null;
  const names = props.items.map((p) => keyOf(p as Pair));
  if (/^[Cc]lamping$/.test(name) && names.some((n) => /^[Mm]in$/.test(n)) && names.some((n) => /^[Mm]ax$/.test(n))) return 'Clamping';
  if (name === 'Tags' && names.some((n) => /^[Aa]bilityTags$/.test(n))) return 'Tags';
  return null;
}

/** Replace a `properties` entry by the entries of its own `properties` (D3). */
function hoistEdit(text: string, pair: Pair<YNode, YNode | null>, parent: YAMLMap): Edit {
  const value = pair.value as YAMLMap;
  const propsPair = get(value, 'properties') as Pair<YNode, YNode | null>;
  const inner = propsPair.value as YAMLMap;
  const items = inner.items as Pair<YNode, YNode | null>[];
  const keyStart = range(pair.key)[0];
  const keyCol = column(text, keyStart);
  const valueEnd = range(value)[1];
  const itemEnd = (p: Pair<YNode, YNode | null>) => range(p.value ?? p.key)[1];
  const firstStart = range(items[0].key)[0];
  const delta = column(text, firstStart) - keyCol;
  const dedent = (lines: string[]) =>
    lines.map((l) => {
      let n = 0;
      while (n < delta && l[n] === ' ') n++;
      return l.slice(n);
    });
  if (parent.flow) {
    const open = range(inner)[0];
    const innerEnd = range(inner)[1];
    const lines = text.slice(open + 1, innerEnd - 1).trim().split('\n');
    return { start: keyStart, end: valueEnd, text: [lines[0], ...dedent(lines.slice(1))].join('\n') };
  }
  const regionStart = lineEnd(text, range(propsPair.key)[0]) + 1;
  const regionEnd = lineEnd(text, Math.max(...items.map(itemEnd)) - 1);
  const lines = dedent(text.slice(regionStart, regionEnd).split('\n'));
  lines[0] = lines[0].trimStart();
  return { start: keyStart, end: lineEnd(text, valueEnd - 1), text: lines.join('\n') };
}

/**
 * Schema bodies that repeat another type's root: they take that type's `kind` too, so the
 * copy stays equal to its source (world_save holds the gc_snapshot body).
 */
const KIND_COPIES: Record<string, { path: string[]; type: string }[]> = {
  world_save: [{ path: ['$defs', 'GCSnapshot'], type: 'gc_snapshot' }],
};

function kindEdit(text: string, root: YAMLMap, kind: string, format: 'json' | 'yaml'): Edit {
  const props = get(root, 'properties')?.value;
  if (!isMap(props)) throw new Error('no root properties');
  const schemaPair = get(props, '$schema');
  if (!schemaPair || !isMap(schemaPair.value)) throw new Error('no root properties.$schema to put kind after');
  const keyCol = column(text, range(schemaPair.key)[0]);
  const step = column(text, range(schemaPair.value.items[0].key)[0]) - keyCol;
  const ind = ' '.repeat(keyCol);
  const ind2 = ' '.repeat(keyCol + step);
  const description = `Type of this document (${kind}); optional when $schema names it, and decides when both are present`;
  const at = range(schemaPair.value)[1];
  if (format === 'json') {
    return {
      start: at,
      end: at,
      text: `,\n${ind}"kind": {\n${ind2}"const": ${JSON.stringify(kind)},\n${ind2}"description": ${JSON.stringify(description)}\n${ind}}`,
    };
  }
  const end = lineEnd(text, at - 1);
  return { start: end, end, text: `\n${ind}kind:\n${ind2}const: ${kind}\n${ind2}description: ${description}` };
}

export function convertSchemaText(text: string, options: SchemaTextOptions): SchemaTextResult {
  const version = options.format === 'json' ? '1.2' : '1.1';
  const parse = (src: string) => {
    const doc = parseDocument(src, { version });
    if (doc.errors.length) throw new Error(doc.errors[0].message);
    if (!isMap(doc.contents)) throw new Error('a schema is a mapping');
    return doc.contents;
  };
  const oldNames = new Set<string>();

  // Pass 1: names.
  const edits: Edit[] = [];
  const renameScalar = (n: unknown) => {
    if (!isScalar(n) || typeof n.value !== 'string') return;
    const e = tokenEdit(text, n as YNode, n.value, camelKey(n.value));
    if (e) edits.push(e);
  };
  const schema = (n: unknown, ptr: string) => {
    if (!isMap(n)) return;
    for (const p of n.items as Pair<YNode, YNode | null>[]) {
      const k = keyOf(p);
      const v = p.value;
      if (k === 'properties' && isMap(v)) {
        for (const q of v.items as Pair<YNode, YNode | null>[]) {
          const name = keyOf(q);
          oldNames.add(name);
          let to = camelKey(name);
          if (options.type === 'gameplay_controller' && ptr === '' && name === 'GrantedAbilities') to = 'abilities';
          if (!moveOf(name, q.value)) {
            const e = tokenEdit(text, q.key as YNode, name, to);
            if (e) edits.push(e);
          }
          schema(q.value, `${ptr}/properties/${name}`);
        }
      } else if (SCHEMA_MAP_KEYWORDS.includes(k) && isMap(v)) {
        for (const q of v.items as Pair<YNode, YNode | null>[]) schema(q.value, `${ptr}/${k}/${keyOf(q)}`);
      } else if (k === 'required' && isSeq(v)) {
        v.items.forEach(renameScalar);
      } else if (k === 'dependencies' && isMap(v)) {
        for (const q of v.items as Pair<YNode, YNode | null>[]) {
          const name = keyOf(q);
          const e = tokenEdit(text, q.key as YNode, name, camelKey(name));
          if (e) edits.push(e);
          if (isSeq(q.value)) q.value.items.forEach(renameScalar);
          else schema(q.value, `${ptr}/dependencies/${name}`);
        }
      } else if (k === 'propertyNames' && isMap(v)) {
        const en = get(v, 'enum')?.value;
        if (isSeq(en)) en.items.forEach(renameScalar);
        const c = get(v, 'const')?.value;
        if (c) renameScalar(c);
        schema(v, `${ptr}/propertyNames`);
      } else if (SCHEMA_LIST_KEYWORDS.includes(k) && isSeq(v)) {
        v.items.forEach((s, i) => schema(s, `${ptr}/${k}/${i}`));
      } else if (SCHEMA_KEYWORDS.includes(k)) {
        schema(v, `${ptr}/${k}`);
      }
    }
  };
  schema(parse(text), '');
  const renamed = edits.length;
  let out = applyEdits(text, edits);

  // Pass 2: moves, then the root kind.
  const moved: string[] = [];
  const moves: Edit[] = [];
  const root = parse(out);
  const hoists = (n: unknown, ptr: string) => {
    if (!isMap(n)) return;
    for (const p of n.items as Pair<YNode, YNode | null>[]) {
      const k = keyOf(p);
      const v = p.value;
      if (k === 'properties' && isMap(v)) {
        for (const q of v.items as Pair<YNode, YNode | null>[]) {
          const name = keyOf(q);
          if (moveOf(name, q.value)) {
            moves.push(hoistEdit(out, q, v));
            moved.push(`${ptr}/properties/${name}`);
          } else hoists(q.value, `${ptr}/properties/${name}`);
        }
      } else if ((SCHEMA_MAP_KEYWORDS.includes(k) || k === 'dependencies') && isMap(v)) {
        for (const q of v.items as Pair<YNode, YNode | null>[]) hoists(q.value, `${ptr}/${k}/${keyOf(q)}`);
      } else if (SCHEMA_LIST_KEYWORDS.includes(k) && isSeq(v)) {
        v.items.forEach((s, i) => hoists(s, `${ptr}/${k}/${i}`));
      } else if (SCHEMA_KEYWORDS.includes(k)) {
        hoists(v, `${ptr}/${k}`);
      }
    }
  };
  hoists(root, '');
  const kind = KINDS[options.type];
  const hasKind = (m: unknown) => {
    const props = isMap(m) ? get(m, 'properties')?.value : undefined;
    return isMap(props) && !!get(props, 'kind');
  };
  // A schema converted before already has its kind: converting again changes nothing.
  if (kind && !hasKind(root)) moves.push(kindEdit(out, root, kind, options.format));
  for (const copy of KIND_COPIES[options.type] ?? []) {
    let at: unknown = root;
    for (const k of copy.path) at = isMap(at) ? get(at, k)?.value : undefined;
    if (!isMap(at)) throw new Error(`no ${copy.path.join('/')} to give a kind`);
    if (!hasKind(at)) moves.push(kindEdit(out, at, KINDS[copy.type], options.format));
  }
  out = applyEdits(out, moves);

  // Descriptions that still name an old property (counted, not changed).
  let descriptions = 0;
  const changedNames = [...oldNames].filter((n) => camelKey(n) !== n);
  const word = new RegExp(`\\b(${changedNames.map((n) => n.replace(/[$]/g, '\\$&')).join('|')})\\b`);
  const scan = (n: unknown) => {
    if (isMap(n)) {
      for (const p of n.items as Pair<YNode, YNode | null>[]) {
        const k = keyOf(p);
        if ((k === 'description' || k === 'title' || k === '$comment') && isScalar(p.value) && typeof p.value.value === 'string') {
          if (changedNames.length && word.test(p.value.value)) descriptions++;
        } else scan(p.value);
      }
    } else if (isSeq(n)) n.items.forEach(scan);
  };
  scan(parse(out));
  return { text: out, renamed, moved, kindAdded: moves.length > moved.length, descriptionsWithOldNames: descriptions };
}
