import { expect, test } from 'vitest';
import { createWorld, DEFAULT_MOVE_SPEED, loadGame } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

const speed = DEFAULT_MOVE_SPEED; // the arena has no MoveSpeed attribute
const player = (w: ReturnType<typeof createWorld>) => w.getSnapshot().instances.find((i) => i.controlled)!;

test('Key.D held moves along +x', () => {
  const w = createWorld(loadGame(arenaFiles()).game);
  w.setRawInput('Key.D', 1);
  w.advance(1 / 60);
  expect(player(w).intent!.velocity).toEqual([speed, 0, -0]);
  expect(w.getSnapshot().actions.Move).toEqual([1, 0]);
});

test('diagonal is normalised, W maps to -z', () => {
  const w = createWorld(loadGame(arenaFiles()).game);
  w.setRawInput('Key.D', 1);
  w.setRawInput('Key.W', 1);
  const [x, y, z] = player(w).intent!.velocity;
  expect(Math.hypot(x, y, z)).toBeCloseTo(speed);
  expect(x).toBeCloseTo(speed / Math.SQRT2);
  expect(z).toBeCloseTo(-speed / Math.SQRT2);
});

test('released gives zero', () => {
  const w = createWorld(loadGame(arenaFiles()).game);
  w.setRawInput('Key.D', 1);
  w.setRawInput('Key.D', 0);
  const v = player(w).intent!.velocity;
  expect(v.map(Math.abs)).toEqual([0, 0, 0]);
});

test('MoveSpeed current value is used when present', () => {
  const files = arenaFiles().map((f) =>
    f.path === 'arena_scene.yaml' ? { ...f, text: f.text.replace('    team: Player\n', '    team: Player\n    attributeOverrides:\n      MoveSpeed: 8\n') }
      : f.path === 'arena_controllers.yaml' ? { ...f, text: f.text.replace('  - name: VitalStatsSet', '  - name: VitalStatsSet\n  - name: MovementSet') }
      : f,
  );
  files.push({ path: 'movement.yaml', text: '$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/attribute_set.json\nname: MovementSet\nattributes:\n  - name: MoveSpeed\n    defaultBaseValue: 5\n' });
  const w = createWorld(loadGame(files).game);
  w.setRawInput('Key.A', 1);
  expect(player(w).intent!.velocity[0]).toBe(-8);
});
