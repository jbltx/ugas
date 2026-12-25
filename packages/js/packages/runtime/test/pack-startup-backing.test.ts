// A core pack scenario with an AttributeBased magnitude whose backing attribute a startup effect
// writes (src/scenario/pack.ts): accepted when that value is fixed from tick 0, refused otherwise.
import { describe, expect, test } from 'vitest';
import { loadGame, type Game } from '../src/game.ts';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario } from '../src/scenario/driver.ts';
import { packController } from '../src/scenario/pack.ts';
import type { CoreScenario } from '../src/scenario/types.ts';

const S = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';
const set = (regen: number) => ({ $schema: `${S}/attribute_set.json`, name: 'Vitals', attributes: [
  { name: 'Health', defaultBaseValue: 100 }, { name: 'HealthRegen', defaultBaseValue: regen }] });
const baseline = (extra: object = {}) => ({ $schema: `${S}/gameplay_effect.json`, name: 'GE_Baseline', durationPolicy: 'Instant',
  modifiers: [{ attribute: 'HealthRegen', operation: 'Override', magnitude: 5 }], ...extra });
const clock = { $schema: `${S}/gameplay_effect.json`, name: 'GE_HealthClock', durationPolicy: 'Infinite', period: 1,
  modifiers: [{ attribute: 'Health', operation: 'Add',
    magnitude: { type: 'AttributeBased', backingAttribute: 'HealthRegen', source: 'Target', coefficient: 1, snapshot: false } }] };
const controller = (startup: string[]) => ({ $schema: `${S}/gameplay_controller.json`, name: 'Hero',
  attributeSets: [{ name: 'Vitals' }], startupEffects: startup.map((effectClass) => ({ effectClass })) });

const game = (docs: object[]): Game => {
  const { game: g, issues } = loadGame(docs.map((d, i) => ({ path: `e${i}.json`, text: JSON.stringify(d) })));
  expect(issues).toEqual([]);
  return g;
};
const scenario = (timeline: object[] = []) => ({
  id: 'T-startup-backing', series: 'A', title: '', spec: ['9.4.3'], duration: 3,
  pack: { name: 'p', controller: 'Hero' }, timeline: [{ at: 0, apply: 'GE_HealthClock' }, ...timeline],
  expect: [{ check: 'state', at: 3, current: { Health: 115, HealthRegen: 5 } }],
}) as unknown as CoreScenario;
const refusal = (s: CoreScenario, g: Game): string => {
  try {
    packController(s, g);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error('not refused');
};
const LIVE = /a live magnitude is not pinned by the corpus/;

describe('a startup writer of a backing attribute', () => {
  test('an Instant Override at startup grades like the value given as defaultBaseValue', () => {
    const run = (g: Game) => {
      const s = scenario();
      const p = playCoreScenario(s, { game: g });
      if (typeof p === 'symbol') throw new Error('unsupported');
      expect(compareCore(s, p.observations)).toEqual([]);
      return p.observations;
    };
    expect(run(game([set(0), baseline(), clock, controller(['GE_Baseline'])])))
      .toEqual(run(game([set(5), baseline(), clock, controller([])])));
  });

  test('the same writer also applied by the timeline is refused', () => {
    const s = scenario([{ at: 2, apply: 'GE_Baseline' }]);
    expect(refusal(s, game([set(0), baseline(), clock, controller(['GE_Baseline'])]))).toMatch(LIVE);
  });

  test('a startup Infinite writer the timeline can remove is refused', () => {
    const inf = baseline({ durationPolicy: 'Infinite', effectTags: ['Buff.Regen'] });
    const purge = { $schema: `${S}/gameplay_effect.json`, name: 'GE_Purge', durationPolicy: 'Instant', removeEffectsWithTags: ['Buff.Regen'] };
    const tags = { $schema: `${S}/gameplay_tag.json`, tags: [{ tag: 'Buff.Regen' }] };
    const s = scenario([{ at: 2, apply: 'GE_Purge' }]);
    expect(refusal(s, game([set(0), inf, purge, tags, clock, controller(['GE_Baseline'])]))).toMatch(LIVE);
    // Without a way to end it, the same Infinite writer is accepted.
    const kept = baseline({ durationPolicy: 'Infinite' });
    expect(packController(scenario(), game([set(0), kept, clock, controller(['GE_Baseline'])])).attributeNames).toContain('HealthRegen');
  });

  test('a startup writer whose magnitude on the backing attribute is AttributeBased is refused', () => {
    const ab = baseline({ modifiers: [{ attribute: 'HealthRegen', operation: 'Override',
      magnitude: { type: 'AttributeBased', backingAttribute: 'Health', source: 'Target', coefficient: 0.05, snapshot: true } }] });
    expect(refusal(scenario(), game([set(0), ab, clock, controller(['GE_Baseline'])]))).toMatch(LIVE);
  });
});
