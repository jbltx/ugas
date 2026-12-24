import { describe, expect, test } from 'vitest';
import { normalizeAbility } from '../../src/gc/abilities.ts';
import { advanceAllUntil, flushAll } from '../../src/gc/clock.ts';
import { GameplayController } from '../../src/gc/controller.ts';

const effects = [
  { name: 'Cost10', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -10 }] },
  { name: 'CD2', durationPolicy: 'HasDuration', duration: 2, grantedTags: ['Cooldown.Ability.A'] },
  { name: 'Buff', durationPolicy: 'Infinite', grantedTags: ['State.Buffed'] },
  { name: 'Mark', durationPolicy: 'Infinite', grantedTags: ['State.Marked'] },
  { name: 'Hit', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -5 }] },
  { name: 'Tick', durationPolicy: 'Infinite', period: { period: 1 }, modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }] },
  { name: 'Heal', durationPolicy: 'Instant', modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: 10 }] },
  { name: 'Silence', durationPolicy: 'Infinite', grantedTags: ['State.Silenced'] },
  { name: 'CostOverTime', durationPolicy: 'HasDuration', duration: 1, modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -1 }] },
  { name: 'InstantCD', durationPolicy: 'Instant', grantedTags: ['Cooldown.Ability.A'] },
  { name: 'NeedsX', durationPolicy: 'HasDuration', duration: 1, grantedTags: ['Cooldown.X'], applicationRequiredTags: ['State.X'] },
];

function make(abilities: unknown[], ownedTags: string[] = ['State.Alive'], extra: { anchor?: [number, number, number]; team?: string } = {}) {
  const gc = new GameplayController({
    attributes: [{ name: 'Mana', baseValue: 25 }, { name: 'Health', baseValue: 50, max: 100 }],
    effects, ownedTags, abilities, ...extra,
  });
  const handles = Object.fromEntries(abilities.map((a) => [(a as { name: string }).name, gc.grantAbility((a as { name: string }).name)]));
  return { gc, h: (n: string) => handles[n]! };
}

const A = (over: Record<string, unknown> = {}) => ({ name: 'A', ...over });

describe('normalizeAbility', () => {
  test('defaults', () => {
    const d = normalizeAbility({ name: 'X' });
    expect(d).toMatchObject({ instancing: 'Single', maxRange: 0, tasks: [], abilityTags: [] });
  });
  test('refuses an extension task type, naming the ability and field', () => {
    expect(() => normalizeAbility({ name: 'X', tasks: [{ type: 'Teleport' }] })).toThrow(/ability "X": tasks\[0\]\.type: extension/);
  });
  test('refuses an unknown core parameter and a missing required one', () => {
    expect(() => normalizeAbility({ name: 'X', tasks: [{ type: 'WaitDelay', params: { duration: 1, Foo: 1 } }] })).toThrow(/Foo/);
    expect(() => normalizeAbility({ name: 'X', tasks: [{ type: 'ApplyEffectToOwner', params: {} }] })).toThrow(/effectClass/);
  });
  test('refuses required async validation and unknown fields', () => {
    expect(() => normalizeAbility({ name: 'X', asyncValidation: { required: true } })).toThrow(/§8.8/);
    expect(() => normalizeAbility({ name: 'X', Speed: 3 })).toThrow(/Speed: unknown field/);
  });
  test('accepts presentation tasks with engine-defined params', () => {
    expect(normalizeAbility({ name: 'X', tasks: [{ type: 'PlayMontage', params: { Any: 1 } }] }).tasks).toEqual([{ type: 'Presentation', name: 'PlayMontage' }]);
  });
});

describe('§8.3 activation checks, in order', () => {
  test('1 granted', () => {
    const { gc } = make([]);
    expect(gc.tryActivateAbility(99)).toEqual({ activated: false, failed: 'Granted' });
  });
  test('2 no conflicting activation (Single), Multiple allows another', () => {
    const wait = { tasks: [{ type: 'WaitDelay', params: { duration: 1 } }] };
    const { gc, h } = make([A(wait), { name: 'M', instancing: 'Multiple', ...wait }]);
    expect(gc.tryActivateAbility(h('A')).activated).toBe(true);
    expect(gc.tryActivateAbility(h('A')).failed).toBe('ConflictingActivation');
    expect(gc.tryActivateAbility(h('M')).activated).toBe(true);
    expect(gc.tryActivateAbility(h('M')).activated).toBe(true);
  });
  test('3 required tags and 4 blocked tags, hierarchical', () => {
    const { gc, h } = make([A({ activationRequiredTags: ['State'], activationBlockedTags: ['State.Silenced'] })]);
    gc.applyEffect('Silence');
    expect(gc.tryActivateAbility(h('A')).failed).toBe('BlockedTags');
    const { gc: g2, h: h2 } = make([A({ activationRequiredTags: ['State.Buffed'] })]);
    expect(g2.tryActivateAbility(h2('A')).failed).toBe('RequiredTags');
  });
  test('5 blocked by an active ability whose BlockAbilitiesWithTags matches', () => {
    const { gc, h } = make([
      { name: 'Blocker', blockAbilitiesWithTags: ['Ability.Spell'], tasks: [{ type: 'WaitDelay', params: { duration: 1 } }] },
      A({ abilityTags: ['Ability.Spell.Fire'] }),
    ]);
    gc.tryActivateAbility(h('Blocker'));
    expect(gc.tryActivateAbility(h('A')).failed).toBe('BlockedByAbility');
    gc.advance(1);
    expect(gc.tryActivateAbility(h('A')).activated).toBe(true);
  });
  test('6 cooldown and 7 cost; a rejection changes nothing and logs nothing', () => {
    const { gc, h } = make([A({ cost: 'Cost10', cooldown: 'CD2' })]);
    expect(gc.tryActivateAbility(h('A')).activated).toBe(true);
    expect(gc.currentValue('Mana')).toBe(15);
    expect(gc.tagCount('Cooldown.Ability.A')).toBe(1);
    expect(gc.tryActivateAbility(h('A')).failed).toBe('Cooldown');
    gc.advance(2);
    expect(gc.tryActivateAbility(h('A')).activated).toBe(true);
    gc.advance(2);
    expect(gc.tryActivateAbility(h('A')).failed).toBe('Cost'); // 5 - 10 < 0
    expect(gc.currentValue('Mana')).toBe(5);
    expect(gc.events.filter((e) => e.event === 'rejected')).toEqual([]);
  });
  test('a failed commit leaves no partial cost', () => {
    const { gc, h } = make([A({ cost: 'Cost10', cooldown: 'NeedsX' })]);
    expect(gc.tryActivateAbility(h('A')).failed).toBe('Commit');
    expect(gc.currentValue('Mana')).toBe(25);
  });
  test('5 a grant never blocks its own attempts; Instancing alone decides', () => {
    const self = { instancing: 'Multiple', abilityTags: ['Ability.Spell'], blockAbilitiesWithTags: ['Ability.Spell'],
      tasks: [{ type: 'WaitDelay', params: { duration: 1 } }] };
    const { gc, h } = make([A(self)]);
    expect(gc.tryActivateAbility(h('A')).activated).toBe(true);
    expect(gc.tryActivateAbility(h('A')).activated).toBe(true);
  });
  test('5 two grants of one ability are two grants and block each other', () => {
    const { gc } = make([A({ abilityTags: ['Ability.Spell'], blockAbilitiesWithTags: ['Ability.Spell'],
      tasks: [{ type: 'WaitDelay', params: { duration: 1 } }] })]);
    const [g1, g2] = [gc.grantAbility('A')!, gc.grantAbility('A')!];
    expect(gc.tryActivateAbility(g1).activated).toBe(true);
    expect(gc.tryActivateAbility(g2).failed).toBe('BlockedByAbility');
  });
});

describe('cancel tags and CancelAbility act on other grants, every attempt (§8.4, §8.6)', () => {
  const wait = [{ type: 'WaitDelay', params: { duration: 5 } }];
  test('a Multiple grant whose own AbilityTags match its CancelAbilitiesWithTags keeps its attempts', () => {
    const { gc, h } = make([A({ instancing: 'Multiple',
      abilityTags: ['Ability.Spell'], cancelAbilitiesWithTags: ['Ability.Spell'], activationOwnedTags: ['State.Casting'], tasks: wait })]);
    gc.tryActivateAbility(h('A'));
    gc.tryActivateAbility(h('A'));
    expect(gc.tagCount('State.Casting')).toBe(2);
  });
  test('two grants of one ability cancel each other: every attempt of the other grant', () => {
    const { gc } = make([A({ instancing: 'Multiple',
      abilityTags: ['Ability.Spell'], cancelAbilitiesWithTags: ['Ability.Spell'], activationOwnedTags: ['State.Casting'], tasks: wait })]);
    const [g1, g2] = [gc.grantAbility('A')!, gc.grantAbility('A')!];
    gc.tryActivateAbility(g1);
    gc.tryActivateAbility(g1);
    gc.tryActivateAbility(g2);
    expect([gc.isAbilityActive(g1), gc.isAbilityActive(g2), gc.tagCount('State.Casting')]).toEqual([false, true, 1]);
  });
  test('cancel order is activation order across grants', () => {
    // Each cancelled attempt runs its cleanup task; Mark is removed by the first, Buff by the second.
    const cleanup = (fx: string) => [...wait, { type: 'RemoveEffectFromOwner', params: { effectClass: fx } }];
    const { gc, h } = make([
      { name: 'P', abilityTags: ['Ability.Spell.P'], tasks: cleanup('Buff') },
      { name: 'Q', instancing: 'Multiple', abilityTags: ['Ability.Spell.Q'], tasks: cleanup('Mark') },
      { name: 'C', cancelAbilitiesWithTags: ['Ability.Spell'] },
    ]);
    gc.tryActivateAbility(h('Q'));
    gc.tryActivateAbility(h('P'));
    gc.tryActivateAbility(h('Q'));
    const order: string[] = [];
    const removed = gc.removeEffectsNamed.bind(gc);
    gc.removeEffectsNamed = (n: string) => { order.push(n); return removed(n); };
    gc.tryActivateAbility(h('C'));
    expect(order).toEqual(['Mark', 'Buff', 'Mark']);
    expect([gc.isAbilityActive(h('P')), gc.isAbilityActive(h('Q'))]).toEqual([false, false]);
  });
});

describe('grant refuses a bad cost or cooldown (§8.3, §4.3)', () => {
  const refusal = (over: Record<string, unknown>) => {
    const { gc } = make([]);
    const handle = gc.grantAbility(normalizeAbility(A(over)));
    return { gc, handle, refused: gc.refusedGrants() };
  };
  test('a cooldown without a Cooldown.* tag', () => {
    const { handle, refused } = refusal({ cooldown: 'Buff' });
    expect(handle).toBeNull();
    expect(refused).toEqual([{ ability: 'A', code: 'data-refused', reason: expect.stringMatching(/ability "A" cannot be granted: Cooldown "Buff" must grant a Cooldown\.\* tag/) }]);
  });
  test('an Instant cooldown', () => {
    expect(refusal({ cooldown: 'InstantCD' }).refused[0]!.reason).toMatch(/Cooldown "InstantCD" must be durational, not "Instant"/);
  });
  test('a cost that is not Instant', () => {
    expect(refusal({ cost: 'CostOverTime' }).refused[0]!.reason).toMatch(/ability "A" cannot be granted: Cost "CostOverTime" must be Instant, not "HasDuration"/);
  });
  test('an unknown cost or cooldown effect is a data refusal', () => {
    expect(refusal({ cost: 'Nope' }).refused).toEqual([{ ability: 'A', code: 'data-refused', reason: expect.stringMatching(/Cost "Nope": unknown effect/) }]);
  });
  test('a refused grant leaves no grant, and its invalid handle fails Granted', () => {
    const { gc, handle } = refusal({ cost: 'CostOverTime' });
    expect(gc.grantedAbilities()).toEqual([]);
    expect(gc.tryActivateAbility(handle)).toEqual({ activated: false, failed: 'Granted' });
  });
});

describe('a refused grant does not stop the controller (§4.3)', () => {
  test('one refused and one valid grant: the valid one activates, the refused one is listed', () => {
    const { gc, h } = make([A({ tasks: [{ type: 'Teleport' }] }), { name: 'B', cost: 'Cost10' }]);
    expect(h('A')).toBeNull();
    expect(gc.grantedAbilities().map((g) => g.ability)).toEqual(['B']);
    expect(gc.refusedGrants()).toEqual([{ ability: 'A', code: 'not-implemented', reason: expect.stringMatching(/tasks\[0\]\.type: extension/) }]);
    expect(gc.tryActivateAbility(h('B')).activated).toBe(true);
    expect(gc.currentValue('Mana')).toBe(15);
  });
  test('a later grantAbility of a refused ability returns null and changes nothing', () => {
    const { gc } = make([{ name: 'B' }, A({ asyncValidation: { required: true } })]);
    const before = { grants: gc.grantedAbilities(), effects: gc.activeEffects(), mana: gc.currentValue('Mana') };
    expect(gc.grantAbility('A')).toBeNull();
    expect({ grants: gc.grantedAbilities(), effects: gc.activeEffects(), mana: gc.currentValue('Mana') }).toEqual(before);
    expect(gc.refusedGrants().map((r) => [r.ability, r.code])).toEqual([['A', 'not-implemented'], ['A', 'not-implemented']]);
  });
  test('an ability nothing defines is refused, not thrown', () => {
    const { gc } = make([]);
    expect(gc.grantAbility('Ghost')).toBeNull();
    expect(gc.refusedGrants()).toEqual([{ ability: 'Ghost', code: 'data-refused', reason: 'unknown ability "Ghost"' }]);
  });
});

describe('Commit, end and cancel', () => {
  test('owned tags while active; an empty sequence ends at once', () => {
    const { gc, h } = make([A({ activationOwnedTags: ['State.Casting'] })]);
    expect(gc.tryActivateAbility(h('A')).activated).toBe(true);
    expect(gc.isAbilityActive(h('A'))).toBe(false);
    expect(gc.tagCount('State.Casting')).toBe(0);
  });
  test('cancel skips the rest except cleanup tasks; the cost stays spent', () => {
    const { gc, h } = make([A({
      cost: 'Cost10', activationOwnedTags: ['State.Casting'],
      tasks: [
        { type: 'ApplyEffectToOwner', params: { effectClass: 'Buff' } },
        { type: 'WaitDelay', params: { duration: 1 } },
        { type: 'ApplyEffectToOwner', params: { effectClass: 'Mark' } },
        { type: 'RemoveEffectFromOwner', params: { effectClass: 'Buff' } },
      ],
    })]);
    gc.tryActivateAbility(h('A'));
    expect(gc.tagCount('State.Casting')).toBe(1);
    gc.advance(0.5);
    gc.cancelAbility(h('A'));
    expect(gc.isAbilityActive(h('A'))).toBe(false);
    expect([gc.tagCount('State.Buffed'), gc.tagCount('State.Marked'), gc.tagCount('State.Casting')]).toEqual([0, 0, 0]);
    expect(gc.currentValue('Mana')).toBe(15);
    gc.advance(1);
    expect(gc.tagCount('State.Marked')).toBe(0);
  });
  test('CancelAbilitiesWithTags cancels matching active abilities on commit', () => {
    const { gc, h } = make([
      { name: 'Light', abilityTags: ['Ability.Light'], tasks: [{ type: 'WaitDelay', params: { duration: 1 } }] },
      { name: 'Heavy', cancelAbilitiesWithTags: ['Ability'] },
    ]);
    gc.tryActivateAbility(h('Light'));
    gc.tryActivateAbility(h('Heavy'));
    expect(gc.isAbilityActive(h('Light'))).toBe(false);
  });
  test('ungrant cancels and removes the grant', () => {
    const { gc, h } = make([A({ tasks: [{ type: 'WaitDelay', params: { duration: 1 } }] })]);
    gc.tryActivateAbility(h('A'));
    expect(gc.ungrantAbility(h('A'))).toBe(true);
    expect(gc.grantedAbilities()).toEqual([]);
  });
});

describe('tasks', () => {
  test('WaitDelay is due at activation time + Duration; what follows happens then', () => {
    const { gc, h } = make([A({ tasks: [{ type: 'WaitDelay', params: { duration: 0.3 } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Buff' } }] })]);
    gc.advance(0.2);
    gc.tryActivateAbility(h('A'));
    gc.advance(5);
    expect(gc.events.find((e) => e.effect === 'Buff')!.at).toBeCloseTo(0.5, 12);
  });
  test('WaitTagAdded / WaitTagRemoved complete right after the event that meets them', () => {
    const { gc, h } = make([A({ tasks: [
      { type: 'WaitTagAdded', params: { tag: 'State.Marked' } },
      { type: 'ApplyEffectToOwner', params: { effectClass: 'Buff' } },
      { type: 'WaitTagRemoved', params: { tag: 'State.Marked' } },
      { type: 'ApplyEffectToOwner', params: { effectClass: 'Hit' } },
    ] })]);
    gc.tryActivateAbility(h('A'));
    expect(gc.tagCount('State.Buffed')).toBe(0);
    const mark = gc.applyEffect('Mark').handle!;
    expect(gc.tagCount('State.Buffed')).toBe(1);
    gc.removeEffect(mark);
    expect(gc.currentValue('Health')).toBe(45);
    expect(gc.isAbilityActive(h('A'))).toBe(false);
  });
  test('a tag wait already met completes at once', () => {
    const { gc, h } = make([A({ tasks: [{ type: 'WaitTagAdded', params: { tag: 'State' } }] })]);
    gc.tryActivateAbility(h('A'));
    expect(gc.isAbilityActive(h('A'))).toBe(false);
  });
  test('WaitGameplayEvent completes within sendGameplayEvent, hierarchically; earlier events do not count', () => {
    const { gc, h } = make([A({ tasks: [{ type: 'WaitGameplayEvent', params: { eventTag: 'Event.Hit' } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Hit' } }] })]);
    gc.sendGameplayEvent('Event.Hit');
    gc.tryActivateAbility(h('A'));
    gc.sendGameplayEvent('Event.Other');
    expect(gc.isAbilityActive(h('A'))).toBe(true);
    gc.sendGameplayEvent('Event.Hit.Crit');
    expect(gc.currentValue('Health')).toBe(45);
  });
  test('WaitInputRelease: at once when not held, else on release', () => {
    const { gc, h } = make([A({ tasks: [{ type: 'WaitInputRelease', params: { inputId: 'Jump' } }] })]);
    gc.tryActivateAbility(h('A'));
    expect(gc.isAbilityActive(h('A'))).toBe(false);
    gc.setInputHeld('Jump', true);
    gc.tryActivateAbility(h('A'));
    expect(gc.isAbilityActive(h('A'))).toBe(true);
    gc.setInputHeld('Jump', false);
    expect(gc.isAbilityActive(h('A'))).toBe(false);
  });
  test('WaitAny completes on its first child', () => {
    const { gc, h } = make([A({ tasks: [{ type: 'WaitAny', params: { tasks: [
      { type: 'WaitDelay', params: { duration: 2 } }, { type: 'WaitTagAdded', params: { tag: 'State.Marked' } },
    ] } }] })]);
    gc.tryActivateAbility(h('A'));
    gc.advance(1);
    gc.applyEffect('Mark');
    expect(gc.isAbilityActive(h('A'))).toBe(false);
    gc.tryActivateAbility(h('A'));
    gc.advance(2);
    expect(gc.isAbilityActive(h('A'))).toBe(false);
  });
  test('WaitAny: children in declaration order; one that completes at once stops the rest', () => {
    // WaitTagAdded completes during its own activation (the tag is held); the WaitGameplayEvent
    // after it is never activated, so the WaitAny completes then and there.
    const { gc, h } = make([A({ tasks: [{ type: 'WaitAny', params: { tasks: [
      { type: 'WaitDelay', params: { duration: 5 } },
      { type: 'WaitTagAdded', params: { tag: 'State.Alive' } },
      { type: 'WaitInputRelease', params: { inputId: 'Jump' } },
    ] } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Mark' } }] })]);
    gc.setInputHeld('Jump', true);
    gc.tryActivateAbility(h('A'));
    expect(gc.isAbilityActive(h('A'))).toBe(false);
    expect(gc.tagCount('State.Marked')).toBe(1);
  });
  test('WaitDelay 0 is no wait, also as a WaitAny child', () => {
    const { gc, h } = make([A({ tasks: [{ type: 'WaitAny', params: { tasks: [
      { type: 'WaitGameplayEvent', params: { eventTag: 'Event.X' } }, { type: 'WaitDelay', params: { duration: 0 } },
    ] } }] })]);
    gc.tryActivateAbility(h('A'));
    expect(gc.isAbilityActive(h('A'))).toBe(false);
  });
  test('an instantaneous task as a WaitAny child is refused when the ability is read', () => {
    expect(() => normalizeAbility({ name: 'X', tasks: [{ type: 'WaitAny', params: { tasks: [
      { type: 'ApplyEffectToOwner', params: { effectClass: 'Buff' } }, { type: 'WaitDelay', params: { duration: 1 } },
    ] } }] })).toThrow(/tasks\[0\]\.params\.tasks\[0\]\.type: ApplyEffectToOwner is an instantaneous task, not a valid WaitAny child/);
  });
  test('presentation tasks complete at once; RemoveEffectFromOwner removes every instance', () => {
    const { gc, h } = make([A({ tasks: [{ type: 'PlayMontageAndWait', params: {} }, { type: 'RemoveEffectFromOwner', params: { effectClass: 'Buff' } }] })]);
    gc.applyEffect('Buff');
    gc.applyEffect('Buff');
    gc.tryActivateAbility(h('A'));
    expect(gc.tagCount('State.Buffed')).toBe(0);
  });
  test('ApplyEffectToTarget: the supplied target, the owner as instigator; no target and no anchor hits nobody', () => {
    const { gc, h } = make([A({ tasks: [{ type: 'ApplyEffectToTarget', params: { effectClass: 'Hit' } }] })]);
    const other = new GameplayController({ attributes: [{ name: 'Health', baseValue: 50 }] });
    gc.tryActivateAbility(h('A'), other);
    expect(other.currentValue('Health')).toBe(45);
    gc.tryActivateAbility(h('A'));
    expect(gc.currentValue('Health')).toBe(50);
    gc.tryActivateAbility(h('A'), gc); // ExcludeSelf
    expect(gc.currentValue('Health')).toBe(50);
  });
});

describe('order at one instant (§10.7 rule 8)', () => {
  const seq = A({ tasks: [{ type: 'WaitDelay', params: { duration: 2 } }, { type: 'ApplyEffectToOwner', params: { effectClass: 'Heal' } }] });
  test('a due wait completes before the executions of its instant', () => {
    const { gc, h } = make([seq]);
    gc.applyEffect('Tick'); // executes at 1, 2, 3: Health 50 -> 49, then at 2 heal first
    gc.tryActivateAbility(h('A'));
    gc.advance(2);
    expect(gc.events.filter((e) => sameAt(e.at, 2)).map((e) => `${e.event} ${e.effect}`)).toEqual(['applied Heal', 'executed Tick']);
  });
  test('an outside call at the due instant comes before the wait', () => {
    const { gc, h } = make([A({ tasks: [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Mark' } }, { type: 'WaitDelay', params: { duration: 1 } }, { type: 'RemoveEffectFromOwner', params: { effectClass: 'Mark' } }] })]);
    gc.tryActivateAbility(h('A'));
    gc.advanceUntil(1);
    expect(gc.tagCount('State.Marked')).toBe(1);
    gc.flush();
    expect(gc.tagCount('State.Marked')).toBe(0);
  });
  test('waits due at one instant complete in the order they began', () => {
    const w = (n: string, d: number, e: string) => ({ name: n, tasks: [{ type: 'WaitDelay', params: { duration: d } }, { type: 'ApplyEffectToOwner', params: { effectClass: e } }] });
    const { gc, h } = make([w('B1', 2, 'Buff'), w('B2', 1, 'Mark')]);
    gc.tryActivateAbility(h('B1'));
    gc.advance(1);
    gc.tryActivateAbility(h('B2'));
    gc.advance(1);
    expect(gc.events.filter((e) => e.event === 'applied' && sameAt(e.at, 2)).map((e) => e.effect)).toEqual(['Buff', 'Mark']);
  });
});

const sameAt = (a: number, b: number) => Math.abs(a - b) < 1e-9;

describe('step-size independence of a multi-wait ability', () => {
  const ability = A({ tasks: [
    { type: 'ApplyEffectToOwner', params: { effectClass: 'Mark' } },
    { type: 'WaitDelay', params: { duration: 0.25 } },
    { type: 'RemoveEffectFromOwner', params: { effectClass: 'Mark' } },
    { type: 'ApplyEffectToOwner', params: { effectClass: 'Tick' } },
    { type: 'WaitDelay', params: { duration: 1.5 } },
    { type: 'RemoveEffectFromOwner', params: { effectClass: 'Tick' } },
    { type: 'ApplyEffectToOwner', params: { effectClass: 'Heal' } },
  ] });
  const run = (steps: number[], viaClock: boolean) => {
    const { gc, h } = make([ability]);
    gc.tryActivateAbility(h('A'));
    let t = 0;
    for (const dt of steps) {
      t += dt;
      if (viaClock) { advanceAllUntil([gc], t); flushAll([gc]); } else gc.advance(dt);
    }
    return { health: gc.currentValue('Health'), events: gc.events.map((e) => `${e.event} ${e.effect} ${e.at.toFixed(9)}`) };
  };
  test.each([false, true])('one update of 3 equals thirty of 0.1 (advanceAllUntil: %s)', (viaClock) => {
    const one = run([3], viaClock);
    expect(run(Array(30).fill(0.1), viaClock)).toEqual(one);
    expect(run(Array(7).fill(3 / 7), viaClock)).toEqual(one);
    expect(one.health).toBe(59); // 50 - 1 at 1.25 + 10 at 1.75
  });
});
