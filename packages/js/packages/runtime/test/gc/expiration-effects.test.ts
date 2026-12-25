// ExpirationEffects (§9.2 "Expiration effects"): the effects an instance applies to its target when
// it expires, never when it is removed; prediction (§13.7) and a save/restore round trip (§14).
import { describe, expect, test } from 'vitest';
import { ControllerGroup, GameplayController, normalizeEffect } from '../../src/index.ts';
import type { ExecutionCalculation } from '../../src/gc/executions.ts';
import { PredictionClient, type PredictionUpdate } from '../../src/gc/prediction.ts';
import type { ControllerCheckpoint } from '../../src/gc/checkpoint.ts';
import { captureController, restoreController } from '../../src/persistence.ts';

const mod = (attribute: string, magnitude: unknown, operation = 'Add') => ({ attribute, operation, magnitude });
const attrs = [{ name: 'Health', baseValue: 100 }, { name: 'Power', baseValue: 5 }];
const bomb = (extra: object = {}) => ({ name: 'Bomb', durationPolicy: 'HasDuration', duration: 3, grantedTags: ['State.Bomb'], expirationEffects: ['Boom'], ...extra });
const boom = { name: 'Boom', durationPolicy: 'Instant', modifiers: [mod('Health', -10)] };
const mark = { name: 'Mark', durationPolicy: 'HasDuration', duration: 5, grantedTags: ['State.Marked'] };
const make = (effects: object[], extra: object = {}, group = new ControllerGroup()) =>
  new GameplayController({ attributes: attrs, effects, group, ...extra });
const log = (gc: GameplayController) => gc.events.map((e) => `${e.event} ${e.effect}@${e.at}`);
const health = (gc: GameplayController) => gc.baseValue('Health');

describe('normalizeEffect', () => {
  test('keeps the list in order, a name listed twice twice; HasDuration only', () => {
    expect(normalizeEffect(bomb({ expirationEffects: ['Boom', 'Mark', 'Boom'] })).expirationEffects).toEqual(['Boom', 'Mark', 'Boom']);
    expect('expirationEffects' in normalizeEffect(bomb({ expirationEffects: [] }))).toBe(false);
    expect(() => normalizeEffect({ ...mark, durationPolicy: 'Infinite', duration: undefined, expirationEffects: ['Boom'] })).toThrow(/HasDuration/);
    expect(() => normalizeEffect({ ...boom, expirationEffects: ['Mark'] })).toThrow(/HasDuration/);
    expect(() => normalizeEffect(bomb({ expirationEffects: 'Boom' }))).toThrow(/expirationEffects/);
    expect(() => normalizeEffect(bomb({ expirationEffects: [''] }))).toThrow(/expirationEffects/);
  });
});

describe('rule 1: expiry only', () => {
  test('an expiry applies the list', () => {
    const gc = make([bomb(), boom]);
    gc.applyEffect('Bomb');
    gc.advance(3);
    expect(health(gc)).toBe(90);
    expect(log(gc)).toEqual(['applied Bomb@0', 'expired Bomb@3', 'applied Boom@3']);
  });

  test('an explicit removal applies nothing, also one at the instant of the expiry', () => {
    const gc = make([bomb(), boom]);
    const a = gc.applyEffect('Bomb').handle!;
    const b = gc.applyEffect('Bomb').handle!;
    gc.advance(1);
    gc.removeEffect(a);
    gc.advanceUntil(3);
    gc.removeEffect(b); // the host's removal at 3 comes before the expiry of 3 (§9.3 rule 6)
    gc.flush();
    gc.advance(2);
    expect(health(gc)).toBe(100);
    expect(log(gc).filter((l) => l.includes('Boom'))).toEqual([]);
  });

  test('removeEffectsNamed, a waiting instance and RunInSequence removal apply nothing', () => {
    const gc = make([bomb({ executionPolicy: 'RunInSequence' }), boom]);
    gc.applyEffect('Bomb'); gc.applyEffect('Bomb');
    gc.advance(1);
    expect(gc.removeEffectsNamed('Bomb')).toBe(2);
    gc.advance(10);
    expect(health(gc)).toBe(100);
  });

  test('the removal at the cap (ReplaceOldest) applies nothing', () => {
    const gc = make([bomb({ maxInstances: 1, overflowPolicy: 'ReplaceOldest' }), boom]);
    gc.applyEffect('Bomb');
    gc.advance(1);
    expect(gc.applyEffect('Bomb').replaced).toBeDefined();
    expect(health(gc)).toBe(100);
    gc.advance(3); // the second one expires at 4
    expect(health(gc)).toBe(90);
  });

  test('a removal on application (RemoveEffectsWithTags) applies nothing', () => {
    const purge = { name: 'Purge', durationPolicy: 'Instant', removeEffectsWithTags: ['State.Bomb'] };
    const gc = make([bomb(), boom, purge]);
    gc.applyEffect('Bomb');
    gc.advance(1);
    expect(gc.applyEffect('Purge').removed).toHaveLength(1);
    gc.advance(5);
    expect(health(gc)).toBe(100);
  });

  test('the destruction of its GC applies nothing', () => {
    const group = new ControllerGroup();
    const gc = make([bomb(), boom], {}, group);
    gc.applyEffect('Bomb');
    gc.advance(1);
    gc.destroy();
    expect(log(gc).filter((l) => l.includes('Boom'))).toEqual([]);
  });

  test('a RunInMerge instance expires once, at its latest end', () => {
    const gc = make([bomb({ executionPolicy: 'RunInMerge' }), boom]);
    gc.applyEffect('Bomb');
    gc.advance(2);
    gc.applyEffect('Bomb'); // the end moves to 5
    gc.advance(10);
    expect(log(gc)).toEqual(['applied Bomb@0', 'merged Bomb@2', 'expired Bomb@5', 'applied Boom@5']);
  });

  test('a RefreshDuration refresh moves the expiry that applies the list', () => {
    const gc = make([bomb({ maxInstances: 1, overflowPolicy: 'RefreshDuration' }), boom]);
    gc.applyEffect('Bomb');
    gc.advance(2);
    gc.applyEffect('Bomb');
    gc.advance(2.5);
    expect(health(gc)).toBe(100);
    gc.advance(1);
    expect(log(gc)).toEqual(['applied Bomb@0', 'refreshed Bomb@2', 'expired Bomb@5', 'applied Boom@5']);
  });
});

describe('rule 2: when', () => {
  test('the execution due at the expiry, the expiry, then the applications', () => {
    const poison = { name: 'Poison', durationPolicy: 'HasDuration', duration: 2, period: { period: 1 }, modifiers: [mod('Health', -5)], expirationEffects: ['Half'] };
    const half = { name: 'Half', durationPolicy: 'Instant', modifiers: [mod('Health', 0.5, 'Multiply')] };
    const gc = make([poison, half]);
    gc.applyEffect('Poison');
    gc.advance(2);
    expect(health(gc)).toBe(45);
  });

  test('the expired instance is gone first: a shared tag goes 1 to 0 to 1, and the RunInSequence successor starts first', () => {
    const stun = { name: 'Stun', durationPolicy: 'HasDuration', duration: 2, executionPolicy: 'RunInSequence', grantedTags: ['State.Stunned'], expirationEffects: ['Need'] };
    const need = { name: 'Need', durationPolicy: 'Instant', applicationRequiredTags: ['State.Stunned'], modifiers: [mod('Power', 1)] };
    const gc = make([stun, need]);
    gc.applyEffect('Stun'); gc.applyEffect('Stun');
    gc.advance(5);
    expect(log(gc)).toEqual(['applied Stun@0', 'queued Stun@0', 'expired Stun@2', 'applied Stun@2', 'applied Need@2', 'expired Stun@4', 'rejected Need@4']);
    expect(gc.baseValue('Power')).toBe(6);
  });

  test('two expiries of one instant: each list is applied before the next expiry', () => {
    const gc = make([bomb({ expirationEffects: ['Mark'] }), mark]);
    gc.applyEffect('Bomb'); gc.applyEffect('Bomb');
    gc.advance(3);
    expect(log(gc)).toEqual(['applied Bomb@0', 'applied Bomb@0', 'expired Bomb@3', 'applied Mark@3', 'expired Bomb@3', 'applied Mark@3']);
  });

  test('a shared cue tag sends Remove, then Add', () => {
    const group = new ControllerGroup();
    const gc = make([bomb({ gameplayCues: ['GameplayCue.Glow'], expirationEffects: ['Mark'] }), { ...mark, gameplayCues: ['GameplayCue.Glow'] }], {}, group);
    gc.applyEffect('Bomb');
    group.drainCues();
    gc.advance(3);
    expect(group.drainCues().map(({ cue }) => `${cue.type} ${cue.effect}`)).toEqual(['Remove Bomb', 'Add Mark']);
  });
});

describe('rule 3: each an ordinary application', () => {
  test('an entry that lists RemoveEffectsWithTags removes a sibling due at the same instant: the sibling ends by removal and applies nothing', () => {
    const purge = { name: 'Purge', durationPolicy: 'Instant', removeEffectsWithTags: ['State.Other'] };
    const other = { name: 'Other', durationPolicy: 'HasDuration', duration: 3, grantedTags: ['State.Other'], expirationEffects: ['Boom'] };
    const gc = make([bomb({ expirationEffects: ['Purge'] }), purge, other, boom]);
    gc.applyEffect('Bomb'); gc.applyEffect('Other');
    gc.advance(3);
    expect(log(gc)).toEqual(['applied Bomb@0', 'applied Other@0', 'expired Bomb@3', 'applied Purge@3', 'removed Other@3']);
    expect(health(gc)).toBe(100);
  });

  test('RunInSequence: an effect that lists itself queues behind the successor that started first', () => {
    const gc = make([bomb({ executionPolicy: 'RunInSequence', expirationEffects: ['Bomb'] })]);
    gc.applyEffect('Bomb'); gc.applyEffect('Bomb');
    gc.advance(3);
    expect(log(gc)).toEqual(['applied Bomb@0', 'queued Bomb@0', 'expired Bomb@3', 'applied Bomb@3', 'queued Bomb@3']);
  });


  test('listed order, one that fails stops no other, a name listed twice is applied twice', () => {
    const never = { name: 'Never', durationPolicy: 'Instant', applicationRequiredTags: ['State.Never'], modifiers: [mod('Health', 1)] };
    const gc = make([bomb({ expirationEffects: ['Never', 'Boom', 'Boom'] }), boom, never]);
    gc.applyEffect('Bomb');
    gc.advance(3);
    expect(log(gc).slice(1)).toEqual(['expired Bomb@3', 'rejected Never@3', 'applied Boom@3', 'applied Boom@3']);
    expect(health(gc)).toBe(80);
  });

  test('an instance it starts ranks after every instance already active', () => {
    const tick = { name: 'Tick', durationPolicy: 'Infinite', period: { period: 1 }, modifiers: [mod('Power', 1)] };
    const later = { ...mark, period: { period: 1 }, modifiers: [mod('Power', 10, 'Override')] };
    const gc = make([bomb({ duration: 1, expirationEffects: ['Mark'] }), { ...later }, tick]);
    gc.applyEffect('Bomb'); gc.applyEffect('Tick');
    gc.advance(2.5);
    // At 2 Tick (older) executes first, then Mark overrides: 10.
    expect(gc.baseValue('Power')).toBe(10);
  });
});

describe('rule 4: what it carries', () => {
  const dmg = { name: 'Dmg', points: [{ in: 1, out: 10 }, { in: 3, out: 30 }] };
  const curved = { name: 'Boom', durationPolicy: 'Instant', modifiers: [mod('Health', { type: 'ScalableFloat', value: -1, curve: 'Dmg' })] };

  test('the instance\'s Level', () => {
    const gc = make([bomb(), curved], { group: new ControllerGroup({ curves: [dmg] }) });
    gc.applyEffect('Bomb', { level: 3 });
    gc.advance(3);
    expect(health(gc)).toBe(70);
  });

  test('its source ability and its instigator; once the instigator is gone, none: Source reads the target', () => {
    const fromSource = { name: 'Boom', durationPolicy: 'Instant', modifiers: [mod('Health', { type: 'AttributeBased', backingAttribute: 'Power', source: 'Source', coefficient: -1 })] };
    const group = new ControllerGroup();
    const mage = new GameplayController({ attributes: [{ name: 'Power', baseValue: 30 }], group });
    const dummy = make([bomb({ expirationEffects: ['Boom', 'Mark'] }), fromSource, mark], {}, group);
    dummy.applyEffect('Bomb', { source: mage, sourceAbility: 'Cast', level: 2 });
    group.advance(3);
    expect(health(dummy)).toBe(70);
    const m = dummy.captureState().effects.find((e) => e.effect === 'Mark')!;
    expect(m).toMatchObject({ ability: 'Cast', level: 2, source: group.idOf(mage) });
    dummy.applyEffect('Bomb', { source: mage });
    group.advance(1);
    mage.destroy();
    group.advance(3);
    expect(health(dummy)).toBe(65);
    expect(dummy.captureState().effects.filter((e) => e.effect === 'Mark').at(-1)!.source ?? null).toBeNull();
  });

  test('with no instigator an Area effect is not made; with one it is', () => {
    const blast = { name: 'Boom', durationPolicy: 'Instant', modifiers: [mod('Health', -10)], area: { shape: 'Sphere', radius: 5, affiliation: 'Any' } };
    const group = new ControllerGroup();
    const fx = [bomb(), blast];
    const a = make(fx, { anchor: [0, 0, 0] }, group);
    const b = make(fx, { anchor: [1, 0, 0] }, group);
    a.applyEffect('Bomb'); // self-applied: a is its instigator
    b.applyEffect('Bomb', { source: null });
    group.advance(3);
    // a's expiry: an area from a hits a and b. b's expiry: no instigator, no area.
    expect([health(a), health(b)]).toEqual([90, 90]);
  });
});

describe('rule 5: the seed', () => {
  test('an applied effect with Executions takes its seed from the target\'s controller stream', () => {
    const roll: ExecutionCalculation = { execute: (_s, _t, c) => [{ attribute: 'Health', operation: 'Add', magnitude: -c.rng.nextInt(1, 7) }] };
    const hit = { name: 'Boom', durationPolicy: 'Instant', executions: [{ calculatorClass: 'Roll' }] };
    const gc = make([bomb(), hit], { group: new ControllerGroup({ calculations: { Roll: roll } }), seed: '7' });
    gc.applyEffect('Bomb');
    const draws = gc.captureState().stream!.draws;
    gc.advance(3);
    expect(gc.captureState().stream!.draws).toBeGreaterThan(draws);
    // The same draw as an application the host makes to it at that instant.
    const twin = make([bomb({ expirationEffects: [] }), hit], { group: new ControllerGroup({ calculations: { Roll: roll } }), seed: '7' });
    twin.applyEffect('Bomb');
    twin.advance(3);
    twin.applyEffect('Boom');
    expect(health(twin)).toBe(health(gc));
    expect(twin.captureState().stream).toEqual(gc.captureState().stream);
  });
});

describe('rule 6: no caller', () => {
  test('the host removes the instance by name or by tag', () => {
    const gc = make([bomb({ expirationEffects: ['Mark'] }), mark]);
    gc.applyEffect('Bomb');
    gc.advance(3);
    expect(gc.tagCount('State.Marked')).toBe(1);
    expect(gc.removeEffectsNamed('Mark')).toBe(1);
    expect(gc.tagCount('State.Marked')).toBe(0);
  });
});

describe('rule 7: chains', () => {
  test('two effects that list each other alternate; each link waits its Duration', () => {
    const a = { name: 'A', durationPolicy: 'HasDuration', duration: 1, expirationEffects: ['B'] };
    const b = { name: 'B', durationPolicy: 'HasDuration', duration: 2, expirationEffects: ['A'] };
    const gc = make([a, b]);
    gc.applyEffect('A');
    gc.advance(6.5);
    expect(log(gc)).toEqual(['applied A@0', 'expired A@1', 'applied B@1', 'expired B@3', 'applied A@3', 'expired A@4', 'applied B@4', 'expired B@6', 'applied A@6']);
  });

  test('an effect that lists itself goes on, and a removal ends the chain', () => {
    const gc = make([bomb({ expirationEffects: ['Bomb'] })]);
    gc.applyEffect('Bomb');
    gc.advance(7);
    expect(log(gc)).toEqual(['applied Bomb@0', 'expired Bomb@3', 'applied Bomb@3', 'expired Bomb@6', 'applied Bomb@6']);
    gc.removeEffectsNamed('Bomb');
    gc.advance(10);
    expect(gc.activeEffects()).toEqual([]);
  });
});

describe('rule 7: at most one link in an instant', () => {
  // Each link also applies Count, whose execution throws past a bound: a missing guard fails, never hangs.
  const bounded = (duration: number, at: number, extra: object = {}) => {
    let links = 0;
    const count: ExecutionCalculation = { execute: () => { if (++links > 50) throw new Error('unbounded chain'); return []; } };
    const fx = [
      { name: 'A', durationPolicy: 'HasDuration', duration: duration, expirationEffects: ['B', 'Count'], ...extra },
      { name: 'B', durationPolicy: 'HasDuration', duration: duration, expirationEffects: ['A', 'Count'], ...extra },
      { name: 'Count', durationPolicy: 'Instant', executions: [{ calculatorClass: 'Count' }] },
    ];
    const gc = make(fx, { group: new ControllerGroup({ calculations: { Count: count } }) });
    if (at) gc.advance(at);
    const chain = () => log(gc).filter((l) => !l.includes('Count'));
    return { gc, chain, links: () => links };
  };

  test('an instance an expiry applied that expires at that instant applies none of its list', () => {
    // 1e6 + 1e-11 === 1e6: A's ordinary application expires at once and applies B; B, applied by
    // that expiry and expiring at the same instant, applies nothing. Nothing is applied later.
    const { gc, chain, links } = bounded(1e-11, 1e6);
    gc.applyEffect('A');
    gc.advance(1e-6);
    gc.advance(1);
    expect(chain()).toEqual(['applied A@1000000', 'expired A@1000000', 'applied B@1000000', 'expired B@1000000']);
    expect(links()).toBe(1);
    expect(gc.activeEffects()).toEqual([]);
  });

  test('at a clock of 1, 1e-11 is still one instant (5e-11 absolute); 1e-10 alternates over several links', () => {
    const same = bounded(1e-11, 1);
    same.gc.applyEffect('A');
    for (let i = 0; i < 4; i++) same.gc.advance(1e-10);
    expect(same.chain().filter((l) => l.startsWith('expired')).length).toBe(2);
    expect(same.links()).toBe(1);
    const { gc, chain, links } = bounded(1e-10, 1);
    gc.applyEffect('A');
    for (let i = 0; i < 4; i++) gc.advance(1e-10);
    const expired = chain().filter((l) => l.startsWith('expired'));
    expect(expired.map((l) => l.split('@')[0])).toEqual(['expired A', 'expired B', 'expired A', 'expired B']);
    expect(links()).toBe(4);
  });

  test('a chain with Duration 1 is unchanged', () => {
    const { gc, chain } = bounded(1, 0);
    gc.applyEffect('A');
    gc.advance(3.5);
    expect(chain()).toEqual(['applied A@0', 'expired A@1', 'applied B@1', 'expired B@2', 'applied A@2', 'expired A@3', 'applied B@3']);
  });

  test('Duration 1e-9 at a clock of 1e6 (one instant, 1e-12 relative): one link, not about a thousand', () => {
    const { gc, chain, links } = bounded(1e-9, 1e6);
    gc.applyEffect('A');
    for (let i = 0; i < 3; i++) gc.advance(1e-6);
    expect(chain().filter((l) => l.startsWith('expired')).length).toBe(2);
    expect(links()).toBe(1);
    expect(gc.activeEffects()).toEqual([]);
  });

  test('RunInSequence: an instance an expiry queued compares the instant of that expiry with its own expiry', () => {
    let links = 0;
    const count: ExecutionCalculation = { execute: () => { if (++links > 50) throw new Error('unbounded chain'); return []; } };
    const seq = (d: number) => make([
      { name: 'S', durationPolicy: 'HasDuration', duration: d, executionPolicy: 'RunInSequence', expirationEffects: ['S', 'Count'] },
      { name: 'Count', durationPolicy: 'Instant', executions: [{ calculatorClass: 'Count' }] },
    ], { group: new ControllerGroup({ calculations: { Count: count } }) });
    // At 1e6 every start and expiry is one instant: the two ordinary instances each apply S (queued),
    // and the queued ones, applied by an expiry of that instant, start and expire in it and apply nothing.
    const gc = seq(1e-11);
    gc.advance(1e6);
    gc.applyEffect('S'); gc.applyEffect('S');
    gc.advance(1);
    expect(links).toBe(2);
    expect(log(gc).filter((l) => l.startsWith('expired S')).length).toBe(4);
    expect(gc.activeEffects()).toEqual([]);
    // Queued by an expiry at 1, started at 2, expiring at 3: not that instant, so it applies its list.
    links = 0;
    const late = seq(1);
    late.applyEffect('S'); late.applyEffect('S');
    late.advance(3.5);
    expect(links).toBe(3);
  });

  test('RunInSequence: an instance an expiry queued keeps the bound when it is promoted (Duration 1e-12 at a clock of 0)', () => {
    const gc = make([{ name: 'A', durationPolicy: 'HasDuration', duration: 1e-12, executionPolicy: 'RunInSequence', expirationEffects: ['A'] }]);
    gc.applyEffect('A'); gc.applyEffect('A');
    gc.advance(1e-6);
    // A1 and A2 are ordinary: each expiry applies A (A3, then A4), queued behind the successor that
    // started first. A3 and A4 were applied by an expiry of this instant: they start, expire and apply nothing.
    expect(gc.events.map((e) => `${e.event}#${e.handle}`)).toEqual([
      'applied#1', 'queued#2',
      'expired#1', 'applied#2', 'queued#3',
      'expired#2', 'applied#3', 'queued#4',
      'expired#3', 'applied#4',
      'expired#4',
    ]);
    expect(gc.activeEffects()).toEqual([]);
  });
});

describe('rule 8: an unknown name', () => {
  test('is reported once, applies nothing, and the other entries are applied', () => {
    const gc = make([bomb({ expirationEffects: ['Nope', 'Boom'] }), boom]);
    gc.applyEffect('Bomb');
    gc.advance(3);
    gc.applyEffect('Bomb');
    gc.advance(3);
    expect(health(gc)).toBe(80);
    expect(gc.refusedExpirationEffects()).toEqual([{ effect: 'Bomb', entry: 'Nope', code: 'data-refused', reason: expect.stringContaining('"Nope"') }]);
  });

  test('an effect the runtime refuses to read is reported with its code', () => {
    const odd = { name: 'Odd', durationPolicy: 'Instant', modifiers: [mod('Health', { type: 'SetByCaller', dataTag: 'X' })] };
    const gc = make([bomb({ expirationEffects: ['Odd', 'Boom'] }), boom], { resolveEffect: (n: string) => (n === 'Odd' ? odd : undefined) });
    gc.applyEffect('Bomb');
    gc.advance(3);
    expect(health(gc)).toBe(90);
    expect(gc.refusedExpirationEffects().map((r) => [r.entry, r.code])).toEqual([['Odd', 'not-implemented']]);
  });
});

describe('§13.7 prediction', () => {
  const update = (u: Partial<PredictionUpdate> & { revision: number; state: ControllerCheckpoint }): PredictionUpdate => ({
    epoch: 1, owner: 'p', checkpointFrame: 0, resolvedThrough: 0, outcomes: [], includedBases: [], completeHistory: true, ...u,
  });

  test('a client that expires an instance in a simulated step removes it and applies none of its list', () => {
    const group = new ControllerGroup({ monotonicClock: 'host' });
    const gc = make([bomb({ expirationEffects: ['Boom', 'Mark'] }), boom, mark], { seed: '1' }, group);
    gc.applyEffect('Bomb');
    const client = new PredictionClient(gc, { epoch: 1, owner: 'p' });
    client.receive(update({ revision: 1, state: gc.captureState() }));
    client.step(16, 4);
    expect(gc.tagCount('State.Bomb')).toBe(0);
    expect(health(gc)).toBe(100);
    expect(gc.tagCount('State.Marked')).toBe(0);
    expect(log(gc).filter((l) => /Boom|Mark/.test(l))).toEqual([]);
  });

  test('the authority applies them', () => {
    const gc = make([bomb({ expirationEffects: ['Boom', 'Mark'] }), boom, mark], { seed: '1' });
    gc.applyEffect('Bomb');
    gc.advance(4);
    expect([health(gc), gc.tagCount('State.Marked')]).toEqual([90, 1]);
  });
});

describe('§14 save and restore', () => {
  const fx = [bomb({ expirationEffects: ['Boom', 'Mark'] }), boom, mark];
  const ids = { ownerActorId: 'p', attributeSets: [{ name: 'Stats', attributes: ['Health', 'Power'] }] };

  test('a restored instance applies its list when it expires; an instance an expiry applied saves and restores like any other', () => {
    const gc = make(fx);
    gc.applyEffect('Bomb', { level: 2 });
    gc.advance(1);
    const mid = captureController(gc, ids);
    const back = make(fx);
    restoreController(back, mid, ids);
    back.advance(2);
    expect([health(back), back.tagCount('State.Marked')]).toEqual([90, 1]);
    const after = captureController(back, ids);
    const rec = after.activeEffects.find((r) => r.effectClass === 'Mark')!;
    expect(rec).toMatchObject({ level: 2, remainingDuration: 5 });
    const again = make(fx);
    restoreController(again, after, ids);
    expect(again.tagCount('State.Marked')).toBe(1);
    again.advance(5);
    expect(again.tagCount('State.Marked')).toBe(0);
    expect(captureController(again, ids).activeEffects).toEqual([]);
  });
});
