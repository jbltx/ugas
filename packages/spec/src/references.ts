/**
 * Cross-entity reference checks: a port of scripts/check_example_references.py.
 *
 * Every schema-supported cross-entity reference (an effect's modifiers[].attribute, an
 * ability's cost, a tag a scene uses, ...) must name an entity in the same set. Schema
 * validation cannot catch this: each entity is valid on its own. The rules, their order
 * and the message text match the Python checker; test/parity.test.mjs holds both to that
 * on the shipped examples, every genre pack and the Python test fixtures.
 *
 * Both assume schema-valid input: validate first. A typed entity with none of its type's
 * root properties is reported by `referenceNotes`, not as an issue.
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
  'abilityTags',
  'blockAbilitiesWithTags',
  'cancelAbilitiesWithTags',
  'activationRequiredTags',
  'activationBlockedTags',
  'activationOwnedTags',
];
const EFFECT_TAG_FIELDS = [
  'grantedTags',
  'effectTags',
  'applicationRequiredTags',
  'applicationBlockedTags',
  'removeEffectsWithTags',
  'gameplayCues',
];
/** The device inputs that report a vector, marked (2D) in §11.4; check_device_inputs.py keeps this list equal to that table. */
const VECTOR_INPUTS: readonly string[] = ['Mouse.Axis', 'Gamepad.LeftStick', 'Gamepad.RightStick', 'XR.LeftStick', 'XR.RightStick'];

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
/** Entity kinds whose name must be unique within a set, in report order. */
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

/**
 * Where each authored type names an Attribute: every property its schema marks with
 * `$ref: "#/$defs/AttributeReference"` (a map whose keys name attributes marks its
 * `propertyNames`). A step is a property name, `[]` for each item of a list, `{}` for each
 * value of a map and `{key}` for each key. The save documents mark theirs too, but no rule
 * reads a save (§14). The Python checker derives the same table from schemas/, and
 * test/references.test.mjs holds this one to the schemas.
 */
export const ATTRIBUTE_REFERENCES: Readonly<Record<string, readonly (readonly string[])[]>> = {
  attribute_set: [['attributes', '[]', 'min'], ['attributes', '[]', 'max']],
  gameplay_effect: [
    ['duration', 'backingAttribute'],
    ['modifiers', '[]', 'attribute'],
    ['modifiers', '[]', 'magnitude', 'backingAttribute'],
    ['area', 'radius', 'backingAttribute'],
  ],
  gameplay_controller: [['attributeSets', '[]', 'attributes', '[]', 'name']],
  scene: [['placements', '[]', 'attributeOverrides', '{key}']],
};

/**
 * [field, name] for every string a document writes at one of its type's attribute
 * reference paths, in document order. The field is the dotted path without list and map
 * steps, except that an attribute's own bound is named after the attribute (`Health.min`).
 * A list step also walks a mapping's values (an attribute set's attributes as a mapping, §6.5).
 */
function referencesAt(doc: unknown, kind: string): [string, string][] {
  type Trie = Map<string, Trie>;
  const trie: Trie = new Map();
  for (const path of ATTRIBUTE_REFERENCES[kind] ?? []) {
    let node = trie;
    for (const step of path) {
      if (!node.has(step)) node.set(step, new Map());
      node = node.get(step)!;
    }
  }
  const found: [string, string][] = [];
  const walk = (value: unknown, node: Trie, field: string[]): void => {
    for (const [step, sub] of node) {
      if (step === '{key}') {
        for (const k of Object.keys(mapping(value))) found.push([field.join('.'), k]);
      } else if (step === '[]' || step === '{}') {
        if (step === '{}' && !isDict(value)) continue;
        const pairs: [unknown, unknown][] = isDict(value)
          ? Object.entries(value)
          : items(value).map((v) => [null, v]);
        for (const [key, entry] of pairs) {
          let here = field;
          if (kind === 'attribute_set' && field.length === 1 && field[0] === 'attributes') {
            const name = isDict(entry) && 'name' in entry ? entry.name : key;
            here = [pyStr(name)];
          }
          walk(entry, sub, here);
        }
      } else if (isDict(value) && step in value) {
        if (sub.size) walk(value[step], sub, [...field, step]);
        else if (typeof value[step] === 'string') found.push([[...field, step].join('.'), value[step] as string]);
      }
    }
  };
  walk(doc, trie, []);
  return found;
}

/**
 * The root properties of each type ($schema and kind aside), from schemas/. A typed
 * document with none of them is likely not in this format (an old PascalCase document, say).
 */
const ROOT_PROPERTIES: Record<string, readonly string[]> = {
  attribute_set: ['name', 'description', 'dependencies', 'attributes', 'metadata'],
  gameplay_effect: [
    'name', 'description', 'durationPolicy', 'duration', 'period', 'executionPolicy', 'maxInstances',
    'overflowPolicy', 'priority', 'modifiers', 'executions', 'grantedTags', 'effectTags',
    'applicationRequiredTags', 'applicationBlockedTags', 'removeEffectsWithTags',
    'expirationEffects', 'grantedAbilities', 'gameplayCues', 'area', 'metadata',
  ],
  gameplay_ability: [
    'name', 'description', 'abilityTags', 'blockAbilitiesWithTags', 'cancelAbilitiesWithTags',
    'activationRequiredTags', 'activationBlockedTags', 'activationOwnedTags', 'cost',
    'cooldown', 'instancing', 'maxRange', 'target', 'asyncValidation', 'tasks', 'effects', 'metadata',
  ],
  gameplay_tag: ['name', 'description', 'tags'],
  gameplay_controller: [
    'name', 'description', 'ownerActor', 'avatarActor', 'attributeSets', 'abilities', 'startupEffects',
    'ownedTags', 'team', 'replicationMode', 'metadata',
  ],
  scene: ['name', 'extends', 'placements', 'regions', 'spawnPoints', 'metadata'],
  input_action: [
    'name', 'valueType', 'triggerBehavior', 'tapThreshold', 'doubleTapWindow',
    'consumeInput', 'tags', 'metadata',
  ],
  input_action_set: [
    'name', 'actions', 'priority', 'activationTags', 'exclusive', 'inputBuffer', 'metadata',
  ],
  input_mapping: ['actionSet', 'platform', 'bindings', 'metadata'],
  input_modifier: ['name', 'type', 'params', 'userConfigurable', 'metadata'],
  curve: ['name', 'points', 'metadata'],
  gc_snapshot: [
    'version', 'ownerActorId', 'captureTimestamp', 'attributeSets', 'activeEffects',
    'lastEffectHandle', 'lastGrantHandle', 'grantedAbilities', 'regions', 'stream',
  ],
  world_save: [
    'version', 'contentVersion', 'captureTimestamp', 'scene', 'time', 'instances', 'extensions',
  ],
};

const isDict = (v: unknown): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v);
const items = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const mapping = (v: unknown): Dict => (isDict(v) ? v : {});
/** A list whose entries may be a string, the short form of {key: <string>} (§4.6, §7). */
const entries = (v: unknown, key: string): unknown[] =>
  items(v).map((e) => (typeof e === 'string' ? { [key]: e } : e));
/** Python's dict.get: a missing key and an explicit null are both None. */
const get = (d: unknown, key: string): unknown => (isDict(d) && d[key] !== undefined ? d[key] : null);
/** A document's name: its root `name`, or `id`, a tolerated spelling of it (§1.3). */
const rootName = (d: unknown): unknown => (isDict(d) && 'name' in d ? get(d, 'name') : get(d, 'id'));
/** An attribute set's attributes: its list, or its mapping as that list, each value named by its key (§6.5). */
const members = (aset: unknown): unknown[] => {
  const value = get(aset, 'attributes');
  if (isDict(value)) return Object.entries(value).map(([k, v]) => ({ ...mapping(v), name: k }));
  return items(value);
};
/** A tag entry's tag: `tag`, or `name`, a tolerated spelling of it (§7). */
const tagOf = (t: unknown): unknown => (isDict(t) && 'tag' in t ? get(t, 'tag') : get(t, 'name'));
/** A controller's attributeSets entry: its set name (`name`, or `set`, a tolerated spelling) and its attributes, `attributes` or the short form `initial` (§4.6). */
function setEntry(entry: unknown): [unknown, [unknown, string][]] {
  const name = isDict(entry) && 'name' in entry ? get(entry, 'name') : get(entry, 'set');
  const listed: [unknown, string][] = items(get(entry, 'attributes')).map((a) => [get(a, 'name'), 'attributeSets.attributes.name']);
  for (const k of Object.keys(mapping(get(entry, 'initial')))) listed.push([k, 'attributeSets.initial']);
  return [name, listed];
}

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

/** The kind of each document type: a document is typed by its kind, else by its $schema. */
const KINDS: Record<string, string> = {
  AttributeSet: 'attribute_set',
  GameplayEffect: 'gameplay_effect',
  GameplayAbility: 'gameplay_ability',
  TagRegistry: 'gameplay_tag',
  GameplayController: 'gameplay_controller',
  Scene: 'scene',
  InputAction: 'input_action',
  InputActionSet: 'input_action_set',
  InputMapping: 'input_mapping',
  InputModifier: 'input_modifier',
  Curve: 'curve',
  GCSnapshot: 'gc_snapshot',
  WorldSave: 'world_save',
  // Short kind values (§1.3).
  Effect: 'gameplay_effect',
  Ability: 'gameplay_ability',
  Controller: 'gameplay_controller',
};

/**
 * The entity type of a document: its `kind` decides; else the basename its `$schema` id
 * names (`.../schemas/gameplay_effect.json` -> `gameplay_effect`). An unknown kind is kept
 * as `kind:<value>`, so the check reports it.
 */
export function schemaType(entity: unknown): string | null {
  if (isDict(entity) && 'kind' in entity) {
    const kind = entity.kind;
    const t = typeof kind === 'string' && Object.hasOwn(KINDS, kind) ? KINDS[kind] : undefined;
    return t ?? `kind:${pyStr(kind)}`;
  }
  const ref = get(entity, '$schema');
  if (typeof ref !== 'string') return null;
  const last = ref.slice(ref.lastIndexOf('/') + 1);
  return last.endsWith('.json') ? last.slice(0, -'.json'.length) : last;
}

/**
 * Check that every cross-entity reference in `entities` names an entity in that same set.
 * Returns one issue per dangling reference, in the Python checker's order; [] means the
 * set resolves. An entity whose `kind`, else `$schema`, names no UGAS entity schema is reported.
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
    for (const a of members(aset)) attributes.push([src, a]);
  }
  const names = (type: string) => new Set(of(type).map(([, e]) => rootName(e)));
  const known: Record<Kind, Set<unknown>> = {
    attribute: new Set(attributes.map(([, a]) => get(a, 'name'))),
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
    for (const t of entries(get(reg, 'tags'), 'tag')) registered.add(tagOf(t));
  }

  const issues: ReferenceIssue[] = [];
  const tagUses: [string, string, unknown][] = [];
  const where = scope === undefined ? '' : ` in ${scope}/`;

  // A document whose kind or $schema names none of the entity schemas would otherwise be
  // skipped silently, and every reference in it would go unchecked.
  for (const [kind, list] of byType) {
    if (KNOWN_SCHEMAS.has(kind)) continue;
    for (const [src] of list) {
      if (typeof kind === 'string' && kind.startsWith('kind:')) {
        issues.push({ path: src, message: `kind '${kind.slice(5)}' is not a UGAS document kind` });
      } else {
        issues.push({ path: src, message: `$schema '${pyStr(kind)}' is not a UGAS entity schema` });
      }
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
  duplicates('attribute', attributes.map(([src, a]) => [src, get(a, 'name')]));
  for (const [label, kind] of NAMED_SCHEMAS) {
    duplicates(label, of(kind).map(([src, e]) => [src, rootName(e)]));
  }
  const tagSources: [string, unknown][] = [];
  for (const [src, reg] of of('gameplay_tag')) {
    for (const t of entries(get(reg, 'tags'), 'tag')) tagSources.push([src, tagOf(t)]);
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
  const setAttributes = new Map<unknown, Set<unknown>>();
  for (const [, aset] of of('attribute_set')) {
    setAttributes.set(rootName(aset), new Set(members(aset).map((a) => get(a, 'name'))));
  }
  /** Check an attribute reference, bare or Set.Attribute (§6.5); return the bare name. */
  const attribute = (src: string, field: string, name: unknown): unknown => {
    if (typeof name !== 'string' || !name.includes('.')) {
      expect(src, field, name, 'attribute');
      return name;
    }
    const parts = name.split('.');
    if (parts.length > 2) {
      issues.push({ path: src, message: `${field} '${name}' has more than one dot: write Attribute or Set.Attribute` });
      return name;
    }
    const [setName, bare] = parts as [string, string];
    const members = setAttributes.get(setName);
    if (members === undefined) {
      issues.push({ path: src, message: `${field} '${name}' names set '${setName}', which is not defined${where}` });
    } else if (!members.has(bare)) {
      const owners = [...setAttributes]
        .filter(([s, m]) => typeof s === 'string' && m.has(bare))
        .map(([s]) => s as string)
        .sort();
      const declared = owners.length ? ` (it is declared in '${owners[0]}')` : '';
      issues.push({ path: src, message: `${field} '${name}': attribute '${bare}' is not declared in set '${setName}'${declared}` });
    } else {
      expect(src, field, bare, 'attribute');
    }
    return bare;
  };
  /** The attribute an attribute reference names, without reporting anything. */
  const bareName = (name: unknown): unknown =>
    typeof name === 'string' && name.split('.').length === 2 ? name.split('.')[1] : name;
  /** Every property the schemas mark as naming an Attribute (ATTRIBUTE_REFERENCES). */
  const attributeRefs = (src: string, kind: string, doc: unknown) => {
    for (const [field, name] of referencesAt(doc, kind)) attribute(src, field, name);
  };
  const tags = (src: string, field: string, values: unknown) => {
    for (const tag of items(values)) tagUses.push([src, field, tag]);
  };
  const magnitude = (src: string, field: string, mag: unknown) => {
    const m = mapping(mag);
    if (get(m, 'curve') !== null) expect(src, `${field}.curve`, m.curve, 'curve');
    if (get(m, 'dataTag') !== null) tags(src, `${field}.dataTag`, [m.dataTag]);
  };
  const grants = (src: string, field: string, values: unknown) => {
    for (const grant of items(values)) {
      expect(src, `${field}.abilityClass`, get(grant, 'abilityClass'), 'ability');
      if (get(grant, 'inputId') !== null) {
        expect(src, `${field}.inputId`, get(grant, 'inputId'), 'input action');
      }
    }
  };

  for (const [src, aset] of of('attribute_set')) {
    attributeRefs(src, 'attribute_set', aset);
    expectAll(src, 'dependencies', get(aset, 'dependencies'), 'attribute set');
  }

  // §9.4.2: a curve is read by the In of its points, so they are in strictly ascending In.
  for (const [src, curve] of of('curve')) {
    const xs = items(get(curve, 'points'))
      .map((point) => get(point, 'in'))
      .filter((x): x is number => typeof x === 'number');
    if (xs.some((x, i) => i > 0 && x <= xs[i - 1]!)) {
      issues.push({
        path: src,
        message: `curve '${pyStr(rootName(curve))}' has points that are not in strictly ascending in (§9.4.2)`,
      });
    }
  }

  // §11.6: a Custom response curve is read by the In of its points, so no two share one.
  for (const [src, mod] of of('input_modifier')) {
    const xs = items(get(mapping(get(mod, 'params')), 'curvePoints'))
      .map((point) => get(point, 'in'))
      .filter((x): x is number => typeof x === 'number');
    if (new Set(xs).size < xs.length) {
      issues.push({
        path: src,
        message: `input modifier '${pyStr(rootName(mod))}' has curvePoints with a repeated in (§11.6)`,
      });
    }
  }

  for (const [src, effect] of of('gameplay_effect')) {
    attributeRefs(src, 'gameplay_effect', effect);
    magnitude(src, 'duration', get(effect, 'duration'));
    for (const mod of items(get(effect, 'modifiers'))) {
      magnitude(src, 'modifiers.magnitude', get(mod, 'magnitude'));
    }
    grants(src, 'grantedAbilities', get(effect, 'grantedAbilities'));
    expectAll(src, 'expirationEffects', get(effect, 'expirationEffects'), 'effect');
    for (const field of EFFECT_TAG_FIELDS) tags(src, field, get(effect, field));
    const area = mapping(get(effect, 'area'));
    magnitude(src, 'area.radius', get(area, 'radius'));
    tags(src, 'area.requireTags', get(area, 'requireTags'));
    tags(src, 'area.excludeTags', get(area, 'excludeTags'));
  }

  const effectsByName = new Map<unknown, unknown>();
  for (const [, e] of of('gameplay_effect')) effectsByName.set(rootName(e), e);

  const taskRefs = (src: string, taskList: unknown) => {
    for (const task of items(taskList)) {
      for (const [key, raw] of Object.entries(mapping(get(mapping(task), 'params')))) {
        const value = raw === undefined ? null : raw;
        if (key === 'effectClass') expect(src, 'tasks.params.effectClass', value, 'effect');
        else if (key === 'inputId') expect(src, 'tasks.params.inputId', value, 'input action');
        else if (key === 'tasks') taskRefs(src, value); // WaitAny children (§10.8)
        else if ((key === 'tag' || key.endsWith('Tag')) && typeof value === 'string') tags(src, `tasks.params.${key}`, [value]);
        else if (key === 'tags' || key.endsWith('Tags')) tags(src, `tasks.params.${key}`, value);
      }
    }
  };

  /**
   * The effect's durationPolicy; absent, HasDuration with a duration, else Instant (§9.2).
   * A duration group {policy, seconds} holds the policy, or only the duration.
   */
  const policy = (effect: unknown): unknown => {
    if (!isDict(effect)) return 'Instant';
    if ('durationPolicy' in effect) return get(effect, 'durationPolicy');
    const group = effect.duration;
    if (isDict(group) && !('type' in group) && 'policy' in group) return get(group, 'policy');
    return 'duration' in effect ? 'HasDuration' : 'Instant';
  };

  for (const [src, ability] of of('gameplay_ability')) {
    for (const field of ['cost', 'cooldown']) {
      if (get(ability, field) !== null) expect(src, field, get(ability, field), 'effect');
    }
    // §8.3: a Cost effect is Instant; a Cooldown effect is durational and grants a
    // Cooldown.* tag, because that tag is the cooldown check.
    const costName = get(ability, 'cost');
    const cost = costName !== null ? effectsByName.get(costName) : undefined;
    if (cost !== undefined && policy(cost) !== 'Instant') {
      issues.push({ path: src, message: `cost '${pyStr(costName)}' must be an Instant effect (§8.3)` });
    }
    const cooldownName = get(ability, 'cooldown');
    const cooldown = cooldownName !== null ? effectsByName.get(cooldownName) : undefined;
    if (cooldown !== undefined) {
      if (policy(cooldown) === 'Instant') {
        issues.push({ path: src, message: `cooldown '${pyStr(cooldownName)}' must be a durational effect (§8.3)` });
      }
      if (!items(get(cooldown, 'grantedTags')).some((t) => typeof t === 'string' && t.startsWith('Cooldown.'))) {
        issues.push({ path: src, message: `cooldown '${pyStr(cooldownName)}' grants no Cooldown.* tag (§8.3)` });
      }
    }
    // §8.3: a Commit cannot stage the removals an application makes (§9.1).
    for (const [field, name, effect] of [
      ['cost', costName, cost],
      ['cooldown', cooldownName, cooldown],
    ] as const) {
      const removes = effect !== undefined ? get(effect, 'removeEffectsWithTags') : null;
      if (Array.isArray(removes) ? removes.length > 0 : Boolean(removes)) {
        issues.push({ path: src, message: `${field} '${pyStr(name)}' lists removeEffectsWithTags (§8.3)` });
      }
    }
    for (const field of ABILITY_TAG_FIELDS) {
      tags(src, field, get(ability, field));
    }
    taskRefs(src, get(ability, 'tasks'));
    // The effects list is the short form of ApplyEffectTo* tasks (§8, §10.8).
    for (const entry of entries(get(ability, 'effects'), 'effect')) expect(src, 'effects.effect', get(entry, 'effect'), 'effect');
  }

  // What each controller registers: every attribute of every set it names.
  const controllerAttributes = new Map<unknown, Set<unknown>>();
  for (const [src, gc] of of('gameplay_controller')) {
    const gcName = rootName(gc);
    if (!controllerAttributes.has(gcName)) controllerAttributes.set(gcName, new Set());
    const registeredHere = controllerAttributes.get(gcName)!;
    attributeRefs(src, 'gameplay_controller', gc);
    for (const aset of entries(get(gc, 'attributeSets'), 'name')) {
      const [setName, listed] = setEntry(aset);
      if (setName === null) {
        issues.push({ path: src, message: 'an attributeSets entry writes neither name nor set: it names no attribute set' });
        continue;
      }
      for (const member of setAttributes.get(setName) ?? []) registeredHere.add(member);
      expect(src, 'attributeSets.name', setName, 'attribute set');
      for (const [written, field] of listed) {
        // A listed attribute is checked above with every reference its schema marks;
        // `initial`, a tolerated spelling, is not in the schema.
        const attrName = field === 'attributeSets.initial' ? attribute(src, field, written) : bareName(written);
        // An attribute listed under a set must be declared by that set, not merely exist.
        const declared = setAttributes.get(setName);
        if (declared !== undefined && known.attribute.has(attrName) && !declared.has(attrName)) {
          issues.push({ path: src, message: `${field} '${pyStr(written)}' is not in attribute set '${pyStr(setName)}'` });
        }
      }
    }
    grants(src, 'abilities', entries(get(gc, 'abilities'), 'abilityClass'));
    for (const startup of entries(get(gc, 'startupEffects'), 'effectClass')) {
      expect(src, 'startupEffects.effectClass', get(startup, 'effectClass'), 'effect');
    }
    tags(src, 'ownedTags', get(gc, 'ownedTags'));
  }

  for (const [src, scene] of of('scene')) {
    attributeRefs(src, 'scene', scene);
    expectAll(src, 'extends', get(scene, 'extends'), 'scene');
    for (const placement of items(get(scene, 'placements'))) {
      expect(src, 'placements.controller', get(placement, 'controller'), 'controller');
      tags(src, 'placements.startupTags', get(placement, 'startupTags'));
      for (const startup of entries(get(placement, 'startupEffects'), 'effectClass')) {
        expect(src, 'placements.startupEffects.effectClass', get(startup, 'effectClass'), 'effect');
      }
      const controller = get(placement, 'controller');
      for (const written of Object.keys(mapping(get(placement, 'attributeOverrides')))) {
        const name = bareName(written);
        // An override sets a Base Value the instance has (§18.2); it cannot add one.
        const held = controllerAttributes.get(controller);
        if (held !== undefined && known.attribute.has(name) && !held.has(name)) {
          issues.push({
            path: src,
            message: `placements.attributeOverrides '${pyStr(name)}' is not registered by controller '${pyStr(controller)}' (§18.2)`,
          });
        }
      }
    }
    for (const region of items(get(scene, 'regions'))) {
      expectAll(src, 'regions.appliedEffects', get(region, 'appliedEffects'), 'effect');
      tags(src, 'regions.grantedTags', get(region, 'grantedTags'));
      const regionFilter = mapping(get(region, 'filter'));
      tags(src, 'regions.filter.requireTags', get(regionFilter, 'requireTags'));
      tags(src, 'regions.filter.excludeTags', get(regionFilter, 'excludeTags'));
    }
    for (const spawn of items(get(scene, 'spawnPoints'))) tags(src, 'spawnPoints.tags', get(spawn, 'tags'));
  }

  for (const [src, action] of of('input_action')) {
    tags(src, 'tags.actionTags', get(mapping(get(action, 'tags')), 'actionTags'));
  }

  for (const [src, aset] of of('input_action_set')) {
    expectAll(src, 'actions', get(aset, 'actions'), 'input action');
    const activation = mapping(get(aset, 'activationTags'));
    tags(src, 'activationTags.requiredTags', get(activation, 'requiredTags'));
    tags(src, 'activationTags.blockedTags', get(activation, 'blockedTags'));
  }

  const setActions = new Map<unknown, Set<unknown>>();
  for (const [, aset] of of('input_action_set')) {
    setActions.set(rootName(aset), new Set(items(get(aset, 'actions'))));
  }
  const actionTypes = new Map<unknown, unknown>();
  for (const [, action] of of('input_action')) actionTypes.set(rootName(action), get(action, 'valueType'));
  for (const [src, imap] of of('input_mapping')) {
    const setName = get(imap, 'actionSet');
    expect(src, 'actionSet', setName, 'input action set');
    for (const binding of items(get(imap, 'bindings'))) {
      const action = get(binding, 'action');
      expect(src, 'bindings.action', action, 'input action');
      // A mapping binds within its Action Set (§11.5), so the action must be a member.
      const members = setActions.get(setName);
      if (members && !members.has(action)) {
        issues.push({
          path: src,
          message: `bindings.action '${pyStr(action)}' is not in action set '${pyStr(setName)}'`,
        });
      }
      expectAll(src, 'bindings.modifiers', get(binding, 'modifiers'), 'input modifier');
      tags(src, 'bindings.tags.requiredTags', get(mapping(get(binding, 'tags')), 'requiredTags'));
      // §11.5: Forward and Backward compose Z, which an Axis2D action does not have.
      if (actionTypes.get(action) === 'Axis2D') {
        const composite = mapping(get(binding, 'compositeInputs'));
        for (const slot of ['forward', 'backward']) {
          if (slot in composite) {
            issues.push({
              path: src,
              message: `bindings.compositeInputs.${slot} is set for Axis2D action '${pyStr(action)}' (§11.5)`,
            });
          }
        }
      }
      // §11.5: a Digital or Axis1D binding takes one-component inputs; it does not read a vector's length.
      const type = actionTypes.get(action);
      if (type === 'Digital' || type === 'Axis1D') {
        for (const entry of items(get(binding, 'inputs'))) {
          const name = get(mapping(entry), 'input');
          if (typeof name === 'string' && VECTOR_INPUTS.includes(name)) {
            issues.push({
              path: src,
              message: `bindings.inputs names vector input '${name}' for ${type} action '${pyStr(action)}' (§11.5)`,
            });
          }
        }
      }
    }
  }

  // §11.5: at most one mapping per pair of actionSet and Platform, an absent Platform
  // counting as its own value; a runtime refuses every mapping of a repeated pair.
  const pairs = new Map<string, { setName: string; platform: string | null; sources: string[] }>();
  for (const [src, imap] of of('input_mapping')) {
    const setName = get(imap, 'actionSet');
    const platform = get(imap, 'platform') ?? null;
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

/**
 * Notes, not issues: each typed entity that has none of its type's root properties. The
 * checker assumes schema-valid input; such an entity (an old PascalCase one, say) would
 * otherwise pass with none of its references checked. Same order and text as the Python
 * checker's `notes`.
 */
export function referenceNotes(entities: Iterable<EntitySource>): ReferenceIssue[] {
  const byType = new Map<string | null, [string, Dict][]>();
  for (const { path, entity } of entities) {
    if (!isDict(entity)) continue;
    const type = schemaType(entity);
    if (!byType.has(type)) byType.set(type, []);
    byType.get(type)!.push([path, entity]);
  }
  const notes: ReferenceIssue[] = [];
  for (const [type, list] of byType) {
    const props = type !== null && Object.hasOwn(ROOT_PROPERTIES, type) ? ROOT_PROPERTIES[type] : undefined;
    if (!props) continue;
    for (const [src, doc] of list) {
      if (!props.some((p) => p in doc)) {
        notes.push({
          path: src,
          message: `none of the root properties of ${type} (is it schema-valid?); its references are not checked`,
        });
      }
    }
  }
  for (const [src, doc] of byType.get('gameplay_effect') ?? []) {
    for (const modifier of Array.isArray(doc.modifiers) ? doc.modifiers : []) {
      const m = isDict(modifier) ? modifier : {};
      const note = multiplyNote(m);
      if (note) notes.push({ path: src, message: `${String('name' in doc ? doc.name : doc.id)}: Multiply on ${String(m.attribute)} ${note}` });
    }
  }
  return notes;
}

/** The types whose root `id` is a tolerated spelling of `name` (§1.3). */
const ROOT_ID_TYPES = new Set([
  'attribute_set', 'curve', 'gameplay_ability', 'gameplay_controller', 'gameplay_effect',
  'gameplay_tag', 'input_action', 'input_action_set', 'input_modifier', 'scene',
]);
const BASE_VALUE_SPELLINGS = ['default', 'base', 'initial'];
const LOWER_OPERATIONS: Record<string, string> = { add: 'Add', addPost: 'AddPost', multiply: 'Multiply', override: 'Override' };

/**
 * Notes, not issues: one per tolerated spelling in `entities`, a spelling the format refuses
 * and the tools read because authors guess it (a root `id`, `op`, `multiply`, `attributes` as a mapping, a
 * `duration` group, ...). Each names what was written, where, and the format's spelling:
 * `gameplay_effect GE_Burn: 'op' at modifiers[0] is a tolerated spelling; the format's key is 'operation'`.
 * The forms the format teaches (a number magnitude, a plain name, ...) get none. Same words,
 * same order as `form_notes` in scripts/check_example_references.py.
 */
export function formNotes(entities: Iterable<EntitySource>): ReferenceIssue[] {
  const byType = new Map<string | null, [string, Dict][]>();
  for (const { path, entity } of entities) {
    if (!isDict(entity)) continue;
    const type = schemaType(entity);
    if (!byType.has(type)) byType.set(type, []);
    byType.get(type)!.push([path, entity]);
  }
  const notes: ReferenceIssue[] = [];
  for (const [kind, docs] of byType) {
    for (const [src, doc] of docs) {
      const note = (written: string, where: string, what: string, spelling: string) => {
        const name = rootName(doc);
        const title = name === null ? `${kind} (unnamed)` : `${kind} ${pyStr(name)}`;
        notes.push({
          path: src,
          message: `${title}: '${written}'${where ? ` at ${where}` : ''} is a tolerated spelling; the format's ${what} ${what === 'keys' ? 'are' : 'is'} ${spelling}`,
        });
      };
      if (kind !== null && ROOT_ID_TYPES.has(kind) && 'id' in doc && !('name' in doc)) note('id', '', 'key', "'name'");
      if (kind === 'attribute_set') {
        const attributes = doc.attributes;
        let listed: [string, unknown][];
        if (isDict(attributes)) {
          note('attributes', '', 'form', "a list of attributes, each with its 'name'");
          listed = Object.entries(attributes).map(([k, v]) => [`attributes.${k}`, v]);
        } else {
          listed = items(attributes).map((a, i) => [`attributes[${i}]`, a]);
        }
        for (const [where, attribute] of listed) {
          for (const key of BASE_VALUE_SPELLINGS) {
            if (isDict(attribute) && key in attribute && !('defaultBaseValue' in attribute)) note(key, where, 'key', "'defaultBaseValue'");
          }
        }
      }
      if (kind === 'gameplay_controller') {
        items(doc.attributeSets).forEach((entry, i) => {
          if (!isDict(entry)) return;
          if ('set' in entry && !('name' in entry)) note('set', `attributeSets[${i}]`, 'key', "'name'");
          if (isDict(entry.initial) && !('attributes' in entry)) note('initial', `attributeSets[${i}]`, 'key', "'attributes'");
        });
      }
      if (kind === 'gameplay_tag') {
        items(doc.tags).forEach((entry, i) => {
          if (isDict(entry) && 'name' in entry && !('tag' in entry)) note('name', `tags[${i}]`, 'key', "'tag'");
        });
      }
      if (kind === 'gameplay_effect') {
        if (isDict(doc.duration) && !('type' in doc.duration)) note('duration', '', 'keys', "'durationPolicy' and 'duration'");
        if (isDict(doc.period) && 'seconds' in doc.period && !('period' in doc.period)) note('seconds', 'period', 'key', "'period'");
        items(doc.modifiers).forEach((modifier, i) => {
          if (!isDict(modifier)) return;
          const key = 'operation' in modifier ? 'operation' : 'op';
          if (key === 'op' && 'op' in modifier) note('op', `modifiers[${i}]`, 'key', "'operation'");
          const value = modifier[key];
          if (typeof value === 'string' && Object.hasOwn(LOWER_OPERATIONS, value)) note(value, `modifiers[${i}].${key}`, 'value', `'${LOWER_OPERATIONS[value]}'`);
        });
      }
    }
  }
  return notes;
}

/** A number, or a ScalableFloat's value when it has no curve; else null. */
function staticMagnitude(magnitude: unknown): number | null {
  if (typeof magnitude === 'number') return magnitude;
  if (isDict(magnitude) && magnitude.type === 'ScalableFloat' && !('curve' in magnitude) && typeof magnitude.value === 'number') {
    return magnitude.value;
  }
  return null;
}

/**
 * A Multiply magnitude is a factor (§5.3). Three static values are most likely data written
 * for the earlier reading (the change, not the factor). The number is not printed: Python and JavaScript print
 * it differently. `op` is a tolerated spelling of `operation`, and `multiply` is `Multiply` (§9.4).
 */
function multiplyNote(modifier: Dict): string | null {
  const operation = 'operation' in modifier ? modifier.operation : modifier.op;
  if (operation !== 'Multiply' && operation !== 'multiply') return null;
  const f = staticMagnitude(modifier.magnitude);
  if (f === null) return null;
  if (f < 0) return 'has a negative factor: the value changes sign. A cut is written below 1 (0.75 for -25%)';
  if (f === 0) return 'has factor 0: the value is 0 while the effect applies. No change is 1';
  if (f === 1) return 'has factor 1: it changes nothing. +100% is 2';
  return null;
}

/** `path: message`, the line format the Python checker prints. */
export function formatIssue(issue: ReferenceIssue): string {
  return `${issue.path}: ${issue.message}`;
}
