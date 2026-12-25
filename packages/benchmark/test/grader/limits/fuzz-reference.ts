// An independent measure of every text of the seeded corpus, run with a large stack: the loaded value's
// nesting by plain recursion, the written nesting of the syntax tree, and whether `valueDepth` agrees
// with the recursion on the same value. `null` where the text does not load at all.
import { Parser, parseAllDocuments } from 'yaml';
import { MAX_ALIAS_COUNT, valueDepth } from '../../../src/grader/yaml.ts';
import { corpus } from './fuzz.ts';

/** Arrays, plain objects, maps and sets are levels; anything else is a leaf. */
function depth(v: unknown): number {
  if (v === null || typeof v !== 'object') return 0;
  let kids: unknown[];
  if (Array.isArray(v)) kids = v;
  else if (v instanceof Map) kids = [...v.keys(), ...v.values()];
  else if (v instanceof Set) kids = [...v];
  else if ([Object.prototype, null].includes(Object.getPrototypeOf(v))) kids = Object.values(v);
  else return 0;
  return 1 + Math.max(0, ...kids.map(depth));
}

type Cst = { type?: string; items?: Array<{ key?: unknown; value?: unknown }> } | null | undefined;
function written(n: Cst): number {
  if (!n || !['block-map', 'block-seq', 'flow-collection'].includes(n.type ?? '')) return 0;
  return 1 + Math.max(0, ...(n.items ?? []).flatMap((i) => [written(i.key as Cst), written(i.value as Cst)]));
}

process.removeAllListeners('warning');
const [seed, count] = process.argv.slice(2).map(Number) as [number, number];
process.stdout.write(JSON.stringify(corpus(seed, count).map((t) => {
  try {
    const cst = Math.max(0, ...[...new Parser().parse(t)].filter((x) => x.type === 'document').map((x) => written((x as { value?: Cst }).value)));
    const docs = parseAllDocuments(t);
    const list = Array.isArray(docs) ? docs : [docs];
    if (list.some((d) => d.errors.length > 0)) return null;
    const values = list.map((d) => d.toJS({ maxAliasCount: MAX_ALIAS_COUNT }) as unknown);
    const value = Math.max(0, ...values.map(depth));
    return { value, cst, agrees: values.every((v) => valueDepth(v) === depth(v)) };
  } catch {
    return null;
  }
})));
