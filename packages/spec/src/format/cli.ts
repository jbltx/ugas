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
 * It reports every file it changes, every key it could not place and every document it
 * could not type.
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { FORMAT_TYPES, type FormatType } from './convert.js';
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

function main(argv: string[]): number {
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
      for (const d of r.documents) {
        const where = r.documents.length > 1 ? `${file} [document ${d.index}]` : file;
        if (!d.type) {
          untyped++;
          console.log(`untyped ${where}: no kind, $schema or scenario shape${d.note ? ` (${d.note})` : ''}`);
          continue;
        }
        if (d.note) console.log(`note ${where}: ${d.note}`);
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
