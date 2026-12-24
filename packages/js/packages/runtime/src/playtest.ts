import type { CueSnapshot, Snapshot } from './snapshot.ts';

/**
 * A `set` step feeds local player `player` (§11.9), 0 when absent. A value of 2 or 3 numbers sets a
 * vector Device Input in one call (§11.10 "Vector inputs").
 */
export type PlaytestStep = { set: Record<string, number | number[]>; player?: number } | { advance: number } | { observe: string } | { save: string } | { load: string; elapsed?: number } | { destroy: string } | { unload: true };
export interface PlaytestScript {
  steps: PlaytestStep[];
}
export interface PlaytestHost {
  set(input: string, value: number | readonly number[], player?: number): void;
  advance(seconds: number): void | Promise<void>;
  snapshot(): Snapshot;
  /** The cues since the last call, if the host has them (§12); an observation then lists the cues since the previous one. */
  drainCues?(): CueSnapshot[];
  /** The state as plain JSON (§14), for a `save` step. */
  save?(): unknown;
  /**
   * Replaces the state with a save, for a `load` step. `options.elapsed`: tick time (seconds) that
   * passed offline since the save, advanced before the load (§14.5).
   */
  load?(data: unknown, options?: { elapsed: number }): void;
  /** Destroys an instance (§4.3), for a `destroy` step. */
  destroy?(instanceId: string): void;
  /** Unloads the scene (§18.3), for an `unload` step. */
  unload?(): void;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Checks the shape of a playtest script. Throws an Error naming the bad step. */
export function parseScript(json: unknown): PlaytestScript {
  if (!isObject(json) || !Array.isArray(json.steps)) throw new Error('Playtest script must be an object with a "steps" array');
  const labels = new Set<string>();
  const saves = new Set<string>();
  const steps = json.steps.map((step: unknown, i: number): PlaytestStep => {
    const at = `steps[${i}]`;
    const keys = isObject(step) ? Object.keys(step) : [];
    const setWithPlayer = keys.length === 2 && keys.includes('set') && keys.includes('player');
    const loadWithElapsed = keys.length === 2 && keys.includes('load') && keys.includes('elapsed');
    if (!isObject(step) || (keys.length !== 1 && !setWithPlayer && !loadWithElapsed)) {
      throw new Error(`${at}: must be an object with exactly one of "set", "advance", "observe", "save", "load", "destroy", "unload" (a "set" may add "player", a "load" "elapsed")`);
    }
    if ('set' in step) {
      if (!isObject(step.set)) throw new Error(`${at}.set: must be an object of input name -> number or vector`);
      const set: Record<string, number | number[]> = {};
      for (const [k, v] of Object.entries(step.set)) {
        const finite = (c: unknown) => typeof c === 'number' && Number.isFinite(c);
        if (finite(v)) set[k] = v as number;
        else if (Array.isArray(v) && (v.length === 2 || v.length === 3) && v.every(finite)) set[k] = [...(v as number[])];
        else throw new Error(`${at}.set["${k}"]: must be a finite number or an array of 2 or 3 finite numbers`);
      }
      if (!('player' in step)) return { set };
      const player = step.player;
      if (typeof player !== 'number' || !Number.isInteger(player) || player < 0) throw new Error(`${at}.player: must be an integer from 0`);
      return { set, player };
    }
    if ('advance' in step) {
      const s = step.advance;
      if (typeof s !== 'number' || !Number.isFinite(s) || s < 0) throw new Error(`${at}.advance: must be a non-negative number of seconds`);
      return { advance: s };
    }
    if ('observe' in step) {
      const label = step.observe;
      if (typeof label !== 'string' || label === '') throw new Error(`${at}.observe: must be a non-empty string`);
      if (labels.has(label)) throw new Error(`${at}.observe: duplicate label "${label}"`);
      labels.add(label);
      return { observe: label };
    }
    if ('save' in step || 'load' in step) {
      const kind = 'save' in step ? 'save' : 'load';
      const label = step[kind];
      if (typeof label !== 'string' || label === '') throw new Error(`${at}.${kind}: must be a non-empty string`);
      if (kind === 'save') saves.add(label);
      else if (!saves.has(label)) throw new Error(`${at}.load: no earlier save step labelled "${label}"`);
      if (kind === 'save') return { save: label };
      if (!('elapsed' in step)) return { load: label };
      const elapsed = step.elapsed;
      if (typeof elapsed !== 'number' || !Number.isFinite(elapsed) || elapsed < 0) throw new Error(`${at}.elapsed: must be a non-negative number of seconds`);
      return { load: label, elapsed };
    }
    if ('destroy' in step) {
      const id = step.destroy;
      if (typeof id !== 'string' || id === '') throw new Error(`${at}.destroy: must be a non-empty instance id`);
      return { destroy: id };
    }
    if ('unload' in step) {
      if (step.unload !== true) throw new Error(`${at}.unload: must be true`);
      return { unload: true };
    }
    throw new Error(`${at}: unknown step "${Object.keys(step)[0]}"`);
  });
  return { steps };
}

/**
 * Runs the steps in order and returns label -> snapshot. A `save` step keeps the host's save in
 * memory under its label, as the JSON text would give it back; a `load` step loads the latest save
 * of its label (a later save of a label replaces it), advanced by its `elapsed` first when it has one
 * (§14.5). A `destroy` step destroys an instance now (§4.3); an `unload` step unloads the scene
 * (§18.3).
 */
export async function runScript(script: PlaytestScript, host: PlaytestHost): Promise<Record<string, Snapshot>> {
  const out: Record<string, Snapshot> = {};
  host.drainCues?.();
  const saves = new Map<string, unknown>();
  for (const step of script.steps) {
    if ('save' in step) {
      if (!host.save) throw new Error('This host cannot save');
      saves.set(step.save, JSON.parse(JSON.stringify(host.save())));
    } else if ('load' in step) {
      if (!host.load) throw new Error('This host cannot load');
      if (!saves.has(step.load)) throw new Error(`No save labelled "${step.load}"`);
      if (step.elapsed === undefined) host.load(saves.get(step.load));
      else host.load(saves.get(step.load), { elapsed: step.elapsed });
    } else if ('destroy' in step) {
      if (!host.destroy) throw new Error('This host cannot destroy');
      host.destroy(step.destroy);
    } else if ('unload' in step) {
      if (!host.unload) throw new Error('This host cannot unload');
      host.unload();
    } else if ('set' in step) {
      for (const [k, v] of Object.entries(step.set)) {
        if (step.player === undefined) host.set(k, v);
        else host.set(k, v, step.player);
      }
    } else if ('advance' in step) {
      await host.advance(step.advance);
    } else {
      if (step.observe in out) throw new Error(`Duplicate observe label "${step.observe}"`);
      const snap = host.snapshot();
      out[step.observe] = host.drainCues ? { ...snap, cues: host.drainCues() } : snap;
    }
  }
  return out;
}
