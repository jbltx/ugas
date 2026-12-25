// The ability's root `target` (§8.7): the fallback affiliation of a targeting task (§10.8) and
// check 9 of §8.3.
import { describe, expect, test } from 'vitest';
import { ControllerGroup, GameplayController, type Vec3 } from '../../src/gc/controller.ts';
import { normalizeAbility } from '../../src/gc/abilities.ts';

const effects = [
  { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -5 }] },
  { name: 'Cost', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -10 }] },
  { name: 'Rest', durationPolicy: 'HasDuration', duration: 5, grantedTags: ['Cooldown.Rest'] },
  { name: 'Blast', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -5 }], area: { shape: 'Sphere', radius: 5 } },
];

const world = (ability: Record<string, unknown>) => {
  const group = new ControllerGroup();
  const mk = (anchor: Vec3, team: string) => new GameplayController({
    group, attributes: [{ name: 'Health', baseValue: 50 }, { name: 'Mana', baseValue: 100 }], effects,
    abilities: [{ name: 'A', ...ability }], team, anchor,
  });
  const me = mk([0, 0, 0], 'red');
  return { me, mk, h: me.grantAbility('A')! };
};
const health = (...gcs: GameplayController[]) => gcs.map((g) => g.baseValue('Health'));

describe('fallback affiliation (§10.8)', () => {
  const aff = (raw: Record<string, unknown>) => (normalizeAbility({ name: 'A', ...raw }).tasks[0] as { filter: { affiliation: string } }).filter.affiliation;
  test('task param, else ability target, else ExcludeSelf', () => {
    const t = (params: Record<string, unknown> = {}) => [{ type: 'ApplyEffectToTarget', params: { effectClass: 'Hit', ...params } }];
    expect(aff({ target: 'Allied', tasks: t({ affiliation: 'Hostile' }) })).toBe('Hostile');
    expect(aff({ target: 'Allied', tasks: t() })).toBe('Allied');
    expect(aff({ tasks: t() })).toBe('ExcludeSelf');
    expect(aff({ target: 'Neutral', tasks: [{ type: 'ApplyEffectToActorsInRadius', params: { effectClass: 'Hit', radius: 1 } }] })).toBe('Neutral');
    expect(aff({ target: 'Allied', effects: [{ effect: 'Hit', target: 'Target' }] })).toBe('Allied');
    const nested = normalizeAbility({ name: 'A', target: 'Hostile', tasks: [{ type: 'WaitAny', params: { tasks: [{ type: 'WaitDelay', params: { duration: 1 } }] } }] });
    expect(nested.target).toBe('Hostile');
  });
  test('an unknown target is refused', () => {
    expect(() => normalizeAbility({ name: 'A', target: 'Friends' })).toThrow(/target: unknown value/);
  });
  test('an Allied ability with no named target heals its caster (nearest Allied includes self)', () => {
    const { me, mk, h } = world({ target: 'Allied', effects: [{ effect: 'Hit', target: 'Target' }] });
    const foe = mk([1, 0, 0], 'blue');
    me.tryActivateAbility(h);
    expect(health(me, foe)).toEqual([45, 50]);
  });
  test('an effect area.affiliation does not inherit the ability target', () => {
    const { me, mk, h } = world({ target: 'Allied', effects: ['Blast'] });
    const ally = mk([1, 0, 0], 'red');
    const foe = mk([2, 0, 0], 'blue');
    me.tryActivateAbility(h);
    // area default ExcludeSelf: both others hit, the owner not.
    expect(health(me, ally, foe)).toEqual([50, 45, 45]);
  });
});

describe('§8.3 check 9, Target', () => {
  const smite = { target: 'Hostile', cost: 'Cost', cooldown: 'Rest', effects: [{ effect: 'Hit', target: 'Target' }] };
  test('a named target of the wrong side fails Target and pays nothing', () => {
    const { me, mk, h } = world(smite);
    const ally = mk([1, 0, 0], 'red');
    const foe = mk([3, 0, 0], 'blue');
    expect(me.tryActivateAbility(h, ally)).toEqual({ activated: false, failed: 'Target' });
    expect(me.baseValue('Mana')).toBe(100);
    expect(me.allTagCount('Cooldown.Rest')).toBe(0);
    expect(health(ally)).toEqual([50]);
    expect(me.tryActivateAbility(h, foe).activated).toBe(true);
    expect([me.baseValue('Mana'), me.allTagCount('Cooldown.Rest'), foe.baseValue('Health')]).toEqual([90, 1, 45]);
  });
  test('no named target: no check', () => {
    const { me, mk, h } = world(smite);
    mk([1, 0, 0], 'red');
    expect(me.tryActivateAbility(h).activated).toBe(true);
  });
  test('SelfOnly refuses another target and accepts the owner', () => {
    const { me, mk, h } = world({ target: 'SelfOnly', effects: [{ effect: 'Hit', target: 'Target' }] });
    const ally = mk([1, 0, 0], 'red');
    expect(me.tryActivateAbility(h, ally).failed).toBe('Target');
    expect(me.tryActivateAbility(h, me).activated).toBe(true);
    expect(health(me, ally)).toEqual([45, 50]);
  });
  test('a named target that no longer exists matches nothing', () => {
    const { me, mk, h } = world({ target: 'Any', effects: [{ effect: 'Hit', target: 'Target' }] });
    const gone = mk([1, 0, 0], 'blue');
    gone.destroy();
    expect(me.tryActivateAbility(h, gone).failed).toBe('Target');
  });
  test('Range is checked before Target', () => {
    const { me, mk, h } = world({ ...smite, maxRange: 1 });
    expect(me.tryActivateAbility(h, mk([3, 0, 0], 'red')).failed).toBe('Range');
  });
  test('tags are not read by the check', () => {
    const { me, mk, h } = world({ target: 'Hostile', tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'Hit', requireTags: ['State.Marked'] } }] });
    const foe = mk([1, 0, 0], 'blue');
    expect(me.tryActivateAbility(h, foe).activated).toBe(true);
    expect(health(foe)).toEqual([50]);
  });
});
