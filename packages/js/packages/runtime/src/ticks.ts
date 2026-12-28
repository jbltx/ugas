/**
 * The physics ticks of successive `advance(seconds)` calls at `rate` ticks per second. Each call
 * runs the ticks its time reaches, rounded, and carries the fraction to the next call, so the same
 * total time gives the same ticks however it is split: 100 advances of 0.01 s run 60 ticks at 60 Hz,
 * as one advance of 1 s does, and an advance shorter than a tick is not lost. The headless host and
 * the browser viewer both count their fixed steps with it, so the same advances run the same ticks
 * in both. reset() drops the carry, as a world load must: the same time from the same save then
 * gives the same ticks.
 */
export interface TickCounter {
  (seconds: number): number;
  reset(): void;
}

export function makeTickCounter(rate = 60): TickCounter {
  let carry = 0;
  const ticks = (seconds: number) => {
    if (!(seconds > 0)) return 0; // nothing to run, and nothing carried
    const exact = seconds * rate + carry;
    // A tolerance well below one tick absorbs the float error of a sum of short advances.
    const n = Math.max(0, Math.round(exact + 1e-9));
    carry = exact - n;
    return n;
  };
  return Object.assign(ticks, { reset: () => { carry = 0; } });
}
