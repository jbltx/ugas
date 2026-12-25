// Plays a behaviour fixture of model `async` (README "Model `async` (§8.8)") on a real
// GameplayController through its asynchronous activation API (§8.8 Path A). This file only builds
// the model's data and translates: argument defaults, names and error strings. Every rule is the
// runtime's. The controller runs in its ordinary units; the fixture's milliseconds are the group's
// monotonic clock, which the fixture drives itself (`monotonicClock: 'host'`), and `now` is that clock.
//
// The model as controller data:
// - Mana: an attribute; `change mana` is an Instant Override of it.
// - An ability `X` requested with cost `c` is the grant of an ability `X@c` whose Cost effect adds
//   -c to Mana: a cost is part of an ability's data, not of a request. All `X@*` share the Cooldown
//   effect `Cooldown.X`, Infinite (cooldowns do not expire in this model), and the owned tag `Active.X`.
//   Their task waits for an event nobody sends, so an accepted activation stays active until ended.
// - `blocked`: an Infinite effect granting `State.Blocked`, in every ability's activationBlockedTags.
// - `commit_fails`: an Infinite effect granting `State.CommitFails`, in every Cost effect's
//   applicationBlockedTags, so the §8.4 transaction fails for real while it is held.
// - `granted: false` ungrants every grant at once; later grants wait for `granted: true`.
import { errorCode, type RuntimeErrorCode } from '../src/errors.ts';
import { ControllerGroup, GameplayController, type EffectHandle } from '../src/gc/controller.ts';
import { normalizeEffect } from '../src/gc/effects.ts';
import type { AbilityHandle } from '../src/gc/abilities.ts';
import type { Json } from '../src/scenario/types.ts';
import type { BehaviorFixture, BehaviorObservation } from './adapter.ts';

const ERRORS: Partial<Record<RuntimeErrorCode, string>> = {
  'request-identity-reused': 'request identity reused with different payload',
  'request-budget-exhausted': 'request budget exhausted',
  'invalid-timeout': 'invalid timeout',
  'time-backwards': 'time cannot move backwards',
};

const BLOCKED = 'State.Blocked';
const COMMIT_FAILS = 'State.CommitFails';
const marker = (tag: string) => normalizeEffect({ name: tag, durationPolicy: 'Infinite', grantedTags: [tag] });

export function runAsyncFixture(f: BehaviorFixture): BehaviorObservation[] {
  const init = f.initial ?? {};
  const abilities = new Map<string, unknown>();
  const effects = new Map<string, unknown>();
  const group = new ControllerGroup({ monotonicClock: 'host' });
  const gc = new GameplayController({
    group,
    attributes: [{ name: 'Mana', baseValue: (init.mana as number | undefined) ?? 100 }],
    resolveEffect: (name) => effects.get(name),
    resolveAbility: (name) => abilities.get(name),
    asyncValidation: { defaultTimeoutMs: (init.default_timeout as number | undefined) ?? 5000, maxAttemptIds: (init.max_requests as number | undefined) ?? 64 },
  });
  const names = new Set<string>();
  const handles = new Map<string, AbilityHandle>();
  let granted = true;
  const markers = new Map<string, EffectHandle>();
  const setMarker = (tag: string, on: boolean) => {
    const h = markers.get(tag);
    if (on && h === undefined) markers.set(tag, gc.applyEffect(marker(tag)).handle!);
    if (!on && h !== undefined) { gc.removeEffect(h); markers.delete(tag); }
  };

  /** The controller-side name of ability `name` at cost `cost`, defined on first use and granted while the owner is granted. */
  const ability = (name: string, cost: number): string => {
    const id = `${name}@${cost}`;
    if (!abilities.has(id)) {
      names.add(name);
      effects.set(`Cost.${id}`, { name: `Cost.${id}`, durationPolicy: 'Instant', applicationBlockedTags: [COMMIT_FAILS],
        modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -cost }] });
      effects.set(`Cooldown.${name}`, { name: `Cooldown.${name}`, durationPolicy: 'Infinite', grantedTags: [`Cooldown.${name}`] });
      abilities.set(id, { name: id, cost: `Cost.${id}`, cooldown: `Cooldown.${name}`,
        activationBlockedTags: [BLOCKED], activationOwnedTags: [`Active.${name}`],
        tasks: [{ type: 'WaitGameplayEvent', params: { eventTag: 'Event.Never' } }] });
    }
    if (granted && !handles.has(id)) handles.set(id, gc.grantAbility(id)!);
    return id;
  };

  const ops: Record<string, (a: Record<string, Json>) => void> = {
    start: (a) => {
      const id = ability((a.ability as string | undefined) ?? 'Spell', (a.cost as number | undefined) ?? 10);
      gc.startAsyncActivation({ attemptId: a.id as string, ability: id, ...(a.timeout !== undefined && { timeoutMs: a.timeout as number }) });
    },
    resolve: (a) => gc.resolveAsyncValidation(a.id as string, (a.ok as boolean | undefined) ?? true),
    cancel: (a) => gc.cancelAttempt(a.id as string),
    // fire_timers: false moves the clock; the timeouts due are delivered by a later advance.
    advance: (a) => group.advanceMonotonic(a.milliseconds as number, { deliver: (a.fire_timers as boolean | undefined) ?? true }),
    change: (a) => {
      if (a.mana !== undefined)
        gc.applyEffect(normalizeEffect({ name: 'SetMana', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Override', magnitude: a.mana }] }));
      if (a.blocked !== undefined) setMarker(BLOCKED, a.blocked as boolean);
      if (a.commit_fails !== undefined) setMarker(COMMIT_FAILS, a.commit_fails as boolean);
      if (a.granted === false && granted) {
        granted = false;
        gc.ungrantAbilities([...handles.values()]);
        handles.clear();
      } else if (a.granted === true) granted = true;
    },
    observe: () => {},
  };

  return f.steps.map(({ op, args = {} }) => {
    let error: string | null = null;
    const run = ops[op];
    if (!run) throw new Error(`unknown async operation ${op}`);
    try {
      run(args);
    } catch (e) {
      const code = errorCode(e);
      const mapped = code && ERRORS[code];
      if (!mapped) throw e;
      error = mapped;
    }
    const attempts = gc.attempts();
    const ids = (keep: (s: (typeof attempts)[number]) => boolean) => attempts.filter(keep).map((s) => s.attemptId).sort();
    return {
      error,
      mana: gc.currentValue('Mana'),
      now: group.monotonicMs,
      commits: gc.attemptEvents.filter((e) => e.event === 'accepted').map((e) => e.attemptId),
      pending: ids((s) => s.phase === 'PendingConfirmation'),
      active: ids((s) => s.phase === 'Active'),
      terminal: Object.fromEntries(attempts.filter((s) => s.outcome).map((s) => [s.attemptId, s.outcome!])),
      cooldowns: [...names].filter((n) => gc.allTagCount(`Cooldown.${n}`) > 0).sort(),
      tags: ids((s) => s.holdsOwnedTags),
      trace: gc.attemptEvents.map((e) => `${e.event}:${e.attemptId}`),
    };
  });
}
