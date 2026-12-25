// The scenario driver's ability parts (conformance/core/README.md, "Ability
// activation"): `world.abilities` written inline, the `trigger` and `ungrant` entries, the
// `ungrant` check, `activate` by handle and by name, and `active` with no grant. The package
// plays E37 to E52; the scenarios here are small and inline.
import { describe, expect, test } from 'vitest';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario, type Play } from '../src/scenario/driver.ts';
import { ScenarioError, UNSUPPORTED, type CoreScenario } from '../src/scenario/types.ts';

const attributes = [{ name: 'Mana', baseValue: 100 }, { name: 'Health', baseValue: 100 }];
const play = (s: CoreScenario): Play => {
  const p = playCoreScenario(s, { trace: true });
  if (typeof p === 'symbol') throw new Error('unsupported');
  return p;
};
const passes = (s: CoreScenario) => expect(compareCore(s, play(s).observations)).toEqual([]);
const base = { series: 'E', title: '', spec: ['8.3'] };
const cost = (name: string, n: number) => ({ name: name, durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -n }] });
const owned = (name: string, tag: string) => ({ name: name, durationPolicy: 'Infinite', grantedTags: [tag] });
const scenario = (x: Record<string, unknown>) => ({ ...base, duration: 5, ...x }) as unknown as CoreScenario;

describe('scenario abilities written inline', () => {
  test('an inline ability pays its cost and runs its task at the level of its grant', () => {
    passes(scenario({
      id: 'A01',
      world: {
        attributes, curves: [{ name: 'Tier', points: [{ in: 1, out: 10 }, { in: 2, out: 20 }, { in: 3, out: 30 }] }],
        effects: [
          { name: 'Sword', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Strike', level: 3 }] },
          { name: 'StrikeCost', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: { type: 'ScalableFloat', value: -1, curve: 'Tier' } }] },
        ],
        abilities: [{ name: 'Strike', cost: 'StrikeCost', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'StrikeCost' } }] }],
      },
      timeline: [{ id: 's', at: 1, apply: 'Sword', level: 2 }, { id: 'a', at: 2, activate: 'Strike' }],
      expect: [
        { check: 'activation', id: 'a', outcome: 'activated' },
        { check: 'state', after: 'a', current: { Mana: 40 } },
        { check: 'active', at: 2, ability: 'Strike', active: false },
      ],
    }));
  });

  test('an inline world without abilities still activates nothing', () => {
    const s = scenario({ id: 'A02', world: { attributes, effects: [] }, timeline: [{ at: 1, activate: 'Strike' }], expect: [] });
    expect(playCoreScenario(s)).toBe(UNSUPPORTED);
  });

  test('an ability the scenario names must be written', () => {
    const s = scenario({ id: 'A03', world: { attributes, effects: [], abilities: [{ name: 'Strike' }] }, timeline: [{ at: 1, activate: 'Kick' }], expect: [] });
    expect(() => playCoreScenario(s)).toThrow(ScenarioError);
  });

  test('a Cost that is not Instant is refused at grant: no grant, the effect still applies and its other entries grant', () => {
    passes(scenario({
      id: 'A04',
      world: {
        attributes,
        effects: [
          { name: 'Kit', durationPolicy: 'Infinite', grantedTags: ['Item.Kit'], grantedAbilities: [{ abilityClass: 'Bad' }, { abilityClass: 'Good' }] },
          owned('Slow', 'State.Slow'),
        ],
        abilities: [{ name: 'Bad', cost: 'Slow' }, { name: 'Good' }],
      },
      timeline: [{ id: 'k', at: 1, apply: 'Kit' }, { id: 'bad', at: 2, activate: 'Bad' }],
      expect: [
        { check: 'application', id: 'k', outcome: 'applied' },
        { check: 'grants', after: 'k', grants: [{ ability: 'Good', level: 1, held_by: 'k' }] },
        { check: 'state', after: 'k', tags: { 'Item.Kit': 1 } },
        { check: 'activation', id: 'bad', outcome: 'rejected' },
        { check: 'active', at: 2, ability: 'Bad', active: false },
      ],
    }));
  });

  test('activate without a grant now is a rejected attempt, and active is false', () => {
    passes(scenario({
      id: 'A05',
      world: { attributes, effects: [{ name: 'Sword', durationPolicy: 'HasDuration', duration: 1, grantedAbilities: [{ abilityClass: 'Strike' }] }], abilities: [{ name: 'Strike' }] },
      timeline: [{ id: 's', at: 0, apply: 'Sword' }, { id: 'late', at: 2, activate: 'Strike' }],
      expect: [
        { check: 'activation', id: 'late', outcome: 'rejected' },
        { check: 'active', at: 3, ability: 'Strike', active: false },
      ],
    }));
  });

  test('activate with a held_by handle runs the grant it names, not the first in grant order', () => {
    const s = scenario({
      id: 'A06',
      world: {
        attributes,
        grants: [{ abilityClass: 'Strike' }],
        effects: [{ name: 'Sword', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Strike', level: 2 }] }, owned('Mark', 'Ran')],
        abilities: [{ name: 'Strike', activationOwnedTags: ['State.Striking'], tasks: [{ type: 'WaitDelay', params: { duration: 1 } }] }],
      },
      timeline: [{ id: 's', at: 0, apply: 'Sword' }, { id: 'a', at: 1, activate: 'Strike', handle: { held_by: 's' } }],
      expect: [
        { check: 'activation', id: 'a', outcome: 'activated' },
        { check: 'state', after: 'a', tags: { 'State.Striking': 1 } },
      ],
    });
    passes(s);
    // The generated effect of the activation's owned tags has no event (README, "Run traces").
    expect(play(s).trace!.events.map((e) => e.effect ?? e.ability)).toEqual(['Sword', 'Strike', 'Strike']);
  });
});

describe('scenario trigger and ungrant entries', () => {
  const zap = {
    attributes,
    grants: [{ abilityClass: 'Zap', inputId: 'Fire' }],
    effects: [
      { name: 'Wand', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Zap', inputId: 'Fire' }] },
      cost('ZapCost', 30),
    ],
    abilities: [{ name: 'Zap', cost: 'ZapCost' }],
  };

  test('a trigger attempts every bound grant in grant order, each event marked with the trigger', () => {
    const s = scenario({
      id: 'A07', world: zap,
      timeline: [{ id: 'w', at: 0, apply: 'Wand' }, { id: 'fire', at: 1, trigger: 'Fire' }],
      expect: [
        { check: 'state', before: 'fire', current: { Mana: 100 } },
        { check: 'state', after: 'fire', current: { Mana: 40 } },
      ],
    });
    passes(s);
    expect(play(s).trace!.events.filter((e) => e.ability !== undefined).map((e) => [e.event, e.timeline]))
      .toEqual([['activated', 1], ['ended', undefined], ['activated', 1], ['ended', undefined]]);
  });

  test('a trigger goes on after an attempt that fails', () => {
    passes(scenario({
      id: 'A08', world: { ...zap, attributes: [{ name: 'Mana', baseValue: 50 }] },
      timeline: [{ id: 'w', at: 0, apply: 'Wand' }, { id: 'fire', at: 1, trigger: 'Fire' }],
      expect: [{ check: 'state', after: 'fire', current: { Mana: 20 } }],
    }));
  });

  test('ungrant on a grant an instance holds returns false and changes nothing', () => {
    const s = scenario({
      id: 'A09', world: zap,
      timeline: [{ id: 'w', at: 0, apply: 'Wand' }, { id: 'u', at: 1, ungrant: 'Zap', handle: { held_by: 'w' } }],
      expect: [
        { check: 'ungrant', id: 'u', removed: false },
        { check: 'grants', after: 'u', grants: [{ ability: 'Zap', level: 1, input: 'Fire' }, { ability: 'Zap', level: 1, input: 'Fire', held_by: 'w' }] },
      ],
    });
    passes(s);
    expect(play(s).trace!.events.map((e) => e.event)).toEqual(['applied']);
    expect(compareCore(s, [{ removed: true }, play(s).observations[1]!])).toEqual(['expect[0] ungrant: removed: expected false, got true']);
  });

  test('an ungrant entry needs a held_by handle', () => {
    const s = scenario({ id: 'A10', world: zap, timeline: [{ id: 'u', at: 1, ungrant: 'Zap' }], expect: [] });
    expect(() => playCoreScenario(s)).toThrow(ScenarioError);
  });
});

describe('§10.7 rule 9: an event made while another is processed', () => {
  test('a cleanup removal during the removal of the granting instance completes a tag wait before that instance\'s tags leave', () => {
    // Strike, granted by Sword, applies Guard and waits; removing Sword cancels Strike, whose
    // cleanup removes Guard. Watch's wait on State.Guard completes then, and Probe needs
    // Item.Sword, which Sword still grants at that moment.
    passes(scenario({
      id: 'A11', duration: 4,
      world: {
        attributes,
        grants: [{ abilityClass: 'Watch' }],
        effects: [
          { name: 'Sword', durationPolicy: 'Infinite', grantedTags: ['Item.Sword'], grantedAbilities: [{ abilityClass: 'Strike' }] },
          owned('Guard', 'State.Guard'),
          { name: 'Probe', durationPolicy: 'Infinite', applicationRequiredTags: ['Item.Sword'], grantedTags: ['Seen.Sword'] },
        ],
        abilities: [
          { name: 'Strike', tasks: [
            { type: 'ApplyEffectToOwner', params: { effectClass: 'Guard' } },
            { type: 'WaitDelay', params: { duration: 5 } },
            { type: 'RemoveEffectFromOwner', params: { effectClass: 'Guard' } },
          ] },
          { name: 'Watch', tasks: [
            { type: 'WaitTagRemoved', params: { tag: 'State.Guard' } },
            { type: 'ApplyEffectToOwner', params: { effectClass: 'Probe' } },
          ] },
        ],
      },
      timeline: [
        { id: 's', at: 0, apply: 'Sword', remove_at: 3 },
        { id: 'strike', at: 1, activate: 'Strike' },
        { id: 'watch', at: 2, activate: 'Watch' },
      ],
      expect: [
        { check: 'state', at: 3, tags: { 'State.Guard': 0, 'Item.Sword': 0, 'Seen.Sword': 1 } },
        { check: 'active', at: 3, ability: 'Watch', active: false },
        { check: 'events', effect: 'Probe', sequence: [{ event: 'applied', at: 3 }] },
      ],
    }));
  });
});
