// The one way YAML or JSON the agent wrote is read. Agent output is hostile input, and the grade must
// be the same on every machine for the same files, so nothing here may depend on how deep a stack
// is: every limit is checked by an iterative pass before the text reaches anything recursive (the
// `yaml` composer and `toJS`, schema validation, the reference walk), and a file beyond one is an
// ordinary failure with a fixed code and message that holds no path and no machine text.
import { isAlias, isCollection, isNode, isPair, Lexer, Parser, parseAllDocuments, type Alias, type Document, type Node } from 'yaml';

/**
 * Deepest nesting read, on two counts that must both stay within it: the mappings and sequences as
 * written in the text, and the loaded value, where an array, a plain object, a `Map` or a `Set` is a
 * level and every other value (a `Date`, a `Buffer`) a leaf. The loaded count is taken on what `toJS`
 * produced, so tags (`!!pairs`, `!!omap`, `!!set`) and merge keys count as they act, with no rule of
 * their own here.
 */
export const MAX_NESTING = 64;
/** Most YAML documents read in one file. */
export const MAX_DOCUMENTS = 100;
/** `yaml`'s `maxAliasCount`: how many nodes aliases may expand to in one document. */
export const MAX_ALIAS_COUNT = 1000;

export type YamlLimitCode = 'yaml-too-deep' | 'yaml-too-many-documents' | 'yaml-alias-limit' | 'yaml-alias-cycle' | 'yaml-reader-overflow';

/** Fixed wording for each limit. A failure line is `<label>: <code>: <message>`. */
export const LIMIT_MESSAGES: Record<YamlLimitCode, string> = {
  'yaml-too-deep': `nested deeper than ${MAX_NESTING} levels`,
  'yaml-too-many-documents': `more than ${MAX_DOCUMENTS} documents`,
  'yaml-alias-limit': `aliases expand to more than ${MAX_ALIAS_COUNT} nodes`,
  'yaml-alias-cycle': 'an alias refers to a collection that holds it',
  'yaml-reader-overflow': 'the YAML reader ran out of stack',
};

/** The failure for JSON nested past `MAX_NESTING`. */
export const JSON_TOO_DEEP = `json-too-deep: nested deeper than ${MAX_NESTING} levels`;

export const limitFailure = (code: YamlLimitCode): string => `${code}: ${LIMIT_MESSAGES[code]}`;

/** The failure text of a refused read, as every reader of agent YAML words it after `<label>: `. */
export const loadFailure = (read: { limit: YamlLimitCode | null; error?: string }): string =>
  read.limit !== null ? limitFailure(read.limit) : `cannot parse: ${read.error ?? ''}`;

export type YamlLoad =
  | { ok: true; values: unknown[] }
  | { ok: false; limit: YamlLimitCode }
  | { ok: false; limit: null; error: string };

type Cst = { type?: string; items?: Array<{ key?: unknown; value?: unknown }> } | null | undefined;
const COLLECTIONS = new Set(['block-map', 'block-seq', 'flow-collection']);

// Which layers of `yaml` (pinned exact) are safe on hostile text, read from its source: the lexer is a
// generator with one loop over the text, so its recursion does not grow with nesting; the parser keeps
// its open nodes on an explicit `stack` but closes them by recursion: `Parser.pop` hands a closed node
// to its parent, and the parent's handler (`blockMap`, `blockSequence`, `flowCollection`, `document`,
// `lineEnd`, `blockScalar`) then calls `pop` and `step` again for the next one, so one token can unwind
// the whole stack, a few frames for each entry. The composer, `toJS` and alias resolution recurse over
// the tree. So the parser is driven one token at a time and refused once its stack passes a fixed height,
// then the written nesting is counted exactly on its tree, both before the composer runs; alias cycles
// and a generous height of the composed nodes are checked without recursion before `toJS`; the loaded
// nesting is counted, without recursion, on what `toJS` gave.
//
// Why the parser's own stack and not a count on the text or on the tokens: any such count re-states
// what tokens mean, and each meaning it misses is a way past it. A value that reads like `---` reset
// the earlier token count; empty keys (`a: : : :`, or `a: :` on many lines) nest block mappings at one
// column, so no bound on columns or indicators per line holds either; quoted brackets defeat a count
// of `[` and `]`. The stack height needs no meaning at all.

/**
 * Most entries the parser may hold. Every entry above the bottom `document` is nested in the one below
 * it, and at most one (a scalar being read) is not a collection, so a deeper stack means a syntax tree
 * deeper than `MAX_NESTING`, which the exact count below refuses anyway: this bound never changes an
 * answer, it only comes first.
 */
export const MAX_PARSER_STACK = MAX_NESTING + 4;

/**
 * True once `yaml`'s parser holds more than `MAX_PARSER_STACK` entries. The stack is checked after every
 * token and a token pushes at most two entries, so no token is ever handled with more than
 * `MAX_PARSER_STACK + 2` entries open, and the parser's recursion, which unwinds at most the entries
 * open, stays within a fixed depth whatever the text. `end` closes what is left in a loop.
 */
export function parserTooDeep(text: string): boolean {
  const parser = new Parser();
  for (const lexeme of new Lexer().lex(text)) {
    for (const _ of parser.next(lexeme)) { /* only the height matters here */ }
    if (parser.stack.length > MAX_PARSER_STACK) return true;
  }
  return false;
}

/** Nesting of the syntax tree `yaml`'s parser gives, walked with an explicit stack. */
function cstTooDeep(root: Cst): boolean {
  const stack: Array<[Cst, number]> = [[root, 0]];
  while (stack.length > 0) {
    const [node, depth] = stack.pop()!;
    if (!node || !COLLECTIONS.has(node.type ?? '')) continue;
    if (depth + 1 > MAX_NESTING) return true;
    for (const item of node.items ?? []) stack.push([item.key as Cst, depth + 1], [item.value as Cst, depth + 1]);
  }
  return false;
}

/**
 * The limits known from the text alone: the parser's stack height, then the document count and the
 * exact nesting on the parser's tree. Run before `parseAllDocuments` or anything else that
 * recurses over the text.
 */
export function syntaxLimit(text: string): YamlLimitCode | null {
  if (parserTooDeep(text)) return 'yaml-too-deep';
  let count = 0;
  for (const token of new Parser().parse(text)) {
    if (token.type !== 'document') continue;
    if (++count > MAX_DOCUMENTS) return 'yaml-too-many-documents';
    if (cstTooDeep((token as { value?: Cst }).value)) return 'yaml-too-deep';
  }
  return null;
}

/**
 * Most a composed document may reach on the generous measure below. It is several times the limit and
 * only keeps `toJS` within a fixed stack depth; the documented count is taken on the loaded value.
 */
export const MAX_COMPOSED_HEIGHT = 8 * MAX_NESTING;

/**
 * Alias cycles, and a stack guard for `toJS`, on the composed nodes of one document and without
 * recursion. The measure over-counts on purpose and knows nothing of tags or merge keys: every
 * collection, pair and alias adds one, and an alias adds the height of what it names, so whatever a tag
 * or a merge does with a node in `toJS`, the depth it recurses to stays under this height. An alias
 * points at the last node before it, in document order, with its anchor, as `yaml` resolves it.
 */
export function nodeLimit(doc: Document.Parsed): YamlLimitCode | null {
  const target = new Map<Alias, Node>();
  const anchors = new Map<string, Node>();
  // Document order, as `visit` and `Alias.resolve` walk it: a node, then its items; a pair's key, then its value.
  const walk: unknown[] = [doc.contents];
  while (walk.length > 0) {
    const n = walk.pop();
    if (isPair(n)) { walk.push(n.value, n.key); continue; }
    if (isAlias(n)) { const t = anchors.get(n.source); if (t) target.set(n, t); continue; }
    if (!isNode(n)) continue;
    if (n.anchor) anchors.set(n.anchor, n);
    if (isCollection(n)) for (let i = n.items.length - 1; i >= 0; i--) walk.push(n.items[i]);
  }
  const kidsOf = (n: unknown): unknown[] => {
    if (isAlias(n)) { const t = target.get(n); return t ? [t] : []; }
    if (isPair(n)) return [n.key, n.value];
    if (isCollection(n)) return n.items;
    return [];
  };
  type Frame = { node: unknown; kids: unknown[]; i: number; h: number };
  const height = new Map<unknown, number>();
  const open = new Set<unknown>();
  const own = (n: unknown) => (isCollection(n) || isPair(n) || isAlias(n) ? 1 : 0);
  const push = (stack: Frame[], n: unknown) => { open.add(n); stack.push({ node: n, kids: kidsOf(n), i: 0, h: own(n) }); };
  const stack: Frame[] = [];
  push(stack, doc.contents);
  while (stack.length > 0) {
    const top = stack[stack.length - 1]!;
    if (top.i < top.kids.length) {
      const c = top.kids[top.i];
      const known = height.get(c);
      if (known !== undefined) { top.h = Math.max(top.h, known + own(top.node)); top.i++; continue; }
      if (open.has(c)) return 'yaml-alias-cycle';
      push(stack, c);
      continue;
    }
    stack.pop();
    open.delete(top.node);
    if (top.h > MAX_COMPOSED_HEIGHT) return 'yaml-too-deep';
    height.set(top.node, top.h);
    const parent = stack[stack.length - 1];
    if (parent) { parent.h = Math.max(parent.h, top.h + own(parent.node)); parent.i++; }
  }
  return null;
}

/**
 * Nesting of a loaded value, without recursion: an array, a plain object, a `Map` or a `Set` is a level
 * (a map's keys count as its values do); every other value, a `Date` or a `Buffer` included, is a leaf.
 * Shared values (aliases) are measured once.
 */
export function valueDepth(root: unknown): number {
  const isLevel = (v: unknown): v is object => {
    if (v === null || typeof v !== 'object') return false;
    if (Array.isArray(v) || v instanceof Map || v instanceof Set) return true;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
  };
  const kidsOf = (v: object): unknown[] => {
    if (Array.isArray(v)) return v;
    if (v instanceof Map) return [...v.keys(), ...v.values()];
    if (v instanceof Set) return [...v];
    return Object.values(v);
  };
  if (!isLevel(root)) return 0;
  const depth = new Map<object, number>();
  const stack: Array<{ v: object; kids: unknown[]; i: number; h: number }> = [{ v: root, kids: kidsOf(root), i: 0, h: 1 }];
  while (stack.length > 0) {
    const top = stack[stack.length - 1]!;
    if (top.i < top.kids.length) {
      const c = top.kids[top.i++];
      if (!isLevel(c)) continue;
      const known = depth.get(c);
      if (known !== undefined) { top.h = Math.max(top.h, known + 1); continue; }
      stack.push({ v: c, kids: kidsOf(c), i: 0, h: 1 });
      continue;
    }
    stack.pop();
    depth.set(top.v, top.h);
    const parent = stack[stack.length - 1];
    if (parent) parent.h = Math.max(parent.h, top.h + 1);
  }
  return depth.get(root)!;
}

const firstLine = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split('\n')[0] ?? '';

/**
 * `loadYaml` without its last net: may throw. Exported so a test can show that every named limit is
 * found by its own check and never by the net.
 */
export function loadYamlUnguarded(text: string): YamlLoad {
  const syntax = syntaxLimit(text);
  if (syntax !== null) return { ok: false, limit: syntax };
  const parsed = parseAllDocuments(text);
  const docs = Array.isArray(parsed) ? parsed : [parsed];
  const errors = docs.flatMap((doc) => doc.errors);
  // The composer turns its own stack overflow into this error code: it is the net's case, not a parse error.
  if (errors.some((e) => e.code === 'RESOURCE_EXHAUSTION')) throw new RangeError('the yaml composer ran out of stack');
  if (errors[0]) return { ok: false, limit: null, error: firstLine(errors[0]) };
  for (const doc of docs) {
    const limit = nodeLimit(doc);
    if (limit !== null) return { ok: false, limit };
  }
  const values: unknown[] = [];
  for (const doc of docs) {
    try {
      values.push(doc.toJS({ maxAliasCount: MAX_ALIAS_COUNT }) as unknown);
    } catch (e) {
      // Only `yaml`'s own alias budget error is the limit; anything else stays a parse error.
      if (e instanceof ReferenceError && e.message.startsWith('Excessive alias count')) return { ok: false, limit: 'yaml-alias-limit' };
      if (e instanceof RangeError) throw e;
      return { ok: false, limit: null, error: firstLine(e) };
    }
  }
  // The documented count, on what conversion produced, so tags and merge keys are counted as they act.
  if (values.some((v) => valueDepth(v) > MAX_NESTING)) return { ok: false, limit: 'yaml-too-deep' };
  return { ok: true, values };
}

/**
 * Every document of `text`, as plain values, or the first limit it breaks, or the first parse error
 * (`yaml`, pinned exact, words it with a line and column, never a path). Never throws. The checks run
 * in a fixed order, so the same text always gives the same answer: the parser's stack height, the
 * document count and the written nesting, then parse errors, then alias cycles and the composed
 * height, then alias expansion, then the loaded nesting. A
 * `RangeError` (a stack overflow) that still escapes them is the fixed `yaml-reader-overflow`, never
 * its machine-dependent text; a test fails if it is ever what catches a case a named limit covers.
 */
export function loadYaml(text: string): YamlLoad {
  try {
    return loadYamlUnguarded(text);
  } catch (e) {
    if (e instanceof RangeError) return { ok: false, limit: 'yaml-reader-overflow' };
    return { ok: false, limit: null, error: firstLine(e) };
  }
}

/**
 * True when a JSON text nests arrays or objects deeper than `MAX_NESTING`, counted by one pass over
 * the characters outside strings, so it is known before `JSON.parse` or any walk of the value.
 */
export function jsonTooDeep(text: string): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i++;
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) inString = true;
    else if (c === 0x5b || c === 0x7b) { if (++depth > MAX_NESTING) return true; }
    else if (c === 0x5d || c === 0x7d) depth--;
  }
  return false;
}
