import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, test } from 'vitest';

const pkg = fileURLToPath(new URL('..', import.meta.url));
const arena = fileURLToPath(new URL('../../../games/arena', import.meta.url));
const script = join(arena, 'playtests/move-right.json');
const run = (args: string[], input?: string) => {
  const r = spawnSync(process.execPath, ['src/node/cli.ts', ...args], { cwd: pkg, input, encoding: 'utf8' });
  return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};
const tmp = mkdtempSync(join(tmpdir(), 'ugas-cli-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test('validate arena is ok', () => {
  const r = run(['validate', arena]);
  expect(r.out).toEqual({ ok: true, issues: [], notes: [] });
  expect(r.code).toBe(0);
});

test('validate reports a broken reference with its path', () => {
  const dir = join(tmp, 'broken');
  cpSync(arena, dir, { recursive: true });
  const file = join(dir, 'entities/arena_scene.yaml');
  const text = readFileSync(file, 'utf8');
  const m = /controller:\s*(\S+)/.exec(text)!;
  writeFileSync(file, text.replace(m[0], `controller: NoSuchController`));
  const r = run(['validate', dir]);
  expect(r.code).toBe(1);
  expect(r.out.ok).toBe(false);
  expect(r.out.issues.some((i: { path: string }) => i.path.includes('arena_scene.yaml'))).toBe(true);
});

test('validate prints a note for a kind whose $schema names another type and stays ok', () => {
  const dir = join(tmp, 'noted');
  cpSync(arena, dir, { recursive: true });
  const file = join(dir, 'entities/damage_effect.yaml');
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text.replace(/^\$schema: .*$/m, '$schema: https://ugas.jbltx.com/1.0.0-draft.36/schemas/gameplay_ability.json\nkind: GameplayEffect'));
  const r = run(['validate', dir]);
  expect(r.out.ok).toBe(true);
  expect(r.out.issues).toEqual([]);
  expect(r.out.notes).toHaveLength(1);
  expect(r.out.notes[0].path).toContain('damage_effect.yaml');
  expect(r.code).toBe(0);
});

test('play with a script file and with stdin give the same output', () => {
  const a = run(['play', arena, script]);
  expect(a.code).toBe(0);
  expect(a.out).toMatchObject({ host: 'headless', physics: false });
  expect(Object.keys(a.out.observations)).toEqual(['start', 'after-move']);
  const b = run(['play', arena, '-'], readFileSync(script, 'utf8'));
  expect(b.code).toBe(0);
  expect(b.out).toEqual(a.out);
});

test('play with no script prints the initial snapshot', () => {
  const r = run(['play', arena]);
  expect(r.code).toBe(0);
  expect(Object.keys(r.out.observations)).toEqual(['initial']);
});

test('play with a bad script fails with JSON', () => {
  const r = run(['play', arena, '-'], '{"steps":[{"jump":1}]}');
  expect(r.code).toBe(1);
  expect(r.out.ok).toBe(false);
  expect(r.out.error).toMatch(/bad script/);
});

test('play --save writes the end state; play --load starts from it, and a refused save fails with its code', () => {
  const lava = join(arena, 'playtests/walk-into-lava.json');
  const file = join(tmp, 'save.json');
  const first = run(['play', arena, '-', '--save', file], JSON.stringify({ steps: [{ set: { 'Key.S': 1 } }, { advance: 1.6 }, { set: { 'Key.S': 0 } }] }));
  expect(first.code).toBe(0);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  expect(saved).toMatchObject({ version: 1, scene: 'Arena' });
  const resumed = run(['play', arena, '-', '--load', file], JSON.stringify({ steps: [{ advance: 3 }, { observe: 'inside' }] }));
  const whole = run(['play', arena, lava]);
  expect(resumed.code).toBe(0);
  expect(resumed.out.observations.inside.instances[0].attributes).toEqual(whole.out.observations.inside.instances[0].attributes);

  writeFileSync(file, JSON.stringify({ ...saved, version: 99 }));
  const bad = run(['play', arena, '--load', file]);
  expect(bad.code).toBe(1);
  expect(bad.out).toMatchObject({ ok: false, code: 'unsupported-version' });
}, 30_000);
