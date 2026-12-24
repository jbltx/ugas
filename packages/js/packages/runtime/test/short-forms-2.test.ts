// The draft.33 short forms (§1.3, §8.7, §9.2, §9.3, §10.8): an ability's `effects` list, an effect
// without `durationPolicy`, a number `period`, and the short `kind` values. Each is the same
// document as its long form, so the runtime reads them alike.
import { describe, expect, test } from 'vitest';
import {
  controllerFromConfig, ControllerGroup, createWorld, GameplayController, loadGame, longForm, normalizeAbility, normalizeEffect, type Entity, type Game,
} from '../src/index.ts';
import { errorCode } from '../src/errors.ts';
import { packController } from '../src/scenario/pack.ts';
import type { CoreScenario } from '../src/scenario/types.ts';
import { arenaFiles } from './helpers.ts';

const refusal = (f: () => unknown): [string | undefined, string] => {
  try {
    f();
  } catch (e) {
    return [errorCode(e), (e as Error).message];
  }
  throw new Error('did not throw');
};
const apply = (effectClass: string) => ({ params: { effectClass } });

describe('§8.7, §10.8: an ability\'s effects list', () => {
  const short = { name: 'GA_Volley', abilityTags: ['Ability.Volley'], effects: ['Buff', { effect: 'Hit', target: 'Target' }, { effect: 'Buff', target: 'Self' }] };
  const long = { name: 'GA_Volley', abilityTags: ['Ability.Volley'], tasks: [
    { type: 'ApplyEffectToOwner', ...apply('Buff') }, { type: 'ApplyEffectToTarget', ...apply('Hit') }, { type: 'ApplyEffectToOwner', ...apply('Buff') }] };

  test('normalizes to the definition of its tasks list', () => {
    expect(normalizeAbility(short)).toEqual(normalizeAbility(long));
  });

  test('applies to the owner and the target in listed order, as its tasks do', () => {
    const run = (ability: object) => {
      const group = new ControllerGroup();
      const effects = [
        { name: 'Buff', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: 1 }] },
        { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -10 }] },
      ];
      const mk = () => new GameplayController({ group, effects, abilities: [ability], attributes: [{ name: 'Health', baseValue: 100 }] });
      const [me, foe] = [mk(), mk()];
      expect(me.tryActivateAbility(me.grantAbility('GA_Volley'), foe).activated).toBe(true);
      return { health: [me.baseValue('Health'), foe.baseValue('Health')],
        order: group.events.map((e) => `${e.controller === me ? 'me' : 'foe'}:${e.event.effect}`) };
    };
    const a = run(short);
    expect(a).toEqual(run(long));
    expect(a.health).toEqual([102, 90]);
    expect(a.order.filter((o) => o.endsWith('Hit') || o.endsWith('Buff'))).toEqual(
      expect.arrayContaining(['me:Buff', 'foe:Hit']));
    expect(a.order.indexOf('foe:Hit')).toBeGreaterThan(a.order.indexOf('me:Buff'));
  });

  test('effects and tasks on one ability, or a bad entry, is refused naming effects[i]', () => {
    const bad = (effects: unknown, extra: object = {}) => refusal(() => normalizeAbility({ name: 'A', effects, ...extra }));
    expect(bad(['X'], { tasks: [] })).toEqual(['data-refused', 'ability "A": effects: an ability writes effects or tasks, not both (§8.7)']);
    expect(bad('X')).toEqual(['data-refused', 'ability "A": effects: must be a non-empty list']);
    expect(bad([])).toEqual(['data-refused', 'ability "A": effects: must be a non-empty list']);
    expect(bad(['X', 7])).toEqual(['data-refused', 'ability "A": effects[1]: must be an effect name or an {effect, target} entry']);
    expect(bad([null])).toEqual(['data-refused', 'ability "A": effects[0]: must be an effect name or an {effect, target} entry']);
    expect(bad([{ effect: 3 }])).toEqual(['data-refused', 'ability "A": effects[0].effect: must be an effect name']);
    expect(bad([''])).toEqual(['data-refused', 'ability "A": effects[0].effect: must be an effect name']);
    expect(bad(['X', { effect: 'X', target: 'Owner' }])).toEqual(['data-refused', 'ability "A": effects[1].target: unknown value "Owner"']);
    expect(bad([{ effect: 'X', level: 2 }])).toEqual(['data-refused', 'ability "A": effects[0].level: unknown field']);
  });
});

describe('§9.2: an effect without durationPolicy', () => {
  const mod = [{ attribute: 'Health', operation: 'Add', magnitude: -5 }];

  test('is HasDuration with a duration and Instant without, normalized as the one with the policy written', () => {
    expect(normalizeEffect({ name: 'E', duration: 2, modifiers: mod })).toEqual(normalizeEffect({ name: 'E', durationPolicy: 'HasDuration', duration: 2, modifiers: mod }));
    expect(normalizeEffect({ name: 'E', modifiers: mod })).toEqual(normalizeEffect({ name: 'E', durationPolicy: 'Instant', modifiers: mod }));
  });

  test('a period with neither duration nor policy is refused; a written Instant or a duration beside it is not', () => {
    const msg = 'effect "Bleed": period: an effect with a period writes a duration or durationPolicy: Infinite (§9.2)';
    expect(refusal(() => normalizeEffect({ name: 'Bleed', period: { period: 1 } }))).toEqual(['data-refused', msg]);
    expect(refusal(() => normalizeEffect({ name: 'Bleed', period: 1 }))).toEqual(['data-refused', msg]);
    // A written Instant beside a period is accepted as before, the period unused.
    const instant = normalizeEffect({ name: 'E', durationPolicy: 'Instant', period: { period: 1 } });
    expect(instant.durationPolicy).toBe('Instant');
    expect(instant.period).toBeUndefined();
    // A period with a duration and no policy: HasDuration and periodic.
    const timed = normalizeEffect({ name: 'E', duration: 3, period: 1 });
    expect(timed.durationPolicy).toBe('HasDuration');
    expect(timed.period).toEqual({ period: 1, executeOnApplication: false });
    expect(timed).toEqual(normalizeEffect({ name: 'E', durationPolicy: 'HasDuration', duration: 3, period: 1 }));
  });

  test('expires by its duration, as the one with HasDuration written', () => {
    const run = (e: object) => {
      const gc = new GameplayController({ attributes: [{ name: 'Health', baseValue: 100 }], effects: [e] });
      gc.applyEffect('E');
      gc.advance(3);
      return { health: gc.currentValue('Health'), events: gc.events.map((x) => `${x.event}@${x.at}`) };
    };
    const a = run({ name: 'E', duration: 2, modifiers: mod });
    expect(a).toEqual(run({ name: 'E', durationPolicy: 'HasDuration', duration: 2, modifiers: mod }));
    expect(a.events).toContain('expired@2');
    expect(a.health).toBe(100);
  });

  test('every rule of the inferred policy holds: refused as the written policy is', () => {
    const same = (e: object, policy: string) => {
      const x = refusal(() => normalizeEffect(e));
      expect(x).toEqual(refusal(() => normalizeEffect({ ...e, durationPolicy: policy })));
      return x;
    };
    expect(same({ name: 'E', grantedAbilities: [{ abilityClass: 'A' }] }, 'Instant'))
      .toEqual(['data-refused', 'effect "E": grantedAbilities: an Instant effect grants no ability (§9.8)']);
    expect(same({ name: 'E', expirationEffects: ['F'] }, 'Instant'))
      .toEqual(['data-refused', 'effect "E": expirationEffects: only a HasDuration effect lists expirationEffects (§9.2)']);
    expect(same({ name: 'E', duration: 0 }, 'HasDuration')).toEqual(['data-refused', 'effect "E": duration: must be positive']);
    expect(refusal(() => normalizeEffect({ name: 'E', durationPolicy: 'Forever' }))).toEqual(['data-refused', 'effect "E": durationPolicy: unknown value "Forever"']);
  });
});

describe('§9.3: a number period', () => {
  const eff = (period: unknown) => ({ name: 'Bleed', durationPolicy: 'HasDuration', duration: 3, period, modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -2 }] });

  test('normalizes as { period: n }', () => {
    expect(normalizeEffect(eff(1))).toEqual(normalizeEffect(eff({ period: 1 })));
    expect(normalizeEffect(eff(1)).period).toEqual({ period: 1, executeOnApplication: false });
  });

  test('executes on the same schedule', () => {
    const run = (e: object) => {
      const gc = new GameplayController({ attributes: [{ name: 'Health', baseValue: 100 }], effects: [e] });
      gc.applyEffect('Bleed');
      gc.advance(4);
      return { health: gc.baseValue('Health'), events: gc.events.map((x) => `${x.event}@${x.at}`) };
    };
    const a = run(eff(1));
    expect(a).toEqual(run(eff({ period: 1 })));
    expect(a.events.filter((x) => x.startsWith('executed'))).toEqual(['executed@1', 'executed@2', 'executed@3']);
    expect(a.health).toBe(94);
  });

  test('a bad number period is refused at period, as written', () => {
    expect(refusal(() => normalizeEffect(eff(0)))).toEqual(['data-refused', 'effect "Bleed": period: must be positive']);
    expect(refusal(() => normalizeEffect(eff(-1)))).toEqual(['data-refused', 'effect "Bleed": period: must be positive']);
    expect(refusal(() => normalizeEffect(eff('1')))).toEqual(['data-refused', 'effect "Bleed": period: must be a number or an object']);
    expect(refusal(() => normalizeEffect(eff({ period: 0 })))).toEqual(['data-refused', 'effect "Bleed": period.period: must be positive']);
  });
});

describe('§1.3: the short kind values', () => {
  const base = loadGame(arenaFiles()).game;
  const withKind = (type: string, name: string, kind: unknown): Game => {
    const game = structuredClone(base);
    const doc = game.byType[type]![name]!;
    delete doc.kind;
    if (kind !== undefined) doc.kind = kind;
    return game;
  };

  test('Effect, Ability and Controller read as their long kinds in each reader that checks kind', () => {
    const eff = base.byType.gameplay_effect!.SimpleDamageEffect!;
    const ab = base.byType.gameplay_ability!.FireballAbility!;
    expect(normalizeEffect({ ...eff, kind: 'Effect' })).toEqual(normalizeEffect({ ...eff, kind: 'GameplayEffect' }));
    expect(normalizeAbility({ ...ab, kind: 'Ability' })).toEqual(normalizeAbility({ ...ab, kind: 'GameplayAbility' }));
    const attrs = (g: Game) => controllerFromConfig(g, 'Goblin').attributeNames;
    expect(attrs(withKind('gameplay_controller', 'Goblin', 'Controller'))).toEqual(attrs(withKind('gameplay_controller', 'Goblin', 'GameplayController')));
    const s = { id: 'K-1', series: 'A', pack: { name: 'arena', controller: 'Goblin', startup_effects: false },
      timeline: [{ apply: 'SimpleDamageEffect' }], expect: [] } as unknown as CoreScenario;
    const names = (g: Game) => packController(s, g).attributeNames;
    expect(names(withKind('gameplay_effect', 'SimpleDamageEffect', 'Effect'))).toEqual(names(withKind('gameplay_effect', 'SimpleDamageEffect', undefined)));
  });

  test('a short kind of another type is refused, naming both kinds', () => {
    expect(refusal(() => normalizeEffect({ name: 'X', kind: 'Ability' })))
      .toEqual(['data-refused', 'effect "X": kind: is "Ability", an effect is "GameplayEffect"']);
    expect(refusal(() => normalizeAbility({ name: 'X', kind: 'Effect' })))
      .toEqual(['data-refused', 'ability "X": kind: is "Effect", an ability is "GameplayAbility"']);
    expect(refusal(() => controllerFromConfig(withKind('gameplay_controller', 'Goblin', 'Ability'), 'Goblin'))[1])
      .toContain('kind: is "Ability", a controller configuration is "GameplayController"');
    expect(refusal(() => createWorld(withKind('scene', 'Arena', 'Controller'), 'Arena'))[1]).toContain('kind: is "Controller", a scene is "Scene"');
    // No other type has a short kind.
    expect(refusal(() => createWorld(withKind('scene', 'Arena', 'Set'), 'Arena'))[1]).toContain('kind: is "Set", no known type, a scene is "Scene"');
  });

  test('loadGame notes a short kind whose $schema is another schema, and not one whose $schema is its own', () => {
    const notes = (head: string) => loadGame([{ path: 'e.yaml', text: `${head}\nname: E\n` }]);
    const V = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';
    const other = notes(`kind: Effect\n$schema: ${V}/gameplay_ability.json`);
    expect(other.issues).toEqual([]);
    expect(other.notes).toHaveLength(1);
    expect(other.notes[0]!.message).toContain('is not the schema of kind "Effect"');
    expect(other.notes[0]!.message).toContain('gameplay_effect.json');
    expect(other.game.byType.gameplay_effect?.E).toBeDefined();
    const own = notes(`kind: Effect\n$schema: ${V}/gameplay_effect.json`);
    expect(own.issues).toEqual([]);
    expect(own.notes).toEqual([]);
  });
});

describe('through a game directory written with the four short forms', () => {
  const V = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';
  const written = (s: boolean): Game => {
    const doc = (type: string, kind: string, body: string) => `$schema: ${V}/${type}.json\nkind: ${kind}\n${body}`;
    const text = [
      doc('gameplay_effect', s ? 'Effect' : 'GameplayEffect',
        `name: GE_Bleed\n${s ? '' : 'durationPolicy: HasDuration\n'}duration: 3\nperiod: ${s ? '1' : '{ period: 1 }'}\nmodifiers:\n  - attribute: Health\n    operation: Add\n    magnitude: -2\n`),
      doc('gameplay_effect', s ? 'Effect' : 'GameplayEffect',
        `name: GE_Zap\n${s ? '' : 'durationPolicy: Instant\n'}modifiers:\n  - attribute: Health\n    operation: Add\n    magnitude: -1\n`),
      doc('gameplay_ability', s ? 'Ability' : 'GameplayAbility', s
        ? 'name: GA_Zap\neffects:\n  - GE_Zap\n  - effect: GE_Bleed\n    target: Target\n'
        : 'name: GA_Zap\ntasks:\n  - type: ApplyEffectToOwner\n    params: { effectClass: GE_Zap }\n  - type: ApplyEffectToTarget\n    params: { effectClass: GE_Bleed }\n'),
      doc('gameplay_controller', s ? 'Controller' : 'GameplayController',
        'name: Slime\nattributeSets:\n  - VitalStatsSet\nabilities:\n  - GA_Zap\nstartupEffects:\n  - GE_Bleed\n'),
      doc('scene', 'Scene', 'name: Meadow\nplacements:\n  - controller: Slime\n    instanceId: slime-1\n'),
    ].join('---\n');
    const { game, issues, notes } = loadGame([...arenaFiles(), { path: 'slime.yaml', text }]);
    expect(issues).toEqual([]);
    expect(notes).toEqual([]);
    return game;
  };

  test('validates, and gives the same snapshot after an advance as its long form', () => {
    const play = (game: Game) => {
      const w = createWorld(game, 'Meadow');
      w.advance(4);
      return JSON.parse(JSON.stringify({ at4: w.getSnapshot(), save: w.save() }));
    };
    const a = play(written(true));
    expect(a).toEqual(play(written(false)));
    expect(a.at4.instances[0].attributes.Health).toBe(100 - 6);
  });
});

describe('longForm writes the draft.33 short forms out', () => {
  test('with the long kind', () => {
    expect(longForm({ kind: 'Effect', name: 'E', duration: 2, period: 1 } as Entity)).toEqual(
      { kind: 'GameplayEffect', name: 'E', durationPolicy: 'HasDuration', duration: { type: 'ScalableFloat', value: 2 }, period: { period: 1 } });
    expect(longForm({ kind: 'Effect', name: 'I' } as Entity)).toEqual({ kind: 'GameplayEffect', name: 'I', durationPolicy: 'Instant' });
    expect(longForm({ kind: 'Ability', name: 'A', effects: ['X', { effect: 'Y', target: 'Target' }] } as Entity)).toEqual(
      { kind: 'GameplayAbility', name: 'A', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'X' } }, { type: 'ApplyEffectToTarget', params: { effectClass: 'Y' } }] });
    expect(longForm({ kind: 'Controller', name: 'C', abilities: ['A'] } as Entity)).toEqual({ kind: 'GameplayController', name: 'C', abilities: [{ abilityClass: 'A' }] });
    const ab = { kind: 'Ability', name: 'A', effects: ['X'] } as Entity;
    expect(normalizeAbility(longForm(ab))).toEqual(normalizeAbility(ab));
  });
});
