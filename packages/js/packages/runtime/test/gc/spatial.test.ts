// One clock for a group (§9.3 rule 4), spatial queries and the team model (§17.1-§17.3), and the
// targeting tasks that use them (§8.3 check 8, §10.8).
import { describe, expect, test } from 'vitest';
import { ControllerGroup, GameplayController, type Vec3 } from '../../src/gc/controller.ts';
import { distance, nearest, overlapSphere } from '../../src/gc/spatial.ts';

const effects = [
  { name: 'Fanfare', durationPolicy: 'HasDuration', duration: 2, modifiers: [{ attribute: 'Charisma', operation: 'Add', magnitude: 10 }] },
  { name: 'Song', durationPolicy: 'HasDuration', duration: 3, period: { period: 1 },
    modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: { type: 'AttributeBased', backingAttribute: 'Charisma' } }] },
  { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -5 }] },
];

describe('one order of events for a group (§9.3 rule 4)', () => {
  test.each([['bard first', false], ['ally first', true]])('executions precede expiries across controllers, %s', (_l, allyFirst) => {
    const group = new ControllerGroup();
    const make = (name: string) => new GameplayController({ group, effects,
      attributes: [{ name: 'Charisma', baseValue: name === 'bard' ? 10 : 0 }, { name: 'Health', baseValue: 100 }] });
    const [first, second] = allyFirst ? [make('ally'), make('bard')] : [make('bard'), make('ally')];
    const bard = allyFirst ? second : first;
    const ally = allyFirst ? first : second;
    bard.applyEffect('Fanfare');
    ally.applyEffect('Song', { source: bard });
    group.advance(1);
    expect(ally.baseValue('Health')).toBe(120);
    group.advance(1);
    expect(ally.baseValue('Health')).toBe(140); // still reads 20 at 2
    expect(bard.currentValue('Charisma')).toBe(10);
    group.advance(1);
    expect(ally.baseValue('Health')).toBe(150);
  });

  test('a controller created alone keeps its own clock', () => {
    const gc = new GameplayController({ attributes: [{ name: 'Health', baseValue: 1 }] });
    gc.advance(2);
    expect(gc.time).toBe(2);
    expect(gc.group.controllers).toEqual([gc]);
  });
});

describe('spatial queries and the team model (§17.2)', () => {
  const setup = (teamModel?: ConstructorParameters<typeof ControllerGroup>[0]) => {
    const group = new ControllerGroup(teamModel);
    const at = (anchor: Vec3 | undefined, team?: string, tags: string[] = []) => new GameplayController({
      group, attributes: [{ name: 'Health', baseValue: 50 }], effects, ownedTags: tags,
      ...(anchor && { anchor }), ...(team !== undefined && { team }),
    });
    return { group, at };
  };

  test('affiliation, self handling, inclusive radius, distance-then-creation order', () => {
    const { at } = setup();
    const me = at([0, 0, 0], 'red');
    const ally = at([1, 0, 0], 'red');
    const foeB = at([2, 0, 0], 'blue');
    const foeA = at([0, 2, 0], 'blue', ['Creature.Undead.Skeleton']);
    const loner = at([0, 0, 1]);
    const ghost = at(undefined, 'blue'); // non-spatial: never returned
    expect(overlapSphere(me, [0, 0, 0], 2, { affiliation: 'Hostile' })).toEqual([foeB, foeA]);
    expect(overlapSphere(me, [0, 0, 0], 2, { affiliation: 'Allied' })).toEqual([me, ally]);
    expect(overlapSphere(me, [0, 0, 0], 2, { affiliation: 'Neutral' })).toEqual([loner]);
    expect(overlapSphere(me, [0, 0, 0], 1.5, { affiliation: 'ExcludeSelf' })).toEqual([ally, loner]); // tie at 1: creation order
    expect(overlapSphere(me, [0, 0, 0], 2, { affiliation: 'Hostile', requireTags: ['Creature.Undead'] })).toEqual([foeA]);
    expect(overlapSphere(me, [0, 0, 0], 2, { affiliation: 'Hostile', excludeTags: ['Creature'] })).toEqual([foeB]);
    expect(nearest(me, [0, 0, 0], 1, { affiliation: 'Hostile' })).toEqual([foeB]);
    expect(distance(me, ghost)).toBe(Infinity);
  });

  test('the team model can be replaced on the group', () => {
    const { at } = setup({ teamModel: () => 'Hostile' });
    const me = at([0, 0, 0], 'red');
    const friend = at([1, 0, 0], 'red');
    expect(overlapSphere(me, [0, 0, 0], 5, { affiliation: 'Hostile' })).toEqual([friend]);
    expect(overlapSphere(me, [0, 0, 0], 5, { affiliation: 'Allied' })).toEqual([me]);
  });

  test('a team must be a non-empty string', () => {
    expect(() => new GameplayController({ attributes: [], team: '' })).toThrow(/non-empty/);
  });
});

describe('targeting tasks (§8.3, §10.8)', () => {
  const attack = (params: Record<string, unknown>, maxRange?: number) => ({
    name: 'Attack', ...(maxRange !== undefined && { maxRange: maxRange }),
    tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'Hit', affiliation: 'Hostile', ...params } }],
  });
  const world = (ability: unknown, ownerAnchor: Vec3 | null = [0, 0, 0]) => {
    const group = new ControllerGroup();
    const mk = (anchor: Vec3 | undefined, team: string) => new GameplayController({
      group, attributes: [{ name: 'Health', baseValue: 50 }], effects, abilities: [ability], team, ...(anchor && { anchor }),
    });
    const me = mk(ownerAnchor ?? undefined, 'red');
    return { me, mk, h: me.grantAbility('Attack') };
  };

  test('§8.3: a supplied target beyond the ability MaxRange is rejected; at exactly MaxRange it is hit', () => {
    const { me, mk, h } = world(attack({}, 2));
    const far = mk([2.5, 0, 0], 'blue');
    const edge = mk([2, 0, 0], 'blue');
    expect(me.tryActivateAbility(h, far)).toEqual({ activated: false, failed: 'Range' });
    expect(me.tryActivateAbility(h, edge).activated).toBe(true);
    expect(edge.baseValue('Health')).toBe(45);
  });

  test('§8.3: an owner without an anchor is out of range', () => {
    const { me, mk, h } = world(attack({}, 2), null);
    expect(me.tryActivateAbility(h, mk([0, 0, 0], 'blue')).failed).toBe('Range');
  });

  test('supplied target: filter and task range, no fallback to the nearest', () => {
    const { me, mk, h } = world(attack({ maxRange: 1 }));
    const near = mk([1, 0, 0], 'blue');
    const far = mk([3, 0, 0], 'blue');
    const friend = mk([0.5, 0, 0], 'red');
    me.tryActivateAbility(h, far);
    me.tryActivateAbility(h, friend);
    expect([near, far, friend].map((g) => g.baseValue('Health'))).toEqual([50, 50, 50]);
    me.tryActivateAbility(h, near);
    expect(near.baseValue('Health')).toBe(45);
  });

  test('no supplied target: the nearest Hostile, only when within range; ties by creation order', () => {
    const { me, mk, h } = world(attack({ maxRange: 2 }));
    const a = mk([0, 2, 0], 'blue');
    const b = mk([2, 0, 0], 'blue');
    mk([0.5, 0, 0], 'red');
    me.tryActivateAbility(h);
    expect([a.baseValue('Health'), b.baseValue('Health')]).toEqual([45, 50]);
    const { me: me2, mk: mk2, h: h2 } = world(attack({ maxRange: 2 }));
    const out = mk2([3, 0, 0], 'blue');
    me2.tryActivateAbility(h2);
    expect(out.baseValue('Health')).toBe(50);
  });

  test('ApplyEffectToActorsInRadius: nearest MaxTargets first; an owner without an anchor affects nobody', () => {
    const aoe = { name: 'Attack', tasks: [{ type: 'ApplyEffectToActorsInRadius', params: { effectClass: 'Hit', radius: 3, maxTargets: 2, affiliation: 'Hostile' } }] };
    const { me, mk, h } = world(aoe);
    const c = mk([3, 0, 0], 'blue');
    const b = mk([0, 2, 0], 'blue');
    const a = mk([1, 0, 0], 'blue');
    me.tryActivateAbility(h);
    expect([a, b, c].map((g) => g.baseValue('Health'))).toEqual([45, 45, 50]);
    const { me: lost, mk: mk2, h: h2 } = world(aoe, null);
    const victim = mk2([0, 0, 0], 'blue');
    lost.tryActivateAbility(h2);
    expect(victim.baseValue('Health')).toBe(50);
  });
});
