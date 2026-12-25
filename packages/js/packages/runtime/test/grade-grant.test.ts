// A pack scenario's `grant` entry, then an activation of the granted ability (§9.9, README "grant").
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { GradeResult } from '../src/index.ts';
import { gradeScenarioDir } from '../src/node/index.ts';

const v = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';
const files: Record<string, string> = {
  'mana.yaml': `$schema: ${v}/attribute_set.json
name: ManaSet
attributes:
  - name: Mana
    defaultBaseValue: 100.0
`,
  'curve.yaml': `$schema: ${v}/curve.json
name: CostByLevel
points:
  - in: 1
    out: 10
  - in: 5
    out: 50
`,
  'cost.yaml': `$schema: ${v}/gameplay_effect.json
name: CurveManaCost
durationPolicy: Instant
modifiers:
  - attribute: Mana
    operation: Add
    magnitude:
      type: ScalableFloat
      value: -1.0
      curve: CostByLevel
`,
  'cast.yaml': `$schema: ${v}/gameplay_ability.json
name: CurveCast
cost: CurveManaCost
`,
  'caster.yaml': `$schema: ${v}/gameplay_controller.json
name: Caster
ownerActor:
  actorType: Player
attributeSets:
  - name: ManaSet
`,
};

const tmp = mkdtempSync(join(tmpdir(), 'ugas-grade-grant-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
mkdirSync(join(tmp, 'entities'));
for (const [name, text] of Object.entries(files)) writeFileSync(join(tmp, 'entities', name), text);

type Entry = Record<string, unknown>;
const scenario = (timeline: Entry[], mana: number, extra: Entry[] = []) => ({
  id: 'E901-lv', series: 'E', title: 'grant then activate', spec: ['9.9'], duration: 2,
  pack: { name: 'duel', controller: 'Caster' }, timeline,
  expect: [{ check: 'state', at: 1, base: { Mana: mana } }, ...extra],
});
const grade = (s: unknown, trace = false): GradeResult => gradeScenarioDir(tmp, s, { trace });
const activate = { at: 1, activate: 'CurveCast', id: 's' };

describe('a timeline grant, then an activation', () => {
  test.each([[3, 70], [1, 90], [undefined, 90]] as const)('level %s costs Mana down to %s', (level, mana) => {
    const r = grade(scenario([{ at: 0, grant: 'CurveCast', ...(level !== undefined && { level }) }, activate], mana));
    expect(r.error).toBeUndefined();
    expect(r.pass).toBe(true);
  });

  test('a grant and an activation at one instant, in timeline order', () => {
    const r = grade(scenario([{ at: 1, grant: 'CurveCast', level: 3 }, activate], 70));
    expect(r.pass).toBe(true);
  });

  test('an activation listed before the grant of its instant is not granted', () => {
    const r = grade(scenario([activate, { at: 1, grant: 'CurveCast', level: 3 }], 100,
      [{ check: 'activation', id: 's', outcome: 'rejected' }]));
    expect(r.error).toBeUndefined();
    expect(r.pass).toBe(true);
  });

  test('an activation after ungrant_at is not granted', () => {
    const r = grade(scenario([{ at: 0, grant: 'CurveCast', level: 3, ungrant_at: 0.5 }, activate], 100,
      [{ check: 'activation', id: 's', outcome: 'rejected' }]));
    expect(r.error).toBeUndefined();
    expect(r.pass).toBe(true);
  });

  test('the trace shows the grant, then the activation', () => {
    const r = grade(scenario([{ at: 0, grant: 'CurveCast', level: 3 }, activate], 70), true);
    expect(r.pass).toBe(true);
    const kinds = r.trace!.events.map((e) => e.event);
    expect(kinds).toEqual(['granted', 'applied', 'activated', 'ended']);
  });

  test('an active check of a timeline grant', () => {
    const r = grade(scenario([{ at: 0, grant: 'CurveCast' }], 100, [{ check: 'active', at: 1, ability: 'CurveCast', active: false }]));
    expect(r.pass).toBe(true);
  });

  test('an activation of an ability no entry grants still reports the missing grant', () => {
    const r = grade(scenario([activate], 100));
    expect(r.status).toBe('error');
    expect(r.error).toMatchObject({ code: 'scenario-missing' });
    expect(r.error?.message).toContain('holds 0 grants of "CurveCast"');
  });
});
