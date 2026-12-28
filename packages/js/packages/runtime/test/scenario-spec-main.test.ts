// Core and engine scenarios that spec main has added or edited after the pinned @ugas/spec (conformance/run.ts
// plays the pin): played here from the repo's conformance/core until a pin bump ships them.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario } from '../src/scenario/driver.ts';
import type { CoreScenario } from '../src/scenario/types.ts';

const load = (id: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../../../../conformance/${id.startsWith('E') ? 'engine' : 'core'}/${id}.json`, import.meta.url)), 'utf8')) as CoreScenario;

describe('spec main scenarios', () => {
  for (const id of [
    'M16-a-curve-between-very-large-points',
    'M17-a-curve-between-very-large-points-of-opposite-signs',
    'M18-a-curve-with-points-one-ulp-apart',
    'S64-the-advance-writes-the-clock-reading-it-is-given',
    'S78-a-record-whose-activation-time-the-clock-cannot-hold-is-refused',
    'S79-a-record-a-billion-periods-old-loads-and-executes-once-a-period',
    'S80-an-advance-past-the-clock-window-is-refused',
    'S81-a-period-the-clock-cannot-tell-apart-is-refused-at-application',
    'E134-a-world-load-whose-time-is-behind-the-expected-time-is-refused',
    'E135-a-world-load-given-its-own-time-as-the-expected-time-is-accepted',
  ]) {
    test(id, () => {
      const s = load(id);
      const p = playCoreScenario(s);
      if (typeof p === 'symbol') throw new Error('unsupported');
      expect(compareCore(s, p.observations)).toEqual([]);
    });
  }
});
