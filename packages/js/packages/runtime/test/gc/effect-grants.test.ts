// Abilities granted by effects (§9.8), grant handles and grant order (§8.1), RemoveAbility (§4.5)
// and activation by name (§8.3).
import { describe, expect, test } from 'vitest';
import { ControllerGroup, GameplayController, type EffectEvent } from '../../src/gc/controller.ts';
import { normalizeEffect } from '../../src/gc/effects.ts';

const mod = (attribute: string, operation: string, magnitude: unknown) => ({ attribute: attribute, operation: operation, magnitude: magnitude });
const grant = (ability: string, extra: Record<string, unknown> = {}) => ({ abilityClass: ability, ...extra });
const effects = [
  { name: 'Sword', durationPolicy: 'Infinite', grantedTags: ['State.Armed'], grantedAbilities: [grant('Slash', { inputId: 'Attack' })] },
  { name: 'Kit', durationPolicy: 'Infinite', grantedAbilities: [grant('Bandage'), grant('Splint', { level: 3 })] },
  { name: 'Rage', durationPolicy: 'HasDuration', duration: 5, grantedTags: ['State.Raging'], grantedAbilities: [grant('Roar')] },
  { name: 'Aura', durationPolicy: 'HasDuration', duration: 5, executionPolicy: 'RunInMerge', grantedAbilities: [grant('Roar')] },
  { name: 'Stance', durationPolicy: 'HasDuration', duration: 2, executionPolicy: 'RunInSequence', grantedAbilities: [grant('Roar')] },
  { name: 'Gated', durationPolicy: 'Infinite', applicationRequiredTags: ['State.Ready'], grantedAbilities: [grant('Roar')] },
  { name: 'Capped', durationPolicy: 'Infinite', maxInstances: 1, grantedAbilities: [grant('Roar')] },
  { name: 'Odd', durationPolicy: 'Infinite', grantedAbilities: [grant('Nope'), grant('Roar'), grant('Ext')] },
  { name: 'Two', durationPolicy: 'Infinite', grantedAbilities: [grant('Hold'), grant('Hold2')] },
  { name: 'Held', durationPolicy: 'Infinite', grantedAbilities: [grant('SelfRemove')] },
  { name: 'Marker', durationPolicy: 'Infinite', grantedTags: ['State.Marked'] },
  { name: 'Marker2', durationPolicy: 'Infinite', grantedTags: ['State.Marked2'] },
  { name: 'Hit', durationPolicy: 'Instant', modifiers: [mod('Health', 'Add', -5)] },
  { name: 'Ready', durationPolicy: 'Infinite', grantedTags: ['State.Ready'] },
];
const wait = { type: 'WaitGameplayEvent', params: { eventTag: 'Event.Never' } };
const abilities = [
  { name: 'Slash', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Hit' } }] },
  { name: 'Bandage' }, { name: 'Splint', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Hit' } }] },
  { name: 'Roar', tasks: [wait] },
  { name: 'Hold', tasks: [wait, { type: 'RemoveEffectFromOwner', params: { effectClass: 'Marker' } }] },
  { name: 'Hold2', tasks: [wait, { type: 'RemoveEffectFromOwner', params: { effectClass: 'Marker2' } }] },
  {
    name: 'SelfRemove', tasks: [
      { type: 'RemoveEffectFromOwner', params: { effectClass: 'Held' } },
      { type: 'ApplyEffectToOwner', params: { effectClass: 'Hit' } },
      { type: 'RemoveEffectFromOwner', params: { effectClass: 'Marker' } },
    ],
  },
  { name: 'Ext', tasks: [{ type: 'Teleport' }] },
];
const make = (group = new ControllerGroup()) => new GameplayController({
  group, attributes: [{ name: 'Health', baseValue: 50 }], effects, abilities,
});
const list = (gc: GameplayController) => gc.grantedAbilities().map((g) => `${g.ability}@${g.handle}${g.sourceEffect ? `<${g.sourceEffect.effect}#${g.sourceEffect.handle}` : ''}${g.active ? '*' : ''}`);
const handleOf = (gc: GameplayController, ability: string, nth = 0) => gc.grantedAbilities().filter((g) => g.ability === ability)[nth]!.handle;

describe('normalization (§9.8)', () => {
  test('entries: Level defaults to 1, InputID kept', () => {
    expect(normalizeEffect(effects[0]).grantedAbilities).toEqual([{ ability: 'Slash', level: 1, inputId: 'Attack' }]);
    expect(normalizeEffect(effects[1]).grantedAbilities).toEqual([{ ability: 'Bandage', level: 1 }, { ability: 'Splint', level: 3 }]);
  });
  test.each([
    [{ durationPolicy: 'Instant', grantedAbilities: [] }, /"E": grantedAbilities: an Instant effect/],
    [{ durationPolicy: 'Instant', grantedAbilities: [grant('A')] }, /an Instant effect/],
    [{ durationPolicy: 'Infinite', grantedAbilities: [grant('A', { level: 0 })] }, /grantedAbilities\[0\]\.level/],
    [{ durationPolicy: 'Infinite', grantedAbilities: [grant('A', { level: 1.5 })] }, /grantedAbilities\[0\]\.level/],
    [{ durationPolicy: 'Infinite', grantedAbilities: [grant('A', { inputId: 3 })] }, /grantedAbilities\[0\]\.inputId/],
    [{ durationPolicy: 'Infinite', grantedAbilities: [grant('A', { RemoveOnEffectRemoval: true })] }, /RemoveOnEffectRemoval: unknown field/],
    [{ durationPolicy: 'Infinite', grantedAbilities: [{}] }, /abilityClass/],
  ])('refuses %j', (extra, error) => {
    expect(() => normalizeEffect({ name: 'E', ...extra })).toThrow(error);
  });
  test('an empty list on a durational effect grants nothing', () => {
    expect(normalizeEffect({ name: 'E', durationPolicy: 'Infinite', grantedAbilities: [] }).grantedAbilities).toBeUndefined();
  });
});

describe('rule 1: one grant per entry, when the instance becomes active', () => {
  test('in declaration order, held by the instance, at the entry level', () => {
    const gc = make();
    const kit = gc.applyEffect('Kit').handle!;
    expect(gc.grantedAbilities()).toEqual([
      { handle: 1, ability: 'Bandage', level: 1, active: false, sourceEffect: { handle: kit, effect: 'Kit' } },
      { handle: 2, ability: 'Splint', level: 3, active: false, sourceEffect: { handle: kit, effect: 'Kit' } },
    ]);
  });
  test('the applied event sees the grants; the removed event no longer does', () => {
    const group = new ControllerGroup();
    const seen: string[] = [];
    const gc = make(group);
    group.observer = { created() {}, ability() {}, effect: (c, e: EffectEvent) => { if (e.effect === 'Sword') seen.push(`${e.event}:${list(c).join(',')}`); } };
    const h = gc.applyEffect('Sword').handle!;
    gc.removeEffect(h);
    expect(seen).toEqual(['applied:Slash@1<Sword#1', 'removed:']);
  });
  test('a failed application makes no grant and takes no grant handle', () => {
    const gc = make();
    expect(gc.applyEffect('Gated').outcome).toBe('rejected');
    expect(gc.grantedAbilities()).toEqual([]);
    expect(gc.grantAbility('Bandage')).toBe(1);
  });
  test('the cap refuses the application and its grant (H13)', () => {
    const gc = make();
    gc.applyEffect('Capped');
    expect(gc.applyEffect('Capped').outcome).toBe('rejected');
    expect(list(gc)).toEqual(['Roar@1<Capped#1']);
  });
  test('a granted ability runs at the level of its grant', () => {
    const gc = make();
    gc.applyEffect('Kit', { level: 7 });
    expect(gc.tryActivateAbility(handleOf(gc, 'Splint')).activated).toBe(true);
    expect(gc.currentValue('Health')).toBe(45);
  });
});

describe('rule 2: one set of grants per running instance', () => {
  test('RunInParallel: each instance holds its own grant', () => {
    const gc = make();
    gc.applyEffect('Rage');
    gc.applyEffect('Rage');
    expect(list(gc)).toEqual(['Roar@1<Rage#1', 'Roar@2<Rage#2']);
  });
  test('RunInMerge: a re-application keeps the grant, its handle and its attempt in progress', () => {
    const gc = make();
    gc.applyEffect('Aura');
    gc.tryActivateAbility(1);
    gc.advance(3);
    expect(gc.applyEffect('Aura', { level: 4 }).outcome).toBe('merged');
    expect(gc.grantedAbilities()).toEqual([{ handle: 1, ability: 'Roar', level: 1, active: true, sourceEffect: { handle: 1, effect: 'Aura' } }]);
    gc.advance(4.9);
    expect(gc.isAbilityActive(1)).toBe(true);
    gc.advance(0.1);
    expect(gc.grantedAbilities()).toEqual([]);
  });
  test('RunInSequence: a waiting instance holds none; the hand-over removes the grant, cancels its attempt, and grants anew', () => {
    const gc = make();
    gc.applyEffect('Stance');
    expect(gc.applyEffect('Stance').outcome).toBe('queued');
    expect(list(gc)).toEqual(['Roar@1<Stance#1']);
    gc.tryActivateAbility(1);
    gc.grantAbility('Bandage');
    gc.advance(2);
    expect(list(gc)).toEqual(['Bandage@2', 'Roar@3<Stance#2']);
    gc.advance(2);
    expect(list(gc)).toEqual(['Bandage@2']);
  });
  test('a waiting instance removed while it waits grants nothing (H07)', () => {
    const gc = make();
    gc.applyEffect('Stance');
    const b = gc.applyEffect('Stance').handle!;
    expect(gc.removeEffect(b)).toBe(true);
    gc.advance(2);
    expect(gc.grantedAbilities()).toEqual([]);
    expect(gc.grantAbility('Bandage')).toBe(2);
  });
  test('an application at the expiry instant comes first: both grants for that moment (H11)', () => {
    const gc = make();
    gc.applyEffect('Rage');
    gc.advanceUntil(5);
    gc.applyEffect('Rage');
    expect(list(gc)).toEqual(['Roar@1<Rage#1', 'Roar@2<Rage#2']);
    gc.flush();
    expect(list(gc)).toEqual(['Roar@2<Rage#2']);
  });
});

describe('rule 3: the level is the entry\'s', () => {
  test('the instance level plays no part', () => {
    const gc = make();
    gc.applyEffect('Kit', { level: 5 });
    expect(gc.grantedAbilities().map((g) => g.level)).toEqual([1, 3]);
  });
});

describe('rule 4: removal', () => {
  test('an expiry cancels the active attempt and removes the grant; the ability never runs without its effect', () => {
    const gc = make();
    gc.applyEffect('Rage');
    gc.tryActivateAbility(1);
    gc.advance(5);
    expect(gc.grantedAbilities()).toEqual([]);
    expect(gc.tryActivateAbility(1).failed).toBe('Granted');
  });
  test('attempts are cancelled in activation order across the grants, before the modifiers, tags and the removal event', () => {
    const gc = make();
    gc.applyEffect('Marker');
    gc.applyEffect('Marker2');
    const two = gc.applyEffect('Two').handle!;
    gc.tryActivateAbility(handleOf(gc, 'Hold2'));
    gc.tryActivateAbility(handleOf(gc, 'Hold'));
    const mark = gc.events.length;
    gc.removeEffect(two);
    expect(gc.events.slice(mark).map((e) => `${e.event} ${e.effect}`)).toEqual(['removed Marker2', 'removed Marker', 'removed Two']);
    expect(gc.grantedAbilities()).toEqual([]);
  });
  test('the cancellation sees the effect\'s tags still held', () => {
    const group = new ControllerGroup();
    const gc = make(group);
    gc.applyEffect('Rage');
    gc.tryActivateAbility(1);
    const tags: number[] = [];
    group.observer = { created() {}, effect() {}, ability: (c, e) => { if (e.event === 'cancelled') tags.push(c.tagCount('State.Raging')); } };
    gc.advance(5);
    expect(tags).toEqual([1]);
    expect(gc.tagCount('State.Raging')).toBe(0);
  });
});

describe('rule 5: RemoveAbility', () => {
  test('false and nothing changes for a held grant or an unknown handle', () => {
    const gc = make();
    gc.applyEffect('Sword');
    const before = JSON.stringify(gc.captureState());
    expect(gc.removeAbility(1)).toBe(false);
    expect(gc.ungrantAbility(1)).toBe(false);
    expect(gc.ungrantAbilities([1])).toBe(0);
    expect(gc.removeAbility(99)).toBe(false);
    expect(JSON.stringify(gc.captureState())).toBe(before);
  });
  test('a title grant: its attempt is cancelled, the grant goes, true', () => {
    const gc = make();
    const h = gc.grantAbility('Roar')!;
    gc.tryActivateAbility(h);
    expect(gc.removeAbility(h)).toBe(true);
    expect(gc.grantedAbilities()).toEqual([]);
    expect(gc.removeAbility(h)).toBe(false);
  });
});

describe('rule 6: a removal reached from the removal', () => {
  test('an ability whose own task removes the holding instance is cancelled at that task; cleanup tasks still run', () => {
    const gc = make();
    gc.applyEffect('Marker');
    const held = gc.applyEffect('Held').handle!;
    expect(gc.tryActivateAbility(handleOf(gc, 'SelfRemove')).activated).toBe(true);
    expect(gc.currentValue('Health')).toBe(50); // the task after it is skipped
    expect(gc.tagCount('State.Marked')).toBe(0); // the cleanup task ran
    expect(gc.removeEffect(held)).toBe(false);
    expect(gc.grantedAbilities()).toEqual([]);
  });
  test('removing the instance again from an end handler returns false', () => {
    const group = new ControllerGroup();
    const gc = make(group);
    const h = gc.applyEffect('Rage').handle!;
    gc.tryActivateAbility(1);
    const again: boolean[] = [];
    group.observer = { created() {}, effect() {}, ability: (c, e) => { if (e.event === 'cancelled') again.push(c.removeEffect(h)); } };
    expect(gc.removeEffect(h)).toBe(true);
    expect(again).toEqual([false]);
  });
  test('RunInMerge: an application made during the removal starts a new instance with new grants', () => {
    const group = new ControllerGroup();
    const gc = make(group);
    gc.applyEffect('Aura');
    gc.tryActivateAbility(1);
    const results: string[] = [];
    group.observer = { created() {}, effect() {}, ability: (c, e) => { if (e.event === 'cancelled') results.push(c.applyEffect('Aura').outcome); } };
    gc.removeEffect(1);
    group.observer = undefined;
    expect(results).toEqual(['applied']);
    expect(list(gc)).toEqual(['Roar@2<Aura#2']);
  });
  test('RunInSequence: an application during the removal goes behind the waiting instances', () => {
    const group = new ControllerGroup();
    const gc = make(group);
    gc.applyEffect('Stance');
    gc.applyEffect('Stance');
    gc.tryActivateAbility(1);
    const results: string[] = [];
    group.observer = { created() {}, effect() {}, ability: (c, e) => { if (e.event === 'cancelled') results.push(c.applyEffect('Stance').outcome); } };
    gc.removeEffect(1);
    group.observer = undefined;
    expect(results).toEqual(['queued']);
    expect(gc.activeEffects().map((e) => e.handle)).toEqual([2]);
    expect(list(gc)).toEqual(['Roar@2<Stance#2']);
    gc.advance(2);
    expect(list(gc)).toEqual(['Roar@3<Stance#3']);
  });
  test('RunInSequence: with none waiting, an application during the removal runs at once', () => {
    const group = new ControllerGroup();
    const gc = make(group);
    gc.applyEffect('Stance');
    gc.tryActivateAbility(1);
    const results: string[] = [];
    group.observer = { created() {}, effect() {}, ability: (c, e) => { if (e.event === 'cancelled') results.push(c.applyEffect('Stance').outcome); } };
    gc.removeEffect(1);
    group.observer = undefined;
    expect(results).toEqual(['applied']);
    expect(gc.activeEffects().map((e) => e.handle)).toEqual([2]);
    expect(list(gc)).toEqual(['Roar@2<Stance#2']);
  });
});

describe('rule 7: a refused grant', () => {
  test('no grant, no handle, the other entries are granted, reported once', () => {
    const gc = make();
    gc.applyEffect('Odd');
    gc.applyEffect('Odd');
    expect(list(gc)).toEqual(['Roar@1<Odd#1', 'Roar@2<Odd#2']);
    expect(gc.grantAbility('Bandage')).toBe(3);
    expect(gc.refusedGrants().map((r) => [r.ability, r.code, r.effect])).toEqual([['Nope', 'data-refused', 'Odd'], ['Ext', 'not-implemented', 'Odd']]);
  });
  test('checkEffectGrants reports at load; an application reports nothing again', () => {
    const gc = make();
    expect(gc.checkEffectGrants('Odd').map((r) => r.ability)).toEqual(['Nope', 'Ext']);
    gc.applyEffect('Odd');
    expect(gc.refusedGrants()).toHaveLength(2);
  });
});

describe('rule 8: the same ability, granted again', () => {
  test('a title grant and two instances are three grants, in grant order', () => {
    const gc = make();
    gc.grantAbility('Roar');
    gc.applyEffect('Rage');
    gc.applyEffect('Aura');
    expect(list(gc)).toEqual(['Roar@1', 'Roar@2<Rage#1', 'Roar@3<Aura#2']);
  });
});

describe('rule 10 and prediction', () => {
  test('a grant made or removed by an effect has no event of its own', () => {
    const gc = make();
    const mark = gc.events.length;
    gc.removeEffect(gc.applyEffect('Kit').handle!);
    expect(gc.events.slice(mark).map((e) => e.event)).toEqual(['applied', 'removed']);
  });
  test('a speculative application makes no grant (§13.7)', () => {
    const gc = make();
    gc.speculation = { overlay() {}, quiet: false };
    gc.applyEffect('Sword');
    gc.speculation = undefined;
    expect(gc.grantedAbilities()).toEqual([]);
    expect(gc.tagCount('State.Armed')).toBe(1);
  });
});

describe('grant handles and grant order (§8.1)', () => {
  test('one sequence for title grants and instances; a removed handle is never used again', () => {
    const gc = make();
    gc.grantAbility('Bandage');
    const kit = gc.applyEffect('Kit').handle!;
    gc.grantAbility('Roar');
    expect(list(gc)).toEqual(['Bandage@1', 'Bandage@2<Kit#1', 'Splint@3<Kit#1', 'Roar@4']);
    gc.removeEffect(kit);
    gc.applyEffect('Kit');
    expect(list(gc)).toEqual(['Bandage@1', 'Roar@4', 'Bandage@5<Kit#2', 'Splint@6<Kit#2']);
  });
});

describe('TryActivateAbilityByName (§8.3)', () => {
  test('the grants of the ability in grant order, stopping at the first that activates', () => {
    const gc = make();
    gc.grantAbility('Roar');
    gc.applyEffect('Rage');
    expect(gc.tryActivateAbilityByName('Roar').activated).toBe(true);
    expect(list(gc)).toEqual(['Roar@1*', 'Roar@2<Rage#1']);
    expect(gc.tryActivateAbilityByName('Roar').activated).toBe(true);
    expect(list(gc)).toEqual(['Roar@1*', 'Roar@2<Rage#1*']);
    // None activates: the last attempt's failure.
    expect(gc.tryActivateAbilityByName('Roar')).toEqual({ activated: false, failed: 'ConflictingActivation' });
  });
  test('no grant of the ability: the Granted check fails once', () => {
    const gc = make();
    expect(gc.tryActivateAbilityByName('Roar')).toEqual({ activated: false, failed: 'Granted' });
  });
});

describe('rules 4 and 9: pending attempts, and no other state', () => {
  test('removing the instance retires a pending attempt of its grant (§8.8.1)', () => {
    const gc = make();
    const h = gc.applyEffect('Rage').handle!;
    expect(gc.startAsyncActivation({ attemptId: 'x', ability: 'Roar' }).phase).toBe('PendingConfirmation');
    gc.removeEffect(h);
    expect(gc.attempts()[0]).toMatchObject({ attemptId: 'x', phase: 'Ended', outcome: 'Cancelled' });
  });
  test('the application tag tests are made once: losing the required tag suspends nothing', () => {
    const gc = make();
    const ready = gc.applyEffect('Ready').handle!;
    gc.applyEffect('Gated');
    gc.removeEffect(ready);
    expect(list(gc)).toEqual(['Roar@1<Gated#2']);
  });
});
