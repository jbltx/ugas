// A runtime never writes a save its own load refuses (§14.2, §14.3.3): an application whose period the
// time resolution at its instant does not exceed fails (§9.1 test 6), and a capture of a periodic instance
// the clock has outgrown is refused.
import { describe, expect, test } from 'vitest';
import { errorCode } from '../src/errors.ts';
import { GameplayController } from '../src/gc/controller.ts';
import { captureController, restoreController, timeResolution, type GCSnapshot } from '../src/persistence.ts';

const code = (fn: () => unknown): string | undefined => { try { fn(); } catch (e) { return errorCode(e) ?? String(e); } return 'accepted'; };
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const tick = (period: number, durationPolicy = 'Infinite', duration?: number) => ({
  name: 'Tick', durationPolicy, ...(duration !== undefined && { duration }), period: { period },
  modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: -1 }],
});
const make = (period: number, durationPolicy?: string, duration?: number) =>
  new GameplayController({ effects: [tick(period, durationPolicy, duration)], attributes: [{ name: 'Health', baseValue: 100 }] });
const sets = [{ name: 'S', attributes: ['Health'] }];
const capture = (gc: GameplayController) => copy(captureController(gc, { ownerActorId: 'me', attributeSets: sets })) as GCSnapshot;
const restore = (gc: GameplayController, s: GCSnapshot) => restoreController(gc, s, { ownerActorId: 'me', attributeSets: sets });

describe('apply, capture and restore at the edge of the clock window', () => {
  test('a period the time resolution does not exceed is refused at application, and the save round-trips', () => {
    const gc = make(1e-12);
    expect(timeResolution(0)).toBeGreaterThanOrEqual(1e-12);
    expect(gc.wouldAccept('Tick')).toBe(false);
    expect(gc.applyEffect('Tick').outcome).toBe('rejected');
    gc.advance(1);
    expect(gc.baseValue('Health')).toBe(100);
    const s = capture(gc);
    expect(s.activeEffects).toEqual([]);
    expect(code(() => restore(make(1e-12), s))).toBe('accepted');
  });

  test('a period just above the resolution is applied, captured and restored', () => {
    const P = 4 * timeResolution(0);
    const gc = make(P, 'HasDuration', 10 * P);
    expect(gc.applyEffect('Tick').outcome).toBe('applied');
    gc.advance(5.5 * P);
    const s = capture(gc);
    expect(s.activeEffects[0]!.periodicState!.executionCount).toBe(5);
    const fresh = make(P, 'HasDuration', 10 * P);
    expect(code(() => restore(fresh, s))).toBe('accepted');
    expect(fresh.baseValue('Health')).toBe(95);
    fresh.advance(1);
    expect(fresh.baseValue('Health')).toBe(90);
  });

  test('a capture of an instance the clock has outgrown is refused and changes nothing', () => {
    const gc = make(1);
    gc.advance(1e12 - 10);
    expect(timeResolution(gc.time)).toBeLessThan(1);
    expect(gc.applyEffect('Tick').outcome).toBe('applied');
    gc.advance(5);
    const inside = capture(gc);
    expect(code(() => restore(make(1), inside))).toBe('accepted');
    gc.advance(15);
    expect(timeResolution(gc.time)).toBeGreaterThanOrEqual(1);
    const before = gc.baseValue('Health');
    expect(code(() => captureController(gc, { ownerActorId: 'me', attributeSets: sets }))).toBe('capture-outside-window');
    expect(gc.baseValue('Health')).toBe(before);
    // An application at that clock is refused too.
    expect(gc.applyEffect('Tick').outcome).toBe('rejected');
  });
});
