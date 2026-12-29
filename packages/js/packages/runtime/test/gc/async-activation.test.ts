// Asynchronous activation validation, §8.8 Path A, on the GameplayController API.
import { describe, expect, test } from 'vitest';
import { errorCode } from '../../src/errors.ts';
import { ControllerGroup, GameplayController } from '../../src/gc/controller.ts';
import { normalizeEffect } from '../../src/gc/effects.ts';
import { DeterministicRng } from '../../src/gc/rng.ts';

const wait = [{ type: 'WaitGameplayEvent', params: { eventTag: 'Event.Go' } }];
const effects = [
  { name: 'Cost10', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -10 }] },
  { name: 'CD', durationPolicy: 'HasDuration', duration: 100, grantedTags: ['Cooldown.Spell'] },
  { name: 'Silence', durationPolicy: 'Infinite', grantedTags: ['State.Silenced'] },
  { name: 'Drain', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Override', magnitude: 0 }] },
];
const spell = (name: string) => ({ name: name, cost: 'Cost10', tasks: wait,
  activationBlockedTags: ['State.Silenced'], activationOwnedTags: [`State.Casting.${name}`] });

function make(options: { maxAttemptIds?: number; mana?: number; group?: ControllerGroup } = {}) {
  const gc = new GameplayController({
    ...(options.group && { group: options.group }),
    attributes: [{ name: 'Mana', baseValue: options.mana ?? 100 }],
    effects, abilities: [{ ...spell('Spell'), cooldown: 'CD' }, spell('Other'), spell('Third')],
    asyncValidation: { defaultTimeoutMs: 5000, ...(options.maxAttemptIds !== undefined && { maxAttemptIds: options.maxAttemptIds }) },
  });
  const handles = ['Spell', 'Other', 'Third'].map((n) => gc.grantAbility(n)!);
  const trace = () => gc.attemptEvents.map((e) => `${e.event}:${e.attemptId}`);
  return { gc, handles, trace };
}

const thrown = (f: () => unknown) => {
  try { f(); } catch (e) { return errorCode(e); }
  return undefined;
};

describe('asynchronous activation (§8.8 Path A)', () => {
  test('pending consumes nothing; an ok result commits', () => {
    const { gc, handles, trace } = make();
    expect(gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' })).toMatchObject({ phase: 'PendingConfirmation', deadline: 5000 });
    expect([gc.currentValue('Mana'), gc.allTagCount('Cooldown.Spell'), gc.isAbilityActive(handles[0]!)]).toEqual([100, 0, false]);
    gc.resolveAsyncValidation('A', true);
    expect(gc.attempts()[0]).toMatchObject({ phase: 'Active', outcome: 'Accepted', holdsOwnedTags: true });
    expect([gc.currentValue('Mana'), gc.allTagCount('Cooldown.Spell'), gc.isAbilityActive(handles[0]!)]).toEqual([90, 1, true]);
    gc.resolveAsyncValidation('A', false); // a later callback changes nothing
    expect(trace()).toEqual(['pending:A', 'accepted:A']);
  });

  test('a failed result rejects and consumes nothing', () => {
    const { gc, trace } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    gc.resolveAsyncValidation('A', false);
    expect(gc.attempts()[0]).toMatchObject({ phase: 'Ended', outcome: 'Rejected', rejected: 'Validation' });
    expect(gc.currentValue('Mana')).toBe(100);
    expect(trace()).toEqual(['pending:A', 'rejected:A']);
  });

  test('the deadline: a result just before commits, the deadline itself rejects, processed or not', () => {
    const { gc } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell', timeoutMs: 1000 });
    gc.advance(0.999);
    gc.resolveAsyncValidation('A', true);
    expect(gc.attempts()[0]!.outcome).toBe('Accepted');
    gc.startAsyncActivation({ attemptId: 'B', ability: 'Other', timeoutMs: 1000 });
    gc.advanceUntil(gc.time + 1); // the clock is at the deadline; it is not processed yet
    expect(gc.attempts()[1]!.phase).toBe('PendingConfirmation');
    gc.resolveAsyncValidation('B', true);
    expect(gc.attempts()[1]).toMatchObject({ outcome: 'Rejected', rejected: 'Deadline' });
    gc.startAsyncActivation({ attemptId: 'C', ability: 'Third', timeoutMs: 1000 });
    gc.advance(1);
    expect(gc.attempts()[2]).toMatchObject({ outcome: 'Rejected', rejected: 'Deadline' });
  });

  test('every requirement is rechecked at commit, the attempt itself excluded', () => {
    const { gc } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    gc.applyEffect('Silence');
    gc.resolveAsyncValidation('A', true);
    expect(gc.attempts()[0]).toMatchObject({ outcome: 'Rejected', rejected: 'BlockedTags' });
    const two = make({ mana: 10 });
    two.gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    two.gc.startAsyncActivation({ attemptId: 'B', ability: 'Other' });
    two.gc.resolveAsyncValidation('B', true);
    two.gc.resolveAsyncValidation('A', true);
    expect(two.gc.attempts().map((s) => s.rejected ?? s.outcome)).toEqual(['Cost', 'Accepted']);
    expect(two.gc.currentValue('Mana')).toBe(0);
  });

  test('a pending attempt blocks another activation of the grant, sync or async', () => {
    const { gc, handles } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    expect(gc.tryActivateAbility(handles[0]!).failed).toBe('ConflictingActivation');
    expect(gc.startAsyncActivation({ attemptId: 'B', ability: 'Spell' }).rejected).toBe('ConflictingActivation');
  });

  test('cancel while pending consumes nothing; a late result is discarded; cancel after commit keeps the cost', () => {
    const { gc, trace } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    gc.cancelAttempt('A');
    gc.resolveAsyncValidation('A', true);
    gc.startAsyncActivation({ attemptId: 'B', ability: 'Spell' });
    gc.resolveAsyncValidation('B', true);
    gc.cancelAttempt('B');
    gc.cancelAttempt('B');
    gc.cancelAttempt('ghost');
    expect(trace()).toEqual(['pending:A', 'cancelled:A', 'pending:B', 'accepted:B', 'ended:B']);
    expect(gc.attempts().map((s) => [s.outcome, s.phase, s.holdsOwnedTags])).toEqual([['Cancelled', 'Ended', false], ['Accepted', 'Ended', false]]);
    expect([gc.currentValue('Mana'), gc.allTagCount('Cooldown.Spell')]).toEqual([90, 1]);
  });

  test('ungrant retires every attempt of the grants in start order, active or pending', () => {
    const { gc, handles, trace } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    gc.resolveAsyncValidation('A', true);
    gc.startAsyncActivation({ attemptId: 'B', ability: 'Third' });
    gc.startAsyncActivation({ attemptId: 'C', ability: 'Other' });
    gc.resolveAsyncValidation('C', true);
    gc.ungrantAbilities([handles[1]!, handles[0]!, handles[2]!]);
    expect(trace().slice(5)).toEqual(['ended:A', 'cancelled:B', 'ended:C']);
    expect(gc.grantedAbilities()).toEqual([]);
    gc.advance(10); // a retired attempt's deadline does nothing
    expect(gc.startAsyncActivation({ attemptId: 'D', ability: 'Spell' }).rejected).toBe('Granted');
  });

  test('a retransmission changes nothing, whatever became of the attempt', () => {
    const { gc, trace } = make();
    gc.applyEffect('Silence');
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    expect(gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell', timeoutMs: 5000 })).toMatchObject({ outcome: 'Rejected', rejected: 'BlockedTags' });
    expect(trace()).toEqual(['rejected:A']);
  });

  test('a reused ID with another payload throws, changing nothing', () => {
    const { gc } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    expect(thrown(() => gc.startAsyncActivation({ attemptId: 'A', ability: 'Other' }))).toBe('request-identity-reused');
    expect(thrown(() => gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell', timeoutMs: 7000 }))).toBe('request-identity-reused');
    expect(thrown(() => gc.startAsyncActivation({ attemptId: 'Z', ability: 'Spell', timeoutMs: 0 }))).toBe('invalid-timeout');
    expect(gc.attempts().length).toBe(1);
  });

  test('the request budget counts every new ID, whatever its outcome; a retransmission adds nothing', () => {
    const { gc } = make({ maxAttemptIds: 2 });
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    gc.startAsyncActivation({ attemptId: 'B', ability: 'Spell' }); // rejected: conflict
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    expect(thrown(() => gc.startAsyncActivation({ attemptId: 'C', ability: 'Other' }))).toBe('request-budget-exhausted');
    expect(gc.attempts().map((s) => s.attemptId)).toEqual(['A', 'B']);
  });

  test('timeouts fire in deadline order then start order, however the time is advanced', () => {
    const run = (steps: number[]) => {
      const { gc, trace } = make();
      gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell', timeoutMs: 500 });
      gc.startAsyncActivation({ attemptId: 'B', ability: 'Other', timeoutMs: 200 });
      gc.startAsyncActivation({ attemptId: 'C', ability: 'Third', timeoutMs: 200 });
      for (const dt of steps) gc.advance(dt);
      return trace();
    };
    const once = run([0.6]);
    expect(once.slice(3)).toEqual(['rejected:B', 'rejected:C', 'rejected:A']);
    expect(run(Array.from({ length: 60 }, () => 0.01))).toEqual(once);
    expect(run([0.2, 0.3, 0.1])).toEqual(once);
  });

  test('equal deadlines on several GCs: one order across them, the order the attempts became pending, not GC order', () => {
    const group = new ControllerGroup();
    const first = make({ group }), second = make({ group });
    const delivered: string[] = [];
    for (const gc of [first.gc, second.gc]) {
      const expire = gc.expireTimeout.bind(gc);
      gc.expireTimeout = (id: string) => { delivered.push(id); expire(id); };
    }
    second.gc.startAsyncActivation({ attemptId: 'S1', ability: 'Spell', timeoutMs: 300 });
    first.gc.startAsyncActivation({ attemptId: 'F1', ability: 'Spell', timeoutMs: 300 });
    second.gc.startAsyncActivation({ attemptId: 'S2', ability: 'Other', timeoutMs: 300 });
    first.gc.startAsyncActivation({ attemptId: 'F2', ability: 'Other', timeoutMs: 200 });
    group.advance(0.3);
    expect(delivered).toEqual(['F2', 'S1', 'F1', 'S2']);
  });

  test('a pending attempt draws nothing; it takes its seed from the controller stream at Commit, in commit order', () => {
    const { gc } = make();
    const copy = DeterministicRng.fromState(gc.controllerStreamState());
    const [one, two] = [copy.derive().save(), copy.derive().save()];
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    gc.startAsyncActivation({ attemptId: 'B', ability: 'Other' });
    expect(gc.controllerStreamState().draws).toBe(0);
    const streams = () => gc.captureState().abilities.active.map((a) => a.stream);
    gc.resolveAsyncValidation('B', true);
    expect(streams()).toEqual([one]);
    gc.resolveAsyncValidation('A', true);
    expect(streams()).toContainEqual(two);
    expect(gc.controllerStreamState().draws).toBe(4);
  });

  test('deadlines are on the monotonic clock, in milliseconds: advance(dt) moves it by dt × 1000', () => {
    const { gc } = make();
    gc.advance(2);
    expect(gc.group.monotonicMs).toBe(2000);
    expect(gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell', timeoutMs: 250 }).deadline).toBe(2250);
    gc.advance(0.25);
    expect(gc.attempts()[0]).toMatchObject({ outcome: 'Rejected', rejected: 'Deadline' });
  });

  test('a host-driven monotonic clock: a timeout fires while gameplay time is paused', () => {
    const group = new ControllerGroup({ monotonicClock: 'host' });
    const { gc, trace } = make({ group });
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell', timeoutMs: 300 });
    gc.advance(100); // gameplay time does not move the monotonic clock
    expect([group.monotonicMs, gc.attempts()[0]!.phase]).toEqual([0, 'PendingConfirmation']);
    group.advanceMonotonic(300, { deliver: false }); // moved, not delivered yet
    expect(gc.attempts()[0]!.phase).toBe('PendingConfirmation');
    group.advanceMonotonic(0);
    expect(gc.attempts()[0]).toMatchObject({ outcome: 'Rejected', rejected: 'Deadline' });
    expect(gc.time).toBe(100);
    expect(trace()).toEqual(['pending:A', 'rejected:A']);
    expect(thrown(() => group.advanceMonotonic(-1))).toBe('time-backwards');
  });

  test('tick-time events due in a call are processed before the timeouts due in it', () => {
    const { gc, trace } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell', timeoutMs: 1000 });
    gc.applyEffect(normalizeEffect({ name: 'Short', durationPolicy: 'HasDuration', duration: 1 }));
    const seen: string[] = [];
    gc.group.observer = { created() {}, ability() {},
      effect: (_, e) => seen.push(`${e.event}:${e.effect} while ${gc.attempts()[0]!.phase}`) };
    gc.advance(1); // the expiry and the timeout are both due at the end of this call
    expect(seen).toEqual(['expired:Short while PendingConfirmation']);
    expect(trace()).toEqual(['pending:A', 'rejected:A']);
  });
});

describe('a request names a grant by its handle (§8.8.1)', () => {
  test('by name, the first grant in grant order that passes the checks is the one the request is for', () => {
    const { gc, handles } = make();
    const second = gc.grantAbility('Other')!;
    // The first grant of Other is active, so it blocks itself; the second passes.
    gc.tryActivateAbility(handles[1]!);
    gc.startAsyncActivation({ attemptId: 'B', ability: 'Other' });
    expect(gc.attempts().find((a) => a.attemptId === 'B')).toMatchObject({ phase: 'PendingConfirmation' });
    gc.resolveAsyncValidation('B', true);
    expect(gc.isAbilityActive(second)).toBe(true);
  });

  test('by name with no grant of the ability fails the Granted check', () => {
    const { gc } = make();
    expect(gc.startAsyncActivation({ attemptId: 'A', ability: 'Nothing' })).toMatchObject({ outcome: 'Rejected', rejected: 'Granted' });
  });

  test('with two grants of one ability, a request names one by its handle', () => {
    const { gc, handles } = make();
    const second = gc.grantAbility('Other')!;
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Other', grant: second });
    gc.resolveAsyncValidation('A', true);
    expect([gc.isAbilityActive(handles[1]!), gc.isAbilityActive(second)]).toEqual([false, true]);
    // The same ID with another grant is another payload.
    expect(thrown(() => gc.startAsyncActivation({ attemptId: 'A', ability: 'Other', grant: handles[1]! }))).toBe('request-identity-reused');
  });

  test('a handle that is not a grant of the named ability fails the Granted check', () => {
    const { gc, handles } = make();
    expect(gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell', grant: handles[1]! })).toMatchObject({ outcome: 'Rejected', rejected: 'Granted' });
  });
});
