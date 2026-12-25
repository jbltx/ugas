// State persistence (§14): the GCSnapshot of one controller, its rules, the world save, and every refusal.
import { describe, expect, test } from 'vitest';
import { errorCode, InvalidSavedStateError } from '../src/errors.ts';
import { ControllerGroup, GameplayController } from '../src/gc/controller.ts';
import {
  captureController, restoreController, SAVE_VERSION,
  type ActiveEffectRecord, type GCSnapshot, type RestoreOptions,
} from '../src/persistence.ts';
import { createWorld, loadGame } from '../src/index.ts';
import { AnchorStore } from '../src/anchors.ts';
import type { Game } from '../src/game.ts';
import { saveWorld, type WorldState } from '../src/world-save.ts';
import { controllerFromConfig } from '../src/gc/from-config.ts';
import { arenaFiles } from './helpers.ts';

const mod = (attribute: string, operation: string, magnitude: unknown) => ({ attribute: attribute, operation: operation, magnitude: magnitude });
const ab = (backing: string, extra: Record<string, unknown> = {}) => ({ type: 'AttributeBased', backingAttribute: backing, ...extra });
const effects = [
  { name: 'Buff', durationPolicy: 'HasDuration', duration: 2, grantedTags: ['State.Buffed'], modifiers: [mod('Power', 'Add', 5)] },
  { name: 'Poison', durationPolicy: 'HasDuration', duration: 3.5, period: { period: 1, executeOnApplication: true }, modifiers: [mod('Health', 'Add', -1)] },
  { name: 'Exact', durationPolicy: 'HasDuration', duration: 3, period: { period: 1 }, modifiers: [mod('Health', 'Add', -1)] },
  { name: 'Chain', durationPolicy: 'HasDuration', duration: 1, executionPolicy: 'RunInSequence', grantedTags: ['State.Chained'], modifiers: [mod('Power', 'Add', 1)] },
  { name: 'Stack', durationPolicy: 'HasDuration', duration: 4, executionPolicy: 'RunInMerge', modifiers: [mod('Power', 'Add', 2)] },
  { name: 'Hit', durationPolicy: 'Instant', modifiers: [mod('Health', 'Add', -5)] },
  { name: 'Aura', durationPolicy: 'Infinite', modifiers: [mod('Health', 'Add', ab('Power'))] },
  { name: 'Frozen', durationPolicy: 'Infinite', modifiers: [mod('Health', 'Add', ab('Power', { snapshot: true }))] },
  { name: 'Cap', durationPolicy: 'Infinite', modifiers: [mod('Health', 'Add', 1000)] },
  { name: 'Cool', durationPolicy: 'HasDuration', duration: 2, grantedTags: ['Cooldown.Wait'] },
  { name: 'Flip', durationPolicy: 'Infinite', modifiers: [mod('Power', 'Multiply', -1)] },
  { name: 'ShineA', durationPolicy: 'HasDuration', duration: 1, gameplayCues: ['GameplayCue.Shine'] },
  { name: 'ShineB', durationPolicy: 'HasDuration', duration: 3, gameplayCues: ['GameplayCue.Shine'] },
  { name: 'Glow', durationPolicy: 'Infinite', gameplayCues: ['GameplayCue.Glow'] },
  { name: 'Loop', durationPolicy: 'Infinite', modifiers: [mod('Power', 'Add', ab('Health'))] },
  { name: 'Leech', durationPolicy: 'Infinite', modifiers: [mod('Health', 'Add', ab('Power'))] },
  { name: 'Pass', durationPolicy: 'Infinite', modifiers: [mod('Power', 'Add', ab('Power'))] },
];
const task = (type: string, params: Record<string, unknown>) => ({ type, params });
const abilities = [
  { name: 'Wait', cooldown: 'Cool', tasks: [task('WaitGameplayEvent', { eventTag: 'Event.Never' })], activationOwnedTags: ['State.Busy'] },
  { name: 'Zap', tasks: [task('ApplyEffectToOwner', { effectClass: 'Buff' })] },
  // Applies Cap and Buff, waits, then removes Cap: a cancel while waiting removes Cap (§10.7 rule 5).
  { name: 'Hold', tasks: [task('ApplyEffectToOwner', { effectClass: 'Cap' }), task('ApplyEffectToOwner', { effectClass: 'Buff' }),
    task('WaitGameplayEvent', { eventTag: 'Event.Go' }), task('RemoveEffectFromOwner', { effectClass: 'Cap' })], activationOwnedTags: ['State.Holding'] },
];
const make = (group = new ControllerGroup(), power = 10) => new GameplayController({
  group, effects, abilities, ownedTags: ['State.Alive'],
  attributes: [{ name: 'Power', baseValue: power }, { name: 'Health', baseValue: 50, min: 0, max: 100 }],
});
const sets = [{ name: 'Stats', attributes: ['Power', 'Health'] }];
const save = (gc: GameplayController, id = 'me', extra: Partial<Parameters<typeof captureController>[1]> = {}) =>
  JSON.parse(JSON.stringify(captureController(gc, { ownerActorId: id, attributeSets: sets, ...extra }))) as GCSnapshot;
const load = (gc: GameplayController, s: unknown, extra: Partial<RestoreOptions> = {}) => restoreController(gc, s, { ownerActorId: 'me', attributeSets: sets, ...extra });
const view = (gc: GameplayController) => ({
  power: gc.currentValue('Power'), health: gc.currentValue('Health'), base: gc.baseValue('Health'),
  tags: Object.fromEntries(gc.explicitTags()), active: gc.activeEffects().map((e) => e.effect).sort(), grants: gc.grantedAbilities(),
});
const record = (s: GCSnapshot, name: string) => s.activeEffects.find((r) => r.effectClass === name)!;

describe('§14.2 the snapshot', () => {
  test('has Version, the owner, the components and no tag field; Current Values are a copy', () => {
    const gc = make();
    gc.applyEffect('Buff');
    gc.grantAbility('Wait', { level: 2, inputId: 'Fire' });
    const s = save(gc, 'me', { captureTimestamp: 1234 });
    expect(Object.keys(s).sort()).toEqual(['activeEffects', 'attributeSets', 'captureTimestamp', 'grantedAbilities', 'lastEffectHandle', 'lastGrantHandle', 'ownerActorId', 'stream', 'version']);
    expect(s.lastGrantHandle).toBe('1');
    expect(s.version).toBe(SAVE_VERSION);
    expect(s.captureTimestamp).toBe(1234);
    expect(s.attributeSets).toEqual([{ name: 'Stats', attributes: [{ name: 'Power', baseValue: 10, currentValue: 15 }, { name: 'Health', baseValue: 50, currentValue: 50 }] }]);
    expect(s.grantedAbilities).toEqual([{ abilityClass: 'Wait', level: 2, inputId: 'Fire', handle: '1' }]);
  });

  test('CaptureTimestamp is the host\'s: written only when given', () => {
    const gc = make();
    gc.advance(1.25);
    expect('captureTimestamp' in save(gc)).toBe(false);
  });

  test('generated effects are not saved: OwnedTags, an active ability\'s ActivationOwnedTags; and the attempt is not', () => {
    const gc = make();
    const h = gc.grantAbility('Wait')!;
    expect(gc.tryActivateAbility(h).activated).toBe(true);
    const s = save(gc);
    expect(s.activeEffects.map((r) => r.effectClass)).toEqual(['Cool']); // the cooldown, an ordinary HasDuration effect
    const fresh = make();
    load(fresh, s);
    expect(fresh.grantedAbilities()).toEqual([{ handle: h, ability: 'Wait', level: 1, active: false }]);
    expect(fresh.tagCount('State.Busy')).toBe(0);
    expect(fresh.tagCount('State.Alive')).toBe(1); // regenerated from the controller's OwnedTags
  });

  test('a closed instant: an effect due to expire at the capture time is gone, an execution due then is counted', () => {
    const gc = make();
    gc.applyEffect('Buff');
    gc.applyEffect('Exact');
    gc.advanceUntil(2); // events at 2 still pending
    const s = save(gc);
    expect(s.activeEffects.map((r) => r.effectClass)).toEqual(['Exact']);
    expect(record(s, 'Exact').periodicState).toEqual({ periodElapsed: 0, executionCount: 2 });
    expect(record(s, 'Exact').remainingDuration).toBe(1);
  });
});

describe('§14.3 records', () => {
  test('one record per instance in application order, with Handle, Level and a remaining duration', () => {
    const gc = make();
    gc.applyEffect('Buff', { level: 3 });
    gc.advance(0.5);
    gc.applyEffect('Buff');
    const s = save(gc);
    expect(s.activeEffects).toEqual([
      { handle: '1', effectClass: 'Buff', durationPolicy: 'HasDuration', level: 3, instigatorGC: 'me', remainingDuration: 1.5 },
      { handle: '2', effectClass: 'Buff', durationPolicy: 'HasDuration', level: 1, instigatorGC: 'me', remainingDuration: 2 },
    ]);
  });

  test('§14.3.1 a remaining duration restores onto another clock', () => {
    const gc = make();
    gc.applyEffect('Buff');
    gc.advance(0.5);
    const later = make();
    later.advance(100);
    load(later, save(gc));
    later.advance(1.4);
    expect(later.tagCount('State.Buffed')).toBe(1);
    later.advance(0.1);
    expect(later.tagCount('State.Buffed')).toBe(0);
    expect(later.events.at(-1)).toMatchObject({ event: 'expired', effect: 'Buff', at: 101.5 });
  });

  test('§14.3.2 an Infinite record names its instigator: the target itself, or another controller', () => {
    const group = new ControllerGroup();
    const mage = make(group, 30);
    const me = make(group, 0);
    me.applyEffect('Cap');
    me.applyEffect('Aura', { source: mage });
    const s = save(me, 'me', { actorId: (gc) => (gc === mage ? 'mage' : undefined) });
    expect(s.activeEffects.map((r) => r.instigatorGC)).toEqual(['me', 'mage']);

    // On load the live magnitude reads the instigator again.
    const g2 = new ControllerGroup();
    const mage2 = make(g2, 7);
    const me2 = make(g2, 0);
    load(me2, s, { actor: (id) => (id === 'mage' ? mage2 : undefined) });
    expect(me2.currentValue('Health')).toBe(100); // clamped Current Value: 50 + 1000 + 7
    expect(me2.baseValue('Health')).toBe(50);
    expect(captureController(me2, { ownerActorId: 'me', attributeSets: sets, actorId: (gc) => (gc === mage2 ? 'mage' : undefined) }).activeEffects.map((r) => r.instigatorGC)).toEqual(['me', 'mage']);
  });

  test('§14.3.2 an instigator that is gone: kept with no instigator; a live Source magnitude keeps SourceLastValues', () => {
    const group = new ControllerGroup();
    const mage = make(group, 30);
    const me = make(group, 0);
    me.applyEffect('Aura', { source: mage });
    const s = save(me, 'me', { actorId: (gc) => (gc === mage ? 'mage' : undefined) });
    expect(record(s, 'Aura')).toMatchObject({ instigatorGC: 'mage', sourceLastValues: { Power: 30 } });
    const fresh = make();
    load(fresh, s); // no controller named "mage" here
    expect(fresh.currentValue('Health')).toBe(80);
    expect(fresh.captureState().effects.find((e) => e.effect === 'Aura')!.source ?? null).toBeNull();
    // Saved again, the record has no instigator and keeps the last value; loaded again, the same.
    const again = save(fresh);
    expect(record(again, 'Aura')).toMatchObject({ sourceLastValues: { Power: 30 } });
    expect('instigatorGC' in record(again, 'Aura')).toBe(false);
    const third = make();
    load(third, again);
    expect(third.currentValue('Health')).toBe(80);
    // Without the last value the magnitude cannot be evaluated.
    delete record(s, 'Aura').sourceLastValues;
    expect(() => load(make(), s)).toThrow(expect.objectContaining({ code: 'content-mismatch' }));
  });

  test('§14.3.2 SourceAbility names the ability whose Commit or task applied the instance', () => {
    const gc = make();
    gc.tryActivateAbility(gc.grantAbility('Zap')!);
    gc.tryActivateAbility(gc.grantAbility('Wait')!);
    gc.applyEffect('Cap');
    const s = save(gc);
    expect(s.activeEffects.map((r) => [r.effectClass, r.sourceAbility])).toEqual([['Buff', 'Zap'], ['Cool', 'Wait'], ['Cap', undefined]]);
    const fresh = make();
    load(fresh, s);
    expect(save(fresh).activeEffects).toEqual(s.activeEffects);
    s.activeEffects[0]!.sourceAbility = 'Nope';
    expect(() => load(make(), s)).toThrow(expect.objectContaining({ code: 'unknown-reference' }));
  });

  test('§14.3.3 the period phase and count are restored; ExecuteOnApplication does not fire again', () => {
    const gc = make();
    gc.applyEffect('Poison'); // -1 on application, then at 1, 2, 3
    gc.advance(1.25);
    const s = save(gc);
    expect(record(s, 'Poison').periodicState).toEqual({ periodElapsed: 0.25, executionCount: 1 });
    expect(record(s, 'Poison').remainingDuration).toBe(2.25);
    const fresh = make();
    fresh.advance(10);
    const events = fresh.events.length;
    load(fresh, s);
    expect(fresh.events.length).toBe(events); // restoring is not an application: no event at all
    expect(fresh.baseValue('Health')).toBe(48);
    fresh.advance(0.7);
    expect(fresh.baseValue('Health')).toBe(48);
    fresh.advance(0.05); // Period − PeriodElapsed after the restore
    expect(fresh.baseValue('Health')).toBe(47);
    fresh.advance(1.5); // one more at 3, then expiry at 3.5
    expect(fresh.baseValue('Health')).toBe(46);
    expect(fresh.activeEffects().map((e) => e.effect)).not.toContain('Poison');
  });

  test('§14.3.3 an expiry that is one of its own executions: RemainingDuration agrees with PeriodElapsed exactly', () => {
    const gc = make();
    gc.advance(0.1);
    gc.applyEffect('Exact'); // executions at 1.1, 2.1, 3.1 (= the expiry)
    gc.advance(1.3);
    const r = record(save(gc), 'Exact');
    const P = 1;
    const { periodElapsed: PeriodElapsed } = r.periodicState!;
    expect(PeriodElapsed).toBeCloseTo(0.3, 12);
    expect(r.remainingDuration).toBe((P - PeriodElapsed) + 1 * P);
    // And the final execution, due at the expiry, still fires on a younger clock.
    const fresh = make();
    load(fresh, save(gc));
    fresh.advance(r.remainingDuration!);
    expect(fresh.events.slice(1).map((e) => e.event)).toEqual(['executed', 'executed', 'expired']);
  });

  test('§14.3.4 RunInSequence: every queued instance is saved with a QueueIndex, and the queue comes back in order', () => {
    const gc = make();
    gc.applyEffect('Chain', { level: 1 });
    gc.applyEffect('Chain', { level: 2 });
    gc.applyEffect('Chain', { level: 3 });
    gc.advance(0.25);
    const s = save(gc);
    expect(s.activeEffects.map((r) => [r.level, r.executionPolicyState, r.remainingDuration])).toEqual([
      [1, { queueIndex: 0 }, 0.75], [2, { queueIndex: 1 }, 1], [3, { queueIndex: 2 }, 1],
    ]);
    s.activeEffects = [s.activeEffects[0]!, s.activeEffects[2]!, s.activeEffects[1]!]; // the waiting records' order does not matter, QueueIndex does
    const fresh = make();
    load(fresh, s);
    expect(fresh.currentValue('Power')).toBe(11); // only the running instance contributes
    const chain = () => fresh.activeEffects().filter((e) => e.effect === 'Chain').map((e) => e.handle);
    expect(chain()).toEqual([1]);
    fresh.advance(0.75);
    expect(chain()).toEqual([2]);
    fresh.advance(1);
    expect(chain()).toEqual([3]);
  });

  test('§14.3.4 RunInMerge: one record with the merged remaining duration', () => {
    const gc = make();
    gc.applyEffect('Stack');
    gc.advance(1);
    gc.applyEffect('Stack');
    const s = save(gc);
    expect(s.activeEffects).toHaveLength(1);
    expect(record(s, 'Stack').remainingDuration).toBe(4);
  });

  test('§14.3 records are in activation order: running ones first, then the waiting ones of each queue', () => {
    const gc = make();
    gc.applyEffect('Chain'); // 2, running
    gc.applyEffect('Chain', { level: 2 }); // 3, waits
    gc.applyEffect('Buff'); // 4
    expect(save(gc).activeEffects.map((r) => [r.handle, r.executionPolicyState?.queueIndex])).toEqual([['1', 0], ['3', undefined], ['2', 1]]);
    gc.advance(1); // 2 ends, 3 starts: after 4
    expect(save(gc).activeEffects.map((r) => r.handle)).toEqual(['3', '2']);
    // A record that is not a waiting one carries no ActivationOrder in a lone snapshot.
    expect(save(gc).activeEffects.every((r) => r.activationOrder === undefined)).toBe(true);
  });

  test('§14.3.5 a snapshot restored alone ranks after every instance already active, in record order', () => {
    const group = new ControllerGroup();
    const other = make(group);
    const me = make(group);
    other.applyEffect('Buff');
    const src = make();
    src.applyEffect('Glow');
    src.applyEffect('Cap');
    load(me, save(src));
    const keys = (gc: GameplayController) => gc.captureState().effects.filter((e) => e.state === 'active' && typeof e.effect === 'string').map((e) => [e.effect, e.order] as const);
    const [[, buff]] = keys(other) as [[string, number]];
    expect(keys(me).map(([n]) => n)).toEqual(['Glow', 'Cap']);
    expect(keys(me).every(([, k]) => k > buff)).toBe(true);
    expect(keys(me)[0]![1] < keys(me)[1]![1]).toBe(true);
  });

  test('§14.4 LastEffectHandle: a handle is never issued again after a load', () => {
    const gc = make();
    gc.applyEffect('Buff'); // 1: the generated OwnedTags effect takes no handle from the sequence
    const h = gc.applyEffect('Buff').handle!; // 2
    gc.removeEffect(h);
    const s = save(gc);
    expect(s.activeEffects.map((r) => r.handle)).toEqual(['1']);
    expect(s.lastEffectHandle).toBe('2');
    const fresh = make();
    load(fresh, s);
    expect(fresh.applyEffect('Buff').handle).toBe(3);
    // Absent, the greatest Handle stands for it.
    delete s.lastEffectHandle;
    const other = make();
    load(other, s);
    expect(other.applyEffect('Buff').handle).toBe(2);
  });

  test('CapturedAttributes is keyed by side: a Snapshot magnitude keeps the value it captured; a live one is recomputed', () => {
    const group = new ControllerGroup();
    const gc = make(group, 30);
    gc.applyEffect('Frozen');
    const s = save(gc);
    expect(record(s, 'Frozen').capturedAttributes).toEqual({ source: { Power: 30 } });
    const fresh = make(new ControllerGroup(), 2);
    s.attributeSets[0]!.attributes[0]!.baseValue = 2;
    delete s.attributeSets[0]!.attributes[0]!.currentValue;
    load(fresh, s);
    expect(fresh.currentValue('Health')).toBe(80);
  });
});

describe('§14.4 restoration', () => {
  test('Base Values verbatim, not clamped; Current Values recomputed; CurrentValue copies are optional', () => {
    const gc = make();
    const s = save(gc);
    s.attributeSets[0]!.attributes[1]!.baseValue = 500; // above Max
    for (const a of s.attributeSets[0]!.attributes) delete a.currentValue;
    const fresh = make();
    load(fresh, s);
    expect(fresh.baseValue('Health')).toBe(500);
    expect(fresh.currentValue('Health')).toBe(100);
  });

  test('round trip on one controller, then both continue the same', () => {
    const steps = [
      (gc: GameplayController) => gc.applyEffect('Poison'),
      (gc: GameplayController) => gc.applyEffect('Chain'),
      (gc: GameplayController) => gc.applyEffect('Chain', { level: 2 }),
      (gc: GameplayController) => gc.advance(0.4),
      (gc: GameplayController) => gc.applyEffect('Stack'),
      (gc: GameplayController) => gc.advance(0.9),
      (gc: GameplayController) => gc.applyEffect('Hit'),
      (gc: GameplayController) => gc.advance(2.2),
    ];
    for (let k = 0; k < steps.length; k++) {
      const plain = make();
      for (const s of steps) s(plain);
      let other = make();
      steps.slice(0, k + 1).forEach((s) => s(other));
      const fresh = make();
      fresh.advance(other.time);
      load(fresh, save(other));
      other = fresh;
      steps.slice(k + 1).forEach((s) => s(other));
      expect(view(other), `restored after step ${k}`).toEqual(view(plain));
    }
  });
});

test('a Current Value of -0 comes back as 0 through JSON and still matches', () => {
  const gc = make(new ControllerGroup(), 0);
  gc.applyEffect('Flip');
  expect(Object.is(gc.currentValue('Power'), -0)).toBe(true);
  expect(() => load(make(new ControllerGroup(), 0), save(gc))).not.toThrow();
});

describe('refusals change nothing', () => {
  function refuses(mutate: (s: GCSnapshot) => unknown, code: string, options: Partial<RestoreOptions> = {}) {
    const gc = make();
    gc.applyEffect('Poison');
    gc.applyEffect('Cap');
    gc.grantAbility('Wait');
    gc.advance(0.5);
    const s = save(gc);
    const data = mutate(s) ?? s;
    const target = make();
    target.applyEffect('Buff');
    target.advance(0.2);
    const before = JSON.stringify(target.captureState());
    const events = target.events.length;
    let err: unknown;
    try { load(target, data, options); } catch (e) { err = e; }
    expect(errorCode(err), String(err)).toBe(code);
    expect(JSON.stringify(target.captureState())).toBe(before);
    expect(target.events.length).toBe(events);
  }
  const chain = (handle: string, queueIndex: number, extra: Partial<ActiveEffectRecord> = {}): ActiveEffectRecord =>
    ({ handle, effectClass: 'Chain', durationPolicy: 'HasDuration', level: 1, remainingDuration: 1, executionPolicyState: { queueIndex }, ...extra });
  // unsupported-version
  test('an unknown Version', () => refuses((s) => { s.version = 2; }, 'unsupported-version'));
  // malformed
  test('not a snapshot', () => refuses(() => 'nope', 'malformed'));
  test('a HasDuration record without RemainingDuration', () => refuses((s) => { delete record(s, 'Poison').remainingDuration; }, 'malformed'));
  test('a repeated handle', () => refuses((s) => { s.activeEffects.push({ ...record(s, 'Cap') }); }, 'malformed'));
  test('a handle that is not a positive integer', () => refuses((s) => { record(s, 'Cap').handle = '0'; }, 'malformed'));
  test('a gap in a queue', () => refuses((s) => { s.activeEffects.push(chain('90', 1)); }, 'malformed'));
  test('a waiting record with period progress or an ActivationOrder', () => {
    refuses((s) => { s.activeEffects.push(chain('90', 0), chain('91', 1, { activationOrder: 5 })); }, 'malformed');
  });
  test('ActivationOrder that disagrees with record order', () => refuses((s) => {
    s.activeEffects.forEach((r, i) => { r.activationOrder = 10 - i; });
  }, 'malformed'));
  test('a LastEffectHandle below a Handle', () => refuses((s) => { s.lastEffectHandle = '1'; }, 'malformed'));
  test('a Regions entry naming a handle no record has', () => refuses((s) => { s.regions = [{ region: 'Pit', appliedEffects: ['99'] }]; }, 'malformed'));
  // unknown-reference
  test('another owner', () => refuses(() => undefined, 'unknown-reference', { ownerActorId: 'you' }));
  test('an unknown effect', () => refuses((s) => { record(s, 'Cap').effectClass = 'Nope'; }, 'unknown-reference'));
  test('an unknown ability', () => refuses((s) => { s.grantedAbilities[0]!.abilityClass = 'Nope'; }, 'unknown-reference'));
  test('an unknown attribute set', () => refuses((s) => { s.attributeSets[0]!.name = 'Other'; }, 'unknown-reference'));
  test('an unknown attribute', () => refuses((s) => { s.attributeSets[0]!.attributes[0]!.name = 'Mana'; }, 'unknown-reference'));
  test('an unknown region', () => refuses((s) => { s.regions = [{ region: 'Pit', appliedEffects: [] }]; }, 'unknown-reference'));
  // content-mismatch
  test('a missing attribute', () => refuses((s) => { s.attributeSets[0]!.attributes.pop(); }, 'content-mismatch'));
  test('a changed duration policy', () => refuses((s) => { record(s, 'Cap').effectClass = 'Buff'; }, 'content-mismatch'));
  test('a Period that is gone', () => refuses((s) => { delete record(s, 'Poison').periodicState; }, 'content-mismatch'));
  test('two records of one RunInMerge effect', () => refuses((s) => {
    s.activeEffects.push({ handle: '90', effectClass: 'Stack', durationPolicy: 'HasDuration', level: 1, remainingDuration: 1 }, { handle: '91', effectClass: 'Stack', durationPolicy: 'HasDuration', level: 1, remainingDuration: 1 });
    s.lastEffectHandle = '91';
  }, 'content-mismatch'));
  // dependency-cycle: Leech reads Power into Health, Loop reads Health into Power.
  test('restored dependencies that form a cycle', () => refuses((s) => {
    for (const a of s.attributeSets[0]!.attributes) delete a.currentValue;
    s.activeEffects.push({ handle: '90', effectClass: 'Leech', durationPolicy: 'Infinite', level: 1 }, { handle: '91', effectClass: 'Loop', durationPolicy: 'Infinite', level: 1 });
    s.lastEffectHandle = '91';
  }, 'dependency-cycle'));
  // value-mismatch
  test('a Current Value that does not come back the same', () => refuses((s) => { s.attributeSets[0]!.attributes[0]!.currentValue = 99; }, 'value-mismatch'));

  test('the error is an InvalidSavedStateError with its reason', () => {
    const s = save(make());
    s.version = 9;
    expect(() => load(make(), s)).toThrow(InvalidSavedStateError);
    expect(() => load(make(), s)).toThrow(expect.objectContaining({ reason: 'unsupported-version', code: 'unsupported-version' }));
  });

  test('capture refuses an effect applied as an inline definition', () => {
    const gc = make();
    gc.applyEffect({ name: 'Inline', durationPolicy: 'Infinite', modifiers: [], grantedTags: [], requiredTags: [], blockedTags: [], executionPolicy: 'RunInParallel', priority: 0 });
    let err: unknown;
    try { save(gc); } catch (e) { err = e; }
    expect(errorCode(err)).toBe('capture-unsupported');
  });

  test('capture refuses a record whose instigator exists and has no identity (§14.2, §14.3.2), changing nothing', () => {
    const group = new ControllerGroup();
    const me = make(group), mage = make(group);
    me.applyEffect('Aura', { source: mage });
    const before = JSON.stringify(me.captureState());
    let err: unknown;
    try { save(me); } catch (e) { err = e; }
    expect(errorCode(err)).toBe('instigator-without-identity');
    expect(JSON.stringify(me.captureState())).toBe(before);
  });
});

describe('a world save (§14.6)', () => {
  const game = () => loadGame(arenaFiles()).game;
  const inLava = () => {
    const w = createWorld(game());
    w.setAnchorPose('player-1', [0, 0, 10]);
    w.advance(0.25);
    return w;
  };
  type Save = Record<string, any>;
  const text = (w: ReturnType<typeof createWorld>): Save => JSON.parse(JSON.stringify(w.save()));

  test('holds Scene, Time, the instances in creation order with their anchor and snapshot; Tick is an extension', () => {
    const s = text(inLava());
    expect(Object.keys(s).sort()).toEqual(['extensions', 'instances', 'scene', 'time', 'version']);
    expect(s).toMatchObject({ version: 1, scene: 'Arena', time: 0.25, extensions: { '@ugas/runtime': { Tick: 1 } } });
    expect(s.instances.map((i: Save) => i.instanceId)).toEqual(['player-1', 'goblin-1', 'goblin-2']);
    expect(s.instances[0]).toMatchObject({ position: [0, 0, 10], rotation: [0, 0, 0, 1] });
    // A placement the host never moved has its Position as its anchor (§18.2 rule 2), and the save holds it.
    expect(s.instances[1]).toMatchObject({ position: [5, 0, 3], rotation: [0, 0, 0, 1] });
    for (const i of s.instances) expect(i.snapshot.ownerActorId).toBe(i.instanceId);
    // Membership is in the snapshot, with the instances the region applied; GrantedTags is generated, not saved.
    const lava = s.instances[0].snapshot.activeEffects;
    expect(lava.map((r: ActiveEffectRecord) => [r.effectClass, r.activationOrder])).toEqual([['LavaBurnEffect', 0]]);
    expect(s.instances[0].snapshot.regions).toEqual([{ region: 'LavaPit', appliedEffects: [lava[0].handle] }]);
    expect(s.instances[1].snapshot.regions).toBeUndefined();
  });

  test('a load restores membership without evaluating regions, and emits nothing', () => {
    const s = text(inLava());
    s.instances[0].position = [100, 0, 100]; // outside the pit: an evaluation would make it leave
    const fresh = createWorld(game());
    const events = fresh.controller('player-1').events.length;
    fresh.load(s);
    const a = fresh.getSnapshot();
    expect(a.time).toBe(0.25);
    expect(a.tick).toBe(1);
    expect(a.instances[0]!.regions).toEqual(['LavaPit']);
    expect(a.instances[0]!.tags).toContain('Zone.Hazard.Fire');
    expect(a.instances[1]!.tags).toContain('Rank.Runt'); // StartupTags, regenerated from the placement
    expect(fresh.controller('player-1').events.length).toBe(events);
    expect(fresh.drainCues()).toEqual([]);
    // The next evaluation is the next tick's: the instance leaves then.
    fresh.advance(1 / 60);
    expect(fresh.getSnapshot().instances[0]!.regions).toEqual([]);
  });

  test('Time sets the world clock, also on a world already past it', () => {
    const s = text(inLava());
    const target = createWorld(game());
    target.advance(5);
    target.load(s);
    expect(target.getSnapshot().time).toBe(0.25);
    expect(target.controller('goblin-1').group.time).toBe(0.25);
    target.advance(0.25);
    expect(target.getSnapshot().time).toBe(0.5);
  });

  test('ActivationOrder ranks the running records across controllers, and the load follows it', () => {
    const extra = { path: 'entities/chain.yaml', text: [
      '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json', 'name: ChainEffect', 'durationPolicy: HasDuration', 'duration: { type: ScalableFloat, value: 1 }', 'executionPolicy: RunInSequence',
      'period:', '  period: 0.5', 'modifiers:', '  - attribute: Health', '    operation: Add', '    magnitude: { type: ScalableFloat, value: -1 }', '',
    ].join('\n') };
    const g = () => loadGame([...arenaFiles(), extra]).game;
    const steps = [
      (w: ReturnType<typeof createWorld>) => { w.controller('player-1').applyEffect('ChainEffect'); w.controller('player-1').applyEffect('ChainEffect'); },
      (w: ReturnType<typeof createWorld>) => { w.controller('player-1').applyEffect('LavaBurnEffect'); w.controller('goblin-1').applyEffect('LavaBurnEffect'); },
      (w: ReturnType<typeof createWorld>) => w.advance(1.25),
      (w: ReturnType<typeof createWorld>) => w.advance(1.25),
    ];
    const plain = createWorld(g());
    steps.forEach((st) => st(plain));
    const w = createWorld(g());
    steps.slice(0, 3).forEach((st) => st(w));
    const s = text(w);
    // player-1's second ChainEffect (handle 2) was applied before its LavaBurnEffect (3), and started after it.
    const ranks = (id: number) => s.instances[id].snapshot.activeEffects.map((r: ActiveEffectRecord) => [r.handle, r.activationOrder]);
    expect(ranks(0)).toEqual([['3', 0], ['2', 2]]);
    expect(ranks(1)).toEqual([['1', 1]]);
    const fresh = createWorld(g());
    fresh.load(s);
    const keys = (id: string) => fresh.controller(id).captureState().effects.filter((e) => e.state === 'active' && typeof e.effect === 'string').map((e) => e.order);
    const [p4, p3] = keys('player-1') as [number, number];
    const [g3] = keys('goblin-1') as [number];
    expect(p4 < g3 && g3 < p3).toBe(true);
    steps.slice(3).forEach((st) => st(fresh));
    const health = (x: ReturnType<typeof createWorld>) => x.getSnapshot().instances.map((i) => i.base.Health);
    expect(health(fresh)).toEqual(health(plain));
  });

  function refusesWorld(mutate: (s: Save) => void, code: string) {
    const s = text(inLava());
    mutate(s);
    const target = createWorld(game());
    target.advance(0.5);
    const snap = JSON.stringify(target.getSnapshot());
    const cps = ['player-1', 'goblin-1', 'goblin-2'].map((id) => JSON.stringify(target.controller(id).captureState()));
    let err: unknown;
    try { target.load(s); } catch (e) { err = e; }
    expect(errorCode(err), String(err)).toBe(code);
    expect(err).toBeInstanceOf(InvalidSavedStateError);
    expect(JSON.stringify(target.getSnapshot())).toBe(snap);
    expect(['player-1', 'goblin-1', 'goblin-2'].map((id) => JSON.stringify(target.controller(id).captureState()))).toEqual(cps);
  }
  test('an entry with Controller is read from it, also under a placement\'s id (§14.6 rule 2)', () => {
    const s = text(inLava());
    Object.assign(s.instances[1], { controller: 'Dragon', team: 'Nobody' });
    // Read first: a configuration the game does not have is refused, the placement is not used.
    const fresh = createWorld(game());
    expect(() => fresh.load(s)).toThrow(/no controller configuration "Dragon"/);
    Object.assign(s.instances[1], { controller: 'Goblin', team: 'Nobody' });
    fresh.load(s);
    expect(fresh.instanceIds).toEqual(['player-1', 'goblin-1', 'goblin-2']);
    expect(fresh.controller('goblin-1').team).toBe('Nobody');
    // It is no placement's instance: a save writes it with its Controller and Team, an unload keeps it.
    const again = fresh.save().instances[1]!;
    expect([again.controller, again.team]).toEqual(['Goblin', 'Nobody']);
    fresh.unload();
    expect(fresh.instanceIds).toEqual(['goblin-1']);
  });
  test('refuses another Version', () => refusesWorld((s) => { s.version = 7; }, 'unsupported-version'));
  test('refuses a running record without ActivationOrder', () => refusesWorld((s) => { delete s.instances[0].snapshot.activeEffects[0].activationOrder; }, 'malformed'));
  test('refuses an ActivationOrder used twice', () => refusesWorld((s) => {
    s.instances[1].snapshot.activeEffects.push({ ...s.instances[0].snapshot.activeEffects[0], handle: '50' });
    s.instances[1].snapshot.lastEffectHandle = '50';
  }, 'malformed'));
  test('refuses an InstanceId used twice', () => refusesWorld((s) => { s.instances.push(s.instances[2]); }, 'malformed'));
  test('refuses an OwnerActorID that is not the InstanceId', () => refusesWorld((s) => { s.instances[2].snapshot.ownerActorId = 'x'; }, 'malformed'));
  test('refuses a region effect handle the controller does not have', () => refusesWorld((s) => { s.instances[0].snapshot.regions[0].appliedEffects = ['99']; }, 'malformed'));
  test('refuses another scene', () => refusesWorld((s) => { s.scene = 'Elsewhere'; }, 'unknown-reference'));
  test('refuses an entry with no Controller that is no placement of the scene', () => refusesWorld((s) => { s.instances[2].instanceId = 'goblin-9'; s.instances[2].snapshot.ownerActorId = 'goblin-9'; }, 'unknown-reference'));
  test('a form fault comes first: the same entry with a bad Time is malformed', () => refusesWorld((s) => { s.instances[2].instanceId = 'goblin-9'; s.instances[2].snapshot.ownerActorId = 'goblin-9'; s.time = 'x'; }, 'malformed'));
  test('refuses an entry naming a controller configuration the game does not have', () => refusesWorld((s) => {
    Object.assign(s.instances[2], { instanceId: 'goblin-9', controller: 'Dragon' });
    s.instances[2].snapshot.ownerActorId = 'goblin-9';
  }, 'unknown-reference'));
  test('refuses an unknown region', () => refusesWorld((s) => { s.instances[0].snapshot.regions[0].region = 'Moat'; }, 'unknown-reference'));
  test('refuses a region listed twice in one snapshot (§14.4.1, a runtime check the schema leaves out)', () => refusesWorld((s) => { s.instances[0].snapshot.regions.push({ ...s.instances[0].snapshot.regions[0], appliedEffects: [] }); }, 'malformed'));
  test('refuses a negative Time', () => refusesWorld((s) => { s.time = -0.25; }, 'malformed'));
  test('refuses a changed record', () => refusesWorld((s) => { Object.assign(s.instances[0].snapshot.activeEffects[0], { durationPolicy: 'HasDuration', remainingDuration: 1 }); }, 'content-mismatch'));
  test('refuses a bad snapshot of the last instance, after the others were planned', () =>
    refusesWorld((s) => { s.instances[2].snapshot.attributeSets[0].attributes[0].currentValue = -1; }, 'value-mismatch'));

  test('a region\'s effect keeps no instigator, and the load emits no cue', () => {
    const s = text(inLava());
    const lava = s.instances[0].snapshot.activeEffects[0];
    expect(lava.effectClass).toBe('LavaBurnEffect');
    expect('instigatorGC' in lava).toBe(false);
    const fresh = createWorld(game());
    fresh.load(s);
    expect(fresh.drainCues()).toEqual([]);
    expect(fresh.getSnapshot().cues).toEqual([]);
    const burn = fresh.controller('player-1').captureState().effects.find((e) => e.effect === 'LavaBurnEffect')!;
    expect(burn.source ?? null).toBeNull();
  });

  test('a load leaves every player\'s input clean: no raw input, no held input, nothing buffered', () => {
    const w = createWorld(game());
    w.setRawInput('Key.D', 1);
    w.setRawInput('Key.D', 1, 1);
    w.advance(0.25);
    expect(w.getSnapshot().instances[0]!.intent!.velocity.some((v) => v !== 0)).toBe(true);
    const s = text(w);
    w.load(s);
    expect(w.controller('player-1').captureState().abilities.heldInputs).toEqual([]);
    w.advance(0.25);
    for (const p of w.getSnapshot().instances) expect((p.intent?.velocity ?? [0, 0, 0]).every((v) => v === 0)).toBe(true);
  });

  const moving = (w: ReturnType<typeof createWorld>) =>
    w.getSnapshot().instances.filter((i) => (i.intent?.velocity ?? [0, 0, 0]).some((v) => v !== 0)).map((i) => i.id);

  test('a load keeps each player\'s remaps, applied and pending (they are the host\'s, §11.8)', () => {
    const w = createWorld(game());
    expect(w.remapBinding('Move', 'Key.D', 'Key.L').applied).toBe(true);
    w.advance(0.25);
    w.remapBinding('Move', 'Key.A', 'Key.J', { player: 1 }); // pending at the load
    const overrides = [w.getBindingOverrides(), w.getBindingOverrides(1)];
    w.load(text(w));
    expect([w.getBindingOverrides(), w.getBindingOverrides(1)]).toEqual(overrides);
    w.setRawInput('Key.L', 1);
    w.advance(0.25);
    expect(moving(w)).toEqual(['player-1']);
  });

  const drive = (w: ReturnType<typeof createWorld>) => {
    w.setRawInput('Key.D', 1); w.advance(0.25); const m = moving(w); w.setRawInput('Key.D', 0); w.advance(0.25); return m;
  };
  const controlled = (w: ReturnType<typeof createWorld>) => w.getSnapshot().instances.filter((i) => i.controlled).map((i) => i.id);

  test('control after a load comes from the placements: a host-reassigned player goes back to its placement', () => {
    const w = createWorld(game());
    const all = text(w);
    w.setPlayerInstance(0, 'goblin-1');
    w.advance(0.25);
    expect(drive(w)).toEqual(['goblin-1']);
    w.load(text(w)); // goblin-1 is kept, but player 0 controls player-1 again
    expect(controlled(w)).toEqual(['player-1']);
    expect(drive(w)).toEqual(['player-1']);
    // A pending change of GC is input: the load drops it.
    w.setPlayerInstance(0, 'goblin-1');
    w.load(all);
    expect(drive(w)).toEqual(['player-1']);
  });

  test('a player whose placement the save does not hold controls nothing; a created placement with PlayerIndex is controlled', () => {
    const w = createWorld(game());
    const all = text(w);
    w.setPlayerInstance(0, 'goblin-1');
    w.advance(0.25);
    w.load({ ...all, instances: all.instances.filter((i: Save) => i.instanceId !== 'player-1') });
    expect(controlled(w)).toEqual([]); // goblin-1, controlled before, is not
    expect(drive(w)).toEqual([]);
    w.load(all); // player-1 is created again, controlled by player 0
    expect(controlled(w)).toEqual(['player-1']);
    expect(drive(w)).toEqual(['player-1']);
  });

  test('an instance outside the scene is controlled by no player after a load', () => {
    const w = createWorld(game());
    const s = text(w);
    const entry = text(w).instances[2];
    Object.assign(entry, { instanceId: 'extra-1', controller: 'Goblin' });
    entry.snapshot.ownerActorId = 'extra-1';
    s.instances.push(entry);
    w.load(s);
    w.setPlayerInstance(0, 'extra-1');
    w.advance(0.25);
    expect(controlled(w)).toEqual(['extra-1']);
    w.load(s);
    expect(controlled(w)).toEqual(['player-1']);
  });

  test('the snapshot\'s players and controlled fields after a load follow the placements', () => {
    const g = game();
    const arena = g.byType.scene!.Arena;
    const scene = { ...arena, placements: arena.placements.map((p: Save) => (p.instanceId === 'goblin-2' ? { ...p, playerIndex: 1 } : p)) };
    const w = createWorld(g, undefined, { scene });
    const all = text(w);
    w.setPlayerInstance(1, null);
    w.setPlayerInstance(0, 'goblin-1');
    w.advance(0.25);
    expect(w.getSnapshot().players).toBeUndefined();
    w.load(all);
    const snap = w.getSnapshot();
    expect(snap.players?.map((p) => [p.index, p.instance])).toEqual([[0, 'player-1'], [1, 'goblin-2']]);
    expect(snap.instances.map((i) => [i.id, i.controlled])).toEqual([['player-1', true], ['goblin-1', false], ['goblin-2', true]]);
    // Without goblin-2 in the save, player 1 controls nothing.
    w.load({ ...all, instances: all.instances.filter((i: Save) => i.instanceId !== 'goblin-2') });
    expect(w.getSnapshot().players).toBeUndefined();
    expect(controlled(w)).toEqual(['player-1']);
  });

  test('a load is a change of GC for every player (§11.9): a held input stays off until released', () => {
    const w = createWorld(game());
    const all = text(w);
    w.setRawInput('Key.D', 1);
    w.advance(0.25);
    expect(moving(w)).toEqual(['player-1']);
    w.load(all);
    w.advance(0.25);
    expect(moving(w)).toEqual([]); // the same as setPlayerInstance with Key.D held
    w.setRawInput('Key.D', 0);
    w.setRawInput('Key.D', 1);
    w.advance(0.25);
    expect(moving(w)).toEqual(['player-1']);
  });

  test('an input released before a load, with no update since, is not waiting for a release after it', () => {
    const w = createWorld(game());
    const all = text(w);
    w.setRawInput('Key.S', 1);
    w.advance(0.25);
    w.setRawInput('Key.S', 0); // not routed yet at the load
    w.load(all);
    w.setRawInput('Key.D', 1);
    w.advance(0.25);
    expect(moving(w)).toEqual(['player-1']);
    // Released and pressed again, D still works.
    w.setRawInput('Key.D', 0);
    w.advance(0.25);
    w.setRawInput('Key.D', 1);
    w.advance(0.25);
    expect(moving(w)).toEqual(['player-1']);
  });

  test('an input held across a load and released after it is not blocked: another key then moves', () => {
    const w = createWorld(game());
    const all = text(w);
    w.setRawInput('Key.S', 1);
    w.advance(0.25);
    w.load(all);
    w.advance(0.25);
    w.setRawInput('Key.S', 0);
    w.setRawInput('Key.D', 1);
    w.advance(0.25);
    expect(moving(w)).toEqual(['player-1']);
  });

  test('a change of GC right after an unrouted release: the released input is not waiting for a release', () => {
    const w = createWorld(game());
    w.setRawInput('Key.S', 1);
    w.advance(0.25);
    w.setRawInput('Key.S', 0);
    w.setPlayerInstance(0, 'goblin-1');
    w.setRawInput('Key.D', 1);
    w.advance(0.25);
    expect(moving(w)).toEqual(['goblin-1']);
  });

  // The data has scene Arena; this world holds another: the call is made too early (§14.4), no
  // reason of §14.4.1 and not an invalid saved state.
  test('a load into a world of another scene the data has is refused as too early, leaving it unchanged', () => {
    const s = text(inLava());
    const g = game();
    const target = createWorld(g, undefined, { scene: { ...g.byType.scene!.Arena, name: 'Arena2' } });
    target.advance(0.5);
    const snap = JSON.stringify(target.getSnapshot());
    let err: unknown;
    try { target.load(s); } catch (e) { err = e; }
    expect(errorCode(err)).toBe('load-too-early');
    expect(err).not.toBeInstanceOf(InvalidSavedStateError);
    expect(JSON.stringify(target.getSnapshot())).toBe(snap);
  });
});

describe('an active ability is saved as if cancelled at the capture (§14.2)', () => {
  test('no attempt, no ActivationOwnedTags, no instance a later RemoveEffectFromOwner names; the live controller goes on unchanged', () => {
    const group = new ControllerGroup();
    const gc = make(group);
    const h = gc.grantAbility('Hold')!;
    expect(gc.tryActivateAbility(h).activated).toBe(true);
    expect(gc.tagCount('State.Holding')).toBe(1);
    group.drainCues();
    const before = JSON.stringify(gc.captureState());
    const events = group.events.length;
    const s = save(gc);
    // A read: the controller, its events and its cues are as they were.
    expect(JSON.stringify(gc.captureState())).toBe(before);
    expect(group.events.length).toBe(events);
    expect(group.drainCues()).toEqual([]);
    expect(gc.isAbilityActive(h)).toBe(true);
    // Cap is removed by the cleanup after the wait; Buff stays. No Current Value copy: Cap's modifier left out.
    expect(s.activeEffects.map((r) => [r.effectClass, r.sourceAbility])).toEqual([['Buff', 'Hold']]);
    expect(s.attributeSets[0]!.attributes.every((a) => a.currentValue === undefined)).toBe(true);
    // The same state as a run that cancels at that instant.
    const ref = make();
    ref.tryActivateAbility(ref.grantAbility('Hold')!);
    ref.cancelAbility(h);
    const fresh = make();
    load(fresh, s);
    expect(view(fresh)).toEqual(view(ref));
  });
});

describe('a capture is refused while an operation is open (§14.2)', () => {
  test('from a callback inside an application, the capture is refused and changes nothing', () => {
    const group = new ControllerGroup();
    const gc = make(group);
    const tries: unknown[] = [];
    group.observer = {
      created: () => {},
      ability: () => {},
      effect: (_c, e) => {
        if (e.event !== 'applied') return;
        try { save(gc); tries.push('saved'); } catch (err) { tries.push(errorCode(err)); }
      },
    };
    const before = gc.events.length;
    gc.applyEffect('Buff');
    group.observer = undefined;
    expect(tries).toEqual(['capture-refused']);
    expect(gc.events.length).toBe(before + 1);
    // Between calls the capture is allowed.
    expect(save(gc).activeEffects.map((r) => r.effectClass)).toEqual(['Buff']);
  });

  test('between a RunInSequence head\'s end and its successor\'s start', () => {
    const group = new ControllerGroup();
    const gc = make(group);
    gc.applyEffect('Chain');
    gc.applyEffect('Chain', { level: 2 });
    const tries: unknown[] = [];
    group.observer = { created: () => {}, ability: () => {}, effect: (_c, e) => {
      if (e.event === 'expired') try { save(gc); tries.push('saved'); } catch (err) { tries.push(errorCode(err)); }
    } };
    group.advance(1);
    group.observer = undefined;
    expect(tries).toEqual(['capture-refused']);
    expect(save(gc).activeEffects.map((r) => [r.level, r.executionPolicyState])).toEqual([[2, { queueIndex: 0 }]]);
  });

  test('a world load into a world ahead of it keeps the monotonic clock moving forward', () => {
    const w = createWorld(loadGame(arenaFiles()).game);
    const s = JSON.parse(JSON.stringify(w.save()));
    w.advance(5);
    const group = w.controller('player-1').group;
    const ms = group.monotonicMs;
    w.load(s);
    expect(group.monotonicMs).toBe(ms);
    w.advance(0.5);
    expect(group.monotonicMs).toBeCloseTo(ms + 500, 6);
  });

  test('also inside an expiry and a wait\'s continuation; and a world save', () => {
    const group = new ControllerGroup();
    const gc = make(group);
    gc.applyEffect('Buff');
    gc.tryActivateAbility(gc.grantAbility('Hold')!);
    const tries: unknown[] = [];
    const attempt = () => { try { save(gc); tries.push('saved'); } catch (err) { tries.push(errorCode(err)); } };
    group.observer = { created: () => {}, ability: attempt, effect: (_c, e) => { if (e.event === 'expired') attempt(); } };
    gc.sendGameplayEvent('Event.Go'); // the continuation removes Cap, then the ability ends
    group.advance(3); // Buff expires
    group.observer = undefined;
    expect(tries).toEqual(['capture-refused', 'capture-refused', 'capture-refused']);
    const w = createWorld(loadGame(arenaFiles()).game);
    let err: unknown;
    w.controller('player-1').group.observer = { created: () => {}, ability: () => {}, effect: () => { try { w.save(); } catch (e) { err ??= e; } } };
    w.controller('player-1').applyEffect('LavaBurnEffect');
    expect(errorCode(err)).toBe('capture-refused');
  });
});

describe('instigator, level and cues across a load', () => {
  const cues = (group: ControllerGroup, mage?: GameplayController) => group.drainCues().map(({ cue }) =>
    `${cue.type} ${cue.cue} ${cue.effect}@${cue.level} by ${cue.source === null ? 'none' : cue.source === mage ? 'mage' : 'me'}`);

  test('an Infinite effect with no instigator is saved without InstigatorGC and loads with none (never self)', () => {
    const gc = make();
    gc.applyEffect('Glow', { source: null, level: 3 });
    const s = save(gc);
    expect(record(s, 'Glow')).toEqual({ handle: expect.any(String), effectClass: 'Glow', durationPolicy: 'Infinite', level: 3 });
    const group = new ControllerGroup();
    const fresh = make(group);
    load(fresh, s);
    expect(fresh.captureState().effects.find((e) => e.effect === 'Glow')).toMatchObject({ level: 3 });
    expect(fresh.captureState().effects.find((e) => e.effect === 'Glow')!.source ?? null).toBeNull();
    expect(cues(group)).toEqual([]); // a load emits no cue (§14.4)
    fresh.removeEffectsNamed('Glow');
    expect(cues(group)).toEqual(['Remove GameplayCue.Glow Glow@3 by none']);
  });

  test('a load emits no cue; the next Remove comes when the last restored instance ends, with its instigator and level', () => {
    const group = new ControllerGroup();
    const mage = make(group, 30);
    const me = make(group);
    me.applyEffect('ShineA', { source: mage, level: 2 });
    me.applyEffect('ShineB', { source: null, level: 4 });
    group.advance(0.5);
    const s = save(me, 'me', { actorId: (gc) => (gc === mage ? 'mage' : undefined) });
    expect(s.activeEffects.map((r) => [r.effectClass, r.level, r.instigatorGC])).toEqual([['ShineA', 2, 'mage'], ['ShineB', 4, undefined]]);

    const g2 = new ControllerGroup();
    const mage2 = make(g2, 30);
    const me2 = make(g2);
    cues(g2);
    load(me2, s, { actor: (id) => (id === 'mage' ? mage2 : undefined) });
    expect(cues(g2, mage2)).toEqual([]);
    g2.advance(1);
    expect(cues(g2, mage2)).toEqual([]); // ShineA ended, ShineB still carries the cue
    g2.advance(2);
    expect(cues(g2, mage2)).toEqual(['Remove GameplayCue.Shine ShineB@4 by none']);
  });

  test('the instigator and the level survive: a Remove after the load names the instigator', () => {
    const group = new ControllerGroup();
    const mage = make(group, 30);
    const me = make(group);
    me.applyEffect('ShineB', { source: mage, level: 5 });
    const s = save(me, 'me', { actorId: (gc) => (gc === mage ? 'mage' : undefined) });
    const g2 = new ControllerGroup();
    const mage2 = make(g2, 30);
    const me2 = make(g2);
    load(me2, s, { actor: (id) => (id === 'mage' ? mage2 : undefined) });
    expect(me2.captureState().effects[0]).toMatchObject({ level: 5, source: g2.idOf(mage2) });
    g2.advance(3);
    expect(cues(g2, mage2)).toEqual(['Remove GameplayCue.Shine ShineB@5 by mage']);
  });

  test('a self-applied effect comes back self-applied', () => {
    const gc = make();
    gc.applyEffect('Cap');
    const fresh = make();
    load(fresh, save(gc));
    expect(fresh.captureState().effects.find((e) => e.effect === 'Cap')!.source).toBe(fresh.group.idOf(fresh));
  });

  test('after a load, activeCues gives the restored contexts in activation order, and nothing was sent', () => {
    const group = new ControllerGroup();
    const mage = make(group, 30);
    const me = make(group);
    me.applyEffect('Glow', { source: null, level: 2 });
    me.applyEffect('ShineB', { source: mage, level: 3 });
    me.applyEffect('ShineA', { level: 4 });
    const s = save(me, 'me', { actorId: (gc) => (gc === mage ? 'mage' : undefined) });
    const g2 = new ControllerGroup();
    const mage2 = make(g2, 30);
    const me2 = make(g2);
    g2.drainCues();
    load(me2, s, { actor: (id) => (id === 'mage' ? mage2 : undefined) });
    expect(g2.drainCues()).toEqual([]);
    expect(me2.activeCues().map((c) => [c.cue, c.effect, c.level, c.source === mage2 ? 'mage' : c.source, c.count])).toEqual([
      ['GameplayCue.Glow', 'Glow', 2, null, 1], ['GameplayCue.Shine', 'ShineB', 3, 'mage', 2],
    ]);
  });
});


// Decisions of the spec maintainer that follow §14 (docs/spec-status.md).
describe('a world load ends with exactly the instances the save lists (§14.6 rule 2)', () => {
  const game = () => loadGame(arenaFiles()).game;
  type Save = Record<string, any>;
  const saved = (): Save => {
    const w = createWorld(game());
    w.setAnchorPose('player-1', [0, 0, 10]);
    w.advance(0.25);
    return JSON.parse(JSON.stringify(w.save()));
  };
  const unchanged = (mutate: (s: Save) => void, code: string) => {
    const s = saved();
    mutate(s);
    const target = createWorld(game());
    target.advance(0.5);
    const snap = JSON.stringify(target.getSnapshot());
    const group = target.controller('player-1').group;
    const members = [...group.controllers];
    const events = group.events.length;
    const cps = target.instanceIds.map((id) => JSON.stringify(target.controller(id).captureState()));
    let err: unknown;
    try { target.load(s); } catch (e) { err = e; }
    expect(errorCode(err), String(err)).toBe(code);
    expect(target.instanceIds).toEqual(['player-1', 'goblin-1', 'goblin-2']);
    expect(group.controllers).toEqual(members);
    expect(group.events.length).toBe(events);
    expect(JSON.stringify(target.getSnapshot())).toBe(snap);
    expect(target.instanceIds.map((id) => JSON.stringify(target.controller(id).captureState()))).toEqual(cps);
  };

  test('a placement the save does not list is not in the loaded world', () => {
    const s = saved();
    s.instances.shift(); // player-1, in the lava pit, controlled by player 0
    const w = createWorld(game());
    const gone = w.controller('player-1');
    w.load(s);
    expect(w.instanceIds).toEqual(['goblin-1', 'goblin-2']);
    expect(() => w.controller('player-1')).toThrow();
    expect(() => w.regionsOf('player-1')).toThrow();
    const group = w.controller('goblin-1').group;
    expect(group.controllers).toEqual([w.controller('goblin-1'), w.controller('goblin-2')]);
    expect(group.idOf(gone)).toBe(-1);
    const snap = w.getSnapshot();
    expect(snap.instances.map((i) => i.id)).toEqual(['goblin-1', 'goblin-2']);
    expect(snap.instances.every((i) => !i.controlled && i.intent === null)).toBe(true);
    expect(w.activeCues().every((c) => c.instance !== 'player-1')).toBe(true);
    w.setRawInput('Key.D', 1);
    w.advance(0.5);
    expect(w.getSnapshot().instances.map((i) => i.id)).toEqual(['goblin-1', 'goblin-2']);
    expect(w.save().instances.map((i) => i.instanceId)).toEqual(['goblin-1', 'goblin-2']);
  });

  test('an entry that is no placement is created from its Controller and Team; a later save writes them for it only', () => {
    const s = saved();
    const extra = JSON.parse(JSON.stringify(s.instances[2]));
    Object.assign(extra, { instanceId: 'goblin-9', controller: 'Goblin', team: 'Rogue', position: [1, 0, 1] });
    extra.snapshot.ownerActorId = 'goblin-9';
    s.instances.push(extra);
    const w = createWorld(game());
    w.load(s);
    expect(w.instanceIds).toEqual(['player-1', 'goblin-1', 'goblin-2', 'goblin-9']);
    const gc = w.controller('goblin-9');
    expect(gc.team).toBe('Rogue');
    // Every listed instance is created by the load (§14.6 rule 8): goblin-9 is the fourth in creation order.
    expect(gc.group.controllers.indexOf(gc)).toBe(3);
    const snap = w.getSnapshot().instances[3]!;
    expect(snap).toMatchObject({ id: 'goblin-9', controller: 'Goblin', team: 'Rogue', position: [1, 0, 1], controlled: false });
    expect(snap.tags).not.toContain('Rank.Runt'); // no placement data: no StartupTags
    expect(snap.attributes).toEqual(w.getSnapshot().instances[2]!.attributes);
    expect(w.drainCues()).toEqual([]);
    w.advance(0.25);
    const again = w.save();
    expect(again.instances.map((i) => [i.instanceId, i.controller, i.team])).toEqual([
      ['player-1', undefined, undefined], ['goblin-1', undefined, undefined], ['goblin-2', undefined, undefined], ['goblin-9', 'Goblin', 'Rogue'],
    ]);
    // Loaded again into a fresh world, the same four instances.
    const fresh = createWorld(game());
    fresh.load(JSON.parse(JSON.stringify(again)));
    expect(fresh.instanceIds).toEqual(w.instanceIds);
    expect(fresh.getSnapshot().instances).toEqual(w.getSnapshot().instances);
  });

  test('a placement left out by one load comes back with its placement data when a later save lists it', () => {
    const full = saved();
    const less = saved();
    less.instances.splice(1, 1); // goblin-1
    const w = createWorld(game());
    w.load(less);
    expect(w.instanceIds).toEqual(['player-1', 'goblin-2']);
    w.load(full);
    expect(w.instanceIds).toEqual(['player-1', 'goblin-1', 'goblin-2']);
    expect(w.getSnapshot().instances[1]!.tags).toContain('Rank.Runt');
    expect(w.save().instances[1]!.controller).toBeUndefined();
  });

  test('refusals change nothing, also after controllers were created and removed', () => {
    unchanged((s) => { s.instances.shift(); s.instances[1].snapshot.attributeSets[0].attributes[0].currentValue = -1; }, 'value-mismatch');
    unchanged((s) => {
      const extra = JSON.parse(JSON.stringify(s.instances[2]));
      Object.assign(extra, { instanceId: 'goblin-9', controller: 'Goblin' });
      extra.snapshot.ownerActorId = 'goblin-9';
      extra.snapshot.attributeSets[0].attributes[0].currentValue = -1;
      s.instances.unshift(extra);
    }, 'value-mismatch');
    unchanged((s) => {
      const extra = JSON.parse(JSON.stringify(s.instances[2]));
      Object.assign(extra, { instanceId: 'goblin-9', controller: 'PlayerCharacter' }); // another layout
      extra.snapshot.ownerActorId = 'goblin-9';
      s.instances.push(extra);
    }, 'content-mismatch');
  });
});

describe('Instances order is creation order (§14.6)', () => {
  const game = () => loadGame(arenaFiles()).game;
  test('a reordered save creates the controllers in its order: the group order and the identifiers follow it', () => {
    const w = createWorld(game());
    w.setAnchorPose('player-1', [0, 0, 10]);
    w.advance(0.25);
    const s = JSON.parse(JSON.stringify(w.save()));
    s.instances.reverse();
    const fresh = createWorld(game());
    fresh.load(s);
    expect(fresh.instanceIds).toEqual(['goblin-2', 'goblin-1', 'player-1']);
    const group = fresh.controller('player-1').group;
    expect(group.controllers).toEqual(['goblin-2', 'goblin-1', 'player-1'].map((id) => fresh.controller(id)));
    // The order is creation order; `idOf` is a number never given twice, a name and not a position (§4.2, §17.2).
    expect(new Set(group.controllers.map((c) => group.idOf(c))).size).toBe(3);
    expect(fresh.controller('goblin-2').team).toBe('Enemy');
    expect(fresh.getSnapshot().instances.map((i) => i.id)).toEqual(['goblin-2', 'goblin-1', 'player-1']);
    expect(fresh.getSnapshot().instances[2]).toMatchObject({ controlled: true, regions: ['LavaPit'] });
    // A save of the loaded world lists them in that order, with no Controller or Team.
    const again = fresh.save();
    expect(again.instances.map((i) => i.instanceId)).toEqual(['goblin-2', 'goblin-1', 'player-1']);
    expect(again.instances.every((i) => i.controller === undefined && i.team === undefined)).toBe(true);
    // The world continues as the original one does.
    w.advance(1);
    fresh.advance(1);
    const by = (x: ReturnType<typeof createWorld>) => Object.fromEntries(x.getSnapshot().instances.map((i) => [i.id, i.base]));
    expect(by(fresh)).toEqual(by(w));
  });
});

describe('grant handles (§14.2 LastGrantHandle, §14.3 GrantHandles)', () => {
  test('a grant handle is never issued again after a load', () => {
    const gc = make();
    gc.grantAbility('Zap');
    const h = gc.grantAbility('Wait')!;
    gc.ungrantAbility(h);
    const s = save(gc);
    expect(s.lastGrantHandle).toBe('2');
    expect(s.grantedAbilities.map((g) => g.handle)).toEqual(['1']);
    const fresh = make();
    load(fresh, s);
    expect(fresh.grantAbility('Wait')).toBe(3);
    expect(save(fresh).lastGrantHandle).toBe('3');
  });
  const refused = (mutate: (s: GCSnapshot) => void, code: string) => {
    const gc = make();
    gc.applyEffect('Cap');
    gc.grantAbility('Zap');
    const s = save(gc);
    mutate(s);
    const target = make();
    target.grantAbility('Wait');
    const before = JSON.stringify(target.captureState());
    expect(() => load(target, s)).toThrow(expect.objectContaining({ code }));
    expect(JSON.stringify(target.captureState())).toBe(before);
  };
  test('a LastGrantHandle below a grant handle, or not a handle', () => {
    refused((s) => { s.grantedAbilities[0]!.handle = '5'; s.lastGrantHandle = '4'; }, 'malformed');
    refused((s) => { s.lastGrantHandle = '0'; }, 'malformed');
    refused((s) => { s.grantedAbilities.push({ ...s.grantedAbilities[0]! }); }, 'malformed'); // a grant handle used twice
  });
  test('GrantHandles: a list of handles; an effect that granted nothing here cannot have any', () => {
    refused((s) => { record(s, 'Cap').grantHandles = ['x']; }, 'malformed');
    refused((s) => { record(s, 'Cap').grantHandles = ['1']; }, 'malformed'); // the handle of a grant too
    refused((s) => { record(s, 'Cap').grantHandles = ['7']; s.lastGrantHandle = '7'; }, 'content-mismatch');
    const gc = make();
    gc.applyEffect('Cap');
    const s = save(gc);
    record(s, 'Cap').grantHandles = [];
    expect(() => load(make(), s)).toThrow(expect.objectContaining({ code: 'malformed' })); // minItems 1
  });
  test('a grant without Handle is malformed', () => refused((s) => { delete (s.grantedAbilities[0] as { handle?: string }).handle; }, 'malformed'));
  test('§14.4 step 3: a grant handle issued between a capture and a restore into the same GC is issued again', () => {
    const gc = make();
    expect(gc.grantAbility('Zap')).toBe(1);
    const s = save(gc);
    expect(s.lastGrantHandle).toBe('1');
    const between = gc.grantAbility('Wait')!;
    expect(between).toBe(2);
    load(gc, s);
    // It belonged to the replaced state: it names nothing now, and the sequence goes on above LastGrantHandle.
    expect(save(gc).grantedAbilities.map((g) => g.handle)).toEqual(['1']);
    expect(save(gc).lastGrantHandle).toBe('1');
    expect(gc.grantAbility('Wait')).toBe(2);
    expect(save(gc).lastGrantHandle).toBe('2');
  });
  test('GrantedAbilities is written and restored in grant order, by ascending handle (§8.1)', () => {
    const gc = make();
    gc.grantAbility('Zap');
    gc.grantAbility('Wait');
    const s = save(gc);
    expect(s.grantedAbilities.map((g) => g.handle)).toEqual(['1', '2']);
    s.grantedAbilities.reverse();
    const fresh = make();
    load(fresh, s);
    expect(save(fresh).grantedAbilities.map((g) => g.handle)).toEqual(['1', '2']);
  });
});

describe('a world capture applies "as if cancelled" to the whole world at once (§14.6)', () => {
  test('a Source magnitude on B reading an attribute a cancel on A changes is captured without it', () => {
    const group = new ControllerGroup();
    const a = make(group);
    const b = make(group);
    b.applyEffect('Loop', { source: a }); // b.Power += a.Health
    const h = a.grantAbility('Hold')!;
    a.tryActivateAbility(h); // Cap: a.Health 50 -> 100 (clamped), removed by the cleanup a cancel runs
    expect(a.currentValue('Health')).toBe(100);
    expect(b.currentValue('Power')).toBe(110);
    const game = { byType: { gameplay_controller: { C: { attributeSets: [{ name: 'Stats' }] } }, attribute_set: { Stats: { attributes: [{ name: 'Power' }, { name: 'Health' }] } } } } as unknown as Game;
    const before = [a, b].map((gc) => JSON.stringify(gc.captureState()));
    const events = group.events.length;
    const w: WorldState = {
      game, scene: 'S', group, anchors: new AnchorStore(), regions: [],
      instances: [{ id: 'a', controller: 'C', gc: a, placement: true }, { id: 'b', controller: 'C', gc: b, placement: true }],
      clock: () => ({ tick: 0, time: group.time }), install: () => {}, isPlacement: () => true,
      create: () => { throw new Error('not used'); }, setInstances: () => {}, attemptIds: new Map(),
    };
    const s = saveWorld(w);
    const values = (i: number) => Object.fromEntries(s.instances[i]!.snapshot.attributeSets[0]!.attributes.map((x) => [x.name, x.currentValue]));
    expect(values(0)).toEqual({ Power: 15, Health: 50 });
    expect(values(1)).toEqual({ Power: 60, Health: 50 });
    expect(s.instances[1]!.snapshot.activeEffects[0]).toMatchObject({ effectClass: 'Loop', instigatorGC: 'a', sourceLastValues: { Health: 50 } });
    // A read: both controllers go on unchanged.
    expect([a, b].map((gc) => JSON.stringify(gc.captureState()))).toEqual(before);
    expect(group.events.length).toBe(events);
    expect(a.isAbilityActive(h)).toBe(true);
    expect(b.currentValue('Power')).toBe(110);
  });
});

describe('a snapshot restored alone: the cycle check follows every controller it reaches', () => {
  test('a cycle closed through two other controllers is refused, and the target is unchanged', () => {
    const group = new ControllerGroup();
    const a = make(group);
    const b = make(group);
    const c = make(group);
    c.applyEffect('Loop', { source: a }); // c.Power <- a.Health
    b.applyEffect('Pass', { source: c }); // b.Power <- c.Power
    // The snapshot adds a.Health <- b.Power.
    const other = new ControllerGroup();
    const a2 = make(other);
    const b2 = make(other);
    a2.applyEffect('Aura', { source: b2 });
    const s = save(a2, 'me', { actorId: (gc) => (gc === b2 ? 'b' : undefined) });
    delete s.attributeSets[0]!.attributes[1]!.currentValue;
    const before = [a, b, c].map((gc) => JSON.stringify(gc.captureState()));
    expect(() => load(a, s, { actor: (id) => (id === 'b' ? b : undefined) })).toThrow(expect.objectContaining({ code: 'dependency-cycle' }));
    expect([a, b, c].map((gc) => JSON.stringify(gc.captureState()))).toEqual(before);
    // Without the last link it loads.
    b.removeEffect(b.activeEffects().find((e) => e.effect === 'Pass')!.handle);
    load(a, s, { actor: (id) => (id === 'b' ? b : undefined) });
  });
});

describe('two more malformed snapshots (§14.3)', () => {
  const refused = (mutate: (s: GCSnapshot) => void) => {
    const gc = make();
    gc.applyEffect('Chain');
    gc.applyEffect('Chain');
    gc.applyEffect('Cap');
    const s = save(gc);
    mutate(s);
    const target = make();
    target.applyEffect('Buff');
    const before = JSON.stringify(target.captureState());
    expect(() => load(target, s)).toThrow(expect.objectContaining({ code: 'malformed' }));
    expect(JSON.stringify(target.captureState())).toBe(before);
  };
  test('a running record listed after a waiting one (not reordered)', () => refused((s) => {
    expect(s.activeEffects.map((r) => r.effectClass)).toEqual(['Chain', 'Cap', 'Chain']);
    s.activeEffects.push(s.activeEffects.splice(1, 1)[0]!);
  }));
  test('ActivationOrder on some running records but not all', () => refused((s) => { s.activeEffects[0]!.activationOrder = 0; }));
});

describe('generated effects are not addressable by handle (§14.4)', () => {
  test('after a load, the regenerated OwnedTags effect cannot be removed through removeEffect', () => {
    const gc = make();
    const fresh = make();
    load(fresh, save(gc));
    const owned = fresh.captureState().effects.find((e) => typeof e.effect !== 'string')!;
    expect(owned.handle).toBeLessThan(0);
    expect(fresh.removeEffect(owned.handle)).toBe(false);
    expect(fresh.tagCount('State.Alive')).toBe(1);
  });
});

describe('spec main df36cc5 (jbltx/ugas#232)', () => {
  const yaml = (path: string, lines: string[]) => ({ path, text: [...lines, ''].join('\n') });
  const extra = [
    yaml('entities/extra_effects.yaml', [
      '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json', 'name: Siphon', 'durationPolicy: Infinite',
      'modifiers:', '  - attribute: Armor', '    operation: Add', '    magnitude: { type: AttributeBased, backingAttribute: AttackPower }',
      '---', '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json', 'name: Might', 'durationPolicy: Infinite',
      'modifiers:', '  - attribute: AttackPower', '    operation: Add', '    magnitude: { type: ScalableFloat, value: 10 }',
    ]),
    yaml('entities/ogre.yaml', [
      '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_controller.json', 'name: Ogre', 'ownerActor: { actorType: Enemy }', 'replicationMode: Minimal',
      'attributeSets:', '  - name: VitalStatsSet', '  - name: CombatStatsSet', 'ownedTags: [State.Alive]',
      'abilities:', '  - abilityClass: FireballAbility', 'startupEffects:', '  - effectClass: Might',
    ]),
    yaml('entities/spring_scene.yaml', [
      '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/scene.json', 'name: Spring',
      'placements:', '  - controller: PlayerCharacter', '    instanceId: player-1', '    position: [0, 0, 0]',
      'regions:', '  - name: Spring', '    shape: Sphere', '    origin: [0, 0, 0]', '    radius: 2',
      '    appliedEffects: [ManaCostEffect_25, LavaBurnEffect]',
    ]),
  ];
  const game = () => loadGame([...arenaFiles(), ...extra]).game;
  type Save = Record<string, any>;
  const text = (v: unknown): Save => JSON.parse(JSON.stringify(v));

  test('§14.6: a created instance gets OwnedTags and no StartupTags; no startup effect or ability comes back with a load', () => {
    const s = text(createWorld(game(), 'Arena').save());
    const entry = text(s.instances[2]); // goblin-2: no effect, no grant
    Object.assign(entry, { instanceId: 'ogre-1', controller: 'Ogre' });
    entry.snapshot.ownerActorId = 'ogre-1';
    s.instances.push(entry);
    const w = createWorld(game(), 'Arena');
    w.load(s);
    const ogre = w.controller('ogre-1');
    expect(ogre.activeEffects().map((e) => e.effect)).toEqual(['<OwnedTags>']); // no Might, no <StartupTags>
    expect(ogre.tagCount('State.Alive')).toBe(1);
    expect(ogre.grantedAbilities()).toEqual([]); // the configuration's FireballAbility is not granted again
    expect(ogre.currentValue('AttackPower')).toBe(entry.snapshot.attributeSets.find((a: Save) => a.name === 'CombatStatsSet').attributes.find((a: Save) => a.name === 'AttackPower').baseValue);
    // A placement neither: player-1 keeps the one grant of its snapshot.
    expect(w.controller('player-1').grantedAbilities()).toHaveLength(1);
  });

  test('§14.6 Load: a GC outside the world is not touched, and its effect from a replaced instance keeps no instigator', () => {
    const g = game();
    const w = createWorld(g, 'Arena');
    const player = w.controller('player-1');
    const outside = controllerFromConfig(g, 'Goblin', { group: player.group });
    const siphon = outside.applyEffect('Siphon', { source: player }).handle!;
    expect(outside.currentValue('Armor')).toBe(5 + 15);
    const s = text(w.save());
    player.applyEffect('Might');
    expect(outside.currentValue('Armor')).toBe(5 + 25);
    w.load(s);
    // The load ended the player's controller and created another of its identity (§14.6 rules 4, 8).
    const loaded = w.controller('player-1');
    expect(loaded).not.toBe(player);
    expect(player.destroyed).toBe(true);
    expect(loaded.currentValue('AttackPower')).toBe(15);
    // Not relinked: the magnitude keeps the value it read before the load (§9.4.2), and the instance has no instigator.
    expect(outside.currentValue('Armor')).toBe(5 + 25);
    const e = outside.captureState().effects.find((x) => x.handle === siphon)!;
    expect(e.source).toBeUndefined();
    expect(e.modifiers[0]).toMatchObject({ magnitude: 25, last: 25 });
    loaded.applyEffect('Might');
    expect(outside.currentValue('Armor')).toBe(5 + 25);
    // Otherwise untouched: its handle sequence and its effects are its own.
    expect(outside.applyEffect('Siphon').outcome).toBe('applied');
    expect(outside.activeEffects().map((x) => x.effect)).toEqual(['<OwnedTags>', 'Siphon', 'Siphon']);
  });

  test('§14.6 Load: a refused load leaves the outside GC linked', () => {
    const g = game();
    const w = createWorld(g, 'Arena');
    const player = w.controller('player-1');
    const outside = controllerFromConfig(g, 'Goblin', { group: player.group });
    outside.applyEffect('Siphon', { source: player });
    const s = text(w.save());
    s.instances[0].snapshot.activeEffects.push({ handle: '9', effectClass: 'Might', durationPolicy: 'HasDuration', remainingDuration: 1, level: 1, activationOrder: 5 });
    s.instances[0].snapshot.lastEffectHandle = '9';
    expect(() => w.load(s)).toThrow(InvalidSavedStateError);
    player.applyEffect('Might');
    expect(outside.currentValue('Armor')).toBe(5 + 25);
  });

  test('§9.9: a region that applies an Instant lists only its instances in AppliedEffects; the save loads', () => {
    const w = createWorld(game(), 'Spring');
    w.advance(0.25);
    const s = text(w.save());
    const snap = s.instances[0].snapshot;
    // ManaCostEffect_25 took handle 1 and left no instance; LavaBurnEffect is 2.
    expect(snap.activeEffects.map((r: ActiveEffectRecord) => [r.handle, r.effectClass])).toEqual([['2', 'LavaBurnEffect']]);
    expect(snap.lastEffectHandle).toBe('2');
    expect(snap.regions).toEqual([{ region: 'Spring', appliedEffects: ['2'] }]);
    const fresh = createWorld(game(), 'Spring');
    fresh.load(s);
    expect(fresh.regionsOf('player-1')).toEqual(w.regionsOf('player-1'));
    expect(text(fresh.save())).toEqual(s);
  });

  test('§14.4 step 2: a handle issued between a capture and a restore into the same GC is issued again', () => {
    const gc = make();
    expect(gc.applyEffect('Buff').handle).toBe(1);
    const s = save(gc);
    expect(s.lastEffectHandle).toBe('1');
    const between = gc.applyEffect('Buff').handle!;
    expect(between).toBe(2);
    load(gc, s);
    // It belonged to the replaced state: it names nothing now, and the sequence goes on above LastEffectHandle.
    expect(gc.removeEffect(between)).toBe(false);
    expect(gc.applyEffect('Buff').handle).toBe(2);
  });
});

describe('a MaxInstances lowered since the save (§14.4)', () => {
  const capped = (max: number) => new GameplayController({
    group: new ControllerGroup(), abilities, ownedTags: ['State.Alive'],
    effects: effects.map((e) => (e.name === 'Buff' ? { ...e, maxInstances: max } : e)),
    attributes: [{ name: 'Power', baseValue: 10 }, { name: 'Health', baseValue: 50, min: 0, max: 100 }],
  });
  test('every record is restored, the §9.1 tests are not run again, and a later application follows the ordinary rule', () => {
    const gc = make();
    gc.applyEffect('Buff');
    gc.advance(1);
    gc.applyEffect('Buff');
    gc.applyEffect('Buff');
    const fresh = capped(2);
    fresh.advance(gc.time);
    load(fresh, save(gc));
    expect(fresh.activeEffects().filter((e) => e.effect === 'Buff')).toHaveLength(3);
    expect(fresh.currentValue('Power')).toBe(25);
    expect(fresh.applyEffect('Buff').outcome).toBe('rejected'); // 3 running, MaxInstances 2
    fresh.advance(1); // the first Buff ends: 2 running, still at the cap
    expect(fresh.applyEffect('Buff').outcome).toBe('rejected');
    fresh.advance(1); // the other two end
    expect(fresh.applyEffect('Buff').outcome).toBe('applied');
  });
});

describe('grants held by effect instances (§9.8, §14.2, §14.3 GrantHandles, §14.4 steps 2 and 3)', () => {
  const grantEffects = [
    { name: 'Kit', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Zap' }, { abilityClass: 'Wait', level: 2, inputId: 'Use' }] },
    { name: 'Stance', durationPolicy: 'HasDuration', duration: 2, executionPolicy: 'RunInSequence', grantedAbilities: [{ abilityClass: 'Zap' }] },
    { name: 'Odd', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Nope' }, { abilityClass: 'Zap' }] },
    { name: 'HoldKit', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Zap' }] },
  ];
  const build = (extraEffects: unknown[] = []) => new GameplayController({
    effects: [...effects, ...grantEffects, ...extraEffects], abilities, ownedTags: ['State.Alive'],
    attributes: [{ name: 'Power', baseValue: 10 }, { name: 'Health', baseValue: 50, min: 0, max: 100 }],
  });
  const scene = () => {
    const gc = build();
    gc.grantAbility('Zap'); // 1
    gc.applyEffect('Kit'); // grants 2, 3
    gc.applyEffect('Stance'); // grant 4
    gc.applyEffect('Stance'); // waits
    gc.grantAbility('Wait'); // 5
    return gc;
  };

  test('GrantedAbilities holds the grants no instance holds; a running record its GrantHandles; a waiting one none', () => {
    const s = save(scene());
    expect(s.grantedAbilities).toEqual([{ abilityClass: 'Zap', level: 1, handle: '1' }, { abilityClass: 'Wait', level: 1, handle: '5' }]);
    expect(s.activeEffects.map((r) => [r.effectClass, r.grantHandles])).toEqual([['Kit', ['2', '3']], ['Stance', ['4']], ['Stance', undefined]]);
    expect(s.lastGrantHandle).toBe('5');
  });
  test('a restore gives each grant its handle, its holder and grant order back; the sequence goes on above LastGrantHandle', () => {
    const gc = scene();
    const s = save(gc);
    const fresh = build();
    load(fresh, s);
    expect(fresh.grantedAbilities()).toEqual(gc.grantedAbilities());
    expect(fresh.grantedAbilities().map((g) => [g.handle, g.ability, g.sourceEffect?.effect])).toEqual([
      [1, 'Zap', undefined], [2, 'Zap', 'Kit'], [3, 'Wait', 'Kit'], [4, 'Zap', 'Stance'], [5, 'Wait', undefined],
    ]);
    expect(fresh.removeAbility(2)).toBe(false);
    // The hand-over grants above every saved handle, as the original does.
    for (const x of [gc, fresh]) x.advance(2);
    expect(fresh.grantedAbilities()).toEqual(gc.grantedAbilities());
    expect(fresh.grantedAbilities().map((g) => g.handle)).toEqual([1, 2, 3, 5, 6]);
    expect(fresh.grantAbility('Zap')).toBe(7);
    gc.grantAbility('Zap');
    expect(save(fresh)).toEqual(save(gc));
  });
  test('a refused entry is skipped in GrantHandles and in the count', () => {
    const gc = build();
    gc.applyEffect('Odd');
    const s = save(gc);
    expect(record(s, 'Odd').grantHandles).toEqual(['1']);
    const fresh = build();
    load(fresh, s);
    expect(fresh.grantedAbilities().map((g) => [g.handle, g.ability, g.sourceEffect?.effect])).toEqual([[1, 'Zap', 'Odd']]);
  });
  test('as if cancelled: cancelling an attempt removes no grant, so the grants of a running instance stay (restored inactive)', () => {
    const gc = build([{ name: 'WaitKit', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Wait' }] }]);
    gc.applyEffect('WaitKit'); // grant 1
    expect(gc.tryActivateAbility(1).activated).toBe(true);
    const s = save(gc);
    expect(record(s, 'WaitKit').grantHandles).toEqual(['1']);
    expect(s.grantedAbilities).toEqual([]);
    const fresh = build([{ name: 'WaitKit', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Wait' }] }]);
    load(fresh, s);
    expect(fresh.grantedAbilities()).toEqual([{ handle: 1, ability: 'Wait', level: 1, active: false, sourceEffect: { handle: 1, effect: 'WaitKit' } }]);
    expect(gc.isAbilityActive(1)).toBe(true);
  });
  test('an instance left out by the as-if-cancelled capture is left out with its grants', () => {
    const extra = [{ name: 'Temp', durationPolicy: 'Infinite', grantedAbilities: [{ abilityClass: 'Zap' }] }];
    const gc = new GameplayController({
      effects: [...effects, ...grantEffects, ...extra], ownedTags: ['State.Alive'],
      abilities: [...abilities, { name: 'Keep', tasks: [task('WaitGameplayEvent', { eventTag: 'Event.Go' }), task('RemoveEffectFromOwner', { effectClass: 'Temp' })] }],
      attributes: [{ name: 'Power', baseValue: 10 }, { name: 'Health', baseValue: 50, min: 0, max: 100 }],
    });
    gc.applyEffect('Temp'); // grant 1
    const keep = gc.grantAbility('Keep')!; // 2
    gc.tryActivateAbility(keep);
    const s = save(gc);
    expect(s.activeEffects).toEqual([]);
    expect(s.grantedAbilities.map((g) => g.handle)).toEqual(['2']);
    expect(s.lastGrantHandle).toBe('2');
    expect(gc.grantedAbilities().map((g) => g.handle)).toEqual([1, 2]); // the live controller goes on unchanged
  });

  const refusedLoad = (mutate: (s: GCSnapshot) => void, code: string) => {
    const s = save(scene());
    mutate(s);
    const target = build();
    target.grantAbility('Wait');
    const before = JSON.stringify(target.captureState());
    expect(() => load(target, s)).toThrow(expect.objectContaining({ code }));
    expect(JSON.stringify(target.captureState())).toBe(before);
  };
  test('a count that differs from the grants the effect makes here is content-mismatch; absent counts as none', () => {
    refusedLoad((s) => { record(s, 'Kit').grantHandles = ['2']; }, 'content-mismatch');
    refusedLoad((s) => { record(s, 'Kit').grantHandles = ['2', '3', '6']; s.lastGrantHandle = '6'; }, 'content-mismatch');
    refusedLoad((s) => { delete record(s, 'Kit').grantHandles; }, 'content-mismatch');
  });
  test('grant handles used twice, LastGrantHandle below one, GrantHandles on a waiting record or empty are malformed', () => {
    refusedLoad((s) => { record(s, 'Kit').grantHandles = ['2', '2']; }, 'malformed');
    refusedLoad((s) => { record(s, 'Kit').grantHandles = ['1', '3']; }, 'malformed'); // 1 is a GrantedAbilities handle
    refusedLoad((s) => { record(s, 'Kit').grantHandles = ['2', '9']; }, 'malformed'); // above LastGrantHandle 5
    refusedLoad((s) => { s.activeEffects[2]!.grantHandles = ['7']; s.lastGrantHandle = '7'; }, 'malformed');
    refusedLoad((s) => { record(s, 'Kit').grantHandles = []; }, 'malformed');
  });
  test('without LastGrantHandle the sequence goes on above the greatest grant handle, a held one included', () => {
    const gc = build();
    gc.grantAbility('Zap');
    gc.applyEffect('Kit');
    const s = save(gc);
    delete s.lastGrantHandle;
    const fresh = build();
    load(fresh, s);
    expect(fresh.grantAbility('Zap')).toBe(4);
  });
});
