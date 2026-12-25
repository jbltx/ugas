// world.unload (§18.3 "Unloading a Scene", §4.3 for a call that destroys several GCs) and the `unload` playtest step.
import { describe, expect, test } from 'vitest';
import { normalizeAbility } from '../src/gc/abilities.ts';
import type { GameplayController } from '../src/gc/controller.ts';
import { controllerFromConfig } from '../src/gc/from-config.ts';
import { createHeadlessHost, createWorld, loadGame, parseScript, runScript, type World, type WorldSave } from '../src/index.ts';
import { errorCode, InvalidSavedStateError } from '../src/errors.ts';
import { arenaFiles } from './helpers.ts';

const game = () => loadGame(arenaFiles()).game;
const ARENA = ['player-1', 'goblin-1', 'goblin-2'];

// The cooldown removal after the wait is a cleanup task: it runs when the attempt is cancelled (§8.6).
const hold = normalizeAbility({
  name: 'Hold',
  tasks: [
    { type: 'ApplyEffectToOwner', params: { effectClass: 'FireballCooldown_5s' } },
    { type: 'WaitDelay', params: { duration: 10 } },
    { type: 'RemoveEffectFromOwner', params: { effectClass: 'FireballCooldown_5s' } },
  ],
});

/** Arena with goblin-2 in the lava pit and every instance holding an active `Hold`; logs events by instance id. */
function setup() {
  const regionEvents: string[] = [];
  const w = createWorld(game(), 'Arena', { onRegion: (e) => regionEvents.push(`${e.event} ${e.region} ${e.instance}`) });
  w.setAnchorPose('goblin-2', [0, 0, 10]);
  w.advance(0.1);
  expect(w.regionsOf('goblin-2')).toEqual(['LavaPit']);
  const gcs = new Map(ARENA.map((id) => [w.controller(id), id] as const));
  for (const gc of gcs.keys()) expect(gc.tryActivateAbility(gc.grantAbility(hold)!).activated).toBe(true);
  const group = w.controller('player-1').group;
  const log: string[] = [];
  const name = (gc: GameplayController) => gcs.get(gc) ?? 'outside';
  group.observer = {
    created: () => {},
    effect: (gc, e) => log.push(`${name(gc)} ${e.event} ${e.effect}`),
    ability: (gc, e) => log.push(`${name(gc)} ${e.event} ${e.ability}`),
  };
  return { w, group, gcs, log, regionEvents };
}

describe('world.unload', () => {
  test('the instances are destroyed in creation order, one whole cleanup after another, as §4.3 says', () => {
    const { w, gcs, log } = setup();
    const seen: string[] = [];
    // Each cleanup is whole before the next starts: while one instance's events are emitted, the
    // instances after it are not destroyed yet and the ones before it have left the world.
    const group = w.controller('player-1').group;
    const observer = group.observer!;
    group.observer = {
      ...observer,
      effect: (gc, e) => {
        observer.effect(gc, e);
        seen.push(`${gcs.get(gc)}: ${[...gcs.keys()].map((g) => (g.destroyed ? 'x' : '-')).join('')} ${w.instanceIds.join(',')}`);
      },
    };
    w.unload();
    // Each block starts with step 1: the attempt is cancelled after its cleanup task ran; then step 3.
    for (const id of ARENA) {
      const block = log.filter((l) => l.startsWith(`${id} `));
      expect(block[0]).toBe(`${id} removed FireballCooldown_5s`);
      expect(block.indexOf(`${id} cancelled Hold`)).toBeGreaterThan(0);
      expect(block.at(-1)).not.toContain('cancelled');
    }
    // The blocks are contiguous: player-1's, then goblin-1's, then goblin-2's.
    const order = log.map((l) => l.split(' ')[0]).filter((id, i, all) => id !== all[i - 1]);
    expect(order).toEqual(ARENA);
    expect(log).toContain('goblin-2 removed LavaBurnEffect');
    for (const s of seen) {
      if (s.startsWith('player-1')) expect(s).toBe('player-1: x-- player-1,goblin-1,goblin-2');
      if (s.startsWith('goblin-1')) expect(s).toBe('goblin-1: xx- goblin-1,goblin-2');
      if (s.startsWith('goblin-2')) expect(s).toBe('goblin-2: xxx goblin-2');
    }
    for (const gc of gcs.keys()) {
      expect(gc.destroyed).toBe(true);
      expect(gc.activeEffects()).toEqual([]);
      expect(gc.grantedAbilities()).toEqual([]);
    }
  });

  test('an effect instigated on a GC outside the world keeps running with no instigator; that GC is not destroyed', () => {
    const { w, group } = setup();
    const outside = controllerFromConfig(game(), 'Goblin', { group });
    const player = w.controller('player-1');
    const h = outside.applyEffect('FireballCooldown_5s', { source: player }).handle!;
    w.unload();
    expect(outside.destroyed).toBe(false);
    expect(group.controllers).toEqual([outside]);
    expect(outside.activeEffects().map((e) => e.handle)).toContain(h);
    expect(outside.captureState().effects.find((e) => e.handle === h)!.source).toBeUndefined();
  });

  test('the regions are torn down after the instances, and no exit is reported for their members', () => {
    const { w, regionEvents, log } = setup();
    const regionsDuring: number[] = [];
    const group = w.controller('player-1').group;
    const observer = group.observer!;
    group.observer = { ...observer, effect: (gc, e) => { observer.effect(gc, e); regionsDuring.push(w.getSnapshot().regions.length); } };
    w.unload();
    expect(regionsDuring.length).toBeGreaterThan(0);
    expect(regionsDuring.every((n) => n === 1)).toBe(true);
    expect(regionEvents).toEqual(['entered LavaPit goblin-2']);
    // The region's effects went with goblin-2's GC, as ordinary removals of its cleanup.
    expect(log.filter((l) => l.includes('LavaBurn') || l.includes('Region'))).toEqual(['goblin-2 removed LavaBurnEffect', 'goblin-2 removed <Region LavaPit GrantedTags>']);
    expect(w.getSnapshot().regions).toEqual([]);
    w.advance(0.1);
    w.evaluateRegions();
    expect(regionEvents).toEqual(['entered LavaPit goblin-2']);
  });

  test('requested inside an operation, it is carried out when the outermost operation completes', () => {
    const w = createWorld(game(), 'Arena');
    const goblin = w.controller('goblin-1');
    const seen: string[] = [];
    goblin.group.observer = {
      created: () => {},
      effect: (gc, e) => {
        if (gc !== goblin || e.event !== 'applied') return;
        w.unload();
        w.unload(); // a second request does nothing
        seen.push(`in handler: ${w.instanceIds.join(',')} destroyed=${goblin.destroyed} regions=${w.getSnapshot().regions.length}`);
      },
      ability: () => {},
    };
    goblin.applyEffect('SimpleDamageEffect');
    expect(seen).toEqual(['in handler: player-1,goblin-1,goblin-2 destroyed=false regions=1']);
    expect(goblin.destroyed).toBe(true);
    expect(w.instanceIds).toEqual([]);
    expect(w.getSnapshot().regions).toEqual([]);
  });

  test('idempotent: a second call and a call on an unloaded world do nothing', () => {
    const { w, log } = setup();
    w.unload();
    const n = log.length;
    let heard = 0;
    w.subscribe(() => heard++);
    w.unload();
    expect(log.length).toBe(n);
    expect(heard).toBe(0);
  });

  test('an unloaded world holds no placement; calls that name one throw, a save is refused, the others work', () => {
    const w = createWorld(game(), 'Arena');
    w.setRawInput('Key.D', 1);
    w.advance(0.1);
    w.unload();
    const snap = w.getSnapshot();
    expect(snap.instances).toEqual([]);
    expect(snap.regions).toEqual([]);
    expect(snap.spawnPoints).toEqual([]);
    expect(snap.scene).toBe('Arena');
    expect(w.instanceIds).toEqual([]);
    expect(() => w.controller('player-1')).toThrow(/unknown instance "player-1"/);
    expect(() => w.destroy('player-1')).toThrow(/destroy: unknown instance "player-1"/);
    expect(() => w.regionsOf('goblin-2')).toThrow(/unknown instance/);
    expect(() => w.setAnchorPose('player-1', [0, 0, 0])).toThrow(/unknown instance/);
    expect(() => w.setPlayerInstance(0, 'player-1')).toThrow(/unknown instance/);
    // A capture names its scene: with none it is refused and changes nothing (§14.2, §18.3).
    expect(codeOf(() => w.save())).toBe('capture-refused');
    // A load into it is an ordinary world load; this one is refused, and the world stays unloaded.
    expect(() => w.load({})).toThrow(InvalidSavedStateError);
    expect(w.getSnapshot().regions).toEqual([]);
    expect(w.getSnapshot().spawnPoints).toEqual([]);
    w.setPlayerInstance(0, null);
    w.setRawInput('Key.D', 0);
    w.setRawInput('Key.A', 1);
    expect(w.bindingsForAction('Move').length).toBeGreaterThan(0);
    w.advance(0.5);
    w.evaluateRegions();
    expect(w.getSnapshot().instances).toEqual([]);
    expect(w.getSnapshot().time).toBeCloseTo(0.6);
    expect(w.activeCues()).toEqual([]);
  });

  test('a save taken before the unload loads into a new world of the same scene and gives the saved state', () => {
    const w = createWorld(game(), 'Arena');
    w.controller('goblin-1').applyEffect('SimpleDamageEffect');
    w.advance(0.2);
    const saved = JSON.parse(JSON.stringify(w.save()));
    const health = w.controller('goblin-1').currentValue('Health');
    w.unload();
    const next = createWorld(game(), 'Arena');
    next.load(saved);
    expect(next.instanceIds).toEqual(ARENA);
    expect(next.controller('goblin-1').currentValue('Health')).toBe(health);
    expect(JSON.parse(JSON.stringify(next.save()))).toEqual(saved);
  });
});

const codeOf = (f: () => unknown) => {
  try { f(); } catch (e) { return errorCode(e); }
  return undefined;
};

/** A world of Arena whose last instance, `stray`, is no placement: a world load created it from `controller` (§14.6). */
function withStray(regionEvents: string[] = []) {
  const w = createWorld(game(), 'Arena', { onRegion: (e) => regionEvents.push(`${e.event} ${e.region} ${e.instance}`) });
  const save = JSON.parse(JSON.stringify(w.save())) as WorldSave;
  const copy = JSON.parse(JSON.stringify(save.instances[1]));
  copy.instanceId = 'stray';
  copy.controller = 'Goblin';
  copy.snapshot.ownerActorId = 'stray';
  copy.snapshot.activeEffects = copy.snapshot.activeEffects.filter((r: { activationOrder?: number }) => r.activationOrder === undefined);
  save.instances.push(copy);
  w.load(save);
  return w;
}

describe('world.unload: an instance that is no placement stays (§18.3)', () => {
  test('it keeps its anchor and its place, and leaves the regions as by an exit', () => {
    const regionEvents: string[] = [];
    const w = withStray(regionEvents);
    w.setAnchorPose('stray', [0, 0, 10]);
    w.advance(0.1);
    expect(w.regionsOf('stray')).toEqual(['LavaPit']);
    const stray = w.controller('stray');
    const placed = ARENA.map((id) => w.controller(id));
    expect(stray.activeEffects().map((e) => e.effect)).toContain('LavaBurnEffect');
    w.unload();
    expect(placed.every((gc) => gc.destroyed)).toBe(true);
    expect(stray.destroyed).toBe(false);
    expect(w.instanceIds).toEqual(['stray']);
    expect(w.controller('stray')).toBe(stray);
    expect(stray.anchor).toEqual([0, 0, 10]);
    // The exit removed what the region applied, its GrantedTags included, and was reported.
    expect(stray.activeEffects().map((e) => e.effect).filter((n) => n.includes('Lava') || n.includes('Region'))).toEqual([]);
    expect(regionEvents.at(-1)).toBe('left LavaPit stray');
    expect(w.getSnapshot().instances.map((i) => i.id)).toEqual(['stray']);
    expect(w.getSnapshot().regions).toEqual([]);
    // It goes on: it can be named, moved, advanced, destroyed; regions find nothing.
    w.setAnchorPose('stray', [1, 0, 0]);
    w.advance(0.1);
    w.evaluateRegions();
    expect(regionEvents.at(-1)).toBe('left LavaPit stray');
    expect(codeOf(() => w.save())).toBe('capture-refused');
  });

  test('a world load brings the scene back inside the call and ends the survivor', () => {
    const w = createWorld(game(), 'Arena');
    w.controller('goblin-1').applyEffect('SimpleDamageEffect');
    w.advance(0.2);
    const saved = JSON.parse(JSON.stringify(w.save()));
    const health = w.controller('goblin-1').currentValue('Health');
    const s = withStray();
    const stray = s.controller('stray');
    s.unload();
    // A refused load leaves the world unloaded, with nothing rebuilt and the survivor there.
    expect(() => s.load({ ...saved, scene: 'Nowhere' })).toThrow();
    expect(s.getSnapshot().regions).toEqual([]);
    expect(s.getSnapshot().spawnPoints).toEqual([]);
    expect(s.instanceIds).toEqual(['stray']);
    expect(codeOf(() => s.save())).toBe('capture-refused');
    let told = 0;
    s.subscribeLoad(() => told++);
    s.load(saved);
    expect(told).toBe(1);
    expect(stray.destroyed).toBe(true);
    expect(s.instanceIds).toEqual(ARENA);
    expect(s.getSnapshot().regions.map((r) => r.name)).toEqual(['LavaPit']);
    expect(s.getSnapshot().spawnPoints).toEqual(createWorld(game(), 'Arena').getSnapshot().spawnPoints);
    expect(s.controller('goblin-1').currentValue('Health')).toBe(health);
    expect(JSON.parse(JSON.stringify(s.save()))).toEqual(saved);
    // The loaded world is whole again: regions are evaluated, a second unload works.
    s.setAnchorPose('goblin-2', [0, 0, 10]);
    s.advance(0.1);
    expect(s.regionsOf('goblin-2')).toEqual(['LavaPit']);
    s.unload();
    expect(s.instanceIds).toEqual([]);
  });

  test('the headless host and the viewer port read a world loaded after an unload', async () => {
    const w = createWorld(game(), 'Arena');
    const saved = JSON.parse(JSON.stringify(w.save()));
    w.unload();
    w.load(saved);
    const script = parseScript({ steps: [{ advance: 0.1 }, { observe: 'after' }] });
    const out = await runScript(script, createHeadlessHost(w));
    expect(out.after!.instances.length).toBe(3);
    expect(out.after!.regions.length).toBe(1);
    const port: World = w;
    let heard = 0;
    const off = port.subscribe(() => heard++);
    port.advance(0.1);
    off();
    expect(heard).toBe(1);
    expect(port.getSnapshot().instances.length).toBe(3);
  });
});

describe('world.unload is one request (§18.3, §4.3)', () => {
  test('a destroy requested after it in the same operation does not overtake its destructions', () => {
    const w = withStray();
    const goblin = w.controller('goblin-1');
    const group = goblin.group;
    const order: string[] = [];
    const ids = new Map(w.instanceIds.map((id) => [w.controller(id), id] as const));
    let once = true;
    group.observer = {
      created: () => {},
      effect: (gc, e) => {
        if (e.event === 'removed' && !order.includes(ids.get(gc)!)) order.push(ids.get(gc)!);
        if (gc !== goblin || e.event !== 'applied' || !once) return;
        once = false;
        w.unload();
        w.destroy('stray'); // no placement: carried out after the whole unload
        w.destroy('player-1'); // a placement: its destruction is the unload's, this one does nothing
      },
      ability: () => {},
    };
    goblin.applyEffect('SimpleDamageEffect');
    expect(order.filter((id) => id !== 'stray')).toEqual(ARENA);
    expect(order.at(-1)).toBe('stray');
    expect(w.instanceIds).toEqual([]);
  });
});

describe('the unload playtest step', () => {
  const steps = [{ advance: 0.1 }, { observe: 'before' }, { unload: true }, { advance: 0.1 }, { observe: 'after' }];

  test('parsed, run by the headless host with the same output twice, refused by a host that cannot unload', async () => {
    const script = parseScript({ steps });
    expect(script.steps[2]).toEqual({ unload: true });
    expect(() => parseScript({ steps: [{ unload: 1 }] })).toThrow(/steps\[0\]\.unload: must be true/);
    const run = async () => JSON.stringify(await runScript(script, createHeadlessHost(createWorld(game(), 'Arena'))));
    const out = await run();
    expect(await run()).toBe(out);
    const parsed = JSON.parse(out);
    expect(parsed.before.instances.length).toBe(3);
    expect(parsed.after.instances).toEqual([]);
    expect(parsed.after.regions).toEqual([]);
    const h = createHeadlessHost(createWorld(game(), 'Arena'));
    await expect(runScript(script, { set: h.set, advance: h.advance, snapshot: h.snapshot })).rejects.toThrow(/cannot unload/);
  });
});
