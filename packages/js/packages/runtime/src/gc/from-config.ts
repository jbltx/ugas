// A Gameplay Controller created from a `gameplay_controller` configuration (§4.3, §4.6, §6.2).
import { errorCode, isDataErrorCode, rethrown, UgasError, wrongKind } from '../errors.ts';
import { gameCurves, longEntry, type Entity, type Game } from '../game.ts';
import type { AttributeDefinition } from './attributes.ts';
import { GameplayController, type ControllerOptions } from './controller.ts';

export interface ControllerFromConfigOptions {
  /** Base Values applied after the configuration's own. */
  baseValues?: Readonly<Record<string, number>>;
  /** Default true: apply the configuration's `startupEffects` at t = 0, in declared order, each at its `level`. */
  startupEffects?: boolean;
  /**
   * Effect definitions to register instead of the game's own (raw entities or normalised).
   * Without it, the game's `gameplay_effect` entities are looked up by `name` when first applied.
   */
  effects?: readonly unknown[];
  /** Looks up an effect missing from `effects` (used with `effects`; without `effects` the game's own are looked up). */
  resolveEffect?: (name: string) => unknown;
  /** Default true: grant the configuration's `abilities`, in declared order, with their `level` and `inputId`. */
  grantAbilities?: boolean;
  /** Restrict the controller to these attributes. A bound on a dropped attribute throws. */
  attributes?: readonly string[];
  /**
   * Passed to the controller: its group, anchor and `team` (§9.3 rule 4, §17.1, §17.2). A `team`
   * given here replaces the configuration's `team` (§17.2 "Team model" rule 1).
   */
  /** Without a group, the controller reads the game's `curve` entities (§9.4.2); a group brings its own. */
  group?: ControllerOptions['group'];
  anchor?: ControllerOptions['anchor'];
  /** Passed to the controller: its anchor's orientation (§17.1). */
  orientation?: ControllerOptions['orientation'];
  team?: string;
  /** The Seed of the controller stream (§9.5 rule 5, `ControllerOptions.seed`). */
  seed?: string;
}

const isObj = (v: unknown): v is Entity => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Builds a controller from the configuration named `controllerName` (§4.3):
 * 1. its attributes are those of the attribute sets it registers, in set then declaration order, at
 *    the set's `defaultBaseValue` unless the configuration gives a `baseValue`, with the set's
 *    `min` and `max`;
 * 2. its `ownedTags` are one grant of a generated Infinite effect (§9.7);
 * 3. its `startupEffects` are applied at t = 0, in declared order, each at its entry's `level`
 *    (1 when none, §4.6, §9.9);
 * 4. its `abilities` are granted in declared order, keeping `level` and `inputId` on the
 *    grant; the game's `gameplay_ability` entities are looked up by `abilityClass`. An ability this
 *    runtime refuses (an extension task type, §10.7; a cost or cooldown of the wrong kind, §8.3; an
 *    `abilityClass` the game does not define) does not stop the initialisation: the controller
 *    is created without it and lists it in `refusedGrants()` (§4.3);
 * 5. the `grantedAbilities` of each game effect that grants are read: an entry whose ability the
 *    runtime refuses is listed in `refusedGrants()` once, with its `effect` (§9.8 rule 7).
 * Throws on anything it cannot resolve, naming the configuration.
 */
export function controllerFromConfig(game: Game, controllerName: string, options: ControllerFromConfigOptions = {}): GameplayController {
  const where = `controller ${JSON.stringify(controllerName)}`;
  const fail = (why: string, cause?: unknown): never => {
    throw cause === undefined ? new UgasError('data-refused', `${where}: ${why}`) : rethrown(`${where}: ${why}`, cause);
  };
  const config = game.byType.gameplay_controller?.[controllerName];
  if (!config) return fail('no gameplay_controller configuration with this name');
  const wrongConfig = wrongKind(config, 'gameplay_controller', 'a controller configuration');
  if (wrongConfig) fail(`kind: ${wrongConfig}`);
  const sets = game.byType.attribute_set ?? {};

  const attributes = new Map<string, AttributeDefinition>();
  const registrations: unknown = config.attributeSets ?? [];
  if (!Array.isArray(registrations)) return fail('attributeSets must be a list');
  // §4.6: a string entry is its long form, so every check below is the long form's.
  registrations.forEach((short: unknown, i) => {
    const reg = longEntry(short, 'name');
    if (!isObj(reg) || typeof reg.name !== 'string') return fail(`attributeSets[${i}] names no set`);
    const set = sets[reg.name];
    if (!set) return fail(`attributeSets[${i}]: no attribute_set named ${JSON.stringify(reg.name)}`);
    const wrongSet = wrongKind(set, 'attribute_set', 'an attribute set');
    if (wrongSet) fail(`attribute set ${JSON.stringify(reg.name)}: kind: ${wrongSet}`);
    for (const dep of (set.dependencies ?? []) as string[])
      if (!sets[dep]) fail(`attribute set ${JSON.stringify(reg.name)} depends on unknown set ${JSON.stringify(dep)} (§6.4)`);
    const own = new Set<string>();
    for (const a of set.attributes as Entity[]) {
      if (attributes.has(a.name)) fail(`attribute ${JSON.stringify(a.name)} is declared by two registered sets`);
      const def: AttributeDefinition = { name: a.name, baseValue: a.defaultBaseValue };
      if (a.min !== undefined) def.min = a.min;
      if (a.max !== undefined) def.max = a.max;
      attributes.set(a.name, def);
      own.add(a.name);
    }
    const overrides: unknown = reg.attributes ?? [];
    if (!Array.isArray(overrides)) return fail(`attributeSets[${i}].attributes must be a list`);
    for (const o of overrides) {
      if (!isObj(o) || typeof o.name !== 'string') return fail(`attributeSets[${i}].attributes: an entry names no attribute`);
      if (!own.has(o.name)) fail(`attributeSets[${i}] sets ${JSON.stringify(o.name)}, which set ${JSON.stringify(reg.name)} does not declare`);
      if (o.baseValue !== undefined) {
        if (typeof o.baseValue !== 'number' || !Number.isFinite(o.baseValue)) fail(`${o.name}: baseValue must be a finite number`);
        attributes.get(o.name)!.baseValue = o.baseValue;
      }
    }
  });

  for (const [name, value] of Object.entries(options.baseValues ?? {})) {
    const def = attributes.get(name);
    if (!def) fail(`baseValues names unknown attribute ${JSON.stringify(name)}`);
    def!.baseValue = value;
  }

  let list = [...attributes.values()];
  if (options.attributes) {
    const keep = new Set(options.attributes);
    for (const n of keep) if (!attributes.has(n)) fail(`attributes names unknown attribute ${JSON.stringify(n)}`);
    list = list.filter((a) => keep.has(a.name));
    for (const a of list)
      for (const b of [a.min, a.max])
        if (typeof b === 'string' && !keep.has(b))
          fail(`attribute ${JSON.stringify(a.name)} is bounded by ${JSON.stringify(b)}, which the restriction drops`);
  }

  // §4.6: startup effects are `startupEffects`; the old `activeEffects` key is refused, not read.
  if (config.activeEffects !== undefined) fail('activeEffects is not a configuration field: startup effects are startupEffects (§4.6)');

  const ownedTags: unknown = config.ownedTags ?? [];
  if (!Array.isArray(ownedTags) || !ownedTags.every((t) => typeof t === 'string')) return fail('ownedTags must be a list of tags');

  // §4.6, §17.2: the configuration's `team`, unless the creator names another. The controller
  // checks it is a non-empty string.
  const team: unknown = options.team ?? config.team;
  if (team !== undefined && typeof team !== 'string') return fail(`team must be a non-empty string, got ${JSON.stringify(team)}`);

  const effects = game.byType.gameplay_effect ?? {};
  const abilities = game.byType.gameplay_ability ?? {};
  const gc = new GameplayController({
    attributes: list,
    ownedTags,
    ...(options.effects
      ? { effects: options.effects, ...(options.resolveEffect && { resolveEffect: options.resolveEffect }) }
      : { resolveEffect: (name: string) => (Object.hasOwn(effects, name) ? effects[name] : undefined) }),
    resolveAbility: (name: string) => (Object.hasOwn(abilities, name) ? abilities[name] : undefined),
    ...(options.group ? { group: options.group } : { curves: gameCurves(game) }),
    ...(options.anchor && { anchor: options.anchor }),
    ...(options.orientation && { orientation: options.orientation }),
    ...(team !== undefined && { team }),
    ...(options.seed !== undefined && { seed: options.seed }),
  });

  if (options.grantAbilities ?? true) {
    const granted: unknown = config.abilities ?? [];
    if (!Array.isArray(granted)) return fail('abilities must be a list');
    granted.forEach((short: unknown, i) => {
      const entry = longEntry(short, 'abilityClass');
      if (!isObj(entry) || typeof entry.abilityClass !== 'string') return fail(`abilities[${i}] names no abilityClass`);
      const level = entry.level ?? 1;
      if (typeof level !== 'number' || !Number.isFinite(level)) fail(`abilities[${i}].level must be a number`);
      if (entry.inputId !== undefined && typeof entry.inputId !== 'string') fail(`abilities[${i}].inputId must be a string`);
      // A refusal returns null and is recorded on the controller; only a programming error throws.
      try {
        gc.grantAbility(entry.abilityClass, { level: level as number, ...(entry.inputId !== undefined && { inputId: entry.inputId as string }) });
      } catch (e) {
        fail(`abilities[${i}] (${entry.abilityClass}): ${e instanceof Error ? e.message : String(e)}`, e);
      }
    });
    // The state the controller is created with holds these grants (§4.3 step 4): a group's run
    // trace records it again once they are made.
    if (granted.length) options.group?.observer?.created(gc);
  }

  // §9.8 rule 7: an effect entry whose ability the runtime refuses is reported once, at load, and
  // left out of every application. Each game effect that grants is read now; one this runtime
  // cannot read is refused when it is applied, as before.
  if (!options.effects)
    for (const [name, raw] of Object.entries(effects)) {
      if ((raw as { grantedAbilities?: unknown }).grantedAbilities === undefined) continue;
      try {
        gc.checkEffectGrants(name);
      } catch (e) {
        if (!isDataErrorCode(errorCode(e))) throw e;
      }
    }

  if (options.startupEffects ?? true) {
    const startup: unknown = config.startupEffects ?? [];
    if (!Array.isArray(startup)) return fail('startupEffects must be a list');
    startup.forEach((short: unknown, i) => {
      const entry = longEntry(short, 'effectClass');
      if (!isObj(entry) || typeof entry.effectClass !== 'string') return fail(`startupEffects[${i}] names no effectClass`);
      const level = entry.level ?? 1;
      if (typeof level !== 'number' || !Number.isInteger(level) || level < 1) fail(`startupEffects[${i}].level must be an integer >= 1 (§9.9)`);
      try {
        // Spec gap: one with an `area` is self-applied and queries now (§17.3 rules 1 and 3), so it
        // finds only the controllers of the group created before this one.
        gc.applyEffect(entry.effectClass, { level: level as number });
      } catch (e) {
        fail(`startupEffects[${i}] (${entry.effectClass}): ${e instanceof Error ? e.message : String(e)}`, e);
      }
    });
  }
  return gc;
}
