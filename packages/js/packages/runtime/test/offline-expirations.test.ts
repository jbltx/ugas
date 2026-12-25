// §14.5 and §9.2: an advance lists the applications an expiry in the gap would make
// (`MissedExpiration`, in `expirations`) and makes none of them. `missed` is unchanged.
import { describe, expect, test } from 'vitest';
import { GameplayController } from '../src/gc/controller.ts';
import { captureController } from '../src/persistence.ts';
import { advanceSnapshot } from '../src/offline.ts';

const effects = [
  { name: 'Stun', durationPolicy: 'HasDuration', duration: 2, applicationBlockedTags: ['State.Immune.Stun'], expirationEffects: ['StunImmunity'] },
  { name: 'StunImmunity', durationPolicy: 'HasDuration', duration: 3, grantedTags: ['State.Immune.Stun'] },
  { name: 'Bomb', durationPolicy: 'HasDuration', duration: 1, executionPolicy: 'RunInSequence', period: { period: 1 },
    modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }], expirationEffects: ['Boom', 'Nope', 'Boom'] },
  { name: 'Boom', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -40 }] },
  { name: 'Plain', durationPolicy: 'HasDuration', duration: 1 },
  { name: 'Dud', durationPolicy: 'HasDuration', duration: 1, expirationEffects: ['Nope', 'Gone'] },
];
const ids = { ownerActorId: 'p', attributeSets: [{ name: 'Stats', attributes: ['Health'] }] };
const make = () => new GameplayController({ attributes: [{ name: 'Health', baseValue: 100 }], effects });

describe('advanceSnapshot: expirations (§14.5)', () => {
  test('S77: the expiry is listed, nothing is applied, the advanced document holds no record', () => {
    const gc = make();
    gc.applyEffect('Stun');
    gc.advance(1);
    const doc = captureController(gc, ids);
    const r = advanceSnapshot(gc, doc, 3);
    expect(r.snapshot.activeEffects).toEqual([]);
    expect(r.missed).toEqual([]);
    expect(r.expirations).toEqual([{ Owner: 'p', Record: doc.activeEffects[0], At: 1, Effects: ['StunImmunity'] }]);
    // The live controller is untouched, and nothing was applied to it.
    expect(gc.tagCount('State.Immune.Stun')).toBe(0);
  });

  test('in expiry order, a record that started in the gap included; the names the game has, in listed order (an unknown one dropped); a record without one is not listed', () => {
    const gc = make();
    gc.applyEffect('Plain');
    gc.applyEffect('Bomb');
    gc.applyEffect('Bomb'); // waits, starts at 1, expires at 2
    gc.applyEffect('Stun'); // expires at 2, before the starter: Stun became active at 0, the starter at 1
    const doc = captureController(gc, ids);
    const r = advanceSnapshot(gc, doc, 5);
    expect(r.expirations.map((e) => [e.Record.effectClass, e.At, e.Effects])).toEqual([
      ['Bomb', 1, ['Boom', 'Boom']],
      ['Stun', 2, ['StunImmunity']],
      ['Bomb', 2, ['Boom', 'Boom']],
    ]);
    expect(r.expirations[2]!.Record).toEqual(doc.activeEffects.find((x) => x.executionPolicyState?.queueIndex === 1));
    // The executions list is as before: one entry per instance with an execution.
    expect(r.missed.map((m) => [m.Record.effectClass, m.Count])).toEqual([['Bomb', 1], ['Bomb', 1]]);
    expect(r.snapshot.activeEffects).toEqual([]);
    expect(r.snapshot.attributeSets[0]!.attributes.find((a) => a.name === 'Health')!.baseValue).toBe(100);
  });

  test('a record all of whose entries are unknown is not listed', () => {
    const gc = make();
    gc.applyEffect('Dud');
    gc.applyEffect('Stun');
    const r = advanceSnapshot(gc, captureController(gc, ids), 5);
    expect(r.expirations.map((e) => [e.Record.effectClass, e.Effects])).toEqual([['Stun', ['StunImmunity']]]);
    expect(r.snapshot.activeEffects).toEqual([]);
  });

  test('a record that survives the gap is not listed; an advance by 0 returns two empty lists', () => {
    const gc = make();
    gc.applyEffect('Stun');
    const doc = captureController(gc, ids);
    expect(advanceSnapshot(gc, doc, 1).expirations).toEqual([]);
    const zero = advanceSnapshot(gc, doc, 0);
    expect([zero.missed, zero.expirations]).toEqual([[], []]);
  });
});
