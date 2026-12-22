# UGAS Genre Pack: Role-Playing (RPG)

> Action-RPG (Diablo-style) characters: primary stats, items, abilities, and a
> multiplicative damage-bucket pipeline.

This pack is the copy-and-extend companion to the **ARPG case study** in the core spec
(Section 16.3). It ships the matching Attributes, Tags, Abilities, and Effects as
schema-conformant entities, plus a worked hero example.

## What's in this pack

| File | Purpose |
|------|---------|
| `spec.adoc` | Additional RPG specification — extends, never replaces, the core spec |
| `entities/attribute_set.yaml` | `RPGCoreAttributes`: primary stats, vitals, derived combat stats, progression |
| `entities/tag_registry.yaml` | RPG tags: damage types, ability types, combat status, items, classes |
| `entities/effect_mainstat_strength.yaml` | `+1%` WeaponDamage per Strength (`MainStat` channel) |
| `entities/effect_weapon_firesword.yaml` | Fire Sword equip effect: `+20%` WeaponDamage (`DamageBonuses` channel); grants `GA_FlameStrike` while equipped |
| `entities/effect_basic_attack_damage.yaml` | Instant damage equal to the source's WeaponDamage; refused by `Immunity.Physical` |
| `entities/effect_regeneration.yaml` | Timed + periodic health regeneration buff (5 ticks of +5) |
| `entities/effect_states.yaml` | `GE_Dead` and `GE_Stunned`: the state effects the engine seams apply |
| `entities/effect_whirlwind_cost.yaml` | Instant `-15 Mana`, the cost of `GA_Whirlwind` |
| `entities/effect_whirlwind_cooldown.yaml` | Cooldown of `6` on `GA_Whirlwind` |
| `entities/effect_flame_strike_cost.yaml` | Instant `-10 Mana`, the cost of `GA_FlameStrike` |
| `entities/effect_flame_strike_cooldown.yaml` | Cooldown of `4` on `GA_FlameStrike` |
| `entities/ability_basic_attack.yaml` | `GA_BasicAttack`: single-target weapon strike on the nearest `Hostile` |
| `entities/ability_whirlwind.yaml` | `GA_Whirlwind`: signature melee AoE on every `Hostile` in radius |
| `entities/ability_flame_strike.yaml` | `GA_FlameStrike`: the Fire Sword's skill, granted by its effect (Level 2, `Ability2`) only while the sword is equipped |
| `entities/gameplay_controller.yaml` | Worked example: `GC_PlayerCharacter`, a level-5 Barbarian showing damage-bucket aggregation |
| `entities/input_*.yaml` | `OnFoot` action set, its actions, PC mapping, look sensitivity |

## How to use

1. Read `spec.adoc` for the genre-specific design (especially the damage buckets).
2. Copy the entity files in `entities/` into your project and adapt them.
3. They validate against the core `schemas/*.yaml`, so AI agents (e.g. the
   `ugas-schema-author` skill) can load and extend them directly.
4. Run `python scripts/validate_schema_examples.py` after changes.

## Engine seams

The data is complete only together with these engine-side pieces (full table in `spec.adoc`,
"Engine seams"):

- **Attribute thresholds:** `Health` 0 → apply `GE_Dead`; `Experience` → `Level`.
- **Presentation tasks:** `PlayMontage` for the three swings (hit timing does not depend on it).
- **Spatial queries and affiliation:** all three abilities hit `Hostile` GCs in range.
- **Title logic:** equipping applies/removes `GE_Weapon_FireSword`, and its
  `GA_FlameStrike` grant comes and goes with it (unequip also cancels a running activation); whatever applies
  `GE_Regeneration` and `GE_Stunned`.

No execution calculation, magnitude calculator, curve, custom input modifier, extension task,
gameplay event, or physics-owned effect is used.

## Published spec

<!-- Link to the built HTML once published, e.g. v<version>/genres/rpg/index.html -->
