// The prediction adapter realises `late_nonpredictable` through the runtime's own late path
// (§9.5 rule 4, §13.4): the controller finds a calculation with `Predictable: false` while
// predicting, the client throws its LateNonPredictable and unwinds the request. The fixtures are
// the two `R4-late-*` behaviour fixtures, their requests and expectations as in the corpus.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { GameplayController } from '../../src/gc/controller.ts';
import { runPredictionFixture } from '../../conformance/prediction-model.ts';
import type { BehaviorFixture } from '../../conformance/adapter.ts';

const fixture = (id: string, steps: BehaviorFixture['steps']): BehaviorFixture => ({ version: 1, id, description: id, model: 'prediction', steps });
const empty = { cooldowns: [], tags: [], effects: [] };

const alone = fixture('R4-late-nonpredictable', [
  { op: 'submit', args: { base: 1, nodes: [{ sub: 0, parent: null, cost: 10, draws: 1 }], late_nonpredictable: true } },
  { op: 'update', args: { revision: 1, state: { mana: 90, ...empty }, outcomes: [{ base: 1, accepted: [true] }], resolved_through: 1 } },
]);
const keeps = fixture('R4-late-nonpredictable-keeps-other-speculation', [
  { op: 'submit', args: { base: 1, nodes: [{ sub: 0, parent: null, cost: 10 }] } },
  { op: 'submit', args: { base: 2, nodes: [{ sub: 0, parent: null, cost: 10, draws: 1 }], late_nonpredictable: true } },
  { op: 'update', args: { revision: 1, state: { mana: 100, ...empty }, outcomes: [] } },
  { op: 'update', args: { revision: 2, state: { mana: 80, cooldowns: ['1:0', '2:0'], tags: ['1:0', '2:0'], effects: [] }, resolved_through: 2, outcomes: [{ base: 1, accepted: [true] }, { base: 2, accepted: [true] }] } },
]);

/** Records what the controller's non-predictable check threw: the client's late path, or a refusal. */
function spyFinds() {
  const thrown: string[] = [];
  const proto = GameplayController.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const original = proto.refuseNonPredictable!;
  vi.spyOn(proto, 'refuseNonPredictable').mockImplementation(function (this: unknown, ...a: unknown[]) {
    try {
      return original.apply(this, a);
    } catch (e) {
      thrown.push((e as Error).constructor.name);
      throw e;
    }
  });
  return thrown;
}

describe('prediction adapter: late_nonpredictable (§9.5 rule 4)', () => {
  afterEach(() => vi.restoreAllMocks());

  test('alone: the runtime finds the calculation while predicting and unwinds the request', () => {
    const thrown = spyFinds();
    const [submit, update] = runPredictionFixture(alone);
    expect(thrown).toEqual(['LateNonPredictable']);
    expect(submit!.error).toBeNull();
    expect(submit!.trace).toEqual(['predict:1', 'unwind:1', 'send:1']);
    expect(submit!.state).toMatchObject({ mana: 100, ...empty });
    expect(submit!.journal).toEqual([]);
    expect(submit!.rolls).toEqual({});
    expect(update!.state).toMatchObject({ mana: 90, ...empty });
    expect(update!.pending).toEqual([]);
  });

  test('with another speculation: only the late request is unwound', () => {
    const thrown = spyFinds();
    const [, second, third, last] = runPredictionFixture(keeps);
    expect(thrown).toEqual(['LateNonPredictable']);
    expect(second!.error).toBeNull();
    expect(second!.trace).toEqual(['predict:1', 'send:1', 'predict:2', 'unwind:2', 'send:2']);
    expect(second!.state).toMatchObject({ mana: 90, cooldowns: ['1:0'], tags: ['1:0'], effects: [] });
    expect(second!.journal).toEqual([1]);
    expect(second!.pending).toEqual([1, 2]);
    expect(third!.state).toMatchObject({ mana: 90, cooldowns: ['1:0'], tags: ['1:0'] });
    expect(last!.state).toMatchObject({ mana: 80, cooldowns: ['1:0', '2:0'], tags: ['1:0', '2:0'] });
    expect(last!.pending).toEqual([]);
  });
});
