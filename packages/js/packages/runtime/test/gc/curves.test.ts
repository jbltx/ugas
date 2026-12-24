import { describe, expect, test } from 'vitest';
import { CurveTable, curveValue } from '../../src/gc/curves.ts';
import { ControllerGroup, GameplayController } from '../../src/gc/controller.ts';
import { normalizeEffect } from '../../src/gc/effects.ts';
import { controllerFromConfig, loadGame } from '../../src/index.ts';

const damage = { name: 'DamageByLevel', points: [{ in: 1, out: 25 }, { in: 5, out: 60 }, { in: 10, out: 90 }] };
const power = { name: 'Power', points: [{ in: 1, out: 10 }, { in: 3, out: 30 }] };
const curve = (name: string, value?: number) => ({ type: 'ScalableFloat', curve: name, ...(value !== undefined && { value: value }) });
const add = (attribute: string, magnitude: unknown) => ({ attribute: attribute, operation: 'Add', magnitude: magnitude });

describe('curve rules (§9.4.2)', () => {
  test('a point, between points, outside them, one point', () => {
    const pts = damage.points;
    expect([1, 3, 5, 7, 10].map((x) => curveValue(pts, x))).toEqual([25, 42.5, 60, 72, 90]);
    expect([0, -4, 40].map((x) => curveValue(pts, x))).toEqual([25, 25, 90]);
    expect([1, 4, 20].map((x) => curveValue([{ in: 4, out: 7 }], x))).toEqual([7, 7, 7]);
  });

  test('refuses points out of order and every curve of a repeated name; the rest load', () => {
    const table = new CurveTable([
      { name: 'Falling', points: [{ in: 5, out: 1 }, { in: 1, out: 2 }] },
      { name: 'Same', points: [{ in: 1, out: 1 }, { in: 1, out: 2 }] },
      { name: 'Twice', points: [{ in: 1, out: 3 }] },
      { name: 'Twice', points: [{ in: 1, out: 4 }] },
      damage,
    ]);
    expect(table.refused().map((r) => [r.curve, r.code])).toEqual([
      ['Falling', 'data-refused'], ['Same', 'data-refused'], ['Twice', 'data-refused'], ['Twice', 'data-refused'],
    ]);
    expect(table.refused()[0]!.reason).toMatch(/strictly ascending/);
    expect(table.refused()[2]!.reason).toMatch(/another curve/);
    expect(['Falling', 'Same', 'Twice'].map((n) => table.points(n))).toEqual([undefined, undefined, undefined]);
    expect(table.points('DamageByLevel')).toEqual(damage.points);
  });

  test('normalizes a curve magnitude on a modifier and on Duration, and no curve on Period', () => {
    const def = normalizeEffect({ name: 'E', durationPolicy: 'HasDuration', duration: curve('D'), modifiers: [add('H', curve('C', 2))] });
    expect(def.duration).toEqual({ type: 'Curve', curve: 'D' });
    expect(def.modifiers[0]!.magnitude).toEqual({ type: 'Curve', curve: 'C', value: 2 });
    expect(() => normalizeEffect({ name: 'E', durationPolicy: 'Infinite', period: { period: curve('P') } })).toThrow(/period\.period: reads no curve/);
    expect(() => normalizeEffect({ name: 'E', durationPolicy: 'Instant', modifiers: [add('H', { ...curve('C'), curveInput: 'X' })] }))
      .toThrow(/curveInput/);
  });
});

describe('curves on a controller', () => {
  const make = (effects: unknown[], curves: unknown[] = [damage, power], attrs = [{ name: 'Health', baseValue: 200 }, { name: 'Power', baseValue: 100 }]) =>
    new GameplayController({ attributes: attrs, effects, curves });

  test('Curve(level) and Value × Curve(level); default level 1; refusedCurves', () => {
    const gc = make([{ name: 'Hit', durationPolicy: 'Instant', modifiers: [add('Health', curve('DamageByLevel', -1))] }],
      [damage, { name: 'Bad', points: [{ in: 2, out: 0 }, { in: 1, out: 0 }] }]);
    gc.applyEffect('Hit');
    gc.applyEffect('Hit', { level: 3 });
    expect(gc.baseValue('Health')).toBe(200 - 25 - 42.5);
    expect(gc.refusedCurves().map((r) => r.curve)).toEqual(['Bad']);
    expect(() => gc.applyEffect('Hit', { level: 0 })).toThrow(/integer >= 1/);
    expect(() => gc.applyEffect('Hit', { level: 1.5 })).toThrow(/integer >= 1/);
  });

  test('an unknown or refused curve fails the whole application (§9.1)', () => {
    const gc = make([
      { name: 'Cursed', durationPolicy: 'HasDuration', duration: 5, grantedTags: ['State.Cursed'],
        modifiers: [add('Power', -5), add('Health', curve('NoSuchCurve'))] },
      { name: 'Drop', durationPolicy: 'Instant', modifiers: [add('Health', curve('Bad'))] },
      { name: 'Long', durationPolicy: 'HasDuration', duration: curve('NoSuchCurve') },
    ], [{ name: 'Bad', points: [{ in: 1, out: 1 }] }, { name: 'Bad', points: [{ in: 1, out: 1 }] }]);
    expect(gc.applyEffect('Cursed').outcome).toBe('rejected');
    expect(gc.applyEffect('Drop').outcome).toBe('rejected');
    expect(gc.applyEffect('Long').outcome).toBe('rejected');
    expect([gc.currentValue('Power'), gc.baseValue('Health'), gc.tagCount('State.Cursed')]).toEqual([100, 200, 0]);
  });

  test('a modifier on an attribute the controller lacks is skipped before its curve is read', () => {
    const gc = make([{ name: 'E', durationPolicy: 'Instant', modifiers: [add('Mana', curve('NoSuchCurve')), add('Health', -1)] }]);
    expect(gc.applyEffect('E').outcome).toBe('applied');
    expect(gc.baseValue('Health')).toBe(199);
  });

  test('a Duration read from a curve; one that comes out 0 fails', () => {
    const gc = make([{ name: 'Root', durationPolicy: 'HasDuration', duration: curve('Fuse'), grantedTags: ['State.Rooted'] }],
      [{ name: 'Fuse', points: [{ in: 1, out: 0 }, { in: 3, out: 4 }] }]);
    expect(gc.applyEffect('Root').outcome).toBe('rejected');
    expect(gc.applyEffect('Root', { level: 2 }).outcome).toBe('applied');
    gc.advance(1.9);
    expect(gc.tagCount('State.Rooted')).toBe(1);
    gc.advance(0.1);
    expect(gc.tagCount('State.Rooted')).toBe(0);
  });

  test('RunInParallel: each instance keeps its own level', () => {
    const gc = make([{ name: 'Might', durationPolicy: 'HasDuration', duration: 10, modifiers: [add('Power', curve('Power'))] }]);
    gc.applyEffect('Might', { level: 1 });
    gc.advance(1);
    gc.applyEffect('Might', { level: 3 });
    expect(gc.currentValue('Power')).toBe(140);
    gc.advance(9);
    expect(gc.currentValue('Power')).toBe(130);
  });

  test('RunInMerge: the latest level replaces the magnitude, also for later executions', () => {
    const gc = make([
      { name: 'Might', durationPolicy: 'HasDuration', duration: 8, executionPolicy: 'RunInMerge', modifiers: [add('Power', curve('Power'))] },
      { name: 'Burn', durationPolicy: 'HasDuration', duration: 4, period: { period: 1 }, executionPolicy: 'RunInMerge',
        modifiers: [add('Health', curve('Power', -1))] },
    ]);
    gc.applyEffect('Might', { level: 1 });
    gc.applyEffect('Burn', { level: 1 });
    gc.advance(1);
    expect([gc.currentValue('Power'), gc.baseValue('Health')]).toEqual([110, 190]);
    expect(gc.applyEffect('Might', { level: 3 }).outcome).toBe('merged');
    expect(gc.applyEffect('Burn', { level: 3 }).outcome).toBe('merged');
    expect(gc.currentValue('Power')).toBe(130);
    gc.applyEffect('Might', { level: 2 });
    expect(gc.currentValue('Power')).toBe(120);
    gc.advance(1);
    expect(gc.baseValue('Health')).toBe(160);
  });

  test('RunInMerge: a merge does not make the instance the last applied (Override tie)', () => {
    const gc = make([
      { name: 'Brand', durationPolicy: 'HasDuration', duration: 8, executionPolicy: 'RunInMerge', modifiers: [{ attribute: 'Power', operation: 'Override', magnitude: curve('Power') }] },
      { name: 'Seal', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Power', operation: 'Override', magnitude: 70 }] },
    ]);
    gc.applyEffect('Brand');
    const seal = gc.applyEffect('Seal').handle!;
    gc.applyEffect('Brand', { level: 3 });
    expect(gc.currentValue('Power')).toBe(70);
    gc.removeEffect(seal);
    expect(gc.currentValue('Power')).toBe(30);
  });

  test('RunInSequence: a queued instance keeps its level', () => {
    const gc = make([{ name: 'Guard', durationPolicy: 'HasDuration', duration: 2, executionPolicy: 'RunInSequence', modifiers: [add('Power', curve('Power'))] }]);
    gc.applyEffect('Guard', { level: 1 });
    gc.advance(1);
    expect(gc.applyEffect('Guard', { level: 3 }).outcome).toBe('queued');
    expect(gc.currentValue('Power')).toBe(110);
    gc.advance(1);
    expect(gc.currentValue('Power')).toBe(130);
  });

  test('curves given to a group are shared by its members', () => {
    const group = new ControllerGroup({ curves: [damage] });
    const a = new GameplayController({ attributes: [{ name: 'Health', baseValue: 100 }], group,
      effects: [{ name: 'Hit', durationPolicy: 'Instant', modifiers: [add('Health', curve('DamageByLevel', -1))] }] });
    a.applyEffect('Hit', { level: 5 });
    expect(a.baseValue('Health')).toBe(40);
    expect(a.refusedCurves()).toEqual([]);
  });
});

describe('levels from an ability grant (§9.9)', () => {
  const effects = [
    { name: 'Cost', durationPolicy: 'Instant', modifiers: [add('Mana', curve('Power', -1))] },
    { name: 'CD', durationPolicy: 'HasDuration', duration: curve('Power'), grantedTags: ['Cooldown.A'] },
    { name: 'Hit', durationPolicy: 'Instant', modifiers: [add('Health', curve('DamageByLevel', -1))] },
  ];
  const make = () => new GameplayController({
    attributes: [{ name: 'Mana', baseValue: 50 }, { name: 'Health', baseValue: 200 }], effects, curves: [damage, power],
    abilities: [{ name: 'A', cost: 'Cost', cooldown: 'CD', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Hit' } }] }],
  });

  test('Cost, Cooldown and task effects are applied at the grant level', () => {
    const gc = make();
    const h = gc.grantAbility('A', { level: 3 });
    expect(gc.canAfford('Cost', 3)).toBe(true);
    expect(gc.tryActivateAbility(h).activated).toBe(true);
    expect([gc.baseValue('Mana'), gc.baseValue('Health')]).toEqual([20, 200 - 42.5]);
    gc.advance(29.9);
    expect(gc.tagCount('Cooldown.A')).toBe(1);
    gc.advance(0.1);
    expect(gc.tagCount('Cooldown.A')).toBe(0);
    // At level 3 the cost is 30 and only 20 Mana is left.
    expect(gc.tryActivateAbility(h)).toEqual({ activated: false, failed: 'Cost' });
  });

  test('a grant level that is not an integer >= 1 is refused', () => {
    const gc = make();
    expect(gc.grantAbility('A', { level: 0 })).toBeNull();
    expect(gc.refusedGrants()[0]!.reason).toMatch(/level must be an integer >= 1/);
  });
});

describe('levels of startup effects (§9.9)', () => {
  const yaml = (level: string) => `$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_controller.json
name: Hero
ownerActor:
  actorType: Hero
attributeSets:
  - name: Stats
startupEffects:
  - effectClass: Buff${level}
---
$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/attribute_set.json
name: Stats
attributes:
  - name: Power
    defaultBaseValue: 100
---
$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json
name: Buff
durationPolicy: Infinite
modifiers:
  - attribute: Power
    operation: Add
    magnitude:
      type: ScalableFloat
      curve: Power
---
$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/curve.json
name: Power
points:
  - { in: 1, out: 10 }
  - { in: 3, out: 30 }
`;
  const hero = (level: string) => {
    const { game, issues } = loadGame([{ path: 'hero.yaml', text: yaml(level) }]);
    expect(issues).toEqual([]);
    return controllerFromConfig(game, 'Hero'); // the game's own curve document
  };
  const heroInGroup = (level: string) => {
    const { game } = loadGame([{ path: 'hero.yaml', text: yaml(level) }]);
    return controllerFromConfig(game, 'Hero', { group: new ControllerGroup({ curves: [{ ...power, points: [{ in: 1, out: 1 }] }] }) });
  };

  test("a configuration's entry is applied at its Level, 1 when none", () => {
    expect(hero('').currentValue('Power')).toBe(110);
    expect(hero('\n    level: 3').currentValue('Power')).toBe(130);
  });

  test("a group's curves replace the game's", () => {
    expect(heroInGroup('').currentValue('Power')).toBe(101);
  });
});
