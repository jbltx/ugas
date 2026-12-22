/**
 * The camelCase format migration on source text (YAML or JSON): key tokens are rewritten
 * in place by their offsets, so comments, blank lines, key order, quoting, number spelling,
 * indentation and document order stay as they are. A moved block (an attribute's
 * `Clamping`, an ability's `Tags`) is replaced by its own lines, dedented, with their
 * comments.
 */
import { isMap, isScalar, isSeq, parseAllDocuments, type Node as YNode, type Pair, type YAMLMap } from 'yaml';
import { documentType, plan, type Action, type FormatType, type TreeNode } from './convert.js';

/** A key as the text walker sees it: the YAML pair and the mapping that holds it. */
export interface PairRef {
  pair: Pair<YNode, YNode | null>;
  parent: YAMLMap;
}

export interface DocumentReport {
  /** Index of the document in the file (YAML streams hold several). */
  index: number;
  type: FormatType | null;
  by: 'kind' | '$schema' | 'scenario' | 'forced' | null;
  note?: string;
  renamed: number;
  moved: number;
  /** Paths (old keys) of keys no schema place declares, kept as they are. */
  unplaced: string[];
  /** Keys written in both spellings (old path -> new key): the old one is removed, the camelCase value kept. */
  conflicts: string[];
}

export interface TextResult {
  text: string;
  changed: boolean;
  documents: DocumentReport[];
  /** Problems that stopped a document from being converted (parse errors, an unknown type). */
  errors: string[];
}

export interface ConvertTextOptions {
  /** `json` parses as YAML 1.2 core (JSON), `yaml` as YAML 1.1 like the repo's validators. */
  format?: 'json' | 'yaml';
  /** Type every document as this type instead of reading `kind` / `$schema`. */
  type?: FormatType;
}

function toTree(n: YNode | null | undefined, parent: YAMLMap | null): TreeNode<PairRef> {
  const js = n && typeof (n as { toJSON?: unknown }).toJSON === 'function' ? (n as unknown as { toJSON(): unknown }).toJSON() : isScalar(n) ? n.value : null;
  if (isMap(n)) {
    return {
      js,
      pairs: n.items.map((p) => ({
        key: String(isScalar(p.key) ? p.key.value : p.key),
        value: toTree(p.value as YNode | null, n),
        ref: { pair: p as Pair<YNode, YNode | null>, parent: n },
      })),
    };
  }
  if (isSeq(n)) return { js, items: n.items.map((i) => toTree(i as YNode, null)) };
  void parent;
  return { js };
}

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
const column = (t: string, i: number) => i - lineStart(t, i);

function renameEdit(text: string, a: Extract<Action<PairRef>, { kind: 'rename' }>): Edit {
  const key = a.ref.pair.key as YNode;
  const [start, end] = key.range as [number, number, number];
  const token = text.slice(start, end);
  const at = token.indexOf(a.from);
  if (at < 0) throw new Error(`key token ${token} does not spell ${a.from}`);
  return { start: start + at, end: start + at + a.from.length, text: a.to };
}

function dedent(lines: string[], delta: number): string[] {
  if (delta <= 0) return lines;
  return lines.map((l) => {
    let n = 0;
    while (n < delta && l[n] === ' ') n++;
    return l.slice(n);
  });
}

/** Remove a pair (a key written again in its new spelling), with its separating comma in flow. */
function dropEdit(text: string, ref: PairRef): Edit {
  const { pair, parent } = ref;
  const keyStart = ((pair.key as YNode).range as number[])[0];
  const valueEnd = ((pair.value ?? pair.key) as YNode).range![1];
  if (parent.flow) {
    let s = keyStart;
    let e = valueEnd;
    const after = /^\s*,\s*/.exec(text.slice(e));
    if (after) e += after[0].length;
    else {
      const before = /,\s*$/.exec(text.slice(0, s));
      if (before) s -= before[0].length;
    }
    return { start: s, end: e, text: '' };
  }
  return { start: lineStart(text, keyStart), end: Math.min(text.length, lineEnd(text, valueEnd - 1) + 1), text: '' };
}

/** Replace a moved pair by the entries of its mapping value. */
function moveEdit(text: string, ref: PairRef): Edit {
  const { pair, parent } = ref;
  const key = pair.key as YNode;
  const value = pair.value;
  if (!isMap(value)) throw new Error(`${String((key as { value?: unknown }).value)} is not a mapping`);
  const keyStart = (key.range as number[])[0];
  const keyCol = column(text, keyStart);
  const valueEnd = (value.range as number[])[1];
  const items = value.items as Pair<YNode, YNode | null>[];
  const itemEnd = (p: Pair<YNode, YNode | null>) => ((p.value?.range ?? (p.key as YNode).range) as number[])[1];

  if (parent.flow || value.flow) {
    if (!items.length) {
      // Remove the pair and one separating comma.
      let s = keyStart;
      let e = valueEnd;
      const after = /^\s*,/.exec(text.slice(e));
      if (after) e += after[0].length;
      else {
        const before = /,\s*$/.exec(text.slice(0, s));
        if (before) s -= before[0].length;
      }
      if (!parent.flow) {
        s = lineStart(text, keyStart);
        e = Math.min(text.length, lineEnd(text, valueEnd) + 1);
      }
      return { start: s, end: e, text: '' };
    }
    if (parent.flow) {
      const open = (value.range as number[])[0];
      const inner = text.slice(open + 1, valueEnd - 1);
      const firstStart = ((items[0].key as YNode).range as number[])[0];
      const delta = column(text, firstStart) - keyCol;
      const trimmed = inner.trim();
      const lines = trimmed.split('\n');
      return { start: keyStart, end: valueEnd, text: [lines[0], ...dedent(lines.slice(1), delta)].join('\n') };
    }
    // A flow mapping in a block mapping: one block line per entry.
    const parts = items.map((p) => text.slice(((p.key as YNode).range as number[])[0], itemEnd(p)));
    return { start: keyStart, end: valueEnd, text: parts.join(`\n${' '.repeat(keyCol)}`) };
  }

  // A block mapping in a block mapping: its lines, dedented to the key's column.
  const keyLineEnd = lineEnd(text, keyStart);
  const lastEnd = Math.max(...items.map(itemEnd));
  const regionStart = keyLineEnd + 1;
  const regionEnd = lineEnd(text, lastEnd - 1);
  const firstCol = column(text, ((items[0].key as YNode).range as number[])[0]);
  const region = text.slice(regionStart, regionEnd).split('\n');
  const lines = dedent(region, firstCol - keyCol);
  const keyLine = text.slice(keyStart, keyLineEnd);
  const hash = keyLine.indexOf('#');
  const out: string[] = [];
  if (hash >= 0) out.push(keyLine.slice(hash).trimEnd(), ...lines);
  else out.push(...lines);
  out[0] = out[0].trimStart();
  return { start: keyStart, end: regionEnd, text: out.join('\n') };
}

/**
 * Convert the documents of one file. Pass 1 renames key tokens; pass 2 re-reads the result
 * and replaces each moved block by its entries.
 */
export function convertText(text: string, options: ConvertTextOptions = {}): TextResult {
  const version = options.format === 'json' ? '1.2' : '1.1';
  const errors: string[] = [];
  const reports: DocumentReport[] = [];

  const parse = (src: string) => {
    const docs = parseAllDocuments(src, { version });
    return Array.isArray(docs) ? docs : [];
  };

  const typed = (contents: unknown) => {
    if (options.type) return { type: options.type, by: 'forced' as const };
    return documentType(contents);
  };

  // Pass 1: renames.
  const edits: Edit[] = [];
  parse(text).forEach((doc, index) => {
    if (doc.errors.length) {
      errors.push(`document ${index}: ${doc.errors[0].message}`);
      return;
    }
    const tree = toTree(doc.contents as YNode, null);
    const t = typed(tree.js);
    if (!t.type) {
      reports.push({ index, type: null, by: null, ...(t.note ? { note: t.note } : {}), renamed: 0, moved: 0, unplaced: [], conflicts: [] });
      return;
    }
    const p = plan(tree, t.type);
    const renames = p.actions.filter((a): a is Extract<Action<PairRef>, { kind: 'rename' }> => a.kind === 'rename');
    for (const a of renames) edits.push(renameEdit(text, a));
    for (const a of p.actions) if (a.kind === 'drop') edits.push(dropEdit(text, a.ref));
    reports.push({
      index,
      type: t.type,
      by: t.by,
      ...('note' in t && t.note ? { note: t.note } : {}),
      renamed: renames.length,
      moved: p.actions.filter((a) => a.kind === 'move').length,
      unplaced: p.unplaced,
      conflicts: p.conflicts,
    });
  });
  if (errors.length) return { text, changed: false, documents: reports, errors };
  let out = applyEdits(text, edits);

  // Pass 2: moves, on the renamed text.
  const moves: Edit[] = [];
  parse(out).forEach((doc) => {
    if (doc.errors.length) {
      errors.push(`after renaming: ${doc.errors[0].message}`);
      return;
    }
    const tree = toTree(doc.contents as YNode, null);
    const t = typed(tree.js);
    if (!t.type) return;
    for (const a of plan(tree, t.type).actions) {
      if (a.kind === 'move') moves.push(moveEdit(out, a.ref));
    }
  });
  if (errors.length) return { text, changed: false, documents: reports, errors };
  out = applyEdits(out, moves);
  return { text: out, changed: out !== text, documents: reports, errors };
}
