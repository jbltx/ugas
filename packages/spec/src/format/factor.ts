/**
 * The `Multiply` factor conversion (`ugas-migrate multiply`): a `Multiply` modifier's
 * magnitude was a bonus (`0.5` = +50%) and is a factor now (`1.5` = x1.5). Each
 * magnitude a tool can convert gets `+ 1`, written in decimal on the source token, so
 * comments, layout and the other numbers stay as they are:
 *
 * - a number `n`, or `{type: ScalableFloat, value: n}` with no `curve`: `n + 1`;
 * - `{type: AttributeBased, ...}`: `postMultiplyAdditive + 1` (absent counts as 0, so the
 *   key is added with `1.0`);
 * - anything else (a curve, `SetByCaller`, `CustomCalculation`, an anchor or alias, a number
 *   written as a string): left as it is and reported as needing a person.
 *
 * A converted document looks like an unconverted one, so the version in `$schema` is the
 * guard: a document is converted only when its `$schema` names the version given as `from`,
 * and the same edit rewrites that version to this package's version (the stamp). Documents
 * with no versioned `$schema` are converted only when `unversioned` is set.
 *
 * A file is converted whole or not at all: when one of its converted documents holds a
 * magnitude a person must convert (or a save of it holds a `holdTags` key), nothing of the
 * file changes, not even the stamp, so the next run finds it at `from` and lists it again.
 */
import { isAlias, isMap, isScalar, isSeq, parseAllDocuments, type Node as YNode, type Pair, type Scalar, type YAMLMap } from 'yaml';
import { documentType } from './convert.js';
import steps from './steps.json' with { type: 'json' };

/**
 * The first release in which a `Multiply` magnitude is a factor (`steps.json` `since`), or
 * null before that release: a runtime reads it instead of writing the version down.
 */
export const multiplyFactorSince: string | null = (steps as { multiplyFactor: { since: string | null } }).multiplyFactor.since;

/** A `Multiply` magnitude, as the conversion sees it. */
export interface MultiplySite {
  /** 1-based line of the value edited (or of the magnitude, when nothing is edited). */
  line: number;
  /** The nearest enclosing `name`, usually the effect's. */
  effect: string | null;
  attribute: string | null;
  /** `static`: a number or a ScalableFloat value; `attributeBased`: postMultiplyAdditive; `person`: not converted. */
  kind: 'static' | 'attributeBased' | 'person';
  /** Old and new token (`(absent)` for a postMultiplyAdditive the conversion adds). */
  from: string;
  to: string;
  /** The comment on the value's line, if any. */
  comment: string | null;
  /** Why a person must convert it. */
  reason?: string;
  /** For a SetByCaller magnitude: the tag a caller sets. */
  dataTag?: string;
}

export type MultiplyStatus =
  /** Converted (or would be): its `$schema` names `from`, or it is unversioned and `unversioned` is set. */
  | 'convert'
  /** No versioned `$schema` and `unversioned` not set. */
  | 'unversioned'
  /** At this package's version or later: already a factor. */
  | 'converted'
  /** At a version that is not `from`. */
  | 'other'
  /** At `from`, but this build has no released cut (`steps.json` `since` is null). */
  | 'noCut'
  /** Old PascalCase keys (`Operation: Multiply`): run the key conversion first. */
  | 'oldSpelling';

export interface MultiplyDocumentReport {
  index: number;
  /** The version its `$schema` names (`v1.0.0-draft.33`), or null when it names none. */
  version: string | null;
  status: MultiplyStatus;
  /** Its `Multiply` modifiers (converted or not). */
  sites: MultiplySite[];
  /** True when its `$schema` version is rewritten. */
  stamped: boolean;
  /** Type, from `kind`, `$schema` or the scenario shape. */
  type: string | null;
  /** For a save document: the keys of its `setByCallerMagnitudes` maps. */
  setByCallerKeys: string[];
  /** For a save document: the keys among `holdTags` (each feeds a `Multiply`). */
  heldKeys: string[];
  /** Lines of string values (not an `operation` or `op`) that mention `Multiply` as a word: prose to read. */
  mentions: number[];
}

export interface MultiplyTextResult {
  text: string;
  changed: boolean;
  /** True when the file is left whole for a person (see the module comment). */
  held: boolean;
  documents: MultiplyDocumentReport[];
  errors: string[];
}

export interface MultiplyTextOptions {
  /** `json` parses as YAML 1.2 core (JSON), `yaml` as YAML 1.1. */
  format?: 'json' | 'yaml';
  /** The version the documents were written for (`v1.0.0-draft.33` or `1.0.0-draft.33`). Null converts no versioned document. */
  from: string | null;
  /** The version the stamp writes (this package's). */
  to: string;
  /** Convert documents with no versioned `$schema` too. */
  unversioned?: boolean;
  /** The first release in which `Multiply` is a factor, or null before it is released. */
  since?: string | null;
  /** `setByCaller` keys that feed a `Multiply`: a save document holding one holds its file. */
  holdTags?: string[];
}

const NUMBER = /^([-+]?)(\d*)(?:\.(\d*))?(?:[eE]([-+]?\d+))?$/;
const SCHEMA_URL = /^https:\/\/ugas\.jbltx\.com\/(v?\d[^/]*)\/schemas\/[a-z_]+\.(?:json|ya?ml)$/;
const PLACEHOLDER = '%%UGAS_VERSION%%';
const SAVES = ['gc_snapshot', 'world_save'];

/**
 * `token + 1`, in decimal on the written token: `0.1` gives `1.1`, `-0.6` gives `0.4`,
 * `-0.40` gives `0.60`, `1.0` gives `2.0`, `0` gives `1`, `5e-1` gives `1.5`. The result keeps
 * the decimals the token has; an integer stays an integer; a leading `+` is dropped.
 */
export function plusOne(token: string): string {
  const m = NUMBER.exec(token.trim());
  if (!m || (!m[2] && !m[3])) throw new Error(`not a decimal number: ${token}`);
  const negative = m[1] === '-';
  const frac = m[3] ?? '';
  const exponent = m[4] ? parseInt(m[4], 10) : 0;
  let digits = (m[2] || '0') + frac;
  let scale = frac.length - exponent;
  if (scale < 0) {
    digits += '0'.repeat(-scale);
    scale = 0;
  }
  let n = BigInt(digits) * (negative ? -1n : 1n) + 10n ** BigInt(scale);
  const sign = n < 0n ? '-' : '';
  if (n < 0n) n = -n;
  const s = n.toString().padStart(scale + 1, '0');
  let out = scale ? `${s.slice(0, s.length - scale)}.${s.slice(s.length - scale)}` : s;
  if (m[4] && out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '');
  if (!m[4] && m[3] !== undefined && !frac) out += '.0';
  return sign + out;
}

/** The plain number `n + 1`, computed on its shortest decimal spelling. */
function plusOneNumber(n: number): number {
  return Number(plusOne(String(n)));
}

/** `1.0.0-draft.33` / `v1.0.0-draft.33` → the version without its `v`. */
export function bareVersion(v: string): string {
  return v.replace(/^v/, '');
}

/** Semantic-version order: negative when a < b. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, ...pre] = bareVersion(v).split('-');
    return { core: core.split('.').map((x) => parseInt(x, 10)), pre: pre.join('-') };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.core[i] ?? 0) - (y.core[i] ?? 0);
    if (d) return d;
  }
  if (!x.pre || !y.pre) return x.pre ? -1 : y.pre ? 1 : 0;
  const xs = x.pre.split('.');
  const ys = y.pre.split('.');
  for (let i = 0; i < Math.max(xs.length, ys.length); i++) {
    if (xs[i] === undefined) return -1;
    if (ys[i] === undefined) return 1;
    const xn = /^\d+$/.test(xs[i]);
    const yn = /^\d+$/.test(ys[i]);
    if (xn && yn) {
      const d = parseInt(xs[i], 10) - parseInt(ys[i], 10);
      if (d) return d;
    } else if (xn !== yn) return xn ? -1 : 1;
    else if (xs[i] !== ys[i]) return xs[i] < ys[i] ? -1 : 1;
  }
  return 0;
}

// ---------------------------------------------------------------------------------------
// Object mode.

export interface MultiplyDocumentResult {
  document: unknown;
  /** Modifiers converted. */
  converted: number;
  /** Modifiers a person must convert, by path. */
  person: string[];
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Whether a modifier is a `Multiply`: its `operation`, or `op`, a tolerated spelling of it, is
 * `Multiply` or `multiply` (§9.4). The lower-case value is newer than the factor reading, but it
 * is read the same so that no site is skipped.
 */
export function isMultiply(modifier: Record<string, unknown>): boolean {
  const op = 'operation' in modifier ? modifier.operation : modifier.op;
  return op === 'Multiply' || op === 'multiply';
}

/** `what name`, or `what` alone when the name is not a non-empty string. */
const named = (what: string, name: unknown) => (typeof name === 'string' && name ? `${what} ${name}` : what);

/** Why a magnitude cannot be converted by a tool, or null when it can. */
function personReason(mag: unknown): string | null {
  if (typeof mag === 'number') return null;
  if (!isObject(mag)) return typeof mag === 'string' ? 'a number written as a string' : 'no magnitude';
  const type = mag.type;
  if (type === 'ScalableFloat') {
    if ('curve' in mag) return `${named('curve', mag.curve)}: every out + 1${'value' in mag ? ', with the value folded in' : ''}`;
    return typeof mag.value === 'number' ? null : 'a ScalableFloat value that is not a number';
  }
  if (type === 'AttributeBased') {
    return mag.postMultiplyAdditive === undefined || typeof mag.postMultiplyAdditive === 'number' ? null : 'a postMultiplyAdditive that is not a number';
  }
  if (type === 'SetByCaller') return `${named('SetByCaller', mag.dataTag)}: the caller must set old + 1`;
  if (type === 'CustomCalculation') return `${named('CustomCalculation', mag.calculatorClass)}: the calculator must return old + 1`;
  return `magnitude type ${String(type)}`;
}

/**
 * Convert every `Multiply` magnitude of a parsed document (no version guard): the value a
 * caller holds in memory. Returns a new value; the input is not changed.
 */
export function convertMultiplyDocument(value: unknown): MultiplyDocumentResult {
  let converted = 0;
  const person: string[] = [];
  const walk = (v: unknown, at: string): unknown => {
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${at}[${i}]`));
    if (!isObject(v)) return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = walk(x, `${at}.${k}`);
    if (!isMultiply(out)) return out;
    const mag = out.magnitude;
    const reason = personReason(mag);
    if (reason) {
      person.push(`${at}: ${reason}`);
      return out;
    }
    converted++;
    if (typeof mag === 'number') out.magnitude = plusOneNumber(mag);
    else {
      const m = { ...(mag as Record<string, unknown>) };
      if (m.type === 'ScalableFloat') m.value = plusOneNumber(m.value as number);
      else m.postMultiplyAdditive = m.postMultiplyAdditive === undefined ? 1 : plusOneNumber(m.postMultiplyAdditive as number);
      out.magnitude = m;
    }
    return out;
  };
  return { document: walk(value, '$'), converted, person };
}

// ---------------------------------------------------------------------------------------
// Text mode.

interface Edit {
  start: number;
  end: number;
  text: string;
}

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
const lineOf = (t: string, i: number) => t.slice(0, i).split('\n').length;

function get(map: YAMLMap, key: string): Pair<YNode, YNode | null> | undefined {
  return (map.items as Pair<YNode, YNode | null>[]).find((p) => isScalar(p.key) && p.key.value === key);
}

function scalarString(map: YAMLMap, key: string): string | null {
  const p = get(map, key);
  return p && isScalar(p.value) && typeof p.value.value === 'string' ? p.value.value : null;
}

/** The comment after a value on its line (YAML), or null. */
function commentAfter(text: string, end: number): string | null {
  const rest = text.slice(end, lineEnd(text, end));
  const m = /\s#\s?(.*)$/.exec(rest);
  return m ? m[1].trim() : null;
}

/** A plain number scalar's token, or null when it is not one (quoted, anchored, special). */
function numberToken(text: string, node: YNode | null | undefined): { start: number; end: number; token: string } | null {
  if (!node || !isScalar(node) || typeof node.value !== 'number' || node.anchor) return null;
  const type = (node as Scalar).type;
  if (type && type !== 'PLAIN') return null;
  const [start, end] = node.range as [number, number, number];
  const token = text.slice(start, end);
  return NUMBER.test(token) ? { start, end, token } : null;
}

/** Edits that add `postMultiplyAdditive: 1.0` as the last entry of a magnitude mapping. */
function insertPost(text: string, map: YAMLMap, json: boolean): Edit {
  const items = map.items as Pair<YNode, YNode | null>[];
  const key = json ? '"postMultiplyAdditive"' : 'postMultiplyAdditive';
  const last = items[items.length - 1];
  const lastEnd = ((last.value ?? last.key) as YNode).range![1];
  const firstStart = ((items[0].key as YNode).range as number[])[0];
  const col = firstStart - lineStart(text, firstStart);
  if (map.flow) {
    const open = (map.range as number[])[0];
    const multiline = text.slice(open, firstStart).includes('\n');
    return { start: lastEnd, end: lastEnd, text: multiline ? `,\n${' '.repeat(col)}${key}: 1.0` : `, ${key}: 1.0` };
  }
  const at = lineEnd(text, lastEnd - 1);
  return { start: at, end: at, text: `\n${' '.repeat(col)}${key}: 1.0` };
}

interface Found {
  sites: MultiplySite[];
  edits: Edit[];
  oldSpelling: boolean;
  setByCallerKeys: string[];
  mentions: number[];
}

/** Find the `Multiply` modifiers of one document and the edits that convert them. */
function scan(text: string, root: YNode | null | undefined, json: boolean): Found {
  const found: Found = { sites: [], edits: [], oldSpelling: false, setByCallerKeys: [], mentions: [] };
  const walk = (n: YNode | null | undefined, names: string[], key: unknown = null) => {
    if (isScalar(n) && typeof n.value === 'string' && /\bMultiply\b/.test(n.value) && key !== 'operation' && key !== 'op' && key !== 'Operation') {
      found.mentions.push(lineOf(text, (n.range as number[])[0]));
      return;
    }
    if (isSeq(n)) {
      for (const i of n.items) walk(i as YNode, names);
      return;
    }
    if (!isMap(n)) return;
    // A site is labelled by the nearest enclosing name, or by an id, a tolerated spelling of it (§1.3).
    const name = scalarString(n, 'name') ?? scalarString(n, 'id');
    const here = name ? [...names, name] : names;
    if (scalarString(n, 'Operation') === 'Multiply') found.oldSpelling = true;
    const sbc = get(n, 'setByCallerMagnitudes');
    if (sbc && isMap(sbc.value)) {
      for (const p of sbc.value.items as Pair<YNode, YNode | null>[]) if (isScalar(p.key)) found.setByCallerKeys.push(String(p.key.value));
    }
    const op = get(n, 'operation') ? scalarString(n, 'operation') : scalarString(n, 'op');
    if (op === 'Multiply' || op === 'multiply') modifier(n, here);
    for (const p of n.items as Pair<YNode, YNode | null>[]) walk(p.value, here, isScalar(p.key) ? p.key.value : null);
  };

  const modifier = (mod: YAMLMap, names: string[]) => {
    const base = {
      effect: names.length ? names[names.length - 1] : null,
      attribute: scalarString(mod, 'attribute'),
    };
    const at = (i: number) => lineOf(text, i);
    const pair = get(mod, 'magnitude');
    const opAt = (((get(mod, 'operation') ?? get(mod, 'op'))!.value as YNode).range as number[])[0];
    const person = (where: number, reason: string, extra: Partial<MultiplySite> = {}) =>
      found.sites.push({ ...base, line: at(where), kind: 'person', from: '', to: '', comment: null, reason, ...extra });
    if (!pair || pair.value == null) return person(opAt, 'no magnitude');
    const mag = pair.value;
    const magAt = (mag.range as number[])[0];
    if (isAlias(mag) || mag.anchor) return person(magAt, 'a magnitude behind a YAML anchor or alias');
    const edit = (tok: { start: number; end: number; token: string }, kind: 'static' | 'attributeBased') => {
      const to = plusOne(tok.token);
      found.edits.push({ start: tok.start, end: tok.end, text: to });
      found.sites.push({ ...base, line: at(tok.start), kind, from: tok.token, to, comment: json ? null : commentAfter(text, tok.end) });
    };
    if (isScalar(mag)) {
      const tok = numberToken(text, mag);
      return tok ? edit(tok, 'static') : person(magAt, typeof mag.value === 'string' ? 'a number written as a string' : `magnitude ${String(mag.value)}`);
    }
    if (!isMap(mag)) return person(magAt, 'a magnitude that is neither a number nor a mapping');
    const type = scalarString(mag, 'type');
    for (const p of mag.items as Pair<YNode, YNode | null>[]) {
      if (p.value && (isAlias(p.value) || p.value.anchor)) return person(magAt, 'a magnitude behind a YAML anchor or alias');
    }
    if (type === 'ScalableFloat') {
      const curve = get(mag, 'curve');
      const value = get(mag, 'value');
      if (curve) {
        const name = isScalar(curve.value) ? curve.value.value : null;
        return person(magAt, `${named('curve', name)}: every out + 1${value ? ', with the value folded in' : ''} (see the migration note)`);
      }
      const tok = numberToken(text, value?.value);
      return tok ? edit(tok, 'static') : person(magAt, 'a ScalableFloat value that is not a plain number');
    }
    if (type === 'AttributeBased') {
      const post = get(mag, 'postMultiplyAdditive');
      if (post) {
        const tok = numberToken(text, post.value);
        return tok ? edit(tok, 'attributeBased') : person(magAt, 'a postMultiplyAdditive that is not a plain number');
      }
      const e = insertPost(text, mag, json);
      found.edits.push(e);
      found.sites.push({ ...base, line: at(e.start) + 1, kind: 'attributeBased', from: '(absent)', to: '1.0', comment: null });
      return;
    }
    if (type === 'SetByCaller') {
      const tag = scalarString(mag, 'dataTag') ?? '';
      return person(magAt, `${named('SetByCaller', tag)}: the caller must set old + 1`, { dataTag: tag });
    }
    if (type === 'CustomCalculation') return person(magAt, `${named('CustomCalculation', scalarString(mag, 'calculatorClass'))}: the calculator must return old + 1`);
    return person(magAt, type ? `magnitude type ${type}` : 'a magnitude with no type');
  };

  walk(root, []);
  return found;
}

/**
 * Convert the `Multiply` magnitudes of the documents of one file, by the version guard, and
 * stamp `$schema` of every document at `from` with `to` (with or without a `Multiply`), unless
 * the file is held for a person: then nothing changes.
 */
export function convertMultiplyText(text: string, options: MultiplyTextOptions): MultiplyTextResult {
  const json = options.format === 'json';
  const docs = parseAllDocuments(text, { version: json ? '1.2' : '1.1' });
  const list = Array.isArray(docs) ? docs : [];
  const errors: string[] = [];
  const documents: MultiplyDocumentReport[] = [];
  const edits: Edit[] = [];
  const from = options.from ? `v${bareVersion(options.from)}` : null;
  const to = `v${bareVersion(options.to)}`;

  list.forEach((doc, index) => {
    if (doc.errors.length) {
      errors.push(`document ${index}: ${doc.errors[0].message}`);
      return;
    }
    const root = doc.contents as YNode | null;
    const found = scan(text, root, json);
    const js = doc.toJS();
    const type = documentType(js).type;
    let version: string | null = null;
    let schemaNode: Scalar | null = null;
    if (isMap(root)) {
      const p = get(root, '$schema');
      if (p && isScalar(p.value) && typeof p.value.value === 'string') {
        const m = SCHEMA_URL.exec(p.value.value);
        if (m && !p.value.value.includes(PLACEHOLDER)) {
          version = `v${bareVersion(m[1])}`;
          schemaNode = p.value as Scalar;
        }
      }
    }
    let status: MultiplyStatus;
    if (found.oldSpelling) status = 'oldSpelling';
    else if (version === null) status = options.unversioned ? 'convert' : 'unversioned';
    else if (from !== null && version === from) status = options.since ? 'convert' : 'noCut';
    else if (options.since && compareVersions(version, options.since) >= 0) status = 'converted';
    else status = 'other';

    let stamped = false;
    if (status === 'convert') {
      edits.push(...found.edits);
      if (schemaNode && version !== to) {
        const [start, end] = schemaNode.range as [number, number, number];
        const token = text.slice(start, end);
        const i = token.indexOf(version!);
        if (i >= 0) {
          edits.push({ start: start + i, end: start + i + version!.length, text: to });
          stamped = true;
        }
      }
    }
    const hold = new Set(options.holdTags ?? []);
    const heldKeys = SAVES.includes(type ?? '') ? found.setByCallerKeys.filter((k) => hold.has(k)) : [];
    documents.push({ index, version, status, sites: found.sites, stamped, type, setByCallerKeys: found.setByCallerKeys, heldKeys, mentions: found.mentions });
  });
  if (errors.length) return { text, changed: false, held: false, documents, errors };
  const held = documents.some((d) => d.heldKeys.length || (d.status === 'convert' && d.sites.some((s) => s.kind === 'person')));
  if (held) {
    for (const d of documents) d.stamped = false;
    return { text, changed: false, held, documents, errors };
  }
  const out = applyEdits(text, edits);
  return { text: out, changed: out !== text, held, documents, errors };
}

/**
 * Why `from` cannot be converted, or null: a version at or after the cut (`since`, the first
 * release in which a `Multiply` magnitude is a factor) holds factors already.
 */
export function refuseFrom(from: string, since: string | null): string | null {
  if (since && compareVersions(from, since) >= 0) {
    return `--from ${from} is not before ${since}, the first release in which a Multiply magnitude is a factor: nothing to convert.`;
  }
  return null;
}
