import type { PlaytestHost } from './playtest.ts';
import type { World } from './world.ts';

/**
 * Physics-free host: no gravity, no collisions. Positions follow the move intent directly.
 * advance(seconds) runs ceil(seconds / step) equal sub-steps, so long and short advances agree.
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
    },
    destroy(id) {
      world.destroy(id);
    },
    unload() {
      world.unload();
    },
    advance(seconds) {
      if (!(seconds >= 0)) throw new Error(`advance: seconds must be a non-negative number, got ${seconds}`);
      if (seconds === 0) return;
      const n = Math.max(1, Math.ceil(seconds / step - 1e-9));
      const dt = seconds / n;
      for (let i = 0; i < n; i++) {
        world.advance(dt);
        for (const inst of world.getSnapshot().instances) {
          if (!inst.position || !inst.intent) continue;
          const [px, py, pz] = inst.position;
          const [vx, vy, vz] = inst.intent.velocity;
          world.setAnchorPose(inst.id, [px + vx * dt, py + vy * dt, pz + vz * dt]);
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
