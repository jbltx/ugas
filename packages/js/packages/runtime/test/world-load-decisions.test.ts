// A world load creates its instances and ends the controllers the world held (§14.6 rules 4 to 12),
// destruction's generated effects (§4.3 step 3), pending attempts at a restore or a load (§8.8.1),
// loads made too early (§14.4) and outside instigators (§14.4 step 6).
import { describe, expect, test } from 'vitest';
import { errorCode, InvalidSavedStateError } from '../src/errors.ts';
import { ControllerGroup, GameplayController } from '../src/gc/controller.ts';
import { controllerFromConfig } from '../src/gc/from-config.ts';
import { nearest } from '../src/gc/spatial.ts';
import { attributeSetsOf, captureController, restoreController } from '../src/persistence.ts';
import { normalizeAbility } from '../src/gc/abilities.ts';
import { createHeadlessHost, createWorld, loadGame, type WorldOptions } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

const yaml = (path: string, lines: string[]) => ({ path, text: [...lines, ''].join('\n') });
const extra = [
  yaml('entities/extra_effects.yaml', [
    '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json', 'name: Siphon', 'durationPolicy: Infinite',
    'modifiers:', '  - attribute: Armor', '    operation: Add', '    magnitude: { type: AttributeBased, backingAttribute: AttackPower }',
    '---', '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json', 'name: Might', 'durationPolicy: Infinite',
    'modifiers:', '  - attribute: AttackPower', '    operation: Add', '    magnitude: { type: ScalableFloat, value: 10 }',
    '---', '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json', 'name: Chain', 'durationPolicy: HasDuration',
    'duration: { type: ScalableFloat, value: 1 }', 'executionPolicy: RunInSequence',
    '---', '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json', 'name: Brand', 'durationPolicy: Infinite',
    'modifiers:', '  - attribute: Armor', '    operation: Add', '    magnitude: { type: AttributeBased, backingAttribute: AttackPower, snapshot: true }',
  ]),
];
const game = () => loadGame([...arenaFiles(), ...extra]).game;
type Save = Record<string, any>;
const text = (v: unknown): Save => JSON.parse(JSON.stringify(v));
const seeds: WorldOptions['seeds'] = (id) => ({ 'player-1': '11', 'goblin-1': '12', 'goblin-2': '13' } as Record<string, string>)[id];
const removedBy = (gc: GameplayController) => gc.group.events.filter((e) => e.controller === gc && e.event.event === 'removed').map((e) => e.event.effect);

describe('§14.6 rule 8: a world load creates every instance it lists', () => {
  test('every instance is a new controller; the old one no longer exists and answers as a destroyed one (§4.3)', () => {
    const w = createWorld(game());
    const old = w.controller('player-1');
    const before = old.baseValue('Health');
    old.applyEffect('Might');
    const s = text(w.save());
    const events = w.controller('goblin-1').group.events.length;
    w.load(s);
    const now = w.controller('player-1');
    expect(now).not.toBe(old);
    expect(old.destroyed).toBe(true);
    // The load ended it quietly: no event, no cue.
    expect(old.group.events.length).toBe(events);
    expect(w.drainCues()).toEqual([]);
    // A call on it answers as on a GC that holds nothing (§4.3).
    expect(old.activeEffects()).toEqual([]);
    expect(old.grantedAbilities()).toEqual([]);
    expect(old.explicitTags().size).toBe(0);
    expect(old.currentValue('AttackPower')).toBe(old.baseValue('AttackPower'));
    expect(old.baseValue('Health')).toBe(before);
    expect(old.applyEffect('Might')).toEqual({ outcome: 'rejected', handle: null });
    expect(old.grantAbility('FireballAbility')).toBeNull();
    expect(old.group.controllers).not.toContain(old);
    let err: unknown;
    try { restoreController(old, s.instances[0].snapshot, { ownerActorId: 'player-1', attributeSets: attributeSetsOf(w.game, 'PlayerCharacter') }); } catch (e) { err = e; }
    expect(errorCode(err)).toBe('unknown-reference');
    // The new one has the saved state.
    expect(now.activeEffects().map((e) => e.effect)).toContain('Might');
  });

  test('an active ability on a controller the load ends: no task, no end handler, no event, no cue', () => {
    const w = createWorld(game());
    const s = text(w.save());
    const old = w.controller('player-1');
    const hold = normalizeAbility({
      name: 'Hold', activationOwnedTags: ['State.Holding'],
      tasks: [
        { type: 'ApplyEffectToOwner', params: { effectClass: 'Might' } },
        { type: 'WaitGameplayEvent', params: { eventTag: 'Event.Never' } },
        { type: 'RemoveEffectFromOwner', params: { effectClass: 'Might' } }, // a cleanup task: runs on a cancel (§10.7 rule 5)
      ],
    });
    expect(old.tryActivateAbility(old.grantAbility(hold)!).activated).toBe(true);
    w.drainCues();
    const abilityEvents: string[] = [];
    old.group.observer = { created: () => {}, effect: () => {}, ability: (_, e) => abilityEvents.push(e.event) };
    const events = old.group.events.length;
    w.load(s);
    expect(abilityEvents).toEqual([]);
    expect(old.group.events.length).toBe(events);
    expect(removedBy(old)).toEqual([]);
    expect(w.drainCues()).toEqual([]);
    expect(old.tagCount('State.Holding')).toBe(0);
    expect(w.controller('player-1').activeEffects().map((e) => e.effect)).toEqual(['<OwnedTags>']);
  });

  test('an accepted load first closes the instant for a GC outside the world; the loaded instances rank after what that started', () => {
    const g = game();
    const group = new ControllerGroup();
    const w = createWorld(g, 'Arena', { group });
    const s = text(w.save());
    const outside = controllerFromConfig(g, 'Goblin', { group });
    outside.applyEffect('Chain');
    outside.applyEffect('Chain'); // waits behind the first
    group.advanceUntil(1); // the first expires at 1, not processed yet
    expect(outside.captureState().effects.filter((e) => e.effect === 'Chain').map((e) => e.state)).toEqual(['active', 'queued']);
    w.load(s);
    const chain = outside.captureState().effects.filter((e) => e.effect === 'Chain');
    expect(chain.map((e) => e.state)).toEqual(['active']);
    const loaded = w.instanceIds.flatMap((id) => w.controller(id).captureState().effects.map((e) => e.order));
    expect(loaded.length).toBeGreaterThan(0);
    expect(Math.min(...loaded)).toBeGreaterThan(chain[0]!.order);
  });

  test('a refused load closes nothing: the event due now on a GC outside the world stays pending (rule 10)', () => {
    const run = (refuse: boolean) => {
      const g = game();
      const group = new ControllerGroup();
      const w = createWorld(g, 'Arena', { group });
      const s = text(w.save());
      const outside = controllerFromConfig(g, 'Goblin', { group });
      outside.applyEffect('Chain');
      outside.applyEffect('Chain'); // waits behind the first
      group.advanceUntil(1); // the first expires at 1, not processed yet
      w.drainCues();
      const states = () => outside.captureState().effects.filter((e) => e.effect === 'Chain').map((e) => e.state);
      const events = group.events.length;
      const held = [...group.controllers];
      if (refuse) {
        s.instances[2].snapshot.attributeSets[0].attributes[0].currentValue = -1;
        expect(() => w.load(s)).toThrow(InvalidSavedStateError);
        expect(states()).toEqual(['active', 'queued']);
        expect(group.events.length).toBe(events);
        expect(w.drainCues()).toEqual([]);
        expect(group.controllers).toEqual(held);
        group.flush();
      } else {
        w.load(s);
        expect(group.events.slice(events).filter((e) => e.controller === outside).length).toBeGreaterThan(0);
      }
      // Either way the first expired and the second runs.
      expect(states()).toEqual(['active']);
      expect(group.events.slice(events).some((e) => e.controller === outside && e.event.event === 'expired')).toBe(true);
      const probe = new GameplayController({ attributes: [], group });
      return { refuse, number: group.idOf(probe), key: group.nextOrder(), chain: outside.captureState().effects.find((e) => e.effect === 'Chain')!.handle };
    };
    const refused = run(true);
    // The refusal took no number, ordering key or handle: the flush after it gives what a fresh group gives.
    const fresh = (() => {
      const g = game();
      const group = new ControllerGroup();
      createWorld(g, 'Arena', { group });
      const outside = controllerFromConfig(g, 'Goblin', { group });
      outside.applyEffect('Chain');
      outside.applyEffect('Chain');
      group.advanceUntil(1);
      group.flush();
      const probe = new GameplayController({ attributes: [], group });
      return { refuse: true, number: group.idOf(probe), key: group.nextOrder(), chain: outside.captureState().effects.find((e) => e.effect === 'Chain')!.handle };
    })();
    expect(refused).toEqual(fresh);
    run(false);
  });

  test('a save without Stream gives the same later draws in a played world and in a fresh one when the host gives the Seeds', () => {
    const played = createWorld(game(), 'Arena', { seeds });
    played.advance(0.5);
    played.controller('player-1').controllerStream.next();
    const s = text(played.save());
    for (const i of s.instances) delete i.snapshot.stream;
    for (let k = 0; k < 3; k++) played.controller('goblin-2').controllerStream.next();
    played.load(s);
    const fresh = createWorld(game(), 'Arena', { seeds });
    fresh.load(text(s));
    for (const id of ['player-1', 'goblin-1', 'goblin-2']) {
      expect(played.controller(id).controllerStreamState()).toEqual(fresh.controller(id).controllerStreamState());
      expect(played.controller(id).controllerStreamState().draws).toBe(0);
      expect([1, 2, 3].map(() => played.controller(id).controllerStream.next())).toEqual([1, 2, 3].map(() => fresh.controller(id).controllerStream.next()));
    }
  });

  test('the loaded instances come after a GC outside the world in creation order: a query tie is decided by it (§17.2)', () => {
    const g = game();
    const w = createWorld(g);
    const group = w.controller('player-1').group;
    // Created after the world, at the player's anchor.
    const outside = controllerFromConfig(g, 'Goblin', { group, anchor: [0, 0, 0] });
    expect(nearest(outside, [0, 0, 0], 1, {})[0]).toBe(w.controller('player-1'));
    w.load(text(w.save()));
    expect(group.controllers).toEqual([outside, ...w.instanceIds.map((id) => w.controller(id))]);
    expect(nearest(outside, [0, 0, 0], 1, {})[0]).toBe(outside);
  });

  test('a refused load leaves group numbers, ordering keys, streams, events and controllers untouched', () => {
    const run = (refuse: boolean) => {
      const w = createWorld(game(), 'Arena', { seeds });
      w.advance(0.25);
      const s = text(w.save());
      const group = w.controller('player-1').group;
      const held = w.instanceIds.map((id) => w.controller(id));
      const streams = held.map((gc) => gc.controllerStreamState());
      const events = group.events.length;
      let loads = 0;
      w.subscribeLoad(() => loads++);
      if (refuse) {
        s.instances[2].snapshot.attributeSets[0].attributes[0].currentValue = -1;
        expect(() => w.load(s)).toThrow(InvalidSavedStateError);
        expect(w.instanceIds.map((id) => w.controller(id))).toEqual(held);
        expect(held.every((gc) => !gc.destroyed)).toBe(true);
        expect(held.map((gc) => gc.controllerStreamState())).toEqual(streams);
        expect(group.controllers).toEqual(held);
        expect(group.events.length).toBe(events);
        expect(w.drainCues()).toEqual([]);
        expect(loads).toBe(0);
      }
      const probe = new GameplayController({ attributes: [], group });
      return { number: group.idOf(probe), key: group.nextOrder() };
    };
    expect(run(true)).toEqual(run(false));
  });

  test('a completed load tells the host once; a refused one and one made too early tell nothing', () => {
    const w = createWorld(game());
    const s = text(w.save());
    const told: string[][] = [];
    const off = w.subscribeLoad(() => told.push([...w.instanceIds]));
    w.load(s);
    expect(told).toEqual([['player-1', 'goblin-1', 'goblin-2']]);
    const bad = text(s);
    bad.version = 9;
    expect(() => w.load(bad)).toThrow(InvalidSavedStateError);
    const other = text(s);
    other.scene = 'Nowhere';
    expect(() => w.load(other)).toThrow(InvalidSavedStateError);
    expect(told).toHaveLength(1);
    off();
    w.load(s);
    expect(told).toHaveLength(1);
  });

  test('a member with no anchor leaves its region at the next evaluation, with the ordinary exit (§17.4)', () => {
    const regions: string[] = [];
    const w = createWorld(game(), 'Arena', { onRegion: (e) => regions.push(`${e.event} ${e.region} ${e.instance}`) });
    w.setAnchorPose('player-1', [0, 0, 10]);
    w.advance(0.25);
    const s = text(w.save());
    delete s.instances[0].position;
    delete s.instances[0].rotation;
    regions.length = 0;
    w.load(s);
    expect(w.regionsOf('player-1')).toEqual(['LavaPit']);
    const gc = w.controller('player-1');
    w.advance(0.1);
    expect(regions).toEqual(['left LavaPit player-1']);
    expect(removedBy(gc)).toEqual(['LavaBurnEffect', '<Region LavaPit GrantedTags>']);
    expect(w.getSnapshot().instances[0]!.effects).toEqual(['<OwnedTags>']);
  });
});

describe('§4.3 step 3, §9.7: generated effects have no rank and go last at a destruction', () => {
  const play = () => {
    const w = createWorld(game());
    w.setAnchorPose('goblin-1', [0, 0, 10]);
    w.advance(0.25);
    w.controller('goblin-1').applyEffect('Might');
    return w;
  };
  const order = ['LavaBurnEffect', 'Might', '<Region LavaPit GrantedTags>', '<StartupTags>', '<OwnedTags>'];

  test('in a created world: the others in activation order, then region GrantedTags, StartupTags, OwnedTags', () => {
    const w = play();
    expect(w.getSnapshot().instances[1]!.effects).toEqual(['<OwnedTags>', '<StartupTags>', 'LavaBurnEffect', 'Might', '<Region LavaPit GrantedTags>']);
    const gc = w.controller('goblin-1');
    w.destroy('goblin-1');
    expect(removedBy(gc)).toEqual(order);
  });

  test('in a loaded world: the same events, and the same snapshot list', () => {
    const created = play();
    const w = createWorld(game());
    w.load(text(created.save()));
    expect(w.getSnapshot().instances[1]!.effects).toEqual(created.getSnapshot().instances[1]!.effects);
    const gc = w.controller('goblin-1');
    w.destroy('goblin-1');
    expect(removedBy(gc)).toEqual(order);
  });
});

describe('§14.6 rule 12: cue notifications sent before a load are kept', () => {
  test('in order, with their times, ahead of any sent after; the load sends none', () => {
    const early = text(createWorld(game()).save()); // Time 0
    const w = createWorld(game());
    w.advance(0.5);
    w.controller('goblin-1').applyEffect('SimpleDamageEffect');
    w.advance(0.25);
    w.controller('goblin-2').applyEffect('SimpleDamageEffect'); // not collected by a tick yet
    w.load(early);
    expect(w.getSnapshot().cues).toEqual([]);
    w.controller('goblin-1').applyEffect('SimpleDamageEffect');
    w.advance(0.25);
    // Sent before the load at times later than the save's Time: kept as sent, then the later one.
    const cues = w.drainCues().map((c) => [c.instance, c.type, Math.round(c.at * 1000) / 1000]);
    expect(cues).toEqual([['goblin-1', 'Execute', 0.5], ['goblin-2', 'Execute', 0.75], ['goblin-1', 'Execute', 0]]);
  });

  test('the headless host keeps them the same way', () => {
    const h = createHeadlessHost(createWorld(game()));
    h.advance(0.5);
    h.world.controller('goblin-1').applyEffect('SimpleDamageEffect');
    h.load(text(h.save()));
    expect(h.drainCues!().map((c) => [c.instance, Math.round(c.at * 1000) / 1000])).toEqual([['goblin-1', 0.5]]);
  });
});

describe('§8.8.1: pending attempts at a restore or a world load are dropped, and their IDs stay used', () => {
  const pending = (gc: GameplayController, id: string) => {
    const status = gc.startAsyncActivation({ attemptId: id, ability: 'FireballAbility', timeoutMs: 1000 });
    expect(status.phase).toBe('PendingConfirmation');
  };

  test('across a restore of one snapshot: no outcome, no event; a late result applies to nothing; the ID is not issued again', () => {
    const w = createWorld(game());
    const gc = w.controller('player-1');
    const opts = { ownerActorId: 'player-1', attributeSets: attributeSetsOf(w.game, 'PlayerCharacter') };
    const snap = text(captureController(gc, opts));
    pending(gc, 'a1');
    const events = gc.attemptEvents.length;
    restoreController(gc, snap, opts);
    expect(gc.attempts()).toEqual([expect.objectContaining({ attemptId: 'a1', phase: 'Ended' })]);
    expect(gc.attempts()[0]!.outcome).toBeUndefined();
    expect(gc.attemptEvents.length).toBe(events);
    const mana = gc.currentValue('Mana');
    gc.resolveAsyncValidation('a1', true);
    gc.group.advanceMonotonic(5000);
    expect(gc.currentValue('Mana')).toBe(mana);
    expect(gc.attemptEvents.length).toBe(events);
    // A request with the ID is a known one: nothing starts.
    expect(gc.startAsyncActivation({ attemptId: 'a1', ability: 'FireballAbility', timeoutMs: 1000 }).phase).toBe('Ended');
    expect(gc.attemptEvents.length).toBe(events);
  });

  test('a request that named its grant is a known ID when sent again with it, across a restore and a world load', () => {
    const w = createWorld(game());
    const gc = w.controller('player-1');
    const grant = gc.grantedAbilities()[0]!.handle;
    const request = { attemptId: 'n1', ability: 'FireballAbility', grant, timeoutMs: 1000 };
    const opts = { ownerActorId: 'player-1', attributeSets: attributeSetsOf(w.game, 'PlayerCharacter') };
    const snap = text(captureController(gc, opts));
    expect(gc.startAsyncActivation(request).phase).toBe('PendingConfirmation');
    restoreController(gc, snap, opts);
    expect(gc.startAsyncActivation(request).phase).toBe('Ended');
    w.load(text(w.save()));
    expect(w.controller('player-1').startAsyncActivation(request).phase).toBe('Ended');
    expect(() => w.controller('player-1').startAsyncActivation({ ...request, grant: grant + 1 })).toThrow(/another payload/);
  });

  test('across a world load: the new controller of that identity knows the ID; a late result on either applies to nothing', () => {
    const w = createWorld(game());
    const old = w.controller('player-1');
    pending(old, 'a1');
    const events = old.attemptEvents.length;
    w.load(text(w.save()));
    const now = w.controller('player-1');
    expect(old.attemptEvents.length).toBe(events);
    expect(now.attempts()).toEqual([expect.objectContaining({ attemptId: 'a1', phase: 'Ended' })]);
    const mana = now.currentValue('Mana');
    old.resolveAsyncValidation('a1', true);
    now.resolveAsyncValidation('a1', true);
    now.group.advanceMonotonic(5000);
    expect(now.currentValue('Mana')).toBe(mana);
    expect(now.attemptEvents).toEqual([]);
    expect(now.startAsyncActivation({ attemptId: 'a1', ability: 'FireballAbility', timeoutMs: 1000 }).phase).toBe('Ended');
    expect(now.attemptEvents).toEqual([]);
    // A later load still carries it, and a new ID is started as usual.
    w.load(text(w.save()));
    expect(w.controller('player-1').attempts().map((a) => a.attemptId)).toEqual(['a1']);
    pending(w.controller('player-1'), 'a2');
  });
});

describe('§14.4: a restore or a load made too early is refused and changes nothing', () => {
  test('inside an open operation: load-too-early, not an invalid saved state', () => {
    const w = createWorld(game());
    const s = text(w.save());
    const gc = w.controller('goblin-1');
    const snap = text(captureController(gc, { ownerActorId: 'goblin-1', attributeSets: attributeSetsOf(w.game, 'Goblin') }));
    const codes: unknown[] = [];
    let loads = 0;
    w.subscribeLoad(() => loads++);
    gc.group.observer = {
      created: () => {}, ability: () => {},
      effect: () => {
        for (const call of [() => w.load(s), () => restoreController(gc, snap, { ownerActorId: 'goblin-1', attributeSets: attributeSetsOf(w.game, 'Goblin') })]) {
          try { call(); } catch (e) { codes.push(e instanceof InvalidSavedStateError ? 'invalid' : errorCode(e)); }
        }
      },
    };
    gc.applyEffect('Might');
    gc.group.observer = undefined;
    expect(codes).toEqual(['load-too-early', 'load-too-early']);
    expect(w.controller('goblin-1')).toBe(gc);
    expect(gc.activeEffects().map((e) => e.effect)).toContain('Might');
    expect(loads).toBe(0);
  });
});

describe('§14.6 rule 8, §14.4 step 6: an instigator outside the world on its clock', () => {
  const setup = (named: boolean) => {
    const g = game();
    let outside: GameplayController | undefined;
    const w = createWorld(g, 'Arena', named ? { actorId: (gc) => (gc === outside ? 'account' : undefined) } : {});
    outside = controllerFromConfig(g, 'PlayerCharacter', { group: w.controller('player-1').group });
    w.controller('goblin-1').applyEffect('Siphon', { source: outside }); // goblin-1.Armor += account.AttackPower (15)
    return { w, outside };
  };

  test('a save names it by the host\'s identity; with none, the capture throws as before', () => {
    expect(errorCode((() => { try { setup(false).w.save(); } catch (e) { return e; } })())).toBe('instigator-without-identity');
    const { w } = setup(true);
    const r = w.save().instances[1]!.snapshot.activeEffects.find((x) => x.effectClass === 'Siphon')!;
    expect(r).toMatchObject({ instigatorGC: 'account', sourceLastValues: { AttackPower: 15 } });
  });

  test('a load resolves the name to it, compares no copy of the save, and links the read to it', () => {
    const { w, outside } = setup(true);
    const s = text(w.save());
    outside.applyEffect('Might'); // AttackPower 15 -> 25: the saved copy of goblin-1's Armor is stale
    w.load(s);
    const gc = w.controller('goblin-1');
    expect(gc.currentValue('Armor')).toBe(gc.baseValue('Armor') + 25);
    const e = gc.captureState().effects.find((x) => x.effect === 'Siphon')!;
    expect(e.source).toBe(gc.group.idOf(outside));
    // A name of an instance of the save wins over an outside GC of the same identity.
    const clash = text(s);
    clash.instances[1].snapshot.activeEffects.find((x: Save) => x.effectClass === 'Siphon').instigatorGC = 'player-1';
    w.load(clash);
    const again = w.controller('goblin-1').captureState().effects.find((x) => x.effect === 'Siphon')!;
    expect(again.source).toBe(gc.group.idOf(w.controller('player-1')));
  });

  test('a name that resolves to no GC leaves the copies compared', () => {
    const { w } = setup(true);
    const s = text(w.save());
    const r = s.instances[1].snapshot.activeEffects.find((x: Save) => x.effectClass === 'Siphon');
    r.instigatorGC = 'nobody';
    const armor = s.instances[1].snapshot.attributeSets.flatMap((x: Save) => x.attributes).find((a: Save) => a.name === 'Armor');
    armor.currentValue += 1;
    let err: unknown;
    try { w.load(s); } catch (e) { err = e; }
    expect((err as InvalidSavedStateError).reason).toBe('value-mismatch');
  });

  test('a GC on another clock is not resolved to: the name is an instigator that no longer exists', () => {
    const g = game();
    const away = controllerFromConfig(g, 'PlayerCharacter', { group: new ControllerGroup() });
    const w = createWorld(g, 'Arena', { actorId: (gc) => (gc === away ? 'account' : undefined) });
    const { w: src } = setup(true);
    w.load(text(src.save()));
    const e = w.controller('goblin-1').captureState().effects.find((x) => x.effect === 'Siphon')!;
    expect(e.source).toBeUndefined();
  });

  test('with captured values only, an outside instigator keeps the copies compared; a late Source read skips them', () => {
    const load = (effect: string) => {
      const g = game();
      let outside: GameplayController | undefined;
      const w = createWorld(g, 'Arena', { actorId: (gc) => (gc === outside ? 'account' : undefined) });
      outside = controllerFromConfig(g, 'PlayerCharacter', { group: w.controller('player-1').group });
      w.controller('goblin-1').applyEffect(effect, { source: outside });
      const s = text(w.save());
      const armor = s.instances[1].snapshot.attributeSets.flatMap((x: Save) => x.attributes).find((a: Save) => a.name === 'Armor');
      armor.currentValue += 1;
      try { w.load(s); } catch (e) { return (e as InvalidSavedStateError).reason; }
      return 'accepted';
    };
    expect(load('Brand')).toBe('value-mismatch');
    expect(load('Siphon')).toBe('accepted');
  });

  test('restoreController: captured values only keep the comparison; a late Source read skips it', () => {
    const run = (effect: string) => {
      const group = new ControllerGroup();
      const g = game();
      const a = controllerFromConfig(g, 'PlayerCharacter', { group });
      const b = controllerFromConfig(g, 'Goblin', { group });
      b.applyEffect(effect, { source: a });
      const opts = { ownerActorId: 'b', attributeSets: attributeSetsOf(g, 'Goblin'), actorId: (gc: GameplayController) => (gc === a ? 'a' : undefined) };
      const snap = text(captureController(b, opts));
      snap.attributeSets.flatMap((x: Save) => x.attributes).find((x: Save) => x.name === 'Armor').currentValue += 1;
      try { restoreController(b, snap, { ...opts, actor: (id) => (id === 'a' ? a : undefined) }); } catch (e) { return (e as InvalidSavedStateError).reason; }
      return 'accepted';
    };
    expect(run('Brand')).toBe('value-mismatch');
    expect(run('Siphon')).toBe('accepted');
  });

  test('restoreController: an instigator that is another existing GC skips the comparison', () => {
    const group = new ControllerGroup();
    const g = game();
    const a = controllerFromConfig(g, 'PlayerCharacter', { group });
    const b = controllerFromConfig(g, 'Goblin', { group });
    b.applyEffect('Siphon', { source: a });
    const opts = { ownerActorId: 'b', attributeSets: attributeSetsOf(g, 'Goblin'), actorId: (gc: GameplayController) => (gc === a ? 'a' : undefined) };
    const snap = text(captureController(b, opts));
    a.applyEffect('Might');
    restoreController(b, snap, { ...opts, actor: (id) => (id === 'a' ? a : undefined) });
    expect(b.currentValue('Armor')).toBe(b.baseValue('Armor') + 25);
  });
});
