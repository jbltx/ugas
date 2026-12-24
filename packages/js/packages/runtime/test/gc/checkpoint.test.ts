// Controller checkpoints (§13.8.3) and the speculation hooks (§13.7, §13.8.4).
import { describe, expect, test } from 'vitest';
import { errorCode } from '../../src/errors.ts';
import { ControllerGroup, GameplayController, type Speculation } from '../../src/gc/controller.ts';
import { normalizeEffect, type EffectDefinition } from '../../src/gc/effects.ts';
import type { ControllerCheckpoint } from '../../src/gc/checkpoint.ts';

const ab = (backing: string, extra: Record<string, unknown> = {}) => ({ type: 'AttributeBased', backingAttribute: backing, ...extra });
const mod = (attribute: string, operation: string, magnitude: unknown) => ({ attribute: attribute, operation: operation, magnitude: magnitude });
const effects = [
  { name: 'Burn', durationPolicy: 'HasDuration', duration: 2, grantedTags: ['State.Burning'], modifiers: [mod('Power', 'Add', 5)] },
  { name: 'Tick', durationPolicy: 'HasDuration', duration: 3.5, period: { period: 1 }, modifiers: [mod('Health', 'Add', -1)] },
  { name: 'Chain', durationPolicy: 'HasDuration', duration: 1, executionPolicy: 'RunInSequence', grantedTags: ['State.Chained'] },
  { name: 'Hit', durationPolicy: 'Instant', modifiers: [mod('Health', 'Add', -5)] },
  { name: 'Aura', durationPolicy: 'Infinite', modifiers: [mod('Health', 'Add', ab('Power'))] },
  { name: 'Frozen', durationPolicy: 'Infinite', modifiers: [mod('Health', 'Add', ab('Power', { snapshot: true }))] },
  { name: 'Cost', durationPolicy: 'Instant', modifiers: [mod('Power', 'Add', -1)] },
  { name: 'Spawn', durationPolicy: 'Instant', effectTags: ['Gameplay.Effect.AuthoritativeOnly'], modifiers: [mod('Health', 'Add', 100)] },
];
const abilities = [
  { name: 'Delayed', tasks: [{ type: 'WaitDelay', params: { duration: 2 } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Hit' } }] },
  { name: 'OnEvent', tasks: [{ type: 'WaitGameplayEvent', params: { eventTag: 'Event.Go' } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Hit' } }] },
  { name: 'Strike', tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'Hit' } }] },
  { name: 'Summon', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Spawn' } }] },
  { name: 'Paid', cost: 'Cost', tasks: [{ type: 'WaitGameplayEvent', params: { eventTag: 'Event.Never' } }] },
];
const make = (group = new ControllerGroup(), power = 10) => new GameplayController({
  group, attributes: [{ name: 'Power', baseValue: power }, { name: 'Health', baseValue: 50 }], effects, abilities, ownedTags: ['State.Alive'],
});
const json = (cp: ControllerCheckpoint): ControllerCheckpoint => JSON.parse(JSON.stringify(cp));
const view = (gc: GameplayController) => ({
  time: gc.time, power: gc.currentValue('Power'), health: gc.currentValue('Health'), base: gc.baseValue('Health'),
  tags: Object.fromEntries(gc.explicitTags()), active: gc.activeEffects(), grants: gc.grantedAbilities(), attempts: gc.attempts(),
});

/** Plays `steps` on one controller, and on another that is round-tripped into a fresh controller after step `k`; returns both. */
function compare(steps: ((gc: GameplayController) => void)[], k: number) {
  const plain = make();
  for (const s of steps) s(plain);
  let other = make();
  steps.slice(0, k).forEach((s) => s(other));
  const cp = json(other.captureState());
  const before = other.events.length;
  other = make();
  const fresh = other.events.length; // its own owned-tags application
  other.restoreState(cp);
  steps.slice(k).forEach((s) => s(other));
  return { plain, restored: other, restoredEvents: other.events.slice(fresh), eventsAfter: plain.events.slice(before) };
}

describe('captureState', () => {
  test('is plain JSON data', () => {
    const gc = make();
    gc.applyEffect('Burn');
    gc.tryActivateAbility(gc.grantAbility('Delayed'));
    const cp = gc.captureState();
    expect(json(cp)).toEqual(cp);
    expect(cp).toMatchObject({ stream: { draws: 2 }, time: 0, attributes: { Power: 10, Health: 50 }, nextEffectHandle: 2 });
    // A generated definition is carried whole; a registered one by name.
    expect(cp.effects.map((e) => [typeof e.effect === 'string' ? e.effect : `inline ${e.effect.name}`, e.state])).toEqual([['inline <OwnedTags>', 'active'], ['Burn', 'active']]);
    expect(cp.abilities.active).toEqual([{ id: 1, grant: 1, cursor: 0, ownedTags: null, stream: { profile: 'ugas-pcg32-v1', increment: '1', state: expect.any(String), draws: 0 }, wait: { began: expect.any(Number), due: 2, tagAdded: [], tagRemoved: [], events: [], inputs: [] } }]);
  });
});

describe('restoreState', () => {
  test('`at` shifts every absolute time', () => {
    const gc = make();
    gc.applyEffect('Burn');
    gc.tryActivateAbility(gc.grantAbility('Delayed'));
    gc.advance(1);
    const cp = json(gc.captureState());
    const later = make();
    later.restoreState(cp, { at: 10 });
    expect(later.time).toBe(10);
    const shifted = later.captureState();
    expect(shifted.effects[1]).toMatchObject({ effect: 'Burn', start: 10 - 1, expireAt: 11 });
    expect(shifted.abilities.active[0]!.wait!.due).toBe(11);
    later.advanceUntil(10.5);
    later.flush();
    expect(later.tagCount('State.Burning')).toBe(1);
    later.advanceUntil(11);
    later.flush();
    expect(later.tagCount('State.Burning')).toBe(0);
    expect(later.baseValue('Health')).toBe(45);
    expect(later.events.slice(1).map((e) => [e.event, e.effect, e.at])).toEqual([['applied', 'Hit', 11], ['expired', 'Burn', 11]]); // a due wait first (§10.7 rule 8)
  });

  test('queued instances start when the running one ends', () => {
    const steps = [
      (gc: GameplayController) => { gc.applyEffect('Chain'); gc.applyEffect('Chain'); gc.applyEffect('Chain'); },
      (gc: GameplayController) => gc.advance(0.5),
      (gc: GameplayController) => gc.advance(2),
    ];
    const { plain, restored, restoredEvents, eventsAfter } = compare(steps, 2);
    expect(restored.captureState().effects.length).toBe(plain.captureState().effects.length);
    expect(view(restored)).toEqual(view(plain));
    expect(restoredEvents).toEqual(eventsAfter);
    expect(eventsAfter.map((e) => e.event)).toEqual(['expired', 'applied', 'expired', 'applied']);
  });

  test('a periodic effect restored mid-period keeps its schedule', () => {
    const steps = [(gc: GameplayController) => gc.applyEffect('Tick'), (gc: GameplayController) => gc.advance(1.5), (gc: GameplayController) => gc.advance(3)];
    const { plain, restored, restoredEvents, eventsAfter } = compare(steps, 2);
    expect(view(restored)).toEqual(view(plain));
    expect(restoredEvents).toEqual(eventsAfter);
    expect(eventsAfter.map((e) => `${e.event}@${e.at}`)).toEqual(['executed@2', 'executed@3', 'expired@3.5']);
  });

  test('an attempt waiting on a delay and one waiting on an event continue', () => {
    const activate = (name: string) => (gc: GameplayController) => gc.tryActivateAbility(gc.grantedAbilities().find((g) => g.ability === name)!.handle);
    const steps = [
      (gc: GameplayController) => { for (const a of abilities) gc.grantAbility(a.name); },
      activate('Delayed'), activate('OnEvent'), (gc: GameplayController) => gc.advance(1),
      (gc: GameplayController) => gc.sendGameplayEvent('Event.Go'), (gc: GameplayController) => gc.advance(1.5),
    ];
    const { plain, restored, restoredEvents, eventsAfter } = compare(steps, 4);
    expect(view(restored)).toEqual(view(plain));
    expect(restoredEvents).toEqual(eventsAfter);
    expect(plain.baseValue('Health')).toBe(40);
    expect(restored.grantedAbilities().every((g) => !g.active)).toBe(true);
  });

  test('a pending asynchronous attempt keeps its deadline and commits on its result', () => {
    const steps = [
      (gc: GameplayController) => { gc.grantAbility('Paid'); gc.startAsyncActivation({ attemptId: 'a1', ability: 'Paid', timeoutMs: 1000 }); },
      (gc: GameplayController) => gc.resolveAsyncValidation('a1', true),
    ];
    const { plain, restored } = compare(steps, 1);
    expect(view(restored)).toEqual(view(plain));
    expect(restored.attempts()).toEqual([{ attemptId: 'a1', ability: 'Paid', phase: 'Active', outcome: 'Accepted', deadline: 1000, holdsOwnedTags: false }]);
    expect(restored.currentValue('Power')).toBe(9);
    // The pending attempt and its deadline, restored before the result.
    const gc = make();
    steps[0]!(gc);
    const cp = json(gc.captureState());
    expect(cp.abilities.requests).toEqual([{ id: 'a1', ability: 'Paid', timeoutMs: 1000, deadline: 1000, started: 1, key: expect.any(Number), phase: 'PendingConfirmation', grant: 1 }]);
    const late = make();
    late.restoreState(cp);
    late.group.advanceUntil(1);
    late.flush();
    expect(late.attempts()[0]).toMatchObject({ phase: 'Ended', outcome: 'Rejected', rejected: 'Deadline' });
  });

  test('emits no event and calls nothing back', () => {
    const gc = make();
    gc.applyEffect('Burn');
    gc.applyEffect('Chain');
    gc.applyEffect('Chain');
    gc.grantAbility('OnEvent');
    gc.tryActivateAbility(gc.grantedAbilities()[0]!.handle);
    gc.startAsyncActivation({ attemptId: 'x', ability: 'OnEvent' });
    const cp = json(gc.captureState());
    const calls: string[] = [];
    const group = new ControllerGroup();
    const fresh = make(group);
    const counts = () => [fresh.events.length, group.events.length, fresh.attemptEvents.length];
    const before = counts();
    group.observer = { created: () => calls.push('created'), effect: () => calls.push('effect'), ability: () => calls.push('ability') };
    fresh.restoreState(cp);
    expect(counts()).toEqual(before);
    expect(calls).toEqual([]);
    expect(fresh.tagCount('State.Burning')).toBe(1);
    expect(fresh.tagCount('State.Chained')).toBe(1);
  });

  test('restore of its own checkpoint, then continuing, equals never having restored', () => {
    const run = (trip: boolean) => {
      const gc = make();
      gc.grantAbility('Delayed');
      gc.applyEffect('Tick');
      gc.applyEffect('Chain');
      gc.applyEffect('Chain');
      gc.tryActivateAbility(gc.grantedAbilities()[0]!.handle);
      for (let t = 0.25; t <= 4; t += 0.25) {
        if (trip) gc.restoreState(json(gc.captureState()), { keepOrder: true });
        gc.advanceUntil(t);
        gc.flush();
      }
      return { view: view(gc), events: gc.events, cp: gc.captureState() };
    };
    expect(run(true)).toEqual(run(false));
  });

  test('a live magnitude on another controller is named by its id in the group, and resolved on restore', () => {
    const group = new ControllerGroup();
    const mage = make(group, 30);
    const dummy = make(group, 0);
    dummy.applyEffect('Aura', { source: mage });
    dummy.applyEffect('Frozen', { source: mage });
    const cp = json(dummy.captureState());
    const aura = cp.effects.find((e) => e.effect === 'Aura')!;
    expect(aura.modifiers[0]).toMatchObject({ from: group.idOf(mage) });
    expect(cp.effects.find((e) => e.effect === 'Frozen')!.modifiers[0]).toEqual({ attribute: 'Health', operation: 'Add', magnitude: 30, captured: 30 });

    const g2 = new ControllerGroup();
    const mage2 = make(g2, 7);
    const dummy2 = make(g2, 0);
    dummy2.restoreState(cp);
    expect(dummy2.currentValue('Health')).toBe(50 + 7 + 30);
    mage2.applyEffect('Burn');
    expect(dummy2.currentValue('Health')).toBe(50 + 12 + 30);
  });

  test('an unresolvable reference throws checkpoint-unresolved and changes nothing', () => {
    const group = new ControllerGroup();
    const mage = make(group, 30);
    const dummy = make(group, 0);
    dummy.applyEffect('Aura', { source: mage });
    const cp = json(dummy.captureState());
    const alone = make();
    alone.applyEffect('Burn');
    const before = alone.captureState();
    const at = (f: () => void) => { try { f(); } catch (e) { return errorCode(e); } return undefined; };
    expect(at(() => alone.restoreState({ ...cp, effects: cp.effects.map((e) => ({ ...e, modifiers: e.modifiers.map((m) => ({ ...m, from: 5 })) })) }))).toBe('checkpoint-unresolved');
    expect(at(() => alone.restoreState({ ...cp, effects: [{ ...cp.effects[0]!, effect: 'Nope' }] }))).toBe('checkpoint-unresolved');
    expect(at(() => alone.restoreState({ ...cp, attributes: { Power: 1 } }))).toBe('checkpoint-unresolved');
    expect(at(() => alone.restoreState({ ...cp, abilities: { ...cp.abilities, grants: [{ handle: 1, ability: 'Nope', level: 1 }] } }))).toBe('checkpoint-unresolved');
    expect(alone.captureState()).toEqual(before);
  });

  test('capture throws checkpoint-unresolved for a live magnitude read from outside the group', () => {
    const mage = make();
    const dummy = make();
    dummy.applyEffect('Aura', { source: mage });
    expect(errorCode((() => { try { dummy.captureState(); } catch (e) { return e; } })())).toBe('checkpoint-unresolved');
  });
});

describe('speculation hooks', () => {
  test('EffectTags Gameplay.Effect.AuthoritativeOnly is kept in the definition', () => {
    expect(normalizeEffect(effects.find((e) => e.name === 'Spawn')).authoritativeOnly).toBe(true);
    expect(normalizeEffect(effects[0]).authoritativeOnly).toBeUndefined();
  });

  const duel = () => {
    const group = new ControllerGroup();
    const a = new GameplayController({ group, attributes: [{ name: 'Power', baseValue: 1 }, { name: 'Health', baseValue: 50 }], effects, abilities, anchor: [0, 0, 0] });
    const b = new GameplayController({ group, attributes: [{ name: 'Power', baseValue: 1 }, { name: 'Health', baseValue: 50 }], effects, anchor: [1, 0, 0] });
    return { a, b, strike: a.grantAbility('Strike')!, summon: a.grantAbility('Summon')! };
  };

  test('not speculating, a task applies on another controller as before', () => {
    const { a, b, strike } = duel();
    expect(a.tryActivateAbility(strike).activated).toBe(true);
    expect(b.baseValue('Health')).toBe(45);
  });

  test('speculating, an application on another controller is an overlay entry and nothing is applied', () => {
    const { a, b, strike } = duel();
    const seen: [number, GameplayController, string][] = [];
    const spec: Speculation = { overlay: (attempt, target, def: EffectDefinition) => seen.push([attempt, target, def.name]) };
    a.speculation = spec;
    const r = a.tryActivateAbility(strike);
    a.speculation = undefined;
    expect(r).toEqual({ activated: true, attempt: 1 });
    expect(seen).toEqual([[1, b, 'Hit']]);
    expect(b.baseValue('Health')).toBe(50);
    expect(b.events).toEqual([]);
  });

  test('speculating, an authoritative-only effect is refused; otherwise applied', () => {
    const { a, summon } = duel();
    a.speculation = { overlay: () => {} };
    a.tryActivateAbility(summon);
    expect(a.baseValue('Health')).toBe(50);
    expect(a.events.at(-1)).toMatchObject({ event: 'rejected', effect: 'Spawn' });
    a.speculation = undefined;
    a.tryActivateAbility(summon);
    expect(a.baseValue('Health')).toBe(150);
  });
});

describe('grants held by effect instances (§9.8, §13.8.3)', () => {
  const grantEffects = [
    { name: 'Kit', durationPolicy: 'HasDuration', duration: 4, grantedAbilities: [{ abilityClass: 'Watch', inputId: 'Use' }, { abilityClass: 'Paid', level: 2 }] },
    { name: 'Stance', durationPolicy: 'HasDuration', duration: 2, executionPolicy: 'RunInSequence', grantedAbilities: [{ abilityClass: 'Watch' }] },
    { name: 'Cost', durationPolicy: 'Instant', modifiers: [mod('Power', 'Add', -1)] },
  ];
  const grantAbilities = [
    { name: 'Watch', tasks: [{ type: 'WaitGameplayEvent', params: { eventTag: 'Event.Go' } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Cost' } }] },
    { name: 'Paid', cost: 'Cost', tasks: [{ type: 'WaitGameplayEvent', params: { eventTag: 'Event.Never' } }] },
  ];
  const build = () => new GameplayController({ attributes: [{ name: 'Power', baseValue: 10 }], effects: grantEffects, abilities: grantAbilities });
  const steps = (gc: GameplayController) => {
    gc.grantAbility('Watch');
    gc.applyEffect('Kit');
    gc.applyEffect('Stance');
    gc.applyEffect('Stance');
    gc.tryActivateAbility(2); // Kit's Watch
    gc.advance(1);
  };

  test('a checkpoint carries the held grants on their instance; a restore brings back grants, holders and attempts', () => {
    const gc = build();
    steps(gc);
    const cp = json(gc.captureState());
    expect(cp.effects.map((e) => [e.effect, e.state, e.grants])).toEqual([['Kit', 'active', [2, 3]], ['Stance', 'active', [4]], ['Stance', 'queued', undefined]]);
    const other = build();
    other.restoreState(cp);
    expect(other.grantedAbilities()).toEqual(gc.grantedAbilities());
    expect(other.grantedAbilities()[1]).toEqual({ handle: 2, ability: 'Watch', level: 1, inputId: 'Use', active: true, sourceEffect: { handle: 1, effect: 'Kit' } });
    // Both go on the same way: the attempt completes, the hand-over, then Kit's expiry.
    for (const x of [gc, other]) { x.sendGameplayEvent('Event.Go'); x.advance(1); }
    expect(other.grantedAbilities()).toEqual(gc.grantedAbilities());
    expect(other.grantedAbilities().map((g) => g.handle)).toEqual([1, 2, 3, 5]);
    for (const x of [gc, other]) x.advance(2);
    expect(other.grantedAbilities()).toEqual(gc.grantedAbilities());
    expect(other.currentValue('Power')).toBe(gc.currentValue('Power'));
    expect(json(other.captureState())).toEqual(json(gc.captureState()));
  });
  test('the expiry of a restored instance cancels the restored attempt of its grant', () => {
    const gc = build();
    steps(gc);
    const other = build();
    other.restoreState(json(gc.captureState()));
    other.advance(3);
    expect(other.grantedAbilities().map((g) => g.ability)).toEqual(['Watch']);
    expect(other.removeAbility(1)).toBe(true);
  });
  test('a checkpoint written before grants were held restores with none held', () => {
    const gc = build();
    gc.grantAbility('Watch');
    const cp = json(gc.captureState());
    for (const e of cp.effects) delete e.grants;
    const other = build();
    other.restoreState(cp);
    expect(other.grantedAbilities()).toEqual([{ handle: 1, ability: 'Watch', level: 1, active: false }]);
  });
  test('an instance holding a grant the checkpoint does not have, or one held twice, is unresolved and changes nothing', () => {
    const gc = build();
    gc.applyEffect('Kit');
    const cp = json(gc.captureState());
    const bad = (mutate: (c: ControllerCheckpoint) => void) => {
      const c = json(cp);
      mutate(c);
      const target = build();
      const before = JSON.stringify(target.captureState());
      expect(() => target.restoreState(c)).toThrow(expect.objectContaining({ code: 'checkpoint-unresolved' }));
      expect(JSON.stringify(target.captureState())).toBe(before);
    };
    bad((c) => { c.effects[0]!.grants = [9]; });
    bad((c) => { c.effects[0]!.grants = [1, 1]; });
  });
});
