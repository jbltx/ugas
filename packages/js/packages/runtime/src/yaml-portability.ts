// A UGAS YAML document must read the same under YAML 1.1 and the YAML 1.2 core schema (§1.3,
// "Data Formats"). A port of the spec's reference check, scripts/check_yaml_portability.py: every
// plain scalar, key or value, without an explicit tag must resolve to the same value under the
// YAML 1.2 core schema and under YAML 1.1 as PyYAML reads it; quoted, block and tagged scalars are
// always portable.
import { isScalar, LineCounter, parseAllDocuments, visit } from 'yaml';
import type { Issue } from './game.ts';

type Value =
  | { t: 'null' } | { t: 'bool'; v: boolean } | { t: 'int'; v: bigint } | { t: 'float'; v: number }
  | { t: 'str'; v: string } | { t: 'timestamp' } | { t: 'error'; why: string };

const signed = (s: string): [bigint, string] => (s[0] === '-' ? [-1n, s.slice(1)] : [1n, s[0] === '+' ? s.slice(1) : s]);
const fsigned = (s: string): [number, string] => (s[0] === '-' ? [-1, s.slice(1)] : [1, s[0] === '+' ? s.slice(1) : s]);

/** YAML 1.2.2, 10.3.2 "Tag Resolution" (core schema). */
function read12(s: string): Value {
  if (/^(?:null|Null|NULL|~)?$/.test(s)) return { t: 'null' };
  if (/^(?:true|True|TRUE)$/.test(s)) return { t: 'bool', v: true };
  if (/^(?:false|False|FALSE)$/.test(s)) return { t: 'bool', v: false };
  if (/^[-+]?[0-9]+$/.test(s)) { const [k, d] = signed(s); return { t: 'int', v: k * BigInt(d) }; }
  if (/^0o[0-7]+$/.test(s) || /^0x[0-9a-fA-F]+$/.test(s)) return { t: 'int', v: BigInt(s) };
  if (/^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/.test(s)) return { t: 'float', v: Number(s) };
  if (/^[-+]?\.(?:inf|Inf|INF)$/.test(s)) return { t: 'float', v: s[0] === '-' ? -Infinity : Infinity };
  if (/^\.(?:nan|NaN|NAN)$/.test(s)) return { t: 'float', v: NaN };
  return { t: 'str', v: s };
}

// PyYAML's implicit resolvers (YAML 1.1), in the order it tries them.
const BOOL11 = /^(?:yes|Yes|YES|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF)$/;
const FLOAT11 = /^(?:[-+]?(?:[0-9][0-9_]*)\.[0-9_]*(?:[eE][-+][0-9]+)?|\.[0-9][0-9_]*(?:[eE][-+][0-9]+)?|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
const INT11 = /^(?:[-+]?0b[0-1_]+|[-+]?0[0-7_]+|[-+]?(?:0|[1-9][0-9_]*)|[-+]?0x[0-9a-fA-F_]+|[-+]?[1-9][0-9_]*(?::[0-5]?[0-9])+)$/;
const NULL11 = /^(?:~|null|Null|NULL|)$/;
const TIMESTAMP11 = /^(?:[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:[Tt]|[ \t]+)[0-9]{1,2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]*)?(?:[ \t]*(?:Z|[-+][0-9]{1,2}(?::[0-9]{2})?))?)$/;

/** The value PyYAML (YAML 1.1) gives a plain scalar, as its SafeLoader constructs it. */
function read11(s: string): Value {
  if (BOOL11.test(s)) return { t: 'bool', v: /^(?:yes|true|on)$/i.test(s) };
  if (FLOAT11.test(s)) {
    const [k, v] = fsigned(s.replaceAll('_', '').toLowerCase());
    if (v === '.inf') return { t: 'float', v: k * Infinity };
    if (v === '.nan') return { t: 'float', v: NaN };
    if (v.includes(':')) return { t: 'float', v: k * v.split(':').reduce((a, p) => a * 60 + Number(p), 0) };
    return { t: 'float', v: k * Number(v) };
  }
  if (INT11.test(s)) {
    const [k, v] = signed(s.replaceAll('_', ''));
    if (v === '0') return { t: 'int', v: 0n };
    if (v.startsWith('0b') || v.startsWith('0x')) return { t: 'int', v: k * BigInt(v) };
    if (v[0] === '0') return { t: 'int', v: k * BigInt(`0o${v.slice(1)}`) };
    if (v.includes(':')) return { t: 'int', v: k * v.split(':').reduce((a, p) => a * 60n + BigInt(p), 0n) };
    return { t: 'int', v: k * BigInt(v) };
  }
  if (s === '<<') return { t: 'error', why: "no constructor for the tag 'tag:yaml.org,2002:merge'" };
  if (NULL11.test(s)) return { t: 'null' };
  if (TIMESTAMP11.test(s)) return { t: 'timestamp' };
  if (s === '=') return { t: 'error', why: "no constructor for the tag 'tag:yaml.org,2002:value'" };
  return { t: 'str', v: s };
}

function same(a: Value, b: Value): boolean {
  if (a.t !== b.t) return false;
  if (a.t === 'float' && Number.isNaN(a.v)) return Number.isNaN((b as typeof a).v);
  return !('v' in a) || a.v === (b as typeof a).v;
}

function describe(x: Value): string {
  switch (x.t) {
    case 'null': return 'null';
    case 'timestamp': return 'a timestamp';
    case 'error': return `an error (${x.why})`;
    case 'str': return `str ${JSON.stringify(x.v)}`;
    default: return `${x.t} ${String(x.v)}`;
  }
}

/** Why a plain scalar is not portable, or undefined when it is. */
export function portabilityProblem(text: string, isKey: boolean): string | undefined {
  // The rule is on the scalar's form, not on what two parsers happen to agree on (§1.3).
  if (/^(?:yes|no|on|off|y|n)$/i.test(text)) return 'is a boolean word in YAML 1.1 and a string in YAML 1.2';
  if (/^[-+]?0[0-9_]+(?:\.[0-9_]*)?(?:[eE][-+]?[0-9]+)?$/.test(text)) {
    return 'is a number with a leading zero, which YAML 1.1 parsers read differently';
  }
  if (/^(?:[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/.test(text)) {
    return 'is not a finite number, and no UGAS number is .inf or .nan';
  }
  if (isKey && text === '<<') return 'is a merge key in YAML 1.1 and a plain key in YAML 1.2';
  let one: Value;
  try {
    one = read11(text);
  } catch {
    one = { t: 'error', why: 'not a number' }; // such as `0b_`, which PyYAML also fails to construct
  }
  const two = read12(text);
  return same(one, two) ? undefined : `reads as ${describe(one)} under YAML 1.1 and ${describe(two)} under YAML 1.2`;
}

/**
 * The plain scalars of a YAML text that do not read the same under YAML 1.1 and 1.2, one issue
 * each, with line and column. A document that does not parse is skipped (the loader reports it).
 */
export function checkYamlPortability(text: string, path: string): Issue[] {
  const issues: Issue[] = [];
  const lines = new LineCounter();
  for (const doc of parseAllDocuments(text, { lineCounter: lines })) {
    if (doc.errors.length) continue;
    visit(doc, {
      Scalar(key, node) {
        if (!isScalar(node) || node.type !== 'PLAIN' || node.tag !== undefined || typeof node.source !== 'string') return;
        const why = portabilityProblem(node.source, key === 'key');
        if (!why) return;
        const { line, col } = lines.linePos(node.range?.[0] ?? 0);
        issues.push({ path, message: `${line}:${col}: '${node.source}' ${why}; quote it` });
      },
    });
  }
  return issues;
}
