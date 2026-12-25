import { describe, expect, it } from 'vitest';
import { leakOutcome, leakRole, leakRoles, recordedLeaks, verdictFromInputs, verdictInputs, type LeakOutcomeInput, type LeakRole } from '../../src/runner/leak.ts';

const roles: LeakRole[] = [
  { role: '<checkout>', path: '/home/someone/src/bench' },
  { role: '<protect:1>', path: '/home/someone/secret' },
  { role: '<runs-root>', path: '/private/var/folders/ab/T/bench-runs' },
  { role: '<results>', path: '/home/someone/src/bench/results' },
];
const home = '/home/someone';

describe('leakRole', () => {
  it.each([
    ['/home/someone/src/bench', '<checkout>'],
    ['/home/someone/src/bench/tasks/fireball/scenarios', '<checkout>/tasks/fireball/scenarios'],
    ['/home/someone/secret/sections/x.md', '<protect:1>/sections/x.md'],
    ['/private/var/folders/ab/T/bench-runs/r/t/1/ugas', '<runs-root>/r/t/1/ugas'],
    ['/home/someone/src/bench/results/r/t/1/record.json', '<results>/r/t/1/record.json'],
    ['/', '/'],
    ['/private/var/folders/ab', '<ancestor of <runs-root>>'],
    ['/home/someone/src', '<ancestor of <checkout>>'],
    ['/home/someone/notes/todo.md', '~/notes/todo.md'],
    ['/home/someone', '<ancestor of <protect:1>>'],
    ['/usr/lib/libc.so', '/usr/lib/libc.so'],
    ['/etc/hosts', '/etc/hosts'],
    ['/opt/x/y/file.txt', '<other>/file.txt'],
    ['/Users/other/file.txt', '<other>/file.txt'],
    ['hidden root moved, replaced or turned into a link during the run: checkout', 'hidden root moved, replaced or turned into a link during the run: checkout'],
  ])('maps %s to %s', (path, want) => {
    expect(leakRole(path, roles, home, true)).toBe(want);
  });

  it('gives the same string for both readings of a macOS alias on macOS only', () => {
    expect(leakRole('/var/folders/ab/T/bench-runs/r/x', roles, home, true)).toBe('<runs-root>/r/x');
    expect(leakRole('/private/var/folders/ab/T/bench-runs/r/x', roles, home, true)).toBe('<runs-root>/r/x');
    const tmpRoles = [{ role: '<protect:1>', path: '/tmp/p' }];
    expect(leakRole('/private/tmp/p/a', tmpRoles, null, true)).toBe('<protect:1>/a');
    expect(leakRole('/var/folders/zz', roles, home, true)).toBe('<other>/zz');
    expect(leakRole('/var/folders/ab/T/bench-runs/r/x', roles, home, false)).toBe('<other>/x');
    expect(leakRole('/private/tmp/p/a', tmpRoles, null, false)).toBe('<other>/a');
    expect(leakRole('/tmp/p/a', tmpRoles, null, false)).toBe('<protect:1>/a');
  });

  it('normalises `..` before mapping', () => {
    expect(leakRole('/home/someone/secret/a/../b', roles, home, true)).toBe('<protect:1>/b');
  });
});

describe('recordedLeaks', () => {
  it('keeps one string per leak, in order, even when two leaks map to the same string', () => {
    const input: LeakOutcomeInput = {
      leaks: ['/private/var/folders/ab/T/bench-runs/r/x', '/var/folders/ab/T/bench-runs/r/x', '/home/someone/secret/a'],
      sure: ['/var/folders/ab/T/bench-runs/r/x'], touched: [], unverified: [], coverable: [], sandboxed: true, unbounded: ['/home/someone/secret/a'], moved: [],
    };
    expect(recordedLeaks(input.leaks, roles, home, true)).toEqual(['<runs-root>/r/x', '<runs-root>/r/x', '<protect:1>/a']);
  });
  it('lets verdictFromInputs reproduce the run, guessed-root count included', () => {
    const input: LeakOutcomeInput = { leaks: ['/home/someone/secret/a', '/home/someone/secret/b/../a'], sure: [], touched: [], unverified: [], coverable: [], sandboxed: true, unbounded: [], moved: [] };
    const want = leakOutcome(input);
    expect(want.accesses?.count).toBe(2);
    const stored = recordedLeaks(input.leaks, roles, home, true);
    expect(stored).toEqual(['<protect:1>/a', '<protect:1>/a']);
    for (const i of [input, { ...input, sure: ['/home/someone/secret/a'] }, { ...input, unbounded: ['/home/someone/secret/a'] }, { ...input, sure: undefined }]) {
      const got = verdictFromInputs(recordedLeaks(i.leaks, roles, home, true), verdictInputs(i));
      const w = leakOutcome(i);
      expect([got.contaminated, got.basis, got.state, got.accesses]).toEqual([w.contaminated, w.basis, w.state, w.accesses]);
    }
  });
});

describe('leakRoles', () => {
  it('names the roots the run knows, protect roots numbered in option order', () => {
    expect(leakRoles({ checkout: '/c', protect: ['/p1', '/c/nested', '/p3'], runsRoot: '/r/runs', results: '/c/results' })).toEqual([
      { role: '<checkout>', path: '/c' }, { role: '<protect:1>', path: '/p1' }, { role: '<protect:2>', path: '/c/nested' }, { role: '<protect:3>', path: '/p3' },
      { role: '<runs-root>', path: '/r/runs' }, { role: '<results>', path: '/c/results' },
    ]);
  });
  it('names results inside the checkout as <results>', () => {
    const r = leakRoles({ checkout: '/c', protect: [], runsRoot: null, results: '/c/results' });
    expect(leakRole('/c/results/r/t/1/record.json', r, null, false)).toBe('<results>/r/t/1/record.json');
  });
});
