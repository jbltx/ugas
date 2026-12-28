import type { PlaytestHost } from './playtest.ts';
import { makeTickCounter } from './ticks.ts';
import type { World } from './world.ts';

/**
 * Physics-free host: no gravity, no collisions. Positions follow the move intent directly.
 * advance(seconds) runs fixed ticks of `step` (1/60 s by default), counted as the browser viewer
 * counts them (makeTickCounter): the ticks the time reaches, rounded, with the fraction carried to the
 * next advance. The same advances give the same ticks in both hosts, and the same total time the same
 * ticks however it is split: 100 advances of 0.01 s run 60 ticks. A successful load drops the carry.
 * load(data) loads a save into the world in place: the inputs the host holds and its binding remaps
 * are the host's, not part of a save, and stay; a held input stays off until released. Cues sent
 * before the load and not drained yet are kept by the world for the next drain, ahead of later ones;
 * the load itself emits none. load(data, { elapsed })
 * advances the save by `elapsed` seconds first (§14.5, `advanceWorldSave`): the executions missed
 * in the gap are discarded.
 */
export function createHeadlessHost(initial: World, options?: { step?: number }): PlaytestHost & Required<Pick<PlaytestHost, 'save' | 'load' | 'destroy' | 'unload'>> & { readonly world: World } {
  const step = options?.step ?? 1 / 60;
  if (!(step > 0)) throw new Error(`createHeadlessHost: step must be positive, got ${step}`);
  const world = initial;
  // The default counts at exactly 60 Hz, as the viewer does (1 / (1 / 60) is 60 in doubles too).
  const ticks = makeTickCounter(1 / step);
  return {
    get world() {
      return world;
    },
    set(input, value, player) {
      world.setRawInput(input, value, player);
    },
    save() {
      return world.save();
    },
    load(data, options) {
      // Loaded in place: the world refuses a load made too early, advances offline time first
      // (§14.4, §14.5), and keeps its remaps, raw input and undrained cues (an input held across the
      // load stays off until released, §11.9). The host holds no controller to take again.
      world.load(data, options);
      // Only a load that went through drops the carry; a refused one leaves the world, and the time.
      ticks.reset();
    },
    destroy(id) {
      world.destroy(id);
    },
    unload() {
      world.unload();
    },
    advance(seconds) {
      if (!(seconds >= 0)) throw new Error(`advance: seconds must be a non-negative number, got ${seconds}`);
      const n = ticks(seconds);
      for (let i = 0; i < n; i++) {
        world.advance(step);
        for (const inst of world.getSnapshot().instances) {
          if (!inst.position || !inst.intent) continue;
          const [px, py, pz] = inst.position;
          const [vx, vy, vz] = inst.intent.velocity;
          world.setAnchorPose(inst.id, [px + vx * step, py + vy * step, pz + vz * step]);
        }
      }
    },
    snapshot() {
      return world.getSnapshot();
    },
    drainCues() {
      return world.drainCues();
    },
  };
}
