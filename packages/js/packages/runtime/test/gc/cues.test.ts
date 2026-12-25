import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  ControllerGroup, createHeadlessHost, createWorld, GameplayController, loadGame, normalizeEffect, parseScript, runScript,
  type PlaytestHost, type Snapshot,
} from '../../src/index.ts';
import { arenaFiles } from '../helpers.ts';

const hp = [{ name: 'Health', baseValue: 100, min: 0, max: 100 }];
const Hit = { name: 'Hit', durationPolicy: 'Instant', gameplayCues: ['GameplayCue.Hit'], modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -10 }] };
const Burn = (name: string, extra: object = {}) => ({ name: name, durationPolicy: 'HasDuration', duration: 3, gameplayCues: ['GameplayCue.Burning'], ...extra });

const setup = (effects: object[]) => {
  const group = new ControllerGroup();
  const a = new GameplayController({ attributes: hp, effects, group });
  const b = new GameplayController({ attributes: hp, effects, group });
  const cues = () => group.drainCues().map(({ controller, cue }) =>
    `${cue.type} ${cue.cue} on ${controller === a ? 'a' : 'b'} by ${cue.source === a ? 'a' : cue.source === b ? 'b' : '-'} (${cue.effect}@${cue.at})`);
  return { group, a, b, cues };
};

describe('Gameplay Cues (§12)', () => {
  test('normalizeEffect keeps GameplayCues, without duplicates, and leaves them out when there are none', () => {
    expect(normalizeEffect({ name: 'E', durationPolicy: 'Instant', gameplayCues: ['GameplayCue.A', 'GameplayCue.A'] }).cues).toEqual(['GameplayCue.A']);
    expect('cues' in normalizeEffect({ name: 'E', durationPolicy: 'Instant' })).toBe(false);
    expect(() => normalizeEffect({ name: 'E', durationPolicy: 'Instant', gameplayCues: 'GameplayCue.A' })).toThrow(/gameplayCues/);
  });

  test('an Instant application fires a burst (Execute) on the target, with its source', () => {
    const { a, b, cues } = setup([Hit]);
    a.applyEffect('Hit', { source: b });
    expect(cues()).toEqual(['Execute GameplayCue.Hit on a by b (Hit@0)']);
  });

  test('a failed application fires no cue (§9.1)', () => {
    const { a, cues } = setup([{ ...Hit, applicationRequiredTags: ['State.Never'] }]);
    expect(a.applyEffect('Hit').outcome).toBe('rejected');
    expect(cues()).toEqual([]);
  });

  test('a looping cue is Add on 0 → 1 and Remove on 1 → 0 of the effects carrying it, per controller (§12.4)', () => {
    const { group, a, b, cues } = setup([Burn('Lava'), Burn('Torch', { duration: 5 })]);
    a.applyEffect('Lava');
    b.applyEffect('Lava');
    group.advance(1);
    a.applyEffect('Torch'); // the same cue tag on a: shares the running instance
    expect(cues()).toEqual(['Add GameplayCue.Burning on a by a (Lava@0)', 'Add GameplayCue.Burning on b by b (Lava@0)']);
    group.advance(2); // Lava expires on both at 3: only b's count reaches 0
    expect(cues()).toEqual(['Remove GameplayCue.Burning on b by b (Lava@3)']);
    group.advance(3);
    expect(cues()).toEqual(['Remove GameplayCue.Burning on a by a (Torch@6)']);
  });

  test('an explicit removal stops the looping cue; removing a queued instance does not', () => {
    const { a, cues } = setup([Burn('Seq', { executionPolicy: 'RunInSequence' })]);
    const first = a.applyEffect('Seq').handle!;
    const queued = a.applyEffect('Seq').handle!;
    a.removeEffect(queued);
    a.removeEffect(first);
    expect(cues()).toEqual(['Add GameplayCue.Burning on a by a (Seq@0)', 'Remove GameplayCue.Burning on a by a (Seq@0)']);
  });

  test('a periodic execution fires a burst each time (§9.1), after the Add', () => {
    const { group, a, cues } = setup([Burn('Dot', { period: { period: 1, executeOnApplication: true }, duration: 2.5,
      modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }] })]);
    a.applyEffect('Dot');
    group.advance(3);
    expect(cues()).toEqual([
      'Add GameplayCue.Burning on a by a (Dot@0)', 'Execute GameplayCue.Burning on a by a (Dot@0)',
      'Execute GameplayCue.Burning on a by a (Dot@1)', 'Execute GameplayCue.Burning on a by a (Dot@2)',
      'Remove GameplayCue.Burning on a by a (Dot@2.5)',
    ]);
  });

  const Dot = Burn('Dot', { period: { period: 1, executeOnApplication: true }, duration: 2.5,
    modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }] });

  test('every notification carries the instance\'s instigator: a periodic execution and the Remove too (§12.4 Context)', () => {
    const { group, a, b, cues } = setup([Dot]);
    a.applyEffect('Dot', { source: b });
    group.advance(3);
    expect(cues()).toEqual([
      'Add GameplayCue.Burning on a by b (Dot@0)', 'Execute GameplayCue.Burning on a by b (Dot@0)',
      'Execute GameplayCue.Burning on a by b (Dot@1)', 'Execute GameplayCue.Burning on a by b (Dot@2)',
      'Remove GameplayCue.Burning on a by b (Dot@2.5)',
    ]);
  });

  test('a queued instance\'s start carries its own instigator, not the one of the instance before it', () => {
    const { group, a, b, cues } = setup([Burn('Seq', { executionPolicy: 'RunInSequence' })]);
    a.applyEffect('Seq');
    expect(a.applyEffect('Seq', { source: b }).outcome).toBe('queued');
    group.advance(6);
    expect(cues()).toEqual([
      'Add GameplayCue.Burning on a by a (Seq@0)', 'Remove GameplayCue.Burning on a by a (Seq@3)',
      'Add GameplayCue.Burning on a by b (Seq@3)', 'Remove GameplayCue.Burning on a by b (Seq@6)',
    ]);
  });

  test('a Remove carries the instigator of the instance whose end took the count to 0', () => {
    const { group, a, b, cues } = setup([Burn('P')]);
    a.applyEffect('P', { source: b }); // ends at 3
    group.advance(1);
    a.applyEffect('P'); // by a, ends at 4
    group.advance(4);
    expect(cues()).toEqual(['Add GameplayCue.Burning on a by b (P@0)', 'Remove GameplayCue.Burning on a by a (P@4)']);

    const other = setup([Burn('P')]);
    const byA = other.a.applyEffect('P').handle!;
    const byB = other.a.applyEffect('P', { source: other.b }).handle!;
    other.a.removeEffect(byA);
    other.a.removeEffect(byB);
    expect(other.cues()).toEqual(['Add GameplayCue.Burning on a by a (P@0)', 'Remove GameplayCue.Burning on a by b (P@0)']);
  });

  test('an application without an instigator (source: null, a region\'s) has none on any of its cues', () => {
    const { group, a, cues } = setup([Dot, Hit]);
    a.applyEffect('Dot', { source: null });
    a.applyEffect('Hit', { source: null });
    group.advance(1);
    expect(cues()).toEqual([
      'Add GameplayCue.Burning on a by - (Dot@0)', 'Execute GameplayCue.Burning on a by - (Dot@0)',
      'Execute GameplayCue.Hit on a by - (Hit@0)', 'Execute GameplayCue.Burning on a by - (Dot@1)',
    ]);
  });

  test('a cue carries the Level of the instance that caused it', () => {
    const { group, a, b } = setup([Dot, Hit]);
    a.applyEffect('Hit', { source: b, level: 2 });
    a.applyEffect('Dot', { source: b, level: 3 });
    group.advance(3);
    expect(group.drainCues().map(({ cue }) => `${cue.type}@${cue.at}:${cue.level}`)).toEqual(['Execute@0:2', 'Add@0:3', 'Execute@0:3', 'Execute@1:3', 'Execute@2:3', 'Remove@2.5:3']);
  });

  test('a restored checkpoint keeps the instigator and level of each instance; one without them restores none', () => {
    const first = setup([Dot]);
    first.a.applyEffect('Dot', { source: first.b, level: 2 });
    const cp = JSON.parse(JSON.stringify(first.a.captureState()));
    expect(cp.effects[0].source).toBe(1);
    const { group, a, cues } = setup([Dot]);
    a.restoreState(cp);
    group.advance(3);
    expect(cues()).toEqual(['Execute GameplayCue.Burning on a by b (Dot@1)', 'Execute GameplayCue.Burning on a by b (Dot@2)', 'Remove GameplayCue.Burning on a by b (Dot@2.5)']);
    const old = setup([Dot]);
    delete cp.effects[0].source;
    old.a.restoreState(cp);
    old.group.advance(3);
    expect(old.cues()).toEqual(['Execute GameplayCue.Burning on a by - (Dot@1)', 'Execute GameplayCue.Burning on a by - (Dot@2)', 'Remove GameplayCue.Burning on a by - (Dot@2.5)']);
  });

  test('activeCues lists the looping cues that are on, with the first-activated instance and the count (§12.4 GetActiveCues)', () => {
    const { group, a, b } = setup([Hit, Burn('Burn'), Burn('Seq', { executionPolicy: 'RunInSequence' })]);
    const on = () => a.activeCues().map((c) => `${c.cue} ${c.effect} by ${c.source === b ? 'b' : c.source === a ? 'a' : '-'} @${c.level} x${c.count}`);
    a.applyEffect('Hit', { source: b });
    expect(on()).toEqual([]);
    a.applyEffect('Burn', { source: b, level: 2 });
    group.advance(1);
    a.applyEffect('Burn', { source: a });
    expect(on()).toEqual(['GameplayCue.Burning Burn by b @2 x2']);
    const saved = a.captureState();
    group.advance(2.5);
    expect(on()).toEqual(['GameplayCue.Burning Burn by a @1 x1']);
    group.advance(1);
    expect(on()).toEqual([]);
    a.applyEffect('Seq', { source: b });
    a.applyEffect('Seq', { source: a });
    expect(on()).toEqual(['GameplayCue.Burning Seq by b @1 x1']);
    a.restoreState(saved);
    expect(on()).toEqual(['GameplayCue.Burning Burn by b @2 x2']);
  });

  test('activeCues: Add contexts at the current time, in the order their first instances became active (§12.4 GetActiveCues)', () => {
    const Z = { name: 'Z', durationPolicy: 'Infinite', gameplayCues: ['GameplayCue.Z', 'GameplayCue.Y'] };
    const A = { name: 'A', durationPolicy: 'Infinite', gameplayCues: ['GameplayCue.A'] };
    const { group, a, b, cues } = setup([Z, A]);
    a.applyEffect('Z', { source: b });
    group.advance(1);
    a.applyEffect('A');
    group.advance(0.5);
    cues();
    // Z became active first: its tags come before A's, in Z's cue list order (Z before Y), not ordinal order.
    expect(a.activeCues()).toEqual([
      { cue: 'GameplayCue.Z', type: 'Add', effect: 'Z', level: 1, at: 1.5, source: b, count: 1 },
      { cue: 'GameplayCue.Y', type: 'Add', effect: 'Z', level: 1, at: 1.5, source: b, count: 1 },
      { cue: 'GameplayCue.A', type: 'Add', effect: 'A', level: 1, at: 1.5, source: a, count: 1 },
    ]);
    expect(cues()).toEqual([]); // reading sends nothing
  });

  test('a RunInMerge re-application fires no cue (§9.6)', () => {
    const { a, cues } = setup([Burn('M', { executionPolicy: 'RunInMerge' })]);
    a.applyEffect('M');
    expect(a.applyEffect('M').outcome).toBe('merged');
    expect(cues()).toEqual(['Add GameplayCue.Burning on a by a (M@0)']);
  });

  test('draining cues or not never changes gameplay state', () => {
    const run = (drain: boolean) => {
      const { group, a, b, cues } = setup([Hit, Burn('Lava')]);
      for (let i = 0; i < 5; i++) {
        a.applyEffect('Hit', { source: b });
        b.applyEffect('Lava');
        group.advance(1);
        if (drain) cues();
      }
      return JSON.stringify([a.captureState(), b.captureState(), a.events, b.events]);
    };
    expect(run(true)).toBe(run(false));
  });
});

describe('Gameplay Cues in the world and the playtest', () => {
  const scriptPath = fileURLToPath(new URL('../../../../games/arena/playtests/cast-fireball.json', import.meta.url));
  const script = () => parseScript(JSON.parse(readFileSync(scriptPath, 'utf8')));
  const world = () => createWorld(loadGame(arenaFiles()).game);

  test('the fireball hit shows the damage effect cue on the goblin it hits, in that observation only', async () => {
    const out = await runScript(script(), createHeadlessHost(world()));
    expect(Object.fromEntries(Object.entries(out).map(([k, s]) => [k, s.cues]))).toEqual({
      start: [], casting: [], 'during-cooldown': [], 'after-cooldown': [],
      hit: [{ tag: 'GameplayCue.Character.Damage', type: 'Execute', instance: 'goblin-1', source: 'player-1', effect: 'SimpleDamageEffect', level: 1, at: expect.closeTo(0.5167, 3) }],
    });
  });

  test('the snapshot lists the cues of the last tick only', () => {
    const w = world();
    const h = createHeadlessHost(w);
    h.set('Mouse.LeftButton', 1);
    let seen: Snapshot | undefined;
    for (let i = 0; i < 60 && !seen; i++) {
      w.advance(1 / 60);
      if (w.getSnapshot().cues.length) seen = w.getSnapshot();
    }
    expect(seen!.cues.map((c) => c.tag)).toEqual(['GameplayCue.Character.Damage']);
    w.advance(1 / 60);
    expect(w.getSnapshot().cues).toEqual([]);
    expect(w.drainCues().map((c) => c.instance)).toEqual(['goblin-1']);
    expect(w.drainCues()).toEqual([]);
  });

  test('the same gameplay fields whether or not anybody drains the cues; byte-identical runs', async () => {
    const strip = (o: Record<string, Snapshot>) => JSON.stringify(Object.values(o).map(({ cues: _c, ...s }) => s));
    const drained = await runScript(script(), createHeadlessHost(world()));
    const h = createHeadlessHost(world());
    const silent: PlaytestHost = { set: h.set, advance: h.advance, snapshot: h.snapshot };
    expect(strip(await runScript(script(), silent))).toBe(strip(drained));
    expect(JSON.stringify(await runScript(script(), createHeadlessHost(world())))).toBe(JSON.stringify(drained));
  });
});
