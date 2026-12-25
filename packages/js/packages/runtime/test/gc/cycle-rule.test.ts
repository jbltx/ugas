// §9.1 test 4 and §9.4.2: an application or a RunInMerge re-application whose live magnitudes
// would close a dependency cycle fails like any other §9.1 failure: rejected, nothing changes.
import { describe, expect, test } from 'vitest';
import { ControllerGroup, GameplayController } from '../../src/index.ts';

const ab = (backing: string, extra: Record<string, unknown> = {}) => ({ type: 'AttributeBased', backingAttribute: backing, source: 'Target', ...extra });
const mod = (attribute: string, operation: string, magnitude: unknown) => ({ attribute: attribute, operation: operation, magnitude: magnitude });
const rejected = { outcome: 'rejected', handle: null };

describe('§9.1 test 4: an application that closes a dependency cycle fails', () => {
  test('a live magnitude backed by the attribute it modifies is a cycle of one', () => {
    const gc = new GameplayController({
      attributes: [{ name: 'A', baseValue: 3 }],
      effects: [{ name: 'Self', durationPolicy: 'Infinite', grantedTags: ['T'], modifiers: [mod('A', 'Add', ab('A'))] }],
    });
    expect(gc.applyEffect('Self')).toEqual(rejected);
    expect(gc.events.at(-1)).toMatchObject({ event: 'rejected', effect: 'Self' });
    expect([gc.currentValue('A'), gc.tagCount('T'), gc.activeEffects().length]).toEqual([3, 0, 0]);
    expect(gc.wouldAccept('Self')).toBe(false);
  });

  test('two attributes on one controller', () => {
    const gc = new GameplayController({
      attributes: [{ name: 'A', baseValue: 1 }, { name: 'B', baseValue: 1 }],
      effects: [
        { name: 'AfromB', durationPolicy: 'Infinite', modifiers: [mod('A', 'Add', ab('B'))] },
        { name: 'BfromA', durationPolicy: 'HasDuration', duration: 5, modifiers: [mod('B', 'Add', ab('A'))] },
      ],
    });
    expect(gc.applyEffect('AfromB').outcome).toBe('applied');
    expect(gc.wouldAccept('BfromA')).toBe(false);
    expect(gc.applyEffect('BfromA')).toEqual(rejected);
    expect([gc.currentValue('A'), gc.currentValue('B')]).toEqual([2, 1]);
  });

  test('across two controllers', () => {
    const effects = [{ name: 'Link', durationPolicy: 'Infinite', modifiers: [mod('X', 'Add', ab('X', { source: 'Source' }))] }];
    const a = new GameplayController({ attributes: [{ name: 'X', baseValue: 1 }], effects });
    const b = new GameplayController({ attributes: [{ name: 'X', baseValue: 2 }], effects });
    expect(b.applyEffect('Link', { source: a }).outcome).toBe('applied'); // b.X <- a.X
    expect(a.applyEffect('Link', { source: b })).toEqual(rejected); // a.X <- b.X
    expect([a.currentValue('X'), b.currentValue('X')]).toEqual([1, 3]);
  });

  test('through an attribute-referenced bound', () => {
    const gc = new GameplayController({
      attributes: [{ name: 'Max', baseValue: 100 }, { name: 'Health', baseValue: 50, max: 'Max' }],
      effects: [{ name: 'Grow', durationPolicy: 'Infinite', modifiers: [mod('Max', 'Add', ab('Health'))] }],
    });
    expect(gc.applyEffect('Grow')).toEqual(rejected); // Health -> Max (bound) -> Health (live)
    expect(gc.currentValue('Max')).toBe(100);
  });

  test('Snapshot magnitudes, Instant effects and periodic executions create no dependency', () => {
    const gc = new GameplayController({
      attributes: [{ name: 'A', baseValue: 1 }, { name: 'B', baseValue: 1 }],
      effects: [
        { name: 'AfromB', durationPolicy: 'Infinite', modifiers: [mod('A', 'Add', ab('B'))] },
        { name: 'Snap', durationPolicy: 'Infinite', modifiers: [mod('B', 'Add', ab('A', { snapshot: true }))] },
        { name: 'Once', durationPolicy: 'Instant', modifiers: [mod('B', 'Add', ab('A'))] },
        { name: 'Tick', durationPolicy: 'Infinite', period: { period: 1 }, modifiers: [mod('B', 'Add', ab('A'))] },
        { name: 'Self', durationPolicy: 'Instant', modifiers: [mod('A', 'Add', ab('A'))] },
      ],
    });
    gc.applyEffect('AfromB'); // A = 1 + B
    expect(gc.applyEffect('Snap').outcome).toBe('applied'); // B: 1 + 2 = 3, A = 4
    expect(gc.applyEffect('Once').outcome).toBe('applied'); // B base 1 + 4 = 5
    expect(gc.applyEffect('Tick').outcome).toBe('applied');
    expect(gc.applyEffect('Self').outcome).toBe('applied');
  });

  test('a periodic Multiply stays a Current-Value modifier and does count', () => {
    const gc = new GameplayController({
      attributes: [{ name: 'A', baseValue: 1 }],
      effects: [{ name: 'Tick', durationPolicy: 'Infinite', period: { period: 1 }, modifiers: [mod('A', 'Multiply', ab('A', { postMultiplyAdditive: 1 }))] }],
    });
    expect(gc.applyEffect('Tick')).toEqual(rejected);
  });

  test('a queued instance holds its live dependencies from the moment it is queued until it leaves the queue', () => {
    const effects = [
      { name: 'Seq', durationPolicy: 'HasDuration', duration: 5, executionPolicy: 'RunInSequence', modifiers: [mod('Armor', 'Add', ab('Power', { source: 'Source' }))] },
      { name: 'Attune', durationPolicy: 'Infinite', modifiers: [mod('Power', 'Add', ab('Armor', { source: 'Source' }))] },
    ];
    const attributes = () => [{ name: 'Power', baseValue: 1 }, { name: 'Armor', baseValue: 0 }];
    const group = new ControllerGroup();
    const [knight, mage, sage] = [0, 1, 2].map(() => new GameplayController({ group, attributes: attributes(), effects }));
    expect(knight!.applyEffect('Seq', { source: mage }).outcome).toBe('applied'); // knight.Armor <- mage.Power
    const queued = knight!.applyEffect('Seq', { source: sage });
    expect(queued.outcome).toBe('queued'); // knight.Armor <- sage.Power, held, no modifier yet
    expect(knight!.currentValue('Armor')).toBe(1);
    expect(sage!.applyEffect('Attune', { source: knight })).toEqual(rejected); // sage.Power <- knight.Armor: closes through the queued one
    expect(sage!.currentValue('Power')).toBe(1);
    knight!.removeEffect(queued.handle!);
    expect(sage!.applyEffect('Attune', { source: knight }).outcome).toBe('applied');
  });

  test('a checkpoint restore holds a queued instance\'s dependencies again', () => {
    const effects = [
      { name: 'Seq', durationPolicy: 'HasDuration', duration: 5, executionPolicy: 'RunInSequence', modifiers: [mod('Armor', 'Add', ab('Power', { source: 'Source' }))] },
      { name: 'Attune', durationPolicy: 'Infinite', modifiers: [mod('Power', 'Add', ab('Armor', { source: 'Source' }))] },
    ];
    const group = new ControllerGroup();
    const [knight, mage, sage] = [0, 1, 2].map(() => new GameplayController({ group, attributes: [{ name: 'Power', baseValue: 1 }, { name: 'Armor', baseValue: 0 }], effects }));
    knight!.applyEffect('Seq', { source: mage });
    const queued = knight!.applyEffect('Seq', { source: sage });
    const cp = knight!.captureState();
    knight!.removeEffect(queued.handle!);
    knight!.restoreState(cp);
    expect(sage!.applyEffect('Attune', { source: knight })).toEqual(rejected);
  });
});

describe('§9.6: a RunInMerge re-application that closes a cycle fails and leaves the instance as it was', () => {
  const world = () => {
    const effects = [
      { name: 'Ward', durationPolicy: 'HasDuration', duration: 10, executionPolicy: 'RunInMerge', grantedTags: ['Warded'],
        modifiers: [mod('Armor', 'Add', ab('Power', { source: 'Source' })), mod('Armor', 'AddPost', ab('Power', { source: 'Source', snapshot: true }))] },
      { name: 'Attune', durationPolicy: 'Infinite', modifiers: [mod('Power', 'Add', ab('Armor', { source: 'Source' }))] },
    ];
    const attributes = [{ name: 'Power', baseValue: 0 }, { name: 'Armor', baseValue: 0 }];
    const group = new ControllerGroup();
    const knight = new GameplayController({ group, attributes: attributes.map((a) => ({ ...a })), effects });
    const mage = new GameplayController({ group, attributes: [{ name: 'Power', baseValue: 10 }, { name: 'Armor', baseValue: 0 }], effects });
    const sage = new GameplayController({ group, attributes: [{ name: 'Power', baseValue: 20 }, { name: 'Armor', baseValue: 0 }], effects });
    return { knight, mage, sage };
  };

  test('the checkpoint is the same before and after the failed merge', () => {
    const { knight, mage, sage } = world();
    sage.applyEffect('Attune', { source: knight }); // sage.Power <- knight.Armor
    const first = knight.applyEffect('Ward', { source: mage, level: 2 }); // knight.Armor <- mage.Power
    expect(first.outcome).toBe('applied');
    knight.group.advance(2);
    const before = knight.captureState();
    expect(knight.wouldAccept('Ward', { source: sage })).toBe(false);
    expect(knight.applyEffect('Ward', { source: sage, level: 5 })).toEqual(rejected);
    expect(knight.events.at(-1)).toMatchObject({ event: 'rejected', effect: 'Ward', at: 2 });
    expect(knight.captureState()).toEqual(before);
    expect(knight.currentValue('Armor')).toBe(20); // 10 live + 10 captured, still from the mage
    expect(knight.applyEffect('Ward', { source: mage }).outcome).toBe('merged');
  });
});
