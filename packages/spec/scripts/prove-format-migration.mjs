#!/usr/bin/env node
// Prove the camelCase format migration on the repository's corpus without changing it.
//
// Into a temporary folder it converts the schemas (13 JSON/YAML pairs and the scenario
// format of conformance/core), then every data file of the given folders, and checks:
//   (a) every document valid today against the old schemas is valid against the converted
//       ones (the bundle for entities, format.schema.json for scenarios);
//   (b) every conformance/invalid document is still refused for its declared keyword, at
//       its declared path once the path is converted;
//   (c) converting twice equals converting once;
//   (d) each converted text differs from its source only in key tokens and in the lines of
//       a moved block: same values with the same spelling, same comments in the same
//       order, same keys up to their new names; a file without a moved block keeps every
//       line, key tokens aside;
//   (e) no attribute name, tag name, enum value or SetByCallerMagnitudes key changed, and
//       Extensions contents are untouched.
//
// Needs `npm run build` first and python3 with PyYAML (PYTHON overrides the binary), for the
// repository's bundle builder and twin check.
//
// Usage: node scripts/prove-format-migration.mjs [--keep DIR] [FOLDER...]
//        (default folders: schemas/examples genres conformance/valid conformance/invalid
//         conformance/core conformance/engine)

import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { parseAllDocuments } from 'yaml';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(PKG, '..', '..');
const PYTHON = process.env.PYTHON || 'python3';
export const DEFAULT_FOLDERS = [
  'schemas/examples',
  'genres',
  'conformance/valid',
  'conformance/invalid',
  'conformance/core',
  'conformance/engine',
];

const PROPERTY_NAMES = new Set(
  JSON.parse(readFileSync(path.join(PKG, 'src', 'format', 'map.json'), 'utf8')).renames.map((r) => r[1]),
);

const lib = () => import(path.join(PKG, 'build', 'dist', 'format', 'index.js'));

function walk(dir) {
  return readdirSync(dir)
    .sort()
    .flatMap((n) => {
      const p = path.join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
}

const isData = (f) => /\.(ya?ml|json)$/i.test(f) && !/\.schema\.json$/i.test(f);
const fmt = (f) => (/\.json$/i.test(f) ? 'json' : 'yaml');

function parseDocs(text, format) {
  return parseAllDocuments(text, { version: format === 'json' ? '1.2' : '1.1' })
    .map((d) => d.toJS())
    .filter((d) => d !== null && d !== undefined);
}

function buildBundle(schemasDir) {
  const code = [
    'import json, sys',
    `sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'scripts'))})`,
    'import build_schema_bundle',
    'from pathlib import Path',
    'print(json.dumps(build_schema_bundle.build(Path(sys.argv[1]), "v0")))',
  ].join('\n');
  return JSON.parse(execFileSync(PYTHON, ['-c', code, schemasDir], { encoding: 'utf8', maxBuffer: 1 << 28 }));
}

const ajv = () => new Ajv({ strict: false, allErrors: true });
const errorsOf = (validate, doc) => (validate(doc) ? [] : validate.errors.map((e) => `${e.keyword} at '${e.instancePath.slice(1)}'`));
const unescape = (s) => s.replaceAll('~1', '/').replaceAll('~0', '~');

// ---------------------------------------------------------------------------------------
// (d) text shape.

const TOKEN = /#[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\n]|'')*'|[A-Za-z_$][\w$.\-]*|-?\d[\w.+\-]*|[{}\[\],:]/g;

/** Tokens of a YAML/JSON text: keys (followed by ':'), values and comments. */
function tokens(text) {
  const out = [];
  const all = [...text.matchAll(TOKEN)].map((m) => m[0]);
  for (let i = 0; i < all.length; i++) {
    const t = all[i];
    if (/^[{}\[\],:]$/.test(t)) continue;
    const isKey = all[i + 1] === ':' && !t.startsWith('#');
    out.push({ t: isKey ? t.replace(/^["']|["']$/g, '') : t, key: isKey });
  }
  return out;
}

const norm = (camelKey) => (k) => {
  const c = camelKey(k);
  return c === 'grantedAbilities' ? 'abilities' : c;
};

function textShape(src, out, camelKey, moved) {
  const problems = [];
  const n = norm(camelKey);
  const a = tokens(src);
  const b = tokens(out);
  const values = (ts) => ts.filter((x) => !x.key).map((x) => x.t);
  const va = values(a);
  const vb = values(b);
  if (va.length !== vb.length || va.some((v, i) => v !== vb[i])) {
    const i = va.findIndex((v, j) => v !== vb[j]);
    problems.push(`values or comments differ at token ${i}: ${JSON.stringify(va[i])} vs ${JSON.stringify(vb[i])}`);
  }
  const ka = a.filter((x) => x.key && !(moved && /^(Clamping|Tags)$/.test(x.t) && !b.some((y) => y.key && y.t === camelKey(x.t)))).map((x) => n(x.t));
  const kb = b.filter((x) => x.key).map((x) => n(x.t));
  if (moved) {
    // A moved Tags/Clamping key is gone; the gameplay_tag/input Tags keys stay (renamed).
    const kaAll = a.filter((x) => x.key).map((x) => x.t);
    const dropped = kaAll.length - kb.length;
    const extra = kaAll.filter((k) => /^(Clamping|Tags)$/.test(k)).length;
    if (dropped < 0 || dropped > extra) problems.push(`key count ${kaAll.length} -> ${kb.length}`);
  } else if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) {
    problems.push('keys differ beyond their new names');
  }
  if (!moved) {
    const la = src.split('\n');
    const lb = out.split('\n');
    if (la.length !== lb.length) problems.push(`line count ${la.length} -> ${lb.length}`);
    else {
      const keyRe = /("?)([A-Za-z_$][\w$]*)\1(\s*:)/g;
      for (let i = 0; i < la.length; i++) {
        const fix = (l) => l.replace(keyRe, (_, q, k, c) => `${q}${n(k)}${c}`);
        if (fix(la[i]) !== fix(lb[i])) {
          problems.push(`line ${i + 1} differs beyond key tokens`);
          break;
        }
      }
    }
  } else {
    const comments = (t) => t.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('#'));
    if (JSON.stringify(comments(src)) !== JSON.stringify(comments(out))) problems.push('comment lines differ');
  }
  return problems;
}

// ---------------------------------------------------------------------------------------
// (e) data that must not change.

function collect(doc, attributeNames) {
  // Every leaf value in order, and the keys that are data: SetByCallerMagnitudes keys, tag
  // names, the keys of a map of attributes, and everything under Extensions. (Metadata
  // declares its properties, so they are renamed.)
  const leaves = [];
  const dataKeys = [];
  const visit = (v, free) => {
    if (Array.isArray(v)) return v.forEach((x) => visit(x, free));
    if (v && typeof v === 'object') {
      const keys = Object.keys(v);
      const attributeMap = keys.length > 0 && keys.every((k) => attributeNames.has(k) && !PROPERTY_NAMES.has(k));
      for (const [k, x] of Object.entries(v)) {
        const lower = k.toLowerCase();
        if (free || attributeMap || k.includes('.')) dataKeys.push(k);
        if (lower === 'setbycallermagnitudes' && x && typeof x === 'object') Object.keys(x).forEach((y) => dataKeys.push(`sbc:${y}`));
        visit(x, free || lower === 'extensions');
      }
      return;
    }
    leaves.push(JSON.stringify(v));
  };
  visit(doc, false);
  return { leaves, dataKeys: dataKeys.sort() };
}

// ---------------------------------------------------------------------------------------

export async function prove({ folders = DEFAULT_FOLDERS, keep = null, log = console.log } = {}) {
  const { convertText, convertSchemaText, convertPath, documentType, camelKey } = await lib();
  const work = keep ? path.resolve(keep) : mkdtempSync(path.join(tmpdir(), 'ugas-format-'));
  if (keep) rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const failures = [];
  const stats = {};
  const fail = (m) => failures.push(m);
  try {
    // Schemas.
    const newSchemas = path.join(work, 'schemas');
    mkdirSync(newSchemas, { recursive: true });
    let descriptions = 0;
    for (const f of readdirSync(path.join(ROOT, 'schemas')).filter((n) => /\.(json|yaml)$/.test(n))) {
      const r = convertSchemaText(readFileSync(path.join(ROOT, 'schemas', f), 'utf8'), { format: fmt(f), type: f.replace(/\.(json|yaml)$/, '') });
      if (f.endsWith('.json')) descriptions += r.descriptionsWithOldNames;
      writeFileSync(path.join(newSchemas, f), r.text);
      const again = convertSchemaText(r.text, { format: fmt(f), type: f.replace(/\.(json|yaml)$/, '') });
      if (again.text !== r.text) fail(`schemas/${f}: converting the converted schema changes it`);
    }
    const oldFormat = JSON.parse(readFileSync(path.join(ROOT, 'conformance/core/format.schema.json'), 'utf8'));
    const fr = convertSchemaText(readFileSync(path.join(ROOT, 'conformance/core/format.schema.json'), 'utf8'), { format: 'json', type: 'scenario' });
    const newFormat = JSON.parse(fr.text);
    stats.schemaDescriptionsNamingOldKeys = descriptions;
    stats.scenarioFormatDescriptionsNamingOldKeys = fr.descriptionsWithOldNames;
    try {
      execFileSync(PYTHON, [path.join(ROOT, 'scripts', 'compare_schema_definitions.py'), newSchemas], { stdio: 'pipe' });
    } catch (e) {
      fail(`converted schema twins differ:\n${e.stdout}`);
    }
    const validateOld = ajv().compile(buildBundle(path.join(ROOT, 'schemas')));
    const validateNew = ajv().compile(buildBundle(newSchemas));
    const scenarioOld = ajv().compile(oldFormat);
    const scenarioNew = ajv().compile(newFormat);
    const expected = JSON.parse(readFileSync(path.join(ROOT, 'conformance/invalid/expected.json'), 'utf8'));

    // Attribute names of the corpus, for (e).
    const attributeNames = new Set();
    const harvest = (v) => {
      if (Array.isArray(v)) return v.forEach(harvest);
      if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
          if (/^attributes$/i.test(k) && Array.isArray(x)) for (const a of x) if (a && typeof a.Name === 'string') attributeNames.add(a.Name);
          harvest(x);
        }
      }
    };

    const all = [];
    for (const folder of folders) {
      for (const file of walk(path.join(ROOT, folder)).filter(isData)) {
        if (/conformance\/invalid\/expected\.json$/.test(file) || /manifest\.json$/.test(file) || /pack\.yaml$/.test(file)) continue;
        const rel = path.relative(ROOT, file);
        const src = readFileSync(file, 'utf8');
        all.push({ folder, rel, src });
        for (const d of parseDocs(src, fmt(file))) harvest(d);
      }
    }

    for (const { folder, rel, src } of all) {
      const s = (stats[folder] ??= { files: 0, changed: 0, documents: 0, valid: 0, stillValid: 0, invalid: 0, refusedAsDeclared: 0, baselineMismatch: 0, unplaced: 0, untyped: 0 });
      s.files++;
      const format = fmt(rel);
      const r = convertText(src, { format });
      if (r.errors.length) {
        fail(`${rel}: ${r.errors.join('; ')}`);
        continue;
      }
      if (r.changed) s.changed++;
      const dest = path.join(work, 'data', rel);
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, r.text);
      for (const d of r.documents) {
        if (!d.type) s.untyped++;
        s.unplaced += d.unplaced.length;
      }
      // (c)
      const twice = convertText(r.text, { format });
      if (twice.changed) fail(`${rel}: converting twice differs from converting once`);
      // (d)
      const moved = r.documents.some((d) => d.moved > 0);
      for (const p of textShape(src, r.text, camelKey, moved)) fail(`${rel}: ${p}`);
      // (a), (b), (e)
      const before = parseDocs(src, format);
      const after = parseDocs(r.text, format);
      if (before.length !== after.length) {
        fail(`${rel}: ${before.length} documents -> ${after.length}`);
        continue;
      }
      const invalid = folder === 'conformance/invalid';
      before.forEach((oldDoc, i) => {
        const newDoc = after[i];
        s.documents++;
        const ca = collect(oldDoc, attributeNames);
        const cb = collect(newDoc, attributeNames);
        if (JSON.stringify(ca.leaves) !== JSON.stringify(cb.leaves)) fail(`${rel}: a value changed`);
        if (JSON.stringify(ca.dataKeys) !== JSON.stringify(cb.dataKeys)) fail(`${rel}: a data key changed (${ca.dataKeys.filter((k) => !cb.dataKeys.includes(k)).join(', ')})`);
        const t = documentType(oldDoc).type;
        const scenario = t === 'scenario';
        const vOld = scenario ? scenarioOld : validateOld;
        const vNew = scenario ? scenarioNew : validateNew;
        const oldErrors = errorsOf(vOld, oldDoc);
        const newErrors = errorsOf(vNew, newDoc);
        if (!invalid) {
          if (oldErrors.length) {
            s.baselineMismatch++;
            return;
          }
          s.valid++;
          if (newErrors.length) fail(`${rel}: valid before, refused after: ${newErrors.slice(0, 3).join('; ')}`);
          else s.stillValid++;
          return;
        }
        s.invalid++;
        const want = expected[path.basename(rel)];
        if (!want) return fail(`${rel}: no entry in expected.json`);
        const declared = `${want.keyword} at '${want.path}'`;
        if (!oldErrors.includes(declared)) {
          s.baselineMismatch++;
          log(`  note ${rel}: the old schemas do not report ${declared} under Ajv (${oldErrors.slice(0, 3).join('; ')})`);
          return;
        }
        const segs = want.path === '' ? [] : want.path.split('/').map((x) => (/^\d+$/.test(x) ? Number(x) : unescape(x)));
        const newPath = t ? convertPath(oldDoc, t, segs).join('/') : want.path;
        const wantNew = `${want.keyword} at '${newPath}'`;
        if (newErrors.includes(wantNew)) s.refusedAsDeclared++;
        else fail(`${rel}: not refused by ${wantNew} (got: ${newErrors.slice(0, 4).join('; ') || 'valid'})`);
      });
    }
    return { failures, stats, work };
  } finally {
    if (!keep) rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const k = args.indexOf('--keep');
  const keep = k >= 0 ? args.splice(k, 2)[1] : null;
  const folders = args.length ? args : DEFAULT_FOLDERS;
  const { failures, stats } = await prove({ folders, keep });
  console.log(JSON.stringify(stats, null, 2));
  if (failures.length) {
    console.error(`✗ ${failures.length} failure(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log('✓ format migration proof passed');
}
