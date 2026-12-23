// The built package (packages/spec/build): exports, version, schema ids and the file listing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import * as ugas from '../build/dist/index.js';

const BUILD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'build');
const ROOT = path.resolve(BUILD, '..', '..', '..');
const pkg = JSON.parse(readFileSync(path.join(BUILD, 'package.json'), 'utf8'));

test('VERSION is the repo version and the npm version', () => {
  const root = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  assert.equal(ugas.VERSION, process.env.UGAS_VERSION?.replace(/^v/, '') || root);
  assert.equal(pkg.version, ugas.VERSION);
  assert.equal(ugas.manifest.version, ugas.VERSION);
});

test('SCHEMA_IDS match each schema $id and the bundle covers every type', () => {
  assert.ok(ugas.ENTITY_TYPES.length >= 11);
  assert.ok(!ugas.ENTITY_TYPES.includes('attribute'), 'an attribute is a member of an attribute set, not an entity type');
  for (const type of ugas.ENTITY_TYPES) {
    const id = `https://ugas.jbltx.com/v${ugas.VERSION}/schemas/${type}.json`;
    assert.equal(ugas.SCHEMA_IDS[type], id);
    assert.equal(ugas.schemaId(type), id);
    assert.equal(ugas.schemas[type].$id, id);
    assert.ok(ugas.bundle.$defs[type], `bundle has no $defs.${type}`);
  }
});

test('no unresolved version placeholder ships', () => {
  for (const r of ugas.files()) {
    if (/\.(json|ya?ml|md|adoc)$/.test(r.path)) {
      assert.ok(!readFileSync(path.join(BUILD, r.path), 'utf8').includes('%%UGAS_VERSION%%'), r.path);
    }
  }
});

test('files() lists every packaged file with a matching sha256', () => {
  const all = ugas.files();
  assert.equal(all.length, ugas.manifest.resources.length);
  for (const r of all) {
    assert.ok(!r.path.startsWith('v'), r.path);
    const buf = readFileSync(ugas.fileUrl(r.path));
    assert.equal(createHash('sha256').update(buf).digest('hex'), r.sha256, r.path);
  }
  const bundles = ugas.files({ kind: 'schema-bundle' });
  assert.deepEqual(bundles.map((r) => r.path), ['schemas/bundle.json']);
  assert.ok(ugas.files({ kind: ['spec-section'] }).length >= 20);
});

test('genres() lists every pack with package-relative paths that exist', () => {
  const packs = ugas.genres();
  const index = JSON.parse(readFileSync(path.join(BUILD, 'genres', 'index.json'), 'utf8'));
  assert.deepEqual(packs.map((p) => p.id), index.packs.map((p) => p.id));
  assert.ok(packs.length >= 10);
  for (const pack of packs) {
    assert.match(pack.specPath, /^genres\//);
    assert.ok(existsSync(ugas.fileUrl(pack.specPath)), pack.specPath);
    assert.ok(pack.entities.length > 0, `${pack.id} has no entities`);
    for (const entity of pack.entities) {
      assert.match(entity.path, /^genres\//);
      assert.ok(existsSync(ugas.fileUrl(entity.path)), entity.path);
    }
  }
});

test('typesVersions mirrors the typed exports for node10 resolution', () => {
  const typed = Object.entries(pkg.exports).filter(([key, t]) => key !== '.' && typeof t === 'object' && t.types);
  assert.ok(typed.length >= 2);
  assert.deepEqual(
    pkg.typesVersions,
    { '*': Object.fromEntries(typed.map(([key, t]) => [key.slice(2), [t.types]])) },
  );
  assert.equal(pkg.types, pkg.exports['.'].types);
});

test('every exports subpath target exists', () => {
  for (const [subpath, target] of Object.entries(pkg.exports)) {
    const targets = typeof target === 'string' ? [target] : Object.values(target);
    for (const t of targets) {
      if (t.includes('*')) assert.ok(existsSync(path.join(BUILD, path.dirname(t))), subpath);
      else assert.ok(existsSync(path.join(BUILD, t)), `${subpath} -> ${t}`);
    }
  }
});

test('the published package.json has no dev-only fields', () => {
  assert.equal(pkg.scripts, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.private, undefined);
  assert.deepEqual(pkg.publishConfig, { access: 'public', provenance: true });
});

test('the task classes are those of the schema and of §10.7', () => {
  // Every task Type the ability schema gives Params rules for is a core task.
  const consts = new Set();
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const type = node.if?.properties?.type?.const;
    if (typeof type === 'string') consts.add(type);
    Object.values(node).forEach(walk);
  };
  walk(ugas.schemas.gameplay_ability);
  assert.deepEqual([...ugas.CORE_TASK_TYPES].sort(), [...consts].sort());
  // The presentation list is the row of the §10.7 table.
  const chapter = readFileSync(path.join(ROOT, 'spec/part-3-asynchronous-execution/10-ability-tasks.adoc'), 'utf8');
  const row = chapter.split('| Presentation')[1].split('\n')[1];
  const listed = [...row.matchAll(/`([A-Za-z]+)`/g)].map((m) => m[1]);
  assert.deepEqual([...ugas.PRESENTATION_TASK_TYPES], listed);
  assert.equal(ugas.taskClass('WaitDelay'), 'core');
  assert.equal(ugas.taskClass('SpawnProjectile'), 'presentation');
  assert.equal(ugas.taskClass('ApplyEffectToSelf'), 'extension');
});

test('the authoring skills ship with their scripts and no caches', () => {
  assert.deepEqual(ugas.SKILLS.map((s) => s.name), ['gameplay-creator-assistant', 'ugas-schema-author']);
  for (const skill of ugas.SKILLS) {
    assert.equal(skill.path, `skills/${skill.name}`);
    const dir = path.join(BUILD, skill.path);
    assert.ok(existsSync(path.join(dir, 'SKILL.md')), `${skill.name}/SKILL.md`);
    for (const script of ['validate_dir.py', 'check_references.py']) {
      assert.ok(existsSync(path.join(dir, 'scripts', script)), `${skill.name}/scripts/${script}`);
    }
    for (const left of ['evals', 'tests']) assert.ok(!existsSync(path.join(dir, left)), `${skill.name}/${left} ships`);
  }
  assert.ok(existsSync(path.join(BUILD, 'skills/ugas-schema-author/references/schemas.md')));
  assert.ok(!existsSync(path.join(BUILD, 'skills/ugas-harness')), 'ugas-harness ships');
  const all = readdirSync(path.join(BUILD, 'skills'), { recursive: true });
  assert.deepEqual(all.filter((f) => /__pycache__|\.py[co]$|\.DS_Store$/.test(f)), []);
});

test('a skill run from the package finds the bundle beside it', () => {
  // Exit 1 (a failing fixture) still reports where the bundle came from; exit 2 would not.
  let out;
  try {
    out = execFileSync(
      process.env.PYTHON || 'python3',
      // -B: write no __pycache__ into the build, which is what gets packed.
      ['-B', path.join(BUILD, 'skills/gameplay-creator-assistant/scripts/validate_dir.py'), path.join(BUILD, 'conformance/valid'), '--json'],
      { cwd: tmpdir(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch (err) {
    assert.equal(err.status, 1, err.stderr);
    out = err.stdout;
  }
  assert.equal(JSON.parse(out).bundle, path.join(realpathSync(BUILD), 'schemas', 'bundle.json'));
});

test('a numbered list keeps the start the source gives (§14.4 load steps from 0)', () => {
  const md = readFileSync(path.join(BUILD, 'sections', '14-state-persistence.md'), 'utf8');
  assert.match(md, /^0\.\s+\*\*Check\.\*\*/m, 'the §14.4 load steps must start at step 0, as the text cites them');
  assert.match(md, /^1\.\s+\*\*Restore Attribute Base Values\.\*\*/m);
});

test('a list attribute requires name in the types; a mapping value has none (§6.5)', () => {
  const dts = readFileSync(path.join(BUILD, 'dist', 'generated', 'types', 'attribute_set.d.ts'), 'utf8');
  const body = (name) => dts.match(new RegExp(`export type ${name} = \\{([\\s\\S]*?)\\n\\};`))[1];
  assert.match(body('Attribute'), /^\s{4}name: string;$/m);
  assert.doesNotMatch(body('AttributeEntry'), /^\s{4}name\??:/m);
  assert.match(dts, /attributes: Attribute\[\] \| \{\s*\/\*\*[\s\S]*?\*\/\s*\[k: string\]: AttributeEntry;/);
});

test('a mapping value of an attribute set has the properties of an attribute but name', () => {
  const { $defs } = ugas.schemas.attribute_set;
  const { name, ...rest } = $defs.Attribute.properties;
  assert.ok(name);
  assert.deepEqual($defs.AttributeEntry.properties, rest);
  assert.deepEqual($defs.AttributeEntry.allOf, $defs.Attribute.allOf);
  assert.equal($defs.AttributeEntry.additionalProperties, false);
});
