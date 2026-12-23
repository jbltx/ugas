#!/usr/bin/env node
// Generate packages/spec/src/format/map.json, the old-to-new key map of the camelCase format
// migration, from the PascalCase schemas (schemas/*.json and the scenario format of
// conformance/core). Never edit map.json by hand: run this script.
//
// The map holds, per type and per place (a JSON pointer into the old schema):
//   - every declared property, its new name and the schema of its value (`nodes`);
//   - the same renames as a flat list for readers (`renames`, only names that change);
//   - the moves (`moves`): an attribute's `Clamping` and an ability's `Tags` block, whose
//     entries go up one level;
//   - the core task `Params` rule (`coreTaskParams`): the keys of each core task type.
//
// Rules (design D1, D3, D4): a property name loses its capital first letter, with the
// `exceptions` below; a controller configuration's `GrantedAbilities` is `abilities`; each
// entity type takes an optional root `kind`; an ability takes `effects`, unchanged; the keys of
// ADDED below are taken unchanged too.
//
// The map is frozen since the migration: the script refuses converted schemas.
//
// Usage: node scripts/format-map.mjs            write the map
//        node scripts/format-map.mjs --check    exit 1 when the checked-in map is stale
//        node scripts/format-map.mjs --root DIR read the schemas of another checkout

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MAP_PATH = path.join(PKG, 'src', 'format', 'map.json');

export const EXCEPTIONS = {
  ActorID: 'actorId',
  InputID: 'inputId',
  OwnerActorID: 'ownerActorId',
  UICategory: 'uiCategory',
  bIsRebindable: 'isRebindable',
  InstigatorGC: 'instigatorGC',
  P0: 'p0',
  P1: 'p1',
};

export const KINDS = {
  attribute_set: 'AttributeSet',
  curve: 'Curve',
  gameplay_ability: 'GameplayAbility',
  gameplay_controller: 'GameplayController',
  gameplay_effect: 'GameplayEffect',
  gameplay_tag: 'TagRegistry',
  gc_snapshot: 'GCSnapshot',
  input_action: 'InputAction',
  input_action_set: 'InputActionSet',
  input_mapping: 'InputMapping',
  input_modifier: 'InputModifier',
  scene: 'Scene',
  world_save: 'WorldSave',
};

/**
 * Keys of short forms added after the migration, per place of the old schema. They are camelCase
 * already: declared so the converter places them and renames nothing in them. A registry's name and
 * description, a root description, a duration group's policy and seconds, a period's seconds, a
 * root id (another spelling of name), an attribute's default, base and initial, a controller
 * attribute set entry's set (another spelling of name) and initial, a tag entry's name (another
 * spelling of tag), a modifier's op (another spelling of operation), a saved effect record's
 * customMagnitudes, an ability's target.
 */
const ADDED = {
  'gameplay_tag#': ['name', 'description', 'id'],
  'attribute_set#': ['description', 'id'],
  'attribute_set#/$defs/Attribute': ['default', 'base', 'initial'],
  'gameplay_controller#/properties/AttributeSets/items': ['set', 'initial'],
  'gameplay_tag#/properties/Tags/items': ['name'],
  'gameplay_effect#': ['description', 'id'],
  'gameplay_ability#': ['description', 'id', 'target'],
  'gameplay_controller#': ['description', 'id'],
  'curve#': ['id'],
  'scene#': ['id'],
  'input_action#': ['id'],
  'input_action_set#': ['id'],
  'input_modifier#': ['id'],
  'scenario#/definitions/effect': ['id'],
  'gameplay_effect#/$defs/Modifier': ['op'],
  'scenario#/definitions/effect/properties/Modifiers/items': ['op'],
  'gameplay_effect#/properties/Duration': ['policy', 'seconds'],
  'gameplay_effect#/properties/Period': ['seconds'],
  'scenario#/definitions/effect/properties/Duration': ['policy', 'seconds'],
  'scenario#/definitions/effect/properties/Period': ['seconds'],
  'gc_snapshot#/$defs/ActiveEffectRecord': ['customMagnitudes'],
  'world_save#/$defs/ActiveEffectRecord': ['customMagnitudes'],
};

/** Schema bodies that repeat another type's root take its kind too (a snapshot in a world save). */
const KIND_COPIES = { 'world_save#/$defs/GCSnapshot': 'GCSnapshot' };

/** The scenario format of conformance/core (also used by conformance/engine). */
export const SCENARIO = { type: 'scenario', source: 'conformance/core/format.schema.json' };

export function camel(name) {
  if (name === '$schema') return name;
  if (Object.hasOwn(EXCEPTIONS, name)) return EXCEPTIONS[name];
  return name.charAt(0).toLowerCase() + name.slice(1);
}

const esc = (k) => k.replaceAll('~', '~0').replaceAll('/', '~1');

/** The D3 move a property is, if any: its entries go up into the parent object. */
function moveOf(name, sub) {
  const props = sub && typeof sub === 'object' ? sub.properties : undefined;
  if (!props) return null;
  if (name === 'Clamping' && 'Min' in props && 'Max' in props) return 'Clamping';
  if (name === 'Tags' && 'AbilityTags' in props) return 'Tags';
  return null;
}

const KEEP = ['type', 'const', 'enum', 'required', 'pattern'];

function buildType(type, schema, nodes, renames, moves) {
  const base = `${type}#`;
  const resolveRef = (ref) => {
    if (!ref.startsWith('#/')) throw new Error(`${type}: external $ref ${ref} is not supported`);
    return `${base}${ref.slice(1)}`;
  };
  const visit = (sub, ptr) => {
    const id = `${base}${ptr}`;
    if (typeof sub === 'boolean') {
      nodes[id] = sub ? {} : { never: true };
      return id;
    }
    if (!sub || typeof sub !== 'object') throw new Error(`${id}: not a schema`);
    const node = {};
    for (const k of KEEP) if (k in sub) node[k] = sub[k];
    if (sub.$ref) node.ref = resolveRef(sub.$ref);
    if (sub.properties) {
      node.properties = {};
      for (const [name, value] of Object.entries(sub.properties)) {
        const child = visit(value, `${ptr}/properties/${esc(name)}`);
        const move = moveOf(name, value);
        if (move) {
          node.properties[name] = { to: null, node: child, move };
          const inner = {};
          for (const [k, v] of Object.entries(value.properties)) {
            const to = camel(k);
            inner[k] = to;
            node.properties[to] = { to, node: `${child}/properties/${esc(k)}`, movedFrom: name };
          }
          moves.push({ place: `${id}`, key: name, keys: inner });
          continue;
        }
        let to = camel(name);
        if (type === 'gameplay_controller' && ptr === '' && name === 'GrantedAbilities') to = 'abilities';
        node.properties[name] = { to, node: child };
        if (to !== name) renames.push([`${id}/properties`, name, to]);
      }
    }
    const kind = ptr === '' ? KINDS[type] : KIND_COPIES[`${type}#${ptr}`];
    if (kind) {
      node.properties ??= {};
      if (node.properties.kind) throw new Error(`${type}: already declares a root kind`);
      node.properties.kind = { to: 'kind', node: null, const: kind };
    }
    // An ability's `effects` list (a short form of its tasks, added after the migration) is
    // a camelCase key already: declared so the converter places it and renames nothing in it.
    if ((type === 'gameplay_ability' && ptr === '') || (type === SCENARIO.type && ptr === '/definitions/ability')) {
      node.properties ??= {};
      node.properties.effects = { to: 'effects', node: null };
    }
    for (const key of ADDED[id] ?? []) {
      node.properties ??= {};
      node.properties[key] = { to: key, node: null };
    }
    if (sub.patternProperties) {
      node.patternProperties = {};
      for (const [re, value] of Object.entries(sub.patternProperties)) {
        node.patternProperties[re] = visit(value, `${ptr}/patternProperties/${esc(re)}`);
      }
    }
    if ('additionalProperties' in sub) {
      const ap = sub.additionalProperties;
      node.additionalProperties = typeof ap === 'boolean' ? ap : visit(ap, `${ptr}/additionalProperties`);
    }
    if (sub.items !== undefined) {
      node.items = Array.isArray(sub.items)
        ? sub.items.map((s, i) => visit(s, `${ptr}/items/${i}`))
        : visit(sub.items, `${ptr}/items`);
    }
    if (sub.additionalItems && typeof sub.additionalItems === 'object') {
      node.additionalItems = visit(sub.additionalItems, `${ptr}/additionalItems`);
    }
    for (const k of ['allOf', 'anyOf', 'oneOf']) {
      if (sub[k]) node[k] = sub[k].map((s, i) => visit(s, `${ptr}/${k}/${i}`));
    }
    for (const k of ['not', 'if', 'then', 'else']) {
      if (sub[k] !== undefined) node[k] = visit(sub[k], `${ptr}/${k}`);
    }
    for (const k of ['$defs', 'definitions']) {
      if (sub[k]) for (const [name, value] of Object.entries(sub[k])) visit(value, `${ptr}/${k}/${esc(name)}`);
    }
    if (/^\/(\$defs\/Task|definitions\/task)$/.test(ptr)) node.task = true;
    nodes[id] = node;
    return id;
  };
  visit(schema, '');
}

function coreTaskParams(ability) {
  const out = {};
  for (const branch of ability.$defs.Task.allOf ?? []) {
    const type = branch?.if?.properties?.Type?.const;
    const params = branch?.then?.properties?.Params?.properties;
    if (typeof type !== 'string' || !params) continue;
    out[type] = Object.fromEntries(Object.keys(params).map((k) => [k, camel(k)]));
  }
  return out;
}

export function generate(root) {
  const nodes = {};
  const renames = [];
  const moves = [];
  const types = {};
  for (const type of Object.keys(KINDS)) {
    const source = `schemas/${type}.json`;
    const schema = JSON.parse(readFileSync(path.join(root, source), 'utf8'));
    if (schema.properties?.kind) throw new Error(`${source} already has a root kind: these are not the old schemas`);
    buildType(type, schema, nodes, renames, moves);
    types[type] = { source, kind: KINDS[type], root: `${type}#` };
  }
  const scenario = JSON.parse(readFileSync(path.join(root, SCENARIO.source), 'utf8'));
  buildType(SCENARIO.type, scenario, nodes, renames, moves);
  types[SCENARIO.type] = { source: SCENARIO.source, kind: null, root: `${SCENARIO.type}#` };
  const ability = JSON.parse(readFileSync(path.join(root, 'schemas/gameplay_ability.json'), 'utf8'));
  // Fail on a name that two old properties of one place would share once renamed.
  for (const [id, node] of Object.entries(nodes)) {
    const seen = new Map();
    for (const [name, entry] of Object.entries(node.properties ?? {})) {
      if (!entry.to) continue;
      if (seen.has(entry.to) && seen.get(entry.to) !== name) {
        throw new Error(`${id}: ${seen.get(entry.to)} and ${name} both become ${entry.to}`);
      }
      seen.set(entry.to, name);
    }
  }
  return {
    description:
      'Old (PascalCase) to new (camelCase) property names of every UGAS document type. Generated by packages/spec/scripts/format-map.mjs from the PascalCase schemas; do not edit.',
    exceptions: EXCEPTIONS,
    kinds: KINDS,
    types,
    coreTaskParams: coreTaskParams(ability),
    moves,
    renames,
    nodes,
  };
}

/** One node per line, so a regenerated map diffs by place. */
export function serialize(map) {
  const head = { ...map };
  delete head.renames;
  delete head.nodes;
  delete head.moves;
  const lines = ['{'];
  for (const [k, v] of Object.entries(head)) lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v, null, 2).replaceAll('\n', '\n  ')},`);
  lines.push(`  "moves": [\n${map.moves.map((m) => `    ${JSON.stringify(m)}`).join(',\n')}\n  ],`);
  lines.push(`  "renames": [\n${map.renames.map((r) => `    ${JSON.stringify(r)}`).join(',\n')}\n  ],`);
  const entries = Object.entries(map.nodes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  lines.push(`  "nodes": {\n${entries.map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n  }`);
  lines.push('}');
  return `${lines.join('\n')}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const rootIdx = args.indexOf('--root');
  const root = rootIdx >= 0 ? path.resolve(args[rootIdx + 1]) : path.resolve(PKG, '..', '..');
  // The map is frozen: it is generated from the old (PascalCase) schemas only. Schemas that
  // already declare a root kind are converted ones, and a map made from them is wrong.
  const effect = JSON.parse(readFileSync(path.join(root, 'schemas', 'gameplay_effect.json'), 'utf8'));
  if (effect.properties?.kind) {
    console.error(`${root}/schemas are already in the camelCase format; the map is generated from the old schemas (--root an old checkout, e.g. a worktree of 274ef70e)`);
    process.exit(2);
  }
  const text = serialize(generate(root));
  if (args.includes('--check')) {
    const current = existsSync(MAP_PATH) ? readFileSync(MAP_PATH, 'utf8') : '';
    if (current !== text) {
      console.error(`${path.relative(process.cwd(), MAP_PATH)} is not what scripts/format-map.mjs generates: run it.`);
      process.exit(1);
    }
    console.log('format map is up to date');
  } else {
    writeFileSync(MAP_PATH, text);
    console.log(`wrote ${path.relative(process.cwd(), MAP_PATH)}`);
  }
}
