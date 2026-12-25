// OverflowPolicy (§9.1 test 5, §9.6 "At the cap"): what an application at MaxInstances does.
import { describe, expect, test } from 'vitest';
import { ControllerGroup, GameplayController, normalizeEffect, type ControllerCheckpoint } from '../../src/index.ts';

const attrs = [{ name: 'Damage', baseValue: 0 }];
const bleed = (extra: object = {}) => ({
  name: 'Bleed', durationPolicy: 'HasDuration', duration: 6, maxInstances: 2,
  modifiers: [{ attribute: 'Damage', operation: 'Add', magnitude: 10 }], grantedTags: ['State.Bleeding'], gameplayCues: ['Cue.Bleed'], ...extra,
});
const make = (effects: object[], group = new ControllerGroup()) => {
  const gc = new GameplayController({ attributes: attrs, effects, group });
  const cues = () => group.drainCues().map(({ cue }) => `${cue.type}@${cue.at}`);
  return { gc, group, cues };
};
const to = (gc: GameplayController, t: number) => { gc.advanceUntil(t); gc.flush(); };
const kinds = (gc: GameplayController) => gc.events.filter((e) => e.effect === 'Bleed').map((e) => `${e.event}@${e.at}`);

describe('normalizeEffect: OverflowPolicy', () => {
  test('keeps RefreshDuration and ReplaceOldest, leaves Reject out, refuses an unknown value or one without MaxInstances', () => {
    expect(normalizeEffect(bleed({ overflowPolicy: 'ReplaceOldest' })).overflowPolicy).toBe('ReplaceOldest');
    expect(normalizeEffect(bleed({ overflowPolicy: 'RefreshDuration' })).overflowPolicy).toBe('RefreshDuration');
    expect('overflowPolicy' in normalizeEffect(bleed({ overflowPolicy: 'Reject' }))).toBe(false);
    expect(() => normalizeEffect(bleed({ overflowPolicy: 'Stack' }))).toThrow(/overflowPolicy/);
    expect(() => normalizeEffect({ ...bleed({ overflowPolicy: 'ReplaceOldest' }), maxInstances: undefined })).toThrow(/overflowPolicy/);
  });
});

describe('At the cap (§9.6)', () => {
  test('Reject (the default) fails the application (§9.1 test 5)', () => {
    const { gc } = make([bleed()]);
    gc.applyEffect('Bleed'); gc.applyEffect('Bleed');
    expect(gc.applyEffect('Bleed')).toEqual({ outcome: 'rejected', handle: null });
    expect(gc.wouldAccept('Bleed')).toBe(false);
  });

  test('rule 1, the tests come first: a blocked application at the cap replaces and refreshes nothing', () => {
    for (const policy of ['ReplaceOldest', 'RefreshDuration']) {
      const { gc } = make([bleed({ overflowPolicy: policy, applicationBlockedTags: ['State.Warded'] }),
        { name: 'Ward', durationPolicy: 'Infinite', grantedTags: ['State.Warded'] }]);
      gc.applyEffect('Bleed'); gc.advance(1); gc.applyEffect('Bleed'); gc.applyEffect('Ward');
      expect(gc.applyEffect('Bleed').outcome).toBe('rejected');
      to(gc, 6);
      expect(gc.currentValue('Damage')).toBe(10);
      expect(kinds(gc)).toEqual(['applied@0', 'applied@1', 'rejected@1', 'expired@6']);
    }
  });

  test('rule 2, the oldest instance: the first running in activation order, else the first waiting', () => {
    const { gc } = make([bleed({ overflowPolicy: 'ReplaceOldest' })]);
    const a = gc.applyEffect('Bleed').handle!;
    gc.advance(1);
    const b = gc.applyEffect('Bleed').handle!;
    const r = gc.applyEffect('Bleed');
    expect(r.replaced).toBe(a);
    expect(gc.activeEffects().map((e) => e.handle)).toEqual([b, r.handle]);
    expect(gc.applyEffect('Bleed').replaced).toBe(b);
  });

  test('rule 3, RefreshDuration: no instance, ends become max(end, now + D), returns the oldest handle and takes no number', () => {
    const { gc, cues } = make([bleed({ overflowPolicy: 'RefreshDuration', period: { period: 1 } })]);
    const a = gc.applyEffect('Bleed', { level: 2 }).handle!;
    gc.advance(1);
    const b = gc.applyEffect('Bleed').handle!;
    gc.advance(1);
    cues();
    expect(gc.applyEffect('Bleed')).toEqual({ outcome: 'refreshed', handle: a });
    expect(cues()).toEqual([]);
    expect(gc.tagCount('State.Bleeding')).toBe(2);
    // No handle number was taken: the next instance gets the one after b.
    gc.removeEffect(a);
    expect(gc.applyEffect('Bleed').handle).toBe(b + 1);
    // Both b and the refreshed end move to 2 + 6 = 8; b, applied at 1, would end at 7. Its period keeps its phase.
    to(gc, 7.5);
    expect(gc.activeEffects().some((e) => e.handle === b)).toBe(true);
    to(gc, 8);
    expect(gc.activeEffects().some((e) => e.handle === b)).toBe(false);
    expect(kinds(gc).filter((k) => k.startsWith('executed')).slice(0, 4)).toEqual(['executed@1', 'executed@2', 'executed@2', 'executed@3']);
  });

  test('rule 3, RefreshDuration never shortens, and leaves a waiting instance and the level alone', () => {
    const { gc } = make([bleed({ overflowPolicy: 'RefreshDuration', executionPolicy: 'RunInSequence', duration: { type: 'ScalableFloat', value: 6 } })]);
    gc.applyEffect('Bleed', { level: 3 });
    gc.applyEffect('Bleed');
    gc.advance(1);
    expect(gc.applyEffect('Bleed').outcome).toBe('refreshed');
    // The running one: max(6, 1 + 6) = 7; the waiting one starts then and runs 6.
    to(gc, 13);
    expect(kinds(gc)).toEqual(['applied@0', 'queued@0', 'refreshed@1', 'expired@7', 'applied@7', 'expired@13']);
  });

  test('rule 4, ReplaceOldest under RunInParallel: new instance first, then the oldest is removed', () => {
    const { gc, cues } = make([bleed({ overflowPolicy: 'ReplaceOldest' })]);
    gc.applyEffect('Bleed'); gc.advance(1); gc.applyEffect('Bleed'); gc.advance(1);
    expect(gc.applyEffect('Bleed').outcome).toBe('applied');
    expect(kinds(gc)).toEqual(['applied@0', 'applied@1', 'applied@2', 'removed@2']);
    expect(gc.currentValue('Damage')).toBe(20);
    expect(cues()).toEqual(['Add@0']);
  });

  test('rule 4, ReplaceOldest under RunInSequence: queued, then the running one is removed and its successor starts', () => {
    const { gc } = make([bleed({ overflowPolicy: 'ReplaceOldest', executionPolicy: 'RunInSequence' })]);
    gc.applyEffect('Bleed'); gc.advance(1); gc.applyEffect('Bleed'); gc.advance(1);
    expect(gc.applyEffect('Bleed').outcome).toBe('queued');
    to(gc, 14);
    expect(kinds(gc)).toEqual(['applied@0', 'queued@1', 'queued@2', 'removed@2', 'applied@2', 'expired@8', 'applied@8', 'expired@14']);
  });

  test('rule 5, what is observed: with MaxInstances 1 no tag or cue count reaches 0, and the new level is the one read', () => {
    const { gc, cues } = make([bleed({ overflowPolicy: 'ReplaceOldest', maxInstances: 1 })]);
    gc.applyEffect('Bleed', { level: 1 });
    gc.advance(3);
    gc.applyEffect('Bleed', { level: 2 });
    expect(gc.tagCount('State.Bleeding')).toBe(1);
    expect(cues()).toEqual(['Add@0']);
    expect([...gc.loopingCues().values()].map((c) => c.level)).toEqual([2]);
    to(gc, 9);
    expect(cues()).toEqual(['Remove@9']);
  });

  test('rule 6, who holds the handle: removing what a refreshing application returned removes the oldest instance', () => {
    const { gc } = make([bleed({ overflowPolicy: 'RefreshDuration' })]);
    gc.applyEffect('Bleed'); gc.advance(1); const b = gc.applyEffect('Bleed').handle; gc.advance(1);
    expect(gc.removeEffect(gc.applyEffect('Bleed').handle!)).toBe(true);
    expect(gc.activeEffects().map((e) => e.handle)).toEqual([b]);
  });

  test('no effect under RunInMerge or on an Instant effect', () => {
    const { gc } = make([bleed({ overflowPolicy: 'ReplaceOldest', maxInstances: 1, executionPolicy: 'RunInMerge' }),
      { name: 'Hit', durationPolicy: 'Instant', maxInstances: 1, overflowPolicy: 'RefreshDuration', modifiers: [{ attribute: 'Damage', operation: 'Add', magnitude: 1 }] }]);
    gc.applyEffect('Bleed');
    expect(gc.applyEffect('Bleed').outcome).toBe('merged');
    expect(gc.applyEffect('Hit').outcome).toBe('applied');
    expect(gc.applyEffect('Hit').outcome).toBe('applied');
  });

  test('a restored controller behaves the same at the cap (§14)', () => {
    const effects = [bleed({ overflowPolicy: 'ReplaceOldest' })];
    const run = (restore: boolean) => {
      let { gc } = make(effects);
      gc.applyEffect('Bleed'); gc.advance(1); gc.applyEffect('Bleed'); gc.advance(1);
      if (restore) {
        const cp = JSON.parse(JSON.stringify(gc.captureState())) as ControllerCheckpoint;
        gc = make(effects).gc;
        gc.restoreState(cp);
      }
      const r = gc.applyEffect('Bleed');
      to(gc, 10);
      return { r, damage: gc.currentValue('Damage'), tail: kinds(gc).slice(-4) };
    };
    expect(run(true)).toEqual(run(false));
  });
});

describe('At the cap: an instance being removed (§9.8 rule 6)', () => {
  // It is no longer an instance of its effect: neither counted for the cap nor the oldest for an
  // application made from inside its removal.
  const during = (cap: number) => {
    const group = new ControllerGroup();
    const { gc } = make([bleed({ overflowPolicy: 'ReplaceOldest', maxInstances: cap })], group);
    const first = gc.applyEffect('Bleed').handle!;
    gc.advance(1);
    for (let k = 1; k < cap; k++) gc.applyEffect('Bleed');
    const made: ReturnType<GameplayController['applyEffect']>[] = [];
    group.observer = { created() {}, ability() {}, effect: (c, e) => {
      if (e.event === 'removed' && e.handle === first && !made.length) made.push(c.applyEffect('Bleed'));
    } };
    expect(gc.removeEffect(first)).toBe(true);
    group.observer = undefined;
    return { gc, first, made };
  };
  test('a cap of one: the application is made below the cap and replaces nothing', () => {
    const { gc, made } = during(1);
    expect(made).toHaveLength(1);
    expect(made[0]!.outcome).toBe('applied');
    expect(made[0]!.replaced).toBeUndefined();
    expect(gc.activeEffects().map((e) => e.handle)).toEqual([made[0]!.handle]);
  });
  test('a cap of two: the instance being removed is not the oldest, the other one stays', () => {
    const { gc, first, made } = during(2);
    expect(made[0]!.outcome).toBe('applied');
    expect(made[0]!.replaced).toBeUndefined();
    expect(gc.activeEffects().map((e) => e.handle)).not.toContain(first);
    expect(gc.activeEffects()).toHaveLength(2);
  });
});
