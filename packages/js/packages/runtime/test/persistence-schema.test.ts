// The save as a document (§14.2, §14.6): what this runtime writes validates against the spec's
// `gc_snapshot.json` and `world_save.json`, and the loader's own shape check agrees with them.
// The schemas and their fixtures come from the pinned `@ugas/spec`. The loader validates with the
// same schemas, so these tests check what the conformance run does not: documents this runtime
// writes outside the corpus, and the hand checks the loader keeps beside the schema.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fileUrl } from '@ugas/spec';
import { Ajv, type ErrorObject } from 'ajv';
import { describe, expect, test } from 'vitest';
import { errorCode } from '../src/errors.ts';
import { ControllerGroup, GameplayController } from '../src/gc/controller.ts';
import { captureController, checkSnapshot, restoreController, type GCSnapshot } from '../src/persistence.ts';
import { checkWorldSave } from '../src/world-save.ts';
import { createWorld, loadGame } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';
import traceSchema from '@ugas/spec/conformance/core/trace.schema.json' with { type: 'json' };
import { runCoreScenario } from '../conformance/adapter.ts';
import { compareCore } from '../conformance/compare.ts';
import { loadPack } from '../conformance/pack.ts';
import { loadCore } from '../conformance/run.ts';
import { playCoreScenario, snapshotSets } from '../src/scenario/driver.ts';
import type { CoreScenario } from '../src/scenario/types.ts';

const spec = (path: string) => fileURLToPath(fileUrl(path));
const json = (path: string) => JSON.parse(readFileSync(spec(path), 'utf8'));
// Draft-07 with `$defs`, as `src/validate.ts` builds its validator.
const ajv = new Ajv({ strict: false, allErrors: true });
const gcSchema = ajv.compile(json('schemas/gc_snapshot.json'));
const worldSchema = ajv.compile(json('schemas/world_save.json'));

function schemaErrors(validate: typeof gcSchema, doc: unknown): ErrorObject[] {
  return validate(doc) ? [] : validate.errors!;
}
const text = <T>(v: T): T => JSON.parse(JSON.stringify(v));

// ------------------------------------------------------------------ what the runtime writes

const mod = (attribute: string, operation: string, magnitude: unknown) => ({ attribute: attribute, operation: operation, magnitude: magnitude });
const effects = [
  { name: 'Buff', durationPolicy: 'HasDuration', duration: 2, grantedTags: ['State.Buffed'], modifiers: [mod('Power', 'Add', 5)] },
  { name: 'Poison', durationPolicy: 'HasDuration', duration: 3.5, period: { period: 1, executeOnApplication: true }, modifiers: [mod('Health', 'Add', -1)], executions: [{ calculatorClass: 'Draw' }] },
  { name: 'Chain', durationPolicy: 'HasDuration', duration: 1, executionPolicy: 'RunInSequence', period: { period: 0.5 }, modifiers: [mod('Health', 'Add', -1)], executions: [{ calculatorClass: 'Draw' }] },
  { name: 'Frozen', durationPolicy: 'Infinite', modifiers: [mod('Health', 'Add', { type: 'AttributeBased', backingAttribute: 'Power', snapshot: true })] },
];
const abilities = [{ name: 'Zap', tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Buff' } }] }];
const sets = [{ name: 'Stats', attributes: ['Power', 'Health'] }];
// `Draw` draws one float from the instance's effect stream at each execution and writes nothing.
const make = (draws: number[] = []) => new GameplayController({
  group: new ControllerGroup({ calculations: { Draw: { execute: (_s, _t, c) => { draws.push(c.rng.nextFloat()); return []; } } } }), effects, abilities,
  attributes: [{ name: 'Power', baseValue: 10 }, { name: 'Health', baseValue: 50 }],
});
const snap = (gc: GameplayController) => text(captureController(gc, { ownerActorId: 'me', attributeSets: sets }));

describe('a save this runtime writes validates against the schema', () => {
  test('a lone snapshot: records, a captured value, a grant, LastEffectHandle and LastGrantHandle', () => {
    const gc = make();
    gc.grantAbility('Zap', { inputId: 'Fire' });
    gc.applyEffect('Poison');
    gc.applyEffect('Frozen');
    gc.advance(0.75);
    const s = snap(gc);
    expect(s.lastGrantHandle).toBe('1');
    expect(schemaErrors(gcSchema, s)).toEqual([]);
    expect(() => checkSnapshot(s)).not.toThrow();
  });

  test('grants held by effect instances: GrantHandles on a running record, none on a waiting one (§14.3)', () => {
    const gc = new GameplayController({
      group: new ControllerGroup({ calculations: { Draw: { execute: () => [] } } }), abilities, attributes: [{ name: 'Power', baseValue: 10 }, { name: 'Health', baseValue: 50 }],
      effects: [...effects, { name: 'Stance', durationPolicy: 'HasDuration', duration: 2, executionPolicy: 'RunInSequence', grantedAbilities: [{ abilityClass: 'Zap', inputId: 'Fire' }, { abilityClass: 'Zap', level: 2 }] }],
    });
    gc.grantAbility('Zap');
    gc.applyEffect('Stance');
    gc.applyEffect('Stance');
    const s = snap(gc);
    expect(s.activeEffects.map((r) => r.grantHandles)).toEqual([['2', '3'], undefined]);
    expect(schemaErrors(gcSchema, s)).toEqual([]);
    expect(() => checkSnapshot(s)).not.toThrow();
  });

  test('a RunInSequence queue: the running record and the waiting ones', () => {
    const gc = make();
    for (let i = 0; i < 3; i++) gc.applyEffect('Chain');
    gc.advance(0.25);
    const s = snap(gc);
    expect(s.activeEffects.map((r) => r.executionPolicyState?.queueIndex)).toEqual([0, 1, 2]);
    expect(schemaErrors(gcSchema, s)).toEqual([]);
  });

  test('streams: a running and a waiting record carry theirs; a controller stream a load gave comes back unchanged', () => {
    const gc = make();
    for (let i = 0; i < 2; i++) gc.applyEffect('Chain');
    gc.advance(0.75);
    const s = snap(gc);
    expect(s.activeEffects.map((r) => r.stream?.draws)).toEqual([1, 0]);
    expect(schemaErrors(gcSchema, s)).toEqual([]);
    const withController = { ...s, stream: { profile: 'ugas-pcg32-v1', state: '7', increment: '9', draws: 3 } };
    const other = make();
    restoreController(other, withController, { ownerActorId: 'me', attributeSets: sets });
    const again = snap(other);
    expect(again.stream).toEqual(withController.stream);
    expect(schemaErrors(gcSchema, again)).toEqual([]);
  });

  test('the arena world save, with a region effect', () => {
    const w = createWorld(loadGame(arenaFiles()).game);
    w.setAnchorPose('player-1', [0, 0, 10]);
    w.advance(0.25);
    const s = text(w.save({ captureTimestamp: 1766102400 }));
    expect(s.instances[0]!.snapshot.regions).toHaveLength(1);
    expect(schemaErrors(worldSchema, s)).toEqual([]);
    expect(() => checkWorldSave(s)).not.toThrow();
  });
});

// ------------------------------------------------------------------ the spec's fixtures

// The package's save fixtures: every file of conformance/valid and conformance/invalid named after a save schema.
const fixtures = (kind: 'valid' | 'invalid') => readdirSync(spec(`conformance/${kind}`))
  .filter((f) => /^(gc_snapshot|world_save)_.*\.json$/.test(f)).sort().map((f) => [f, json(`conformance/${kind}/${f}`)] as const);
const shape = (name: string, doc: unknown): string | null => {
  try {
    if (name.startsWith('world_save')) checkWorldSave(doc);
    else checkSnapshot(doc);
    return null;
  } catch (e) {
    return errorCode(e) ?? String(e);
  }
};
const schemaOf = (name: string) => (name.startsWith('world_save') ? worldSchema : gcSchema);

describe("the package's save fixtures: the schemas and the loader's shape check agree", () => {
  test('there are 6 valid and 41 invalid fixtures', () => {
    expect([fixtures('valid').length, fixtures('invalid').length]).toEqual([6, 41]);
  });
  test.each(fixtures('valid').filter(([n]) => n.startsWith('world_save')))('valid %s names scene SchemaFixture: the arena refuses it as unknown-reference', (_name, doc) => {
    const w = createWorld(loadGame(arenaFiles()).game);
    let err: unknown;
    try { w.load(doc); } catch (e) { err = e; }
    expect(errorCode(err)).toBe('unknown-reference');
    expect(String(err)).toContain('the save is of scene "SchemaFixture", which the data does not have');
  });
  test.each(fixtures('valid'))('valid %s: the schema and the shape check pass', (name, doc) => {
    expect(schemaOf(name)(doc), JSON.stringify(schemaOf(name).errors)).toBe(true);
    expect(shape(name, doc)).toBeNull();
  });
  test.each(fixtures('invalid'))('invalid %s: the schema fails and the shape check refuses it as malformed', (name, doc) => {
    expect(schemaOf(name)(doc)).toBe(false);
    expect(shape(name, doc)).toBe('malformed');
  });
});

describe('§14.3.6 an effect stream survives a save', () => {
  test('a save between two executions, a load: the next execution draws the word of the run that never saved', () => {
    const apply = (gc: GameplayController) => gc.applyEffect('Poison');
    const plainDraws: number[] = [];
    const plain = make(plainDraws);
    apply(plain);
    plain.advance(1.5);
    plain.advance(1);
    const savedDraws: number[] = [];
    const saved = make(savedDraws);
    apply(saved);
    saved.advance(1.5);
    const s = snap(saved);
    expect(s.activeEffects[0]!.stream!.draws).toBe(savedDraws.length);
    const loadedDraws: number[] = [];
    const loaded = make(loadedDraws);
    loaded.advance(1.5);
    restoreController(loaded, s, { ownerActorId: 'me', attributeSets: sets });
    loaded.advance(1);
    expect(loadedDraws.length).toBeGreaterThan(0);
    expect([...savedDraws, ...loadedDraws]).toEqual(plainDraws);
  });

  test('a stream of another profile is unknown-reference; a save that leaves out the controller stream keeps the one there', () => {
    const gc = make();
    gc.applyEffect('Poison');
    const s = snap(gc) as GCSnapshot;
    const bad = text(s);
    bad.activeEffects[0]!.stream!.profile = 'other';
    let err: unknown;
    try { restoreController(make(), bad, { ownerActorId: 'me', attributeSets: sets }); } catch (e) { err = e; }
    expect(errorCode(err)).toBe('unknown-reference');
    const target = make();
    const stream = { profile: 'ugas-pcg32-v1', state: '5', increment: '3', draws: 0 };
    restoreController(target, { ...s, stream: stream }, { ownerActorId: 'me', attributeSets: sets });
    const { stream: _written, ...without } = s;
    restoreController(target, without, { ownerActorId: 'me', attributeSets: sets });
    expect(snap(target).stream).toEqual(stream);
  });

  test('a State or Increment above 2^64-1 is malformed, as the schema cannot say', () => {
    const gc = make();
    gc.applyEffect('Poison');
    const s = snap(gc);
    s.activeEffects[0]!.stream!.state = '18446744073709551616';
    expect(schemaErrors(gcSchema, s)).toEqual([]); // the schema does not check the bound
    expect(shape('gc_snapshot', s)).toBe('malformed');
  });
});

describe('series S: every document a save entry writes validates, and so does the trace', () => {
  const scenarios = loadCore().filter((s) => s.id.startsWith('S'));
  const validSnapshot = gcSchema;
  const validTrace = ajv.compile(traceSchema);

  test('there are 71', () => expect(scenarios.length).toBe(71));
  test.each(scenarios.map((s) => [s.id, s] as const))('%s: every saved document validates, and so does the trace', (_id, s) => {
    const observations = runCoreScenario(s);
    if (typeof observations === 'symbol') throw new Error('unsupported');
    const documents = observations.flatMap((o, i) => (s.expect[i]!.check === 'saved' ? [o.document] : []));
    expect(documents.length + s.timeline.filter((e) => e.load !== undefined || e.advance !== undefined).length).toBeGreaterThan(0);
    for (const d of documents) expect(validSnapshot(d) ? [] : validSnapshot.errors).toEqual([]);
    // A pack world's snapshot holds the attributes it keeps (S44); an inline world's, its own.
    const sets = s.pack ? snapshotSets(s, loadPack(s.pack.name)) : undefined;
    expect(compareCore(s, observations, undefined, sets)).toEqual([]);
    const play = playCoreScenario(s, { trace: true, ...(s.pack && { game: loadPack(s.pack.name) }) });
    if (typeof play === 'symbol') throw new Error('unsupported');
    expect(validTrace(play.trace) ? [] : validTrace.errors).toEqual([]);
    const calls = play.trace!.events.filter((e) => e.save !== undefined || e.load !== undefined);
    const loads = new Map(s.expect.flatMap((e) => (e.check === 'load' ? [[e.id, e] as const] : [])));
    expect(calls.map((e) => [e.event, e.save ?? e.load, e.timeline, e.reason])).toEqual(s.timeline.flatMap((e, i) =>
      e.save !== undefined ? [['saved', e.save, i, undefined]] : e.restore !== undefined ? [['restored', e.restore, i, undefined]]
        : e.load !== undefined ? [[loads.get(e.id!)!.outcome, e.id, i, loads.get(e.id!)!.reason]] : []));
    // A load has one event, and nothing else of the trace belongs to its entry.
    for (const [i, e] of s.timeline.entries()) if (e.load !== undefined)
      expect(play.trace!.events.filter((x) => x.timeline === i)).toHaveLength(1);
  });

  test('a saved check compares the set names and the attribute names of each set', () => {
    const s = scenarios.find((x) => x.id.startsWith('S01'))!;
    const observations = runCoreScenario(s);
    if (typeof observations === 'symbol') throw new Error('unsupported');
    const doc = observations[0]!.document as { attributeSets: { name: string; attributes: { name: string; baseValue: number }[] }[] };
    doc.attributeSets[0]!.attributes.push({ name: 'Extra', baseValue: 1 });
    expect(compareCore(s, observations)).toEqual(['expect[0] saved: document.attributeSets.attributes: expected ["Health"], got ["Extra","Health"]']);
    doc.attributeSets[0]!.name = 'other';
    expect(compareCore(s, observations)).toEqual(['expect[0] saved: document.attributeSets: expected ["attributes"], got ["other"]']);
  });

  test('a refused load is the state before it, and a load check compares outcome and reason', () => {
    const s = structuredClone(scenarios.find((x) => x.id.startsWith('S20'))!);
    const play = playCoreScenario(s, { trace: true });
    if (typeof play === 'symbol') throw new Error('unsupported');
    const events = play.trace!.events;
    const refused = events.findIndex((e) => e.event === 'refused');
    expect(events[refused]!.state).toEqual(events[refused - 1]!.state);
    const check = s.expect.find((e) => e.check === 'load')!;
    (check as { reason?: string }).reason = 'malformed';
    expect(compareCore(s, play.observations).filter((p) => p.includes(' load: '))).toEqual([
      'expect[0] load: reason: expected "malformed", got "unsupported-version"',
    ]);
  });

  test('S10: the Instant Heal takes a number (§9.9), so the snapshot writes LastEffectHandle "2", as the reference', () => {
    const s = scenarios.find((x) => x.id.startsWith('S10'))!;
    const observations = runCoreScenario(s);
    if (typeof observations === 'symbol') throw new Error('unsupported');
    const saved = observations.flatMap((o, i) => (s.expect[i]!.check === 'saved' ? [o.document as { lastEffectHandle?: string }] : []));
    expect(saved.map((d) => d.lastEffectHandle)).toEqual(['2']);
  });

  test('a saved check compares every record field it lists, and one it leaves out', () => {
    const s = structuredClone(scenarios.find((x) => x.id.startsWith('S01'))!);
    const observations = runCoreScenario(s);
    if (typeof observations === 'symbol') throw new Error('unsupported');
    const check = s.expect[0] as Extract<CoreScenario['expect'][number], { check: 'saved' }>;
    check.effects![0]!.remainingDuration = 7;
    delete check.effects![0]!.periodicState;
    check.base!.Health = 91;
    expect(compareCore(s, observations)).toEqual([
      'expect[0] saved: base.Health: expected 91, got 90',
      'expect[0] saved: effects[0].remainingDuration: expected 7, got 7.5',
      'expect[0] saved: effects[0].periodicState: expected null, got {"periodElapsed":0.5,"executionCount":2}',
    ]);
  });
});

describe('a world save with grants held by effect instances (§9.8, §14.2, §14.6)', () => {
  const S = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';
  const doc = (schema: string, body: string) => `---\n$schema: ${S}/${schema}.json\n${body}`;
  const game = () => {
    const { game, issues } = loadGame([{ path: 'g.yaml', text: [
      doc('gameplay_tag', 'tags:\n  - tag: Event.Go\n'),
      doc('attribute_set', 'name: Stats\nattributes:\n  - name: Hits\n    defaultBaseValue: 0\n'),
      doc('gameplay_ability', 'name: Ok\n'),
      doc('gameplay_ability', 'name: Keep\ntasks:\n  - type: WaitGameplayEvent\n    params: { eventTag: Event.Go }\n  - type: RemoveEffectFromOwner\n    params: { effectClass: Temp }\n'),
      doc('gameplay_effect', 'name: Gear\ndurationPolicy: Infinite\ngrantedAbilities:\n  - abilityClass: Ok\n    level: 2\n'),
      doc('gameplay_effect', 'name: Temp\ndurationPolicy: Infinite\ngrantedAbilities:\n  - abilityClass: Ok\n'),
      doc('gameplay_controller', 'name: Hero\nownerActor: { actorType: PlayerState }\nattributeSets:\n  - name: Stats\nabilities:\n  - abilityClass: Keep\nstartupEffects:\n  - effectClass: Gear\n  - effectClass: Temp\n'),
      doc('scene', 'name: T\nplacements:\n  - controller: Hero\n    instanceId: p\n    position: [0, 0, 0]\n'),
    ].join('\n') }]);
    expect(issues, JSON.stringify(issues)).toEqual([]);
    return game;
  };

  test('an instance the as-if-cancelled state leaves out goes with its grants; the save validates and loads back', () => {
    const w = createWorld(game());
    const gc = w.controller('p');
    expect(gc.grantedAbilities().map((g) => [g.handle, g.ability, g.sourceEffect?.effect])).toEqual([[1, 'Keep', undefined], [2, 'Ok', 'Gear'], [3, 'Ok', 'Temp']]);
    expect(gc.tryActivateAbilityByName('Keep').activated).toBe(true);
    const s = text(w.save());
    expect(schemaErrors(worldSchema, s)).toEqual([]);
    const snap = s.instances[0]!.snapshot;
    expect(snap.grantedAbilities).toEqual([{ abilityClass: 'Keep', level: 1, handle: '1' }]);
    expect(snap.activeEffects.map((r) => [r.effectClass, r.grantHandles])).toEqual([['Gear', ['2']]]);
    expect(snap.lastGrantHandle).toBe('3');
    expect(gc.grantedAbilities()).toHaveLength(3); // the live world goes on unchanged
    const fresh = createWorld(game());
    fresh.load(s);
    expect(fresh.controller('p').grantedAbilities()).toEqual([
      { handle: 1, ability: 'Keep', level: 1, active: false },
      { handle: 2, ability: 'Ok', level: 2, active: false, sourceEffect: { handle: 1, effect: 'Gear' } },
    ]);
    expect(fresh.controller('p').applyEffect('Temp').handle).toBe(3);
    expect(fresh.controller('p').grantedAbilities().at(-1)).toMatchObject({ handle: 4, sourceEffect: { handle: 3, effect: 'Temp' } });
  });
});
