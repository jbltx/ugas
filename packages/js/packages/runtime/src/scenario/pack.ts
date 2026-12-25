// The `pack` world of a core conformance scenario (conformance/core/README.md, "pack"): a
// controller built from real entity files, given as a loaded `Game`. The README's conversions live
// here; the runtime itself (controllerFromConfig, normalizeEffect) never drops behaviour.
import { schemaType } from '@ugas/spec/references';
import { UgasError, wrongKind } from '../errors.ts';
import { longEntry, type Entity, type Game, type Issue } from '../game.ts';
import type { ControllerOptions, GameplayController } from '../gc/controller.ts';
import { controllerFromConfig } from '../gc/from-config.ts';
import { ScenarioError, type CoreScenario } from './types.ts';

export interface PackSpec {
  name: string;
  controller: string;
  attributes?: string[];
  base_values?: Record<string, number>;
  startup_effects?: boolean;
}

/**
 * Fields converted to the neutral shape, and fields that cannot change one controller's attribute or tag state.
 * `area` is kept: an apply entry of such an effect hits what its query returns, from the entry's
 * target (README, "Several controllers"); the reference adapter's refusal is its own limit.
 */
const CONVERTED = new Set(['name', 'durationPolicy', 'duration', 'period', 'modifiers', 'grantedTags',
  'applicationRequiredTags', 'applicationBlockedTags', 'executionPolicy', 'maxInstances', 'overflowPolicy', 'priority', 'grantedAbilities', 'area',
  // `executions` names host code (§9.5); one nobody registered is refused when it runs (`unknown-calculation`).
  'executions',
  // Cue tags (§12.4): notifications only, observed by a `cues` or `active_cues` check.
  'gameplayCues',
  // Removal on application (§9.1): `effectTags` is never granted, only read to match a removal.
  'effectTags', 'removeEffectsWithTags',
  // Applied at an expiry (§9.2): names of effects of the pack, resolved when the instance expires.
  'expirationEffects']);
const INERT = new Set(['$schema', 'kind', 'metadata']);
const ATTRIBUTE_BASED = new Set(['type', 'backingAttribute', 'source', 'coefficient',
  'preMultiplyAdditive', 'postMultiplyAdditive', 'snapshot']);

/** Two entities of one type with one `name`: the README finds entities by type (`kind` or `$schema`) and `name`, so a pack must not have them. */
export function duplicateNames(game: Game): Issue[] {
  const seen = new Set<string>();
  const issues: Issue[] = [];
  for (const { path, entity } of game.entities) {
    if (typeof entity.name !== 'string') continue;
    const type = schemaType(entity);
    const key = `${type}#${entity.name}`;
    if (seen.has(key)) issues.push({ path, message: `two entities of ${type} named ${JSON.stringify(entity.name)}` });
    seen.add(key);
  }
  return issues;
}

/** What the driver gives a controller it creates: its group, anchor, and `team` (engine part "Several controllers"). */
export type PackPlacement = Pick<ControllerOptions, 'group' | 'anchor' | 'team'>;

/**
 * Builds one of the scenario's controllers from `game`, applying the README's rules: the single
 * `pack` controller, or one `pack.controllers` entry given as `spec`. `pack.name` only labels
 * messages. Throws a `ScenarioError` for a name the game does not have, and a `not-implemented`
 * `UgasError` for what the README says the adapter refuses.
 */
export function packController(s: CoreScenario, game: Game, spec: PackSpec = s.pack as unknown as PackSpec,
  placement: PackPlacement = {}): GameplayController {
  const where = `${s.id}: pack ${JSON.stringify(spec.name)}`;
  const missing = (why: string): never => {
    throw new ScenarioError('scenario-missing', `${where}: ${why}`);
  };
  const refuse = (why: string): never => {
    throw new UgasError('not-implemented', `${where}: ${why}`);
  };
  const config = game.byType.gameplay_controller?.[spec.controller] ?? missing(`no controller named ${JSON.stringify(spec.controller)}`);
  const startupEffects = spec.startup_effects ?? true;
  const options = {
    ...(spec.attributes ? { attributes: spec.attributes } : {}),
    ...(spec.base_values ? { baseValues: spec.base_values } : {}),
  };

  // The scenario's attribute names must be the controller's.
  const registered = new Set(controllerFromConfig(game, spec.controller,
    { startupEffects: false, grantAbilities: false, effects: [] }).attributeNames);
  for (const n of [...(spec.attributes ?? []), ...Object.keys(spec.base_values ?? {})])
    if (!registered.has(n)) missing(`controller ${JSON.stringify(spec.controller)} has no attribute ${JSON.stringify(n)}`);

  // The attributes in scope, with their bounds and Base Values, from the runtime itself (it also
  // checks that a restriction is closed).
  const probe = controllerFromConfig(game, spec.controller, { ...options, startupEffects: false, grantAbilities: false, effects: [] });
  const scope = new Set(probe.attributeNames);

  const used = new Set<string>();
  const startupOrder: string[] = [];
  if (startupEffects)
    for (const short of (config.startupEffects ?? []) as unknown[]) {
      const entry = longEntry(short, 'effectClass') as Entity | null;
      if (typeof entry?.effectClass !== 'string')
        throw new UgasError('data-refused', `${where}: startup effect entry ${JSON.stringify(entry)} names no effectClass`);
      used.add(entry.effectClass);
      startupOrder.push(entry.effectClass);
    }
  const appliedLater = new Set<string>();
  for (const e of s.timeline) if (e.apply !== undefined) { used.add(e.apply); appliedLater.add(e.apply); }
  for (const e of s.expect) if (e.check === 'affordable') { used.add(e.cost); appliedLater.add(e.cost); }

  const effects = [...used].sort().map((name) => {
    const doc = game.byType.gameplay_effect?.[name] ?? missing(`no effect named ${JSON.stringify(name)}`);
    const wrong = wrongKind(doc, 'gameplay_effect', 'an effect');
    if (wrong) throw new UgasError('data-refused', `${where}: effect ${JSON.stringify(name)}: kind: ${wrong}`);
    const refused = Object.keys(doc).filter((k) => !CONVERTED.has(k) && !INERT.has(k)).sort();
    if (refused.length)
      refuse(`effect ${JSON.stringify(name)} uses ${refused.join(', ')}, which a core scenario cannot model (an engine seam or a multi-controller feature)`);
    const effect: Entity = Object.fromEntries(Object.entries(doc).filter(([k]) => CONVERTED.has(k)));
    // Modifiers on attributes outside the scope are dropped: bounds are closed over the scope, and
    // AttributeBased backing attributes are checked below, so they cannot reach an in-scope one.
    effect.modifiers = ((doc.modifiers ?? []) as Entity[]).filter((m) => scope.has(m.attribute));
    return effect;
  });

  // The README accepts an AttributeBased magnitude only when it is constant for the whole
  // scenario. The runtime still evaluates it; this only refuses what the corpus cannot pin. It is a
  // limit of the reference adapter, so it does not apply to series E (README, "Engine parts").
  const written = new Set(effects.flatMap((e) => (e.modifiers as Entity[]).map((m) => m.attribute as string)));
  const settled = settledAtStartup(game, effects, startupOrder, appliedLater);
  for (const e of s.series === 'E' ? [] : effects)
    for (const m of e.modifiers as Entity[]) {
      const mag = m.magnitude;
      if (typeof mag !== 'object' || mag === null || mag.type !== 'AttributeBased') continue;
      const at = `${e.name} on ${m.attribute}`;
      const extra = Object.keys(mag).filter((k) => !ATTRIBUTE_BASED.has(k));
      if (extra.length || !scope.has(mag.backingAttribute))
        refuse(`${at}: cannot model AttributeBased magnitude ${JSON.stringify(mag)} (backing attribute must be in the scenario's attributes)`);
      if (written.has(mag.backingAttribute) && !settled(mag.backingAttribute, e))
        refuse(`${at}: backing attribute ${JSON.stringify(mag.backingAttribute)} is modified by an effect of this scenario; a live magnitude is not pinned by the corpus`);
      const clamp = registeredClamping(game, config, mag.backingAttribute) ?? {};
      if (typeof clamp.min === 'string' || typeof clamp.max === 'string')
        refuse(`${at}: backing attribute ${JSON.stringify(mag.backingAttribute)} has an attribute-referenced bound`);
    }

  // An ability's cost, cooldown and task effects are the pack's own entities. The runtime reads the
  // cost and cooldown's DurationPolicy and grantedTags when it grants (§8.3), and normalizes an
  // effect only when it first applies it.
  const effectDocs = game.byType.gameplay_effect ?? {};
  return controllerFromConfig(game, spec.controller, {
    ...options, ...placement, startupEffects, effects,
    resolveEffect: (name: string) => (Object.hasOwn(effectDocs, name) ? effectDocs[name] : undefined),
  });
}

/** Fields of an effect that leave a startup application in place for the whole scenario. */
const PERMANENT = new Set(['name', 'durationPolicy', 'modifiers', 'gameplayCues', ...INERT]);

/**
 * Whether an attribute's value is fixed from tick 0, so an AttributeBased magnitude reading it is
 * constant for the scenario although effects write it. Every effect of the scenario writing it must
 * be a startup effect of the controller that nothing else applies (no timeline `apply`, no
 * `affordable` cost, no ability, no expiry), Instant or an Infinite one nothing can remove or
 * inhibit (only the PERMANENT fields, so no tags to match, no requirements, no stacking, no period),
 * with static magnitudes only. The reader must not be one of them, and when the reader is itself a
 * startup effect it must come after the last of them (the controller applies them at its creation,
 * before tick 0 and any timeline step, in declared order).
 */
function settledAtStartup(game: Game, effects: Entity[], startupOrder: string[], appliedLater: Set<string>) {
  const elsewhere = (name: string): boolean => {
    const needle = JSON.stringify(name);
    if (Object.values(game.byType.gameplay_ability ?? {}).some((a) => JSON.stringify(a).includes(needle))) return true;
    return Object.values(game.byType.gameplay_effect ?? {})
      .some((d) => d.expirationEffects !== undefined && JSON.stringify(d.expirationEffects).includes(needle));
  };
  const isStatic = (mag: unknown): boolean => (typeof mag === 'number')
    || (typeof mag === 'object' && mag !== null && (mag as Entity).type === 'ScalableFloat'
      && typeof (mag as Entity).value === 'number' && Object.keys(mag).every((k) => k === 'type' || k === 'value'));
  return (attribute: string, reader: Entity): boolean => {
    const writers = effects.filter((e) => (e.modifiers as Entity[]).some((m) => m.attribute === attribute));
    let last = -1;
    for (const w of writers) {
      const name = w.name as string;
      if (w === reader || !startupOrder.includes(name) || appliedLater.has(name) || elsewhere(name)) return false;
      const doc = game.byType.gameplay_effect?.[name] ?? {};
      if (doc.durationPolicy !== 'Instant' && doc.durationPolicy !== 'Infinite') return false;
      if (!Object.keys(doc).every((k) => PERMANENT.has(k))) return false;
      if (!((doc.modifiers ?? []) as Entity[]).every((m) => isStatic(m.magnitude))) return false;
      last = Math.max(last, startupOrder.lastIndexOf(name));
    }
    const first = startupOrder.indexOf(reader.name as string);
    return first === -1 || first > last;
  };
}

/** The `min` and `max` of an attribute, from the registered set that declares it. */
function registeredClamping(game: Game, config: Entity, attribute: string): { min?: unknown; max?: unknown } | undefined {
  for (const reg of ((config.attributeSets ?? []) as unknown[]).map((r) => longEntry(r, 'name') as Entity))
    for (const a of (game.byType.attribute_set?.[reg.name]?.attributes ?? []) as Entity[])
      if (a.name === attribute) return { min: a.min, max: a.max };
  return undefined;
}
