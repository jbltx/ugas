// Plays a behaviour fixture of model `prediction` (README "Model `prediction`") on a real
// GameplayController through PredictionClient (src/gc/prediction.ts). This file only builds the
// model's data and translates: every protocol rule is the client's. The controller runs with
// 1 time unit = 1 ms, so the fixture's periods read back exactly.
//
// The model as controller data:
// - Mana: an attribute. `Regen`: an Infinite periodic effect adding `tick_mana` every `period_ms`.
// - A node `base:sub` with cost `c` is the grant of its own ability: a Cost effect adding -c to
//   Mana, a Cooldown effect granting `Cooldown.N<base>.S<sub>`, owned tag `Active.N<base>.S<sub>`,
//   and a task waiting for an event nobody sends, so an accepted node stays active.
// - A `target` is an enemy controller in the same group, never advanced, that the ability's
//   `ApplyEffectToTarget` hits (`Hit`, or `HitAuthorityOnly` tagged `Gameplay.Effect.AuthoritativeOnly` for `authority_only`); while
//   predicting, the client turns it into an overlay and the enemy is never changed.
// - `blocked_by`: the node's ability lists `activationBlockedTags`, so its real §8.3 check refuses
//   it (BlockedTags) while the controller holds any of them. A label `b:s` blocks through the tag
//   of node b:s's cooldown and owned tags; any label also blocks through `Held.E<i>`, the tag every
//   effect of that name in a `state` grants (i numbers the names as first met).
// - A node's attempt carries its attempt ID `b:s`, also in the checkpoints built from a `state`, so
//   the client recognises an attempt that an update still holds active.
// - `seed`: the request's seed. `draws`: part of the node's ability (its name), and the number of
//   raw words the host draws from the node's stream in the client's `onApply`, each time the node
//   is applied. `rolls` holds those words for every node whose stream the client still holds.
// - `predictable: false`: a request with no seed. `local_failure`: the last node also applies an
//   effect the runtime refuses (`data-refused`), and the client unwinds the request.
// - `late_nonpredictable`: the last node also applies `Late`, whose Execution Calculation `Secret`
//   has `Predictable: false` (§9.5 rule 4). That node's ability is granted from its definition and
//   not resolvable by name, so the client's check before commit cannot read it: the find comes
//   while predicting, and the client's late path (`LateNonPredictable`) unwinds the request and
//   sends it unpredicted. That path reports `predict:B, unwind:B`: what happened.
// - `tick_draws`: Regen is applied with an effect stream, the stream of (`tick_seed`, Sub 0)
//   (`ApplyOptions.stream`), and each of its executions draws `tick_draws` raw words from it in
//   the controller's `onExecution`. `period.stream` is that instance's stream in a checkpoint; a
//   `state` without it gives the instance none, so its executions draw nothing (§13.8.6).
// - An authoritative `state` becomes a ControllerCheckpoint; the observed state is read back from
//   `captureState()`.
import { errorCode, type RuntimeErrorCode } from '../src/errors.ts';
import { activationOwnedTagsEffect, normalizeAbility } from '../src/gc/abilities.ts';
import type { ControllerCheckpoint, EffectInstanceState } from '../src/gc/checkpoint.ts';
import { ControllerGroup, GameplayController } from '../src/gc/controller.ts';
import { PredictionClient, type ActivationRequest } from '../src/gc/prediction.ts';
import { DeterministicRng, RNG_PROFILE } from '../src/gc/rng.ts';
import type { Json } from '../src/scenario/types.ts';
import type { BehaviorFixture, BehaviorObservation } from './adapter.ts';

const ERRORS: Partial<Record<RuntimeErrorCode, string>> = {
  'request-identity-reused': 'request identity reused with different payload',
  'invalid-base': 'invalid or exhausted Base',
  'request-budget-exhausted': 'request budget exhausted',
  'invalid-sub': 'invalid Sub allocation',
  'invalid-parent': 'invalid parent',
  'time-backwards': 'time cannot move backwards',
  'watermark-decreasing': 'decreasing resolution watermark',
  'watermark-beyond-allocation': 'resolution watermark exceeds allocated inputs',
  'outcome-group-unknown-or-duplicate': 'unknown or duplicate outcome group',
  'outcome-partial': 'partial group outcome',
  'outcome-dependency': 'accepted descendant of rejected parent',
  'outcome-changed': 'terminal outcome changed',
  'watermark-crossed-pending': 'watermark crossed pending input',
  'unknown-request': 'unknown request',
  'checkpoint-beyond-frame': 'checkpoint frame beyond client frame',
  'epoch-unchanged': 'epoch must change',
  'epoch-retired': 'epoch already retired',
};
class StepError extends Error {}

type Obj = Record<string, Json>;

export function runPredictionFixture(f: BehaviorFixture): BehaviorObservation[] {
  const init = (f.initial ?? {}) as Obj;
  const period = (init.period_ms as number | undefined) ?? 0;
  const tick = (init.tick_mana as number | undefined) ?? 0;
  const tickDraws = (init.tick_draws as number | undefined) ?? 0;
  const effects = new Map<string, unknown>([
    ['Hit', { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }] }],
    ['HitAuthorityOnly', { name: 'HitAuthorityOnly', durationPolicy: 'Instant', effectTags: ['Gameplay.Effect.AuthoritativeOnly'], modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }] }],
    ['Broken', { name: 'Broken', durationPolicy: 'HasDuration' }], // refused by the spec: no Duration
    ['Late', { name: 'Late', durationPolicy: 'Instant', executions: [{ calculatorClass: 'Secret' }] }], // Secret: Predictable false
    ['Regen', { name: 'Regen', durationPolicy: 'Infinite', period: { period: period || 1 }, modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: tick }], ...(tickDraws && { executions: [{ calculatorClass: 'Draws' }] }) }],
  ]);
  const abilities = new Map<string, Obj>();
  const hidden = new Set<string>(); // abilities granted from their definition, not resolvable by name
  const cooldownTag = (label: string) => `Cooldown.N${label.replace(':', '.S')}`;
  const ownedTag = (label: string) => `Active.N${label.replace(':', '.S')}`;
  const held = new Map<string, string>(); // effect name -> the tag it grants
  const heldTag = (name: string) => {
    if (!held.has(name)) held.set(name, `Held.E${held.size}`);
    return held.get(name)!;
  };
  const blockersOf = (labels: string[]) =>
    labels.flatMap((l) => [...(/^\d+:\d+$/.test(l) ? [cooldownTag(l), ownedTag(l)] : []), heldTag(l)]);
  const marker = (name: string, grantedTags: string[] = []) => ({
    name, durationPolicy: 'Infinite' as const, modifiers: [], grantedTags, requiredTags: [], blockedTags: [], executionPolicy: 'RunInParallel' as const, priority: 0,
  });

  /** The controller-side ability of one node; everything a node says is part of the ability's data. */
  const abilityOf = (base: number, node: Obj, flags: { local?: boolean; late?: boolean }): string => {
    const label = `${base}:${node.sub}`;
    const cost = node.cost as number;
    const blockedBy = (node.blocked_by as string[] | undefined) ?? [];
    const name = `${label}@${cost}${node.target ? `>${node.target}` : ''}${node.authority_only ? '!' : ''}${flags.local ? '+local' : ''}${flags.late ? '+late' : ''}${blockedBy.length ? `#${JSON.stringify(blockedBy)}` : ''}${node.draws ? `*${node.draws as number}` : ''}`;
    if (!abilities.has(name)) {
      effects.set(`Cost@${cost}`, { name: `Cost@${cost}`, durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -cost }] });
      effects.set(cooldownTag(label), { name: cooldownTag(label), durationPolicy: 'Infinite', grantedTags: [cooldownTag(label)] });
      abilities.set(name, {
        name: name, cost: `Cost@${cost}`, cooldown: cooldownTag(label), activationOwnedTags: [ownedTag(label)], ...(blockedBy.length && { activationBlockedTags: blockersOf(blockedBy) }),
        tasks: [
          ...(node.target ? [{ type: 'ApplyEffectToTarget', params: { effectClass: node.authority_only ? 'HitAuthorityOnly' : 'Hit' } }] : []),
          ...(flags.local ? [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Broken' } }] : []),
          ...(flags.late ? [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Late' } }] : []),
          { type: 'WaitGameplayEvent', params: { eventTag: 'Event.Never' } },
        ],
      });
      if (flags.late) hidden.add(name);
    }
    return name;
  };
  const requestOf = (a: Obj): ActivationRequest => {
    const nodes = a.nodes as Obj[];
    return {
      base: a.base as number,
      ...((a.predictable ?? true) && { seed: (a.seed as string | undefined) ?? '42' }),
      nodes: nodes.map((n, i) => ({
        sub: n.sub as number, parent: n.parent as number | null,
        ability: abilityOf(a.base as number, n, i === nodes.length - 1 ? { local: !!a.local_failure, late: !!a.late_nonpredictable } : {}),
        ...(n.target ? { target: n.target as string } : {}),
      })),
    };
  };
  // Every ability the fixture names exists and is granted before the first checkpoint.
  for (const s of f.steps) if (s.op === 'submit') requestOf(s.args ?? {});

  // The enemy shares the group, so an attempt's target is named in a checkpoint by its group id.
  // `draws` draws `tick_draws` words from the instance's effect stream at each execution and writes nothing.
  const group = new ControllerGroup({ monotonicClock: 'host', calculations: {
    Secret: { predictable: false, execute: () => [] },
    Draws: { execute: (_s, _t, c) => { for (let i = 0; i < tickDraws; i++) c.rng.nextFloat(); return []; } },
  } });
  const gc = new GameplayController({
    group,
    attributes: [{ name: 'Mana', baseValue: (init.mana as number | undefined) ?? 100 }],
    resolveEffect: (n) => effects.get(n), resolveAbility: (n) => (hidden.has(n) ? undefined : abilities.get(n)),
  });
  const enemy = new GameplayController({ group, attributes: [{ name: 'Health', baseValue: 100 }] });
  const handles = new Map<string, number>();
  for (const [name, def] of abilities) handles.set(name, gc.grantAbility(hidden.has(name) ? normalizeAbility(def) : name)!);
  if (period) {
    const regen = gc.applyEffect('Regen').handle!;
    if (tickDraws) {
      // The fixture fixes the instance's stream: the stream of (`tick_seed`, Sub 0), installed as a State would.
      const cp = gc.captureState();
      cp.effects.find((e) => e.handle === regen)!.stream = new DeterministicRng((init.tick_seed as string | undefined) ?? '42', 0).save();
      gc.restoreState(cp, { keepOrder: true });
    }
  }
  const pristine = gc.captureState();
  const limit = (k: string) => (init[k] === undefined ? {} : { [k.replace(/_(\w)/g, (_, c: string) => c.toUpperCase())]: init[k] as number });
  const draws = new Map<string, number>(); // label -> raw words its node draws when applied
  const rolls = new Map<string, number[]>();
  const client = new PredictionClient(gc, {
    onApply: (n) => {
      const count = draws.get(n.attemptId) ?? 0;
      if (count) rolls.set(n.attemptId, Array.from({ length: count }, () => n.rng.next()));
    },
    epoch: (init.epoch as number | undefined) ?? 1, owner: (init.owner as string | undefined) ?? 'player', resolveTarget: () => enemy,
    ...limit('max_millis'), ...limit('max_frames'), ...limit('max_actions'), ...limit('max_requests'),
  });
  const submitted = new Map<string, string>(); // label -> ability of the accepted request

  /** The fixture's authoritative `state` as the checkpoint an authority would send. */
  const checkpointOf = (state: Obj): ControllerCheckpoint => {
    const cp = structuredClone(pristine);
    cp.time = 0;
    cp.attributes.Mana = state.mana as number;
    cp.effects = [];
    cp.abilities.active = [];
    let h = 1;
    let attempt = cp.abilities.nextAttempt;
    const inst = (effect: EffectInstanceState['effect'], extra: Partial<EffectInstanceState> = {}) => {
      cp.effects.push({ handle: h, effect, state: 'active', level: 1, start: 0, ticks: 0, order: -1, modifiers: [], ...extra });
      return h++;
    };
    if (period) {
      const p = state.period as Obj;
      const stream = p.stream as Obj | undefined;
      inst('Regen', {
        start: -((p.count as number) * period + (p.elapsed as number)), ticks: p.count as number, modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: tick }],
        ...(stream && { stream: { profile: RNG_PROFILE, state: stream.state as string, increment: stream.increment as string, draws: stream.draws as number } }),
      });
    }
    for (const label of state.cooldowns as string[])
      inst(effects.has(cooldownTag(label)) ? cooldownTag(label) : marker(cooldownTag(label), [cooldownTag(label)]));
    for (const label of state.tags as string[]) {
      const ability = submitted.get(label);
      const tasks = ability ? (abilities.get(ability)!.tasks as Json[]).length : 0;
      const owned = inst(marker(ability ? activationOwnedTagsEffect(ability) : `<ActivationOwnedTags ${label}>`, [ownedTag(label)]));
      if (ability)
        cp.abilities.active.push({ id: attempt++, grant: handles.get(ability)!, cursor: tasks - 1, ownedTags: owned, wait: { began: 0, tagAdded: [], tagRemoved: [], events: ['Event.Never'], inputs: [] }, attemptId: label });
    }
    for (const name of state.effects as string[]) inst(marker(name, [heldTag(name)]));
    cp.nextEffectHandle = h;
    cp.abilities.nextAttempt = attempt;
    return cp;
  };

  /** The fixture's `state`, read back from the controller's own checkpoint. */
  const stateOf = (): Obj => {
    const cp = gc.captureState();
    const name = (e: EffectInstanceState) => (typeof e.effect === 'string' ? e.effect : e.effect.name);
    const label = (tag: string) => tag.replace(/^(Cooldown|Active)\.N(\d+)\.S(\d+)$/, '$2:$3');
    const active = cp.effects.filter((e) => e.state === 'active');
    const cooldowns = active.filter((e) => name(e).startsWith('Cooldown.'));
    const owned = active.filter((e) => name(e).startsWith('<ActivationOwnedTags'));
    const regen = active.find((e) => name(e) === 'Regen');
    const grantedTag = (e: EffectInstanceState) => (typeof e.effect === 'string' ? '' : e.effect.grantedTags[0]!);
    return {
      mana: gc.currentValue('Mana'),
      cooldowns: cooldowns.map((e) => label(name(e))),
      tags: owned.map((e) => label(grantedTag(e))),
      effects: active.filter((e) => !cooldowns.includes(e) && !owned.includes(e) && e !== regen).map(name),
      ...(period && regen ? { period: {
        elapsed: cp.time - regen.start - regen.ticks * period, count: regen.ticks,
        ...(regen.stream && { stream: { state: regen.stream.state, increment: regen.stream.increment, draws: regen.stream.draws } }),
      } } : {}),
    };
  };

  const ops: Record<string, (a: Obj) => void> = {
    submit: (a) => {
      const req = requestOf(a);
      // Known before the client applies a node; restored if the request is refused.
      const kept = new Map(draws);
      if (!client.pending().includes(req.base))
        for (const n of a.nodes as Obj[]) draws.set(`${req.base}:${n.sub}`, (n.draws as number | undefined) ?? 0);
      const before = client.pending();
      try {
        client.submit(req);
      } catch (e) {
        draws.clear();
        for (const [k, v] of kept) draws.set(k, v);
        throw e;
      }
      if (!before.includes(req.base) && client.pending().includes(req.base)) for (const n of req.nodes) submitted.set(`${req.base}:${n.sub}`, n.ability);
    },
    advance: (a) => {
      const ms = a.milliseconds as number, frames = (a.frames ?? 1) as number, sim = a.simulation_ms as number | undefined;
      if (!(ms >= 0) || !(frames >= 0)) throw new StepError('time cannot move backwards');
      if (!(frames > 0) && sim !== undefined && sim !== 0) throw new StepError('simulation time requires frame progress');
      if (sim !== undefined && !(sim >= 0)) throw new StepError('time cannot move backwards');
      if (!frames) return client.checkClock(ms);
      // The README's integer split: frame i gets floor(total*(i+1)/frames) - floor(total*i/frames).
      const shares = (total: number) => {
        const marks = [...Array.from({ length: frames }, (_, i) => Math.floor((total * i) / frames)), total];
        return marks.slice(1).map((m, i) => m - marks[i]!);
      };
      const wall = shares(ms), game = shares(sim ?? ms);
      for (let i = 0; i < frames; i++) client.step(wall[i]!, game[i]!);
    },
    update: (a) => {
      const r = client.receive({
        epoch: (a.epoch as number | undefined) ?? client.epoch, owner: (a.owner as string | undefined) ?? client.owner,
        revision: a.revision as number, checkpointFrame: (a.checkpoint_frame as number | undefined) ?? 0,
        resolvedThrough: (a.resolved_through as number | undefined) ?? 0, outcomes: a.outcomes as { base: number; accepted: boolean[] }[],
        includedBases: (a.included as number[] | undefined) ?? [], completeHistory: (a.complete_history as boolean | undefined) ?? true,
        state: checkpointOf(a.state as Obj),
      });
      if (r.status === 'resync' && r.reason !== 'history-gap') throw new StepError(ERRORS[r.reason]!);
    },
    receipt: (a) => client.receipt(a.base as number),
    cancel: (a) => client.cancel(a.base as number),
    reconnect: (a) => client.reconnect(a.epoch as number, a.owner as string | undefined),
    observe: () => {},
  };

  return f.steps.map(({ op, args = {} }) => {
    let error: string | null = null;
    const run = ops[op];
    if (!run) throw new Error(`unknown prediction operation ${op}`);
    try {
      run(args);
    } catch (e) {
      const mapped = e instanceof StepError ? e.message : ERRORS[errorCode(e)!];
      if (!mapped) throw e;
      error = mapped;
    }
    if (enemy.currentValue('Health') !== 100) throw new Error('the target controller was changed by a prediction');
    const trace = client.events.map((e) =>
      'sub' in e ? `${e.type}:${e.base}:${e.sub}` : 'base' in e ? `${e.type}:${e.base}` : 'frame' in e ? `${e.type}:${e.frame}` : 'revision' in e ? `${e.type}:${e.revision}` : e.type);
    return {
      error, state: stateOf(), overlays: client.overlays(), pending: client.pending(), journal: client.journalBases(),
      history_frames: client.historyFrames,
      rolls: Object.fromEntries([...rolls].filter(([l]) => { const [b, s] = l.split(':').map(Number); return client.stream(b!, s!) !== undefined; })), ready: client.ready, revision: client.revision, watermark: client.watermark, epoch: client.epoch, trace,
    } as BehaviorObservation;
  });
}
