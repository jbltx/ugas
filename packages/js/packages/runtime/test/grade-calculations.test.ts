// The grading API with host Execution Calculations (§9.5, §15.5): `GradeOptions.calculations`.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileUrl } from '@ugas/spec';
import { afterAll, describe, expect, test } from 'vitest';
import type { ExecutionCalculation, GradeResult } from '../src/index.ts';
import { gradeScenarioDir } from '../src/node/index.ts';

const v = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';
const effect = (name: string, calc: string, extra = 'durationPolicy: Instant') => `$schema: ${v}/gameplay_effect.json
name: ${name}
${extra}
executions:
  - calculatorClass: ${calc}
`;
const files: Record<string, string> = {
  'vitals.yaml': `$schema: ${v}/attribute_set.json
name: Vitals
attributes:
  - name: Health
    defaultBaseValue: 100.0
  - name: Shield
    defaultBaseValue: 30.0
`,
  'hero.yaml': `$schema: ${v}/gameplay_controller.json
name: Hero
ownerActor:
  actorType: Player
attributeSets:
  - name: Vitals
`,
  'starter.yaml': `$schema: ${v}/gameplay_controller.json
name: Starter
ownerActor:
  actorType: Player
attributeSets:
  - name: Vitals
startupEffects:
  - effectClass: GE_StartHit
`,
  'caster.yaml': `$schema: ${v}/gameplay_controller.json
name: Caster
ownerActor:
  actorType: Player
attributeSets:
  - name: Vitals
abilities:
  - abilityClass: GA_Cast
    level: 1
`,
  'cast.yaml': `$schema: ${v}/gameplay_ability.json
name: GA_Cast
tasks:
  - type: ApplyEffectToOwner
    params:
      effectClass: GE_Hit
`,
  'tags.yaml': `$schema: ${v}/gameplay_tag.json
tags:
  - tag: Cooldown.Pay
`,
  'pay.yaml': `$schema: ${v}/gameplay_ability.json
name: GA_Pay
cost: GE_PayCost
tasks: []
`,
  'wait.yaml': `$schema: ${v}/gameplay_ability.json
name: GA_Wait
cooldown: GE_PayCooldown
tasks: []
`,
  'payer.yaml': `$schema: ${v}/gameplay_controller.json
name: Payer
ownerActor:
  actorType: Player
attributeSets:
  - name: Vitals
abilities:
  - abilityClass: GA_Pay
    level: 1
  - abilityClass: GA_Wait
    level: 1
`,
  'pay-cost.yaml': effect('GE_PayCost', 'Damage'),
  'pay-cooldown.yaml': effect('GE_PayCooldown', 'Cool', 'durationPolicy: HasDuration\nduration:\n  type: ScalableFloat\n  value: 1.0\ngrantedTags:\n  - Cooldown.Pay'),
  'grant.yaml': `$schema: ${v}/gameplay_effect.json
name: GE_GrantCast
durationPolicy: Infinite
grantedAbilities:
  - abilityClass: GA_Cast
    level: 1
`,
  'hit.yaml': effect('GE_Hit', 'Damage'),
  'start-hit.yaml': effect('GE_StartHit', 'Damage'),
  'roll.yaml': effect('GE_Roll', 'Rand'),
  'shielded.yaml': effect('GE_ShieldedHit', 'ShieldAbsorb'),
  'bleed.yaml': effect('GE_Bleed', 'Damage', 'durationPolicy: Infinite\nperiod:\n  period: 1.0\n  executeOnApplication: false'),
  'region-hit.yaml': effect('GE_RegionHit', 'Damage', 'durationPolicy: Infinite\nperiod:\n  period: 1.0\n  executeOnApplication: true'),
  'arena.yaml': `$schema: ${v}/scene.json
name: Arena
placements:
  - controller: Hero
    instanceId: h
    position: [0, 0, 0]
regions:
  - name: Fire
    shape: Sphere
    origin: [0, 0, 0]
    radius: 5
    appliedEffects:
      - GE_RegionHit
`,
};

const tmp = mkdtempSync(join(tmpdir(), 'ugas-grade-calc-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
mkdirSync(join(tmp, 'entities'));
for (const [name, text] of Object.entries(files)) writeFileSync(join(tmp, 'entities', name), text);

/** 10 damage to Health, reading nothing. */
const Damage: ExecutionCalculation = { execute: () => [{ attribute: 'Health', operation: 'Add', magnitude: -10 }] };
/** 1 to 19 damage, drawn from the effect stream. */
const Rand: ExecutionCalculation = {
  execute: (_s, _t, context) => [{ attribute: 'Health', operation: 'Add', magnitude: -context.rng.nextInt(1, 20) }],
};
/** The docs' example (docs/grading.md, "Calculations"): 40 damage, the target's Shield absorbs it first. */
const ShieldAbsorb: ExecutionCalculation = {
  targetCaptures: [{ attribute: 'Shield', captureTime: 'OnExecution' }],
  execute(_source, target) {
    const damage = 40;
    const absorbed = Math.min(target.get('Shield'), damage);
    return [
      { attribute: 'Shield', operation: 'Add', magnitude: -absorbed },
      { attribute: 'Health', operation: 'Add', magnitude: -(damage - absorbed) },
    ];
  },
};
const all = { Damage, Rand, ShieldAbsorb };

type Entry = Record<string, unknown>;
const scenario = (id: string, pack: Entry, timeline: Entry[], expect: Entry[], duration = 1) =>
  ({ id, series: 'E', title: 'calc', spec: ['9.5'], duration, pack: { name: 'calc', ...pack }, timeline, expect });
const hero = { controller: 'Hero' };
const health = (at: number, base: Entry, controller?: string) => ({ check: 'state', at, base, ...(controller && { controller }) });

const grade = (s: unknown, calculations?: Record<string, ExecutionCalculation>, trace = false): GradeResult =>
  gradeScenarioDir(tmp, s, { ...(calculations && { calculations }), trace });

const expectUnsupported = (r: GradeResult, effect: string, calc: string) => {
  expect(r.status).toBe('unsupported');
  expect(r.pass).toBe(false);
  expect(r.error?.code).toBe('not-implemented');
  expect(r.error?.stage).toBe('data');
  expect(r.error?.message).toContain(JSON.stringify(effect));
  expect(r.error?.message).toContain(JSON.stringify(calc));
};

describe('grading with calculations', () => {
  const hit = scenario('E900-hit', hero, [{ at: 0, apply: 'GE_Hit' }], [health(1, { Health: 90 })]);

  test('a calculation that draws nothing is graded and passes', () => {
    const r = grade(hit, all);
    expect(r.error).toBeUndefined();
    expect(r.status).toBe('graded');
    expect(r.pass).toBe(true);
  });

  test('replay.options.calculations lists the names, sorted, and is empty when none', () => {
    expect(grade(hit, { ShieldAbsorb, Damage, Rand }).replay.options.calculations).toEqual(['Damage', 'Rand', 'ShieldAbsorb']);
    expect(grade(hit).replay.options.calculations).toEqual([]);
    expect(grade(hit).replay.format).toBe('ugas-js/grade@1');
  });

  test('a calculation that draws from context.rng grades byte-identically twice', () => {
    const s = scenario('E900-roll', hero, [{ at: 0, apply: 'GE_Roll' }, { at: 0.5, apply: 'GE_Roll' }], [health(1, { Health: 100 })]);
    const a = grade(s, { Rand }, true);
    const b = grade(s, { Rand }, true);
    expect(a.status).toBe('graded');
    // The draws happened: the check of an untouched Health fails.
    expect(a.pass).toBe(false);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  test('the shield example: the shield absorbs first, then health', () => {
    const s = scenario('E900-shield', hero, [{ at: 0, apply: 'GE_ShieldedHit' }, { at: 0.5, apply: 'GE_ShieldedHit' }],
      [health(0.25, { Shield: 0, Health: 90 }), health(1, { Shield: 0, Health: 50 })]);
    const r = grade(s, { ShieldAbsorb });
    expect(r.status).toBe('graded');
    expect(r.checks.map((c) => c.diffs)).toEqual([[], []]);
  });

  test('a periodic effect runs its calculation at each execution', () => {
    const s = scenario('E900-bleed', hero, [{ at: 0, apply: 'GE_Bleed' }],
      [health(3.5, { Health: 70 }), { check: 'executions', effect: 'GE_Bleed', count: 3, until: 3.5 }], 3.5);
    const r = grade(s, { Damage });
    expect(r.checks.map((c) => c.diffs)).toEqual([[], []]);
    expect(r.pass).toBe(true);
  });

  test('two pack controllers are each hit by the calculation', () => {
    const s = scenario('E900-two', { controllers: [{ id: 'a', controller: 'Hero' }, { id: 'b', controller: 'Hero' }] },
      [{ at: 0, apply: 'GE_Hit', target: 'a' }, { at: 0, apply: 'GE_Hit', target: 'b' }, { at: 0.5, apply: 'GE_Hit', target: 'b' }],
      [health(1, { Health: 90 }, 'a'), health(1, { Health: 80 }, 'b')]);
    const r = grade(s, { Damage });
    expect(r.error).toBeUndefined();
    expect(r.pass).toBe(true);
  });

  test('the trace is present for such a run', () => {
    const r = grade(hit, all, true);
    expect(r.pass).toBe(true);
    expect(r.trace?.events.some((e) => e.effect === 'GE_Hit')).toBe(true);
    expect(r.trace?.events.at(-1)?.state?.base.Health).toBe(90);
  });

  test('a startup effect and an ability task run their calculation', () => {
    expect(grade(scenario('E900-start', { controller: 'Starter' }, [], [health(0, { Health: 90 })]), { Damage }).pass).toBe(true);
    const cast = scenario('E900-cast', { controller: 'Caster' }, [{ at: 0, activate: 'GA_Cast' }], [health(1, { Health: 90 })]);
    const r = grade(cast, { Damage });
    expect(r.error).toBeUndefined();
    expect(r.pass).toBe(true);
  });

  test("an ability's Cost and Cooldown run their calculations", () => {
    let cooled = 0;
    const Cool: ExecutionCalculation = { execute: () => { cooled++; return []; } };
    const s = scenario('E900-pay', { controller: 'Payer' }, [{ at: 0, activate: 'GA_Pay' }, { at: 0, activate: 'GA_Wait' }], [health(1, { Health: 90 })]);
    const r = grade(s, { Damage, Cool });
    expect(r.error).toBeUndefined();
    expect(r.pass).toBe(true);
    // A durational effect without Period runs no calculation, but its name must still be registered.
    expect(cooled).toBe(0);
  });

  test('an ability granted by an effect runs its task effect calculation', () => {
    const s = scenario('E900-granted', hero, [{ at: 0, apply: 'GE_GrantCast', id: 'g' }, { at: 0.5, activate: 'GA_Cast', handle: { held_by: 'g' } }], [health(1, { Health: 90 })]);
    const r = grade(s, { Damage });
    expect(r.error).toBeUndefined();
    expect(r.pass).toBe(true);
  });

  test('a region effect of a pack scene runs its calculation', () => {
    const s = scenario('E900-region', { scene: 'Arena' }, [], [health(1.5, { Health: 80 }, 'h')], 1.5);
    const r = grade(s, { Damage });
    expect(r.error).toBeUndefined();
    expect(r.pass).toBe(true);
  });

  test('an inline Roll keeps working; a calculation of the same name is scenario-invalid', () => {
    const d01 = JSON.parse(readFileSync(fileURLToPath(fileUrl('conformance/core/D01-an-instance-draws-from-its-own-stream.json')), 'utf8'));
    expect(grade(d01, { Damage }).pass).toBe(true);
    const roll = (d01.world.effects as Entry[]).flatMap((e) => (e.executions as { roll: Entry }[] | undefined) ?? [])[0]!.roll;
    const name = `Roll ${JSON.stringify([roll.attribute, roll.min, roll.max, roll.scale])}`;
    const r = grade(d01, { [name]: Damage });
    expect(r.status).toBe('error');
    expect(r.error).toMatchObject({ stage: 'scenario', code: 'scenario-invalid' });
    expect(r.error?.message).toContain(JSON.stringify(name));
  });
});

describe('an unregistered calculation grades as unsupported', () => {
  const cases: [string, unknown, string, string][] = [
    ['a timeline-applied effect', scenario('E900-u1', hero, [{ at: 0, apply: 'GE_Hit' }], [health(1, { Health: 90 })]), 'GE_Hit', 'Damage'],
    ['a startup effect', scenario('E900-u2', { controller: 'Starter' }, [], [health(0, { Health: 90 })]), 'GE_StartHit', 'Damage'],
    ['an ability task effect', scenario('E900-u3', { controller: 'Caster' }, [{ at: 0, activate: 'GA_Cast' }], [health(1, { Health: 90 })]), 'GE_Hit', 'Damage'],
    ['an ability Cost', scenario('E900-u5', { controller: 'Payer' }, [{ at: 0, activate: 'GA_Pay' }], [health(1, { Health: 90 })]), 'GE_PayCost', 'Damage'],
    ['an ability granted by an effect', scenario('E900-u6', hero, [{ at: 0, apply: 'GE_GrantCast', id: 'g' }, { at: 0.5, activate: 'GA_Cast', handle: { held_by: 'g' } }], [health(1, { Health: 90 })]), 'GE_Hit', 'Damage'],
    ['a region effect', scenario('E900-u4', { scene: 'Arena' }, [], [health(1, { Health: 90 }, 'h')]), 'GE_RegionHit', 'Damage'],
  ];
  test.each(cases)('%s, with other calculations given', (_what, s, effectName, calc) => {
    expectUnsupported(grade(s, { Rand, Cool: Damage }), effectName, calc);
  });
  test('an ability Cooldown', () => {
    const s = scenario('E900-u7', { controller: 'Payer' }, [{ at: 0, activate: 'GA_Wait' }], [health(1, { Health: 90 })]);
    expectUnsupported(grade(s, { Damage }), 'GE_PayCooldown', 'Cool');
  });
  test.each(cases)('%s, with no calculations at all', (_what, s, effectName, calc) => {
    const r = grade(s);
    expectUnsupported(r, effectName, calc);
    expect(r.replay.options.calculations).toEqual([]);
  });
});
