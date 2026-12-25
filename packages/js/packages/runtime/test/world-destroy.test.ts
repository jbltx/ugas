// world.destroy (§4.3 in a world), the `destroy` playtest step, and §10 rule 1 for a target a world load replaced.
import { describe, expect, test } from 'vitest';
import { normalizeAbility } from '../src/gc/abilities.ts';
import { controllerFromConfig } from '../src/gc/from-config.ts';
import { createHeadlessHost, createWorld, loadGame, parseScript, runScript } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

const game = () => loadGame(arenaFiles()).game;
const ids = (w: ReturnType<typeof createWorld>) => w.getSnapshot().instances.map((i) => i.id);

describe('world.destroy', () => {
  test('the GC is destroyed and the instance leaves the snapshot, the ids, the group, the anchors and the save', () => {
    const w = createWorld(game(), 'Arena');
    const goblin = w.controller('goblin-1');
    const group = goblin.group;
    w.setAnchorPose('goblin-1', [5, 0, 3]);
    w.destroy('goblin-1');
    expect(goblin.destroyed).toBe(true);
    expect(goblin.activeEffects()).toEqual([]);
    expect(w.instanceIds).toEqual(['player-1', 'goblin-2']);
    expect(ids(w)).toEqual(['player-1', 'goblin-2']);
    expect(group.controllers).not.toContain(goblin);
    expect(() => w.controller('goblin-1')).toThrow(/unknown instance "goblin-1"/);
    expect(() => w.setAnchorPose('goblin-1', [0, 0, 0])).toThrow(/unknown instance/);
    expect(() => w.destroy('goblin-1')).toThrow(/destroy: unknown instance "goblin-1"/);
    w.advance(0.1);
    expect(w.save().instances.map((i) => i.instanceId)).toEqual(['player-1', 'goblin-2']);
  });

  test('requested inside an operation, it is carried out when that operation completes', () => {
    const w = createWorld(game(), 'Arena');
    const goblin = w.controller('goblin-1');
    const group = goblin.group;
    const seen: string[] = [];
    group.observer = {
      created: () => {},
      effect: (gc, e) => {
        if (gc !== goblin || e.event !== 'applied') return;
        w.destroy('goblin-1');
        w.destroy('goblin-1'); // a second request while one is pending does nothing
        seen.push(`in handler: destroyed=${goblin.destroyed} listed=${w.instanceIds.includes('goblin-1')}`);
      },
      ability: () => {},
    };
    goblin.applyEffect('SimpleDamageEffect');
    expect(seen).toEqual(['in handler: destroyed=false listed=true']);
    expect(goblin.destroyed).toBe(true);
    expect(w.instanceIds).toEqual(['player-1', 'goblin-2']);
  });

  test('the world\'s listeners hear of it outside any operation: a listener can save', () => {
    const w = createWorld(game(), 'Arena');
    const saved: string[][] = [];
    w.subscribe(() => saved.push(w.save().instances.map((i) => i.instanceId)));
    w.destroy('goblin-1');
    expect(saved).toEqual([['player-1', 'goblin-2']]);
  });

  test('region membership goes with it, and no exit is reported', () => {
    const events: string[] = [];
    const w = createWorld(game(), 'Arena', { onRegion: (e) => events.push(`${e.event} ${e.instance}`) });
    w.setAnchorPose('goblin-2', [0, 0, 10]);
    w.advance(0.1);
    expect(w.regionsOf('goblin-2')).toEqual(['LavaPit']);
    w.destroy('goblin-2');
    w.advance(0.1);
    expect(events).toEqual(['entered goblin-2']);
    expect(w.save().instances.every((i) => i.instanceId !== 'goblin-2')).toBe(true);
  });

  test('its player controls nothing; a pending change of GC to it is dropped', () => {
    const w = createWorld(game(), 'Arena');
    w.setRawInput('Key.D', 1);
    w.advance(0.1);
    w.destroy('player-1');
    w.advance(0.1);
    const snap = w.getSnapshot();
    expect(snap.instances.some((i) => i.controlled)).toBe(false);
    w.setPlayerInstance(0, 'goblin-1');
    w.destroy('goblin-1');
    w.advance(0.1);
    expect(w.getSnapshot().instances.some((i) => i.controlled)).toBe(false);
    w.setPlayerInstance(0, 'goblin-2');
    w.advance(0.1);
    expect(w.getSnapshot().instances.find((i) => i.controlled)?.id).toBe('goblin-2');
  });

  test('a later load rebuilds the world from its save: an earlier save brings the instance back as a new GC', () => {
    const w = createWorld(game(), 'Arena');
    const before = JSON.parse(JSON.stringify(w.save()));
    const old = w.controller('goblin-1');
    w.destroy('goblin-1');
    const after = JSON.parse(JSON.stringify(w.save()));
    w.load(before);
    expect(w.instanceIds).toEqual(['player-1', 'goblin-1', 'goblin-2']);
    const back = w.controller('goblin-1');
    expect(back).not.toBe(old);
    expect(back.destroyed).toBe(false);
    expect(back.currentValue('Health')).toBe(60);
    expect(w.controller('player-1').group.controllers).toEqual(['player-1', 'goblin-1', 'goblin-2'].map((id) => w.controller(id)));
    w.load(after);
    expect(w.instanceIds).toEqual(['player-1', 'goblin-2']);
  });
});

describe('§10 rule 1: a target replaced by a world load', () => {
  const poke = normalizeAbility({
    name: 'Poke',
    tasks: [
      { type: 'WaitDelay', params: { duration: 1 } },
      { type: 'ApplyEffectToTarget', params: { effectClass: 'SimpleDamageEffect' } },
      { type: 'ApplyEffectToOwner', params: { effectClass: 'SimpleDamageEffect' } },
    ],
  });
  const setup = () => {
    const g = game();
    const w = createWorld(g, 'Arena');
    const player = w.controller('player-1');
    const outside = controllerFromConfig(g, 'Goblin', { group: player.group });
    const h = outside.grantAbility(poke)!;
    expect(outside.tryActivateAbility(h, player).activated).toBe(true);
    return { w, player, outside, h };
  };

  test('without a load, the supplied target is hit', () => {
    const { w, player } = setup();
    const health = player.currentValue('Health');
    w.advance(1);
    expect(player.currentValue('Health')).toBeLessThan(health);
  });

  test('after a load, the restored instance is not selected: nothing is applied, the sequence continues, the attempt is not cancelled', () => {
    const { w, player, outside, h } = setup();
    const s = JSON.parse(JSON.stringify(w.save()));
    w.load(s);
    // The restored instance is a new controller (§14.6 rule 8); the old one no longer exists.
    const loaded = w.controller('player-1');
    expect(loaded).not.toBe(player);
    const health = loaded.currentValue('Health');
    const own = outside.currentValue('Health');
    const cancelled: string[] = [];
    loaded.group.observer = { created: () => {}, effect: () => {}, ability: (_, e) => { if (e.event === 'cancelled') cancelled.push(e.ability); } };
    w.advance(1);
    expect(loaded.currentValue('Health')).toBe(health);
    expect(outside.currentValue('Health')).toBeLessThan(own); // the task after it ran
    expect(outside.isAbilityActive(h)).toBe(false);
    expect(cancelled).toEqual([]);
  });
});

describe('the destroy playtest step', () => {
  test('parsed, run by the headless host, refused by a host that cannot destroy', async () => {
    const script = parseScript({ steps: [{ advance: 0.1 }, { destroy: 'goblin-1' }, { advance: 0.1 }, { observe: 'end' }] });
    expect(script.steps[1]).toEqual({ destroy: 'goblin-1' });
    expect(() => parseScript({ steps: [{ destroy: '' }] })).toThrow(/steps\[0\]\.destroy/);
    const out = await runScript(script, createHeadlessHost(createWorld(game(), 'Arena')));
    expect(out.end!.instances.map((i) => i.id)).toEqual(['player-1', 'goblin-2']);
    const h = createHeadlessHost(createWorld(game(), 'Arena'));
    await expect(runScript(script, { set: h.set, advance: h.advance, snapshot: h.snapshot })).rejects.toThrow(/cannot destroy/);
    await expect(runScript(parseScript({ steps: [{ destroy: 'nobody' }] }), h)).rejects.toThrow(/unknown instance "nobody"/);
  });
});
