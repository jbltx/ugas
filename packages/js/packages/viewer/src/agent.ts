import { parseScript, runScript, type CueSnapshot, type Snapshot } from '@ugas/runtime';

export interface UgasHook {
  snapshot(): Snapshot;
  set(input: string, value: number | readonly number[]): void;
  /**
   * Resolves once the physics ticks of `seconds` at 60 Hz have run, rounded. The fraction left is
   * carried to the next call, so 100 advances of 0.01 s run 60 ticks, as one of 1 s does.
   */
  advance(seconds: number): Promise<void>;
  /** The cues (§12) since the last call, in processing order; a `run` observation lists those since the previous one. */
  drainCues(): CueSnapshot[];
  /** The world save as plain JSON (§14.6), for a `save` step; input is not saved. */
  save(): unknown;
  /**
   * Loads a save in place, for a `load` step, after `options.elapsed` seconds of offline time (§14.5).
   * Each body moves to its loaded pose at rest; the bodies of instances that exist again or no longer
   * exist are created or removed before the next `advance` steps.
   */
  load(data: unknown, options?: { elapsed: number }): void;
  /** Destroys an instance (§4.3), for a `destroy` step; its body goes before the next `advance` steps. */
  destroy(id: string): void;
  /** Unloads the scene (§18.3), for an `unload` step; the bodies, regions and spawn markers go before the next `advance` steps. */
  unload(): void;
  run(script: unknown): Promise<Record<string, Snapshot>>;
}

declare global {
  interface Window {
    ugas?: UgasHook;
    ugasReady?: boolean;
  }
}

export function makeHook(base: Omit<UgasHook, 'run'>): UgasHook {
  return { ...base, run: (script) => runScript(parseScript(script), base) };
}
