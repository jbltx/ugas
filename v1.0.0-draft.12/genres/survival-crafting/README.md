# UGAS Genre Pack: Survival / Crafting

> Survive against a clock of needs: hunger, thirst, stamina, and body temperature that drain over
> time via periodic effects, with threshold-triggered cascading penalties (starvation, dehydration,
> hypothermia) that drain health — plus a gather → craft → build economy and an encumbrance limit.
> The threshold reactions are engine seams; see [Engine seams](#engine-seams).

This pack is a copy-and-extend starting point for survival / crafting games. It is *additive*: it
defines genre-specific Attributes, Tags, Abilities, and Effects on top of the core UGAS spec and
never redefines a core concept. There is no dedicated case study for survival in the core spec, so
the pack is designed from first principles and grounded in the genre's standard mechanics.

## What's in this pack

| File | Purpose |
|------|---------|
| `spec.adoc` | Additional Survival / Crafting specification — extends, never replaces, the core spec |
| `entities/attribute_set.yaml` | `SurvivorVitalsSet`: needs (hunger/thirst/stamina), body-temperature comfort window, survivability, rations, encumbrance/crafting economy |
| `entities/tag_registry.yaml` | Survival tags: survival/activity states, items, resource nodes, biomes |
| `entities/effect_hunger_decay.yaml` | `GE_HungerDecay`: periodic infinite `Hunger` drain |
| `entities/effect_thirst_decay.yaml` | `GE_ThirstDecay`: periodic infinite `Thirst` drain |
| `entities/effect_stamina_regen.yaml` | `GE_StaminaRegen`: periodic infinite `Stamina` regen (`+5` per `1.0`) |
| `entities/effect_thermoregulation.yaml` | `GE_Thermoregulation`: periodic infinite pull of `BodyTemperature` toward `37` |
| `entities/effect_starvation.yaml` | `GE_Starvation`: periodic `Health` drain; grants `Survival.State.Starving` |
| `entities/effect_dehydration.yaml` | `GE_Dehydration`: periodic `Health` drain; grants `Survival.State.Dehydrated` |
| `entities/effect_exposure_cold.yaml` | `GE_Exposure_Cold`: region-applied periodic `BodyTemperature` push down; grants `Survival.State.Cold` |
| `entities/effect_exposure_heat.yaml` | `GE_Exposure_Heat`: region-applied periodic `BodyTemperature` push up; grants `Survival.State.Hot` |
| `entities/effect_hypothermia.yaml` | `GE_Hypothermia`: periodic `Health` drain; grants `Survival.State.Hypothermic` |
| `entities/effect_hypothermia_slow.yaml` | `GE_HypothermiaSlow`: `Cold`-channel `MoveSpeed` cut |
| `entities/effect_overencumbered.yaml` | `GE_Overencumbered`: `Encumbrance`-channel `MoveSpeed` cut; grants the state |
| `entities/effect_exhaustion.yaml` | `GE_Exhaustion`: gating-only `Survival.State.Exhausted` (ends and blocks sprint) |
| `entities/effect_eat_food.yaml` | `GE_EatFood`: instant `+Hunger` |
| `entities/effect_drink_water.yaml` | `GE_DrinkWater`: instant `+Thirst` |
| `entities/effect_gather_resource.yaml` | `GE_GatherResource`: instant `+Materials` and `+CarryWeight` |
| `entities/effect_gathering.yaml` | `GE_Gathering`: gathering activity state, applied and removed by `GA_Gather` |
| `entities/effect_crafting.yaml` | `GE_Crafting`: crafting activity state, applied and removed by `GA_Craft` |
| `entities/effect_sprinting.yaml` | `GE_Sprinting`: infinite `+50%` `MoveSpeed` while sprinting; grants `Survival.State.Sprinting` |
| `entities/effect_sprint_drain.yaml` | `GE_SprintDrain`: periodic infinite `Stamina` drain (`-10` per `1.0`) while sprinting |
| `entities/effect_crafted_tool.yaml` | `GE_CraftedTool`: infinite `+MaxCarryWeight` buff; grants `Item.Type.Tool` |
| `entities/effect_survival_tick.yaml` | `GE_SurvivalTick`: optional periodic `ExecCalc_SurvivalTick` coupling deficits into one `Health` delta |
| `entities/effect_craft_cost.yaml` | `GE_CraftCost`: instant `-20 Materials` and `-20 CarryWeight`, the cost of `GA_Craft` |
| `entities/effect_build_cost.yaml` | `GE_BuildCost`: instant `-10 Materials` and `-10 CarryWeight`, the cost of `GA_Build` |
| `entities/effect_eat_cost.yaml` | `GE_EatCost`: instant `-1 Food`, the cost of `GA_ConsumeFood` |
| `entities/effect_drink_cost.yaml` | `GE_DrinkCost`: instant `-1 Water`, the cost of `GA_Drink` |
| `entities/effect_pickup_food.yaml` | `GE_PickupFood`: instant `+1 Food`, applied by the title's pickup logic |
| `entities/effect_pickup_water.yaml` | `GE_PickupWater`: instant `+1 Water`, applied by the title's pickup logic |
| `entities/ability_gather.yaml` | `GA_Gather`: harvest a node into the inventory |
| `entities/ability_craft.yaml` | `GA_Craft`: spend materials to craft a tool |
| `entities/ability_build.yaml` | `GA_Build`: spend materials to place a structure |
| `entities/ability_consume_food.yaml` | `GA_ConsumeFood`: spend a food ration to restore `Hunger` |
| `entities/ability_drink.yaml` | `GA_Drink`: spend a water ration to restore `Thirst` |
| `entities/ability_sprint.yaml` | `GA_Sprint`: hold to sprint, draining `Stamina`; ends on release or exhaustion |
| `entities/input_actions.yaml` | Survival input actions (Move, Look, Jump, Sprint, Gather, Craft, Build, Eat, Drink) |
| `entities/input_action_set_survival.yaml` | `SurvivalOnFoot` action set, active while alive |
| `entities/input_mapping_survival_pc.yaml` | PC keyboard + mouse bindings for `SurvivalOnFoot` |
| `entities/input_modifiers.yaml` | Reusable input modifiers (mouse sensitivity, dead zone, normalize) |
| `entities/gameplay_controller.yaml` | `GC_PlayerCharacter`: the starting survivor configuration — full needs, two rations of each kind, the four always-on startup effects |

## How to use

1. Read `spec.adoc` for the genre-specific design (especially the needs/vitals decay loop and the
   threshold-cascade split between engine logic and data).
2. Copy the entity files in `entities/` into your project and adapt them — tune the decay rates in
   the `GE_*Decay` effects and the penalty magnitudes first, add biomes as Regions that list an
   exposure effect, and implement the engine seams below.
3. They validate against the core `schemas/*.yaml`, so AI agents (e.g. the `ugas-schema-author`
   skill) can load and extend them directly.
4. Run `python scripts/validate_schema_examples.py` and
   `python scripts/check_example_references.py genres/survival-crafting/entities` after changes.

## Engine seams

The data is complete only together with these (full table in `spec.adoc`, "Engine seams"):

- **Attribute thresholds** — apply/remove `GE_Starvation` (`Hunger` 0), `GE_Dehydration` (`Thirst` 0),
  `GE_Exhaustion` (`Stamina` 0, removed at 25), `GE_Hypothermia` + `GE_HypothermiaSlow`
  (`BodyTemperature` < 36), `GE_Overencumbered` (`CarryWeight` > `MaxCarryWeight`); death at `Health` 0.
- **Regions** — a spatial index and Regions that apply `GE_Exposure_Cold` / `GE_Exposure_Heat` and
  grant `Biome.*`.
- **Title logic** — apply `GE_PickupFood` / `GE_PickupWater` on pickup; request `GA_Gather` only when
  a `Resource.Node.*` actor is in reach; spawn the structure when `GA_Build` ends.
- **Optional** — `ExecCalc_SurvivalTick`, only if `GE_SurvivalTick` replaces the three health drains.
- **Movement and presentation** — locomotion from `MoveSpeed` (`Move`, `Look`, `Jump` are bound to no
  ability) and the `GameplayCue.Survival.*` cues.

## Published spec

<!-- Link to the built HTML once published, e.g. v<version>/genres/survival-crafting/index.html -->
