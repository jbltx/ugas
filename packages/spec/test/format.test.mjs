// The camelCase format migration (@ugas/spec/format): the frozen map agrees with the
// converted schemas, the tricky conversions of old-format text give the expected text, and
// the repository is converted (scripts/prove-format-migration.mjs: the converter changes
// nothing in it).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { FORMAT_TYPES, camelKey, convertDocument, convertPath, convertSchemaText, convertText, documentType } from '../build/dist/format/index.js';
import * as root from '../build/dist/index.js';
import { DEFAULT_FOLDERS, checkMap, prove } from '../scripts/prove-format-migration.mjs';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(PKG, '..', '..');
// An old-format document, frozen from the repository as it was before the migration
// (conformance/valid/gc_snapshot_full.json at 274ef70e).
const OLD_SNAPSHOT = path.join(PKG, 'test', 'fixtures', 'old-format', 'gc_snapshot_full.json');
const url = (t) => `https://ugas.jbltx.com/v1/schemas/${t}.json`;

/** Convert, check idempotence and that object mode agrees with text mode. */
function convert(text, format = 'yaml') {
  const r = convertText(text, { format });
  assert.deepEqual(r.errors, []);
  const again = convertText(r.text, { format });
  assert.equal(again.text, r.text, 'converting twice equals converting once');
  assert.equal(again.changed, false);
  const opts = { version: format === 'json' ? '1.2' : '1.1' };
  const docs = text.split(/^---$/m).map((d) => parse(d, opts));
  const outs = r.text.split(/^---$/m).map((d) => parse(d, opts));
  docs.forEach((d, i) => {
    const t = documentType(d).type;
    if (t) assert.deepEqual(convertDocument(d, t).document, outs[i], 'object mode = text mode');
  });
  return r;
}

test('the map is frozen: generated from the old schemas, it agrees with the converted ones', () => {
  const { failures, checked } = checkMap({ camelKey });
  assert.deepEqual(failures, []);
  assert.ok(checked > 500, `${checked} renames checked`);
  // The generator refuses to overwrite the map from already converted schemas.
  assert.throws(() => execFileSync(process.execPath, [path.join(PKG, 'scripts', 'format-map.mjs'), '--check'], { stdio: 'pipe' }));
});

test('the exceptions of D1', () => {
  const want = {
    ActorID: 'actorId',
    InputID: 'inputId',
    OwnerActorID: 'ownerActorId',
    UICategory: 'uiCategory',
    bIsRebindable: 'isRebindable',
    InstigatorGC: 'instigatorGC',
    P0: 'p0',
    P1: 'p1',
    $schema: '$schema',
    DurationPolicy: 'durationPolicy',
  };
  for (const [from, to] of Object.entries(want)) assert.equal(camelKey(from), to);
  assert.equal(root.camelKey, camelKey, 'also exported from the package root');

  const controller = `$schema: ${url('gameplay_controller')}
Name: GC_X
OwnerActor: {ActorID: A1, ActorType: Player}
AttributeSets: [Base]
`;
  assert.match(convert(controller).text, /ownerActor: \{actorId: A1, actorType: Player\}/);
  const mapping = `$schema: ${url('input_mapping')}
ActionSet: OnFoot
Platform: PC
Bindings:
  - Action: Fire
    Inputs: [{DeviceInput: Mouse.Left}]
    bIsRebindable: true
`;
  const m = convert(mapping).text;
  assert.match(m, /^    isRebindable: true$/m);
  const snapshot = JSON.parse(readFileSync(OLD_SNAPSHOT, 'utf8'));
  const s = convertDocument(snapshot, 'gc_snapshot').document;
  assert.ok('ownerActorId' in s && !('OwnerActorID' in s));
  assert.ok(s.activeEffects.some((r) => 'instigatorGC' in r));
  const scene = `$schema: ${url('scene')}
Name: Arena
Placements: [{Controller: GC_X}]
Regions:
  - Name: Hall
    Shape: Capsule
    P0: [0, 0, 0]
    P1: [0, 2, 0]
    Radius: 1
    GrantedTags: [Zone.Hall]
`;
  assert.match(convert(scene).text, /    p0: \[0, 0, 0\]\n    p1: \[0, 2, 0\]/);
});

test('Clamping in block style, flow style, inline JSON and pretty JSON', () => {
  const yaml = `$schema: ${url('attribute_set')}
Name: Vitals
Attributes:
  - Name: Health
    DefaultBaseValue: 100
    Clamping:
      # never below zero
      Min: 0
      Max: MaxHealth # the cap
  - Name: Mana
    Clamping: {Min: 0, Max: 100}   # flow
  - Name: Rage
    Clamping: {Max: 1.0}
`;
  assert.equal(
    convert(yaml).text,
    `$schema: ${url('attribute_set')}
name: Vitals
attributes:
  - name: Health
    defaultBaseValue: 100
    # never below zero
    min: 0
    max: MaxHealth # the cap
  - name: Mana
    min: 0
    max: 100   # flow
  - name: Rage
    max: 1.0
`,
  );
  const inline = `{"id": "B00-x", "series": "B", "title": "t", "spec": ["5.2"],
 "world": {"attributes": [{"Name": "Health", "BaseValue": 100, "Clamping": {"Min": 0, "Max": "MaxHealth"}}]},
 "timeline": [], "duration": 1, "expect": []}
`;
  assert.match(convert(inline, 'json').text, /\{"name": "Health", "baseValue": 100, "min": 0, "max": "MaxHealth"\}/);
  const pretty = `{
  "$schema": "${url('attribute_set')}",
  "Name": "Vitals",
  "Attributes": [
    {
      "Name": "Health",
      "Clamping": {
        "Min": 0,
        "Max": 100
      },
      "Category": "Resource"
    }
  ]
}
`;
  assert.equal(
    convert(pretty, 'json').text,
    `{
  "$schema": "${url('attribute_set')}",
  "name": "Vitals",
  "attributes": [
    {
      "name": "Health",
      "min": 0,
      "max": 100,
      "category": "Resource"
    }
  ]
}
`,
  );
});

test('an ability Tags block with comments goes up one level, comments kept', () => {
  const src = `# label: a fireball
$schema: ${url('gameplay_ability')}
Name: GA_Fireball
Tags:   # the six lists
  # what it is
  AbilityTags: [Ability.Fire]

  # what stops it
  ActivationBlockedTags:
    - State.Stunned   # stunned
    - State.Silenced
Cost: GE_ManaCost
`;
  assert.equal(
    convert(src).text,
    `# label: a fireball
$schema: ${url('gameplay_ability')}
name: GA_Fireball
# the six lists
# what it is
abilityTags: [Ability.Fire]

# what stops it
activationBlockedTags:
  - State.Stunned   # stunned
  - State.Silenced
cost: GE_ManaCost
`,
  );
  // An invalid key inside the block goes up with it, is not renamed and is reported.
  const bad = convert(`$schema: ${url('gameplay_ability')}\nName: GA_X\nTags:\n  BlockedByTags: [A.B]\n`);
  assert.deepEqual(bad.documents[0].unplaced, ['/Tags/BlockedByTags']);
  assert.match(bad.text, /^BlockedByTags: \[A\.B\]$/m);
  assert.deepEqual(convertPath({ Name: 'GA_X', Tags: { AbilityTags: ['A'] } }, 'gameplay_ability', ['Tags', 'AbilityTags', 0]), ['abilityTags', 0]);
});

test('a controller configuration GrantedAbilities is abilities, in long and short form; effect and snapshot grants keep the name', () => {
  const src = `$schema: ${url('gameplay_controller')}
Name: GC_Hero
AttributeSets: [Vitals]
GrantedAbilities:
  - GA_Jump
  - AbilityClass: GA_Fireball
    Level: 2
    InputID: Fire
`;
  assert.equal(
    convert(src).text,
    `$schema: ${url('gameplay_controller')}
name: GC_Hero
attributeSets: [Vitals]
abilities:
  - GA_Jump
  - abilityClass: GA_Fireball
    level: 2
    inputId: Fire
`,
  );
  const effect = convert(`$schema: ${url('gameplay_effect')}
Name: GE_Haste
DurationPolicy: Infinite
GrantedAbilities: [{AbilityClass: GA_Dash, Level: 1}]
`).text;
  assert.match(effect, /^grantedAbilities: \[\{abilityClass: GA_Dash, level: 1\}\]$/m);
  const snap = convertDocument({ Version: 1, GrantedAbilities: [{ AbilityClass: 'GA_A', Level: 1, Handle: 3 }] }, 'gc_snapshot');
  assert.deepEqual(Object.keys(snap.document), ['version', 'grantedAbilities']);
});

test('nested magnitudes, SetByCaller keys and attribute names are converted as the schema says', () => {
  const src = `$schema: ${url('gameplay_effect')}
Name: GE_Hit
DurationPolicy: Instant
Modifiers:
  - Attribute: Health
    Operation: Add
    Magnitude:
      Type: AttributeBased
      BackingAttribute: AttackPower
      Coefficient: -1.5
      PreMultiplyAdditive: 0
  - Attribute: Health
    Operation: Add
    Magnitude: {Type: ScalableFloat, Value: 1.0, Curve: C_Damage}
  - Attribute: Health
    Operation: Add
    Magnitude: {Type: SetByCaller, DataTag: Data.Damage}
`;
  const out = convert(src).text;
  assert.match(out, /    magnitude:\n      type: AttributeBased\n      backingAttribute: AttackPower\n      coefficient: -1\.5\n      preMultiplyAdditive: 0/);
  assert.match(out, /magnitude: \{type: ScalableFloat, value: 1\.0, curve: C_Damage\}/);
  assert.match(out, /magnitude: \{type: SetByCaller, dataTag: Data\.Damage\}/);
  // Map keys are data: a snapshot's SetByCallerMagnitudes keys stay as written.
  const snapshot = JSON.parse(readFileSync(OLD_SNAPSHOT, 'utf8'));
  const before = snapshot.ActiveEffects.find((r) => r.SetByCallerMagnitudes).SetByCallerMagnitudes;
  const after = convertDocument(snapshot, 'gc_snapshot').document.activeEffects.find((r) => r.setByCallerMagnitudes).setByCallerMagnitudes;
  assert.deepEqual(after, before);
});

test('core task Params are renamed, extension and presentation task Params are not', () => {
  const ability = `$schema: ${url('gameplay_ability')}
Name: GA_Strike
Tasks:
  - Type: ApplyEffectToTarget
    Params: {EffectClass: GE_Hit, MaxRange: 3, RequireTags: [Team.Red]}
  - Type: WaitAny
    Params:
      Tasks:
        - Type: WaitDelay
          Params: {Duration: 1.0}
        - Type: WaitInputRelease
          Params: {InputID: Fire}
  - Type: SpawnProjectile
    Params: {ProjectileClass: BP_Ball, Speed: 10}
  - Type: Studio.CustomDash
    Params: {Distance: 4, EffectClass: GE_Dash}
`;
  const out = convert(ability).text;
  assert.match(out, /params: \{effectClass: GE_Hit, maxRange: 3, requireTags: \[Team\.Red\]\}/);
  assert.match(out, /    params:\n      tasks:\n        - type: WaitDelay\n          params: \{duration: 1\.0\}/);
  assert.match(out, /params: \{inputId: Fire\}/);
  assert.match(out, /params: \{ProjectileClass: BP_Ball, Speed: 10\}/);
  assert.match(out, /params: \{Distance: 4, EffectClass: GE_Dash\}/);
  // Scenario abilities: the format leaves Params open, the D1 rule still applies.
  const scenario = {
    id: 'E00-x',
    series: 'E',
    title: 't',
    spec: ['10.8'],
    world: {
      abilities: [
        {
          Name: 'GA_A',
          Tasks: [
            { Type: 'ApplyEffectToOwner', Params: { EffectClass: 'GE_X' } },
            { Type: 'Custom.Thing', Params: { EffectClass: 'GE_X' } },
          ],
        },
      ],
    },
    timeline: [],
    duration: 1,
    expect: [],
  };
  const tasks = convertDocument(scenario, 'scenario').document.world.abilities[0].tasks;
  assert.deepEqual(tasks, [
    { type: 'ApplyEffectToOwner', params: { effectClass: 'GE_X' } },
    { type: 'Custom.Thing', params: { EffectClass: 'GE_X' } },
  ]);
});

test('documents are typed by kind, else by $schema; kind decides and a disagreeing $schema is a note', () => {
  const src = `kind: GameplayEffect
Name: GE_A
DurationPolicy: Instant
---
$schema: ${url('curve')}
Name: C_A
Points: [{In: 1, Out: 2}]
---
kind: Curve
$schema: ${url('gameplay_effect')}
Name: C_B
Points: [{In: 1, Out: 2}]
---
Name: Untyped
`;
  const r = convert(src);
  assert.deepEqual(
    r.documents.map((d) => [d.type, d.by]),
    [
      ['gameplay_effect', 'kind'],
      ['curve', '$schema'],
      ['curve', 'kind'],
      [null, null],
    ],
  );
  assert.match(r.documents[2].note, /kind Curve decides/);
  assert.deepEqual([...FORMAT_TYPES].sort(), [...root.ENTITY_TYPES, 'scenario'].sort());
  assert.equal(
    r.text,
    `kind: GameplayEffect
name: GE_A
durationPolicy: Instant
---
$schema: ${url('curve')}
name: C_A
points: [{in: 1, out: 2}]
---
kind: Curve
$schema: ${url('gameplay_effect')}
name: C_B
points: [{in: 1, out: 2}]
---
Name: Untyped
`,
  );
});

test('JSON numbers keep their spelling', () => {
  const src = `{
  "$schema": "${url('curve')}",
  "Name": "C_Tiny",
  "Points": [{"In": 1.0, "Out": 1e-12}, {"In": 2.50, "Out": -0.0}]
}
`;
  assert.equal(
    convert(src, 'json').text,
    `{
  "$schema": "${url('curve')}",
  "name": "C_Tiny",
  "points": [{"in": 1.0, "out": 1e-12}, {"in": 2.50, "out": -0.0}]
}
`,
  );
});

test('the schema converter: names, required, moves, alias and root kind, idempotent', () => {
  const yaml = `# header
type: object
required:
  - Name
properties:
  $schema:
    type: string
  Name:
    type: string
  GrantedAbilities:
    type: array
  Tags:
    type: object
    additionalProperties: false
    properties:
      AbilityTags:
        type: array
      ActivationOwnedTags:
        type: array
    description: gone with its block
  Cost:
    type: string
dependencies:
  Cost: [Name]
`;
  const ability = convertSchemaText(yaml, { format: 'yaml', type: 'gameplay_ability' });
  assert.equal(
    ability.text,
    `# header
type: object
required:
  - name
properties:
  $schema:
    type: string
  kind:
    const: GameplayAbility
    description: Type of this document (GameplayAbility); optional when $schema names it, and decides when both are present
  name:
    type: string
  grantedAbilities:
    type: array
  abilityTags:
    type: array
  activationOwnedTags:
    type: array
  cost:
    type: string
dependencies:
  cost: [name]
`,
  );
  assert.equal(convertSchemaText(ability.text, { format: 'yaml', type: 'gameplay_ability' }).text, ability.text);
  const controller = convertSchemaText(yaml.replace(/  Tags:[\s\S]*?gone with its block\n/, ''), { format: 'yaml', type: 'gameplay_controller' });
  assert.match(controller.text, /^  abilities:$/m);
  assert.match(controller.text, /const: GameplayController/);
});

test('the repository is converted: the converter changes no schema and no data file', async () => {
  const { failures, stats } = await prove();
  assert.deepEqual(failures, []);
  for (const folder of DEFAULT_FOLDERS) assert.ok(stats[folder].files > 0, `${folder} has files`);
  assert.equal(stats.schemaFiles, 27);
});

test('the old-format snapshot converts to a document the converted repository would hold', () => {
  const old = JSON.parse(readFileSync(OLD_SNAPSHOT, 'utf8'));
  const now = JSON.parse(readFileSync(path.join(REPO, 'conformance/valid/gc_snapshot_full.json'), 'utf8'));
  assert.deepEqual(convertDocument(old, 'gc_snapshot').document, now);
});

test('a scenario step loads or advances an inline GCSnapshot or WorldSave, which is converted', () => {
  const scenario = {
    id: 'X01', series: 'X', timeline: [
      { at: 1, load: { Version: 1, OwnerActorID: 'c', ActiveEffects: [{ Handle: 1, EffectClass: 'GE_A' }] } },
      { at: 2, advance: { Version: 1, Time: 3, Instances: [{ InstanceId: 'a', Controller: 'C', Snapshot: { Version: 1 } }] } },
      { at: 3, advance: 'saved' },
    ],
  };
  const { document, unplaced } = convertDocument(scenario, 'scenario');
  assert.deepEqual(unplaced, []);
  assert.deepEqual(document.timeline[0].load, { version: 1, ownerActorId: 'c', activeEffects: [{ handle: 1, effectClass: 'GE_A' }] });
  assert.deepEqual(document.timeline[1].advance, { version: 1, time: 3, instances: [{ instanceId: 'a', controller: 'C', snapshot: { version: 1 } }] });
  assert.equal(document.timeline[2].advance, 'saved');
  assert.deepEqual(convertDocument(document, 'scenario').changes, 0);
});

test('short kind values type a document; a $schema that is not the canonical URL of the kind is a note', () => {
  assert.deepEqual(
    ['Effect', 'Ability', 'Controller'].map((kind) => documentType({ kind }).type),
    ['gameplay_effect', 'gameplay_ability', 'gameplay_controller'],
  );
  assert.equal(documentType({ kind: 'Cue' }).type, null);
  assert.equal(documentType({ kind: 'Effect', $schema: url('gameplay_effect') }).note, undefined);
  assert.equal(documentType({ kind: 'GameplayEffect', $schema: 'https://ugas.jbltx.com/v9/schemas/gameplay_effect.json' }).note, undefined);
  assert.match(documentType({ kind: 'GameplayEffect', $schema: 'https://example.com/gameplay_effect.json' }).note, /not the canonical URL of kind GameplayEffect/);
  assert.match(documentType({ kind: 'GameplayEffect', $schema: url('curve') }).note, /kind GameplayEffect decides/);
});

test('a key written in both spellings keeps the camelCase value and is reported', () => {
  const r = convertDocument({ Name: 'GE', DurationPolicy: 'Instant', durationPolicy: 'HasDuration', duration: 1 }, 'gameplay_effect');
  assert.deepEqual(r.document, { name: 'GE', durationPolicy: 'HasDuration', duration: 1 });
  assert.deepEqual(r.conflicts, ['/DurationPolicy -> durationPolicy']);
  const t = convertText('Name: GE\nDurationPolicy: Instant # old\ndurationPolicy: HasDuration\nduration: 1\n', { type: 'gameplay_effect' });
  assert.equal(t.text, 'name: GE\ndurationPolicy: HasDuration\nduration: 1\n');
  assert.deepEqual(t.documents[0].conflicts, ['/DurationPolicy -> durationPolicy']);
  const flow = convertText('{Name: GE, DurationPolicy: Instant, durationPolicy: Infinite}\n', { type: 'gameplay_effect' });
  assert.equal(flow.text, '{name: GE, durationPolicy: Infinite}\n');
});
