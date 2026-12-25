// Gameplay Controller destruction (§4.3 "Destruction Cleanup") and a supplied target that no longer exists (§10 rule 1).
import { describe, expect, test } from 'vitest';
import { errorCode } from '../../src/errors.ts';
import { normalizeAbility } from '../../src/gc/abilities.ts';
import { ControllerGroup, GameplayController } from '../../src/gc/controller.ts';

const ab = (backing: string) => ({ type: 'AttributeBased', backingAttribute: backing });
const effects = [
  { name: 'Buff', durationPolicy: 'Infinite', grantedTags: ['State.Buffed'], gameplayCues: ['GameplayCue.Buff'] },
  { name: 'Mark', durationPolicy: 'Infinite', grantedTags: ['State.Marked'] },
  { name: 'Kit', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Bandage' }] },
  { name: 'Line', durationPolicy: 'Infinite', executionPolicy: 'RunInSequence' },
  { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -5 }] },
  { name: 'Boost', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Power', operation: 'Add', magnitude: 10 }] },
  { name: 'Aura', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: ab('Power') }] },
];
const wait = { type: 'WaitDelay', params: { duration: 1 } };
const abilities = [
  // A RemoveEffectFromOwner after the wait is a cleanup task: it still runs on cancel (§8.6).
  { name: 'P', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Buff' } }, wait, { type: 'RemoveEffectFromOwner', params: { effectClass: 'Buff' } }] },
  { name: 'Q', instancing: 'Multiple', activationOwnedTags: ['State.Casting'], tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Mark' } }, wait, { type: 'RemoveEffectFromOwner', params: { effectClass: 'Mark' } }] },
  { name: 'Bandage' },
  { name: 'Strike', tasks: [wait, { type: 'ApplyEffectToTarget', params: { effectClass: 'Hit' } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Mark' } }] },
];

function setup() {
  const group = new ControllerGroup();
  const log: string[] = [];
  let a: GameplayController | undefined;
  group.observer = {
    created: () => {},
    effect: (gc, e) => log.push(`${gc === a ? 'a' : 'b'} ${e.event} ${e.effect}`),
    ability: (gc, e) => log.push(`${gc === a ? 'a' : 'b'} ${e.event} ${e.ability}`),
  };
  const make = () => new GameplayController({
    attributes: [{ name: 'Health', baseValue: 50 }, { name: 'Power', baseValue: 30 }],
    effects, abilities, ownedTags: ['State.Alive'], group,
  });
  a = make();
  const b = make();
  return { group, a, b, log };
}

const code = (fn: () => unknown) => {
  try { fn(); } catch (e) { return errorCode(e); }
  return 'no throw';
};

describe('§4.3 Destruction Cleanup', () => {
  test('the steps in order: attempts ended in attempt order, pending ones retired, effects removed, grants revoked', () => {
    const { a, log } = setup();
    const q = a.grantAbility('Q')!;
    const p = a.grantAbility('P')!;
    a.grantAbility('Bandage');
    a.applyEffect('Kit');
    a.applyEffect('Line');
    a.applyEffect('Line'); // waits behind the first
    a.tryActivateAbility(q);
    a.tryActivateAbility(p);
    a.startAsyncActivation({ attemptId: 'x', ability: 'Bandage' });
    a.tryActivateAbility(q);
    expect(a.tagCount('State.Casting')).toBe(2);
    log.length = 0;
    a.destroy();
    expect(log).toEqual([
      // Step 1, in attempt order: each cancel runs its cleanup task, then its owned tags go. The
      // first Q's RemoveEffectFromOwner removes both Mark instances, so the second removes none.
      'a removed Mark', 'a removed Mark', 'a removed <ActivationOwnedTags Q>', 'a cancelled Q',
      'a removed Buff', 'a cancelled P',
      'a removed <ActivationOwnedTags Q>', 'a cancelled Q',
      // Step 3: the waiting instance first, then the running ones in activation order, then the
      // generated ones, which have no rank: OwnedTags last (§4.3 step 3, §9.7).
      'a removed Line', 'a removed Kit', 'a removed Line', 'a removed <OwnedTags>',
    ]);
    expect(a.attempts()).toEqual([expect.objectContaining({ attemptId: 'x', phase: 'Ended', outcome: 'Cancelled' })]);
    // Step 4: no grant remains, held or not.
    expect(a.grantedAbilities()).toEqual([]);
    expect(a.activeEffects()).toEqual([]);
    expect(a.explicitTags().size).toBe(0);
    expect(a.destroyed).toBe(true);
  });

  test('a pending attempt started between two active ones is retired in start order', () => {
    const { a } = setup();
    const q = a.grantAbility('Q')!;
    a.grantAbility('Bandage');
    a.tryActivateAbility(q);
    a.startAsyncActivation({ attemptId: 'x', ability: 'Bandage' });
    a.tryActivateAbility(q);
    const order: string[] = [];
    const removed = a.removeEffectsNamed.bind(a);
    a.removeEffectsNamed = (n: string) => { order.push(n); return removed(n); };
    const before = a.attemptEvents.length;
    a.destroy();
    expect(order).toEqual(['Mark', 'Mark']);
    expect(a.attemptEvents.slice(before)).toEqual([expect.objectContaining({ event: 'cancelled', attemptId: 'x' })]);
  });

  test('afterwards: out of its group; nothing throws, each call answers from its empty state; three calls fail and change nothing', () => {
    const { group, a, b, log } = setup();
    const h = a.grantAbility('P')!;
    const bNumber = group.idOf(b);
    a.destroy();
    expect(group.controllers).toEqual([b]);
    // The others keep their number: a number is never given again (§4.2).
    expect(group.idOf(b)).toBe(bNumber);
    expect(group.idOf(a)).toBe(-1);
    log.length = 0;
    a.destroy();
    // Ordinary results from a controller that holds nothing.
    expect(a.removeEffect(1)).toBe(false);
    expect(a.removeEffectsNamed('Buff')).toBe(0);
    expect(a.removeAbility(h)).toBe(false);
    expect(a.tryActivateAbility(h)).toEqual({ activated: false, failed: 'Granted' });
    expect(a.tryActivateAbilityByName('P')).toEqual({ activated: false, failed: 'Granted' });
    a.cancelAbility(h);
    a.sendGameplayEvent('Event.X');
    a.setInputHeld('Fire', true);
    a.advance(1);
    a.flush();
    // The three that would change it fail: an application to it, or with it as the source, takes no
    // handle and logs nothing on it; GrantAbility returns the invalid handle; a restore is refused.
    const next = a.captureState().nextEffectHandle;
    expect(a.applyEffect('Buff')).toEqual({ outcome: 'rejected', handle: null });
    expect(a.captureState().nextEffectHandle).toBe(next);
    expect(b.applyEffect('Hit', { source: a })).toEqual({ outcome: 'rejected', handle: null });
    expect(b.currentValue('Health')).toBe(50);
    expect(a.grantAbility('P')).toBeNull();
    expect(a.refusedGrants()).toEqual([]);
    const cp = a.captureState();
    expect(code(() => a.restoreState(cp))).toBe('unknown-reference');
    expect(log).toEqual(['b rejected Hit']);
    expect(a.currentValue('Health')).toBe(50);
    expect(a.captureState().effects).toEqual([]);
    expect(a.grantedAbilities()).toEqual([]);
    expect(a.anchor).toBeUndefined();
    // The group goes on without it.
    group.advance(1);
    expect(b.time).toBe(1);
  });

  test('effects it instigated on others stay, with no instigator; a live Source magnitude keeps its value from after the cancel', () => {
    const { a, b } = setup();
    a.applyEffect('Boost');
    const aura = b.applyEffect('Aura', { source: a }).handle!;
    expect(b.currentValue('Health')).toBe(50 + 40);
    a.destroy();
    // The cleanup removed Boost from `a`, but the magnitude kept what it read before that.
    expect(b.currentValue('Health')).toBe(50 + 40);
    const e = b.captureState().effects.find((x) => x.handle === aura)!;
    expect(e.source).toBeUndefined();
    expect(e.modifiers[0]).toMatchObject({ magnitude: 40, last: 40 });
    expect(b.activeCues().every((c) => c.source !== a)).toBe(true);
  });

  test('point 4: one cut, after the attempts are cancelled and before its own effects go (mage, ally, Channel)', () => {
    const fx = [
      { name: 'Boost', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Power', operation: 'Add', magnitude: 10 }] },
      { name: 'Focus', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Power', operation: 'Add', magnitude: 5 }] },
      { name: 'Aura', durationPolicy: 'Infinite', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: ab('Power') }] },
    ];
    const channel = { name: 'Channel', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Focus' } }, { type: 'WaitDelay', params: { duration: 10 } }, { type: 'RemoveEffectFromOwner', params: { effectClass: 'Focus' } }] };
    const group = new ControllerGroup();
    const mage = new GameplayController({ attributes: [{ name: 'Power', baseValue: 30 }], effects: fx, abilities: [channel], group });
    const ally = new GameplayController({ attributes: [{ name: 'Health', baseValue: 50 }, { name: 'Power', baseValue: 0 }], effects: fx, group });
    mage.applyEffect('Boost');
    ally.applyEffect('Aura', { source: mage });
    group.advance(1);
    mage.tryActivateAbility(mage.grantAbility('Channel')!);
    expect(ally.currentValue('Health')).toBe(95);
    group.advance(1);
    mage.destroy();
    // The cancel took Focus away (seen by everyone); the stripping of Boost is seen by nobody.
    expect(ally.currentValue('Health')).toBe(90);
  });

  test('point 2: the waiting RunInSequence instances go first, so none starts (destroy)', () => {
    const bleed = { name: 'Bleed', durationPolicy: 'HasDuration', duration: 10, executionPolicy: 'RunInSequence', period: { period: 1, executeOnApplication: true }, modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -5 }] };
    const group = new ControllerGroup();
    const events: string[] = [];
    const gc = new GameplayController({ attributes: [{ name: 'Health', baseValue: 100 }], effects: [bleed], group });
    group.observer = { created: () => {}, effect: (_, e) => events.push(`${e.event}@${e.at}`), ability: () => {} };
    gc.applyEffect('Bleed');
    gc.applyEffect('Bleed');
    group.advanceUntil(1);
    gc.destroy();
    expect(events).toEqual(['applied@0', 'executed@0', 'queued@0', 'removed@1', 'removed@1']);
    expect(gc.baseValue('Health')).toBe(95);
  });

  test('an application in its name from an end handler (step 1) is made, then cut; from a step-3 handler it fails', () => {
    const { group, a, b } = setup();
    a.applyEffect('Boost');
    a.tryActivateAbility(a.grantAbility('P')!);
    const results: string[] = [];
    group.observer = {
      created: () => {},
      effect: (gc, e) => { if (gc === a && e.event === 'removed' && e.effect === 'Boost') results.push(`step 3: ${b.applyEffect('Aura', { source: a }).outcome}`); },
      ability: (gc, e) => { if (gc === a && e.event === 'cancelled') results.push(`step 1: ${b.applyEffect('Aura', { source: a }).outcome}`); },
    };
    a.destroy();
    expect(results).toEqual(['step 1: applied', 'step 3: rejected']);
    // The step-1 instance stays, with no instigator, at the value of the cut (Power 30 + 10).
    expect(b.currentValue('Health')).toBe(50 + 40);
    expect(b.captureState().effects.find((e) => e.effect === 'Aura')!.source).toBeUndefined();
  });

  test('point 2: removal by name of a RunInSequence queue starts no successor (RemoveEffectFromOwner)', () => {
    const bleed = { name: 'Bleed', durationPolicy: 'HasDuration', duration: 10, executionPolicy: 'RunInSequence', period: { period: 1, executeOnApplication: true }, modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -5 }] };
    const purge = { name: 'Purge', tasks: [{ type: 'RemoveEffectFromOwner', params: { effectClass: 'Bleed' } }] };
    const group = new ControllerGroup();
    const events: string[] = [];
    const gc = new GameplayController({ attributes: [{ name: 'Health', baseValue: 100 }], effects: [bleed], abilities: [purge], group });
    group.observer = { created: () => {}, effect: (_, e) => { if (e.effect === 'Bleed') events.push(e.event); }, ability: () => {} };
    for (let i = 0; i < 3; i++) gc.applyEffect('Bleed');
    group.advanceUntil(0.5);
    gc.tryActivateAbility(gc.grantAbility('Purge')!);
    expect(gc.baseValue('Health')).toBe(95);
    expect(events.filter((e) => e === 'applied')).toHaveLength(1);
    expect(events).toEqual(['applied', 'executed', 'queued', 'queued', 'removed', 'removed', 'removed']);
  });

  test('point 1: an attempt that committed after a wait keeps the place of its start', () => {
    const { a, log } = setup();
    const q = a.grantAbility('Q')!;
    a.grantAbility('P');
    a.startAsyncActivation({ attemptId: 'x', ability: 'P' }); // started first, commits later
    a.tryActivateAbility(q);
    a.resolveAsyncValidation('x', true);
    log.length = 0;
    a.destroy();
    expect(log.filter((l) => l.includes('cancelled'))).toEqual(['a cancelled P', 'a cancelled Q']);
  });
});

describe('§4.3: a destruction requested inside an operation', () => {
  const fx = [
    { name: 'Lethal', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -100 }] },
    { name: 'Tap', durationPolicy: 'Instant', modifiers: [{ attribute: 'Hits', operation: 'Add', magnitude: 1 }] },
  ];
  const blow = { name: 'Blow', tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'Lethal' } }, { type: 'ApplyEffectToTarget', params: { effectClass: 'Tap' } }] };
  const make = (group: ControllerGroup) => new GameplayController({ attributes: [{ name: 'Health', baseValue: 50 }, { name: 'Hits', baseValue: 0 }], effects: fx, abilities: [blow], group });

  test('from an event handler: carried out when the outermost operation completes; until then the GC is unchanged', () => {
    const group = new ControllerGroup();
    const a = make(group);
    const b = make(group);
    const seen: string[] = [];
    group.observer = {
      created: () => {},
      effect: (gc, e) => {
        seen.push(`${gc === a ? 'a' : 'b'} ${e.event} ${e.effect} destroyed=${b.destroyed}`);
        // The threshold reaction of §15.5: death at Health 0.
        if (gc === b && b.currentValue('Health') <= 0) b.destroy();
      },
      ability: () => {},
    };
    const r = a.tryActivateAbility(a.grantAbility('Blow')!, b);
    expect(r.activated).toBe(true);
    // The rest of the blow still hit it; the destruction came after the activation completed.
    expect(seen).toEqual(['b applied Lethal destroyed=false', 'b applied Tap destroyed=false']);
    expect(b.destroyed).toBe(true);
    expect(b.baseValue('Hits')).toBe(1);
    expect(group.controllers).toEqual([a]);
  });

  test('from a task of its own ability: the sequence runs to its next wait first', () => {
    const group = new ControllerGroup();
    const a = new GameplayController({
      attributes: [{ name: 'Health', baseValue: 50 }, { name: 'Hits', baseValue: 0 }], effects: fx, group,
      abilities: [{ name: 'Last', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Lethal' } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Tap' } }, { type: 'WaitDelay', params: { duration: 1 } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Tap' } }] }],
    });
    group.observer = { created: () => {}, effect: (_, e) => { if (e.effect === 'Lethal') a.destroy(); }, ability: () => {} };
    a.tryActivateAbility(a.grantAbility('Last')!);
    expect(a.destroyed).toBe(true);
    expect(a.baseValue('Hits')).toBe(1);
  });

  test('a request inside a wait of the group: carried out before the next event of the instant', () => {
    const group = new ControllerGroup();
    const a = make(group);
    const b = make(group);
    const delayed = { name: 'Late', tasks: [{ type: 'WaitDelay', params: { duration: 1 } }, { type: 'ApplyEffectToTarget', params: { effectClass: 'Lethal' } }] };
    const late = b.grantAbility(normalizeAbility(delayed))!;
    group.observer = { created: () => {}, effect: (gc, e) => { if (gc === a && e.effect === 'Lethal') a.destroy(); }, ability: () => {} };
    b.tryActivateAbility(late, a); // its wait began first
    b.tryActivateAbility(b.grantAbility(normalizeAbility({ ...delayed, name: 'Late3', tasks: [{ type: 'WaitDelay', params: { duration: 1 } }, { type: 'ApplyEffectToTarget', params: { effectClass: 'Tap' } }] }))!, a);
    group.advance(1);
    // b's second wait, due at the same instant, came after the destruction: its target no longer exists.
    expect(a.destroyed).toBe(true);
    expect(a.baseValue('Hits')).toBe(0);
  });
});

describe('§13.8.3: a checkpoint names another controller by its number, not its position', () => {
  test('a checkpoint taken before a destruction, restored after it: references to the destroyed GC are to one that no longer exists', () => {
    const { group, a, b } = setup();
    const c = new GameplayController({ attributes: [{ name: 'Health', baseValue: 50 }, { name: 'Power', baseValue: 7 }], effects, abilities, group });
    // c holds an effect b instigated, with a live read of b, and an attempt that targets b.
    b.applyEffect('Boost');
    c.applyEffect('Aura', { source: b });
    const strike = c.grantAbility('Strike')!;
    c.tryActivateAbility(strike, b);
    expect(c.currentValue('Health')).toBe(50 + 40);
    const cp = c.captureState();
    expect(cp.effects.find((e) => e.effect === 'Aura')!.modifiers[0]).toMatchObject({ from: group.idOf(b), read: 40 });
    // a is destroyed: b's number still means b (a position would now name c).
    a.destroy();
    c.restoreState(cp, { keepOrder: true });
    const again = c.captureState();
    expect(again.effects.find((e) => e.effect === 'Aura')!.source).toBe(group.idOf(b));
    expect(again.abilities.active[0]!.target).toBe(group.idOf(b));
    // b is destroyed: restoring the earlier checkpoint does not bring it back.
    b.applyEffect('Boost'); // b reads 50 now; the checkpoint holds 40
    b.destroy();
    c.restoreState(cp, { keepOrder: true });
    const after = c.captureState();
    const aura = after.effects.find((e) => e.effect === 'Aura')!;
    expect(aura.source).toBeUndefined();
    expect(aura.modifiers[0]).toMatchObject({ magnitude: 40, last: 40 });
    expect(c.currentValue('Health')).toBe(50 + 40);
    expect(after.abilities.active[0]!.target).toBeNull();
    group.advance(1);
    expect(c.tagCount('State.Marked')).toBe(1); // the target was not selected; the sequence went on
    // A number the group never gave is unresolved.
    const bad = structuredClone(cp);
    bad.effects.find((e) => e.effect === 'Aura')!.source = 99;
    expect(code(() => c.restoreState(bad))).toBe('checkpoint-unresolved');
  });
});

describe('§10 rule 1: a supplied target that no longer exists', () => {
  test('a destroyed target is not selected: nothing is applied, the sequence continues, the attempt is not cancelled', () => {
    const { group, a, b, log } = setup();
    const h = a.grantAbility('Strike')!;
    expect(a.tryActivateAbility(h, b).activated).toBe(true);
    b.destroy();
    // The attempt's target is now one that no longer exists, also in a checkpoint and after a restore.
    const cp = a.captureState();
    expect(cp.abilities.active[0]!.target).toBeNull();
    a.restoreState(cp, { keepOrder: true });
    log.length = 0;
    group.advance(1);
    expect(b.currentValue('Health')).toBe(50);
    expect(a.tagCount('State.Marked')).toBe(1); // the task after it ran
    expect(log).toEqual(['a applied Mark', 'a ended Strike']);
  });

  test('a target in another group that is destroyed is not selected either', () => {
    const { a } = setup();
    const lone = new GameplayController({ attributes: [{ name: 'Health', baseValue: 50 }], effects });
    const h = a.grantAbility(normalizeAbility(abilities[3]))!;
    a.tryActivateAbility(h, lone);
    lone.destroy();
    a.advance(1);
    expect(a.isAbilityActive(h)).toBe(false);
    expect(a.tagCount('State.Marked')).toBe(1);
  });

  test('point 6: activating with a target that no longer exists is an ordinary activation', () => {
    const group = new ControllerGroup();
    const fx = [
      { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -5 }] },
      { name: 'Mark', durationPolicy: 'Infinite', grantedTags: ['State.Marked'] },
      { name: 'Pay', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -10 }] },
    ];
    const abl = [
      { name: 'Strike', tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'Hit' } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Mark' } }] },
      { name: 'Bolt', maxRange: 10, cost: 'Pay', tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'Hit' } }] },
    ];
    const attrs = [{ name: 'Health', baseValue: 50 }, { name: 'Mana', baseValue: 100 }];
    const hero = new GameplayController({ attributes: attrs, effects: fx, abilities: abl, group, anchor: [0, 0, 0] });
    const goblin = new GameplayController({ attributes: attrs, effects: fx, abilities: abl, group, anchor: [1, 0, 0] });
    goblin.destroy();
    expect(hero.tryActivateAbility(hero.grantAbility('Strike')!, goblin).activated).toBe(true);
    expect(hero.tagCount('State.Marked')).toBe(1);
    expect(goblin.baseValue('Health')).toBe(50);
    expect(hero.tryActivateAbility(hero.grantAbility('Bolt')!, goblin)).toEqual({ activated: false, failed: 'Range' });
    expect(hero.baseValue('Mana')).toBe(100);
  });

  test('§9.3 rule 4: a target on another clock is treated as one that no longer exists', () => {
    const fx = [
      { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -5 }] },
      { name: 'Mark', durationPolicy: 'Infinite', grantedTags: ['State.Marked'] },
      { name: 'Pay', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -10 }] },
    ];
    const abl = [
      { name: 'Strike', tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'Hit' } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Mark' } }] },
      { name: 'Bolt', maxRange: 10, cost: 'Pay', tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'Hit' } }] },
    ];
    const attrs = [{ name: 'Health', baseValue: 50 }, { name: 'Mana', baseValue: 100 }];
    const hero = new GameplayController({ attributes: attrs, effects: fx, abilities: abl, group: new ControllerGroup(), anchor: [0, 0, 0] });
    const goblin = new GameplayController({ attributes: attrs, effects: fx, abilities: abl, group: new ControllerGroup(), anchor: [1, 0, 0] });
    goblin.advance(1);
    expect(hero.tryActivateAbility(hero.grantAbility('Strike')!, goblin).activated).toBe(true);
    expect(hero.tagCount('State.Marked')).toBe(1);
    expect(goblin.baseValue('Health')).toBe(50);
    expect(hero.captureState().abilities.active).toEqual([]);
    expect(hero.tryActivateAbility(hero.grantAbility('Bolt')!, goblin)).toEqual({ activated: false, failed: 'Range' });
    expect(hero.baseValue('Mana')).toBe(100);
  });

  test('point 5: a holder outside the group is reached too', () => {
    const { a } = setup();
    const lone = new GameplayController({ attributes: [{ name: 'Health', baseValue: 50 }, { name: 'Power', baseValue: 0 }], effects });
    a.applyEffect('Boost');
    const aura = lone.applyEffect('Aura', { source: a }).handle!;
    a.destroy();
    const e = lone.captureState().effects.find((x) => x.handle === aura)!;
    expect(e.source).toBeUndefined();
    expect(e.modifiers[0]).toMatchObject({ magnitude: 40, last: 40 });
    expect(lone.currentValue('Health')).toBe(90);
  });
});
