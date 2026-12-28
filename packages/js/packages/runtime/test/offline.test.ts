// Offline duration advancement (§14.5): a snapshot or a world save moved on by elapsed tick time
// before it is loaded. This runtime discards the missed executions: it returns them and executes none.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import { InvalidSavedStateError } from '../src/errors.ts';
import { ControllerGroup, GameplayController } from '../src/gc/controller.ts';
import { captureController, restoreController, type GCSnapshot } from '../src/persistence.ts';
import { advanceSnapshot, advanceWorldSave } from '../src/offline.ts';
import { createHeadlessHost, createWorld, loadGame, parseScript, runScript } from '../src/index.ts';
import { worldSaveSchemaErrors, snapshotSchemaErrors } from '../src/save-schemas.ts';
import type { WorldSave } from '../src/world-save.ts';
import { arenaFiles } from './helpers.ts';

const mod = (attribute: string, operation: string, magnitude: unknown) => ({ attribute: attribute, operation: operation, magnitude: magnitude });
const effects = [
  { name: 'Buff', durationPolicy: 'HasDuration', duration: 2, grantedTags: ['State.Buffed'], modifiers: [mod('Power', 'Add', 5)] },
  { name: 'Long', durationPolicy: 'HasDuration', duration: 10, modifiers: [mod('Power', 'Add', 1)] },
  { name: 'Aura', durationPolicy: 'Infinite', modifiers: [mod('Power', 'Add', 3)] },
  { name: 'Exact', durationPolicy: 'HasDuration', duration: 3, period: { period: 1 }, modifiers: [mod('Health', 'Add', -1)] },
  { name: 'Drip', durationPolicy: 'Infinite', period: { period: 1 }, modifiers: [mod('Health', 'Add', -1)] },
  { name: 'DripRoll', durationPolicy: 'Infinite', period: { period: 1 }, executions: [{ calculatorClass: 'Roll' }] },
  { name: 'Chain', durationPolicy: 'HasDuration', duration: 1, executionPolicy: 'RunInSequence', grantedTags: ['State.Chained'], modifiers: [mod('Power', 'Add', 1)] },
  { name: 'Stance', durationPolicy: 'HasDuration', duration: 2, executionPolicy: 'RunInSequence', grantedAbilities: [{ abilityClass: 'Zap' }] },
  { name: 'OddSeq', durationPolicy: 'HasDuration', duration: 1, executionPolicy: 'RunInSequence', grantedAbilities: [{ abilityClass: 'Nope' }, { abilityClass: 'Zap' }] },
  { name: 'Pulse', durationPolicy: 'HasDuration', duration: 2, executionPolicy: 'RunInSequence', period: { period: 1, executeOnApplication: true }, modifiers: [mod('Health', 'Add', -1)] },
];
const abilities = [{ name: 'Zap', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Buff' } }] }];
const calculations = { Roll: { execute: (_s: unknown, _t: unknown, c: { rng: { nextInt(a: number, b: number): number } }) => [{ attribute: 'Health', operation: 'Add' as const, magnitude: -c.rng.nextInt(1, 4) }] } };
const make = () => new GameplayController({
  effects, abilities, group: new ControllerGroup({ calculations }),
  attributes: [{ name: 'Power', baseValue: 10 }, { name: 'Health', baseValue: 50, min: 0, max: 100 }],
});
const sets = [{ name: 'Stats', attributes: ['Power', 'Health'] }];
const save = (gc: GameplayController, regions?: { region: string; applied: number[] }[]) =>
  JSON.parse(JSON.stringify(captureController(gc, { ownerActorId: 'me', attributeSets: sets, ...(regions && { regions }) }))) as GCSnapshot;
const regionOptions = { regions: [{ name: 'Pit', tagsEffect: null }] };
const load = (gc: GameplayController, s: unknown) => restoreController(gc, s, { ownerActorId: 'me', attributeSets: sets, ...regionOptions });
const names = (s: GCSnapshot) => s.activeEffects.map((r) => `${r.effectClass}:${r.handle}`);

describe('advanceSnapshot (§14.5)', () => {
  test('elapsed 0 changes nothing and misses nothing; the input is never changed', () => {
    const gc = make();
    gc.applyEffect('Buff');
    gc.applyEffect('Exact');
    gc.advance(0.5);
    const s = save(gc);
    const before = JSON.stringify(s);
    const r = advanceSnapshot(gc, s, 0);
    expect(r).toEqual({ snapshot: s, missed: [], expirations: [] });
    expect(r.snapshot).not.toBe(s);
    advanceSnapshot(gc, s, 5);
    expect(JSON.stringify(s)).toBe(before);
  });

  test.each([[-1], [Number.NaN], [Number.POSITIVE_INFINITY], ['1'], [undefined]])('a bad elapsed (%s) throws a plain Error, not a refusal', (bad) => {
    const gc = make();
    const s = save(gc);
    let err: unknown;
    try { advanceSnapshot(gc, s, bad as number); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(InvalidSavedStateError);
    expect((err as Error).message).toMatch(/^advanceSnapshot: elapsed must be a finite number of tick time >= 0/);
  });

  test('a snapshot a load would refuse for its form is refused; an unknown effect is unknown-reference', () => {
    const gc = make();
    gc.applyEffect('Buff');
    const s = save(gc);
    expect(() => advanceSnapshot(gc, { ...s, version: 9 }, 1)).toThrow(InvalidSavedStateError);
    s.activeEffects[0]!.effectClass = 'Nothing';
    expect(() => advanceSnapshot(gc, s, 1)).toThrow(expect.objectContaining({ reason: 'unknown-reference' }));
  });

  test('a record that expires in the gap is dropped, leaves every Regions entry, and its GrantHandles go with it', () => {
    const gc = make();
    const buff = gc.applyEffect('Buff').handle!;
    const stance = gc.applyEffect('Stance').handle!;
    const long = gc.applyEffect('Long').handle!;
    const s = save(gc, [{ region: 'Pit', applied: [buff, long] }, { region: 'Moat', applied: [stance] }]);
    expect(s.activeEffects[1]!.grantHandles).toEqual(['1']);
    const { snapshot: a } = advanceSnapshot(gc, s, 2.5);
    expect(names(a)).toEqual([`Long:${long}`]);
    expect(a.activeEffects[0]!.remainingDuration).toBe(7.5);
    expect(a.regions).toEqual([{ region: 'Pit', appliedEffects: [String(long)] }, { region: 'Moat', appliedEffects: [] }]);
    expect(a.activeEffects.flatMap((r) => r.grantHandles ?? [])).toEqual([]);
    expect(a.grantedAbilities).toEqual([]);
    expect(a.lastGrantHandle).toBe('1');
    // Exactly at expiry is expired: RemainingDuration <= elapsed.
    expect(names(advanceSnapshot(gc, s, 2).snapshot)).toEqual([`Long:${long}`]);
  });

  test('RunInSequence: the next queued instance starts when the one before it expires; QueueIndex renumbered', () => {
    const gc = make();
    const h = [1, 2, 3, 4].map(() => gc.applyEffect('Chain').handle!);
    gc.advance(0.25);
    const s = save(gc);
    const { snapshot: a } = advanceSnapshot(gc, s, 2);
    // 1 ends at 0.75, 2 runs 0.75 .. 1.75, 3 starts at 1.75 with 0.75 left; 4 waits.
    expect(names(a)).toEqual([`Chain:${h[2]}`, `Chain:${h[3]}`]);
    expect(a.activeEffects.map((r) => r.executionPolicyState)).toEqual([{ queueIndex: 0 }, { queueIndex: 1 }]);
    expect(a.activeEffects[0]!.remainingDuration).toBeCloseTo(0.75, 12);
    expect(a.activeEffects[1]!.remainingDuration).toBe(1);
  });

  test('RunInSequence: instances behind a survivor advance by 0', () => {
    const gc = make();
    gc.applyEffect('Chain');
    gc.applyEffect('Chain');
    gc.applyEffect('Chain');
    const s = save(gc);
    const { snapshot: a } = advanceSnapshot(gc, s, 0.5);
    expect(a.activeEffects.map((r) => [r.remainingDuration, r.executionPolicyState!.queueIndex])).toEqual([[0.5, 0], [1, 1], [1, 2]]);
  });

  test('a record that starts in the gap moves behind the records running at capture, by start time, then the order its predecessor became active', () => {
    const gc = make();
    gc.applyEffect('Stance'); // 1, ends at 2
    gc.applyEffect('Chain'); // 2, ends at 1
    gc.applyEffect('Long'); // 3
    gc.applyEffect('Stance'); // 4 waits, starts at 2
    gc.applyEffect('Chain'); // 5 waits, starts at 1
    const s = save(gc);
    expect(names(s)).toEqual(['Stance:1', 'Chain:2', 'Long:3', 'Stance:4', 'Chain:5']);
    const { snapshot: a } = advanceSnapshot(gc, s, 2.5);
    expect(names(a)).toEqual(['Long:3', 'Stance:4']);
    // At 1.5 Chain 5 (started at 1) runs, ahead of Stance 4, which still waits.
    const { snapshot: b } = advanceSnapshot(gc, s, 1.5);
    expect(names(b)).toEqual(['Stance:1', 'Long:3', 'Chain:5', 'Stance:4']);
    expect(b.activeEffects.map((r) => r.executionPolicyState?.queueIndex)).toEqual([0, undefined, 0, 1]);
    // Two that start at the same time: Chain 1 became active before OddSeq 2, so Chain 3 starts first.
    const same = make();
    same.applyEffect('Chain'); same.applyEffect('OddSeq'); same.applyEffect('Chain'); same.applyEffect('OddSeq');
    const t = save(same);
    expect(names(advanceSnapshot(same, t, 1.5).snapshot)).toEqual(['Chain:3', 'OddSeq:4']);
  });

  test('a record that starts gets an ActivationOrder above the snapshot\'s only when the running records carry one', () => {
    const gc = make();
    gc.applyEffect('Chain');
    gc.applyEffect('Long');
    gc.applyEffect('Chain');
    const s = save(gc);
    expect(advanceSnapshot(gc, s, 1.5).snapshot.activeEffects.map((r) => r.activationOrder)).toEqual([undefined, undefined]);
    s.activeEffects[0]!.activationOrder = 4;
    s.activeEffects[1]!.activationOrder = 9;
    const a = advanceSnapshot(gc, s, 1.5).snapshot;
    expect(a.activeEffects.map((r) => [r.effectClass, r.activationOrder])).toEqual([['Long', 9], ['Chain', 10]]);
  });

  test('a record that starts makes its grants: handles above LastGrantHandle, only the entries the runtime grants, and LastGrantHandle moves', () => {
    const gc = make();
    gc.grantAbility('Zap'); // 1
    gc.applyEffect('Stance'); // grant 2
    gc.applyEffect('Stance'); // waits
    gc.applyEffect('OddSeq'); // grants 3 (Nope is refused)
    gc.applyEffect('OddSeq'); // waits
    gc.applyEffect('Chain');
    gc.applyEffect('Chain'); // waits, grants nothing
    const s = save(gc);
    expect(s.lastGrantHandle).toBe('3');
    const { snapshot: a } = advanceSnapshot(gc, s, 1.5);
    // OddSeq 2 starts at 1, Chain 2 at 1 (OddSeq 1 became active before Chain 1), Stance 2 still waits.
    expect(a.activeEffects.map((r) => [r.effectClass, r.grantHandles])).toEqual([['Stance', ['2']], ['OddSeq', ['4']], ['Chain', undefined], ['Stance', undefined]]);
    expect(a.lastGrantHandle).toBe('4');
    // Absent LastGrantHandle: above the greatest grant handle of the snapshot.
    const t = structuredClone(s);
    delete t.lastGrantHandle;
    t.grantedAbilities = [];
    expect(advanceSnapshot(gc, t, 1.5).snapshot.activeEffects[1]!.grantHandles).toEqual(['4']);
    const u = structuredClone(t);
    u.activeEffects.find((r) => r.effectClass === 'OddSeq' && r.grantHandles)!.grantHandles = ['2'];
    u.activeEffects.find((r) => r.effectClass === 'Stance' && r.grantHandles)!.grantHandles = ['1'];
    const ua = advanceSnapshot(gc, u, 1.5).snapshot;
    expect(ua.activeEffects[1]!.grantHandles).toEqual(['3']);
    expect(ua.lastGrantHandle).toBe('3');
  });

  test('a record that starts and ends in the gap took its grant handles: the next starter is above them', () => {
    const gc = make();
    gc.applyEffect('Stance'); // grant 1
    gc.applyEffect('Stance'); // starts at 2 with grant 2, ends at 4
    gc.applyEffect('Stance'); // starts at 4 with grant 3
    const { snapshot: a } = advanceSnapshot(gc, save(gc), 5);
    expect(a.activeEffects.map((r) => r.grantHandles)).toEqual([['3']]);
    expect(a.lastGrantHandle).toBe('3');
  });

  test('an advance by more than 0 writes both last handles as the document as given defaults them, 0 staying absent', () => {
    const gc = make();
    gc.applyEffect('Aura'); // handle 1
    gc.applyEffect('Stance'); // handle 2, grant 1; expires at 2
    const s = save(gc);
    delete s.lastEffectHandle;
    delete s.lastGrantHandle;
    const { snapshot: a } = advanceSnapshot(gc, s, 3);
    // The Stance record held both greatest handles and is gone: the defaults of `a` would be 1 and 0.
    expect(names(a)).toEqual(['Aura:1']);
    expect([a.lastEffectHandle, a.lastGrantHandle]).toEqual(['2', '1']);
    // Restored, the next application and the next grant take handles never used before.
    const gc2 = make();
    load(gc2, a);
    expect(gc2.applyEffect('Long').handle).toBe(3);
    expect(gc2.grantAbility('Zap')).toBe(2);
    // A document with no handle at all writes neither; an advance by 0 adds neither.
    const empty = save(make());
    delete empty.lastEffectHandle;
    delete empty.lastGrantHandle;
    const e = advanceSnapshot(gc, empty, 1).snapshot;
    expect([e.lastEffectHandle, e.lastGrantHandle]).toEqual([undefined, undefined]);
    const z = advanceSnapshot(gc, s, 0).snapshot;
    expect([z.lastEffectHandle, z.lastGrantHandle]).toEqual([undefined, undefined]);
  });

  test('periodic executions due while it ran, one due exactly at expiry included; PeriodElapsed stays below the Period', () => {
    const gc = make();
    gc.applyEffect('Exact'); // executions at 1, 2, 3; expires at 3
    gc.advance(0.5);
    const s = save(gc);
    expect(s.activeEffects[0]!.periodicState).toEqual({ periodElapsed: 0.5, executionCount: 0 });
    const short = advanceSnapshot(gc, s, 1.75);
    expect(short.missed.map((m) => [m.FirstAt, m.Period, m.Count, m.OnApplication])).toEqual([[0.5, 1, 2, false]]);
    expect(short.snapshot.activeEffects[0]!.periodicState).toEqual({ periodElapsed: 0.25, executionCount: 0 });
    const all = advanceSnapshot(gc, s, 10);
    expect(all.missed.map((m) => [m.FirstAt, m.Count])).toEqual([[0.5, 3]]);
    expect(all.missed[0]!.Owner).toBe('me');
    expect(all.missed[0]!.Record).toEqual(s.activeEffects[0]);
    expect(all.snapshot.activeEffects).toEqual([]);
    // An Infinite periodic effect lands on a boundary: PeriodElapsed is 0, not the Period.
    const d = make();
    d.applyEffect('Drip');
    expect(advanceSnapshot(d, save(d), 3).snapshot.activeEffects[0]!.periodicState).toEqual({ periodElapsed: 0, executionCount: 0 });
  });

  test('missed executions are chronological, ties in activation order; a starter\'s execution on application is listed at its start', () => {
    const gc = make();
    gc.applyEffect('Pulse'); // starts 0, executes at 1 and 2, ends at 2
    gc.applyEffect('Drip'); // executes at 1, 2, 3 ...
    gc.applyEffect('Pulse'); // starts at 2: on application at 2, then 3
    gc.advance(0.5);
    const s = save(gc);
    const { missed } = advanceSnapshot(gc, s, 2);
    // One entry per instance, in the order the instances became active.
    expect(missed.map((m) => [m.Record.handle, m.FirstAt, m.Count, m.OnApplication])).toEqual([
      ['1', 0.5, 2, false], ['2', 0.5, 2, false], ['3', 1.5, 1, true],
    ]);
  });

  test('discarded, by design: ExecutionCount and every Stream stay as saved', () => {
    const gc = make();
    gc.applyEffect('DripRoll');
    gc.advance(1.5);
    const s = save(gc);
    const { snapshot: a, missed } = advanceSnapshot(gc, s, 4);
    expect(missed.map((m) => m.Count)).toEqual([4]);
    expect(a.activeEffects[0]!.periodicState!.executionCount).toBe(s.activeEffects[0]!.periodicState!.executionCount);
    expect(a.activeEffects[0]!.stream).toEqual(s.activeEffects[0]!.stream);
  });

  test('the advanced snapshot validates against gc_snapshot.json and loads', () => {
    const gc = make();
    gc.grantAbility('Zap');
    gc.applyEffect('Stance'); gc.applyEffect('Stance'); gc.applyEffect('Exact'); gc.applyEffect('Chain'); gc.applyEffect('Chain');
    gc.advance(0.5);
    const { snapshot: a } = advanceSnapshot(gc, save(gc), 2);
    expect(snapshotSchemaErrors(a)).toBeUndefined();
    expect(() => load(make(), a)).not.toThrow();
  });
  test('due times compare as instants: a 0.3 s effect with a 0.1 s Period lists 3; an Infinite one lands on PeriodElapsed 0', () => {
    const fx = [
      { name: 'Tick', durationPolicy: 'HasDuration', duration: 0.3, period: { period: 0.1 }, modifiers: [mod('Health', 'Add', -1)] },
      { name: 'Beat', durationPolicy: 'Infinite', period: { period: 0.1 }, modifiers: [mod('Health', 'Add', -1)] },
    ];
    const mk = () => new GameplayController({ effects: fx, attributes: [{ name: 'Power', baseValue: 10 }, { name: 'Health', baseValue: 50 }] });
    const t = mk();
    t.applyEffect('Tick');
    const a = advanceSnapshot(t, save(t), 0.3);
    expect(a.missed.map((m) => [m.FirstAt, m.Count])).toEqual([[0.1, 3]]);
    expect(a.snapshot.activeEffects).toEqual([]);
    const b = mk();
    b.applyEffect('Beat');
    const r = advanceSnapshot(b, save(b), 0.3);
    expect(r.missed.map((m) => m.Count)).toEqual([3]);
    expect(r.snapshot.activeEffects[0]!.periodicState!.periodElapsed).toBe(0);
    const fresh = mk();
    load(fresh, r.snapshot);
    fresh.advance(0.1 - 1e-6);
    expect(fresh.baseValue('Health')).toBe(50);
    fresh.advance(2e-6);
    expect(fresh.baseValue('Health')).toBe(49);
  });

  test('thirty days of a Period of 1 is one entry, not 2.6 million', () => {
    const gc = make();
    gc.applyEffect('Drip');
    const start = performance.now();
    const { missed, snapshot } = advanceSnapshot(gc, save(gc), 30 * 24 * 3600);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(missed.map((m) => [m.FirstAt, m.Period, m.Count, m.OnApplication])).toEqual([[1, 1, 2592000, false]]);
    expect(snapshot.activeEffects[0]!.periodicState!.periodElapsed).toBe(0);
  });

  test('CaptureTimestamp: written from the caller\'s reading, removed without one, kept by an advance of 0', () => {
    const gc = make();
    gc.applyEffect('Buff');
    const s = JSON.parse(JSON.stringify(captureController(gc, { ownerActorId: 'me', attributeSets: sets, captureTimestamp: 1000 }))) as GCSnapshot;
    expect('captureTimestamp' in advanceSnapshot(gc, s, 5).snapshot).toBe(false);
    expect(advanceSnapshot(gc, s, 5, { captureTimestamp: 1600 }).snapshot.captureTimestamp).toBe(1600);
    expect(advanceSnapshot(gc, s, 0).snapshot.captureTimestamp).toBe(1000);
    expect(() => advanceSnapshot(gc, s, 5, { captureTimestamp: Number.NaN })).toThrow(/captureTimestamp must be a finite number/);
  });

  test('refused as a load refuses it, also by 0; the restore options, when given, are checked too', () => {
    const gc = make();
    gc.applyEffect('Exact');
    const s = save(gc);
    const bad = structuredClone(s);
    bad.activeEffects[0]!.periodicState!.periodElapsed = 1;
    expect(() => advanceSnapshot(gc, bad, 0)).toThrow(expect.objectContaining({ reason: 'content-mismatch' }));
    expect(() => advanceSnapshot(gc, s, 1, { load: { ownerActorId: 'you', attributeSets: sets } })).toThrow(expect.objectContaining({ reason: 'unknown-reference' }));
    expect(() => advanceSnapshot(gc, s, 1, { load: { ownerActorId: 'me', attributeSets: sets } })).not.toThrow();
    // A stale copy is no refusal: value-mismatch needs a restored world.
    const stale = structuredClone(s);
    stale.attributeSets[0]!.attributes[0]!.currentValue = 999;
    expect(() => advanceSnapshot(gc, stale, 0)).not.toThrow();
  });

  test('the window is checked on the advance clock 0, not the controller\'s time; a restore checks it on its own clock', () => {
    const source = make();
    source.applyEffect('Drip');
    const s = save(source);
    expect(s.activeEffects[0]!.periodicState).toEqual({ periodElapsed: 0, executionCount: 0 });
    const gc = make();
    gc.advance(1e12);
    expect(() => advanceSnapshot(gc, s, 0)).not.toThrow();
    expect(() => advanceSnapshot(gc, s, 0, { load: { ownerActorId: 'me', attributeSets: sets } })).not.toThrow();
    // At 1e12 the time resolution is 1, not below the Period: the restore there is refused.
    expect(() => load(gc, s)).toThrow(expect.objectContaining({ reason: 'clock-mismatch' }));
  });

  test('the window is also checked on the clock each run ends at: a huge elapsed is refused, and terminates, unless the record expires first', () => {
    const gc = make();
    gc.applyEffect('Drip');
    const s = save(gc);
    const started = Date.now();
    expect(() => advanceSnapshot(gc, s, 1e18)).toThrow(expect.objectContaining({ reason: 'clock-mismatch' }));
    expect(Date.now() - started).toBeLessThan(1000);
    // Exact expires at 3, where the clock holds its Period: its run ends there, not at 1e18.
    const exact = make();
    exact.applyEffect('Exact');
    const { snapshot, missed } = advanceSnapshot(exact, save(exact), 1e18);
    expect(snapshot.activeEffects).toEqual([]);
    expect(missed.map((m) => m.Count)).toEqual([3]);
  });

  test('equal start times in one snapshot follow the order their predecessors became active, not the snapshot order', () => {
    // A and B: RunInSequence, Override on Speed at one Priority. At 10 the first B and the second A
    // expire; B became active first, so its successor starts first and the third A starts last.
    const fx = [
      { name: 'A', durationPolicy: 'HasDuration', duration: 5, executionPolicy: 'RunInSequence', modifiers: [mod('Speed', 'Override', 10)] },
      { name: 'B', durationPolicy: 'HasDuration', duration: 10, executionPolicy: 'RunInSequence', modifiers: [mod('Speed', 'Override', 20)] },
    ];
    const speed = [{ name: 'Stats', attributes: ['Speed'] }];
    const mk = () => {
      const gc = new GameplayController({ effects: fx, attributes: [{ name: 'Speed', baseValue: 1 }] });
      for (const e of ['A', 'B', 'A', 'A', 'B']) gc.applyEffect(e);
      gc.advance(1);
      return gc;
    };
    const snap = (gc: GameplayController) => JSON.parse(JSON.stringify(captureController(gc, { ownerActorId: 'me', attributeSets: speed }))) as GCSnapshot;
    const live = mk();
    live.advance(10);
    const offline = mk();
    const { snapshot: a } = advanceSnapshot(offline, snap(offline), 10);
    expect(a.activeEffects.map((r) => r.effectClass)).toEqual(['B', 'A']);
    const fresh = new GameplayController({ effects: fx, attributes: [{ name: 'Speed', baseValue: 1 }] });
    restoreController(fresh, a, { ownerActorId: 'me', attributeSets: speed });
    expect(fresh.currentValue('Speed')).toBe(10);
    expect(fresh.currentValue('Speed')).toBe(live.currentValue('Speed'));
    expect(snap(fresh)).toEqual(snap(live));
  });
});

describe('offline against live: the same time advanced offline before the load, or live', () => {
  test('timers, expiry, a sequence that moves on with its grants, a region effect that expires: the same state', () => {
    const scene = () => {
      const gc = make();
      gc.grantAbility('Zap');
      const pit = gc.applyEffect('Buff').handle!; // a region applied it; ends at 2
      gc.applyEffect('Long');
      gc.applyEffect('Aura');
      // Three Chains: the third starts at 2 with the second Stance, an equal start time; Stance 1
      // became active first, so its successor starts first, live and offline.
      for (let i = 0; i < 3; i++) gc.applyEffect('Chain');
      for (let i = 0; i < 3; i++) gc.applyEffect('Stance');
      gc.advance(0.25);
      return { gc, pit };
    };
    const regions = (pit: number) => [{ region: 'Pit', applied: [pit] }];
    const live = scene();
    live.gc.advance(2.5);
    const expected = save(live.gc, regions(live.pit));

    const offline = scene();
    const s = save(offline.gc, regions(offline.pit));
    const { snapshot: a, missed } = advanceSnapshot(offline.gc, s, 2.5);
    expect(missed).toEqual([]);
    const fresh = make();
    load(fresh, a);
    const after = save(fresh, a.regions!.map((m) => ({ region: m.region, applied: m.appliedEffects.map(Number) })));
    const round = (x: GCSnapshot) => JSON.parse(JSON.stringify(x, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e9) / 1e9 : v)));
    expect(round(after)).toEqual(round(expected));
    expect(after.regions).toEqual([{ region: 'Pit', appliedEffects: [] }]);
    // The advanced document itself: the same, but for the Current Value copies it leaves out once a record ended or started.
    const noCopies = structuredClone(expected);
    for (const set of noCopies.attributeSets) for (const x of set.attributes) delete x.currentValue;
    expect(round(a)).toEqual(round(noCopies));
    expect(fresh.grantedAbilities()).toEqual(live.gc.grantedAbilities());
    expect(fresh.currentValue('Power')).toBe(live.gc.currentValue('Power'));
  });

  test('differs by design (missed executions discarded): a periodic effect keeps its Base Value and ExecutionCount', () => {
    const live = make();
    live.applyEffect('Drip');
    const offline = make();
    offline.applyEffect('Drip');
    const s = save(offline);
    live.advance(3.5);
    const { snapshot: a, missed } = advanceSnapshot(offline, s, 3.5);
    expect(missed.map((m) => [m.FirstAt, m.Count])).toEqual([[1, 3]]);
    load(offline, a);
    expect(live.baseValue('Health')).toBe(47);
    expect(offline.baseValue('Health')).toBe(50);
    // The phase is the same: both execute next 0.5 later.
    live.advance(0.5); offline.advance(0.5);
    expect(offline.baseValue('Health')).toBe(49);
    expect(live.baseValue('Health')).toBe(46);
  });
});

describe('advanceWorldSave (§14.5, §14.6 rule 4)', () => {
  const chain = { path: 'entities/chain.yaml', text: [
    '$schema: https://ugas.jbltx.com/v1.0.0-draft.31/schemas/gameplay_effect.json', 'name: ChainEffect', 'durationPolicy: HasDuration', 'duration: { type: ScalableFloat, value: 1 }', 'executionPolicy: RunInSequence',
    'modifiers:', '  - attribute: Health', '    operation: Add', '    magnitude: { type: ScalableFloat, value: -1 }', '',
  ].join('\n') };
  const slow = { path: 'entities/slow.yaml', text: chain.text.replace('name: ChainEffect', 'name: SlowEffect').replace('value: 1 }', 'value: 2 }') };
  const slower = { path: 'entities/slower.yaml', text: chain.text.replace('name: ChainEffect', 'name: SlowerEffect').replace('value: 1 }', 'value: 2.25 }') };
  const regen = { path: 'entities/regen.yaml', text: [
    '$schema: https://ugas.jbltx.com/v1.0.0-draft.31/schemas/gameplay_effect.json', 'name: RegenEffect', 'durationPolicy: Infinite', 'period: { period: 1 }',
    'modifiers:', '  - attribute: Health', '    operation: Add', '    magnitude: { type: ScalableFloat, value: 1 }', '',
  ].join('\n') };
  const game = () => loadGame([...arenaFiles(), chain, slow, slower, regen]).game;
  const setup = (goblin = 'SlowEffect') => {
    const w = createWorld(game());
    const p = w.controller('player-1'), g = w.controller('goblin-1');
    g.applyEffect(goblin); g.applyEffect(goblin); g.applyEffect(goblin);
    p.applyEffect('ChainEffect'); p.applyEffect('ChainEffect'); p.applyEffect('ChainEffect');
    w.advance(0.5);
    return w;
  };
  const text = (w: ReturnType<typeof createWorld>) => JSON.parse(JSON.stringify(w.save())) as WorldSave;

  test('every snapshot by the same elapsed, Time moves; starters take ActivationOrder by start time, then the order their predecessors became active', () => {
    const s = text(setup());
    expect(s.instances.map((i) => i.snapshot.activeEffects.map((r) => r.activationOrder))).toEqual([[1, undefined, undefined], [0, undefined, undefined], []]);
    const { save: a } = advanceWorldSave(game(), s, 2);
    expect(a.time).toBe(2.5);
    expect(a.extensions).toEqual(s.extensions);
    // player-1: chain 2 starts at 0.5, chain 3 at 1.5; goblin-1: slow 2 starts at 1.5. At 1.5, goblin-1's
    // slow 1 (ActivationOrder 0) expires before player-1's chain 2 (2), so slow 2 starts first.
    expect(a.instances.map((i) => i.snapshot.activeEffects.map((r) => [r.handle, r.activationOrder, r.executionPolicyState?.queueIndex]))).toEqual([
      [['3', 4, 0]], [['2', 3, 0], ['3', undefined, 1]], [],
    ]);
    expect(worldSaveSchemaErrors(a)).toBeUndefined();
    // At 1, chain 2 has started (2) and chain 3 still waits (none).
    expect(advanceWorldSave(game(), s, 1).save.instances[0]!.snapshot.activeEffects.map((r) => r.activationOrder)).toEqual([2, undefined]);
    expect(advanceWorldSave(game(), s, 0)).toEqual({ save: s, missed: [], expirations: [] });
    expect(() => advanceWorldSave(game(), s, -1)).toThrow(/^advanceWorldSave: elapsed must be/);
  });

  test('a world advanced offline and loaded saves as the same world advanced live', () => {
    const live = setup('SlowerEffect');
    live.advance(2);
    const expected = text(live);
    const { save: a } = advanceWorldSave(game(), text(setup('SlowerEffect')), 2);
    const fresh = createWorld(game());
    fresh.load(a);
    const got = text(fresh);
    // The tick count is an extension of this runtime: offline time is no tick.
    expect({ ...got, extensions: undefined }).toEqual({ ...expected, extensions: undefined });
  });

  test('equal start times across a world: as live, the starts follow the order their predecessors became active', () => {
    // goblin-1's first SlowEffect became active before player-1's second ChainEffect: both end at
    // 1.5, so the goblin's next instance starts first, live and offline. Instances order plays no part.
    const live = setup();
    live.advance(2);
    const expected = text(live);
    expect(expected.instances.map((i) => i.snapshot.activeEffects.map((r) => r.activationOrder))).toEqual([[1], [0, undefined], []]);
    const { save: a } = advanceWorldSave(game(), text(setup()), 2);
    const fresh = createWorld(game());
    fresh.load(a);
    expect({ ...text(fresh), extensions: undefined }).toEqual({ ...expected, extensions: undefined });
  });

  test('CurrentValue copies: one record ended anywhere removes them from every snapshot; none ended keeps them all', () => {
    const w = createWorld(game());
    w.controller('player-1').applyEffect('ChainEffect');
    const s = text(w);
    const copies = (x: WorldSave) => x.instances.flatMap((i) => i.snapshot.attributeSets.flatMap((set) => set.attributes.filter((at) => at.currentValue !== undefined))).length;
    expect(copies(s)).toBeGreaterThan(0);
    expect(copies(advanceWorldSave(game(), s, 0.5).save)).toBe(copies(s));
    const { save: a } = advanceWorldSave(game(), s, 2);
    expect(copies(a)).toBe(0);
    expect(() => createWorld(game()).load(a)).not.toThrow();
  });

  test('CaptureTimestamp is the reading the caller gives, removed when none is given, on the save and every snapshot; an advance by 0 keeps it', () => {
    const w = createWorld(game());
    const s = JSON.parse(JSON.stringify(w.save({ captureTimestamp: 1000 }))) as WorldSave;
    const stamps = (x: WorldSave) => [x.captureTimestamp, ...x.instances.map((i) => i.snapshot.captureTimestamp)];
    expect(stamps(advanceWorldSave(game(), s, 5).save).every((t) => t === undefined)).toBe(true);
    expect(stamps(advanceWorldSave(game(), s, 5, { captureTimestamp: 1600 }).save).every((t) => t === 1600)).toBe(true);
    expect(stamps(advanceWorldSave(game(), s, 0, { captureTimestamp: 1600 }).save).every((t) => t === 1000)).toBe(true);
  });

  test('refused as a load refuses it, also by 0: an unknown scene, a record a load refuses', () => {
    const s = text(setup());
    expect(() => advanceWorldSave(game(), { ...s, scene: 'Nowhere' }, 0)).toThrow(expect.objectContaining({ reason: 'unknown-reference' }));
    const bad = structuredClone(s);
    bad.instances[0]!.snapshot.activeEffects[0]!.durationPolicy = 'Infinite';
    delete bad.instances[0]!.snapshot.activeEffects[0]!.remainingDuration;
    expect(() => advanceWorldSave(game(), bad, 0)).toThrow(expect.objectContaining({ reason: 'content-mismatch' }));
  });

  test('a load\'s expectedTime is compared with the save\'s time before the advance, so a large elapsed hides no mismatch', () => {
    const w = createWorld(game());
    w.advance(1);
    const s = text(w);
    expect(s.time).toBe(1);
    expect(() => createWorld(game()).load(s, { expectedTime: 2, elapsed: 1e12 })).toThrow(expect.objectContaining({ reason: 'clock-mismatch' }));
    expect(() => createWorld(game()).load(s, { expectedTime: 2, elapsed: 0 })).toThrow(expect.objectContaining({ reason: 'clock-mismatch' }));
    const fresh = createWorld(game());
    fresh.load(s, { expectedTime: 1, elapsed: 1e12 });
    expect(text(fresh).time).toBe(1e12 + 1);
    expect(() => createWorld(game()).load(s, { expectedTime: Number.NaN, elapsed: 1 })).toThrow(/expectedTime must be a finite number/);
  });

  test('a mismatched expectedTime is refused before the advance runs, whatever elapsed', () => {
    const w = createWorld(game());
    w.controller('player-1').applyEffect('RegenEffect');
    w.advance(0.5);
    const s = text(w);
    const started = Date.now();
    expect(() => createWorld(game()).load(s, { expectedTime: s.time + 1, elapsed: 1e18 })).toThrow(expect.objectContaining({ reason: 'clock-mismatch' }));
    expect(Date.now() - started).toBeLessThan(1000);
  });

  test('an advance whose end clock cannot hold a running Period is refused before the load, and terminates', () => {
    const w = createWorld(game());
    w.controller('player-1').applyEffect('RegenEffect');
    w.advance(0.5);
    const s = text(w);
    const started = Date.now();
    expect(() => advanceWorldSave(game(), s, 1e18)).toThrow(expect.objectContaining({ reason: 'clock-mismatch' }));
    const into = createWorld(game());
    const before = JSON.stringify(into.save());
    let loads = 0;
    into.subscribeLoad(() => loads++);
    expect(() => into.load(s, { expectedTime: s.time, elapsed: 1e18 })).toThrow(expect.objectContaining({ reason: 'clock-mismatch' }));
    expect(() => into.load(s, { elapsed: 1e18 })).toThrow(expect.objectContaining({ reason: 'clock-mismatch' }));
    expect(Date.now() - started).toBeLessThan(1000);
    expect(JSON.stringify(into.save())).toBe(before);
    expect(loads).toBe(0);
    // Within the window the same advance is accepted.
    into.load(s, { expectedTime: s.time, elapsed: 1e6 });
    expect(text(into).time).toBe(s.time + 1e6);
  });

  test('the missed executions of every instance, chronological, each naming its instance', () => {
    const w = createWorld(game());
    w.controller('goblin-1').applyEffect('LavaBurnEffect');
    w.controller('player-1').applyEffect('LavaBurnEffect');
    w.advance(0.25);
    const { missed } = advanceWorldSave(game(), text(w), 2);
    expect(missed.map((m) => [m.Owner, m.FirstAt, m.Count])).toEqual([['goblin-1', 0.75, 2], ['player-1', 0.75, 2]]);
  });
});

describe('using it: the playtest load step and the CLI', () => {
  test('a load step with elapsed advances the save before loading it', async () => {
    const script = parseScript({ steps: [
      { set: { 'Key.S': 1 } }, { advance: 1.6 }, { set: { 'Key.S': 0 } }, { save: 'in' },
      { load: 'in' }, { observe: 'plain' }, { load: 'in', elapsed: 3 }, { observe: 'later' },
    ] });
    const out = await runScript(script, createHeadlessHost(createWorld(loadGame(arenaFiles()).game)));
    expect(out.later!.time).toBeCloseTo(out.plain!.time + 3, 9);
    expect(() => parseScript({ steps: [{ save: 'a' }, { load: 'a', elapsed: -1 }] })).toThrow('steps[1].elapsed: must be a non-negative number of seconds');
    expect(() => parseScript({ steps: [{ save: 'a' }, { load: 'a', elapsed: 1, x: 1 }] })).toThrow();
  });

  test('world.load with elapsed loads the save advanced by it, as the headless host does', () => {
    const g = loadGame(arenaFiles()).game;
    const w = createWorld(g);
    w.controller('player-1').applyEffect('LavaBurnEffect');
    w.advance(0.25);
    const saved = JSON.parse(JSON.stringify(w.save()));
    const host = createHeadlessHost(createWorld(g));
    host.load(saved, { elapsed: 2 });
    w.load(saved, { elapsed: 2 });
    expect(w.save()).toEqual(host.save());
    expect(w.getSnapshot().time).toBeCloseTo(0.25 + 2, 9);
    expect(() => w.load(saved, { elapsed: -1 })).toThrow(/^advanceWorldSave: elapsed must be/);
  });

  const pkg = fileURLToPath(new URL('..', import.meta.url));
  const arena = fileURLToPath(new URL('../../../games/arena', import.meta.url));
  const tmp = mkdtempSync(join(tmpdir(), 'ugas-offline-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  const cli = (args: string[]) => {
    const r = spawnSync(process.execPath, ['src/node/cli.ts', ...args], { cwd: pkg, encoding: 'utf8' });
    return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null };
  };

  test('--elapsed advances the --load save; a bad value or one without --load fails', () => {
    const file = join(tmp, 'save.json');
    const w = createWorld(loadGame(arenaFiles()).game);
    w.advance(0.5);
    writeFileSync(file, JSON.stringify(w.save()));
    const r = cli(['play', arena, '--load', file, '--elapsed', '4']);
    expect(r.code).toBe(0);
    expect(r.out.observations.initial.time).toBe(4.5);
    expect(cli(['play', arena, '--load', file, '--elapsed', '-2'])).toMatchObject({ code: 1, out: { ok: false } });
    expect(cli(['play', arena, '--elapsed', '2'])).toMatchObject({ code: 1, out: { ok: false, error: '--elapsed needs --load' } });
  }, 30_000);
});
