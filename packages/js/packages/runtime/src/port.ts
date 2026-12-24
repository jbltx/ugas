import type { ActiveCueSnapshot, CueSnapshot, Quat, Snapshot, Vec3 } from './snapshot.ts';

/** The only surface a host (viewer, headless) receives. Suits React's useSyncExternalStore. */
export interface ViewerPort {
  /** Same object until the next change. */
  getSnapshot(): Snapshot;
  /** Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Advance runtime time by dt seconds (one tick). */
  advance(dt: number): void;
  /** Seam 1: report an instance's pose (§17.1). */
  setAnchorPose(id: string, position: Vec3, rotation?: Quat): void;
  /**
   * Seam 2: raw input value, e.g. setRawInput('Key.W', 1), or a vector Device Input in one call,
   * setRawInput('Gamepad.LeftStick', [x, y]) (§11.10 "Vector inputs"); `player`: the local player it feeds (§11.9), 0 by default.
   */
  setRawInput(input: string, value: number | readonly number[], player?: number): void;
  /** The cues triggered since the last call, in processing order, a world load's earlier ones kept; presentation only (§12). */
  drainCues(): CueSnapshot[];
  /** The looping cues that are on, each an `Add` at the current time with its count (§12.4 `GetActiveCues`); instances in placement order, each instance's cues in the order their first instances became active. */
  activeCues(): ActiveCueSnapshot[];
  /** The world save as plain JSON (§14.6); input is not saved. */
  save(): unknown;
  /**
   * Loads a save in place (§14.6), after advancing it by `options.elapsed` seconds of offline time
   * when given (§14.5). A held input stays off until released (§11.9). Throws and changes nothing when refused.
   */
  load(data: unknown, options?: { elapsed: number }): void;
  /**
   * Called once each time a world load completes (§14.6), after the subscribers of `subscribe`; never
   * for a refused load. The instances are new controllers: a host that holds a world's controllers
   * takes them again, and a host that shows looping cues drains the cues, then reads `activeCues()`.
   * Returns an unsubscribe function.
   */
  subscribeLoad(listener: () => void): () => void;
  /** Destroys an instance now (§4.3): it leaves the snapshot. Throws on an unknown id. */
  destroy(id: string): void;
  /** Unloads the scene (§18.3): its placements' instances not detached are destroyed in creation order, then the regions go; the snapshot lists only the instances that stayed. */
  unload(): void;
}
