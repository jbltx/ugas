// The cases of scripts/test_check_example_references.py, against the JS port directly.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ATTRIBUTE_REFERENCES, checkReferences, formatIssue, referenceNotes } from '../build/dist/references.js';

const BASE = 'https://ugas.jbltx.com/0/schemas/';
const e = (type, fields) => ({ $schema: `${BASE}${type}.json`, ...fields });
const ATTRIBUTE = e('attribute_set', { name: 'Vitals', attributes: [{ name: 'Health', defaultBaseValue: 100 }] });
const REGISTRY = e('gameplay_tag', { tags: [{ tag: 'Faction.Enemy' }] });

const run = (...entities) =>
  checkReferences(entities.map((entity, i) => ({ path: `e${i}.yaml`, entity })), { scope: 'fixture' });

function expectIssues(issues, ...needles) {
  const lines = issues.map((i) => `${i.path}: ${i.message}`);
  if (!needles.length) return assert.deepEqual(lines, []);
  for (const n of needles) assert.ok(lines.some((l) => l.includes(n)), `missing ${n} in ${JSON.stringify(lines)}`);
}

test('scene references are checked', () => {
  expectIssues(
    run(ATTRIBUTE, REGISTRY, e('scene', {
      name: 'Arena',
      placements: [{ controller: 'Goblin', startupTags: ['Faction.Player'], startupEffects: [{ effectClass: 'Missing_GE' }], attributeOverrides: { Mana: 10 } }],
      regions: [{
        name: 'Pit', shape: 'Sphere', origin: [0, 0, 0], radius: 4,
        filter: { excludeTags: ['State.Immune'] }, grantedTags: ['Zone.Hazard.Fire'],
      }],
      spawnPoints: [{ name: 'Respawn', tags: ['Spawn.Player'] }],
    })),
    "'Faction.Player'", "'Missing_GE'", "'Mana'", "'Zone.Hazard.Fire'", "'State.Immune'", "'Spawn.Player'",
  );
});

test('effect magnitudes and area tags are checked', () => {
  expectIssues(
    run(ATTRIBUTE, REGISTRY, e('gameplay_effect', {
      name: 'GE_Blast',
      durationPolicy: 'Instant',
      modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: { type: 'AttributeBased', backingAttribute: 'AttackPower' } }],
      area: { shape: 'Sphere', radius: { type: 'SetByCaller', dataTag: 'Data.Radius' }, requireTags: ['Faction.Enemy'], excludeTags: ['State.Dead'] },
    })),
    "'AttackPower'", "'Data.Radius'", "'State.Dead'",
  );
});

test("a magnitude's curve names a curve", () => {
  const curve = e('curve', { name: 'DamageByLevel', points: [{ in: 1, out: 10 }, { in: 5, out: 50 }] });
  expectIssues(
    run(ATTRIBUTE, curve, e('gameplay_effect', {
      name: 'GE_Blast',
      durationPolicy: 'HasDuration',
      duration: { type: 'ScalableFloat', curve: 'MissingDurationCurve' },
      modifiers: [
        { attribute: 'Health', operation: 'Add', magnitude: { type: 'ScalableFloat', curve: 'DamageByLevel' } },
        { attribute: 'Health', operation: 'Add', magnitude: { type: 'ScalableFloat', value: 2, curve: 'MissingCurve' } },
      ],
    })),
    "duration.curve 'MissingDurationCurve' names no curve",
    "modifiers.magnitude.curve 'MissingCurve' names no curve",
  );
  expectIssues(run(ATTRIBUTE, curve, e('gameplay_effect', {
    name: 'GE_Blast', durationPolicy: 'Instant',
    modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: { type: 'ScalableFloat', curve: 'DamageByLevel' } }],
  })));
});

test('curve points are in strictly ascending in and curve names are unique', () => {
  expectIssues(
    run(
      e('curve', { name: 'Falling', points: [{ in: 5, out: 1 }, { in: 1, out: 2 }] }),
      e('curve', { name: 'Repeated', points: [{ in: 1, out: 1 }, { in: 1, out: 2 }] }),
      e('curve', { name: 'Repeated', points: [{ in: 1, out: 1 }, { in: 2, out: 2 }] }),
    ),
    "curve 'Falling' has points that are not in strictly ascending in",
    "curve 'Repeated' has points that are not in strictly ascending in",
    "curve 'Repeated' is already defined in",
  );
});

test('no registry is fine when no tag is used', () => {
  expectIssues(run(ATTRIBUTE, e('gameplay_effect', {
    name: 'GE_Hit', durationPolicy: 'Instant',
    modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: { type: 'ScalableFloat', value: -1 } }],
  })));
});

test('no registry fails once a tag is used', () => {
  const issues = run(ATTRIBUTE, e('gameplay_effect', { name: 'GE_Hit', durationPolicy: 'Instant', grantedTags: ['State.Damaged'] }));
  expectIssues(issues, 'no tag registry');
  assert.equal(issues.at(-1).path, 'fixture/');
});

test('task params.inputId is checked', () => {
  expectIssues(
    run(REGISTRY, e('input_action', { name: 'Jump', valueType: 'Digital' }),
      e('gameplay_ability', { name: 'GA_Charge', tasks: [{ type: 'WaitInputRelease', params: { inputId: 'Charge' } }] })),
    "tasks.params.inputId 'Charge'",
  );
});

test("mapping bindings must be in the mapping's action set", () => {
  expectIssues(
    run(
      e('input_action', { name: 'Jump', valueType: 'Digital' }),
      e('input_action', { name: 'Steer', valueType: 'Axis1D' }),
      e('input_action_set', { name: 'OnFoot', actions: ['Jump'] }),
      e('input_action_set', { name: 'InVehicle', actions: ['Steer'] }),
      e('input_mapping', {
        actionSet: 'OnFoot',
        bindings: [
          { action: 'Jump', inputs: [{ device: 'Keyboard', input: 'Space' }] },
          { action: 'Steer', inputs: [{ device: 'Keyboard', input: 'A' }] },
        ],
      }),
    ),
    "'Steer' is not in action set 'OnFoot'",
  );
});

const SETS = [
  e('input_action_set', { name: 'OnFoot', actions: [] }),
  e('input_action_set', { name: 'InVehicle', actions: [] }),
];
const MAP = (actionSet, platform) =>
  e('input_mapping', { actionSet, ...(platform ? { platform } : {}), bindings: [] });

test('a pair of action set and platform has at most one mapping (§11.5)', () => {
  expectIssues(
    run(...SETS, MAP('OnFoot', 'PC'), MAP('OnFoot', 'PC')),
    "e2.yaml: input mapping for action set 'OnFoot' and platform 'PC' is repeated (§11.5)",
    "e3.yaml: input mapping for action set 'OnFoot' and platform 'PC' is repeated (§11.5)",
  );
});

test('a mapping with no platform is repeated like any other (§11.5)', () => {
  expectIssues(
    run(...SETS, MAP('OnFoot'), MAP('OnFoot')),
    "e2.yaml: input mapping for action set 'OnFoot' and no platform is repeated (§11.5)",
    "e3.yaml: input mapping for action set 'OnFoot' and no platform is repeated (§11.5)",
  );
});

test('a platform mapping and a platformless one for the same set are distinct pairs', () => {
  expectIssues(run(...SETS, MAP('OnFoot', 'PC'), MAP('OnFoot')));
});

test('the same platform for two action sets is two pairs', () => {
  expectIssues(run(...SETS, MAP('OnFoot', 'PC'), MAP('InVehicle', 'PC')));
});

const key = (k) => ({ device: 'Keyboard', input: `Keyboard.${k}` });
const MOVE = (valueType) => [
  e('input_action', { name: 'Move', valueType }),
  e('input_action_set', { name: 'OnFoot', actions: ['Move'] }),
  e('input_mapping', {
    actionSet: 'OnFoot',
    bindings: [{ action: 'Move', compositeInputs: { up: key('W'), forward: key('E'), backward: key('Q') } }],
  }),
];

test('Forward and Backward on an Axis2D composite are reported (§11.5)', () => {
  expectIssues(
    run(...MOVE('Axis2D')),
    "e2.yaml: bindings.compositeInputs.forward is set for Axis2D action 'Move' (§11.5)",
    "e2.yaml: bindings.compositeInputs.backward is set for Axis2D action 'Move' (§11.5)",
  );
});

test('Forward and Backward on an Axis3D composite are fine', () => {
  expectIssues(run(...MOVE('Axis3D')));
});

test('a vector input on a Digital or Axis1D binding is reported (§11.5)', () => {
  const input = (device, input) => [{ device, input }];
  expectIssues(
    run(
      e('input_action', { name: 'Fire', valueType: 'Digital' }),
      e('input_action', { name: 'Steer', valueType: 'Axis1D' }),
      e('input_action', { name: 'Move', valueType: 'Axis2D' }),
      e('input_action_set', { name: 'OnFoot', actions: ['Fire', 'Steer', 'Move'] }),
      e('input_mapping', {
        actionSet: 'OnFoot',
        bindings: [
          { action: 'Fire', inputs: input('Mouse', 'Mouse.Axis') },
          { action: 'Steer', inputs: input('Gamepad', 'Gamepad.LeftStick') },
          { action: 'Steer', inputs: input('Gamepad', 'Gamepad.LeftStick.X') },
          { action: 'Move', inputs: input('Gamepad', 'Gamepad.RightStick') },
        ],
      }),
    ),
    "e4.yaml: bindings.inputs names vector input 'Mouse.Axis' for Digital action 'Fire' (§11.5)",
    "e4.yaml: bindings.inputs names vector input 'Gamepad.LeftStick' for Axis1D action 'Steer' (§11.5)",
  );
});

test("an input modifier's curvePoints share no in (§11.6)", () => {
  const curve = (name, curvePoints) =>
    e('input_modifier', { name, type: 'ResponseCurve', params: { curveType: 'Custom', curvePoints } });
  expectIssues(
    run(
      curve('Twice', [{ in: 0.5, out: 0.2 }, { in: 0, out: 0 }, { in: 0.5, out: 0.8 }]),
      curve('Unordered', [{ in: 1, out: 1 }, { in: 0, out: 0 }]),
    ),
    "e0.yaml: input modifier 'Twice' has curvePoints with a repeated in (§11.6)",
  );
  expectIssues(run(curve('Unordered', [{ in: 1, out: 1 }, { in: 0, out: 0 }])));
});

test('a parent of a registered tag counts as registered', () => {
  expectIssues(run(REGISTRY, e('gameplay_effect', { name: 'GE', durationPolicy: 'Instant', grantedTags: ['Faction'] })));
});

test('without a scope, messages carry no directory', () => {
  const [issue] = checkReferences([{ path: 'a.json', entity: e('gameplay_ability', { name: 'GA', cost: 'Nope' }) }]);
  assert.deepEqual(issue, { path: 'a.json', message: "cost 'Nope' names no effect" });
});

test('an attribute written as a document of its own is not an entity (§6.2)', () => {
  expectIssues(
    run(e('attribute', { name: 'Mana', defaultBaseValue: 100 })),
    "$schema 'attribute' is not a UGAS entity schema",
  );
});

test('a save document is a known kind, and no reference rule reads it yet (§14)', () => {
  expectIssues(
    run(
      e('gc_snapshot', {
        version: 1,
        ownerActorId: 'hero',
        attributeSets: [],
        activeEffects: [{ handle: '1', effectClass: 'GE_Nope', durationPolicy: 'Infinite', level: 1 }],
        grantedAbilities: [],
      }),
      e('world_save', { version: 1, scene: 'Nowhere', time: 0, instances: [] }),
    ),
  );
});

test("an override must name an attribute the placement's controller registers", () => {
  const crate = e('gameplay_controller', { name: 'Crate', ownerActor: { actorType: 'Prop' }, attributeSets: [{ name: 'Combat' }] });
  const combat = e('attribute_set', { name: 'Combat', attributes: [{ name: 'Armor', defaultBaseValue: 0 }] });
  const scene = (overrides) => e('scene', { name: 'Yard', placements: [{ controller: 'Crate', attributeOverrides: overrides }] });
  expectIssues(
    run(ATTRIBUTE, combat, crate, scene({ Armor: 5, Health: 60 })),
    "placements.attributeOverrides 'Health' is not registered by controller 'Crate'",
  );
  expectIssues(run(ATTRIBUTE, combat, crate, scene({ Armor: 5 })));
});

test('a document is typed by kind alone, and kind decides over a $schema that names another type', () => {
  const kinded = (kind, fields, schema) => ({ ...(schema ? { $schema: `${BASE}${schema}.json` } : {}), kind, ...fields });
  expectIssues(
    run(
      ATTRIBUTE,
      REGISTRY,
      kinded('GameplayEffect', { name: 'GE_KindOnly', durationPolicy: 'Instant', modifiers: [{ attribute: 'MissingKindAttr', operation: 'Add', magnitude: 1 }] }),
      kinded('GameplayEffect', { name: 'GE_KindDecides', durationPolicy: 'Instant', grantedTags: ['State.MissingKindTag'] }, 'curve'),
    ),
    "modifiers.attribute 'MissingKindAttr' names no attribute",
    "grantedTags tag 'State.MissingKindTag' is not in the tag registry",
  );
});

test('a document with an unknown kind is reported, not skipped', () => {
  expectIssues(
    run({ $schema: `${BASE}gameplay_effect.json`, kind: 'GameplaySpell', name: 'GE_Typo', durationPolicy: 'Instant' }),
    "kind 'GameplaySpell' is not a UGAS document kind",
  );
});

test('a factor of 0 or 1 under op, or written multiply, gets the same note as Multiply (§9.4)', () => {
  const ge = e('gameplay_effect', {
    name: 'GE_Old',
    durationPolicy: 'Infinite',
    modifiers: [
      { attribute: 'Health', op: 'multiply', magnitude: 0 },
      { attribute: 'Health', operation: 'multiply', magnitude: 1 },
      { attribute: 'Health', op: 'Multiply', magnitude: 1.5 },
      { attribute: 'Health', op: 'add', magnitude: 0 },
    ],
  });
  const notes = referenceNotes([{ path: 'ge.yaml', entity: ATTRIBUTE }, { path: 'ge.yaml', entity: ge }]).map(formatIssue);
  assert.deepEqual(notes, [
    'ge.yaml: GE_Old: Multiply on Health has factor 0: the value is 0 while the effect applies. No change is 1',
    'ge.yaml: GE_Old: Multiply on Health has factor 1: it changes nothing. +100% is 2',
  ]);
});

test('a Multiply factor below 0, of 0 or of 1 gets a note, and nothing else does (§5.3)', () => {
  const mod = (magnitude, operation = 'Multiply') => ({ attribute: 'Health', operation, magnitude });
  const ge = e('gameplay_effect', {
    name: 'GE_Old',
    durationPolicy: 'Infinite',
    modifiers: [
      mod(-0.5),
      mod(0),
      mod({ type: 'ScalableFloat', value: 1.0 }),
      mod(0.5),
      mod({ type: 'ScalableFloat', value: 1.5 }),
      mod({ type: 'AttributeBased', backingAttribute: 'Health', coefficient: 0 }),
      mod(0, 'Add'),
    ],
  });
  const notes = referenceNotes([{ path: 'ge.yaml', entity: ATTRIBUTE }, { path: 'ge.yaml', entity: ge }]).map(formatIssue);
  assert.deepEqual(notes, [
    'ge.yaml: GE_Old: Multiply on Health has a negative factor: the value changes sign. A cut is written below 1 (0.75 for -25%)',
    'ge.yaml: GE_Old: Multiply on Health has factor 0: the value is 0 while the effect applies. No change is 1',
    'ge.yaml: GE_Old: Multiply on Health has factor 1: it changes nothing. +100% is 2',
  ]);
  expectIssues(run(ATTRIBUTE, ge));
});

// The schemas mark each property that names an Attribute; the Python checker reads the
// marks, and the JS table must say the same. Needs python3 (PYTHON overrides the binary).
test('ATTRIBUTE_REFERENCES is what the schemas mark as AttributeReference', () => {
  const scripts = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../scripts');
  const derived = JSON.parse(execFileSync(process.env.PYTHON || 'python3', ['-c', [
    'import json, sys',
    `sys.path.insert(0, ${JSON.stringify(scripts)})`,
    'from pathlib import Path',
    'from check_example_references import ROOT, attribute_reference_paths',
    'print(json.dumps(attribute_reference_paths(ROOT / "schemas")))',
  ].join('\n')], { encoding: 'utf8' }));
  assert.deepEqual(JSON.parse(JSON.stringify(ATTRIBUTE_REFERENCES)), derived);
});
