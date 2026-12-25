// World save and load (§14.6): the anchor of a placement the host never moved (§18.2 rule 2), the
// Time of a save when the host advances the group, and a GC the host keeps outside the world across
// a load that sets the clock back.
import { describe, expect, test } from 'vitest';
import { InvalidSavedStateError } from '../src/errors.ts';
import { ControllerGroup, GameplayController } from '../src/gc/controller.ts';
import { createWorld } from '../src/index.ts';
import type { Game } from '../src/game.ts';

const game = (): Game => ({
  entities: [],
  byType: {
    attribute_set: { W: { name: 'W', attributes: [{ name: 'Health', defaultBaseValue: 100 }, { name: 'Speed', defaultBaseValue: 10 }] } },
    gameplay_controller: { Walker: { name: 'Walker', attributeSets: [{ name: 'W' }], ownedTags: ['Unit'], startupEffects: [] } },
    gameplay_effect: {
      Slow: { name: 'Slow', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Speed', operation: 'Add', magnitude: -4 }] },
      Shield: { name: 'Shield', durationPolicy: 'HasDuration', duration: 10 },
    },
  },
} as unknown as Game);
const scene = {
  name: 'Marsh', placements: [{ controller: 'Walker', instanceId: 'w', position: [10, 0, 0] }],
  regions: [{ name: 'Swamp', shape: 'Sphere', origin: [10, 0, 0], radius: 5, appliedEffects: ['Slow'] }],
};
type Save = Record<string, any>;
const world = (group?: ControllerGroup) => createWorld(game(), undefined, { scene, ...(group && { group }) } as never);
const text = (w: ReturnType<typeof world>): Save => JSON.parse(JSON.stringify(w.save()));

describe('§14.6 the anchor of a placement the host never moved', () => {
  test('is its Position from creation, and the save holds it', () => {
    const w = world();
    expect(w.controller('w').anchor).toEqual([10, 0, 0]);
    expect(text(w).instances[0]).toMatchObject({ position: [10, 0, 0], rotation: [0, 0, 0, 1] });
  });

  test('saved and loaded into a fresh world, the instance is in its region as before', () => {
    const w = world();
    w.advance(0.5);
    expect(w.regionsOf('w')).toEqual(['Swamp']);
    const s = text(w);
    const fresh = world();
    fresh.load(s);
    expect(fresh.controller('w').anchor).toEqual([10, 0, 0]);
    expect(fresh.regionsOf('w')).toEqual(['Swamp']);
    fresh.advance(0.5);
    expect(fresh.regionsOf('w')).toEqual(['Swamp']);
    expect(fresh.controller('w').currentValue('Speed')).toBe(6);
  });

  test('an entry with no Position restores no anchor: the placement Position is not read, and the instance leaves every region', () => {
    const w = world();
    w.advance(0.5);
    const s = text(w);
    delete s.instances[0].position;
    delete s.instances[0].rotation;
    w.load(s);
    expect(w.controller('w').anchor).toBeUndefined();
    expect(w.getSnapshot().instances[0]!.position).toBeNull();
    // Membership comes from the snapshot; the next evaluation finds the instance outside.
    expect(w.regionsOf('w')).toEqual(['Swamp']);
    w.evaluateRegions();
    expect(w.regionsOf('w')).toEqual([]);
    expect(w.controller('w').activeEffects().map((e) => e.effect)).not.toContain('Slow');
    expect(w.controller('w').currentValue('Speed')).toBe(10);
    expect(text(w).instances[0].position).toBeUndefined();
  });

  test('an entry with Rotation and no Position is malformed, and nothing changes', () => {
    const w = world();
    w.advance(0.5);
    w.setAnchorPose('w', [11, 0, 0]);
    const s = text(w);
    const before = JSON.stringify(text(w));
    delete s.instances[0].position;
    expect(() => w.load(s)).toThrow(expect.objectContaining({ reason: 'malformed' }));
    expect(() => w.load(s)).toThrow(InvalidSavedStateError);
    expect(JSON.stringify(text(w))).toBe(before);
    expect(w.controller('w').anchor).toEqual([11, 0, 0]);
  });
});

describe('§14.6 Time of a save when the host advances the group', () => {
  test('is the group clock, and loads back to it', () => {
    const group = new ControllerGroup();
    const w = world(group);
    group.advanceUntil(2);
    group.flush();
    const s = text(w);
    expect(s.time).toBe(2);
    expect(w.getSnapshot().time).toBe(2);
    const g2 = new ControllerGroup();
    const fresh = world(g2);
    fresh.load(s);
    expect(g2.time).toBe(2);
    expect(fresh.getSnapshot().time).toBe(2);
    expect(fresh.controller('w').time).toBe(2);
    fresh.advance(1);
    expect(fresh.getSnapshot().time).toBe(3);
    expect(text(fresh).time).toBe(3);
  });
});

describe('§14.6 a GC the host keeps outside the world, on the world clock, across a load that sets it back', () => {
  const mod = (attribute: string, magnitude: number) => ({ attribute, operation: 'Add', magnitude });
  const setup = () => {
    const group = new ControllerGroup();
    const w = world(group);
    const outside = new GameplayController({
      group,
      attributes: [{ name: 'Health', baseValue: 100 }, { name: 'Armor', baseValue: 10 }],
      effects: [
        { name: 'Shield', durationPolicy: 'HasDuration', duration: 10, modifiers: [mod('Armor', 50)] },
        { name: 'Drip', durationPolicy: 'HasDuration', duration: 6, period: { period: 1 }, modifiers: [mod('Health', -5)] },
        { name: 'Cool', durationPolicy: 'HasDuration', duration: 3, grantedTags: ['Cooldown.Cast'] },
        { name: 'Mark', durationPolicy: 'Infinite', grantedTags: ['State.Marked'] },
      ],
      abilities: [{ name: 'Cast', cooldown: 'Cool', tasks: [{ type: 'WaitDelay', params: { duration: 2 } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Mark' } }] }],
    } as never);
    const cast = outside.grantAbility('Cast')!;
    w.advance(2);
    const s = text(w);
    // At 2: Shield (10 s), Drip (6 s, every 1 s), Cast (cooldown 3 s, waits 2 s).
    outside.applyEffect('Shield');
    outside.applyEffect('Drip');
    expect(outside.tryActivateAbility(cast).activated).toBe(true);
    w.advance(1.5);
    // At 3.5: Shield 8.5 left, Drip 4.5 left and 0.5 into its period (one execution), Cool 1.5 left, the wait 0.5 left.
    expect(outside.baseValue('Health')).toBe(95);
    return { group, w, outside, s };
  };

  test('is moved to Time, each deadline keeping the time it had left', () => {
    const { group, w, outside, s } = setup();
    const handles = outside.activeEffects();
    w.load(s);
    expect(outside.time).toBe(2);
    expect(group.time).toBe(2);
    expect(outside.activeEffects()).toEqual(handles);
    expect(outside.baseValue('Health')).toBe(95);
    expect(outside.tagCount('Cooldown.Cast')).toBe(1);
    w.advance(0.5); // 2.5: Drip executes, the wait completes
    expect(outside.baseValue('Health')).toBe(90);
    expect(outside.tagCount('State.Marked')).toBe(1);
    expect(outside.tagCount('Cooldown.Cast')).toBe(1);
    w.advance(1); // 3.5: Cool expires, Drip executes
    expect(outside.tagCount('Cooldown.Cast')).toBe(0);
    expect(outside.baseValue('Health')).toBe(85);
    w.advance(3); // 6.5: Drip's last execution, then it expires
    expect(outside.baseValue('Health')).toBe(70);
    expect(outside.activeEffects().map((e) => e.effect)).not.toContain('Drip');
    expect(outside.currentValue('Armor')).toBe(60);
    w.advance(3.5); // 10: Shield has 0.5 left
    expect(outside.currentValue('Armor')).toBe(60);
    w.advance(0.5); // 10.5: Shield expires
    expect(outside.currentValue('Armor')).toBe(10);
  });

  test('applications both ways are applied after the load, and the world advances', () => {
    const { w, outside, s } = setup();
    w.load(s);
    expect(w.controller('w').applyEffect('Shield', { source: outside }).outcome).toBe('applied');
    expect(outside.applyEffect('Shield', { source: w.controller('w') }).outcome).toBe('applied');
    w.advance(1);
    expect(w.getSnapshot().time).toBe(3);
    expect(outside.time).toBe(3);
  });

  test('a refused load leaves it exactly as it was', () => {
    const { w, outside, s } = setup();
    const before = JSON.stringify(outside.captureState());
    s.instances[0].rotation = [0, 0, 0, 1];
    delete s.instances[0].position;
    expect(() => w.load(s)).toThrow(InvalidSavedStateError);
    expect(JSON.stringify(outside.captureState())).toBe(before);
    expect(outside.time).toBe(3.5);
  });
});
