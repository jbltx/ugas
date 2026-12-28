// The cost check runs a Cost effect's `executions` (§8.3): on a copy of the streams, with the
// numbers the Commit would draw, after the Modifiers. The check itself draws nothing.
import { describe, expect, test } from 'vitest';
import { ControllerGroup, GameplayController } from '../../src/gc/controller.ts';
import type { ExecutionCalculation } from '../../src/gc/executions.ts';
import { DeterministicRng } from '../../src/gc/rng.ts';

/** `ManaRoll`: spends NextInt(1, 7) Mana. */
const manaRoll: ExecutionCalculation = { execute: (_s, _t, c) => [{ attribute: 'Mana', operation: 'Add', magnitude: -c.rng.nextInt(1, 7) }] };
/** `Ghost`: spends an Attribute the controller does not register. */
const ghost: ExecutionCalculation = { execute: () => [{ attribute: 'Stamina', operation: 'Add', magnitude: -1 }] };
const exec = (...names: string[]) => names.map((n) => ({ calculatorClass: n }));
const tasks = [{ type: 'ApplyEffectToOwner', params: { effectClass: 'Nothing' } }];

function make(mana: number, seed = '42') {
  return new GameplayController({
    group: new ControllerGroup({ calculations: { ManaRoll: manaRoll, Ghost: ghost } }), seed,
    effects: [
      { name: 'Nothing', durationPolicy: 'Instant' },
      { name: 'RollCost', durationPolicy: 'Instant', modifiers: [{ attribute: 'Mana', operation: 'Add', magnitude: -1 }], executions: exec('ManaRoll') },
      { name: 'GhostCost', durationPolicy: 'Instant', executions: exec('Ghost') },
    ],
    abilities: [{ name: 'Gamble', cost: 'RollCost', tasks }, { name: 'Haunt', cost: 'GhostCost', tasks }],
    attributes: [{ name: 'Mana', baseValue: mana }],
  });
}

/** The roll the Commit makes: controller stream -> activation stream -> the cost's effect stream. */
const commitRoll = (seed: string) => new DeterministicRng(seed, 0).derive().derive().nextInt(1, 7);

describe('the cost check runs the Cost effect\'s executions (§8.3)', () => {
  const roll = commitRoll('42');

  test('affordable exactly when the Modifiers and the roll the Commit would make leave Mana at 0 or more', () => {
    expect(make(1 + roll).canAfford('RollCost')).toBe(true);
    expect(make(roll).canAfford('RollCost')).toBe(false);
  });

  test('the check draws nothing, and the Commit draws the same roll', () => {
    const gc = make(1 + roll);
    const before = gc.controllerStreamState();
    expect(gc.canAfford('RollCost')).toBe(true);
    expect(gc.canAfford('RollCost')).toBe(true);
    expect(gc.controllerStreamState()).toEqual(before);
    expect(gc.tryActivateAbility(gc.grantAbility('Gamble')).activated).toBe(true);
    expect(gc.baseValue('Mana')).toBe(0);
  });

  test('a short roll refuses the activation with Cost and changes nothing', () => {
    const gc = make(roll);
    const before = gc.controllerStreamState();
    expect(gc.tryActivateAbility(gc.grantAbility('Gamble'))).toEqual({ activated: false, failed: 'Cost' });
    expect(gc.controllerStreamState()).toEqual(before);
    expect(gc.baseValue('Mana')).toBe(roll);
  });

  test('with an activation stream, the check rolls from a copy of it', () => {
    const given = new DeterministicRng('77', 3);
    const fromGiven = new DeterministicRng('77', 3).derive().nextInt(1, 7);
    const gc = make(1 + fromGiven);
    expect(gc.canAfford('RollCost', 1, given)).toBe(true);
    expect(given.save()).toEqual(new DeterministicRng('77', 3).save());
    expect(make(fromGiven).canAfford('RollCost', 1, given)).toBe(false);
  });

  test('a result on an attribute the owner does not register is not affordable', () => {
    expect(make(10).canAfford('GhostCost')).toBe(false);
  });
});
