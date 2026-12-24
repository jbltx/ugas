// The scenario driver's grant parts (conformance/core/README.md on spec main: `world.grants`, an
// effect's `grantedAbilities`, `grant` entries, the `grants` check, `saved` with grants, grant
// load refusals, trace `grants` and `granted` / `ungranted`). The scenarios are small and inline.
import { describe, expect, test } from 'vitest';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario, type Play } from '../src/scenario/driver.ts';
import type { CoreScenario } from '../src/scenario/types.ts';

const mana = [{ name: 'Mana', baseValue: 100 }];
const play = (s: CoreScenario): Play => {
  const p = playCoreScenario(s, { trace: true });
  if (typeof p === 'symbol') throw new Error('unsupported');
  return p;
};
const passes = (s: CoreScenario) => expect(compareCore(s, play(s).observations)).toEqual([]);

const base = { series: 'H', title: '', spec: ['9.8'] };

describe('scenario grants', () => {
  test('world grants are made at creation and are in the initial trace state', () => {
    const s = {
      ...base, id: 'T01', duration: 1, timeline: [],
      world: { attributes: mana, effects: [], grants: [{ abilityClass: 'Attack', inputId: 'Fire' }, { abilityClass: 'Block', level: 2 }] },
      expect: [{ check: 'grants', at: 0, grants: [{ ability: 'Attack', level: 1, input: 'Fire' }, { ability: 'Block', level: 2 }] }],
    } as unknown as CoreScenario;
    passes(s);
    expect(play(s).trace!.initial!.grants).toEqual([{ ability: 'Attack', level: 1, input: 'Fire' }, { ability: 'Block', level: 2 }]);
  });

  test('a grant entry with ungrant_at has a granted and an ungranted event', () => {
    const s = {
      ...base, id: 'T02', duration: 3,
      world: { attributes: mana, effects: [] },
      timeline: [{ at: 1, grant: 'Kick', id: 'k', level: 3, ungrant_at: 2 }],
      expect: [
        { check: 'grants', before: 'k', grants: [] },
        { check: 'grants', after: 'k', grants: [{ ability: 'Kick', level: 3 }] },
        { check: 'grants', at: 2, grants: [] },
      ],
    } as unknown as CoreScenario;
    passes(s);
    expect(play(s).trace!.events.map((e) => [e.at, e.event, e.ability, e.timeline])).toEqual([
      [1, 'granted', 'Kick', 0], [2, 'ungranted', 'Kick', undefined],
    ]);
  });

  test('an effect grant is held by its application, and has no event of its own', () => {
    const s = {
      ...base, id: 'T03', duration: 4,
      world: { attributes: mana, effects: [{ name: 'Sword', durationPolicy: 'HasDuration', duration: 2, grantedAbilities: [{ abilityClass: 'Strike' }] }] },
      timeline: [{ at: 0, grant: 'Kick', id: 'k' }, { at: 1, apply: 'Sword', id: 's' }],
      expect: [
        { check: 'grants', after: 's', grants: [{ ability: 'Kick', level: 1 }, { ability: 'Strike', level: 1, held_by: 's' }] },
        { check: 'grants', at: 3, grants: [{ ability: 'Kick', level: 1 }] },
      ],
    } as unknown as CoreScenario;
    passes(s);
    const events = play(s).trace!.events;
    expect(events.map((e) => e.event)).toEqual(['granted', 'applied', 'expired']);
    expect(events[1]!.state!.grants).toEqual([{ ability: 'Kick', level: 1 }, { ability: 'Strike', level: 1, held_by: 1 }]);
    expect(events[2]!.state!.grants).toEqual([{ ability: 'Kick', level: 1 }]);
    // A wrong holder fails the check.
    const wrong = structuredClone(s);
    (wrong.expect[0] as unknown as { grants: { held_by?: string }[] }).grants[1]!.held_by = 'k';
    expect(compareCore(wrong, play(wrong).observations)).not.toEqual([]);
  });

  test('a saved check compares grants without handles and GrantHandles as a count', () => {
    const s = {
      ...base, id: 'T04', series: 'S', duration: 3,
      world: { attributes: mana, grants: [{ abilityClass: 'Attack' }],
        effects: [{ name: 'Kit', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Bandage' }, { abilityClass: 'Splint' }] }] },
      timeline: [{ at: 1, apply: 'Kit', id: 'k' }, { at: 2, save: 'mid' }, { at: 2, restore: 'mid', id: 'r' }],
      expect: [
        { check: 'saved', save: 'mid', grants: [{ abilityClass: 'Attack', level: 1 }],
          effects: [{ effectClass: 'Kit', durationPolicy: 'Infinite', level: 1, instigatorGC: 'controller', grantHandles: 2 }] },
        { check: 'grants', after: 'r', grants: [{ ability: 'Attack', level: 1 }, { ability: 'Bandage', level: 1, held_by: 'k' }, { ability: 'Splint', level: 1, held_by: 'k' }] },
      ],
    } as unknown as CoreScenario;
    passes(s);
    const wrong = structuredClone(s);
    (wrong.expect[0] as unknown as { effects: { grantHandles: number }[] }).effects[0]!.grantHandles = 1;
    expect(compareCore(wrong, play(wrong).observations).join()).toMatch(/grantHandles/);
  });

  test('a load whose GrantHandles disagree with the effect is refused and changes nothing', () => {
    const s = {
      ...base, id: 'T05', series: 'S', duration: 2,
      world: { attributes: mana, effects: [{ name: 'Kit', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Bandage' }, { abilityClass: 'Splint' }] }] },
      timeline: [{ at: 0, apply: 'Kit', id: 'k' }, { at: 1, id: 'bad', load: {
        version: 1, ownerActorId: 'controller', attributeSets: [{ name: 'attributes', attributes: [{ name: 'Mana', baseValue: 100 }] }],
        activeEffects: [{ handle: '1', effectClass: 'Kit', durationPolicy: 'Infinite', level: 1, instigatorGC: 'controller', grantHandles: ['1'] }],
        grantedAbilities: [] } }],
      expect: [
        { check: 'load', id: 'bad', outcome: 'refused', reason: 'content-mismatch' },
        { check: 'grants', after: 'bad', grants: [{ ability: 'Bandage', level: 1, held_by: 'k' }, { ability: 'Splint', level: 1, held_by: 'k' }] },
      ],
    } as unknown as CoreScenario;
    passes(s);
  });

  test('a pack-free world without grants has no grants key in its trace', () => {
    const s = {
      ...base, id: 'T06', duration: 1, world: { attributes: mana, effects: [{ name: 'Buff', durationPolicy: 'Infinite' }] },
      timeline: [{ at: 0, apply: 'Buff' }], expect: [],
    } as unknown as CoreScenario;
    const t = play(s).trace!;
    expect(t.initial).not.toHaveProperty('grants');
    expect(t.events[0]!.state).not.toHaveProperty('grants');
  });
});
