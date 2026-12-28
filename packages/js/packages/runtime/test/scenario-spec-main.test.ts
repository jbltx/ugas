// Core scenarios that spec main has added or edited after the pinned @ugas/spec (conformance/run.ts
// plays the pin): played here from the repo's conformance/core until a pin bump ships them.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario } from '../src/scenario/driver.ts';
import type { CoreScenario } from '../src/scenario/types.ts';

const load = (id: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../../../../conformance/core/${id}.json`, import.meta.url)), 'utf8')) as CoreScenario;

describe('spec main scenarios', () => {
  for (const id of [
    'M16-a-curve-between-very-large-points',
    'M17-a-curve-between-very-large-points-of-opposite-signs',
    'M18-a-curve-with-points-one-ulp-apart',
    'S64-the-advance-writes-the-clock-reading-it-is-given',
  ]) {
    test(id, () => {
      const s = load(id);
      const p = playCoreScenario(s);
      if (typeof p === 'symbol') throw new Error('unsupported');
      expect(compareCore(s, p.observations)).toEqual([]);
    });
  }
});
