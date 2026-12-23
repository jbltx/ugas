#!/usr/bin/env node
/**
 * ugas-migrate: convert UGAS data (and schemas) from PascalCase keys to the camelCase format.
 *
 *   ugas-migrate [--out DIR] [--check] [--type TYPE] PATH...
 *       Convert the YAML and JSON documents of the given files and folders, in place, or
 *       into DIR when --out is given (DIR/<name of the PATH>/...). Each document is typed by
 *       its `kind`, else its `$schema`; a scenario of conformance/core or conformance/engine
 *       by its shape. --check changes nothing and exits 1 when a file would change.
 *       --out writes the YAML and JSON files only (other files are not copied); in place
 *       avoids that and the extra folder level. The converter never adds `kind` and never
 *       touches `$schema`.
 *
 *   ugas-migrate schemas --out DIR FILE_OR_DIR...
 *       Convert JSON Schema files (schemas/<type>.json|yaml, a scenario format.schema.json)
 *       into DIR.
 *
 *   ugas-migrate multiply --from VERSION [--unversioned] [--check] PATH...
 *   ugas-migrate multiply --from VERSION [--unversioned] --verify OLD_DIR PATH...
 *       Convert `Multiply` magnitudes from a bonus to a factor (`+ 1`, see factor.ts).
 *       Only documents whose `$schema` names VERSION are converted, and the `$schema` of
 *       every document at VERSION is rewritten to this package's version: for this subcommand
 *       only, the tool touches `$schema`, because that version is what tells a converted
 *       document from an old one. A file with anything a person must convert is left whole.
 *       --verify checks every `Multiply` against the tree before the conversion (OLD_DIR).
 *
 * It reports every file it changes, every key it could not place and every document it
 * could not type.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseAllDocuments } from 'yaml';
import { VERSION } from '../generated/meta.js';
import { formatIssue, formNotes } from '../references.js';
import { FORMAT_TYPES, type FormatType } from './convert.js';
import { bareVersion, convertMultiplyText, isMultiply, multiplyFactorSince, type MultiplyDocumentReport, plusOne, refuseFrom } from './factor.js';
import { convertSchemaText } from './schema.js';
import { convertText } from './text.js';

const DATA = /\.(ya?ml|json)$/i;

function files(p: string): string[] {
  if (statSync(p).isDirectory()) {
    return readdirSync(p)
      .sort()
      .flatMap((n: string) => (n.startsWith('.') || n === 'node_modules' ? [] : files(path.join(p, n))));
  }
  return DATA.test(p) ? [p] : [];
}

function target(input: string, file: string, out: string): string {
  if (statSync(input).isDirectory()) return path.join(out, path.basename(path.resolve(input)), path.relative(input, file));
  return path.join(out, path.basename(file));
}

function usage(code: number): never {
  console.error(
    [
      'usage: ugas-migrate [--out DIR] [--check] [--type TYPE] PATH...',
      '       ugas-migrate schemas --out DIR FILE_OR_DIR...',
      '       ugas-migrate multiply --help   (Multiply magnitudes from a bonus to a factor)',
      '',
      'Converts the YAML and JSON documents of the given files and folders to the camelCase format.',
      'Without --out, files are converted in place.',
      '--out DIR    writes the YAML and JSON files only (other files are not copied), mirrored',
      '             under the input folder\'s name (DIR/<folder name>/...). In place avoids both.',
      '--check      changes nothing; exits 1 when a file would change.',
      '--type TYPE  types every document as TYPE.',
      'The converter never adds `kind` and never touches `$schema`: change the version in',
      '`$schema` URLs yourself, as before.',
    ].join('\n'),
  );
  return process.exit(code);
}

// ---------------------------------------------------------------------------------------
// ugas-migrate multiply

const CODE = /\.(ts|js|mjs|cs|py|md|adoc)$/i;

function allFiles(p: string): string[] {
  if (statSync(p).isDirectory()) {
    return readdirSync(p)
      .sort()
      .flatMap((n: string) => (n.startsWith('.') || n === 'node_modules' ? [] : allFiles(path.join(p, n))));
  }
  return [p];
}

function multiplyUsage(code: number): never {
  console.error(
    [
      'usage: ugas-migrate multiply --from VERSION [--unversioned] [--check] PATH...',
      '       ugas-migrate multiply --from VERSION [--unversioned] --verify OLD_DIR PATH...',
      '',
      'A `Multiply` magnitude was a bonus (0.5 = +50%) and is a factor now (1.5 = x1.5).',
      'Converts each magnitude by + 1: a number, a ScalableFloat value with no curve, an',
      'AttributeBased postMultiplyAdditive (added as 1.0 when absent). A curve, SetByCaller,',
      'CustomCalculation, a value behind a YAML anchor or written as a string, and a save whose',
      'setByCallerMagnitudes key feeds a Multiply are listed as "needs a person". A file that holds',
      'one is left entirely as it is (no value converted, no $schema stamped) and is listed again on',
      'every run, which exits 1 while any remains: convert the whole file by hand and change its',
      '$schema version by hand.',
      'String values that mention Multiply (a description, a hint) and code files are listed as',
      '"code" lines to read; they are never edited.',
      '--from VERSION  the version the documents were written for (required). Only documents',
      '                whose $schema names it are converted.',
      '--unversioned   also convert documents with no versioned $schema (none, the',
      '                %%UGAS_VERSION%% placeholder, scenario files). A second run would convert',
      '                them again: prove the result with --verify.',
      '--check         changes nothing; exits 1 when anything would change or needs a person.',
      '--verify DIR    DIR is the tree before the conversion, with the same relative paths:',
      '                PATH (relative to the current folder) is read as DIR/PATH. Checks every',
      '                Multiply of every file present in both trees: + 1 where the same --from',
      '                and --unversioned convert it, + 0 where they leave it; prints each other',
      '                delta (+0 a missed one, +2 one converted twice). Other differences (a title,',
      '                a comment) are printed as "other" lines and do not fail. Exits 1 when a',
      '                Multiply is wrong or no file was compared; the last line counts the files',
      '                and Multiply sites compared.',
      `Unlike the key conversion, this subcommand rewrites the version in $schema to ${VERSION}`,
      'in every document at --from of every file it converts, with or without a Multiply, except',
      'the files left for a person: that version is what tells a converted document from an old',
      'one, so a second run changes nothing.',
    ].join('\n'),
  );
  return process.exit(code);
}

const fmt = (file: string): 'json' | 'yaml' => (/\.json$/i.test(file) ? 'json' : 'yaml');

function parseAll(text: string, format: 'json' | 'yaml'): unknown[] | null {
  const docs = parseAllDocuments(text, { version: format === 'json' ? '1.2' : '1.1' });
  const list = Array.isArray(docs) ? docs : [];
  if (list.some((d) => d.errors.length)) return null;
  return list.map((d) => d.toJS());
}

/** `$schema` with its version replaced, so two documents compare their versions aside. */
function versionAside(doc: unknown): unknown {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return doc;
  const d = doc as Record<string, unknown>;
  if (typeof d.$schema !== 'string') return doc;
  return { ...d, $schema: d.$schema.replace(/(ugas\.jbltx\.com\/)[^/]+(\/schemas\/)/, '$1*$2') };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Every path under `v` of an object whose `operation` (or `op`) is `Multiply` or `multiply`. */
function multiplyPaths(v: unknown, at: (string | number)[] = [], out: (string | number)[][] = []): (string | number)[][] {
  if (Array.isArray(v)) v.forEach((x, i) => multiplyPaths(x, [...at, i], out));
  else if (isObj(v)) {
    if (isMultiply(v)) out.push(at);
    for (const [k, x] of Object.entries(v)) multiplyPaths(x, [...at, k], out);
  }
  return out;
}

/** The number a tool converts in a magnitude, or null (a curve, SetByCaller, ...). */
function factorNumber(mag: unknown): number | null {
  if (typeof mag === 'number') return mag;
  if (!isObj(mag)) return null;
  if (mag.type === 'ScalableFloat' && !('curve' in mag)) return typeof mag.value === 'number' ? mag.value : null;
  if (mag.type === 'AttributeBased') return mag.postMultiplyAdditive === undefined ? 0 : typeof mag.postMultiplyAdditive === 'number' ? mag.postMultiplyAdditive : null;
  return null;
}

/** A copy without the magnitudes of `Multiply` modifiers. */
function withoutFactors(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withoutFactors);
  if (!isObj(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) if (!(k === 'magnitude' && isMultiply(v))) out[k] = withoutFactors(x);
  return out;
}

/** Every path where a and b differ. */
function differences(a: unknown, b: unknown, at: (string | number)[] = [], out: (string | number)[][] = []): (string | number)[][] {
  if (Object.is(a, b)) return out;
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) differences(a[i], b[i], [...at, i], out);
    return out;
  }
  if (isObj(a) && isObj(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) differences(a[k], b[k], [...at, k], out);
    return out;
  }
  out.push(at);
  return out;
}

function valueAt(v: unknown, at: (string | number)[]): unknown {
  return at.reduce<unknown>((x, k) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k as string] : undefined), v);
}

const showPath = (at: (string | number)[]) => '$' + at.map((k) => (typeof k === 'number' ? `[${k}]` : `.${k}`)).join('');
const short = (v: unknown) => {
  const s = JSON.stringify(v) ?? 'nothing';
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
};

/** The guard of a run: the same `--from` / `--unversioned` decide what --verify expects. */
interface Guard {
  from: string;
  unversioned: boolean;
  since: string | null;
}

function verify(oldDir: string, inputs: string[], guard: Guard): number {
  let compared = 0;
  let broken = 0;
  let sites = 0;
  let plus = 0;
  let kept = 0;
  let wrong = 0;
  let withOther = 0;
  let onlyNew = 0;
  let onlyOld = 0;
  const seen = new Set<string>();
  for (const input of inputs) {
    for (const file of files(input)) {
      if (/\.schema\.json$/i.test(file)) continue;
      const rel = path.relative(process.cwd(), path.resolve(file));
      seen.add(rel);
      const old = path.join(oldDir, rel);
      if (!existsSync(old)) {
        onlyNew++;
        console.log(`only new       ${rel}`);
        continue;
      }
      compared++;
      const format = fmt(file);
      const oldText = readFileSync(old, 'utf8');
      const before = parseAll(oldText, format);
      const after = parseAll(readFileSync(file, 'utf8'), format);
      if (!before || !after) {
        broken++;
        console.log(`differs        ${rel}: does not parse${before ? '' : ' (old)'}`);
        continue;
      }
      // What the run converts: + 1 in a document the guard converts, + 0 in one it leaves.
      const report = convertMultiplyText(oldText, { format, from: guard.from, to: VERSION, unversioned: guard.unversioned, since: guard.since });
      before.forEach((doc, i) => {
        const step = report.documents[i]?.status === 'convert' ? 1 : 0;
        for (const at of multiplyPaths(doc)) {
          const was = factorNumber(valueAt(doc, [...at, 'magnitude']));
          if (was === null) continue;
          sites++;
          const where = `${rel} [document ${i}] at ${showPath([...at, 'magnitude'])}`;
          const mod = valueAt(after[i], at);
          const now = isObj(mod) && isMultiply(mod) ? factorNumber(mod.magnitude) : null;
          if (now === null) {
            wrong++;
            console.log(`differs        ${where}  was ${short(was)}, now ${short(isObj(mod) ? mod.magnitude : mod)}`);
            continue;
          }
          const want = step ? Number(plusOne(String(was))) : was;
          if (now === want) {
            if (step) plus++;
            else kept++;
            continue;
          }
          wrong++;
          const d = Number((now - was).toFixed(9));
          console.log(`differs        ${where}  delta ${d >= 0 ? '+' : ''}${d}, expected +${step} (+0 is a missed one, +2 one converted twice)`);
        }
      });
      const diffs = differences(withoutFactors(before.map(versionAside)), withoutFactors(after.map(versionAside)));
      if (diffs.length) withOther++;
      for (const d of diffs) {
        const [doc, ...inner] = d;
        console.log(`other          ${rel} [document ${doc}] at ${showPath(inner)}  was ${short(valueAt(before, d))}, now ${short(valueAt(after, d))}`);
      }
    }
    const oldInput = path.join(oldDir, path.relative(process.cwd(), path.resolve(input)));
    if (existsSync(oldInput)) {
      for (const file of files(oldInput)) {
        if (/\.schema\.json$/i.test(file)) continue;
        const rel = path.relative(path.resolve(oldDir), path.resolve(file));
        if (!seen.has(rel)) {
          onlyOld++;
          console.log(`only old       ${rel}`);
        }
      }
    }
  }
  if (!compared) console.log(`no file compared: is ${oldDir} laid out with the same relative paths as PATH?`);
  console.log(
    `${compared} file(s) compared (${broken} do not parse, ${withOther} with other differences), ${sites} Multiply site(s) compared: ${plus} + 1, ${kept} left as they were, ${wrong} wrong; ${onlyNew} only in the new tree, ${onlyOld} only in the old tree`,
  );
  return wrong || broken || !compared ? 1 : 0;
}

function multiplyMain(argv: string[]): number {
  const args = [...argv];
  let from: string | null = null;
  let check = false;
  let unversioned = false;
  let verifyDir: string | null = null;
  const inputs: string[] = [];
  while (args.length) {
    const a = args.shift() as string;
    if (a === '--from') from = args.shift() ?? multiplyUsage(2);
    else if (a === '--check') check = true;
    else if (a === '--unversioned') unversioned = true;
    else if (a === '--verify') verifyDir = args.shift() ?? multiplyUsage(2);
    else if (a === '-h' || a === '--help') multiplyUsage(0);
    else inputs.push(a);
  }
  if (!inputs.length) multiplyUsage(2);
  if (!from) {
    console.error('--from VERSION is required: the version the documents were written for.');
    return 2;
  }
  const since = multiplyFactorSince;
  const refused = refuseFrom(from, since);
  if (refused) {
    console.error(refused);
    return 2;
  }
  if (verifyDir) return verify(verifyDir, inputs, { from, unversioned, since });
  const fromTag = `v${bareVersion(from)}`;

  interface Done {
    file: string;
    held: boolean;
    docs: MultiplyDocumentReport[];
  }
  const done: Done[] = [];
  const code: string[] = [];
  let read = 0;
  let failed = 0;
  const data: { file: string; text: string }[] = [];
  for (const input of inputs) {
    for (const file of allFiles(input)) {
      if (CODE.test(file)) {
        readFileSync(file, 'utf8')
          .split('\n')
          .forEach((l, i) => {
            if (/\bMultiply\b/.test(l)) code.push(`code           ${file}:${i + 1}  mentions Multiply: convert by hand`);
          });
        continue;
      }
      if (!DATA.test(file) || /\.schema\.json$/i.test(file)) continue;
      read++;
      data.push({ file, text: readFileSync(file, 'utf8') });
    }
  }
  const options = (file: string, holdTags: string[] = []) => ({ format: fmt(file), from, to: VERSION, unversioned, since, holdTags });
  // The SetByCaller tags that feed a converted Multiply: a save holding one is left for a person.
  const tags = [
    ...new Set(
      data.flatMap(({ file, text }) =>
        convertMultiplyText(text, options(file)).documents.flatMap((x) => (x.status === 'convert' ? x.sites : []).flatMap((s) => (s.dataTag ? [s.dataTag] : []))),
      ),
    ),
  ];
  for (const { file, text } of data) {
    const r = convertMultiplyText(text, options(file, tags));
    for (const e of r.errors) {
      failed++;
      console.log(`error          ${file}: ${e}`);
    }
    for (const d of r.documents) for (const l of d.mentions) code.push(`code           ${file}:${l}  mentions Multiply: read by hand`);
    done.push({ file, held: r.held, docs: r.documents });
    if (!check && r.changed) writeFileSync(file, r.text);
  }

  let convert = 0;
  let person = 0;
  let byHand = 0;
  let unv = 0;
  let already = 0;
  let stamped = 0;
  let unvConverted = 0;
  const verb = check ? 'would convert ' : 'converted     ';
  for (const { file, held, docs } of done) {
    for (const d of docs) {
      const where = docs.length > 1 ? `${file} [document ${d.index}]` : file;
      const n = d.sites.length;
      if (d.status === 'convert') {
        if (d.stamped) stamped++;
        if (d.version === null && n) unvConverted++;
        for (const s of d.sites) {
          const who = `${s.effect ?? '?'} ${s.attribute ?? '?'}`;
          if (s.kind === 'person') {
            person++;
            console.log(`needs a person ${file}:${s.line}  ${who}  ${s.reason}`);
            continue;
          }
          const what = s.kind === 'attributeBased' ? `AttributeBased: postMultiplyAdditive ${s.from} -> ${s.to}` : `value ${s.from} -> ${s.to}`;
          if (held) byHand++;
          else convert++;
          console.log(`${held ? 'by hand       ' : verb} ${file}:${s.line}  ${who}  ${what}${s.comment ? `   # ${s.comment}` : ''}`);
        }
      } else if (n && d.status === 'unversioned') {
        unv += n;
        console.log(`unversioned    ${where}  ${n} Multiply modifier(s): pass --unversioned`);
      } else if (n && d.status === 'converted') {
        already += n;
        console.log(`skipped        ${where}  at ${d.version}, already a factor`);
      } else if (n && d.status === 'other') {
        console.log(`skipped        ${where}  at ${d.version}, not --from ${fromTag}: left as it is`);
      } else if (n && d.status === 'noCut') {
        console.log(`skipped        ${where}  at ${d.version}: this build has no released factor cut (steps.json since is null)`);
      } else if (d.status === 'oldSpelling') {
        console.log(`old spelling   ${where}  run ugas-migrate first`);
      }
      for (const k of d.heldKeys) {
        person++;
        console.log(`needs a person ${where}  setByCallerMagnitudes ${k} feeds a Multiply: old + 1`);
      }
    }
    if (held) console.log(`left as it is  ${file}  needs a person: convert the whole file by hand, then change its $schema version by hand`);
  }
  if (stamped) console.log(`${check ? 'would stamp' : 'stamped'}    ${stamped} document(s) from ${fromTag} to v${bareVersion(VERSION)}`);
  for (const l of code) console.log(l);
  if (unvConverted && !check) {
    console.log(`warning        ${unvConverted} unversioned document(s) converted: a second run would convert them again; prove the result with --verify`);
  }
  console.log(
    `${read} file(s) read, ${convert + person + byHand + unv + already} Multiply modifier(s): ${convert} to convert, ${person} need a person, ${byHand} by hand in a file left for a person, ${unv} unversioned, ${already} already converted, ${code.length} line(s) of code to read`,
  );
  if (failed) return 1;
  if (check) return convert || person || stamped ? 1 : 0;
  return person ? 1 : 0;
}

function main(argv: string[]): number {
  if (argv[0] === 'multiply') return multiplyMain(argv.slice(1));
  const args = [...argv];
  const schemasMode = args[0] === 'schemas';
  if (schemasMode) args.shift();
  let out: string | null = null;
  let check = false;
  let type: FormatType | undefined;
  const inputs: string[] = [];
  while (args.length) {
    const a = args.shift() as string;
    if (a === '--out') out = args.shift() ?? usage(2);
    else if (a === '--check') check = true;
    else if (a === '--type') {
      const t = args.shift() ?? usage(2);
      if (!(FORMAT_TYPES as string[]).includes(t)) {
        console.error(`unknown type ${t}; one of ${FORMAT_TYPES.join(', ')}`);
        return 2;
      }
      type = t as FormatType;
    } else if (a === '-h' || a === '--help') usage(0);
    else inputs.push(a);
  }
  if (!inputs.length) usage(2);

  if (schemasMode) {
    if (!out) usage(2);
    let n = 0;
    for (const input of inputs) {
      for (const file of files(input)) {
        const base = path.basename(file);
        const format = /\.json$/i.test(base) ? 'json' : 'yaml';
        const t = /format\.schema\.json$/.test(base) ? 'scenario' : base.replace(/\.(json|ya?ml)$/i, '');
        const r = convertSchemaText(readFileSync(file, 'utf8'), { format, type: t });
        const dest = target(input, file, out);
        mkdirSync(path.dirname(dest), { recursive: true });
        writeFileSync(dest, r.text);
        n++;
        console.log(`converted ${file} -> ${dest} (${r.renamed} names, moved: ${r.moved.join(', ') || 'none'}, descriptions naming old keys: ${r.descriptionsWithOldNames})`);
      }
    }
    console.log(`${n} schema file(s) converted`);
    return 0;
  }

  let changed = 0;
  let seen = 0;
  let unplaced = 0;
  let conflicts = 0;
  let untyped = 0;
  let failed = 0;
  for (const input of inputs) {
    for (const file of files(input)) {
      const dest = out ? target(input, file, out) : file;
      const copy = () => {
        if (out && !check) {
          mkdirSync(path.dirname(dest), { recursive: true });
          copyFileSync(file, dest);
        }
      };
      if (/\.schema\.json$/i.test(file)) {
        console.log(`skipped ${file}: a schema (use \`ugas-migrate schemas\`)`);
        copy();
        continue;
      }
      seen++;
      const text = readFileSync(file, 'utf8');
      const r = convertText(text, { format: /\.json$/i.test(file) ? 'json' : 'yaml', ...(type ? { type } : {}) });
      for (const e of r.errors) {
        failed++;
        console.log(`error ${file}: ${e}`);
      }
      // The converted documents, read for the notes on tolerated spellings (they never change the exit code).
      let convertedDocs: unknown[] = [];
      try {
        convertedDocs = parseAllDocuments(r.text, { version: '1.1' }).map((doc) => doc.toJS());
      } catch {
        convertedDocs = [];
      }
      for (const d of r.documents) {
        const where = r.documents.length > 1 ? `${file} [document ${d.index}]` : file;
        if (!d.type) {
          untyped++;
          console.log(`untyped ${where}: no kind, $schema or scenario shape${d.note ? ` (${d.note})` : ''}`);
          continue;
        }
        if (d.note) console.log(`note ${where}: ${d.note}`);
        for (const n of formNotes([{ path: where, entity: convertedDocs[d.index] }])) console.log(`note ${formatIssue(n)}`);
        for (const u of d.unplaced) {
          unplaced++;
          console.log(`unplaced ${where}: ${u}`);
        }
        for (const c of d.conflicts) {
          conflicts++;
          console.log(`warning ${where}: ${c} written in both spellings; the camelCase value is kept`);
        }
      }
      if (r.changed) {
        changed++;
        console.log(`${check ? 'would change' : 'changed'} ${file}${out && !check ? ` -> ${dest}` : ''}`);
      }
      if (check) continue;
      if (out) {
        mkdirSync(path.dirname(dest), { recursive: true });
        writeFileSync(dest, r.text);
      } else if (r.changed) {
        writeFileSync(file, r.text);
      }
    }
  }
  console.log(`${seen} file(s) read, ${changed} ${check ? 'to change' : 'changed'}, ${unplaced} key(s) not placed, ${conflicts} key(s) in both spellings, ${untyped} document(s) not typed, ${failed} error(s)`);
  if (failed) return 1;
  return check && (changed || conflicts) ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
