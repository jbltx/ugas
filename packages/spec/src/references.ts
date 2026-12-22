/**
 * Cross-entity reference checks: a port of scripts/check_example_references.py.
 *
 * Every schema-supported cross-entity reference (an effect's Modifiers[].Attribute, an
 * ability's Cost, a tag a scene uses, ...) must name an entity in the same set. Schema
 * validation cannot catch this: each entity is valid on its own. The rules, their order
 * and the message text match the Python checker; test/parity.test.mjs holds both to that
 * on the shipped examples, every genre pack and the Python test fixtures.
 */

/** One entity to check, and where it came from (used as the issue's path). */
export interface EntitySource {
  path: string;
  entity: unknown;
}

/** A reference that names nothing in the checked set. */
export interface ReferenceIssue {
  path: string;
  message: string;
}

export interface CheckReferencesOptions {
  /**
   * Name of the set being checked, e.g. the directory name. When given it appears in
   * messages ("names no effect in examples/"), as it does in the Python checker.
   */
  scope?: string;
}

type Dict = Record<string, unknown>;
type Kind =
  | 'attribute'
  | 'attribute set'
  | 'effect'
  | 'ability'
  | 'controller'
  | 'scene'
  | 'input action'
  | 'input action set'
  | 'input modifier'
  | 'curve';

const ABILITY_TAG_FIELDS = [
  'AbilityTags',
  'BlockAbilitiesWithTags',
  'CancelAbilitiesWithTags',
  'ActivationRequiredTags',
  'ActivationBlockedTags',
  'ActivationOwnedTags',
];
const EFFECT_TAG_FIELDS = [
  'GrantedTags',
  'EffectTags',
  'ApplicationRequiredTags',
  'ApplicationBlockedTags',
  'RemoveEffectsWithTags',
  'GameplayCues',
];
/** The device inputs that report a vector, marked (2D) in §11.4; check_device_inputs.py keeps this list equal to that table. */
const VECTOR_INPUTS: readonly string[] = ['Mouse.Axis', 'Gamepad.LeftStick', 'Gamepad.RightStick'];

/**
 * Every $schema basename the checker knows how to read: the 11 entity schemas and the
 * 2 save documents (§14), which a runtime writes and which no rule here reads yet.
 */
const KNOWN_SCHEMAS = new Set<string | null>([
  'attribute_set',
  'gameplay_effect',
  'gameplay_ability',
  'gameplay_tag',
  'gameplay_controller',
  'scene',
  'input_action',
  'input_action_set',
  'input_mapping',
  'input_modifier',
  'curve',
  'gc_snapshot',
  'world_save',
]);
/** Entity kinds whose Name must be unique within a set, in report order. */
const NAMED_SCHEMAS: [string, string][] = [
  ['attribute set', 'attribute_set'],
  ['effect', 'gameplay_effect'],
  ['ability', 'gameplay_ability'],
  ['controller', 'gameplay_controller'],
  ['scene', 'scene'],
  ['input action', 'input_action'],
  ['input action set', 'input_action_set'],
  ['input modifier', 'input_modifier'],
  ['curve', 'curve'],
];

const isDict = (v: unknown): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v);
const items = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const mapping = (v: unknown): Dict => (isDict(v) ? v : {});
/** A list whose entries may be a string, the short form of {key: <string>} (§4.6, §7). */
const entries = (v: unknown, key: string): unknown[] =>
  items(v).map((e) => (typeof e === 'string' ? { [key]: e } : e));
/** Python's dict.get: a missing key and an explicit null are both None. */
const get = (d: unknown, key: string): unknown => (isDict(d) && d[key] !== undefined ? d[key] : null);

/** Python's str() of a YAML/JSON value, so messages read the same in both checkers. */
function pyStr(v: unknown): string {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  return pyRepr(v);
}
function pyRepr(v: unknown): string {
  if (typeof v === 'string') return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  if (Array.isArray(v)) return `[${v.map(pyRepr).join(', ')}]`;
  if (isDict(v)) return `{${Object.entries(v).map(([k, x]) => `${pyRepr(k)}: ${pyRepr(x)}`).join(', ')}}`;
  return pyStr(v);
}

/** The entity type named by a `$schema` id: `.../schemas/gameplay_effect.json` -> `gameplay_effect`. */
export function schemaType(entity: unknown): string | null {
  const ref = get(entity, '$schema');
  if (typeof ref !== 'string') return null;
  const last = ref.slice(ref.lastIndexOf('/') + 1);
  return last.endsWith('.json') ? last.slice(0, -'.json'.length) : last;
}

/**
 * Check that every cross-entity reference in `entities` names an entity in that same set.
 * Returns one issue per dangling reference, in the Python checker's order; [] means the
 * set resolves. An entity whose `$schema` names no UGAS entity schema is reported.
 */
export function checkReferences(
  entities: Iterable<EntitySource>,
  options: CheckReferencesOptions = {},
): ReferenceIssue[] {
  const { scope } = options;
  const byType = new Map<string | null, [string, unknown][]>();
  for (const { path, entity } of entities) {
    if (!isDict(entity)) continue;
    const type = schemaType(entity);
    if (!byType.has(type)) byType.set(type, []);
    byType.get(type)!.push([path, entity]);
  }
  const of = (type: string) => byType.get(type) ?? [];

  // An Attribute exists only as a member of an Attribute Set (§6.2).
  const attributes: [string, unknown][] = [];
  for (const [src, aset] of of('attribute_set')) {
    for (const a of items(get(aset, 'Attributes'))) attributes.push([src, a]);
  }
  const names = (type: string) => new Set(of(type).map(([, e]) => get(e, 'Name')));
  const known: Record<Kind, Set<unknown>> = {
    attribute: new Set(attributes.map(([, a]) => get(a, 'Name'))),
    'attribute set': names('attribute_set'),
    effect: names('gameplay_effect'),
    ability: names('gameplay_ability'),
    controller: names('gameplay_controller'),
    scene: names('scene'),
    'input action': names('input_action'),
    'input action set': names('input_action_set'),
    'input modifier': names('input_modifier'),
    curve: names('curve'),
  };
  const registered = new Set<unknown>();
  for (const [, reg] of of('gameplay_tag')) {
    for (const t of entries(get(reg, 'Tags'), 'Tag')) registered.add(get(t, 'Tag'));
  }

  const issues: ReferenceIssue[] = [];
  const tagUses: [string, string, unknown][] = [];
  const where = scope === undefined ? '' : ` in ${scope}/`;

  // A document whose $schema names none of the entity schemas would otherwise be
  // skipped silently, and every reference in it would go unchecked.
  for (const [kind, list] of byType) {
    if (KNOWN_SCHEMAS.has(kind)) continue;
    for (const [src] of list) {
      issues.push({ path: src, message: `$schema '${pyStr(kind)}' is not a UGAS entity schema` });
    }
  }

  // Names are how entities refer to each other, so a duplicate makes a reference ambiguous.
  const duplicates = (label: string, sources: [string, unknown][]) => {
    const seen = new Map<unknown, string>();
    for (const [src, name] of sources) {
      if (name === null) continue;
      if (seen.has(name)) {
        issues.push({ path: src, message: `${label} '${pyStr(name)}' is already defined in ${seen.get(name)}` });
      } else {
        seen.set(name, src);
      }
    }
  };
  duplicates('attribute', attributes.map(([src, a]) => [src, get(a, 'Name')]));
  for (const [label, kind] of NAMED_SCHEMAS) {
    duplicates(label, of(kind).map(([src, e]) => [src, get(e, 'Name')]));
  }
  const tagSources: [string, unknown][] = [];
  for (const [src, reg] of of('gameplay_tag')) {
    for (const t of entries(get(reg, 'Tags'), 'Tag')) tagSources.push([src, get(t, 'Tag')]);
  }
  duplicates('tag', tagSources);

  const expect = (src: string, field: string, name: unknown, kind: Kind) => {
    if (!known[kind].has(name)) {
      issues.push({ path: src, message: `${field} '${pyStr(name)}' names no ${kind}${where}` });
    }
  };
  const expectAll = (src: string, field: string, values: unknown, kind: Kind) => {
    for (const name of items(values)) expect(src, field, name, kind);
  };
  const tags = (src: string, field: string, values: unknown) => {
    for (const tag of items(values)) tagUses.push([src, field, tag]);
  };
  const magnitude = (src: string, field: string, mag: unknown) => {
    const m = mapping(mag);
    if (get(m, 'BackingAttribute') !== null) {
      expect(src, `${field}.BackingAttribute`, m.BackingAttribute, 'attribute');
    }
    if (get(m, 'Curve') !== null) expect(src, `${field}.Curve`, m.Curve, 'curve');
    if (get(m, 'DataTag') !== null) tags(src, `${field}.DataTag`, [m.DataTag]);
  };
  const grants = (src: string, field: string, values: unknown) => {
    for (const grant of items(values)) {
      expect(src, `${field}.AbilityClass`, get(grant, 'AbilityClass'), 'ability');
      if (get(grant, 'InputID') !== null) {
        expect(src, `${field}.InputID`, get(grant, 'InputID'), 'input action');
      }
    }
  };

  for (const [src, attr] of attributes) {
    for (const bound of ['Min', 'Max']) {
      const value = get(mapping(get(attr, 'Clamping')), bound);
      if (typeof value === 'string') {
        expect(src, `${pyStr(get(attr, 'Name'))}.Clamping.${bound}`, value, 'attribute');
      }
    }
  }

  for (const [src, aset] of of('attribute_set')) {
    expectAll(src, 'Dependencies', get(aset, 'Dependencies'), 'attribute set');
  }

  // §9.4.2: a curve is read by the In of its points, so they are in strictly ascending In.
  for (const [src, curve] of of('curve')) {
    const xs = items(get(curve, 'Points'))
      .map((point) => get(point, 'In'))
      .filter((x): x is number => typeof x === 'number');
    if (xs.some((x, i) => i > 0 && x <= xs[i - 1]!)) {
      issues.push({
        path: src,
        message: `curve '${pyStr(get(curve, 'Name'))}' has Points that are not in strictly ascending In (§9.4.2)`,
      });
    }
  }

  // §11.6: a Custom response curve is read by the In of its points, so no two share one.
  for (const [src, mod] of of('input_modifier')) {
    const xs = items(get(mapping(get(mod, 'Params')), 'CurvePoints'))
      .map((point) => get(point, 'In'))
      .filter((x): x is number => typeof x === 'number');
    if (new Set(xs).size < xs.length) {
      issues.push({
        path: src,
        message: `input modifier '${pyStr(get(mod, 'Name'))}' has CurvePoints with a repeated In (§11.6)`,
      });
    }
  }

  for (const [src, effect] of of('gameplay_effect')) {
    magnitude(src, 'Duration', get(effect, 'Duration'));
    for (const mod of items(get(effect, 'Modifiers'))) {
      expect(src, 'Modifiers.Attribute', get(mod, 'Attribute'), 'attribute');
      magnitude(src, 'Modifiers.Magnitude', get(mod, 'Magnitude'));
    }
    grants(src, 'GrantedAbilities', get(effect, 'GrantedAbilities'));
    expectAll(src, 'ExpirationEffects', get(effect, 'ExpirationEffects'), 'effect');
    for (const field of EFFECT_TAG_FIELDS) tags(src, field, get(effect, field));
    const area = mapping(get(effect, 'Area'));
    magnitude(src, 'Area.Radius', get(area, 'Radius'));
    tags(src, 'Area.RequireTags', get(area, 'RequireTags'));
    tags(src, 'Area.ExcludeTags', get(area, 'ExcludeTags'));
  }

  const effectsByName = new Map<unknown, unknown>();
  for (const [, e] of of('gameplay_effect')) effectsByName.set(get(e, 'Name'), e);

  const taskRefs = (src: string, taskList: unknown) => {
    for (const task of items(taskList)) {
      for (const [key, raw] of Object.entries(mapping(get(mapping(task), 'Params')))) {
        const value = raw === undefined ? null : raw;
        if (key === 'EffectClass') expect(src, 'Tasks.Params.EffectClass', value, 'effect');
        else if (key === 'InputID') expect(src, 'Tasks.Params.InputID', value, 'input action');
        else if (key === 'Tasks') taskRefs(src, value); // WaitAny children (§10.8)
        else if (key.endsWith('Tag') && typeof value === 'string') tags(src, `Tasks.Params.${key}`, [value]);
        else if (key.endsWith('Tags')) tags(src, `Tasks.Params.${key}`, value);
      }
    }
  };

  for (const [src, ability] of of('gameplay_ability')) {
    for (const field of ['Cost', 'Cooldown']) {
      if (get(ability, field) !== null) expect(src, field, get(ability, field), 'effect');
    }
    // §8.3: a Cost effect is Instant; a Cooldown effect is durational and grants a
    // Cooldown.* tag, because that tag is the cooldown check.
    const costName = get(ability, 'Cost');
    const cost = costName !== null ? effectsByName.get(costName) : undefined;
    if (cost !== undefined && get(cost, 'DurationPolicy') !== 'Instant') {
      issues.push({ path: src, message: `Cost '${pyStr(costName)}' must be an Instant effect (§8.3)` });
    }
    const cooldownName = get(ability, 'Cooldown');
    const cooldown = cooldownName !== null ? effectsByName.get(cooldownName) : undefined;
    if (cooldown !== undefined) {
      if (get(cooldown, 'DurationPolicy') === 'Instant') {
        issues.push({ path: src, message: `Cooldown '${pyStr(cooldownName)}' must be a durational effect (§8.3)` });
      }
      if (!items(get(cooldown, 'GrantedTags')).some((t) => typeof t === 'string' && t.startsWith('Cooldown.'))) {
        issues.push({ path: src, message: `Cooldown '${pyStr(cooldownName)}' grants no Cooldown.* tag (§8.3)` });
      }
    }
    // §8.3: a Commit cannot stage the removals an application makes (§9.1).
    for (const [field, name, effect] of [
      ['Cost', costName, cost],
      ['Cooldown', cooldownName, cooldown],
    ] as const) {
      const removes = effect !== undefined ? get(effect, 'RemoveEffectsWithTags') : null;
      if (Array.isArray(removes) ? removes.length > 0 : Boolean(removes)) {
        issues.push({ path: src, message: `${field} '${pyStr(name)}' lists RemoveEffectsWithTags (§8.3)` });
      }
    }
    for (const field of ABILITY_TAG_FIELDS) {
      tags(src, `Tags.${field}`, get(mapping(get(ability, 'Tags')), field));
    }
    taskRefs(src, get(ability, 'Tasks'));
  }

  const setAttributes = new Map<unknown, Set<unknown>>();
  for (const [, aset] of of('attribute_set')) {
    setAttributes.set(get(aset, 'Name'), new Set(items(get(aset, 'Attributes')).map((a) => get(a, 'Name'))));
  }
  // What each controller registers: every attribute of every set it names.
  const controllerAttributes = new Map<unknown, Set<unknown>>();
  for (const [src, gc] of of('gameplay_controller')) {
    const gcName = get(gc, 'Name');
    if (!controllerAttributes.has(gcName)) controllerAttributes.set(gcName, new Set());
    const registeredHere = controllerAttributes.get(gcName)!;
    for (const aset of entries(get(gc, 'AttributeSets'), 'Name')) {
      const setName = get(aset, 'Name');
      for (const member of setAttributes.get(setName) ?? []) registeredHere.add(member);
      expect(src, 'AttributeSets.Name', setName, 'attribute set');
      for (const attr of items(get(aset, 'Attributes'))) {
        const attrName = get(attr, 'Name');
        expect(src, 'AttributeSets.Attributes.Name', attrName, 'attribute');
        // An attribute listed under a set must be declared by that set, not merely exist.
        const members = setAttributes.get(setName);
        if (members !== undefined && known.attribute.has(attrName) && !members.has(attrName)) {
          issues.push({
            path: src,
            message: `AttributeSets.Attributes.Name '${pyStr(attrName)}' is not in attribute set '${pyStr(setName)}'`,
          });
        }
      }
    }
    grants(src, 'GrantedAbilities', entries(get(gc, 'GrantedAbilities'), 'AbilityClass'));
    for (const startup of entries(get(gc, 'StartupEffects'), 'EffectClass')) {
      expect(src, 'StartupEffects.EffectClass', get(startup, 'EffectClass'), 'effect');
    }
    tags(src, 'OwnedTags', get(gc, 'OwnedTags'));
  }

  for (const [src, scene] of of('scene')) {
    expectAll(src, 'Extends', get(scene, 'Extends'), 'scene');
    for (const placement of items(get(scene, 'Placements'))) {
      expect(src, 'Placements.Controller', get(placement, 'Controller'), 'controller');
      tags(src, 'Placements.StartupTags', get(placement, 'StartupTags'));
      for (const startup of entries(get(placement, 'StartupEffects'), 'EffectClass')) {
        expect(src, 'Placements.StartupEffects.EffectClass', get(startup, 'EffectClass'), 'effect');
      }
      const controller = get(placement, 'Controller');
      for (const name of Object.keys(mapping(get(placement, 'AttributeOverrides')))) {
        expect(src, 'Placements.AttributeOverrides', name, 'attribute');
        // An override sets a Base Value the instance has (§18.2); it cannot add one.
        const held = controllerAttributes.get(controller);
        if (held !== undefined && known.attribute.has(name) && !held.has(name)) {
          issues.push({
            path: src,
            message: `Placements.AttributeOverrides '${pyStr(name)}' is not registered by controller '${pyStr(controller)}' (§18.2)`,
          });
        }
      }
    }
    for (const region of items(get(scene, 'Regions'))) {
      expectAll(src, 'Regions.AppliedEffects', get(region, 'AppliedEffects'), 'effect');
      tags(src, 'Regions.GrantedTags', get(region, 'GrantedTags'));
      const regionFilter = mapping(get(region, 'Filter'));
      tags(src, 'Regions.Filter.RequireTags', get(regionFilter, 'RequireTags'));
      tags(src, 'Regions.Filter.ExcludeTags', get(regionFilter, 'ExcludeTags'));
    }
    for (const spawn of items(get(scene, 'SpawnPoints'))) tags(src, 'SpawnPoints.Tags', get(spawn, 'Tags'));
  }

  for (const [src, action] of of('input_action')) {
    tags(src, 'Tags.ActionTags', get(mapping(get(action, 'Tags')), 'ActionTags'));
  }

  for (const [src, aset] of of('input_action_set')) {
    expectAll(src, 'Actions', get(aset, 'Actions'), 'input action');
    const activation = mapping(get(aset, 'ActivationTags'));
    tags(src, 'ActivationTags.RequiredTags', get(activation, 'RequiredTags'));
    tags(src, 'ActivationTags.BlockedTags', get(activation, 'BlockedTags'));
  }

  const setActions = new Map<unknown, Set<unknown>>();
  for (const [, aset] of of('input_action_set')) {
    setActions.set(get(aset, 'Name'), new Set(items(get(aset, 'Actions'))));
  }
  const actionTypes = new Map<unknown, unknown>();
  for (const [, action] of of('input_action')) actionTypes.set(get(action, 'Name'), get(action, 'ValueType'));
  for (const [src, imap] of of('input_mapping')) {
    const setName = get(imap, 'ActionSet');
    expect(src, 'ActionSet', setName, 'input action set');
    for (const binding of items(get(imap, 'Bindings'))) {
      const action = get(binding, 'Action');
      expect(src, 'Bindings.Action', action, 'input action');
      // A mapping binds within its Action Set (§11.5), so the action must be a member.
      const members = setActions.get(setName);
      if (members && !members.has(action)) {
        issues.push({
          path: src,
          message: `Bindings.Action '${pyStr(action)}' is not in action set '${pyStr(setName)}'`,
        });
      }
      expectAll(src, 'Bindings.Modifiers', get(binding, 'Modifiers'), 'input modifier');
      tags(src, 'Bindings.Tags.RequiredTags', get(mapping(get(binding, 'Tags')), 'RequiredTags'));
      // §11.5: Forward and Backward compose Z, which an Axis2D action does not have.
      if (actionTypes.get(action) === 'Axis2D') {
        const composite = mapping(get(binding, 'CompositeInputs'));
        for (const slot of ['Forward', 'Backward']) {
          if (slot in composite) {
            issues.push({
              path: src,
              message: `Bindings.CompositeInputs.${slot} is set for Axis2D action '${pyStr(action)}' (§11.5)`,
            });
          }
        }
      }
      // §11.5: a Digital or Axis1D binding takes one-component inputs; it does not read a vector's length.
      const type = actionTypes.get(action);
      if (type === 'Digital' || type === 'Axis1D') {
        for (const entry of items(get(binding, 'Inputs'))) {
          const name = get(mapping(entry), 'Input');
          if (typeof name === 'string' && VECTOR_INPUTS.includes(name)) {
            issues.push({
              path: src,
              message: `Bindings.Inputs names vector input '${name}' for ${type} action '${pyStr(action)}' (§11.5)`,
            });
          }
        }
      }
    }
  }

  // §11.5: at most one mapping per pair of ActionSet and Platform, an absent Platform
  // counting as its own value; a runtime refuses every mapping of a repeated pair.
  const pairs = new Map<string, { setName: string; platform: string | null; sources: string[] }>();
  for (const [src, imap] of of('input_mapping')) {
    const setName = get(imap, 'ActionSet');
    const platform = get(imap, 'Platform') ?? null;
    if (typeof setName !== 'string' || (platform !== null && typeof platform !== 'string')) continue;
    const key = JSON.stringify([setName, platform]);
    const group = pairs.get(key) ?? { setName, platform, sources: [] };
    group.sources.push(src);
    pairs.set(key, group);
  }
  for (const { setName, platform, sources } of pairs.values()) {
    if (sources.length < 2) continue;
    const where = platform !== null ? `platform '${platform}'` : 'no platform';
    for (const src of sources) {
      issues.push({ path: src, message: `input mapping for action set '${setName}' and ${where} is repeated (§11.5)` });
    }
  }

  if (tagUses.length && registered.size === 0) {
    issues.push({
      path: scope === undefined ? '' : `${scope}/`,
      message: 'tags are used but there is no tag registry (a gameplay_tag document) to declare them',
    });
  } else if (registered.size) {
    const prefixes = [...registered].filter((r): r is string => typeof r === 'string');
    for (const [src, field, tag] of tagUses) {
      // A parent of a registered tag is implicitly registered (§7 hierarchy).
      const parent = `${pyStr(tag)}.`;
      if (!registered.has(tag) && !prefixes.some((r) => r.startsWith(parent))) {
        issues.push({ path: src, message: `${field} tag '${pyStr(tag)}' is not in the tag registry` });
      }
    }
  }
  return issues;
}

/** `path: message`, the line format the Python checker prints. */
export function formatIssue(issue: ReferenceIssue): string {
  return `${issue.path}: ${issue.message}`;
}
