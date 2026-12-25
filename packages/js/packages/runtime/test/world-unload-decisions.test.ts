// world.unload as §18.3 "Unload semantics" says, with the maintainer's decisions: unchanged until
// carried out, one open operation while carried out, deferred unloads and their notice, a world load
// that drops a queued unload, and `detach`.
import { describe, expect, test } from 'vitest';
import { createWorld, loadGame, restoreController, type WorldSave } from '../src/index.ts';
import { errorCode } from '../src/errors.ts';
import { arenaFiles } from './helpers.ts';

const game = () => loadGame(arenaFiles()).game;
const ARENA = ['player-1', 'goblin-1', 'goblin-2'];

const codeOf = (f: () => unknown) => {
  try { f(); } catch (e) { return errorCode(e); }
  return undefined;
};

/** Runs `fn` once, from a `subscribe` listener, when `id` has left the world: between operations, while destructions are carried out. */
function onLeave(w: ReturnType<typeof createWorld>, id: string, fn: () => void): void {
  let done = false;
  w.subscribe(() => {
    if (done || w.instanceIds.includes(id)) return;
    done = true;
    fn();
  });
}

/** A world of Arena whose last instance, `stray`, a world load created from `controller` (§14.6). */
function withStray() {
  const w = createWorld(game(), 'Arena');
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

describe('an unload is unchanged until carried out (decision 1)', () => {
  test('queued between operations, the world still holds its scene and saves as usual', () => {
    const w = createWorld(game(), 'Arena');
    let saved: WorldSave | undefined;
    let regions = -1;
    onLeave(w, 'goblin-1', () => {
      w.unload();
      regions = w.getSnapshot().regions.length;
      saved = w.save();
    });
    w.destroy('goblin-1');
    expect(regions).toBe(1);
    expect(saved!.instances.map((i) => i.instanceId)).toEqual(['player-1', 'goblin-2']);
    expect(w.instanceIds).toEqual([]);
  });
});

describe('a world that holds no scene (decisions 2 and 4)', () => {
  test('after the unload a save is refused and a second unload does nothing and tells nothing', () => {
    const w = createWorld(game(), 'Arena');
    expect(w.save().instances.length).toBe(3);
    w.unload();
    expect(codeOf(() => w.save())).toBe('capture-refused');
    let heard = 0;
    w.subscribe(() => heard++);
    w.subscribeUnload(() => heard++);
    w.unload();
    expect(heard).toBe(0);
  });
});

describe('an unload being carried out is one open operation (decision 3)', () => {
  test('a capture, a restore and a world load made from a listener during it are refused', () => {
    const w = withStray();
    const saved = JSON.parse(JSON.stringify(w.save()));
    const stray = w.controller('stray');
    const codes: (string | undefined)[] = [];
    onLeave(w, 'player-1', () => {
      codes.push(codeOf(() => w.save()));
      codes.push(codeOf(() => w.load(saved)));
      codes.push(codeOf(() => restoreController(stray, {}, {} as never)));
    });
    w.unload();
    expect(codes).toEqual(['capture-refused', 'load-too-early', 'load-too-early']);
    expect(w.instanceIds).toEqual(['stray']);
    // Complete: the world holds no scene, and a world load is accepted again.
    w.load(saved);
    expect(w.instanceIds).toEqual([...ARENA, 'stray']);
  });

  test('a second unload requested while one is carried out does nothing', () => {
    const w = createWorld(game(), 'Arena');
    let told = 0;
    w.subscribeUnload(() => told++);
    let heard = 0;
    onLeave(w, 'player-1', () => w.unload());
    w.subscribe(() => heard++);
    w.unload();
    expect(w.instanceIds).toEqual([]);
    // Three leaves and one completion; no second unload.
    expect(heard).toBe(4);
    expect(told).toBe(0);
  });
});

describe('when an unload is carried out (decisions 5, 6, 7)', () => {
  test('requested between operations with nothing in progress: complete on return, no completion notice', () => {
    const w = createWorld(game(), 'Arena');
    let told = 0;
    let heard = 0;
    w.subscribeUnload(() => told++);
    w.subscribe(() => heard++);
    w.unload();
    expect(w.instanceIds).toEqual([]);
    expect(told).toBe(0);
    expect(heard).toBe(4);
  });

  test('requested inside an operation: deferred, and the host is told once when it completes', () => {
    const w = createWorld(game(), 'Arena');
    const goblin = w.controller('goblin-1');
    const told: string[] = [];
    w.subscribeUnload(() => told.push(w.instanceIds.join(',')));
    goblin.group.observer = {
      created: () => {},
      effect: (gc, e) => { if (gc === goblin && e.event === 'applied') { w.unload(); w.unload(); } },
      ability: () => {},
    };
    goblin.applyEffect('SimpleDamageEffect');
    expect(told).toEqual(['']);
  });

  test('requested while queued destructions are carried out: queued after them, carried out, and told once', () => {
    const w = withStray();
    const goblin = w.controller('goblin-1');
    const ids = new Map(w.instanceIds.map((id) => [w.controller(id), id] as const));
    const order: string[] = [];
    const told: number[] = [];
    let once = true;
    goblin.group.observer = {
      created: () => {},
      effect: (gc, e) => {
        if (e.event === 'removed' && !order.includes(ids.get(gc)!)) order.push(ids.get(gc)!);
        if (gc !== goblin || e.event !== 'applied' || !once) return;
        once = false;
        w.destroy('goblin-2');
        w.destroy('stray');
      },
      ability: () => {},
    };
    // When goblin-2 has left, between operations, the stray's destruction is still queued.
    onLeave(w, 'goblin-2', () => w.unload());
    w.subscribeUnload(() => told.push(w.instanceIds.length));
    goblin.applyEffect('SimpleDamageEffect');
    expect(order).toEqual(['goblin-2', 'stray', 'player-1', 'goblin-1']);
    expect(w.instanceIds).toEqual([]);
    expect(told).toEqual([0]);
    expect(codeOf(() => w.save())).toBe('capture-refused');
  });
});

describe('a world load and a queued unload (decision 8)', () => {
  test('an accepted load drops the queued unload: it is never carried out and tells nothing', () => {
    const w = createWorld(game(), 'Arena');
    const saved = JSON.parse(JSON.stringify(w.save()));
    let told = 0;
    w.subscribeUnload(() => told++);
    onLeave(w, 'goblin-1', () => {
      w.unload();
      w.load(saved);
    });
    w.destroy('goblin-1');
    expect(told).toBe(0);
    expect(w.instanceIds).toEqual(ARENA);
    expect(w.getSnapshot().regions.length).toBe(1);
    expect(w.save().instances.length).toBe(3);
    // The world holds its scene: a later unload is carried out.
    w.unload();
    expect(w.instanceIds).toEqual([]);
  });

  test('a refused load drops nothing: the queued unload is still carried out and told', () => {
    const w = createWorld(game(), 'Arena');
    let told = 0;
    w.subscribeUnload(() => told++);
    onLeave(w, 'goblin-1', () => {
      w.unload();
      expect(() => w.load({})).toThrow();
    });
    w.destroy('goblin-1');
    expect(told).toBe(1);
    expect(w.instanceIds).toEqual([]);
    expect(codeOf(() => w.save())).toBe('capture-refused');
  });
});

describe('world.detach (decision 9)', () => {
  test('a detached instance survives the unload, keeps its id and leaves the region as by an exit', () => {
    const events: string[] = [];
    const w = createWorld(game(), 'Arena', { onRegion: (e) => events.push(`${e.event} ${e.region} ${e.instance}`) });
    w.setAnchorPose('player-1', [0, 0, 10]);
    w.advance(0.1);
    expect(w.regionsOf('player-1')).toEqual(['LavaPit']);
    const player = w.controller('player-1');
    w.detach('player-1');
    w.detach('player-1'); // harmless
    // Still the placement's instance: a save writes it as a placement entry.
    const entry = w.save().instances[0]!;
    expect([entry.instanceId, entry.controller, entry.team]).toEqual(['player-1', undefined, undefined]);
    w.unload();
    expect(player.destroyed).toBe(false);
    expect(w.instanceIds).toEqual(['player-1']);
    expect(w.controller('player-1')).toBe(player);
    expect(events.at(-1)).toBe('left LavaPit player-1');
    expect(player.activeEffects().map((e) => e.effect).filter((n) => n.includes('Lava'))).toEqual([]);
  });

  test('which instances are destroyed is read when the unload starts', () => {
    const w = createWorld(game(), 'Arena');
    const goblin = w.controller('goblin-1');
    const goblin2 = w.controller('goblin-2');
    let once = true;
    goblin.group.observer = {
      created: () => {},
      effect: (gc, e) => {
        // Detached while the unload is queued: not destroyed.
        if (gc === goblin && e.event === 'applied' && once) { once = false; w.unload(); w.detach('player-1'); }
        // Detached during the unload, by an end handler of goblin-1: destroyed all the same.
        if (gc === goblin && e.event === 'removed') w.detach('goblin-2');
      },
      ability: () => {},
    };
    goblin.applyEffect('SimpleDamageEffect');
    expect(w.instanceIds).toEqual(['player-1']);
    expect(goblin2.destroyed).toBe(true);
  });

  test('detachment is not saved; an unknown id is refused, an instance that is no placement\'s is left as it is', () => {
    const w = createWorld(game(), 'Arena');
    w.detach('player-1');
    w.load(w.save());
    w.unload();
    expect(w.instanceIds).toEqual([]);
    expect(codeOf(() => w.detach('nobody'))).toBe('unknown-reference');
    const s = withStray();
    const before = s.save();
    s.detach('stray');
    expect(s.save()).toEqual(before);
    s.unload();
    expect(s.instanceIds).toEqual(['stray']);
  });
});
