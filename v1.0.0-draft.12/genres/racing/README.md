# UGAS Genre Pack: Racing

> Forza-style driving: vehicle performance attributes, track surfaces, tuning parts,
> driver abilities, and a traction pipeline that aggregates grip from every source.

This pack is the copy-and-extend companion to the **Racing case study** in the core spec
(Section 16.2). It ships the matching Attributes, Tags, Abilities, and Effects as
schema-conformant entities, plus a vehicle configuration and a small test track.

## What's in this pack

| File | Purpose |
|------|---------|
| `spec.adoc` | Additional Racing specification — extends, never replaces, the core spec |
| `entities/attribute_set.yaml` | `VehiclePerformanceSet`: drivetrain, aero, tires, boost resource, telemetry |
| `entities/tag_registry.yaml` | Racing tags: surfaces, vehicle classes/states, ability types, race phases |
| `entities/effect_tuning_sport.yaml` | Infinite tuning upgrade: drivetrain + `+10%` grip (`Upgrades` channel) |
| `entities/effect_biome_mud.yaml` | Mud surface, region-applied: `-60%` grip (`Surface` channel) and lower top speed; grants `Surface.Mud` |
| `entities/effect_biome_asphalt.yaml` | Asphalt surface, region-applied: the baseline, no modifier; grants `Surface.Asphalt` |
| `entities/effect_nitro_boost.yaml` | Timed nitro burst applied by `GA_NitroBoost` |
| `entities/effect_drift_charge.yaml` | Infinite + periodic boost refill (`+10` every 0.5), removed by `GA_Drift` on release |
| `entities/effect_spun_out.yaml` | `GE_SpunOut`: 2 s `Vehicle.State.SpunOut`, applied by the physics simulation |
| `entities/effect_race_phase.yaml` | `GE_RacePhase_*` / `GE_RaceStatus_FinalLap`: `Infinite` effects granting the `Race.*` tags |
| `entities/effect_traction_update.yaml` | Instant `ExecutionCalculation` recomputing `AvailableTraction` |
| `entities/effect_nitro_cost.yaml` | Instant `-25 Boost`, the cost of `GA_NitroBoost` |
| `entities/effect_nitro_cooldown.yaml` | 3 s cooldown on `GA_NitroBoost` |
| `entities/ability_nitro_boost.yaml` | `GA_NitroBoost`: spend boost for a burst of performance |
| `entities/ability_drift.yaml` | `GA_Drift`: hold to slide and charge boost; ends on `Drift` release or spin-out and removes the charge effect |
| `entities/gameplay_controller.yaml` | Vehicle configuration: a tuned Sport car (grip 1.10 on asphalt, 0.44 in mud) |
| `entities/scene_test_track.yaml` | Test track: the car plus an asphalt region and a mud region that apply the biome effects |
| `entities/input_actions.yaml`, `input_action_set_racing.yaml`, `input_mapping_racing_gamepad.yaml`, `input_modifiers.yaml` | Driving inputs, the `RacingOnTrack` set, gamepad bindings and dead-zone / steering modifiers |

## How to use

1. Read `spec.adoc` for the genre-specific design (especially the traction pipeline).
2. Copy the entity files in `entities/` into your project and adapt them.
3. They validate against the core `schemas/*.yaml`, so AI agents (e.g. the
   `ugas-schema-author` skill) can load and extend them directly.
4. Implement the engine seams listed below.
5. Run `python scripts/validate_schema_examples.py` after changes.

## Engine seams

Summarised from the "Engine seams" section of `spec.adoc` (core spec §15.5):

- **Execution calculation** `ExecCalc_VehicleTraction`: writes `AvailableTraction` from grip, downforce, tire temperature and speed.
- **Physics-owned state**: the simulation writes `CurrentSpeed`, `EngineRPM` and `TireTemperature`, applies `GE_Traction_Update` each step, applies `GE_SpunOut` on a spin, and changes the tire model while `Vehicle.State.Drifting` is held.
- **Regions**: the track's regions apply and remove `GE_Biome_Asphalt` / `GE_Biome_Mud` as the car moves.
- **Race director**: applies and removes the `GE_RacePhase_*` effects.

## Published spec

<!-- Link to the built HTML once published, e.g. v<version>/genres/racing/index.html -->
