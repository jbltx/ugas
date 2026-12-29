// The owning client's prediction (§13.4, §13.5, §13.8) through PredictionClient's own API.
import { describe, expect, test } from 'vitest';
import { errorCode } from '../../src/errors.ts';
import { ControllerGroup, GameplayController } from '../../src/gc/controller.ts';
import { PredictionClient, type PredictionOptions, type PredictionUpdate } from '../../src/gc/prediction.ts';
import type { ControllerCheckpoint } from '../../src/gc/checkpoint.ts';
import { normalizeAbility } from '../../src/gc/abilities.ts';
import { normalizeEffect } from '../../src/gc/effects.ts';

const effects: Record<string, unknown> = {
  Cost10: { name: 'Cost10', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -10 }] },
  Hit: { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }] },
  CostCast: { name: 'CostCast', durationPolicy: 'Instant', gameplayCues: ['GameplayCue.Cast'], modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -10 }] },
  CooldownGuard: { name: 'CooldownGuard', durationPolicy: 'Infinite', grantedTags: ['Cooldown.Guard'] },
  Shield: { name: 'Shield', durationPolicy: 'Infinite', gameplayCues: ['GameplayCue.Shield'] },
  Aura: { name: 'Aura', durationPolicy: 'Infinite', gameplayCues: ['GameplayCue.Aura'] },
  Tick: { name: 'Tick', durationPolicy: 'Infinite', period: { period: 10, executeOnApplication: false }, gameplayCues: ['GameplayCue.Tick'] },
  Broken: { name: 'Broken', durationPolicy: 'Instant', executions: [{ Calculation: 'X' }] },
  HitAO: { name: 'HitAO', durationPolicy: 'Instant', effectTags: ['Gameplay.Effect.AuthoritativeOnly'], modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }] },
};
const wait = { type: 'WaitGameplayEvent', params: { eventTag: 'Event.Never' } };
const abilities: Record<string, unknown> = {
  Fire: { name: 'Fire', cost: 'Cost10', tasks: [wait] },
  Bolt: { name: 'Bolt', cost: 'Cost10', tasks: [wait] },
  Strike: { name: 'Strike', tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'Hit' } }, wait] },
  // Cue on its cost, a cued effect while active, removed by its cleanup task when cancelled (§8.6).
  Guard: {
    name: 'Guard', cost: 'CostCast', cooldown: 'CooldownGuard', activationOwnedTags: ['State.Guarding'],
    tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Shield' } }, wait, { type: 'RemoveEffectFromOwner', params: { effectClass: 'Shield' } }],
  },
  AuraUp: { name: 'AuraUp', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Aura' } }, wait] },
  TickUp: { name: 'TickUp', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Tick' } }, wait] },
  Break: { name: 'Break', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Broken' } }, wait] },
  StrikeAO: { name: 'StrikeAO', tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'HitAO' } }, wait] },
};

function setup(options: Partial<PredictionOptions> = {}) {
  const group = new ControllerGroup({ monotonicClock: 'host' });
  const gc = new GameplayController({
    group, attributes: [{ name: 'Mana', baseValue: 100 }],
    resolveEffect: (n) => effects[n], resolveAbility: (n) => abilities[n],
  });
  const enemy = new GameplayController({ group, attributes: [{ name: 'Health', baseValue: 100 }] });
  for (const a of Object.keys(abilities)) gc.grantAbility(a);
  const client = new PredictionClient(gc, { epoch: 1, owner: 'p', resolveTarget: () => enemy, ...options });
  const fire = (base: number, ability = 'Fire', seed: string | null = '42') => client.submit({ base, ...(seed !== null && { seed }), nodes: [{ sub: 0, parent: null, ability }] });
  const update = (u: Partial<PredictionUpdate> & { revision: number; state: ControllerCheckpoint }): PredictionUpdate => ({
    epoch: 1, owner: 'p', checkpointFrame: 0, resolvedThrough: 0, outcomes: [], includedBases: [], completeHistory: true, ...u,
  });
  return { group, gc, enemy, client, fire, update, mana: () => gc.currentValue('Mana') };
}

const codeOf = (f: () => void) => {
  try { f(); } catch (e) { return errorCode(e); }
  return undefined;
};

describe('PredictionClient', () => {
  test('a node draws from the stream of its seed and Sub, again from the start on replay, and still when cancelled (§9.5.1)', () => {
    const drawn: string[] = [];
    const { client, fire, update, gc } = setup({ onApply: (n) => drawn.push(`${n.attemptId}${n.replay ? ' replay' : ''} ${n.rng.next()}`) });
    const before = gc.captureState();
    fire(1, 'Fire', '42');
    client.cancel(1);
    expect(client.stream(1, 0)!.draws).toBe(1);
    client.step(16, 16);
    client.receive(update({ revision: 1, state: before }));
    expect(drawn).toEqual(['1:0 565663470', '1:0 replay 565663470']);
    expect(client.stream(1, 0)!.draws).toBe(1);
    client.receive(update({ revision: 2, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [true] }], state: before }));
    expect(client.stream(1, 0)).toBeUndefined();
  });

  test('a host takes effect seeds from the activation stream in draw order, the same again on replay (§9.5.1, R7-seeds-in-draw-order)', () => {
    const seeds: string[] = [];
    const { client, fire, update, gc } = setup({ onApply: (n) => { seeds.push(n.rng.deriveSeed(), n.rng.deriveSeed()); } });
    const before = gc.captureState();
    fire(1, 'Fire', '42');
    client.step(16, 16);
    client.receive(update({ revision: 1, state: before }));
    expect(seeds).toEqual(['2429506107436103504', '10757034340091904653', '2429506107436103504', '10757034340091904653']);
  });

  test('an active attempt holds its activation stream in checkpoints; State installs the position it carries (§9.5 rule 3, §13.8.6)', () => {
    const { client, fire, update, gc } = setup({ onApply: (n) => { n.rng.next(); } });
    fire(1, 'Fire', '42');
    const held = gc.captureState().abilities.active.find((a) => a.attemptId === '1:0')!;
    expect(held.stream).toMatchObject({ profile: 'ugas-pcg32-v1', increment: '1', draws: 1 });
    // The authority's State carries the attempt with its stream two words further: the client takes that position.
    const authority = gc.captureState();
    const rng = client.stream(1, 0)!;
    rng.next(); rng.next();
    authority.abilities.active[0]!.stream = rng.save();
    client.receive(update({ revision: 1, includedBases: [1], state: authority }));
    expect(client.stream(1, 0)!.draws).toBe(3);
    expect(client.stream(1, 0)!.state).toBe(rng.state);
    // A State that leaves the stream out: the attempt holds none on the client.
    delete authority.abilities.active[0]!.stream;
    client.receive(update({ revision: 2, includedBases: [1], state: authority }));
    expect(client.stream(1, 0)).toBeUndefined();
  });

  test('predicts a request, then the authority confirms it', () => {
    const { client, fire, update, gc, mana } = setup();
    fire(1);
    expect(mana()).toBe(90);
    expect(client.pending()).toEqual([1]);
    expect(client.journalBases()).toEqual([1]);
    const confirmed = gc.captureState();
    client.step(16, 16);
    expect(client.receive(update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [true] }], checkpointFrame: 1, state: confirmed }))).toEqual({ status: 'applied' });
    expect(mana()).toBe(90);
    expect(client.pending()).toEqual([]);
    expect(client.journalBases()).toEqual([]);
    expect(client.watermark).toBe(1);
    expect(client.revision).toBe(1);
  });

  test('predicts a request, then the authority rejects it and the controller rolls back', () => {
    const { client, fire, update, gc, mana } = setup();
    const before = gc.captureState();
    fire(1);
    client.step(16, 16);
    client.receive(update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [false] }], checkpointFrame: 1, state: before }));
    expect(mana()).toBe(100);
    expect(gc.captureState().abilities.active).toEqual([]);
  });

  test('replays the later requests on top of an update, and the group clock follows the rollback', () => {
    const { client, fire, update, gc, group, mana } = setup();
    fire(1);
    const afterFirst = gc.captureState();
    client.step(10, 10);
    fire(2, 'Bolt');
    client.step(10, 10);
    expect(mana()).toBe(80);
    expect(gc.time).toBe(20);
    // The checkpoint is of frame 0 (request 1 only): both steps and request 2 replay on it.
    client.receive(update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [true] }], checkpointFrame: 0, state: afterFirst }));
    expect(mana()).toBe(80);
    expect(client.journalBases()).toEqual([2]);
    expect(client.events.filter((e) => e.type === 'replay' || e.type === 'replay-step')).toEqual([
      { type: 'replay-step', frame: 1 }, { type: 'replay', base: 2 }, { type: 'replay-step', frame: 2 },
    ]);
    expect(gc.time).toBe(20);
    expect(group.time).toBe(20);
  });

  test('an Instant cost takes a handle number while predicted; a rollback restores the counter from the checkpoint (§9.9, §13.8)', () => {
    // Rejected: the counter is the checkpoint's, as if the request had never been predicted.
    const rejected = setup();
    const before = rejected.gc.captureState();
    rejected.fire(1);
    expect(rejected.gc.captureState().nextEffectHandle).toBeGreaterThan(before.nextEffectHandle);
    rejected.client.step(16, 16);
    rejected.client.receive(rejected.update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [false] }], checkpointFrame: 1, state: before }));
    expect(rejected.gc.captureState().nextEffectHandle).toBe(before.nextEffectHandle);
    // Confirmed with a replay: the counter is where a run without rollback leaves it.
    const replayed = setup();
    replayed.fire(1);
    const afterFirst = replayed.gc.captureState();
    replayed.client.step(10, 10);
    replayed.fire(2, 'Bolt');
    replayed.client.step(10, 10);
    replayed.client.receive(replayed.update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [true] }], checkpointFrame: 0, state: afterFirst }));
    const straight = setup();
    straight.fire(1);
    straight.client.step(10, 10);
    straight.fire(2, 'Bolt');
    straight.client.step(10, 10);
    expect(replayed.gc.captureState().nextEffectHandle).toBe(straight.gc.captureState().nextEffectHandle);
  });

  test('the window expires by time and by frames, discarding speculation', () => {
    const byTime = setup({ maxMillis: 100 });
    byTime.fire(1);
    byTime.client.step(60, 1);
    expect(byTime.client.ready).toBe(true);
    byTime.client.checkClock(40);
    expect(byTime.client.ready).toBe(false);
    expect(byTime.mana()).toBe(100);
    expect(byTime.client.events.at(-1)).toEqual({ type: 'expired' });

    const byFrames = setup({ maxFrames: 2 });
    byFrames.fire(1);
    // Two frames from the request's frame: the second step reaches the bound.
    byFrames.client.step(1, 1);
    expect(byFrames.client.ready).toBe(true);
    byFrames.client.step(1, 1);
    expect(byFrames.client.ready).toBe(false);
    expect(byFrames.mana()).toBe(100);
    // Not ready: a new request waits for the authority.
    byFrames.fire(2);
    expect(byFrames.mana()).toBe(100);
    expect(byFrames.client.events.at(-2)).toEqual({ type: 'authority', base: 2 });
  });

  test('a request identity is never reused with another payload', () => {
    const { client, fire, mana } = setup();
    fire(1);
    fire(1); // a retransmission
    expect(mana()).toBe(90);
    expect(codeOf(() => client.submit({ base: 1, seed: '42', nodes: [{ sub: 0, parent: null, ability: 'Strike' }] }))).toBe('request-identity-reused');
    expect(codeOf(() => fire(3))).toBe('invalid-base');
    expect(codeOf(() => client.submit({ base: 2, seed: '42', nodes: [{ sub: 0, parent: null, ability: 'Fire' }, { sub: 1, parent: 5, ability: 'Fire' }] }))).toBe('invalid-parent');
  });

  test('the request budget bounds the identities known at once', () => {
    const { fire } = setup({ maxRequests: 1 });
    fire(1);
    expect(codeOf(() => fire(2))).toBe('request-budget-exhausted');
  });

  test('a request without a seed is not predicted', () => {
    const { client, fire, mana } = setup();
    fire(1, 'Fire', null);
    expect(mana()).toBe(100);
    expect(client.pending()).toEqual([1]);
  });

  test('an invalid or missing seed is not predicted: no speculative state, stream or cue (§13.4)', () => {
    for (const seed of ['s', '-1', '01', '18446744073709551616', null]) {
      const { client, gc, group } = setup();
      const before = JSON.stringify(gc.captureState());
      client.submit({ base: 1, ...(seed !== null && { seed }), nodes: [{ sub: 0, parent: null, ability: 'Guard' }] });
      expect(JSON.stringify(gc.captureState())).toBe(before);
      expect(client.stream(1, 0)).toBeUndefined();
      expect(group.drainCues()).toEqual([]);
      expect(client.events).toEqual([{ type: 'authority', base: 1 }, { type: 'send', base: 1 }]);
    }
    const { client } = setup();
    client.submit({ base: 1, seed: '18446744073709551615', nodes: [{ sub: 0, parent: null, ability: 'Fire' }] });
    expect(client.events.map((e) => e.type)).toEqual(['predict', 'send']);
  });

  test('an unwound prediction leaves no cue; cues from before the call stay (§13.8.5)', () => {
    const { client, group, gc } = setup();
    gc.tryActivateAbility(gc.grantedAbilities().find((g) => g.ability === 'AuraUp')!.handle);
    const earlier = group.drainCues().map(({ cue }) => cue.cue);
    expect(earlier).toEqual(['GameplayCue.Aura']);
    gc.tryActivateAbility(gc.grantedAbilities().find((g) => g.ability === 'TickUp')!.handle);
    const kept = group.cueMark();
    // Node 0 adds the Shield loop and executes the Cast cue; node 1 is refused data: the request unwinds.
    client.submit({ base: 1, seed: '42', nodes: [{ sub: 0, parent: null, ability: 'Guard' }, { sub: 1, parent: 0, ability: 'Break' }] });
    expect(client.events.at(-2)).toEqual({ type: 'unwind', base: 1 });
    expect(group.cueMark()).toBe(kept);
    expect(kept).toBe(1);
    expect(gc.activeCues().map((c) => c.cue)).toEqual(['GameplayCue.Aura', 'GameplayCue.Tick']);
    // The same request without the refused node keeps its cues.
    client.submit({ base: 2, seed: '42', nodes: [{ sub: 0, parent: null, ability: 'Guard' }] });
    expect(group.drainCues().map(({ cue }) => `${cue.type} ${cue.cue}`)).toEqual(['Add GameplayCue.Tick', 'Execute GameplayCue.Cast', 'Add GameplayCue.Shield']);
  });

  test('an application on another controller is an overlay; cancel retires it', () => {
    const { client, enemy } = setup();
    client.submit({ base: 1, seed: '42', nodes: [{ sub: 0, parent: null, ability: 'Strike', target: 'enemy' }] });
    expect(client.overlays()).toEqual(['1:0']);
    expect(enemy.currentValue('Health')).toBe(100);
    client.cancel(1);
    expect(client.overlays()).toEqual([]);
    expect(client.events.at(-1)).toEqual({ type: 'cancel', base: 1 });
  });

  test('an AuthoritativeOnly effect is not predicted', () => {
    const { client, enemy } = setup();
    client.submit({ base: 1, seed: '42', nodes: [{ sub: 0, parent: null, ability: 'StrikeAO', target: 'enemy' }] });
    expect(client.overlays()).toEqual([]);
    expect(enemy.currentValue('Health')).toBe(100);
  });

  test('an invalid update resyncs; a stale one is ignored', () => {
    const { client, fire, update, gc } = setup();
    fire(1);
    const s = gc.captureState();
    expect(client.receive(update({ revision: 1, resolvedThrough: 2, state: s }))).toEqual({ status: 'resync', reason: 'watermark-beyond-allocation' });
    expect(client.ready).toBe(false);
    expect(client.receive(update({ revision: 0, state: s }))).toEqual({ status: 'ignored' });
    expect(client.receive(update({ revision: 1, epoch: 9, state: s }))).toEqual({ status: 'ignored' });
  });

  test('receipt names a known request', () => {
    const { client, fire } = setup();
    fire(1);
    client.receipt(1);
    expect(codeOf(() => client.receipt(2))).toBe('unknown-request');
  });

  test('reconnect starts a new epoch and forgets identities', () => {
    const { client, fire, mana } = setup();
    fire(1);
    expect(codeOf(() => client.reconnect(1))).toBe('epoch-unchanged');
    client.reconnect(2);
    expect(client.epoch).toBe(2);
    expect(client.pending()).toEqual([]);
    expect(client.ready).toBe(false);
    expect(mana()).toBe(100);
    expect(codeOf(() => client.reconnect(1))).toBe('epoch-retired');
    fire(1); // Bases restart at 1
    expect(client.pending()).toEqual([1]);
  });

  test('time cannot move backwards', () => {
    const { client } = setup();
    expect(codeOf(() => client.step(-1, 0))).toBe('time-backwards');
    expect(codeOf(() => client.checkClock(-1))).toBe('time-backwards');
  });
});

// §8.8.5 and §13.8.5 as jbltx/ugas#202 states them.
describe('PredictionClient: cancellation and replay checks', () => {
  const cues = (group: ControllerGroup) => group.drainCues().map((c) => `${c.cue.cue}:${c.cue.type}`);

  test('cancel ends the predicted activation; cost and cooldown stay; a replay ends it again and emits no cue', () => {
    const { client, fire, update, gc, group, mana } = setup();
    const before = gc.captureState();
    fire(1, 'Guard');
    expect(cues(group)).toEqual(['GameplayCue.Cast:Execute', 'GameplayCue.Shield:Add']);
    client.cancel(1);
    // §8.6: the cleanup task ran (the shield went, with its cue), the owned tag went.
    expect(cues(group)).toEqual(['GameplayCue.Shield:Remove']);
    expect(gc.allTagCount('State.Guarding')).toBe(0);
    expect(gc.allTagCount('Cooldown.Guard')).toBe(1);
    expect(mana()).toBe(90);
    expect(client.journalBases()).toEqual([1]);
    client.receive(update({ revision: 1, state: before }));
    expect(client.events.slice(-2)).toEqual([{ type: 'replay', base: 1 }, { type: 'update', revision: 1 }]);
    expect(mana()).toBe(90);
    expect(gc.allTagCount('Cooldown.Guard')).toBe(1);
    expect(gc.allTagCount('State.Guarding')).toBe(0);
    expect(gc.captureState().abilities.active).toEqual([]);
    expect(cues(group)).toEqual([]);
  });

  test('a replay emits no cue the first prediction already emitted', () => {
    const { client, fire, update, gc, group } = setup();
    const before = gc.captureState();
    fire(1, 'Guard');
    expect(cues(group)).toHaveLength(2);
    client.step(10, 10);
    client.receive(update({ revision: 1, state: before }));
    expect(gc.allTagCount('State.Guarding')).toBe(1);
    expect(cues(group)).toEqual([]);
  });

  test('a cancelled attempt an installed state holds active is ended again; the record goes once the watermark passed and no state holds it', () => {
    const { client, fire, update, gc, group } = setup();
    fire(1, 'Guard');
    const held = gc.captureState();
    expect(held.abilities.active.map((a) => a.attemptId)).toEqual(['1:0']);
    client.cancel(1);
    group.drainCues();
    // Commit won: State holds the attempt active.
    client.receive(update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [true] }], state: held }));
    expect(gc.allTagCount('State.Guarding')).toBe(0);
    expect(gc.allTagCount('Cooldown.Guard')).toBe(1);
    expect(cues(group)).toEqual([]);
    client.receive(update({ revision: 2, resolvedThrough: 1, state: held }));
    expect(gc.allTagCount('State.Guarding')).toBe(0);
    // The authority ended it too: the record is retired, so a later state holding it is shown.
    const ended = gc.captureState();
    client.receive(update({ revision: 3, resolvedThrough: 1, state: ended }));
    client.receive(update({ revision: 4, resolvedThrough: 1, state: held }));
    expect(gc.allTagCount('State.Guarding')).toBe(1);
  });

  test('a record above the watermark is kept although the state does not hold the attempt', () => {
    const { client, fire, update, gc } = setup();
    const before = gc.captureState();
    fire(1, 'Guard');
    const held = gc.captureState();
    client.cancel(1);
    client.receive(update({ revision: 1, includedBases: [1], state: before }));
    client.receive(update({ revision: 2, includedBases: [1], state: held }));
    expect(gc.allTagCount('State.Guarding')).toBe(0);
  });

  test('a discarded speculation shows its baseline with the cancelled attempt ended', () => {
    const { client, fire, update, gc } = setup({ maxFrames: 2 });
    fire(1, 'Guard');
    const held = gc.captureState();
    client.receive(update({ revision: 1, includedBases: [1], state: held }));
    expect(gc.allTagCount('State.Guarding')).toBe(1);
    client.cancel(1);
    client.step(1, 1);
    client.step(1, 1);
    client.step(1, 1);
    expect(client.ready).toBe(false);
    expect(gc.allTagCount('State.Guarding')).toBe(0);
  });

  test('replay runs every activation check: a blocking state makes a request ineligible', () => {
    const { client, fire, update, gc, mana } = setup();
    const before = gc.captureState();
    fire(1, 'Guard');
    // The authority's state already has Guard on cooldown (another source): the replay is refused.
    const cooling = structuredClone(before);
    cooling.effects.push({ handle: cooling.nextEffectHandle, effect: 'CooldownGuard', state: 'active', level: 1, start: 0, ticks: 0, order: -1, modifiers: [] });
    cooling.nextEffectHandle++;
    client.receive(update({ revision: 1, state: cooling }));
    expect(client.events.slice(-2)).toEqual([{ type: 'ineligible', base: 1, sub: 0 }, { type: 'update', revision: 1 }]);
    expect(mana()).toBe(100);
    expect(client.journalBases()).toEqual([]);
  });

  test('a cancelled attempt replayed while the state holds it pending under its own ID is ended again', () => {
    const { client, fire, update, gc } = setup();
    const before = gc.captureState();
    gc.startAsyncActivation({ attemptId: '1:0', ability: 'Guard' });
    const pending = gc.captureState();
    gc.restoreState(before);
    fire(1, 'Guard');
    client.cancel(1);
    client.receive(update({ revision: 1, state: pending }));
    expect(client.events.slice(-2)).toEqual([{ type: 'replay', base: 1 }, { type: 'update', revision: 1 }]);
    expect(gc.allTagCount('State.Guarding')).toBe(0);
    expect(gc.allTagCount('Cooldown.Guard')).toBe(1);
    expect(gc.captureState().abilities.active).toEqual([]);
  });

  test('the attempt being replayed is no conflicting activation with itself, pending under its own ID', () => {
    for (const [id, replayed] of [['1:0', true], ['other', false]] as const) {
      const { client, fire, update, gc, mana } = setup();
      const before = gc.captureState();
      gc.startAsyncActivation({ attemptId: id, ability: 'Fire' });
      const pending = gc.captureState();
      gc.restoreState(before);
      fire(1);
      expect(mana()).toBe(90);
      client.receive(update({ revision: 1, state: pending }));
      expect(client.events.at(-2)).toEqual(replayed ? { type: 'replay', base: 1 } : { type: 'ineligible', base: 1, sub: 0 });
      expect(mana()).toBe(replayed ? 90 : 100);
    }
  });
});


// §13.8.5 and §12.4: after a quiet rollback and replay, the looping cues follow the net result per
// controller and cue tag.
describe('PredictionClient: looping cues follow the net result of a rollback', () => {
  const cues = (group: ControllerGroup) => group.drainCues().map((c) => `${c.cue.cue}:${c.cue.type}`);

  test('a correction that installs a looping effect the client did not have sends one Add with its context', () => {
    const { client, update, gc, enemy, group } = setup();
    const before = gc.captureState();
    gc.applyEffect('Aura', { source: enemy, level: 3 });
    const withAura = gc.captureState();
    gc.restoreState(before);
    group.drainCues();
    client.receive(update({ revision: 1, state: withAura }));
    expect(group.drainCues()).toEqual([
      { controller: gc, cue: { cue: 'GameplayCue.Aura', type: 'Add', effect: 'Aura', level: 3, at: gc.time, source: enemy } },
    ]);
  });

  test('a correction that removes a looping effect the client had sends one Remove with the context before', () => {
    const { client, update, gc, enemy, group } = setup();
    const before = gc.captureState();
    gc.applyEffect('Aura', { source: enemy, level: 2 });
    group.drainCues();
    client.receive(update({ revision: 1, state: before }));
    expect(group.drainCues()).toEqual([
      { controller: gc, cue: { cue: 'GameplayCue.Aura', type: 'Remove', effect: 'Aura', level: 2, at: gc.time, source: enemy } },
    ]);
  });

  test('a predicted looping effect the replay keeps sends nothing', () => {
    const { client, fire, update, gc, group } = setup();
    const before = gc.captureState();
    fire(1, 'AuraUp');
    expect(cues(group)).toEqual(['GameplayCue.Aura:Add']);
    client.step(16, 16);
    client.receive(update({ revision: 1, state: before }));
    expect(gc.loopingCues().get('GameplayCue.Aura')?.count).toBe(1);
    expect(cues(group)).toEqual([]);
  });

  test('a predicted looping effect whose request is rejected sends one Remove', () => {
    const { client, fire, update, gc, group } = setup();
    const before = gc.captureState();
    fire(1, 'AuraUp');
    group.drainCues();
    client.step(16, 16);
    client.receive(update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [false] }], checkpointFrame: 1, state: before }));
    expect(cues(group)).toEqual(['GameplayCue.Aura:Remove']);
  });

  test('a count that goes 2 → 1 or 1 → 2 sends nothing', () => {
    const { client, update, gc, group } = setup();
    gc.applyEffect('Aura');
    const one = gc.captureState();
    gc.applyEffect('Aura');
    const two = gc.captureState();
    group.drainCues();
    client.receive(update({ revision: 1, state: one }));
    expect(gc.loopingCues().get('GameplayCue.Aura')?.count).toBe(1);
    expect(cues(group)).toEqual([]);
    client.receive(update({ revision: 2, state: two }));
    expect(gc.loopingCues().get('GameplayCue.Aura')?.count).toBe(2);
    expect(cues(group)).toEqual([]);
  });

  test('the first cancel emits its cues once; a later quiet re-application of it emits nothing more', () => {
    const { client, fire, update, gc, group } = setup();
    const before = gc.captureState();
    fire(1, 'Guard');
    const held = gc.captureState();
    group.drainCues();
    client.cancel(1);
    expect(cues(group)).toEqual(['GameplayCue.Shield:Remove']);
    client.receive(update({ revision: 1, state: before }));
    expect(cues(group)).toEqual([]);
    // The installed state holds the shield and the attempt active: the record ends it again.
    client.receive(update({ revision: 2, state: held }));
    expect(gc.loopingCues().has('GameplayCue.Shield')).toBe(false);
    expect(cues(group)).toEqual([]);
  });

  test('a periodic effect ticking during replayed frames sends no Execute', () => {
    const { client, fire, update, gc, group } = setup();
    const before = gc.captureState();
    fire(1, 'TickUp');
    client.step(16, 25);
    expect(cues(group)).toEqual(['GameplayCue.Tick:Add', 'GameplayCue.Tick:Execute', 'GameplayCue.Tick:Execute']);
    client.receive(update({ revision: 1, state: before }));
    expect(gc.executions('Tick')).toBeGreaterThan(0);
    expect(cues(group)).toEqual([]);
  });

  test('a discard (expiry, reconnect) sends Remove for a predicted looping effect it drops', () => {
    const expiry = setup({ maxMillis: 100 });
    expiry.fire(1, 'AuraUp');
    expiry.group.drainCues();
    expiry.client.checkClock(100);
    expect(cues(expiry.group)).toEqual(['GameplayCue.Aura:Remove']);

    const again = setup();
    again.fire(1, 'AuraUp');
    again.group.drainCues();
    again.client.reconnect(2);
    expect(cues(again.group)).toEqual(['GameplayCue.Aura:Remove']);
  });
});

describe('PredictionClient: grants made and removed by effects (§9.8, §13.7, §13.8)', () => {
  const grantEffects: Record<string, unknown> = {
    ...effects,
    Kit: { name: 'Kit', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Held' }] },
  };
  const grantAbilities: Record<string, unknown> = {
    ...abilities,
    // Its cleanup task removes Aura when it is cancelled (§8.6).
    Held: { name: 'Held', tasks: [wait, { type: 'RemoveEffectFromOwner', params: { effectClass: 'Aura' } }] },
    Arm: { name: 'Arm', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Kit' } }, wait] },
    Disarm: { name: 'Disarm', tasks: [{ type: 'RemoveEffectFromOwner', params: { effectClass: 'Kit' } }, wait] },
  };
  function grantSetup() {
    const group = new ControllerGroup({ monotonicClock: 'host' });
    const gc = new GameplayController({
      group, attributes: [{ name: 'Mana', baseValue: 100 }],
      resolveEffect: (n) => grantEffects[n], resolveAbility: (n) => grantAbilities[n],
    });
    for (const a of ['Fire', 'Arm', 'Disarm']) gc.grantAbility(a);
    const client = new PredictionClient(gc, { epoch: 1, owner: 'p', resolveTarget: () => gc });
    const send = (base: number, ability: string, grant?: number) =>
      client.submit({ base, seed: '42', nodes: [{ sub: 0, parent: null, ability, ...(grant !== undefined && { grant }) }] });
    const update = (u: Partial<PredictionUpdate> & { revision: number; state: ControllerCheckpoint }): PredictionUpdate => ({
      epoch: 1, owner: 'p', checkpointFrame: 0, resolvedThrough: 0, outcomes: [], includedBases: [], completeHistory: true, ...u,
    });
    const held = () => gc.grantedAbilities().filter((g) => g.ability === 'Held');
    // Ability events go to the group's observer only.
    const abilityEvents: string[] = [];
    group.observer = { created: () => {}, effect: () => {}, ability: (_, e) => { abilityEvents.push(`${e.event} ${e.ability}`); } };
    return { group, gc, client, send, update, held, abilityEvents };
  }

  test('a predicted application makes no grant; the State the authority installs carries it', () => {
    const { gc, client, send, update, held } = grantSetup();
    const before = gc.captureState();
    send(1, 'Arm');
    expect(gc.activeEffects().map((e) => e.effect)).toContain('Kit');
    expect(held()).toEqual([]);
    // The authority ran Arm: its State holds Kit with its grant.
    gc.restoreState(before);
    gc.tryActivateAbilityByName('Arm');
    const authoritative = gc.captureState();
    gc.restoreState(before);
    client.step(16, 16);
    client.receive(update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [true] }], checkpointFrame: 1, state: authoritative }));
    expect(held().length).toBe(1);
    expect(held()[0]!.sourceEffect?.effect).toBe('Kit');
  });

  test('a predicted removal removes the grants and cancels their attempts; a rollback gives them back', () => {
    const { gc, group, client, send, update, held, abilityEvents } = grantSetup();
    gc.applyEffect('Aura');
    gc.applyEffect('Kit');
    const [grant] = held();
    expect(gc.tryActivateAbility(grant!.handle).activated).toBe(true);
    const before = gc.captureState();
    group.drainCues();
    const mark = abilityEvents.length;
    send(1, 'Disarm');
    expect(held()).toEqual([]);
    expect(abilityEvents.slice(mark).filter((e) => e.startsWith('cancelled'))).toEqual(['cancelled Held']);
    expect(gc.isAbilityActive(grant!.handle)).toBe(false);
    // The cancelled attempt ran its cleanup task inside the speculation.
    expect(gc.activeEffects().map((e) => e.effect)).not.toContain('Aura');
    client.step(16, 16);
    client.receive(update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [false] }], checkpointFrame: 1, state: before }));
    expect(held().map((g) => g.handle)).toEqual([grant!.handle]);
    expect(gc.isAbilityActive(grant!.handle)).toBe(true);
    expect(gc.activeEffects().map((e) => e.effect)).toContain('Aura');
  });

  test('an installed State that drops a grant removes it and its attempt with no cancellation, cleanup task or cue; a replay of it fails Granted', () => {
    const { gc, group, client, send, update, held, abilityEvents } = grantSetup();
    gc.applyEffect('Aura');
    const withoutKit = gc.captureState();
    gc.applyEffect('Kit');
    const [grant] = held();
    send(1, 'Held', grant!.handle);
    expect(gc.isAbilityActive(grant!.handle)).toBe(true);
    const events = abilityEvents.length;
    group.drainCues();
    client.receive(update({ revision: 1, state: withoutKit }));
    expect(held()).toEqual([]);
    expect(gc.captureState().abilities.active).toEqual([]);
    // Nothing was cancelled and no cleanup ran: Aura stays, and no cue was sent.
    expect(abilityEvents.slice(events).filter((e) => e.startsWith('cancelled') || e.startsWith('ended'))).toEqual([]);
    expect(gc.activeEffects().map((e) => e.effect)).toContain('Aura');
    expect(group.drainCues()).toEqual([]);
    // The replayed request names a grant the State does not hold: the Granted check fails.
    expect(client.events.slice(-2)).toEqual([{ type: 'ineligible', base: 1, sub: 0 }, { type: 'update', revision: 1 }]);
  });

  test('by name, a predicted node attempts the grants in grant order and the request names the one that activated (§8.8.1)', () => {
    const { gc, client, send, update } = grantSetup();
    gc.applyEffect('Kit');
    gc.grantAbility('Held');
    const [first, second] = gc.grantedAbilities().filter((g) => g.ability === 'Held');
    const before = gc.captureState();
    gc.tryActivateAbility(first!.handle);
    send(1, 'Held');
    expect(gc.isAbilityActive(second!.handle)).toBe(true);
    expect(client.request(1)!.nodes[0]!.grant).toBe(second!.handle);
    // A retransmission by name is the same request.
    send(1, 'Held');
    // The replay names the second grant, even where the first would now activate.
    client.receive(update({ revision: 1, state: before }));
    expect([gc.isAbilityActive(first!.handle), gc.isAbilityActive(second!.handle)]).toEqual([false, true]);
  });

  test('by name and not predicted, the request names the first grant; with none, no request is made', () => {
    const { gc, client, update } = grantSetup();
    gc.applyEffect('Kit');
    const before = gc.captureState();
    expect(client.submit({ base: 1, nodes: [{ sub: 0, parent: null, ability: 'Held' }] })).toBeUndefined();
    const [held] = gc.grantedAbilities().filter((g) => g.ability === 'Held');
    expect(client.request(1)!.nodes[0]!.grant).toBe(held!.handle);
    // No grant of the ability: Granted fails locally, no Base is allocated, nothing is sent.
    const sends = client.events.filter((e) => e.type === 'send').length;
    expect(client.submit({ base: 2, nodes: [{ sub: 0, parent: null, ability: 'Nothing' }] })).toEqual({ failed: 'Granted', sub: 0 });
    expect(client.request(2)).toBeUndefined();
    expect(client.events.filter((e) => e.type === 'send').length).toBe(sends);
    // A dependent with no grant, and its child, are no nodes; the root and the sibling go.
    const nodes = [{ sub: 0, parent: null, ability: 'Held' }, { sub: 1, parent: 0, ability: 'Nothing' }, { sub: 2, parent: 1, ability: 'Held' }, { sub: 3, parent: 0, ability: 'Fire' }];
    expect(client.submit({ base: 2, nodes })).toEqual({ failed: 'Granted', dropped: [1, 2] });
    expect(client.request(2)!.nodes.map((n) => [n.sub, n.parent, n.grant])).toEqual([[0, null, held!.handle], [3, 0, gc.grantedAbilities().find((g) => g.ability === 'Fire')!.handle]]);
    // A retransmission of the declared request is the same request.
    expect(client.submit({ base: 2, nodes })).toBeUndefined();
    expect(client.pending()).toEqual([1, 2]);
    client.receive(update({ revision: 1, state: before }));
    expect(client.events.filter((e) => e.type === 'authority')).toEqual([{ type: 'authority', base: 1 }, { type: 'authority', base: 2 }]);
  });

  test('by name and not predicted, the request names the first grant whose checks pass on the client state, changing nothing', () => {
    const { gc, group, client, abilityEvents } = grantSetup();
    gc.applyEffect('Kit');
    gc.grantAbility('Held');
    const [first, second] = gc.grantedAbilities().filter((g) => g.ability === 'Held');
    gc.tryActivateAbility(first!.handle); // busy: ConflictingActivation
    const before = JSON.stringify(gc.captureState());
    const events = [gc.events.length, abilityEvents.length];
    group.drainCues();
    client.submit({ base: 1, nodes: [{ sub: 0, parent: null, ability: 'Held' }] });
    expect(client.request(1)!.nodes[0]!.grant).toBe(second!.handle);
    expect(JSON.stringify(gc.captureState())).toBe(before);
    expect([gc.events.length, abilityEvents.length]).toEqual(events);
    expect(group.drainCues()).toEqual([]);
  });

  test('a grant removed earlier in the prediction: by handle the dependent is a node, ineligible; by name it is no node', () => {
    const { gc, client } = grantSetup();
    gc.applyEffect('Kit');
    const [held] = gc.grantedAbilities().filter((g) => g.ability === 'Held');
    // Disarm (the root) removes Kit, and with it the Held grant, before the dependents run.
    const r = client.submit({ base: 1, seed: '42', nodes: [
      { sub: 0, parent: null, ability: 'Disarm' },
      { sub: 1, parent: 0, ability: 'Held', grant: held!.handle }, { sub: 2, parent: 1, ability: 'Fire' },
      { sub: 3, parent: 0, ability: 'Held' }, { sub: 4, parent: 3, ability: 'Fire' },
    ] });
    expect(r).toEqual({ failed: 'Granted', dropped: [3, 4] });
    expect(client.events.filter((e) => e.type === 'ineligible')).toEqual([{ type: 'ineligible', base: 1, sub: 1 }, { type: 'ineligible', base: 1, sub: 2 }]);
    expect(client.request(1)!.nodes.map((n) => [n.sub, n.grant === held!.handle])).toEqual([[0, false], [1, true], [2, false]]);
    expect(client.journalBases()).toEqual([1]);
  });

  test('a request names a grant by its handle (§8.8.1)', () => {
    const { gc, client, send } = grantSetup();
    gc.applyEffect('Kit');
    gc.grantAbility('Held');
    const [first, second] = gc.grantedAbilities().filter((g) => g.ability === 'Held');
    send(1, 'Held', second!.handle);
    expect(gc.isAbilityActive(second!.handle)).toBe(true);
    expect(gc.isAbilityActive(first!.handle)).toBe(false);
    // A handle that is not a grant of the named ability makes the node ineligible.
    send(2, 'Fire', first!.handle);
    expect(client.events.filter((e) => e.type === 'ineligible')).toEqual([{ type: 'ineligible', base: 2, sub: 0 }]);
  });
});

test('a predicted dependent with no grant adds no node and no event; the root goes and its outcome is by position', () => {
  const group = new ControllerGroup({ monotonicClock: 'host' });
  const gc = new GameplayController({ group, attributes: [{ name: 'Mana', baseValue: 100 }], resolveEffect: (n) => effects[n], resolveAbility: (n) => abilities[n] });
  gc.grantAbility('Fire');
  gc.grantAbility('Bolt');
  const client = new PredictionClient(gc, { epoch: 1, owner: 'p' });
  const before = gc.captureState();
  expect(client.submit({ base: 1, seed: '42', nodes: [{ sub: 0, parent: null, ability: 'Fire' }, { sub: 1, parent: 0, ability: 'Nothing' }, { sub: 2, parent: 0, ability: 'Bolt' }] }))
    .toEqual({ failed: 'Granted', dropped: [1] });
  expect(client.events).toEqual([{ type: 'predict', base: 1 }, { type: 'send', base: 1 }]);
  expect(client.request(1)!.nodes.map((n) => n.sub)).toEqual([0, 2]);
  expect(JSON.stringify(client.request(1))).not.toMatch(/"grant":0/);
  expect(client.journalBases()).toEqual([1]);
  client.step(16, 16);
  expect(client.receive({ epoch: 1, owner: 'p', revision: 1, checkpointFrame: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [true, true] }], includedBases: [], completeHistory: true, state: before }))
    .toEqual({ status: 'applied' });
});

// §9.5 rule 4, §13.4: a non-predictable calculation the check before the speculative commit does not
// find. The speculation is unwound and the request goes on unpredicted, as if the check had found it.
describe('PredictionClient: a non-predictable calculation found late (§9.5 rule 4)', () => {
  const lateEffects: Record<string, unknown> = {
    ...effects,
    Secret: { name: 'Secret', durationPolicy: 'Instant', executions: [{ calculatorClass: 'Secret' }] },
  };
  // Not resolvable by name: granted from its definition, so the check cannot read it.
  const hidden = normalizeAbility({
    name: 'Hidden', cost: 'CostCast',
    tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Shield' } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Secret' } }, wait],
  });
  // Its non-predictable effect comes after a wait: found in a step.
  const delayed = normalizeAbility({
    name: 'Delayed', tasks: [{ type: 'WaitDelay', params: { duration: 1 } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Secret' } }, wait],
  });
  // Waits for Hold's owned tag to go: found when Hold is cancelled.
  const watcher = normalizeAbility({
    name: 'Watcher', tasks: [{ type: 'WaitTagRemoved', params: { tag: 'State.Holding' } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Secret' } }, wait],
  });
  const lateAbilities: Record<string, unknown> = { ...abilities, Hold: { name: 'Hold', activationOwnedTags: ['State.Holding'], tasks: [wait] } };
  const secret = { predictable: false, execute: (_s: unknown, _t: unknown, c: { rng: { nextInt(a: number, b: number): number } }) => [{ attribute: 'Mana', operation: 'Add', magnitude: -c.rng.nextInt(1, 7) }] };

  function world(options: Partial<PredictionOptions> = {}, late?: { onReplay: boolean }) {
    const group = new ControllerGroup({ monotonicClock: 'host', calculations: { Secret: secret as never } });
    const gc = new GameplayController({
      group, seed: '7', attributes: [{ name: 'Mana', baseValue: 100 }],
      resolveEffect: (n) => lateEffects[n], resolveAbility: (n) => lateAbilities[n],
    });
    gc.grantAbility('Fire');
    gc.grantAbility(hidden);
    gc.grantAbility('Hold');
    gc.grantAbility(delayed);
    gc.grantAbility(watcher);
    // A host application during the node's activation, on a replay only: the check never sees it.
    const onApply = late ? (n: { replay: boolean }) => { if (n.replay && late.onReplay) gc.applyEffect('Secret'); } : undefined;
    const client = new PredictionClient(gc, { epoch: 1, owner: 'p', ...(onApply && { onApply }), ...options });
    return { group, gc, client };
  }
  // The client that sends the request unpredicted from the start: no prediction allowed this frame.
  const unpredicted = () => world({ maxActions: 0 });
  const seen = (w: ReturnType<typeof world>) => ({
    state: JSON.stringify(w.gc.captureState()), stream: w.gc.controllerStreamState(), cues: w.group.drainCues().map(({ cue: c }) => `${c.type} ${c.cue} ${c.at}`),
    // The reference never predicted: its events start `authority` where this one's start `predict, unwind`.
    // From the first `send` on, the logs are compared exactly.
    events: w.client.events.slice(w.client.events.findIndex((e) => e.type === 'send')), request: w.client.request(1), journal: w.client.journalBases(), overlays: w.client.overlays(), rng: w.client.stream(1, 0),
  });
  // The authority's result: the activation run on its own state.
  function authority(nodes: string[]) {
    const { gc } = world();
    for (const a of nodes) gc.tryActivateAbility(gc.grantedAbilities().find((g) => g.ability === a)!.handle);
    return gc.captureState();
  }
  const update = (u: Partial<PredictionUpdate> & { revision: number; state: ControllerCheckpoint }): PredictionUpdate => ({
    epoch: 1, owner: 'p', checkpointFrame: 0, resolvedThrough: 0, outcomes: [], includedBases: [], completeHistory: true, ...u,
  });

  test('applied by an ability the check cannot read: no throw, unwound, sent unpredicted, then the authority applies', () => {
    const a = world();
    const b = unpredicted();
    const req = { base: 1, seed: '42', nodes: [{ sub: 0, parent: null, ability: 'Hidden' }] };
    expect(a.client.submit(structuredClone(req))).toBeUndefined();
    b.client.submit(structuredClone(req));
    expect(a.client.events).toEqual([{ type: 'predict', base: 1 }, { type: 'unwind', base: 1 }, { type: 'send', base: 1 }]);
    expect(a.gc.currentValue('Mana')).toBe(100);
    expect(seen(a)).toEqual(seen(b));
    const state = authority(['Hidden']);
    for (const w of [a, b]) {
      w.client.step(16, 16);
      expect(w.client.receive(update({ revision: 1, checkpointFrame: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [true] }], state }))).toEqual({ status: 'applied' });
    }
    expect(a.gc.currentValue('Mana')).toBeLessThan(90);
    expect(seen(a)).toEqual(seen(b));
    // The next request is predicted as usual: the frame's action count was given back (one action a frame).
    const c = world({ maxActions: 1 });
    c.client.submit({ base: 1, seed: '42', nodes: [{ sub: 0, parent: null, ability: 'Hidden' }] });
    c.client.submit({ base: 2, seed: '43', nodes: [{ sub: 0, parent: null, ability: 'Fire' }] });
    expect(c.client.events.at(-2)).toEqual({ type: 'predict', base: 2 });
  });

  test('found in a dependent node: the whole request, root included, is unwound and sent unpredicted', () => {
    const a = world();
    const b = world({ maxActions: 0 });
    const req = { base: 1, seed: '42', nodes: [{ sub: 0, parent: null, ability: 'Fire' }, { sub: 1, parent: 0, ability: 'Hidden' }] };
    expect(() => a.client.submit(structuredClone(req))).not.toThrow();
    b.client.submit(structuredClone(req));
    expect(a.client.events).toEqual([{ type: 'predict', base: 1 }, { type: 'unwind', base: 1 }, { type: 'send', base: 1 }]);
    expect(a.gc.currentValue('Mana')).toBe(100);
    expect(a.client.stream(1, 1)).toBeUndefined();
    expect(seen(a)).toEqual(seen(b));
    const state = authority(['Fire', 'Hidden']);
    for (const w of [a, b])
      expect(w.client.receive(update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [true, true] }], state }))).toEqual({ status: 'applied' });
    expect(seen(a)).toEqual(seen(b));
    expect(a.gc.currentValue('Mana')).toBeLessThan(80);
  });

  test('found on a replay: the replay of the request is unwound, it leaves the journal, nothing is sent again', () => {
    const late = { onReplay: false };
    const a = world({}, late);
    const before = a.gc.captureState();
    a.client.submit({ base: 1, seed: '42', nodes: [{ sub: 0, parent: null, ability: 'Fire' }] });
    expect(a.client.events).toEqual([{ type: 'predict', base: 1 }, { type: 'send', base: 1 }]);
    a.client.step(16, 16);
    late.onReplay = true;
    expect(a.client.receive(update({ revision: 1, state: before }))).toEqual({ status: 'applied' });
    // As a client that never predicted it: the checkpoint and the replayed step only.
    expect(a.client.journalBases()).toEqual([]);
    expect(a.client.events.filter((e) => e.type === 'send')).toEqual([{ type: 'send', base: 1 }]);
    expect(a.client.events.slice(-2)).toEqual([{ type: 'replay-step', frame: 1 }, { type: 'update', revision: 1 }]);
    expect(a.client.stream(1, 0)).toBeUndefined();
    const b = unpredicted();
    b.client.submit({ base: 1, seed: '42', nodes: [{ sub: 0, parent: null, ability: 'Fire' }] });
    b.client.step(16, 16);
    b.client.receive(update({ revision: 1, state: before }));
    const cues = (w: ReturnType<typeof world>) => w.group.drainCues().map(({ cue: c }) => `${c.type} ${c.cue} ${c.at}`);
    expect(cues(a)).toEqual(cues(b));
    // The ordering keys the first prediction took (it stood until the update) stay taken: only the
    // keys differ, not the order.
    const keyless = (w: ReturnType<typeof world>) => JSON.stringify(w.gc.captureState()).replace(/"(order|began)":\d+/g, '"$1":0');
    expect(keyless(a)).toBe(keyless(b));
    expect(a.gc.controllerStreamState()).toEqual(b.gc.controllerStreamState());
    // The authoritative result then applies normally.
    const state = authority(['Fire']);
    for (const w of [a, b]) w.client.receive(update({ revision: 2, checkpointFrame: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [true] }], state }));
    expect(a.gc.currentValue('Mana')).toBe(90);
    expect(keyless(a)).toBe(keyless(b));
  });

  const keyless = (w: ReturnType<typeof world>) => JSON.stringify(w.gc.captureState()).replace(/"(order|began)":\d+/g, '"$1":0');
  const node = (base: number, ability: string, seed: string | null) => ({ base, ...(seed !== null && { seed }), nodes: [{ sub: 0, parent: null, ability }] });

  test('found in a step: that request leaves the journal and the speculation is rebuilt; the other stays predicted', () => {
    const a = world();
    const b = world();
    a.client.submit(node(1, 'Fire', '42'));
    a.client.submit(node(2, 'Delayed', '43'));
    // The reference sends Delayed unpredicted from the start.
    b.client.submit(node(1, 'Fire', '42'));
    b.client.submit(node(2, 'Delayed', null));
    expect(a.client.journalBases()).toEqual([1, 2]);
    for (let i = 0; i < 3; i++) for (const w of [a, b]) expect(() => w.client.step(16, 0.5)).not.toThrow();
    expect(a.client.journalBases()).toEqual([1]);
    expect(b.client.journalBases()).toEqual([1]);
    expect(a.gc.currentValue('Mana')).toBe(90);
    expect(keyless(a)).toBe(keyless(b));
    expect(a.gc.controllerStreamState()).toEqual(b.gc.controllerStreamState());
    expect(a.client.stream(1, 0)!.save()).toEqual(b.client.stream(1, 0)!.save());
    expect(a.client.stream(2, 0)).toBeUndefined();
    expect(a.client.overlays()).toEqual(b.client.overlays());
    expect(a.client.events.filter((e) => e.type === 'send')).toEqual([{ type: 'send', base: 1 }, { type: 'send', base: 2 }]);
    // The authoritative result then applies normally.
    const { gc: auth } = world();
    for (const ab of ['Fire', 'Delayed']) auth.tryActivateAbility(auth.grantedAbilities().find((g) => g.ability === ab)!.handle);
    auth.advance(1.5);
    const state = auth.captureState();
    for (const w of [a, b]) expect(w.client.receive(update({ revision: 1, checkpointFrame: 3, resolvedThrough: 2, outcomes: [{ base: 1, accepted: [true] }, { base: 2, accepted: [true] }], state }))).toEqual({ status: 'applied' });
    expect(a.gc.currentValue('Mana')).toBeLessThan(90);
    expect(keyless(a)).toBe(keyless(b));
  });

  test('found in a cancel: the request whose task it set off leaves the journal; the others stay predicted', () => {
    const a = world();
    const b = world();
    for (const [w, seed] of [[a, '43'], [b, null]] as const) {
      w.client.submit(node(1, 'Hold', '42'));
      w.client.submit(node(2, 'Watcher', seed));
      w.client.submit(node(3, 'Fire', '44'));
      w.client.step(16, 0.5);
    }
    expect(a.client.journalBases()).toEqual([1, 2, 3]);
    for (const w of [a, b]) expect(() => w.client.cancel(1)).not.toThrow();
    expect(a.client.journalBases()).toEqual([1, 3]);
    expect(b.client.journalBases()).toEqual([1, 3]);
    expect(a.gc.currentValue('Mana')).toBe(90);
    expect(a.gc.allTagCount('State.Holding')).toBe(0);
    expect(keyless(a)).toBe(keyless(b));
    expect(a.gc.controllerStreamState()).toEqual(b.gc.controllerStreamState());
    expect(a.client.stream(3, 0)!.save()).toEqual(b.client.stream(3, 0)!.save());
    expect(a.client.events.at(-1)).toEqual({ type: 'cancel', base: 1 });
    for (const w of [a, b]) w.client.step(16, 0.5);
    expect(keyless(a)).toBe(keyless(b));
  });

  test('applied by an attempt no request predicted (one the authority started) in a step: the attempt stops (§13.4 rule 5)', () => {
    const a = world();
    a.gc.tryActivateAbility(a.gc.grantedAbilities().find((g) => g.ability === 'Delayed')!.handle);
    a.client.submit(node(1, 'Fire', '42'));
    for (let i = 0; i < 3; i++) expect(() => a.client.step(16, 0.5)).not.toThrow();
    expect(a.client.journalBases()).toEqual([1]);
    expect(a.gc.currentValue('Mana')).toBe(90);
    expect(a.gc.captureState().abilities.active.find((x) => x.attemptId === undefined)).toMatchObject({ cursor: 1 });
  });
});


describe('PredictionClient: the updates §13.8.6 refuses or ignores', () => {
  test('a replayed instance ranks after every instance the client then holds, not at its first place (§13.8.5)', () => {
    const { gc, enemy, client, fire, update } = setup();
    const before = gc.captureState();
    const order = (c: GameplayController, name: string) =>
      c.captureState().effects.find((e) => (typeof e.effect === 'string' ? e.effect : e.effect.name) === name)!.order;
    fire(1, 'AuraUp');
    enemy.applyEffect(normalizeEffect({ name: 'Mark', durationPolicy: 'Infinite' }));
    expect(order(gc, 'Aura')).toBeLessThan(order(enemy, 'Mark'));
    expect(client.receive(update({ revision: 1, state: before })).status).toBe('applied');
    expect(client.journalBases()).toEqual([1]);
    expect(order(gc, 'Aura')).toBeGreaterThan(order(enemy, 'Mark'));
  });

  test('a checkpoint frame the client has not reached is a resync; its own frame is accepted', () => {
    const { gc, client, fire, update, mana } = setup();
    const before = gc.captureState();
    fire(1);
    client.step(16, 16);
    expect(client.frame).toBe(1);
    expect(client.receive(update({ revision: 1, state: before, checkpointFrame: 1 }))).toEqual({ status: 'applied' });
    expect(mana()).toBe(90);
    expect(client.receive(update({ revision: 2, state: before, checkpointFrame: 2 }))).toEqual({ status: 'resync', reason: 'checkpoint-beyond-frame' });
    expect([client.revision, client.ready, client.pending()]).toEqual([1, false, [1]]);
  });

  test('an included Base never allocated is an unknown request; one at or below the watermark is ignored', () => {
    const { gc, client, fire, update } = setup();
    const before = gc.captureState();
    fire(1);
    for (const bad of [2, 0])
      expect(client.receive(update({ revision: 1, state: before, includedBases: [bad] }))).toEqual({ status: 'resync', reason: 'unknown-request' });
    expect(client.revision).toBe(0);
    expect(client.receive(update({ revision: 1, state: before, outcomes: [{ base: 1, accepted: [false] }], resolvedThrough: 1 })).status).toBe('applied');
    fire(2);
    expect(client.receive(update({ revision: 2, state: before, resolvedThrough: 1, includedBases: [1] })).status).toBe('applied');
    expect(client.journalBases()).toEqual([2]);
  });

  test('an outcome repeated below the watermark is ignored whatever its result; above it, a change is a resync', () => {
    const { gc, client, fire, update } = setup();
    const before = gc.captureState();
    fire(1);
    fire(2);
    expect(client.receive(update({ revision: 1, state: before, outcomes: [{ base: 1, accepted: [true] }], resolvedThrough: 1 })).status).toBe('applied');
    expect(client.receive(update({ revision: 2, state: before, outcomes: [{ base: 1, accepted: [false] }, { base: 2, accepted: [false] }], resolvedThrough: 1 })).status).toBe('applied');
    expect(client.receive(update({ revision: 3, state: before, outcomes: [{ base: 2, accepted: [true] }], resolvedThrough: 1 }))).toEqual({ status: 'resync', reason: 'outcome-changed' });
  });
});
