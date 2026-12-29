// The core conformance scenario format of the UGAS spec (conformance/core/README.md, "Scenario format").

import type { SaveRefusalReason } from '../errors.ts';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** A saved stream as a `saved` check writes it (§9.5.1): `state` decimal text, `draws` the raw words drawn. */
export interface SavedStream { state: string; draws: number }

/** One scenario of conformance/core or conformance/engine. */
export interface CoreScenario {
  id: string;
  series: string;
  title: string;
  spec: string[];
  comment?: string;
  /**
   * `curves`: the curves a magnitude may name (§9.4.2). `configurations` and `scene`: engine part
   * "Scenes, regions and movement"; `scene` is a `scene` entity written inline, and its placements
   * are the controllers.
   */
  world?: { attributes?: Json[]; effects: Json[]; owned_tags?: string[]; controllers?: InlineController[]; curves?: Json[];
    configurations?: InlineConfiguration[]; scene?: { [key: string]: Json };
    /**
     * Series D (random draws): the Seed of the controller stream, unsigned 64-bit decimal text
     * (§9.5 rules 3 and 5), of the world's one controller: with `controllers` or a `scene`, each
     * entry or configuration has its own `seed` instead. Required when an effect of the
     * world has `executions`. An inline effect's `executions` entries are `{ "roll": { attribute,
     * min, max, scale } }` (see `rollCalculation` in the driver).
     */
    seed?: string;
    /** The configuration's `abilities` (§4.6): made at creation, in listed order. */
    grants?: GrantEntry[];
    /**
     * The abilities, written with the ability entity's field names (`gameplay_ability`, §8.7):
     * shared by every controller. Without them an inline world activates nothing (README, "Ability activation").
     */
    abilities?: Json[] };
  /** `scene`: a scene entity's `name` in the pack, or a scene written inline. */
  pack?: { name: string; controller?: string; controllers?: Json[]; scene?: string | { [key: string]: Json }; [key: string]: Json | undefined };
  /**
   * An `activate` entry (series E, ability activation) has no `apply`. A `move` entry sets a
   * controller's anchor `to`, an `evaluate: "regions"` entry is one region evaluation, a `destroy`
   * entry destroys a controller.
   */
  timeline: { at: number; apply?: string; activate?: string; id?: string; remove_at?: number; cancel_at?: number;
    comment?: string; source?: string; target?: string; controller?: string;
    move?: string; to?: [number, number, number]; evaluate?: 'regions';
    /**
     * The title destroys this controller now (§4.3), from outside any operation. Its id may still be
     * named afterwards: checks read its final state, and an `apply` or `activate` naming it is rejected.
     */
    destroy?: string;
    /** With `activate`: the attempt's `PredictionKey.Seed` (§13.8.1), Sub 0. Absent: no `PredictionKey`. */
    seed?: string;
    /** With `apply`: the application's `level` (§9.9), 1 when absent. */
    level?: number;
    /**
     * With `apply` of an effect that declares `area`: the `EffectContext.WorldOrigin` the
     * application supplies (§9.9, §17.3 rule 3). Absent: none is supplied.
     */
    origin?: [number, number, number];
    /**
     * The title unloads the scene of this `name` now (§18.3), from outside any operation. The ids of
     * the instances it destroyed may still be named: checks read their final state, and an `apply`
     * or `activate` naming one is rejected.
     */
    unload?: string;
    /**
     * A save of the controller as a §14 snapshot of this name, or a restore of the snapshot of this
     * name, at the end of the instant (series S). In a scene scenario a world save (§14.6); with
     * several controllers and no scene, with `controller`, a snapshot of that controller alone.
     */
    save?: string; restore?: string;
    /**
     * A `GCSnapshot` written in the scenario, loaded into the controller at the end of the instant
     * (§14.4): accepted, or refused with a reason of §14.4.1 and nothing changed. Needs `id`
     * (series S).
     */
    load?: Json;
    /** With `load` of a world save: the expected time the host gives the world load (§14.6 rule 10). */
    expected_time?: number;
    /**
     * A grant by title code (`GrantAbility`, §4.5) of this ability, at `level` (1 when absent) and
     * bound to `input`; `ungrant_at` removes it with `RemoveAbility` on the handle it returned.
     */
    grant?: string; input?: string; ungrant_at?: number;
    /** With `activate` or `ungrant`: one grant of the ability, named without a handle number. */
    handle?: GrantRef;
    /**
     * The Input Action that triggers on the controller (§11.9 rule 4): each grant bound to it is
     * attempted in grant order, with no device and no buffer.
     */
    trigger?: string;
    /** `RemoveAbility` (§4.5) on the grant of this ability that `handle` names. */
    ungrant?: string;
    /**
     * An offline advance (§14.5) of a document: a save's name, an earlier advance's `as`, or a
     * `GCSnapshot` written in the scenario. `by` is the elapsed tick time, `as` names the result,
     * `timestamp` is the clock reading written as `captureTimestamp`. Nothing in the controller changes.
     */
    advance?: string | Json; by?: number; as?: string; timestamp?: number }[];
  duration: number;
  expect: CoreExpectation[];
}

/** One `abilities` (configuration, §4.6) or `grantedAbilities` (effect, §9.8) entry. */
export interface GrantEntry { abilityClass: string; level?: number; inputId?: string }

/**
 * One grant an `activate` entry names: held by the instance an `apply` entry created (its
 * `entry`-th grant of the ability, from 0), made by a `grant` entry, or the `position`-th grant
 * of the ability in grant order (§8.1).
 */
export type GrantRef = { held_by: string; entry?: number } | { grant: string } | { position: number };

/**
 * One grant as a `grants` check lists it: `held_by` is the id of the application whose instance
 * holds it, null for an instance no timeline entry applied, absent for a grant no instance holds.
 */
export interface ObservedGrant { ability: string; level: number; input?: string; held_by?: string | null }

/** One cue notification as a `cues` check lists it: `effect` is the `EffectName` of what caused it. */
export interface ObservedCue { at: number; cue: string; type: 'Execute' | 'Add' | 'Remove'; effect: string }

/** One entry of `GetActiveCues` as an `active_cues` check lists it. */
export interface ActiveCueEntry { cue: string; effect: string; level: number }

/** A controller of an inline world with several controllers (engine part "Several controllers"). */
export interface InlineController { id: string; seed?: string; attributes: Json[]; owned_tags?: string[] }

/** A controller configuration of an inline scene world, in the format's own keys. */
export interface InlineConfiguration { name: string; seed?: string; attributes: Json[]; owned_tags?: string[]; startup_effects?: string[]; team?: string }

/** `controller` names the observed controller when the world has several. */
export type CoreExpectation =
  | { check: 'state'; controller?: string; at?: number; after?: string; before?: string;
      current?: Record<string, number>; base?: Record<string, number>;
      tags?: Record<string, number>; all_tags?: Record<string, number>;
      /** Tags held whatever their count: each one's AllTagCounts entry is at least 1 (§7.2, §7.3). */
      has_tags?: string[] }
  /** `report: true` in place of `count`: the count is observed and asserted by nothing here (the advance pass). */
  | { check: 'executions'; controller?: string; effect: string; count?: number; until?: number; report?: true }
  /**
   * An `apply` entry of an effect with `area` is an area application (§17.3): `made` with its
   * `targets` in order and what each target's application did, or `rejected` when it failed.
   */
  | { check: 'application'; id: string; outcome: Outcome | 'made'; targets?: AreaTargetOutcome[] }
  | { check: 'events'; controller?: string; effect: string; sequence: { event: string; at: number }[] }
  /** The controller's cue notifications in the order sent (§12.4), or only those of the tag `cue`. */
  | { check: 'cues'; controller?: string; cue?: string; sequence: (Omit<ObservedCue, 'effect'> & { effect?: string })[] }
  /** What `GetActiveCues` (§12.4) returns at one moment. */
  | { check: 'active_cues'; controller?: string; at?: number; after?: string; before?: string; cues: (Pick<ActiveCueEntry, 'cue'> & Partial<ActiveCueEntry>)[] }
  /** `level`: the level of the grant whose cost is checked (§9.9), an integer of at least 1; default 1. */
  | { check: 'affordable'; controller?: string; at: number; cost: string; level?: number; affordable: boolean }
  | { check: 'activation'; id: string; outcome: ActivationOutcome }
  | { check: 'active'; controller?: string; at: number; ability: string; active: boolean }
  /** Whether the scene was loaded; the corpus only asserts `false`, a refused scene (§18.2). */
  | { check: 'scene'; loaded: boolean }
  /**
   * The snapshot a `save` entry wrote (§14.2, §14.3; series S): `base` compares its Base
   * Values, `effects` its whole `activeEffects` list, record by record (`queueIndex` written flat).
   */
  | { check: 'saved'; save: string; base?: Record<string, number>; effects?: { [key: string]: Json }[];
      /** The document's `grantedAbilities`, compared without `handle`. */
      grants?: { [key: string]: Json }[];
      /** What an advance changes (§14.5): any `currentValue` copy present, `activationOrder` on every running record (`false`: none), the `captureTimestamp` (null: none), the last handles written. */
      copies?: boolean; activation_order?: boolean; capture_timestamp?: number | null;
      /** The `lastEffectHandle` / `lastGrantHandle` written, as numbers; null: absent; a key left out asserts nothing. */
      last_handles?: { effect?: number | null; grant?: number | null };
      /**
       * The snapshot's `stream`, the controller stream (§14.3.6): `state` and `draws`, compared
       * exactly. A record of `effects` may hold `stream` in the same shape, or null (it has none);
       * left out, either asserts nothing.
       */
      stream?: SavedStream;
      /** The document is observed and checked as any saved document; it asserts no key (the advance pass). */
      report?: true;
      /**
       * A world save (README, "World saves"): with `controller`, the snapshot of that instance in it,
       * read with the keys above and `regions`; without, the world's `time`, `instances`, `order`,
       * `copies` and `capture_timestamp`. With several controllers and no scene a `saved` check names
       * no controller: its document is the snapshot its `save` took.
       */
      controller?: string; time?: number;
      instances?: { id: string; position?: [number, number, number] | null; controller?: string; team?: string }[];
      order?: { controller: string; effect: string }[];
      /** Each `regions` membership, its handles read as positions in `activeEffects`. */
      regions?: { region: string; appliedEffects: number[] }[] }
  /** Every grant of the controller in grant order (§8.1), at one moment. */
  | { check: 'grants'; controller?: string; at?: number; after?: string; before?: string; grants: ObservedGrant[] }
  /** What an `ungrant` entry's `RemoveAbility` call returned (§4.5, §9.8 rule 5). */
  | { check: 'ungrant'; id: string; removed: boolean }
  /** What a `load` entry did (§14.4, §14.4.1; series S): `reason` when refused. */
  | { check: 'load'; id: string; outcome: LoadOutcome; reason?: LoadRefusalReason }
  /** What an `advance` entry did (§14.5): `reason` when the document check refused it. */
  | { check: 'advance'; as: string; outcome: AdvanceOutcome; reason?: LoadRefusalReason; issues_grant_handles?: boolean }
  /** The `MissedExecutions` list an advance returned, in order. */
  /** `report: true` in place of `list`: each entry needs only its `effect` and a positive `count` (the advance pass). */
  | { check: 'missed'; as: string; list?: MissedEntry[]; report?: true; expirations?: MissedExpirationEntry[] };

export type AdvanceOutcome = 'advanced' | 'refused';

/**
 * One `MissedExecutions` entry as a `missed` check lists it: `apply` is the id of the applying entry,
 * null for none. `owner`: in a scene scenario, the id of the controller that holds the instance.
 */
export interface MissedEntry { owner?: string; effect: string; apply: string | null; first_at: number; period: number; count: number; on_application: boolean }

/** One `MissedExpiration` entry as a `missed` check lists it (§14.5): `at` is tick time after the capture. */
export interface MissedExpirationEntry { owner?: string; effect: string; apply: string | null; at: number; effects: string[] }

export type LoadOutcome = 'loaded' | 'refused';

/** The reasons of §14.4.1. */
export type LoadRefusalReason = SaveRefusalReason;

export type ActivationOutcome = 'activated' | 'rejected';

export type Outcome = 'applied' | 'merged' | 'queued' | 'refreshed' | 'rejected';

/** One target of an area application as an `application` check lists it (§17.3 rules 5 and 7). */
export interface AreaTargetOutcome { controller: string; outcome: Outcome }

/** One observation per `expect` entry, carrying the asserted keys (the spec's `--results` shape). */
export interface CoreObservation {
  current?: Record<string, number>;
  base?: Record<string, number>;
  tags?: Record<string, number>;
  all_tags?: Record<string, number>;
  count?: number;
  outcome?: Outcome | 'made' | ActivationOutcome | LoadOutcome | AdvanceOutcome;
  /** `application` of an area application that was made: its targets in order. */
  targets?: AreaTargetOutcome[];
  /** `advance`: whether the advanced document's `lastGrantHandle` is above its source's. */
  issues_grant_handles?: boolean;
  /** `missed`: the list an advance returned. */
  list?: MissedEntry[];
  /** `missed`: the expirations an advance listed, when the check asks for them. */
  expirations?: MissedExpirationEntry[];
  /** `load`: the §14.4.1 reason of a refusal. */
  reason?: LoadRefusalReason;
  active?: boolean;
  /** `ungrant`: what `RemoveAbility` returned. */
  removed?: boolean;
  /** `events`: `{event, at}`; `cues`: the notifications. */
  sequence?: ({ event: string; at: number } | ObservedCue)[];
  /** `active_cues`: what `GetActiveCues` returned. */
  cues?: ActiveCueEntry[];
  affordable?: boolean;
  loaded?: boolean;
  /** `grants`: every grant in grant order. */
  grants?: ObservedGrant[];
  /** `saved`: the `GCSnapshot` the save wrote, as JSON. */
  document?: Json;
}

/** What the driver returns for a scenario that uses a part it does not run. */
export const UNSUPPORTED = Symbol('unsupported');

/**
 * Thrown by the driver for a scenario that names something absent from the data
 * (`scenario-missing`) or is inconsistent in itself (`scenario-invalid`).
 */
export class ScenarioError extends Error {
  readonly code: 'scenario-missing' | 'scenario-invalid';
  constructor(code: 'scenario-missing' | 'scenario-invalid', message: string) {
    super(message);
    this.code = code;
  }
}
