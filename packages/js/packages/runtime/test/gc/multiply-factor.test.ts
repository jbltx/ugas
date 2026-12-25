// A Multiply magnitude is a factor (@ugas/spec 1.0.0-draft.34, §5.2, §5.3, §9.4.1, §9.5):
// 1.5 is x1.5, 1 changes nothing, 0 gives 0.
import { describe, expect, test } from 'vitest';
import { Attributes, pipeline } from '../../src/gc/attributes.ts';
import { ControllerGroup, GameplayController } from '../../src/gc/controller.ts';
import type { ExecutionCalculation } from '../../src/gc/executions.ts';
import { multiplyFactorSince } from '@ugas/spec/format';
import { loadGame } from '../../src/index.ts';

const mul = (magnitude: number, channel?: string) =>
  ({ attribute: 'X', operation: 'Multiply' as const, magnitude, priority: 0, ...(channel ? { channel } : {}) });
const mod = (attribute: string, operation: string, magnitude: unknown) => ({ attribute, operation, magnitude });

describe('pipeline: a Multiply with no channel', () => {
  test.each([
    [[0.5], 50], [[1], 100], [[1.5], 150], [[0], 0], [[1.2, 1.2], 144],
  ])('100 with %j gives %d', (factors, expected) => {
    expect(pipeline(100, factors.map((f) => mul(f)))).toBeCloseTo(expected, 12);
  });

  test('the factor is used as written', () => {
    expect(pipeline(1, [mul(0.3)])).toBe(0.3);
  });
});

describe('pipeline: a named channel', () => {
  test('adds what each factor changes: 200 with 1.5, 0.75 and 1 in Gear is 250', () => {
    const gear = [mul(1.5, 'Gear'), mul(0.75, 'Gear'), mul(1, 'Gear')];
    expect(pipeline(200, gear)).toBe(250);
    expect(pipeline(200, [...gear, mul(2)])).toBe(500);
  });
});

describe('an Instant Multiply writes base x f', () => {
  test('x1 keeps 80, x0 writes 0, then x3 keeps 0', () => {
    const a = new Attributes([{ name: 'H', baseValue: 80 }]);
    a.write([{ attribute: 'H', operation: 'Multiply', magnitude: 1 }]);
    expect(a.base('H')).toBe(80);
    a.write([{ attribute: 'H', operation: 'Multiply', magnitude: 0 }]);
    expect(a.base('H')).toBe(0);
    a.write([{ attribute: 'H', operation: 'Multiply', magnitude: 3 }]);
    expect(a.base('H')).toBe(0);
  });

  test('100 x2 is 200, then x0.75 is 150', () => {
    const a = new Attributes([{ name: 'H', baseValue: 100 }]);
    a.write([{ attribute: 'H', operation: 'Multiply', magnitude: 2 }]);
    expect(a.base('H')).toBe(200);
    a.write([{ attribute: 'H', operation: 'Multiply', magnitude: 0.75 }]);
    expect(a.base('H')).toBe(150);
  });

  test('an Execution Calculation result with operation Multiply 0.5 halves the Base Value', () => {
    const half: ExecutionCalculation = { execute: () => [{ attribute: 'Health', operation: 'Multiply', magnitude: 0.5 }] };
    const gc = new GameplayController({
      group: new ControllerGroup({ calculations: { Half: half } }), seed: '1',
      attributes: [{ name: 'Health', baseValue: 1000 }],
      effects: [{ name: 'Hit', durationPolicy: 'Instant', executions: [{ calculatorClass: 'Half' }] }],
    });
    gc.applyEffect('Hit');
    expect(gc.baseValue('Health')).toBe(500);
  });
});

describe('the cost check scales by f (§8.3)', () => {
  test('Mana 10, Min 2: x0.5 can be paid, x0.1 cannot', () => {
    const gc = new GameplayController({
      attributes: [{ name: 'Mana', baseValue: 10, min: 2 }],
      effects: [
        { name: 'Half', durationPolicy: 'Instant', modifiers: [mod('Mana', 'Multiply', 0.5)] },
        { name: 'Tenth', durationPolicy: 'Instant', modifiers: [mod('Mana', 'Multiply', 0.1)] },
      ],
    });
    expect([gc.canAfford('Half'), gc.canAfford('Tenth')]).toEqual([true, false]);
  });
});

describe('an AttributeBased Multiply gives the factor (E126)', () => {
  test('Speed follows Stamina: 100, then 70, Base Value 100', () => {
    const gc = new GameplayController({
      attributes: [{ name: 'Stamina', baseValue: 100, min: 0 }, { name: 'Speed', baseValue: 100 }],
      effects: [
        { name: 'Fatigue', durationPolicy: 'Infinite', modifiers: [mod('Speed', 'Multiply', {
          type: 'AttributeBased', backingAttribute: 'Stamina', source: 'Target', coefficient: 0.005, preMultiplyAdditive: -100, postMultiplyAdditive: 1,
        })] },
        { name: 'Tire', durationPolicy: 'Instant', modifiers: [mod('Stamina', 'Add', -60)] },
      ],
    });
    gc.applyEffect('Fatigue');
    expect(gc.currentValue('Speed')).toBeCloseTo(100, 12);
    gc.applyEffect('Tire');
    expect(gc.currentValue('Speed')).toBeCloseTo(70, 12);
    expect(gc.baseValue('Speed')).toBe(100);
  });
});

describe('loadGame: a note for a Multiply in a document before draft.34', () => {
  const doc = (head: string, operation: string) => `${head}name: GE_Haste\ndurationPolicy: Infinite\nmodifiers:\n  - attribute: Speed\n    operation: ${operation}\n    magnitude: 1.5\n`;
  const at = (v: string) => `$schema: https://ugas.jbltx.com/${v}/schemas/gameplay_effect.json\n`;
  const load = (text: string) => loadGame([{ path: 'e.yaml', text }]);

  test('draft.33 with a Multiply: exactly one note, and no added issue', () => {
    const { issues, notes } = load(doc(at('v1.0.0-draft.33'), 'Multiply'));
    // The only issue is the unknown attribute, the same as at draft.34.
    expect(issues).toEqual(load(doc(at('v1.0.0-draft.37'), 'Multiply')).issues);
    expect(notes).toEqual([{ path: 'e.yaml', message: '$schema names v1.0.0-draft.33, before 1.0.0-draft.34 where a Multiply magnitude became a factor (1.5 is x1.5); the document is read as factors: convert it with "npx -p @ugas/spec ugas-migrate multiply --from v1.0.0-draft.33 <folder>"' }]);
    expect(multiplyFactorSince).toBe('1.0.0-draft.34');
  });

  test('no note at draft.34, without a Multiply, or with kind only', () => {
    expect(load(doc(at('v1.0.0-draft.37'), 'Multiply')).notes).toEqual([]);
    expect(load(doc(at('v1.0.0-draft.33'), 'Add')).notes).toEqual([]);
    expect(load(doc('kind: GameplayEffect\n', 'Multiply')).notes).toEqual([]);
  });
});

describe('pipeline: a channel that holds one modifier', () => {
  test('a named channel with one Multiply uses its factor as written', () => {
    expect(pipeline(1, [mul(0.3, 'G')])).toBe(0.3);
  });

  test('a named channel with two members uses 1 + sum(f - 1)', () => {
    expect(pipeline(1, [mul(0.3, 'G'), mul(1, 'G')])).toBe(1 + (0.3 - 1) + (1 - 1));
  });
});

describe('loadGame: the spec reference notes on a static Multiply factor', () => {
  const set = '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/attribute_set.json\nname: S\nattributes:\n  - name: Speed\n    defaultBaseValue: 1.0\n';
  const effect = '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json\nname: GE_F\ndurationPolicy: Infinite\nmodifiers:\n'
    + [-0.25, 0, 1, 1.5].map((f) => `  - attribute: Speed\n    operation: Multiply\n    magnitude: ${f}\n`).join('');

  test('factors below 0, of 0 and of 1 give one note each, and no issue', () => {
    const { issues, notes } = loadGame([{ path: 'set.yaml', text: set }, { path: 'e.yaml', text: effect }]);
    expect(issues).toEqual([]);
    expect(notes).toHaveLength(3);
    for (const n of notes) expect(n.path).toBe('e.yaml');
    expect(notes[0]!.message).toContain('negative factor');
    expect(notes[1]!.message).toContain('factor 0');
    expect(notes[2]!.message).toContain('factor 1');
  });
});
