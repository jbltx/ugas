#!/usr/bin/env node
// Prove that the repository is in the camelCase format the converter writes, and that the
// frozen map agrees with the converted schemas.
//
// The migration is done: map.json stays as it was generated from the old (PascalCase)
// schemas, the record of the migration. This script checks, without changing anything:
//   (a) the map: every renamed property of map.json exists, under its new name, at the
//       converted place of the current schema (a moved block's entries one level up, a
//       controller configuration's GrantedAbilities as abilities), and every new name is
//       the D1 rename of the old one or the one D3 alias;
//   (b) the schemas: converting the converted schemas (the 13 JSON/YAML pairs and the
//       scenario format of conformance/core) changes nothing;
//   (c) the data: converting every data file of the given folders changes nothing, every
//       document is typed or is a file the converter does not read (pack metadata, a
//       manifest, an eval task), and no key is left unplaced outside conformance/invalid,
//       whose fixtures write unknown keys on purpose (and, named bundle_* and old_format_*,
//       untypable documents and the old spelling on purpose).
//
// Needs `npm run build` first.
//
// Usage: node scripts/prove-format-migration.mjs [FOLDER...]
//        (default folders: schemas/examples genres conformance/valid conformance/invalid
//         conformance/core conformance/engine evals)

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(PKG, '..', '..');
export const DEFAULT_FOLDERS = [
  'schemas/examples',
  'genres',
  'conformance/valid',
  'conformance/invalid',
  'conformance/core',
  'conformance/engine',
  'evals',
];
/** Folders whose fixtures write keys no schema declares, on purpose. */
const UNPLACED_ALLOWED = ['conformance/invalid'];
/** Data files that are not UGAS documents: the converter reads them and types none. */
const NOT_DOCUMENTS = /(^|\/)(pack\.yaml|manifest\.json|expected\.json|task\.json)$/;
/** Invalid fixtures that test the dispatch itself: no kind and no $schema, or an unknown one. */
const UNTYPED_ON_PURPOSE = /^conformance\/invalid\/bundle_[^/]+$/;
/** Invalid fixtures that write the old format on purpose, so a runtime that still reads it fails. */
const OLD_FORMAT_ON_PURPOSE = /^conformance\/invalid\/old_format_[^/]+$/;

const MAP = JSON.parse(readFileSync(path.join(PKG, 'src', 'format', 'map.json'), 'utf8'));
const lib = () => import(path.join(PKG, 'build', 'dist', 'format', 'index.js'));

function walk(dir) {
  return readdirSync(dir)
    .sort()
    .flatMap((n) => {
      if (n.startsWith('.') || n === 'node_modules') return [];
      const p = path.join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
}

const isData = (f) => /\.(ya?ml|json)$/i.test(f) && !/\.schema\.json$/i.test(f);
const fmt = (f) => (/\.json$/i.test(f) ? 'json' : 'yaml');
const unescape = (s) => s.replaceAll('~1', '/').replaceAll('~0', '~');

// ---------------------------------------------------------------------------------------
// (a) the map on the converted schemas.

/** The renamed name of a property at an old place, as the map records it. */
function renameTable() {
  const t = new Map();
  for (const [place, from, to] of MAP.renames) t.set(`${place}\u0000${from}`, to);
  return t;
}

/**
 * The converted pointer of an old place (`type#/properties/Tags/properties`): property
 * names take their new names, and a moved block's `<key>/properties` is dropped, so its
 * entries are read on the object that held the block.
 */
function convertPlace(place, renames, moved) {
  const [type, pointer] = place.split('#');
  const segs = pointer.split('/').slice(1).map(unescape);
  const out = [];
  let old = `${type}#`;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg === 'properties' && i + 1 < segs.length) {
      const name = segs[i + 1];
      const here = `${old}/properties`;
      if (moved.has(`${old}\u0000${name}`) && segs[i + 2] === 'properties') {
        // The block is gone: its own `properties` is read as the one that held it.
        old = `${here}/${name}`;
        i += 1;
        continue;
      }
      out.push('properties', renames.get(`${here}\u0000${name}`) ?? name);
      old = `${here}/${name}`;
      i += 1;
      continue;
    }
    out.push(seg);
    old = `${old}/${seg}`;
  }
  return { type, segs: out };
}

function resolve(schema, segs) {
  let node = schema;
  for (const s of segs) {
    if (node === undefined || node === null) return undefined;
    node = Array.isArray(node) ? node[Number(s)] : node[s];
  }
  return node;
}

export function checkMap({ camelKey }) {
  const failures = [];
  const renames = renameTable();
  const moved = new Set(MAP.moves.map((m) => `${m.place}\u0000${m.key}`));
  const schemas = {};
  for (const [type, { source }] of Object.entries(MAP.types)) {
    schemas[type] = JSON.parse(readFileSync(path.join(ROOT, source), 'utf8'));
  }
  let checked = 0;
  for (const [place, from, to] of MAP.renames) {
    if (to !== camelKey(from) && !(from === 'GrantedAbilities' && to === 'abilities' && place === 'gameplay_controller#/properties')) {
      failures.push(`${place}: ${from} -> ${to} is neither the D1 rename nor the D3 alias`);
    }
    const { type, segs } = convertPlace(place, renames, moved);
    const props = resolve(schemas[type], segs);
    if (!props || typeof props !== 'object' || !Object.hasOwn(props, to)) {
      failures.push(`${place}: ${to} is not a property of ${type}#/${segs.join('/')} in the converted schema`);
    }
    checked++;
  }
  for (const m of MAP.moves) {
    const { type, segs } = convertPlace(m.place, renames, moved);
    const props = resolve(schemas[type], [...segs, 'properties']);
    if (props && Object.hasOwn(props, camelKey(m.key))) failures.push(`${m.place}: the moved block ${m.key} is still declared`);
    for (const to of Object.values(m.keys)) {
      if (!props || !Object.hasOwn(props, to)) failures.push(`${m.place}: moved ${to} is not a property of ${type}#/${[...segs, 'properties'].join('/')}`);
    }
  }
  return { failures, checked };
}

// ---------------------------------------------------------------------------------------
// (b) the converted schemas are a fixed point.

export function checkSchemas({ convertSchemaText }) {
  const failures = [];
  const files = [
    ...readdirSync(path.join(ROOT, 'schemas'))
      .filter((n) => /\.(json|yaml)$/.test(n))
      .map((n) => [`schemas/${n}`, n.replace(/\.(json|yaml)$/, '')]),
    ['conformance/core/format.schema.json', 'scenario'],
  ];
  for (const [rel, type] of files) {
    const text = readFileSync(path.join(ROOT, rel), 'utf8');
    const r = convertSchemaText(text, { format: fmt(rel), type });
    if (r.text !== text) failures.push(`${rel}: converting the converted schema changes it`);
  }
  return { failures, files: files.length };
}

// ---------------------------------------------------------------------------------------
// (c) the converted data is a fixed point.

export function checkData({ convertText }, folders = DEFAULT_FOLDERS) {
  const failures = [];
  const stats = {};
  for (const folder of folders) {
    const s = (stats[folder] = { files: 0, documents: 0, untyped: 0, unplaced: 0 });
    for (const file of walk(path.join(ROOT, folder)).filter(isData)) {
      const rel = path.relative(ROOT, file);
      const r = convertText(readFileSync(file, 'utf8'), { format: fmt(rel) });
      s.files++;
      if (r.errors.length) failures.push(`${rel}: ${r.errors.join('; ')}`);
      if (r.changed && !OLD_FORMAT_ON_PURPOSE.test(rel)) failures.push(`${rel}: the converter would change it (not in the camelCase format)`);
      for (const d of r.documents) {
        s.documents++;
        if (!d.type) {
          s.untyped++;
          if (!NOT_DOCUMENTS.test(rel) && !UNTYPED_ON_PURPOSE.test(rel)) failures.push(`${rel}: a document with no kind, $schema or scenario shape`);
        }
        s.unplaced += d.unplaced.length;
        if (d.unplaced.length && !UNPLACED_ALLOWED.includes(folder)) {
          failures.push(`${rel}: keys no schema place declares: ${d.unplaced.join(', ')}`);
        }
      }
    }
  }
  return { failures, stats };
}

export async function prove({ folders = DEFAULT_FOLDERS } = {}) {
  const f = await lib();
  const map = checkMap(f);
  const schemas = checkSchemas(f);
  const data = checkData(f, folders);
  return {
    failures: [...map.failures, ...schemas.failures, ...data.failures],
    stats: { mapRenames: map.checked, schemaFiles: schemas.files, ...data.stats },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const { failures, stats } = await prove({ folders: args.length ? args : DEFAULT_FOLDERS });
  console.log(JSON.stringify(stats, null, 2));
  if (failures.length) {
    console.error(`✗ ${failures.length} failure(s):`);
    for (const x of failures) console.error(`  - ${x}`);
    process.exit(1);
  }
  console.log('✓ the repository is in the camelCase format and the map agrees with its schemas');
}
