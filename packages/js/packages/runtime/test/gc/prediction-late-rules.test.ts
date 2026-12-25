// §13.4 rules 4 and 5, §9.5 rule 4, §13.8.6: where a late non-predictable find is made, what counts
// as one, and what a predicting client runs of an instance State gives it.
import { describe, expect, test } from 'vitest';
import { errorCode } from '../../src/errors.ts';
import { ControllerGroup, GameplayController } from '../../src/gc/controller.ts';
import { PredictionClient, type PredictionUpdate } from '../../src/gc/prediction.ts';
import type { ControllerCheckpoint } from '../../src/gc/checkpoint.ts';
import { normalizeAbility } from '../../src/gc/abilities.ts';

const wait = { type: 'WaitGameplayEvent', params: { eventTag: 'Event.Never' } };
const effects: Record<string, unknown> = {
  Cost10: { name: 'Cost10', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -10 }] },
  Secret: { name: 'Secret', durationPolicy: 'Instant', executions: [{ calculatorClass: 'Secret' }] },
  SecretAO: { name: 'SecretAO', durationPolicy: 'Instant', effectTags: ['Gameplay.Effect.AuthoritativeOnly'], executions: [{ calculatorClass: 'Secret' }] },
  SecretBlocked: { name: 'SecretBlocked', durationPolicy: 'Instant', ApplicationRequirements: { requireTags: ['State.Never'] }, executions: [{ calculatorClass: 'Secret' }] },
  SecretTick: { name: 'SecretTick', durationPolicy: 'Infinite', period: { period: 1, executeOnApplication: false }, executions: [{ calculatorClass: 'Secret' }] },
  Pulse: { name: 'Pulse', durationPolicy: 'Infinite', period: { period: 1, executeOnApplication: false }, gameplayCues: ['GameplayCue.Pulse'] },
  Mark: { name: 'Mark', durationPolicy: 'Infinite', grantedTags: ['State.Marked'], gameplayCues: ['GameplayCue.Mark'] },
};
const abilities: Record<string, unknown> = {
  Fire: { name: 'Fire', cost: 'Cost10', tasks: [wait] },
  Hold: { name: 'Hold', activationOwnedTags: ['State.Holding'], tasks: [wait] },
};
// Granted from their definitions, so the check before commit cannot read them.
const task = (effect: string) => ({ type: 'ApplyEffectToOwner', params: { effectClass: effect } });
const delayed = normalizeAbility({ name: 'Delayed', tasks: [task('Mark'), { type: 'WaitDelay', params: { duration: 1 } }, task('Secret'), task('Mark'), wait] });
const watcher = normalizeAbility({ name: 'Watcher', tasks: [{ type: 'WaitTagRemoved', params: { tag: 'State.Holding' } }, task('Secret'), wait] });
const quiet = normalizeAbility({ name: 'Quiet', tasks: [task('SecretAO'), task('Mark'), wait] });
const blocked = normalizeAbility({ name: 'Blocked', tasks: [task('SecretBlocked'), wait] });

let calls = 0;
const secret = { predictable: false, execute: (_s: unknown, _t: unknown, c: { rng: { nextInt(a: number, b: number): number } }) => { calls++; return [{ attribute: 'Mana', operation: 'Add', magnitude: -c.rng.nextInt(1, 7) }]; } };

function world(pre?: (gc: GameplayController) => void) {
  const group = new ControllerGroup({ monotonicClock: 'host', calculations: { Secret: secret as never } });
  const gc = new GameplayController({
    group, seed: '7', attributes: [{ name: 'Mana', baseValue: 100 }],
    resolveEffect: (n) => effects[n], resolveAbility: (n) => abilities[n],
  });
  for (const a of ['Fire', 'Hold']) gc.grantAbility(a);
  for (const a of [delayed, watcher, quiet, blocked]) gc.grantAbility(a);
  pre?.(gc);
  const client = new PredictionClient(gc, { epoch: 1, owner: 'p' });
  return { group, gc, client };
}
const handle = (gc: GameplayController, ability: string) => gc.grantedAbilities().find((g) => g.ability === ability)!.handle;
const node = (base: number, ability: string, seed = '42') => ({ base, seed, nodes: [{ sub: 0, parent: null, ability }] });
const update = (u: Partial<PredictionUpdate> & { revision: number; state: ControllerCheckpoint }): PredictionUpdate => ({
  epoch: 1, owner: 'p', checkpointFrame: 0, resolvedThrough: 0, outcomes: [], includedBases: [], completeHistory: true, ...u,
});
const running = (gc: GameplayController) => gc.captureState().abilities.active.map((a) => ({ cursor: a.cursor, waits: !!a.wait, id: a.attemptId ?? null }));
const types = (c: PredictionClient) => c.events.map((e) => ('base' in e ? `${e.type}:${e.base}` : e.type));

describe('a late find at the first prediction (§13.4 rule 4)', () => {
  test('reported as what happened: predict (once the controller changed), then unwind, then the unpredicted send', () => {
    const w = world((gc) => gc.grantAbility(normalizeAbility({ name: 'Now', cost: 'Cost10', tasks: [task('Secret'), wait] })));
    const before = w.gc.captureState();
    w.client.submit(node(1, 'Now'));
    expect(types(w.client)).toEqual(['predict:1', 'unwind:1', 'send:1']);
    expect(w.client.journalBases()).toEqual([]);
    expect(w.gc.captureState()).toEqual(before);
    // Nothing logged before the find: unwind alone, as for a data error.
    const v = world((gc) => gc.grantAbility(normalizeAbility({ name: 'Bare', tasks: [task('Secret'), wait] })));
    v.client.submit(node(1, 'Bare'));
    expect(types(v.client)).toEqual(['unwind:1', 'send:1']);
  });
});

describe('what counts as a find (§9.5 rule 4)', () => {
  test('an AuthoritativeOnly effect is refused, its seed is drawn, and it is no find', () => {
    const { gc, client } = world();
    calls = 0;
    client.submit(node(1, 'Quiet'));
    expect(types(client)).toEqual(['predict:1', 'send:1']);
    expect(client.journalBases()).toEqual([1]);
    expect(gc.allTagCount('State.Marked')).toBe(1);
    expect(calls).toBe(0);
    // The seed was drawn from the activation stream before the refusal.
    expect(client.stream(1, 0)!.save().draws).toBeGreaterThan(0);
  });

  test('an application that fails its §9.1 tests still counts', () => {
    const { gc, client } = world();
    const before = gc.captureState();
    client.submit(node(1, 'Blocked'));
    expect(types(client)).toEqual(['unwind:1', 'send:1']);
    expect(gc.captureState()).toEqual(before);
  });

  test('the check before commit does not count an AuthoritativeOnly effect as a dependency', () => {
    const w = world();
    abilities.ByName = { name: 'ByName', tasks: [task('SecretAO'), wait] };
    abilities.ByNameLate = { name: 'ByNameLate', tasks: [task('Secret'), wait] };
    w.gc.grantAbility('ByName');
    w.gc.grantAbility('ByNameLate');
    w.client.submit(node(1, 'ByName'));
    w.client.submit(node(2, 'ByNameLate', '43'));
    expect(types(w.client)).toEqual(['predict:1', 'send:1', 'authority:2', 'send:2']);
  });
});

describe('an instance State gives the client (§13.8.6)', () => {
  test('a predicting client runs none of its calculations and draws nothing; the authority runs them', () => {
    const auth = world();
    auth.gc.applyEffect('SecretTick');
    const state = auth.gc.captureState();
    expect(state.effects.some((e) => e.stream)).toBe(true);
    calls = 0;
    auth.gc.advance(1);
    expect(calls).toBe(1);
    expect(auth.gc.currentValue('Mana')).toBeLessThan(100);

    const { gc, client } = world();
    client.receive(update({ revision: 1, state }));
    calls = 0;
    client.step(16, 2.5);
    expect(calls).toBe(0);
    expect(gc.currentValue('Mana')).toBe(100);
    expect(gc.captureState().effects.find((e) => e.handle === state.effects[0]!.handle)!.stream).toEqual(state.effects[0]!.stream);
    expect(types(client)).toEqual(['update']);
  });
});

describe('a late find in an activation not in the journal (§13.4 rule 5)', () => {
  test('an attempt the authority started, in a step: the attempt stops, nothing is unwound', () => {
    const { gc, client } = world();
    gc.tryActivateAbility(handle(gc, 'Delayed'));
    client.submit(node(1, 'Fire'));
    calls = 0;
    expect(() => { for (let i = 0; i < 4; i++) client.step(16, 0.5); }).not.toThrow();
    expect(calls).toBe(0);
    // What it did before stands; Secret is not applied and the task after it never runs.
    expect(gc.allTagCount('State.Marked')).toBe(1);
    expect(gc.currentValue('Mana')).toBe(90);
    expect(running(gc)).toEqual([{ cursor: 2, waits: false, id: null }, { cursor: 0, waits: true, id: '1:0' }]);
    expect(client.journalBases()).toEqual([1]);
    expect(types(client)).toEqual(['predict:1', 'send:1']);
  });

  test('an incorporated Base going on from State, in a step: stopped, not unwound', () => {
    const { gc, client } = world();
    client.submit(node(1, 'Delayed'));
    const state = gc.captureState();
    client.receive(update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [true] }], state }));
    expect(client.journalBases()).toEqual([]);
    expect(() => client.step(16, 1.5)).not.toThrow();
    expect(running(gc)).toEqual([{ cursor: 2, waits: false, id: '1:0' }]);
    expect(gc.allTagCount('State.Marked')).toBe(1);
    expect(types(client).at(-1)).toBe('update');
  });

  test('a replayed step reaches the find again and stops the attempt again', () => {
    const auth = world();
    auth.gc.tryActivateAbility(handle(auth.gc, 'Delayed'));
    const state = auth.gc.captureState();
    const { gc, client } = world();
    client.submit(node(1, 'Fire'));
    for (let i = 0; i < 3; i++) client.step(16, 0.5);
    expect(() => client.receive(update({ revision: 1, state }))).not.toThrow();
    expect(client.journalBases()).toEqual([1]);
    expect(running(gc)).toEqual([{ cursor: 2, waits: false, id: null }, { cursor: 0, waits: true, id: '1:0' }]);
    expect(gc.currentValue('Mana')).toBe(90);
    expect(types(client).slice(-5)).toEqual(['replay:1', 'replay-step', 'replay-step', 'replay-step', 'update']);
    client.step(16, 0.5);
    expect(running(gc)[0]).toEqual({ cursor: 2, waits: false, id: null });
  });

  test('set off by a cancellation: the attempt stops, the cancel stands', () => {
    const { gc, client } = world();
    client.submit(node(1, 'Hold'));
    gc.tryActivateAbility(handle(gc, 'Watcher'));
    expect(() => client.cancel(1)).not.toThrow();
    expect(gc.allTagCount('State.Holding')).toBe(0);
    expect(running(gc)).toEqual([{ cursor: 1, waits: false, id: null }]);
    expect(client.journalBases()).toEqual([1]);
    expect(types(client).at(-1)).toBe('cancel:1');
  });

  test('an application by the host under prediction with no activation: not-implemented, the controller as before the call', () => {
    const { group, gc, client } = world((g) => g.applyEffect('Pulse'));
    client.submit(node(1, 'Fire'));
    let armed = true;
    group.observer = {
      created: () => {}, ability: () => {},
      effect: (_c, e) => { if (armed && e.event === 'executed' && e.effect === 'Pulse') { armed = false; gc.applyEffect('Secret'); } },
    };
    group.drainCues();
    const before = JSON.stringify(gc.captureState());
    let code: string | undefined;
    try { client.step(16, 1); } catch (e) { code = errorCode(e); }
    expect(code).toBe('not-implemented');
    expect(JSON.stringify(gc.captureState())).toBe(before);
    expect(group.drainCues()).toEqual([]);
    expect(client.journalBases()).toEqual([1]);
  });
});

describe('the cues of a step that finds late (§13.8.5)', () => {
  test('an Execute cue of other speculation in that step is delivered once; none of the unwound request', () => {
    const { group, client } = world((gc) => gc.applyEffect('Pulse'));
    const cues = () => group.drainCues().map(({ cue: c }) => `${c.type} ${c.cue} ${c.at}`);
    cues();
    client.submit(node(1, 'Delayed'));
    expect(cues()).toEqual(['Add GameplayCue.Mark 0']);
    client.step(16, 1);
    expect(client.journalBases()).toEqual([]);
    // The unwound request's loop is removed; the other speculation's Execute is delivered once.
    expect(cues()).toEqual(['Remove GameplayCue.Mark 0', 'Execute GameplayCue.Pulse 1']);
    client.step(16, 1);
    expect(cues()).toEqual(['Execute GameplayCue.Pulse 2']);
  });
});
