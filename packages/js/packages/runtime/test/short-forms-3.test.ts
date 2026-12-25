// The draft.35 short forms (§4.6, §7.6, §9.2, §9.3, §18.2): a root `description`, a tag registry
// `name`, an effect's `duration` group, a period's `seconds` and qualified `Set.Attribute` names.
// Each is the same document as its long form, so the runtime reads them alike.
import { describe, expect, test } from 'vitest';
import { controllerFromConfig, createWorld, loadGame, normalizeAbility, normalizeEffect, type Game } from '../src/index.ts';
import { errorCode } from '../src/errors.ts';

const refusal = (f: () => unknown): [string | undefined, string] => {
  try {
    f();
  } catch (e) {
    return [errorCode(e), (e as Error).message];
  }
  throw new Error('did not throw');
};

describe('§9.2: a duration group', () => {
  const add = { attribute: 'Health', operation: 'Add', magnitude: 1 };

  test('{policy, seconds} is durationPolicy with duration', () => {
    expect(normalizeEffect({ name: 'E', duration: { policy: 'HasDuration', seconds: 3 } }))
      .toEqual(normalizeEffect({ name: 'E', durationPolicy: 'HasDuration', duration: 3 }));
  });

  test('{policy} alone is durationPolicy', () => {
    expect(normalizeEffect({ name: 'E', duration: { policy: 'Instant' }, modifiers: [add] }))
      .toEqual(normalizeEffect({ name: 'E', durationPolicy: 'Instant', modifiers: [add] }));
    expect(normalizeEffect({ name: 'E', duration: { policy: 'Infinite' } }))
      .toEqual(normalizeEffect({ name: 'E', durationPolicy: 'Infinite' }));
  });

  test('{seconds} alone infers HasDuration', () => {
    expect(normalizeEffect({ name: 'E', duration: { seconds: 2 } }))
      .toEqual(normalizeEffect({ name: 'E', durationPolicy: 'HasDuration', duration: 2 }));
  });
});

describe('§9.3: a period in seconds', () => {
  test('seconds is the period', () => {
    const at = (period: object) => normalizeEffect({ name: 'E', durationPolicy: 'Infinite', period });
    expect(at({ seconds: 1, executeOnApplication: true })).toEqual(at({ period: 1, executeOnApplication: true }));
  });

  test('a bad seconds is refused at period.seconds, as written', () => {
    expect(refusal(() => normalizeEffect({ name: 'E', durationPolicy: 'Infinite', period: { seconds: 0 } })))
      .toEqual(['data-refused', 'effect "E": period.seconds: must be positive']);
  });
});

describe('qualified Set.Attribute names', () => {
  test('a modifier and an AttributeBased backing attribute read the bare name', () => {
    const mod = (attribute: string, backing: string) => normalizeEffect({ name: 'E', durationPolicy: 'Instant', modifiers: [
      { attribute, operation: 'Add', magnitude: { type: 'AttributeBased', backingAttribute: backing } }] });
    expect(mod('Vitals.Health', 'Vitals.MaxHealth')).toEqual(mod('Health', 'MaxHealth'));
  });
});

const yaml = (qualified: boolean): string => {
  const q = (set: string, a: string) => (qualified ? `${set}.${a}` : a);
  return `kind: TagRegistry
name: Tags
${qualified ? 'description: The tags\n' : ''}tags:
  - tag: Ability.Strike
---
kind: AttributeSet
name: Vitals
${qualified ? 'description: Vitals\n' : ''}attributes:
  - name: MaxHealth
    defaultBaseValue: 100
  - name: Health
    defaultBaseValue: 100
    min: 0
    max: ${q('Vitals', 'MaxHealth')}
---
kind: GameplayEffect
name: Hit
${qualified ? 'description: A hit\nduration:\n  policy: Instant\n' : 'durationPolicy: Instant\n'}modifiers:
  - attribute: ${q('Vitals', 'Health')}
    operation: Add
    magnitude: -500
---
kind: GameplayAbility
name: Strike
${qualified ? 'description: Strikes\n' : ''}abilityTags: [Ability.Strike]
effects: [Hit]
---
kind: GameplayController
name: Hero
${qualified ? 'description: The hero\n' : ''}attributeSets:
  - name: Vitals
    attributes:
      - name: ${q('Vitals', 'MaxHealth')}
        baseValue: 80
abilities: [Strike]
---
kind: Scene
name: Field
placements:
  - controller: Hero
    instanceId: h1
    position: [0, 0, 0]
    attributeOverrides:
      ${q('Vitals', 'Health')}: 50
`;
};

describe('a game written with every draft.35 short form', () => {
  const load = (qualified: boolean): Game => {
    const { game, issues } = loadGame([{ path: 'g.yaml', text: yaml(qualified) }]);
    expect(issues.map((i) => i.message)).toEqual([]);
    return game;
  };

  test('loads to the same documents as its long form', () => {
    const [short, long] = [load(true), load(false)];
    const strip = (g: Game) => g.entities.map(({ entity }) => {
      const { metadata, description, ...rest } = entity;
      return rest;
    });
    expect(strip(short)).toEqual(strip(long));
  });

  test('the duration group loads with a note, the long form with none', () => {
    const notes = (qualified: boolean) => loadGame([{ path: 'g.yaml', text: yaml(qualified) }]).notes
      .filter((n) => n.message.includes('tolerated spelling')).map((n) => n.message);
    expect(notes(false)).toEqual([]);
    expect(notes(true)).toEqual([expect.stringContaining('duration')]);
  });

  test('a description is display only', () => {
    expect(normalizeAbility(load(true).byType.gameplay_ability!.Strike))
      .toEqual(normalizeAbility(load(false).byType.gameplay_ability!.Strike));
  });

  test('controller and scene read the bare names, and the snapshot keeps them', () => {
    const run = (qualified: boolean) => {
      const game = load(qualified);
      const c = controllerFromConfig(game, 'Hero');
      const world = createWorld(game, 'Field');
      return { config: [c.baseValue('MaxHealth')], scene: world.save() };
    };
    const short = run(true);
    expect(short).toEqual(run(false));
    expect(short.config).toEqual([80]);
    expect(JSON.stringify(short.scene)).not.toMatch(/Vitals\./);
    expect(JSON.stringify(short.scene)).toMatch(/"Health","baseValue":50|"Health":\{"baseValue":50/);
  });
});
