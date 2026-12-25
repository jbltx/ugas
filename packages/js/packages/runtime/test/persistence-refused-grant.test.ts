// A saved grant the restoring runtime refuses to grant is content-mismatch; a name no data defines
// stays unknown-reference, and is reported first (§14.4.1, §4.3, §8.3).
import { describe, expect, test } from 'vitest';
import { errorCode } from '../src/errors.ts';
import { ControllerGroup, GameplayController } from '../src/gc/controller.ts';
import { captureController, restoreController, type GCSnapshot } from '../src/persistence.ts';
import { advanceSnapshot } from '../src/offline.ts';

const code = (fn: () => unknown): string | undefined => { try { fn(); } catch (e) { return errorCode(e) ?? String(e); } return 'accepted'; };
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

const effects = (priceInstant = true) => [
  { name: 'Price', durationPolicy: priceInstant ? 'Instant' : 'HasDuration', ...(!priceInstant && { duration: { type: 'ScalableFloat', value: 1 } }), modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: { type: 'ScalableFloat', value: -1 } }] },
  { name: 'Slow', durationPolicy: 'HasDuration', duration: { type: 'ScalableFloat', value: 1 }, modifiers: [] },
  { name: 'NoTag', durationPolicy: 'HasDuration', duration: { type: 'ScalableFloat', value: 1 }, modifiers: [], grantedTags: ['State.Busy'] },
];
const abilities = [
  { name: 'Good', cost: 'Price', tasks: [] },
  { name: 'BadCost', cost: 'Slow', tasks: [] },
  { name: 'BadCool', cooldown: 'NoTag', tasks: [] },
  { name: 'Broken', tasks: [{ type: 'Teleport' }] },
];
const make = (priceInstant = true) => new GameplayController({
  group: new ControllerGroup(), effects: effects(priceInstant), abilities, attributes: [{ name: 'Mana', baseValue: 10 }],
});
const sets = [{ name: 'S', attributes: ['Mana'] }];
const opts = { ownerActorId: 'me', attributeSets: sets };

const saved = (): GCSnapshot => {
  const gc = make();
  gc.grantAbility('Good', { level: 2, inputId: 'Fire' });
  return copy(captureController(gc, opts)) as GCSnapshot;
};
const naming = (ability: string): GCSnapshot => {
  const s = saved();
  s.grantedAbilities[0]!.abilityClass = ability;
  return s;
};

describe('a GrantedAbilities entry the runtime refuses to grant (§14.4.1)', () => {
  test('a Cost that is not Instant: content-mismatch, the controller unchanged', () => {
    const gc = make();
    gc.grantAbility('Good');
    const before = JSON.stringify(captureController(gc, opts));
    expect(code(() => restoreController(gc, naming('BadCost'), opts))).toBe('content-mismatch');
    expect(JSON.stringify(captureController(gc, opts))).toBe(before);
  });

  test('a Cooldown that grants no Cooldown.* tag: content-mismatch', () => {
    expect(code(() => restoreController(make(), naming('BadCool'), opts))).toBe('content-mismatch');
  });

  test('an ability the data has but cannot be read: content-mismatch', () => {
    expect(make().grantAbility('Broken')).toBeNull();
    expect(code(() => restoreController(make(), naming('Broken'), opts))).toBe('content-mismatch');
  });

  test('an ability no data defines: unknown-reference', () => {
    expect(code(() => restoreController(make(), naming('Nope'), opts))).toBe('unknown-reference');
  });

  test('an unknown name and a refused grant: unknown-reference first', () => {
    const s = naming('BadCost');
    s.grantedAbilities.push({ abilityClass: 'Nope', level: 1, handle: '7' });
    s.lastGrantHandle = '7';
    expect(code(() => restoreController(make(), s, opts))).toBe('unknown-reference');
  });

  test('a valid grant still restores', () => {
    const gc = make();
    expect(code(() => restoreController(gc, saved(), opts))).toBe('accepted');
    expect(gc.grantedAbilities()).toMatchObject([{ ability: 'Good', level: 2, inputId: 'Fire' }]);
  });

  test('the data changed after the capture: the Cost is no longer Instant', () => {
    expect(code(() => restoreController(make(false), saved(), opts))).toBe('content-mismatch');
  });

  test('an advance refuses it as a load does (§14.5)', () => {
    expect(code(() => advanceSnapshot(make(), naming('BadCost'), 1))).toBe('content-mismatch');
    expect(code(() => advanceSnapshot(make(), naming('Broken'), 1))).toBe('content-mismatch');
    expect(code(() => advanceSnapshot(make(), naming('Nope'), 1))).toBe('unknown-reference');
  });
});

describe('a SourceAbility is only a name the instance carries (§14.3.2, §14.4.1)', () => {
  const carrying = (ability: string): GCSnapshot => {
    const gc = make();
    gc.applyEffect('Slow', { sourceAbility: 'Good' });
    const s = copy(captureController(gc, opts)) as GCSnapshot;
    expect(s.activeEffects[0]!.sourceAbility).toBe('Good');
    s.activeEffects[0]!.sourceAbility = ability;
    return s;
  };

  test.each(['BadCost', 'Broken'])('an ability the data defines and the runtime refuses to grant (%s): the record loads and keeps the name', (ability) => {
    const gc = make();
    expect(code(() => restoreController(gc, carrying(ability), opts))).toBe('accepted');
    expect(captureController(gc, opts).activeEffects[0]!.sourceAbility).toBe(ability);
    expect(gc.grantedAbilities()).toEqual([]);
  });

  test('an ability no data defines: unknown-reference', () => {
    expect(code(() => restoreController(make(), carrying('Nope'), opts))).toBe('unknown-reference');
  });
});
