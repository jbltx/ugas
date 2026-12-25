// RemoveEffectsWithTags (§9.1 "Removal on application"), the §8.3 refusal of a Cost or Cooldown that
// lists it, and its prediction (§13.7).
import { describe, expect, test } from 'vitest';
import { ControllerGroup, GameplayController, normalizeEffect } from '../../src/index.ts';
import { PredictionClient, type PredictionUpdate } from '../../src/gc/prediction.ts';
import type { ControllerCheckpoint } from '../../src/gc/checkpoint.ts';

const attrs = [{ name: 'Health', baseValue: 100 }];
const burn = { name: 'Burn', durationPolicy: 'HasDuration', duration: 10, period: { period: 1 },
  modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -5 }], grantedTags: ['State.Debuff.Burning'], gameplayCues: ['Cue.Burn'] };
const slow = { name: 'Slow', durationPolicy: 'HasDuration', duration: 10, executionPolicy: 'RunInSequence', effectTags: ['Dispel.Magic'], grantedTags: ['State.Slowed'] };
const shield = { name: 'Shield', durationPolicy: 'Infinite', grantedTags: ['State.Buff.Shield'] };
const hit = (extra: object = {}) => ({ name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -20 }],
  removeEffectsWithTags: ['State.Debuff'], ...extra });
const make = (effects: object[], extra: object = {}, group = new ControllerGroup()) => {
  const gc = new GameplayController({ attributes: attrs, effects, group, ...extra });
  return { gc, group };
};
const log = (gc: GameplayController) => gc.events.map((e) => `${e.event} ${e.effect}@${e.at}`);

describe('normalizeEffect', () => {
  test('keeps RemoveEffectsWithTags and EffectTags; EffectTags is never granted', () => {
    const d = normalizeEffect({ ...slow, removeEffectsWithTags: ['State'] });
    expect(d.removeEffectsWithTags).toEqual(['State']);
    expect(d.effectTags).toEqual(['Dispel.Magic']);
    const { gc } = make([slow]);
    gc.applyEffect('Slow');
    expect(gc.allTagCount('Dispel.Magic')).toBe(0);
    expect(() => normalizeEffect(hit({ removeEffectsWithTags: 'State' }))).toThrow(/removeEffectsWithTags/);
    expect('removeEffectsWithTags' in normalizeEffect(hit({ removeEffectsWithTags: [] }))).toBe(false);
  });
});

describe('Removal on application (§9.1)', () => {
  test('rule 1, which instances: a parent tag, an EffectTags match and a waiting instance; not another tag', () => {
    const { gc } = make([burn, slow, shield, hit({ removeEffectsWithTags: ['State.Debuff', 'Dispel.Magic'] })]);
    gc.applyEffect('Burn'); gc.applyEffect('Shield'); gc.applyEffect('Slow'); gc.applyEffect('Slow');
    const r = gc.applyEffect('Hit');
    expect(r.removed).toHaveLength(3);
    expect(gc.activeEffects().map((e) => e.effect)).toEqual(['Shield']);
    expect(gc.allTagCount('State.Debuff')).toBe(0);
    expect(gc.tagCount('State.Slowed')).toBe(0);
  });

  test('rule 1: a tag that only shares a prefix, not a whole segment, does not match', () => {
    const { gc } = make([{ ...shield, grantedTags: ['State.DebuffImmune'] }, hit()]);
    gc.applyEffect('Shield');
    expect(gc.applyEffect('Hit').removed).toBeUndefined();
    expect(gc.activeEffects()).toHaveLength(1);
  });

  test('rule 1: never an instance of the applying effect, nor a generated one', () => {
    const chill = { name: 'Chill', durationPolicy: 'HasDuration', duration: 4, grantedTags: ['State.Debuff.Frost'], removeEffectsWithTags: ['State.Debuff'] };
    const { gc } = make([chill, burn], { ownedTags: ['State.Debuff.Cursed'] });
    gc.applyEffect('Burn'); gc.applyEffect('Chill'); gc.applyEffect('Chill');
    expect(gc.activeEffects().map((e) => e.effect)).toEqual(['<OwnedTags>', 'Chill', 'Chill']);
    expect(gc.tagCount('State.Debuff.Cursed')).toBe(1);
  });

  test('rule 1: an instance on another GC is not removed', () => {
    const group = new ControllerGroup();
    const a = make([burn, hit()], {}, group).gc;
    const b = make([burn, hit()], {}, group).gc;
    a.applyEffect('Burn'); b.applyEffect('Burn');
    b.applyEffect('Hit', { source: a });
    expect(a.tagCount('State.Debuff.Burning')).toBe(1);
    expect(b.tagCount('State.Debuff.Burning')).toBe(0);
  });

  test('rule 2, when: the Instant write is made first, then the removal, in one operation', () => {
    const fortify = { name: 'Fortify', durationPolicy: 'Infinite', effectTags: ['Buff.Fortify'], modifiers: [{ attribute: 'MaxHealth', operation: 'Add', magnitude: 50 }] };
    const purge = { name: 'Purge', durationPolicy: 'Instant', removeEffectsWithTags: ['Buff'], modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: 30 }] };
    const gc = new GameplayController({ attributes: [{ name: 'MaxHealth', baseValue: 100 }, { name: 'Health', baseValue: 100, min: 0, max: 'MaxHealth' }], effects: [fortify, purge] });
    gc.applyEffect('Fortify');
    gc.applyEffect('Purge');
    expect(gc.baseValue('Health')).toBe(130);
    expect(gc.currentValue('Health')).toBe(100);
    expect(log(gc)).toEqual(['applied Fortify@0', 'applied Purge@0', 'removed Fortify@0']);
  });

  test('rule 3, every successful application: merged, queued and refreshed remove too', () => {
    for (const extra of [{ executionPolicy: 'RunInMerge' }, { executionPolicy: 'RunInSequence' }, { maxInstances: 1, overflowPolicy: 'RefreshDuration' }]) {
      const cleanse = { name: 'Cleanse', durationPolicy: 'HasDuration', duration: 5, removeEffectsWithTags: ['State.Debuff'], ...extra };
      const { gc } = make([burn, cleanse]);
      gc.applyEffect('Cleanse');
      gc.applyEffect('Burn');
      const r = gc.applyEffect('Cleanse');
      expect(['merged', 'queued', 'refreshed']).toContain(r.outcome);
      expect(r.removed).toHaveLength(1);
      expect(gc.tagCount('State.Debuff.Burning')).toBe(0);
    }
  });

  test('rule 3: a waiting instance that starts later removes nothing; a periodic execution removes nothing', () => {
    const cleanse = { name: 'Cleanse', durationPolicy: 'HasDuration', duration: 1, period: { period: 0.5 }, executionPolicy: 'RunInSequence', removeEffectsWithTags: ['State.Debuff'] };
    const { gc } = make([burn, cleanse]);
    gc.applyEffect('Cleanse'); gc.applyEffect('Cleanse');
    gc.applyEffect('Burn');
    gc.advance(1.5); gc.flush();
    expect(gc.tagCount('State.Debuff.Burning')).toBe(1);
  });

  test('rule 3: a restore does not remove', () => {
    const { gc } = make([burn, hit()]);
    gc.applyEffect('Burn');
    const cp = gc.captureState();
    const other = make([burn, hit()]).gc;
    other.restoreState(cp);
    expect(other.tagCount('State.Debuff.Burning')).toBe(1);
    // A round trip after a removal keeps it removed.
    gc.applyEffect('Hit');
    const after = make([burn, hit()]).gc;
    after.restoreState(gc.captureState());
    expect(after.tagCount('State.Debuff.Burning')).toBe(0);
    expect(after.currentValue('Health')).toBe(80);
  });

  test('rule 4: a failed application removes nothing', () => {
    const { gc } = make([burn, hit({ applicationBlockedTags: ['State.Immune'] })], { ownedTags: ['State.Immune'] });
    gc.applyEffect('Burn');
    expect(gc.applyEffect('Hit')).toEqual({ outcome: 'rejected', handle: null });
    expect(gc.tagCount('State.Debuff.Burning')).toBe(1);
  });

  test('rule 5, order: waiting ones first in application order, then running ones by activation; no waiting instance starts', () => {
    const { gc } = make([burn, slow, hit({ removeEffectsWithTags: ['State.Debuff', 'Dispel.Magic'] })]);
    gc.applyEffect('Slow'); gc.applyEffect('Burn'); gc.applyEffect('Slow'); gc.applyEffect('Slow');
    gc.applyEffect('Hit');
    expect(log(gc).slice(-4)).toEqual(['removed Slow@0', 'removed Slow@0', 'removed Slow@0', 'removed Burn@0']);
    expect(log(gc).filter((e) => e.startsWith('applied Slow'))).toHaveLength(1);
  });

  test('rule 6: a removal, not an expiry, with its cue Remove', () => {
    const group = new ControllerGroup();
    const { gc } = make([burn, hit()], {}, group);
    gc.applyEffect('Burn');
    group.drainCues();
    gc.advance(2.5); gc.flush();
    gc.applyEffect('Hit');
    expect(log(gc).at(-1)).toBe('removed Burn@2.5');
    expect(group.drainCues().map(({ cue }) => `${cue.type}@${cue.at}`)).toEqual(['Execute@1', 'Execute@2', 'Remove@2.5']);
  });

  test('rule 7, area: each target loses its own instances, the GC the application is made to nothing', () => {
    const group = new ControllerGroup();
    const area = hit({ area: { shape: 'Sphere', radius: 5, affiliation: 'Any' } });
    const mk = (x: number) => new GameplayController({ group, attributes: attrs, effects: [burn, area], anchor: [x, 0, 0] });
    const caster = mk(100); const a = mk(0); const b = mk(1);
    for (const gc of [caster, a, b]) gc.applyEffect('Burn');
    const r = caster.applyEffectInArea('Hit', { worldOrigin: [0, 0, 0] });
    expect(r.targets.map((t) => t.result?.removed?.length)).toEqual([1, 1]);
    expect([caster, a, b].map((gc) => gc.tagCount('State.Debuff.Burning'))).toEqual([1, 0, 0]);
  });
});

describe('§8.3: a Cost or Cooldown that lists RemoveEffectsWithTags refuses the grant', () => {
  test('Cost and Cooldown', () => {
    const cost = { name: 'Spend', durationPolicy: 'Instant', removeEffectsWithTags: ['State.Charged'] };
    const cd = { name: 'Cd', durationPolicy: 'HasDuration', duration: 1, grantedTags: ['Cooldown.X'], removeEffectsWithTags: ['State.Charged'] };
    const { gc } = make([cost, cd], { abilities: [{ name: 'A', cost: 'Spend', tasks: [] }, { name: 'B', cooldown: 'Cd', tasks: [] }] });
    expect(gc.grantAbility('A')).toBeNull();
    expect(gc.grantAbility('B')).toBeNull();
    expect(gc.refusedGrants().map((r) => r.code)).toEqual(['data-refused', 'data-refused']);
    expect(gc.refusedGrants().map((r) => r.reason).join()).toMatch(/Cost "Spend" must not list removeEffectsWithTags.*Cooldown "Cd" must not list/);
    expect(gc.grantedAbilities()).toEqual([]);
  });
});

describe('§13.7 prediction', () => {
  const update = (u: Partial<PredictionUpdate> & { revision: number; state: ControllerCheckpoint }): PredictionUpdate => ({
    epoch: 1, owner: 'p', checkpointFrame: 0, resolvedThrough: 0, outcomes: [], includedBases: [], completeHistory: true, ...u,
  });
  const world = (hitDef: object) => {
    const group = new ControllerGroup({ monotonicClock: 'host' });
    const effects: Record<string, unknown> = { Burn: burn, Hit: hitDef };
    const abilities: Record<string, unknown> = {
      Self: { name: 'Self', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Hit' } }] },
      Other: { name: 'Other', tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'Hit' } }] },
    };
    const mk = (x: number) => new GameplayController({ group, seed: String(x), anchor: [x, 0, 0], attributes: attrs,
      resolveEffect: (n) => effects[n], resolveAbility: (n) => abilities[n] });
    const gc = mk(0); const enemy = mk(1);
    gc.grantAbility('Self'); gc.grantAbility('Other');
    gc.applyEffect('Burn'); enemy.applyEffect('Burn');
    const client = new PredictionClient(gc, { epoch: 1, owner: 'p', resolveTarget: () => enemy });
    return { gc, enemy, client };
  };
  const node = (base: number, ability: string, target?: string) => ({ base, seed: '42', nodes: [{ sub: 0, parent: null, ability, ...(target && { target }) }] });

  test('on a GC the client owns the removal is predicted, and a rejection rolls it back', () => {
    const w = world(hit());
    const before = w.gc.captureState();
    w.client.submit(node(1, 'Self'));
    expect(w.gc.tagCount('State.Debuff.Burning')).toBe(0);
    w.client.receive(update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [false] }], state: before }));
    expect(w.gc.tagCount('State.Debuff.Burning')).toBe(1);
  });

  test('on a GC the client does not own it is an overlay and removes nothing', () => {
    const w = world(hit());
    w.client.submit(node(1, 'Other', 'e'));
    expect(w.enemy.tagCount('State.Debuff.Burning')).toBe(1);
    expect(w.client.overlays()).toHaveLength(1);
  });

  test('an AuthoritativeOnly effect is not predicted and removes nothing', () => {
    const w = world(hit({ effectTags: ['Gameplay.Effect.AuthoritativeOnly'] }));
    w.client.submit(node(1, 'Self'));
    expect(w.gc.tagCount('State.Debuff.Burning')).toBe(1);
  });
});
