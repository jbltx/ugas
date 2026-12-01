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
  | 'region'
  | 'input action'
  | 'input action set'
  | 'input modifier';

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
  'BlockEffectsWithTags',
  'RemoveEffectsWithTags',
  'GameplayCues',
];
/** Every $schema basename the checker knows how to read (the 12 UGAS schemas). */
const KNOWN_SCHEMAS = new Set<string | null>([
  'attribute',
  'attribute_set',
  'gameplay_effect',
  'gameplay_ability',
  'gameplay_tag',
  'gameplay_controller',
  'scene',
  'snapshot',
  'input_action',
  'input_action_set',
  'input_mapping',
  'input_modifier',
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
];

const isDict = (v: unknown): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v);
const items = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const mapping = (v: unknown): Dict => (isDict(v) ? v : {});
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

  const attributes: [string, unknown][] = [...of('attribute')];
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
    region: new Set(of('scene').flatMap(([, scene]) => items(get(scene, 'Regions')).map((r) => get(r, 'Name')))),
    'input action': names('input_action'),
    'input action set': names('input_action_set'),
    'input modifier': names('input_modifier'),
  };
  const registered = new Set<unknown>();
  for (const [, reg] of of('gameplay_tag')) {
    for (const t of items(get(reg, 'Tags'))) registered.add(get(t, 'Tag'));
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
    for (const t of items(get(reg, 'Tags'))) tagSources.push([src, get(t, 'Tag')]);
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

  for (const [src, effect] of of('gameplay_effect')) {
    magnitude(src, 'Duration', get(effect, 'Duration'));
    for (const mod of items(get(effect, 'Modifiers'))) {
      expect(src, 'Modifiers.Attribute', get(mod, 'Attribute'), 'attribute');
      magnitude(src, 'Modifiers.Magnitude', get(mod, 'Magnitude'));
    }
    grants(src, 'GrantedAbilities', get(effect, 'GrantedAbilities'));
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

  /** Every task inside a task's Params.Tasks (WaitAny children), depth-first. */
  const nestedTasks = (task: Dict): Dict[] => {
    const found: Dict[] = [];
    for (const raw of items(get(mapping(get(task, 'Params')), 'Tasks'))) {
      const child = mapping(raw);
      found.push(child);
      found.push(...nestedTasks(child));
    }
    return found;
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
    for (const field of ABILITY_TAG_FIELDS) {
      tags(src, `Tags.${field}`, get(mapping(get(ability, 'Tags')), field));
    }
    taskRefs(src, get(ability, 'Tasks'));
    // §17.3: the radius task has already chosen the targets, so the effect it applies
    // must not declare an Area of its own.
    for (const task of items(get(ability, 'Tasks')).flatMap((top) => [mapping(top), ...nestedTasks(mapping(top))])) {
      if (get(task, 'Type') !== 'ApplyEffectToActorsInRadius') continue;
      const appliedName = get(mapping(get(task, 'Params')), 'EffectClass');
      const applied = appliedName !== null ? effectsByName.get(appliedName) : undefined;
      if (applied !== undefined && get(applied, 'Area') !== null) {
        issues.push({
          path: src,
          message:
            `Tasks: ApplyEffectToActorsInRadius applies '${pyStr(get(applied, 'Name'))}', ` +
            'which declares its own Area (§17.3)',
        });
      }
    }
    // §10.8: a removal by Id names an ApplyEffectToOwner task of the same ability, and
    // an Id is used by one such task only.
    const flat = items(get(ability, 'Tasks')).flatMap((top) => [mapping(top), ...nestedTasks(mapping(top))]);
    const appliedIds = new Set<unknown>();
    for (const task of flat) {
      const taskId = get(mapping(get(task, 'Params')), 'Id');
      if (get(task, 'Type') === 'ApplyEffectToOwner' && taskId !== null) {
        if (appliedIds.has(taskId)) {
          issues.push({
            path: src,
            message: `Tasks.Params.Id '${pyStr(taskId)}' is used by more than one ApplyEffectToOwner task`,
          });
        }
        appliedIds.add(taskId);
      }
    }
    for (const task of flat) {
      const taskId = get(mapping(get(task, 'Params')), 'Id');
      if (get(task, 'Type') === 'RemoveEffectFromOwner' && taskId !== null && !appliedIds.has(taskId)) {
        issues.push({
          path: src,
          message: `Tasks.Params.Id '${pyStr(taskId)}' names no ApplyEffectToOwner task of this ability`,
        });
      }
    }
    // §8.4 Deferred Commit: one CommitAbility, at the top level, and nothing that
    // applies or removes an effect before it.
    const sequence = items(get(ability, 'Tasks')).map(mapping);
    const commits = sequence.flatMap((task, i) => (get(task, 'Type') === 'CommitAbility' ? [i] : []));
    if (sequence.some((top) => nestedTasks(top).some((task) => get(task, 'Type') === 'CommitAbility'))) {
      issues.push({
        path: src,
        message: 'Tasks: CommitAbility must be at the top level of the sequence, not inside WaitAny (§8.4)',
      });
    }
    if (commits.length > 1) issues.push({ path: src, message: 'Tasks: more than one CommitAbility task (§8.4)' });
    for (const top of commits.length ? sequence.slice(0, commits[0]) : []) {
      for (const task of [top, ...nestedTasks(top)]) {
        if ('EffectClass' in mapping(get(task, 'Params'))) {
          issues.push({
            path: src,
            message: `Tasks: '${pyStr(get(task, 'Type'))}' applies or removes an effect before CommitAbility (§8.4)`,
          });
        }
      }
    }
  }

  const setAttributes = new Map<unknown, Set<unknown>>();
  for (const [, aset] of of('attribute_set')) {
    setAttributes.set(get(aset, 'Name'), new Set(items(get(aset, 'Attributes')).map((a) => get(a, 'Name'))));
  }
  const attributeSets = (src: string, values: unknown) => {
    for (const aset of items(values)) {
      const setName = get(aset, 'Name');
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
  };

  for (const [src, gc] of of('gameplay_controller')) {
    attributeSets(src, get(gc, 'AttributeSets'));
    grants(src, 'GrantedAbilities', get(gc, 'GrantedAbilities'));
    for (const startup of items(get(gc, 'StartupEffects'))) {
      expect(src, 'StartupEffects.EffectClass', get(startup, 'EffectClass'), 'effect');
    }
    tags(src, 'OwnedTags', get(gc, 'OwnedTags'));
  }

  const scenesByName = new Map<unknown, unknown>();
  for (const [, scene] of of('scene')) scenesByName.set(get(scene, 'Name'), scene);

  /**
   * The scenes a scene composes, parents first, each once (§18.5), and the first Extends
   * cycle met on the way (null when there is none).
   */
  const composed = (scene: unknown): [unknown[], unknown[] | null] => {
    const order: unknown[] = [];
    let cycle: unknown[] | null = null;
    const trail: unknown[] = [];
    const visit = (node: unknown) => {
      const name = get(node, 'Name');
      if (trail.includes(name)) {
        if (cycle === null) cycle = [...trail.slice(trail.indexOf(name)), name];
        return;
      }
      if (order.includes(node)) return;
      trail.push(name);
      for (const parent of items(get(node, 'Extends'))) {
        if (scenesByName.has(parent)) visit(scenesByName.get(parent));
      }
      trail.pop();
      order.push(node);
    };
    visit(scene);
    return [order, cycle];
  };

  for (const [src, scene] of of('scene')) {
    expectAll(src, 'Extends', get(scene, 'Extends'), 'scene');
    for (const placement of items(get(scene, 'Placements'))) {
      expect(src, 'Placements.Controller', get(placement, 'Controller'), 'controller');
      tags(src, 'Placements.StartupTags', get(placement, 'StartupTags'));
      expectAll(src, 'Placements.StartupEffects', get(placement, 'StartupEffects'), 'effect');
      expectAll(src, 'Placements.AttributeOverrides', Object.keys(mapping(get(placement, 'AttributeOverrides'))), 'attribute');
    }
    for (const region of items(get(scene, 'Regions'))) {
      expectAll(src, 'Regions.AppliedEffects', get(region, 'AppliedEffects'), 'effect');
      tags(src, 'Regions.GrantedTags', get(region, 'GrantedTags'));
      const regionFilter = mapping(get(region, 'Filter'));
      tags(src, 'Regions.Filter.RequireTags', get(regionFilter, 'RequireTags'));
      tags(src, 'Regions.Filter.ExcludeTags', get(regionFilter, 'ExcludeTags'));
    }
    for (const spawn of items(get(scene, 'SpawnPoints'))) tags(src, 'SpawnPoints.Tags', get(spawn, 'Tags'));
    // §18.5: composition is additive, so an Extends cycle, or an InstanceId or region Name
    // used twice in the composed scene, has no winner.
    const [parts, cycle] = composed(scene);
    if (cycle !== null) {
      issues.push({ path: src, message: `Extends forms a cycle: ${cycle.map(pyStr).join(' -> ')}` });
    }
    for (const [label, key, field] of [
      ['Placements.InstanceId', 'Placements', 'InstanceId'],
      ['Regions.Name', 'Regions', 'Name'],
    ]) {
      const seen = new Map<unknown, unknown>();
      for (const part of parts) {
        for (const entry of items(get(part, key))) {
          const value = get(mapping(entry), field);
          if (value === null) continue;
          if (seen.has(value)) {
            issues.push({
              path: src,
              message:
                `${label} '${pyStr(value)}' is used twice in the composed scene ` +
                `(in '${pyStr(seen.get(value))}' and '${pyStr(get(part, 'Name'))}')`,
            });
          } else {
            seen.set(value, get(part, 'Name'));
          }
        }
      }
    }
  }

  for (const [src, snapshot] of of('snapshot')) {
    const sceneName = get(snapshot, 'Scene');
    let placed: Set<unknown> | null = null;
    if (sceneName !== null) {
      expect(src, 'Scene', sceneName, 'scene');
      if (scenesByName.has(sceneName)) {
        placed = new Set();
        for (const part of composed(scenesByName.get(sceneName))[0]) {
          for (const placement of items(get(part, 'Placements'))) placed.add(get(mapping(placement), 'InstanceId'));
        }
      }
    }
    duplicates(
      'snapshot instance',
      items(get(snapshot, 'Instances')).map((instance) => [src, get(mapping(instance), 'InstanceId')]),
    );
    for (const instance of items(get(snapshot, 'Instances'))) {
      const instanceId = get(instance, 'InstanceId');
      expect(src, 'Instances.Controller', get(instance, 'Controller'), 'controller');
      // §14.4: a Placed record restores a placement of the scene it was captured from.
      const origin = isDict(instance) && instance.Origin !== undefined ? instance.Origin : 'Placed';
      if (placed !== null && origin === 'Placed' && !placed.has(instanceId)) {
        issues.push({
          path: src,
          message: `Instances.InstanceId '${pyStr(instanceId)}' is not a placement of scene '${pyStr(sceneName)}'`,
        });
      }
      attributeSets(src, get(instance, 'AttributeSets'));
      grants(src, 'Instances.GrantedAbilities', get(instance, 'GrantedAbilities'));
      tags(src, 'Instances.StartupTags', get(instance, 'StartupTags'));
      expectAll(src, 'Instances.Regions', get(instance, 'Regions'), 'region');
      for (const active of items(get(instance, 'ActiveEffects'))) {
        expect(src, 'ActiveEffects.EffectClass', get(active, 'EffectClass'), 'effect');
        if (get(active, 'SourceAbility') !== null) {
          expect(src, 'ActiveEffects.SourceAbility', get(active, 'SourceAbility'), 'ability');
        }
        if (get(active, 'Region') !== null) expect(src, 'ActiveEffects.Region', get(active, 'Region'), 'region');
        // Keys are Source.<Attribute> or Target.<Attribute> (§14.3).
        expectAll(
          src,
          'ActiveEffects.CapturedAttributes',
          Object.keys(mapping(get(active, 'CapturedAttributes'))).map((key) => {
            const dot = key.indexOf('.');
            return dot < 0 ? '' : key.slice(dot + 1);
          }),
          'attribute',
        );
        tags(src, 'ActiveEffects.SetByCallerMagnitudes', Object.keys(mapping(get(active, 'SetByCallerMagnitudes'))));
      }
    }
    if (placed !== null) {
      for (const destroyed of items(get(snapshot, 'Destroyed'))) {
        if (!placed.has(destroyed)) {
          issues.push({
            path: src,
            message: `Destroyed '${pyStr(destroyed)}' is not a placement of scene '${pyStr(sceneName)}'`,
          });
        }
      }
    }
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
    }
  }

  if (tagUses.length && registered.size === 0) {
    issues.push({
      path: scope === undefined ? '' : `${scope}/`,
      message: 'examples use tags but no tag registry was found',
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
