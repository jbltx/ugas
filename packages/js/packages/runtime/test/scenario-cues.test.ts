// Gameplay Cues in the core scenario format (conformance/core/README.md, "cues", "active_cues",
// "Run traces"): an effect's `gameplayCues`, the `cue` events of a trace, and the two checks.
import { describe, expect, test } from 'vitest';
import type { Game } from '../src/game.ts';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario, type RunTrace } from '../src/scenario/driver.ts';
import type { CoreObservation, CoreScenario } from '../src/scenario/types.ts';

const FIRE = 'GameplayCue.Fire';
const SMOKE = 'GameplayCue.Smoke';
const health = [{ name: 'Health', baseValue: 100 }];

const scenario = (effects: object[], timeline: object[], expect: object[], duration = 10, world: object = {}) => ({
  id: 'T-cues', series: 'Q', title: '', spec: ['12.4'], duration, timeline,
  world: { attributes: health, effects, ...world }, expect,
}) as unknown as CoreScenario;

const play = (s: CoreScenario, game?: Game) => {
  const p = playCoreScenario(s, { trace: true, ...(game && { game }) });
  if (typeof p === 'symbol') throw new Error('unsupported');
  expect(compareCore(s, p.observations)).toEqual([]);
  return p as { observations: CoreObservation[]; trace: RunTrace };
};

/** The `cue` events of a trace, without their states. */
const cueEvents = (t: RunTrace) => t.events.flatMap((e, k) => (e.event === 'cue'
  ? [{ k, at: e.at, cue: e.cue, type: e.type, effect: e.effect, ...(e.timeline !== undefined && { timeline: e.timeline }), ...(e.controller && { controller: e.controller }) }]
  : []));

const burn = (extra: object = {}) => ({ name: 'Burn', durationPolicy: 'HasDuration', duration: 2, gameplayCues: [FIRE], ...extra });

describe('cue notifications', () => {
  test('an Instant application sends one Execute, after its applied event and with its state', () => {
    const hit = { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -10 }], gameplayCues: [FIRE] };
    const s = scenario([hit], [{ at: 1, apply: 'Hit' }], [
      { check: 'cues', sequence: [{ at: 1, cue: FIRE, type: 'Execute', effect: 'Hit' }] },
    ]);
    const { trace } = play(s);
    expect(trace.events.map((e) => e.event)).toEqual(['applied', 'cue']);
    expect(trace.events[1]).toEqual({ at: 1, event: 'cue', effect: 'Hit', cue: FIRE, type: 'Execute', timeline: 0, state: trace.events[0]!.state });
    expect(trace.events[1]!.state!.current.Health).toBe(90);
  });

  test('a durational effect sends Add when it starts and Remove when it expires, after those events', () => {
    const s = scenario([burn()], [{ at: 0, apply: 'Burn' }], [
      { check: 'cues', sequence: [{ at: 0, cue: FIRE, type: 'Add', effect: 'Burn' }, { at: 2, cue: FIRE, type: 'Remove', effect: 'Burn' }] },
    ]);
    const { trace } = play(s);
    expect(trace.events.map((e) => e.event)).toEqual(['applied', 'cue', 'expired', 'cue']);
    expect(cueEvents(trace).map((e) => e.timeline)).toEqual([0, undefined]);
  });

  test('an explicit removal sends Remove after its removed event', () => {
    const s = scenario([burn({ durationPolicy: 'Infinite', duration: undefined })], [{ at: 0, apply: 'Burn', remove_at: 3 }], [
      { check: 'cues', sequence: [{ at: 0, cue: FIRE, type: 'Add', effect: 'Burn' }, { at: 3, cue: FIRE, type: 'Remove', effect: 'Burn' }] },
    ]);
    expect(play(s).trace.events.map((e) => e.event)).toEqual(['applied', 'cue', 'removed', 'cue']);
  });

  test('two effects with one tag: Add once, Remove from the instance whose end takes the count to 0', () => {
    const lamp = { name: 'Lamp', durationPolicy: 'HasDuration', duration: 5, gameplayCues: [FIRE] };
    const s = scenario([burn(), lamp], [{ at: 0, apply: 'Burn' }, { at: 1, apply: 'Lamp' }], [
      { check: 'cues', sequence: [{ at: 0, cue: FIRE, type: 'Add', effect: 'Burn' }, { at: 6, cue: FIRE, type: 'Remove', effect: 'Lamp' }] },
    ]);
    play(s);
  });

  test('a tag listed twice counts once: one Execute, one Add, one Remove, one active entry', () => {
    const hit = { name: 'Hit', durationPolicy: 'Instant', gameplayCues: [FIRE, FIRE] };
    const s = scenario([hit, burn({ gameplayCues: [FIRE, FIRE] })], [{ at: 0, apply: 'Hit' }, { at: 1, apply: 'Burn' }], [
      { check: 'cues', sequence: [
        { at: 0, cue: FIRE, type: 'Execute', effect: 'Hit' },
        { at: 1, cue: FIRE, type: 'Add', effect: 'Burn' }, { at: 3, cue: FIRE, type: 'Remove', effect: 'Burn' }] },
      { check: 'active_cues', at: 2, cues: [{ cue: FIRE, effect: 'Burn', level: 1 }] },
    ]);
    expect(cueEvents(play(s).trace)).toHaveLength(3);
  });

  test('two tags of one effect come in the order the effect lists them', () => {
    const s = scenario([burn({ gameplayCues: [SMOKE, FIRE] })], [{ at: 0, apply: 'Burn' }], [
      { check: 'cues', sequence: [
        { at: 0, cue: SMOKE, type: 'Add', effect: 'Burn' }, { at: 0, cue: FIRE, type: 'Add', effect: 'Burn' },
        { at: 2, cue: SMOKE, type: 'Remove', effect: 'Burn' }, { at: 2, cue: FIRE, type: 'Remove', effect: 'Burn' }] },
      { check: 'active_cues', at: 1, cues: [{ cue: SMOKE, effect: 'Burn', level: 1 }, { cue: FIRE, effect: 'Burn', level: 1 }] },
    ]);
    play(s);
  });

  test('a periodic effect: applied, Add, executed, Execute; then Execute after each execution', () => {
    const poison = { name: 'Poison', durationPolicy: 'HasDuration', duration: 2, period: { period: 1, executeOnApplication: true },
      modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }], gameplayCues: [FIRE] };
    const s = scenario([poison], [{ at: 0, apply: 'Poison' }], [
      { check: 'cues', sequence: [
        { at: 0, cue: FIRE, type: 'Add', effect: 'Poison' }, { at: 0, cue: FIRE, type: 'Execute', effect: 'Poison' },
        { at: 1, cue: FIRE, type: 'Execute', effect: 'Poison' }, { at: 2, cue: FIRE, type: 'Execute', effect: 'Poison' },
        { at: 2, cue: FIRE, type: 'Remove', effect: 'Poison' }] },
    ]);
    const { trace } = play(s);
    expect(trace.events.map((e) => (e.event === 'cue' ? e.type : e.event))).toEqual(
      ['applied', 'Add', 'executed', 'Execute', 'executed', 'Execute', 'executed', 'Execute', 'expired', 'Remove']);
    // The application's events, and its cues, carry its timeline; later ones none.
    expect(cueEvents(trace).map((e) => e.timeline)).toEqual([0, 0, undefined, undefined, undefined]);
  });

  test('a failed, a merged and a queued application send nothing', () => {
    const blocked = burn({ name: 'Blocked', applicationRequiredTags: ['State.Never'] });
    const shield = burn({ name: 'Shield', executionPolicy: 'RunInMerge' });
    const queued = burn({ name: 'Queued', executionPolicy: 'RunInSequence', gameplayCues: [SMOKE] });
    const s = scenario([blocked, shield, queued], [
      { at: 0, apply: 'Blocked', id: 'x' }, { at: 0, apply: 'Shield' }, { at: 1, apply: 'Shield', id: 'm' },
      { at: 5, apply: 'Queued' }, { at: 6, apply: 'Queued', id: 'q' },
    ], [
      { check: 'application', id: 'x', outcome: 'rejected' },
      { check: 'application', id: 'm', outcome: 'merged' },
      { check: 'application', id: 'q', outcome: 'queued' },
      { check: 'cues', sequence: [
        { at: 0, cue: FIRE, type: 'Add', effect: 'Shield' }, { at: 3, cue: FIRE, type: 'Remove', effect: 'Shield' },
        { at: 5, cue: SMOKE, type: 'Add', effect: 'Queued' },
        { at: 7, cue: SMOKE, type: 'Remove', effect: 'Queued' }, { at: 7, cue: SMOKE, type: 'Add', effect: 'Queued' },
        { at: 9, cue: SMOKE, type: 'Remove', effect: 'Queued' }] },
    ]);
    const { trace } = play(s);
    // No cue event follows a rejected, merged or queued event.
    trace.events.forEach((e, k) => {
      if (['rejected', 'merged', 'queued'].includes(e.event)) expect(trace.events[k + 1]?.event).not.toBe('cue');
    });
  });

  test('the cue filter keeps one tag; a wrong sequence is reported', () => {
    const s = scenario([burn({ gameplayCues: [SMOKE, FIRE] })], [{ at: 0, apply: 'Burn' }], [
      { check: 'cues', cue: FIRE, sequence: [{ at: 0, cue: FIRE, type: 'Add', effect: 'Burn' }, { at: 2, cue: FIRE, type: 'Remove', effect: 'Burn' }] },
    ]);
    const { observations } = play(s);
    const wrong = scenario([burn({ gameplayCues: [SMOKE, FIRE] })], [{ at: 0, apply: 'Burn' }], [
      { check: 'cues', cue: FIRE, sequence: [{ at: 2, cue: FIRE, type: 'Remove', effect: 'Burn' }, { at: 0, cue: FIRE, type: 'Add', effect: 'Burn' }] },
    ]);
    expect(compareCore(wrong, observations)).not.toEqual([]);
  });

  test('a world without GameplayCues has no cue event and an empty cues sequence', () => {
    const s = scenario([burn({ gameplayCues: undefined })], [{ at: 0, apply: 'Burn' }], [{ check: 'cues', sequence: [] }]);
    expect(cueEvents(play(s).trace)).toEqual([]);
  });
});

describe('active_cues', () => {
  const lamp = { name: 'Lamp', durationPolicy: 'HasDuration', duration: 5, gameplayCues: [SMOKE, FIRE] };
  const effects = [burn({ duration: 4 }), lamp];
  const timeline = [{ at: 0, apply: 'Burn', id: 'b', level: 3 }, { at: 1, apply: 'Lamp', id: 'l', level: 2 }];

  test('at, after and before: the first active instance of each tag, in the order those became active', () => {
    const s = scenario(effects, timeline, [
      { check: 'active_cues', before: 'b', cues: [] },
      { check: 'active_cues', after: 'b', cues: [{ cue: FIRE, effect: 'Burn', level: 3 }] },
      { check: 'active_cues', at: 2, cues: [{ cue: FIRE, effect: 'Burn', level: 3 }, { cue: SMOKE, effect: 'Lamp', level: 2 }] },
      // Burn ended at 4: Lamp now carries both, in its list order.
      { check: 'active_cues', at: 5, cues: [{ cue: SMOKE, effect: 'Lamp', level: 2 }, { cue: FIRE, effect: 'Lamp', level: 2 }] },
      { check: 'active_cues', at: 7, cues: [] },
    ]);
    play(s);
  });

  test('a merge at a new level sends nothing, and active_cues reports the merged level', () => {
    const s = scenario([burn({ executionPolicy: 'RunInMerge' })], [{ at: 0, apply: 'Burn', level: 1 }, { at: 1, apply: 'Burn', level: 5 }], [
      { check: 'cues', sequence: [{ at: 0, cue: FIRE, type: 'Add', effect: 'Burn' }, { at: 3, cue: FIRE, type: 'Remove', effect: 'Burn' }] },
      { check: 'active_cues', at: 2, cues: [{ cue: FIRE, effect: 'Burn', level: 5 }] },
    ]);
    play(s);
  });

  test('a restore sends nothing; a restored instance that ends later sends Remove', () => {
    const s = scenario([burn({ duration: 4 })], [{ at: 0, apply: 'Burn' }, { at: 1, save: 's' }, { at: 5, restore: 's' }], [
      { check: 'cues', sequence: [
        { at: 0, cue: FIRE, type: 'Add', effect: 'Burn' }, { at: 4, cue: FIRE, type: 'Remove', effect: 'Burn' },
        { at: 8, cue: FIRE, type: 'Remove', effect: 'Burn' }] },
      { check: 'active_cues', after: 'r', cues: [{ cue: FIRE, effect: 'Burn', level: 1 }] },
    ]);
    (s.timeline[2] as { id?: string }).id = 'r';
    expect(play(s).trace.events.map((e) => e.event)).toEqual(['applied', 'cue', 'saved', 'expired', 'cue', 'restored', 'expired', 'cue']);
  });

  test('the comparison is in order and the level is an integer', () => {
    const s = scenario(effects, timeline, [
      { check: 'active_cues', at: 2, cues: [{ cue: SMOKE, effect: 'Lamp', level: 2 }, { cue: FIRE, effect: 'Burn', level: 3 }] },
    ]);
    const p = playCoreScenario(s);
    if (typeof p === 'symbol') throw new Error('unsupported');
    expect(compareCore(s, p.observations)).not.toEqual([]);
    const fractional = scenario(effects, timeline, [{ check: 'active_cues', at: 2, cues: [{ cue: FIRE, effect: 'Burn', level: 3 }, { cue: SMOKE, effect: 'Lamp', level: 2 }] }]);
    expect(compareCore(fractional, [{ cues: [{ cue: FIRE, effect: 'Burn', level: 3.5 }, { cue: SMOKE, effect: 'Lamp', level: 2 }] }])).not.toEqual([]);
  });
});

describe('several controllers', () => {
  test('each controller has its own notifications and active cues; trace cue events name their controller', () => {
    const s = {
      id: 'T-cues-several', series: 'E', title: '', spec: ['12.4'], duration: 5,
      world: { effects: [burn()], controllers: [{ id: 'a', attributes: health }, { id: 'b', attributes: health }] },
      timeline: [{ at: 0, apply: 'Burn', target: 'a' }, { at: 1, apply: 'Burn', target: 'b' }],
      expect: [
        { check: 'cues', controller: 'a', sequence: [{ at: 0, cue: FIRE, type: 'Add', effect: 'Burn' }, { at: 2, cue: FIRE, type: 'Remove', effect: 'Burn' }] },
        { check: 'cues', controller: 'b', sequence: [{ at: 1, cue: FIRE, type: 'Add', effect: 'Burn' }, { at: 3, cue: FIRE, type: 'Remove', effect: 'Burn' }] },
        { check: 'active_cues', controller: 'a', at: 2.5, cues: [] },
        { check: 'active_cues', controller: 'b', at: 2.5, cues: [{ cue: FIRE, effect: 'Burn', level: 1 }] },
      ],
    } as unknown as CoreScenario;
    const { trace } = play(s);
    expect(cueEvents(trace).map((e) => e.controller)).toEqual(['a', 'b', 'a', 'b']);
    const ev = trace.events.find((e) => e.event === 'cue')!;
    expect(ev.state).toBeUndefined();
    expect(Object.keys(ev.states!)).toEqual(['a', 'b']);
  });
});

describe('a pack effect', () => {
  const game = {
    entities: [],
    byType: {
      attribute_set: { Vitals: { name: 'Vitals', attributes: [{ name: 'Health', defaultBaseValue: 100 }] } },
      gameplay_controller: { Hero: { name: 'Hero', attributeSets: [{ name: 'Vitals' }] } },
      gameplay_effect: { GE_Burn: { $schema: 'gameplay_effect', name: 'GE_Burn', durationPolicy: 'HasDuration', duration: 2,
        gameplayCues: [FIRE], effectTags: ['Effect.Fire'] } },
    },
  } as unknown as Game;

  test('its GameplayCues are read: notifications and active cues as an inline effect has them', () => {
    const s = {
      id: 'T-cues-pack', series: 'Q', title: '', spec: ['12.4'], duration: 4,
      pack: { name: 'p', controller: 'Hero' },
      timeline: [{ at: 0, apply: 'GE_Burn' }],
      expect: [
        { check: 'cues', sequence: [{ at: 0, cue: FIRE, type: 'Add', effect: 'GE_Burn' }, { at: 2, cue: FIRE, type: 'Remove', effect: 'GE_Burn' }] },
        { check: 'active_cues', at: 1, cues: [{ cue: FIRE, effect: 'GE_Burn', level: 1 }] },
      ],
    } as unknown as CoreScenario;
    expect(play(s, game).trace.events.map((e) => e.event)).toEqual(['applied', 'cue', 'expired', 'cue']);
  });
});

describe('the events check', () => {
  test('cue notifications are not events of the effect', () => {
    const s = scenario([burn()], [{ at: 0, apply: 'Burn' }], [
      { check: 'events', effect: 'Burn', sequence: [{ event: 'applied', at: 0 }, { event: 'expired', at: 2 }] },
    ]);
    play(s);
  });
});

// `effect` is optional in a `cues` entry, `effect` and `level` in an `active_cues` entry: each is
// compared only when the expected entry has it. The observation always carries them (README).
describe('cue checks that leave the effect out (Q11)', () => {
  const BURNING = 'GameplayCue.Burning';
  const effects = [
    { name: 'Burn', durationPolicy: 'HasDuration', duration: 4, gameplayCues: [BURNING] },
    { name: 'Scorch', durationPolicy: 'HasDuration', duration: 5, gameplayCues: [BURNING] },
  ];
  const timeline = [{ at: 0, apply: 'Burn' }, { at: 1, apply: 'Scorch' }];
  const failures = (expect: object[]) => {
    const s = scenario(effects, timeline, expect, 8);
    const p = playCoreScenario(s);
    if (typeof p === 'symbol') throw new Error('unsupported');
    return { failures: compareCore(s, p.observations), observations: p.observations };
  };

  test('Q11: the sequence and the active cues pass without naming an effect', () => {
    const r = failures([
      { check: 'cues', sequence: [{ at: 0, cue: BURNING, type: 'Add' }, { at: 6, cue: BURNING, type: 'Remove' }] },
      { check: 'active_cues', at: 5, cues: [{ cue: BURNING }] },
    ]);
    expect(r.failures).toEqual([]);
    // The observation still names the effect and the level.
    expect(r.observations[0]!.sequence).toEqual([{ at: 0, cue: BURNING, type: 'Add', effect: 'Burn' }, { at: 6, cue: BURNING, type: 'Remove', effect: 'Scorch' }]);
    expect(r.observations[1]!.cues).toEqual([{ cue: BURNING, effect: 'Scorch', level: 1 }]);
  });

  test('an effect that is given is still compared', () => {
    expect(failures([{ check: 'cues', sequence: [{ at: 0, cue: BURNING, type: 'Add', effect: 'Scorch' }, { at: 6, cue: BURNING, type: 'Remove' }] }]).failures).toHaveLength(1);
    expect(failures([{ check: 'active_cues', at: 5, cues: [{ cue: BURNING, effect: 'Burn' }] }]).failures).toHaveLength(1);
    expect(failures([{ check: 'active_cues', at: 5, cues: [{ cue: BURNING, level: 2 }] }]).failures).toHaveLength(1);
    expect(failures([{ check: 'active_cues', at: 5, cues: [{ cue: BURNING, effect: 'Scorch' }] }]).failures).toEqual([]);
    expect(failures([{ check: 'active_cues', at: 5, cues: [{ cue: BURNING, level: 1 }] }]).failures).toEqual([]);
  });

  test('length, order, cue, type and at stay exact without an effect', () => {
    expect(failures([{ check: 'cues', sequence: [{ at: 0, cue: BURNING, type: 'Add' }] }]).failures).toHaveLength(1);
    expect(failures([{ check: 'cues', sequence: [{ at: 0, cue: BURNING, type: 'Add' }, { at: 5, cue: BURNING, type: 'Remove' }] }]).failures).toHaveLength(1);
    expect(failures([{ check: 'cues', sequence: [{ at: 0, cue: BURNING, type: 'Execute' }, { at: 6, cue: BURNING, type: 'Remove' }] }]).failures).toHaveLength(1);
    expect(failures([{ check: 'active_cues', at: 5, cues: [] }]).failures).toHaveLength(1);
    expect(failures([{ check: 'active_cues', at: 7, cues: [{ cue: BURNING }] }]).failures).toHaveLength(1);
  });
});
