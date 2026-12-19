# UGAS Genre Pack: Strategy

> RTS / 4X / tower-defense: unit combat stats, a resource economy driven by periodic income,
> tech-upgrade channels, and a damage-type × armor-class rock-paper-scissors matrix resolved in a
> custom Execution.

This pack is designed from first principles (the core spec ships no strategy case study). It
provides the matching Attributes, Tags, Abilities, and Effects as schema-conformant entities, plus a
unit and a commander configuration. Its two signature mechanics are an **economy of periodic income effects** and a
**damage-type × armor-class mitigation matrix** (`ExecCalc_ArmorMitigation`), with **tech upgrades**
stacking declaratively through a modifier `Channel`.

## What's in this pack

| File | Purpose |
|------|---------|
| `spec.adoc` | Additional Strategy specification — extends, never replaces, the core spec |
| `entities/attribute_set.yaml` | `UnitStatsSet`: unit combat stats, mitigation telemetry, and the commander-scoped economy |
| `entities/tag_registry.yaml` | Strategy tags: unit types, armor classes, damage types, unit and commander states, ability types, cooldowns |
| `entities/effect_mineral_income.yaml` | `GE_MineralIncome`: infinite + `Period 1.0`, `+5` Minerals/sec (the economy showcase) |
| `entities/effect_energy_regen.yaml` | `GE_EnergyRegen`: infinite + `Period 2.0`, `+5` Energy; a startup effect of the unit (50 → 75 at t = 10) |
| `entities/effect_unit_damage.yaml` | `GE_UnitDamage`: instant; runs `ExecCalc_ArmorMitigation` (matrix + flat armor) |
| `entities/effect_weapon_upgrade.yaml` | `GE_WeaponUpgrade`: infinite `Multiply +0.15` AttackDamage in the `Upgrades` channel |
| `entities/effect_armor_upgrade.yaml` | `GE_ArmorUpgrade`: infinite flat `+2` Armor per rank |
| `entities/effect_constructing.yaml` | `GE_Constructing`: 20 s state granting `Unit.State.Constructing` (blocks the unit abilities) |
| `entities/effect_slow.yaml` | `GE_Slow`: timed `Multiply -0.4` MoveSpeed in the `Debuffs` channel, `RunInMerge` (tower-defense flavour) |
| `entities/effect_areastrike_damage.yaml` | `GE_AreaStrikeDamage`: instant Magic AoE via `ExecCalc_ArmorMitigation` |
| `entities/effect_build_cost.yaml` | `GE_BuildCost`: instant `-150 Minerals`, the cost of `GA_ConstructBuilding` |
| `entities/effect_train_cost.yaml` | `GE_TrainCost`: instant `-50 Minerals`, `+3 Supply`, the cost of `GA_TrainUnit` |
| `entities/effect_supply_capped.yaml` | `GE_SupplyCapped`: `Infinite`; grants `Commander.State.SupplyCapped` (applied by the title at the cap) |
| `entities/effect_supply_release.yaml` | `GE_SupplyRelease`: instant `-3 Supply` when a unit is destroyed |
| `entities/effect_train_cooldown.yaml` | `GE_TrainCooldown`: 15 s production timer, matching its `WaitDelay` on `GA_TrainUnit` |
| `entities/effect_attack_cooldown.yaml` | `GE_AttackCooldown`: 1 / AttackSpeed between auto-attacks |
| `entities/effect_area_strike_cost.yaml` | `GE_AreaStrikeCost`: instant `-75 Energy`, the cost of `GA_AreaStrike` |
| `entities/effect_area_strike_cooldown.yaml` | `GE_AreaStrikeCooldown`: 10 s cooldown on `GA_AreaStrike` |
| `entities/ability_auto_attack.yaml` | `GA_AutoAttack` (unit): `Affiliation: Hostile`, `MaxRange 7.0`, AttackSpeed-paced; applies `GE_UnitDamage` |
| `entities/ability_construct_building.yaml` | `GA_ConstructBuilding` (commander): spend Minerals, place a site, apply `GE_Constructing` to it |
| `entities/ability_train_unit.yaml` | `GA_TrainUnit` (commander): spend Minerals + supply; produce a unit on a cooldown |
| `entities/ability_area_strike.yaml` | `GA_AreaStrike` (unit): spend Energy to blast hostiles around the caster with Magic damage and a slow |
| `entities/gameplay_controller.yaml` | Unit configuration: a Siege Tank with upgrade and energy-regen startup effects; grants the unit abilities |
| `entities/gameplay_controller_commander.yaml` | Commander configuration: Minerals / Supply, two `GE_MineralIncome` startup effects; grants the build and train abilities |
| `entities/input_actions.yaml` | RTS actions: Select, AttackMove, Build, Train, CastAbility, CameraPan |
| `entities/input_action_set_command.yaml` | `Command` action set grouping the strategy inputs |
| `entities/input_mapping_command_pc.yaml` | PC keyboard + mouse bindings (point-and-click + hotkeys) |
| `entities/input_modifiers.yaml` | Camera-feel input modifiers (scroll speed, dead zone, smoothing) |

## How to use

1. Read `spec.adoc` for the genre-specific design (especially the periodic economy and the damage
   matrix).
2. Copy the entity files in `entities/` into your project and adapt them.
3. They validate against the core `schemas/*.yaml`, so AI agents (e.g. the `ugas-schema-author`
   skill) can load and extend them directly.
4. Implement the engine seams listed below; everything else is data.
5. Run `python scripts/validate_schema_examples.py` after changes.

## Engine seams

Summarised from the "Engine seams" section of `spec.adoc` (core spec §15.5):

- **Execution calculation** `ExecCalc_ArmorMitigation`: damage-type × armor-class matrix, then flat armor.
- **Magnitude calculator** `MMC_ReciprocalRate`: the `1 / AttackSpeed` attack cooldown.
- **Spatial queries and affiliation**: the `Team` of each unit behind `Affiliation: Hostile` / `Allied`; there are no faction tags.
- **Presentation task** `WaitTargetData`: building placement; spawns the site and supplies it as the target.
- **Attribute thresholds**: destroy a unit at `Health` 0 and apply `GE_SupplyRelease`; hold `GE_SupplyCapped` while `Supply + 3 > MaxSupply`.
- **Title logic**: harvesters adding / removing `GE_MineralIncome` instances, spawning trained units, driving `BuildProgress`, routing orders and re-activating `GA_AutoAttack`.

## Published spec

<!-- Link to the built HTML once published, e.g. v<version>/genres/strategy/index.html -->
