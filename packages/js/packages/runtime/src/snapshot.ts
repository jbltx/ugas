import type { RefusedBinding } from './input.ts';
import type { DataErrorCode } from './errors.ts';
export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];

export interface InstanceSnapshot {
  readonly id: string;
  readonly controller: string;
  /** The instance's `team` (§17.2): its placement's, else its configuration's; null with none. */
  readonly team: string | null;
  /** Last pose the host reported through setAnchorPose, else the placement Position; null if neither. */
  readonly position: Vec3 | null;
  readonly rotation: Quat;
  /** Explicit tags currently held (§7.2), sorted, each once. */
  readonly tags: readonly string[];
  /** Clamped Current Values (§5.3), in registration order. */
  readonly attributes: Readonly<Record<string, number>>;
  /** Base Values (§5.2). */
  readonly base: Readonly<Record<string, number>>;
  /** Names of the active effect instances, in the order they became active (generated ones in <angle brackets>). */
  readonly effects: readonly string[];
  /** Names of the regions the instance is inside (§17.4), in scene order. */
  readonly regions: readonly string[];
  readonly controlled: boolean;
  /** Movement the runtime asks the host to apply (built-in mover). Null for uncontrolled instances. */
  readonly intent: { readonly velocity: Vec3 } | null;
  /** Granted abilities (§4.5), in grant order. */
  readonly abilities: readonly AbilitySnapshot[];
  /** Grants the runtime refused (§4.3), in configuration order; the instance exists without them. */
  readonly refusedAbilities: readonly RefusedAbilitySnapshot[];
}

export interface RefusedAbilitySnapshot {
  readonly ability: string;
  /** `not-implemented`: this runtime lacks a feature; `data-refused`: a rule of the specification refuses it. */
  readonly code: DataErrorCode;
  readonly reason: string;
}

export interface AbilitySnapshot {
  readonly ability: string;
  readonly level: number;
  /** The Action that activates it (§11.2), when the grant names one. */
  readonly inputId?: string;
  /** Whether an attempt of the grant is running. */
  readonly active: boolean;
}

export interface RegionSnapshot {
  readonly name: string;
  readonly shape: 'Sphere' | 'Box' | 'Capsule';
  readonly origin: Vec3;
  readonly radius?: number;
  readonly halfExtents?: Vec3;
  readonly orientation?: Quat;
  readonly p0?: Vec3;
  readonly p1?: Vec3;
  readonly effects: readonly string[];
  readonly tags: readonly string[];
}

export interface SpawnPointSnapshot {
  readonly name: string;
  readonly position: Vec3;
  readonly rotation: Quat;
  readonly tags: readonly string[];
}

/**
 * A Gameplay Cue notification (§12.4), plain data for a host to present. Never read by gameplay.
 * `Execute` is a burst cue; `Add`/`Remove` start and stop the looping cue `(instance, tag)`.
 */

export interface CueSnapshot {
  /** The cue tag, `GameplayCue.*`. */
  readonly tag: string;
  readonly type: 'Execute' | 'Add' | 'Remove';
  /** The instance the cue is on (the effect's target). */
  readonly instance: string;
  /**
   * The instigator of the effect instance that caused it (for `Remove`, the instance whose end took
   * the count to 0); null when it has none (a region's application) or no longer exists (§12.4).
   */
  readonly source: string | null;
  /** The effect that triggered it. */
  readonly effect: string;
  /** The `level` of that effect instance (§9.9). */
  readonly level: number;
  /** Gameplay time, in seconds since load. */
  readonly at: number;
}

/** One local player's input view (§11.9). */
export interface PlayerSnapshot {
  /** Its `playerIndex`. */
  readonly index: number;
  /** The instance it controls, or null. */
  readonly instance: string | null;
  /** Its resolved action values, e.g. { Move: [1, 0] }. */
  readonly actions: Readonly<Record<string, number | readonly number[]>>;
  /** Names of its controlled instance's active Action Sets, in declaration order. */
  readonly actionSets: readonly string[];
}

export interface Snapshot {
  readonly tick: number;
  /** Seconds advanced since load. */
  readonly time: number;
  readonly scene: string;
  readonly instances: readonly InstanceSnapshot[];
  readonly regions: readonly RegionSnapshot[];
  readonly spawnPoints: readonly SpawnPointSnapshot[];
  /** Resolved input action values, e.g. { Move: [1, 0] }. */
  readonly actions: Readonly<Record<string, number | readonly number[]>>;
  /** Names of the controlled instance's active Action Sets (§11.3), in declaration order; empty with none controlled. */
  readonly actionSets: readonly string[];
  /** Bindings the runtime left out at world creation, each `{ set, action, input?, code, reason }`; empty with none. */
  readonly refusedBindings: readonly RefusedBinding[];
  /**
   * The cues triggered by the last tick (at tick 0: by the load), in processing order (§12). In a
   * playtest observation: every cue since the previous observation, or since the script started.
   */
  readonly cues: readonly CueSnapshot[];
  /**
   * Each local player (§11.9), by ascending index, player 0 first: present only when a player other
   * than 0 controls an instance. `actions` and `actionSets` above are player 0's.
   */
  readonly players?: readonly PlayerSnapshot[];
}

/** Deep-freezes plain data and returns it. */
export function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) freeze(v);
  }
  return value;
}

/** A looping cue that is on (§12.4 `GetActiveCues`): an `Add` `CueSnapshot` at the current time, plus its count. */
export type ActiveCueSnapshot = CueSnapshot & {
  readonly type: 'Add';
  /** Running instances on `instance` carrying the tag. */
  readonly count: number;
};
