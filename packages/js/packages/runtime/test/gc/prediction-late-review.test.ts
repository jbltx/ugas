// §13.4 rules 1, 2 and 5, §9.5 rule 4: a late non-predictable find, as a review of the first
// implementation reproduced it. Each test failed before the fix.
import { describe, expect, test } from 'vitest';
import { errorCode } from '../../src/errors.ts';
import { ControllerGroup, GameplayController } from '../../src/gc/controller.ts';
import { PredictionClient, type PredictionOptions, type PredictionUpdate } from '../../src/gc/prediction.ts';
import type { ControllerCheckpoint } from '../../src/gc/checkpoint.ts';
import { normalizeAbility } from '../../src/gc/abilities.ts';
import { DeterministicRng } from '../../src/gc/rng.ts';

const wait = { type: 'WaitGameplayEvent', params: { eventTag: 'Event.Never' } };
const task = (effect: string) => ({ type: 'ApplyEffectToOwner', params: { effectClass: effect } });
const delay = (d: number) => ({ type: 'WaitDelay', params: { duration: d } });
const removeBuff = { type: 'RemoveEffectFromOwner', params: { effectClass: 'Buff' } };
const effects: Record<string, unknown> = {
  Cost10: { name: 'Cost10', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -10 }] },
  Secret: { name: 'Secret', durationPolicy: 'Instant', executions: [{ calculatorClass: 'Secret' }] },
  SecretCd: { name: 'SecretCd', durationPolicy: 'HasDuration', duration: 5, grantedTags: ['Cooldown.X'], executions: [{ calculatorClass: 'Secret' }] },
  BlastSecret: { name: 'BlastSecret', durationPolicy: 'Instant', executions: [{ calculatorClass: 'Secret' }], area: { shape: 'Sphere', radius: 10, affiliation: 'Any' } },
  Pulse: { name: 'Pulse', durationPolicy: 'Infinite', period: { period: 1, executeOnApplication: false }, gameplayCues: ['GameplayCue.Pulse'] },
  Mark: { name: 'Mark', durationPolicy: 'Infinite', grantedTags: ['State.Marked'], gameplayCues: ['GameplayCue.Mark'] },
  Ping: { name: 'Ping', durationPolicy: 'Instant', gameplayCues: ['GameplayCue.Ping'] },
  Buff: { name: 'Buff', durationPolicy: 'Infinite', grantedTags: ['State.Buffed'] },
  Gate: { name: 'Gate', durationPolicy: 'Infinite', grantedTags: ['State.Gate'] },
};
const abilities: Record<string, unknown> = {
  Fire: { name: 'Fire', cost: 'Cost10', tasks: [wait] },
  Hold: { name: 'Hold', activationOwnedTags: ['State.Holding'], tasks: [wait] },
  Interrupt: { name: 'Interrupt', cancelAbilitiesWithTags: ['Ability.Channel'], tasks: [wait] },
};
// Granted from definitions: the check before commit cannot read them.
const defs = [
  { name: 'WatchAdd', tasks: [{ type: 'WaitTagAdded', params: { tag: 'State.Holding' } }, task('Secret'), wait] },
  { name: 'Watcher', tasks: [{ type: 'WaitTagRemoved', params: { tag: 'State.Holding' } }, task('Secret'), task('Mark'), wait] },
  { name: 'Pinger', tasks: [{ type: 'WaitTagRemoved', params: { tag: 'State.Holding' } }, task('Ping'), wait] },
  // Buff, wait 1, the find, then a cleanup task that removes Buff.
  { name: 'Delayed', abilityTags: ['Ability.Channel'], activationOwnedTags: ['State.Channeling'], tasks: [task('Buff'), delay(1), task('Secret'), removeBuff, wait] },
  { name: 'Late', tasks: [task('Mark'), delay(1), task('Secret'), wait] },
  { name: 'Late2', tasks: [delay(1), task('Secret'), wait] },
  { name: 'Now', tasks: [task('Secret'), wait] },
  { name: 'W', tasks: [{ type: 'WaitTagAdded', params: { tag: 'State.Holding' } }, { type: 'WaitTagRemoved', params: { tag: 'State.Gate' } }, task('Secret'), wait] },
  { name: 'GateWatch', tasks: [task('Mark'), { type: 'WaitTagRemoved', params: { tag: 'State.Gate' } }, task('Secret'), wait] },
  { name: 'Other', tasks: [delay(0.5), task('Ping'), wait] },
  { name: 'CostLate', cost: 'Secret', tasks: [wait] },
  { name: 'CdLate', cost: 'Cost10', cooldown: 'SecretCd', tasks: [wait] },
  { name: 'HitLate', tasks: [task('Mark'), { type: 'ApplyEffectToTarget', params: { effectClass: 'Secret' } }, wait] },
  { name: 'AreaLate', tasks: [task('Mark'), task('BlastSecret'), wait] },
];

let calls = 0;
const secret = { predictable: false, execute: (_s: unknown, _t: unknown, c: { rng: { nextInt(a: number, b: number): number } }) => { calls++; return [{ attribute: 'Mana', operation: 'Add', magnitude: -c.rng.nextInt(1, 7) }]; } };

function world(pre?: (gc: GameplayController) => void, options: Partial<PredictionOptions> = {}) {
  const group = new ControllerGroup({ monotonicClock: 'host', calculations: { Secret: secret as never } });
  const mk = (x: number) => new GameplayController({
    group, seed: String(7 + x), anchor: [x, 0, 0], attributes: [{ name: 'Mana', baseValue: 100 }],
    resolveEffect: (n) => effects[n], resolveAbility: (n) => abilities[n],
  });
  const gc = mk(0);
  const enemy = mk(1);
  for (const a of ['Fire', 'Hold', 'Interrupt']) gc.grantAbility(a);
  for (const d of defs) gc.grantAbility(normalizeAbility(d));
  pre?.(gc);
  const client = new PredictionClient(gc, { epoch: 1, owner: 'p', resolveTarget: () => enemy, ...options });
  return { group, gc, enemy, client };
}
type World = ReturnType<typeof world>;
const handle = (gc: GameplayController, ability: string) => gc.grantedAbilities().find((g) => g.ability === ability)!.handle;
const node = (base: number, ability: string, seed: string | null = '42', target?: string) =>
  ({ base, ...(seed !== null && { seed }), nodes: [{ sub: 0, parent: null, ability, ...(target !== undefined && { target }) }] });
const update = (u: Partial<PredictionUpdate> & { revision: number; state: ControllerCheckpoint }): PredictionUpdate => ({
  epoch: 1, owner: 'p', checkpointFrame: 0, resolvedThrough: 0, outcomes: [], includedBases: [], completeHistory: true, ...u,
});
const running = (gc: GameplayController) => gc.captureState().abilities.active.map((a) => ({
  ability: gc.grantedAbilities().find((g) => g.handle === a.grant)?.ability, cursor: a.cursor, waits: !!a.wait, id: a.attemptId ?? null,
}));
const types = (c: PredictionClient) => c.events.map((e) => ('base' in e ? `${e.type}:${e.base}` : 'frame' in e ? `${e.type}@${e.frame}` : e.type));
const cues = (w: World) => w.group.drainCues().map(({ cue: c }) => `${c.type} ${c.cue} ${c.at}`);
const tags = (gc: GameplayController) => ({ Buffed: gc.allTagCount('State.Buffed'), Channeling: gc.allTagCount('State.Channeling') });
const code = (f: () => unknown): unknown => {
  try { return f(); } catch (e) { return `throws ${errorCode(e as Error) ?? (e as Error).message}`; }
};

describe('rule 1: only the request whose activation found is unwound', () => {
  test('at a first prediction, a find in another journaled request unwinds that one, not the one predicted', () => {
    const w = world();
    w.client.submit(node(1, 'WatchAdd', '41'));
    w.client.submit(node(2, 'Hold', '42'));
    expect(types(w.client)).toEqual(['predict:1', 'send:1', 'unwind:1', 'predict:2', 'send:2']);
    expect(w.client.journalBases()).toEqual([2]);
    expect(running(w.gc)).toEqual([{ ability: 'Hold', cursor: 0, waits: true, id: '2:0' }]);
    expect(w.client.stream(2, 0)).toBeDefined();
    expect(w.client.stream(1, 0)).toBeUndefined();
    expect(calls).toBe(0);
  });

  test('in a replay, a find in another journaled request set off by the replayed one unwinds that one', () => {
    const bare = world().gc.captureState();
    const w = world((gc) => gc.applyEffect('Gate'));
    w.client.submit(node(1, 'W', '41'));
    w.client.submit(node(2, 'Hold', '42'));
    w.client.step(16, 0.1);
    const n = w.client.events.length;
    // The State has no Gate: replaying Base 2 sets off Base 1's find.
    expect(w.client.receive(update({ revision: 1, state: bare }))).toEqual({ status: 'applied' });
    expect(w.client.journalBases()).toEqual([2]);
    expect(running(w.gc)).toEqual([{ ability: 'Hold', cursor: 0, waits: true, id: '2:0' }]);
    expect(types(w.client).slice(n)).toEqual(['unwind:1', 'replay:2', 'replay-step@1', 'update']);
  });
});

describe('finds at Commit and on other controllers, through a PredictionClient', () => {
  for (const [ability, target, expected] of [
    ['CostLate', false, ['unwind:1', 'send:1']],
    ['CdLate', false, ['predict:1', 'unwind:1', 'send:1']],
    ['HitLate', true, ['predict:1', 'unwind:1', 'send:1']],
    ['AreaLate', false, ['predict:1', 'unwind:1', 'send:1']],
  ] as const) {
    test(`${ability}: unwound and sent unpredicted, nothing calculated`, () => {
      const w = world();
      const before = JSON.stringify(w.gc.captureState());
      calls = 0;
      w.client.submit(node(1, ability, '42', target ? 'e' : undefined));
      expect(types(w.client)).toEqual(expected);
      expect(w.client.journalBases()).toEqual([]);
      expect(JSON.stringify(w.gc.captureState())).toBe(before);
      expect(w.client.overlays()).toEqual([]);
      expect(cues(w)).toEqual([]);
      expect(calls).toBe(0);
    });
  }
});

describe('rule 5: an attempt that is not in the journal stops', () => {
  test('a first prediction that sets off a State attempt: it stops, no further task, the request is journaled', () => {
    const watch = normalizeAbility({ name: 'WatchAddMark', tasks: [{ type: 'WaitTagAdded', params: { tag: 'State.Holding' } }, task('Secret'), task('Mark'), wait] });
    const w = world((gc) => { gc.grantAbility(watch); gc.tryActivateAbility(handle(gc, 'WatchAddMark')); });
    calls = 0;
    w.client.submit(node(1, 'Hold'));
    expect(types(w.client)).toEqual(['predict:1', 'send:1']);
    expect(w.client.journalBases()).toEqual([1]);
    expect(running(w.gc)).toEqual([{ ability: 'WatchAddMark', cursor: 1, waits: false, id: null }, { ability: 'Hold', cursor: 0, waits: true, id: '1:0' }]);
    expect(w.gc.allTagCount('State.Marked')).toBe(0);
    expect(calls).toBe(0);
  });

  test('an area application stopped on the instigator itself makes no application to its remaining targets', () => {
    const group = new ControllerGroup({ calculations: { Secret: { predictable: false, execute: () => [] } } });
    const blast = [{ name: 'Blast', durationPolicy: 'Instant', executions: [{ calculatorClass: 'Secret' }], area: { shape: 'Sphere', radius: 10, affiliation: 'Any' } }];
    const mk = (x: number) => new GameplayController({ group, effects: blast, anchor: [x, 0, 0], attributes: [{ name: 'Health', baseValue: 100 }] });
    const me = mk(0);
    mk(1);
    mk(2);
    const found: unknown[] = [];
    const shown: unknown[] = [];
    me.speculation = { overlay: (_n, t) => { shown.push(t); }, nonPredictable: (_d, attempt) => { found.push(attempt); return 'stop'; } };
    const stream = new DeterministicRng('5', 0);
    me.applyEffectInArea('Blast', { activation: { stream, attempt: 7 } });
    expect(found).toEqual([7]);
    expect(shown).toEqual([]);
    // One seed (two raw words): the stopped application's.
    expect(stream.save().draws).toBe(2);
  });

  // A stopped attempt of each kind: one the authority started, and an incorporated Base.
  function stopped(kind: 'authority' | 'incorporated') {
    const w = world();
    if (kind === 'authority') w.gc.tryActivateAbility(handle(w.gc, 'Delayed'), undefined, { attemptId: 'auth' });
    else {
      w.client.submit(node(1, 'Delayed', '41'));
      w.client.receive(update({ revision: 1, includedBases: [1], state: w.gc.captureState() }));
    }
    w.client.step(16, 1.5);
    expect(running(w.gc)).toEqual([{ ability: 'Delayed', cursor: 2, waits: false, id: kind === 'authority' ? 'auth' : '1:0' }]);
    expect(tags(w.gc)).toEqual({ Buffed: 1, Channeling: 1 });
    return w;
  }
  // Ended, its owned tag gone, its cleanup task (remove Buff) never run.
  const ended = (w: World) => {
    expect(running(w.gc).filter((a) => a.ability === 'Delayed')).toEqual([]);
    expect(tags(w.gc)).toEqual({ Buffed: 1, Channeling: 0 });
  };

  for (const kind of ['authority', 'incorporated'] as const) {
    test(`${kind}: a cancel by tag from another predicted ability ends it with no cleanup task`, () => {
      const w = stopped(kind);
      w.client.submit(node(kind === 'authority' ? 1 : 2, 'Interrupt', '43'));
      ended(w);
    });

    test(`${kind}: a local cancel ends it with no cleanup task`, () => {
      const w = stopped(kind);
      if (kind === 'authority') w.gc.cancelAttempt('auth');
      else w.client.cancel(1);
      ended(w);
    });

    test(`${kind}: an ungrant ends it with no cleanup task`, () => {
      const w = stopped(kind);
      w.gc.removeAbility(handle(w.gc, 'Delayed'));
      expect(running(w.gc)).toEqual([]);
      expect(tags(w.gc)).toEqual({ Buffed: 1, Channeling: 0 });
    });

    test(`${kind}: the controller's destruction ends it with no cleanup task`, () => {
      const w = stopped(kind);
      const ends: string[] = [];
      w.group.observer = { created: () => {}, effect: (_c, e) => { if (e.event === 'removed') ends.push(e.effect); }, ability: (_c, e) => { ends.push(`${e.event} ${e.ability}`); } };
      w.gc.destroy();
      // Cancelled first, then its effects stripped (Buff by the destruction, not by the cleanup task).
      expect(ends.indexOf('Buff')).toBeGreaterThan(ends.indexOf('cancelled Delayed'));
      expect(ends.indexOf('cancelled Delayed')).toBeGreaterThanOrEqual(0);
    });
  }

  test('the stop survives a client-side restore: an unwound submit leaves it stopped, a cancel then runs no cleanup', () => {
    const w = stopped('incorporated');
    w.client.submit(node(2, 'Now', '44'));
    expect(types(w.client).slice(-2)).toEqual(['unwind:2', 'send:2']);
    expect(running(w.gc)).toEqual([{ ability: 'Delayed', cursor: 2, waits: false, id: '1:0' }]);
    w.client.cancel(1);
    ended(w);
  });

  test('a cancelled stopped attempt is not given its cleanup by a later rebuild from the same State', () => {
    const w = stopped('incorporated');
    w.client.cancel(1);
    ended(w);
    w.client.submit(node(2, 'Late2', '42'));
    w.client.step(16, 1.5); // Base 2 finds late: rebuilt from the same installed State
    expect(w.client.journalBases()).toEqual([]);
    ended(w);
  });
});

describe('rule 5 while speculation is discarded', () => {
  function setup() {
    const auth = world();
    auth.gc.tryActivateAbility(handle(auth.gc, 'Hold'), undefined, { attemptId: '1:0' });
    auth.gc.tryActivateAbility(handle(auth.gc, 'Watcher'));
    const state = auth.gc.captureState();
    const w = world();
    w.client.submit(node(1, 'Hold'));
    expect(w.client.receive(update({ revision: 1, includedBases: [1], state }))).toEqual({ status: 'applied' });
    w.client.cancel(1);
    expect(running(w.gc)).toEqual([{ ability: 'Watcher', cursor: 1, waits: false, id: null }]);
    return { w, state };
  }
  const after = (w: World, last: string) => {
    expect(w.client.ready).toBe(false);
    expect(w.client.journalBases()).toEqual([]);
    expect(running(w.gc)).toEqual([{ ability: 'Watcher', cursor: 1, waits: false, id: null }]);
    expect(types(w.client).at(-1)).toBe(last);
  };

  test('expiry in a step', () => {
    const { w } = setup();
    expect(code(() => w.client.step(300, 0.1))).toBeUndefined();
    after(w, 'expired');
  });
  test('expiry by checkClock', () => {
    const { w } = setup();
    w.client.step(16, 0.1);
    expect(code(() => w.client.checkClock(300))).toBeUndefined();
    after(w, 'expired');
  });
  test('an invalid update', () => {
    const { w, state } = setup();
    expect(code(() => w.client.receive(update({ revision: 2, resolvedThrough: 5, state })))).toEqual({ status: 'resync', reason: 'watermark-beyond-allocation' });
    after(w, 'resync');
  });
  test('a history gap', () => {
    const { w, state } = setup();
    expect(code(() => w.client.receive(update({ revision: 2, completeHistory: false, state })))).toEqual({ status: 'resync', reason: 'history-gap' });
    after(w, 'resync');
  });
});

describe('cues and events of a find once the request stands', () => {
  test('a find in a cancel keeps the cues of the other speculation it set off', () => {
    const out: string[][] = [];
    for (const seed of ['43', null]) {
      const w = world();
      w.client.submit(node(1, 'Hold', '41'));
      w.client.submit(node(2, 'Pinger', '42'));
      w.client.submit(node(3, 'Watcher', seed));
      w.client.step(16, 0.5);
      cues(w);
      w.client.cancel(1);
      expect(w.client.journalBases()).toEqual([1, 2]);
      out.push(cues(w));
    }
    expect(out[0]).toEqual(['Execute GameplayCue.Ping 0.5']);
    expect(out[0]).toEqual(out[1]);
  });

  test('a request unwound in a step is reported unwound', () => {
    const w = world();
    w.client.submit(node(1, 'Fire', '41'));
    w.client.submit(node(2, 'Late2', '42'));
    w.client.step(16, 1.5);
    expect(types(w.client)).toEqual(['predict:1', 'send:1', 'predict:2', 'send:2', 'unwind:2', 'replay:1', 'replay-step@1']);
  });

  test('two late requests in one step: both unwound, the cues of what stays go out once', () => {
    const out: { cues: string[]; journal: number[]; events: string[] }[] = [];
    for (const late of [true, false]) {
      const w = world((gc) => gc.applyEffect('Pulse'));
      w.client.submit(node(1, 'Late', late ? '41' : null));
      w.client.submit(node(2, 'Other', '42'));
      w.client.submit(node(3, 'Late2', late ? '43' : null));
      cues(w);
      w.client.step(16, 1.5);
      out.push({ cues: cues(w).filter((c) => !c.includes('Mark')), journal: w.client.journalBases(), events: types(w.client).filter((t) => t.startsWith('unwind')) });
    }
    expect(out[0]!.events).toEqual(['unwind:1', 'unwind:3']);
    expect(out[0]!.journal).toEqual([2]);
    expect(out[0]!.cues).toEqual(out[1]!.cues);
  });

  test('a find made only in a replayed step: the request leaves the journal, the state is the reference one', () => {
    const keyless = (gc: GameplayController) => JSON.stringify(gc.captureState()).replace(/"(order|began)":\d+/g, '"$1":0');
    const res: { state: string; journal: number[]; events: string[] }[] = [];
    for (const late of [true, false]) {
      const w = world((gc) => gc.applyEffect('Gate'));
      const state = JSON.parse(JSON.stringify(w.gc.captureState())) as ControllerCheckpoint;
      w.client.submit(node(1, 'Other', '41'));
      w.client.submit(node(2, 'GateWatch', late ? '42' : null));
      w.client.step(16, 0.4);
      w.client.step(16, 0.4);
      const n = w.client.events.length;
      // State: the Gate now expires at 0.5, inside the replayed steps.
      for (const e of state.effects) (e as { expireAt?: number }).expireAt = 0.5;
      expect(w.client.receive(update({ revision: 1, state }))).toEqual({ status: 'applied' });
      res.push({ state: keyless(w.gc), journal: w.client.journalBases(), events: types(w.client).slice(n) });
    }
    expect(res[0]!.events).toEqual(['unwind:2', 'replay:1', 'replay-step@1', 'replay-step@2', 'update']);
    expect(res[0]!.journal).toEqual([1]);
    expect(res[0]!.state).toBe(res[1]!.state);
  });
});

describe('undo before not-implemented puts back the whole call', () => {
  test('a step: a host application in the replay its find starts', () => {
    const w = world((gc) => gc.applyEffect('Pulse'));
    w.client.submit(node(1, 'Fire', '41'));
    w.client.submit(node(2, 'Late', '42'));
    let pulses = 0;
    w.group.observer = { created: () => {}, ability: () => {}, effect: (_c, e) => { if (e.event === 'executed' && e.effect === 'Pulse' && ++pulses === 1) w.gc.applyEffect('Secret'); } };
    cues(w);
    const before = JSON.stringify(w.gc.captureState());
    const events = types(w.client);
    expect(code(() => w.client.step(16, 1))).toBe('throws not-implemented');
    expect(JSON.stringify(w.gc.captureState())).toBe(before);
    expect(w.gc.time).toBe(0);
    expect(w.client.journalBases()).toEqual([1, 2]);
    expect(w.client.historyFrames).toBe(1);
    expect(w.client.frame).toBe(0);
    expect(types(w.client)).toEqual(events);
    expect(cues(w)).toEqual([]);
  });

  test('a receive: the client keeps nothing of the update that threw', () => {
    const w = world((gc) => gc.applyEffect('Pulse'));
    const start = w.gc.captureState();
    w.client.submit(node(1, 'Fire', '41'));
    w.client.step(16, 1);
    w.client.submit(node(2, 'Late', '42'));
    cues(w);
    let armed = true;
    w.group.observer = { created: () => {}, ability: () => {}, effect: (_c, e) => { if (armed && e.event === 'executed' && e.effect === 'Pulse') { armed = false; w.gc.applyEffect('Secret'); } } };
    const before = JSON.stringify(w.gc.captureState());
    const events = types(w.client);
    const state = JSON.parse(JSON.stringify(start)) as ControllerCheckpoint;
    state.attributes.Mana = 50;
    expect(code(() => w.client.receive(update({ revision: 1, state })))).toBe('throws not-implemented');
    expect(JSON.stringify(w.gc.captureState())).toBe(before);
    expect(w.client.revision).toBe(0);
    expect(w.client.journalBases()).toEqual([1, 2]);
    expect(types(w.client)).toEqual(events);
    // A later step that finds late rebuilds on the State installed before, not the failed one.
    w.client.step(16, 1);
    expect(w.gc.currentValue('Mana')).toBe(90);
    // The same update is applied when it comes again.
    expect(w.client.receive(update({ revision: 1, state }))).toEqual({ status: 'applied' });
  });

  test('a cancel: a host application in the replay its find starts', () => {
    const w = world((gc) => gc.applyEffect('Pulse'));
    w.client.submit(node(1, 'Hold', '41'));
    w.client.submit(node(2, 'Watcher', '42'));
    w.client.step(16, 0.5);
    w.client.step(16, 0.7);
    // The replay the cancel's find starts executes Pulse at time 1: the host applies Secret there.
    let armed = true;
    w.group.observer = { created: () => {}, ability: () => {}, effect: (_c, e) => { if (armed && e.event === 'executed' && e.effect === 'Pulse') { armed = false; w.gc.applyEffect('Secret'); } } };
    cues(w);
    const before = JSON.stringify(w.gc.captureState());
    const events = types(w.client);
    expect(code(() => w.client.cancel(1))).toBe('throws not-implemented');
    expect(JSON.stringify(w.gc.captureState())).toBe(before);
    expect(w.client.journalBases()).toEqual([1, 2]);
    expect(types(w.client)).toEqual(events);
    expect(cues(w)).toEqual([]);
    // The cancellation record was taken back: a cancel now ends Base 1 and finds in Base 2.
    w.client.cancel(1);
    expect(w.client.journalBases()).toEqual([1]);
  });
});
