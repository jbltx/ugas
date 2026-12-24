// The `state` check's `has_tags` (conformance/core/README.md, "state"): each listed tag is held
// whatever its count, its AllTagCounts entry at least 1 (§7.2, §7.3). T08 is the corpus's, inline.
import { describe, expect, test } from 'vitest';
import { gradeScenario } from '../src/index.ts';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario } from '../src/scenario/driver.ts';
import { ScenarioError, type CoreScenario } from '../src/scenario/types.ts';

const T08 = {
  id: 'T08-a-tag-held-whatever-its-count',
  series: 'T',
  title: 'A tag held by one or two overlapping effects: has_tags passes at either count',
  spec: ['7.2', '7.3'],
  comment: 'Torch runs from 0 to 5, Lava from 2 to 8, both granting State.Burning. has_tags asserts the tag is held without fixing its count (1, then 2, then 1); the parent State is held through its descendant. Both expired, AllTagCounts is 0.',
  world: {
    attributes: [{ name: 'Health', baseValue: 100 }],
    effects: [
      { name: 'Torch', durationPolicy: 'HasDuration', duration: 5, grantedTags: ['State.Burning'] },
      { name: 'Lava', durationPolicy: 'HasDuration', duration: 6, grantedTags: ['State.Burning'] },
    ],
  },
  timeline: [{ at: 0, apply: 'Torch' }, { at: 2, apply: 'Lava' }],
  duration: 9,
  expect: [
    { check: 'state', at: 1, has_tags: ['State.Burning'] },
    { check: 'state', at: 3, has_tags: ['State.Burning'] },
    { check: 'state', at: 4, has_tags: ['State'] },
    { check: 'state', at: 6, has_tags: ['State.Burning'] },
    { check: 'state', at: 8, all_tags: { 'State.Burning': 0, State: 0 } },
  ],
};

const withExpect = (expect: object[]) => ({ ...T08, id: 'T-has-tags', expect }) as unknown as CoreScenario;

const observed = (s: CoreScenario) => {
  const p = playCoreScenario(s);
  if (typeof p === 'symbol') throw new Error('unsupported');
  return p.observations;
};

describe('state has_tags', () => {
  test('T08 passes', () => {
    const s = T08 as unknown as CoreScenario;
    expect(compareCore(s, observed(s))).toEqual([]);
  });

  test('a tag held twice passes, and the observation carries its count', () => {
    const s = withExpect([{ check: 'state', at: 3, has_tags: ['State.Burning'] }]);
    expect(observed(s)).toEqual([{ all_tags: { 'State.Burning': 2 } }]);
    expect(compareCore(s, observed(s))).toEqual([]);
  });

  test('a tag held only through a descendant passes', () => {
    const s = withExpect([{ check: 'state', at: 1, has_tags: ['State'] }]);
    expect(observed(s)).toEqual([{ all_tags: { State: 1 } }]);
    expect(compareCore(s, observed(s))).toEqual([]);
  });

  test('a tag not held fails, naming the tag', () => {
    const s = withExpect([{ check: 'state', at: 8, has_tags: ['State.Burning'] }]);
    expect(compareCore(s, observed(s))).toEqual([
      'expect[0] state: has_tags.State.Burning: expected the tag held, got an AllTagCounts of 0',
    ]);
  });

  test('has_tags with all_tags and attributes, all_tags merged in one observation', () => {
    const s = withExpect([{
      check: 'state', at: 3, current: { Health: 100 }, all_tags: { 'State.Burning': 2 }, has_tags: ['State'],
    }]);
    expect(observed(s)).toEqual([{ current: { Health: 100 }, all_tags: { 'State.Burning': 2, State: 2 } }]);
    expect(compareCore(s, observed(s))).toEqual([]);
  });

  test.each([
    ['not a list', 'State'],
    ['empty', []],
    ['a non-string', ['State', 3]],
    ['a duplicate', ['State', 'State']],
  ])('has_tags %s is refused', (_why, has_tags) => {
    const s = withExpect([{ check: 'state', at: 1, has_tags }]);
    expect(() => playCoreScenario(s)).toThrow(ScenarioError);
    try { playCoreScenario(s); } catch (e) { expect((e as ScenarioError).code).toBe('scenario-invalid'); }
  });

  // The grading API validates the scenario against @ugas/spec's format schema (grade.ts): the
  // pinned schema lists has_tags on a state check since 1.0.0-draft.32.
  test('the grading API grades T08 to a pass', () => {
    const r = gradeScenario({} as never, T08);
    expect(r.error).toBeUndefined();
    expect(r.status).toBe('graded');
    expect(r.pass).toBe(true);
  });
  test('the grading API fails a has_tags tag that is not held', () => {
    const r = gradeScenario({} as never, { ...T08, expect: [{ check: 'state', at: 9, has_tags: ['State.Burning'] }] });
    expect(r.status).toBe('graded');
    expect(r.pass).toBe(false);
  });
});
