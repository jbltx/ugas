# UGAS Genre Pack: Shooter

> First/third-person gunplay: survivability with regenerating shields, weapon-handling "feel"
> stats, an ammo economy (magazine + reserve), aim-down-sights, and hitscan damage with hitzone
> multipliers — the core of the wider shooter family (FPS, TPS, hero shooter, battle royale).
> Hit resolution, the reload transfer and the fire-rate reciprocal are engine seams; see
> [Engine seams](#engine-seams).

This pack is a copy-and-extend starting point for shooters. It is *additive*: it defines
genre-specific Attributes, Tags, Abilities, and Effects on top of the core UGAS spec and never
redefines a core concept. There is no dedicated case study for shooters in the core spec, so the
pack is designed from first principles and grounded in the genre's standard mechanics.

## What's in this pack

| File | Purpose |
|------|---------|
| `spec.adoc` | Additional Shooter specification — extends, never replaces, the core spec |
| `entities/attribute_set.yaml` | `ShooterCombatSet`: survivability, weapon-handling feel, ammo economy |
| `entities/tag_registry.yaml` | Shooter tags: weapon-handling states, loadout, hitzones, immunity, cooldown |
| `entities/effect_equip_rifle.yaml` | `GE_EquipRifle`: grants the weapon-loadout tags |
| `entities/effect_ads.yaml` | `GE_ADS`: tighter cone + slower movement while aiming (Aim channel) |
| `entities/effect_attachment_barrel.yaml` | `GE_AttachmentBarrel`: cone + range upgrade (Attachments channel) |
| `entities/effect_reloading.yaml` | `GE_Reloading`: in-progress reload state lasting `ReloadTime`; blocks fire/aim |
| `entities/effect_reload.yaml` | `GE_Reload`: instant magazine transfer via a custom Execution |
| `entities/effect_ballistic_damage.yaml` | `GE_BallisticDamage`: hit resolution (shields, hitzone, falloff); blocked by `Immunity.Ballistic` |
| `entities/effect_shield_regen.yaml` | `GE_ShieldRegen`: always-on periodic `+5 Shield` per `1.0` |
| `entities/effect_spawn_protection.yaml` | `GE_SpawnProtection`: grants `Immunity.Ballistic` for `3.0`; applied by the title on spawn |
| `entities/effect_fire_cost.yaml` | `GE_FireCost`: instant `-1 Ammo` per shot; stops fire on an empty magazine |
| `entities/effect_fire_cooldown.yaml` | `GE_FireCooldown`: 1 / FireRate per-shot cooldown that paces automatic fire |
| `entities/ability_fire.yaml` | `GA_Fire`: apply damage to a hostile target within 200; costs ammo, paced by a cooldown |
| `entities/ability_reload.yaml` | `GA_Reload`: enter reloading, wait `ReloadTime`, transfer rounds; cancels aiming |
| `entities/ability_aim.yaml` | `GA_Aim`: hold to aim down sights |
| `entities/input_actions.yaml` | On-foot input actions; `Fire` is `WhileHeld` for automatic fire |
| `entities/input_action_set_onfoot.yaml` | `OnFoot`: the on-foot action set |
| `entities/input_mapping_onfoot_pc.yaml`, `entities/input_mapping_onfoot_gamepad.yaml` | PC and gamepad bindings |
| `entities/input_modifiers.yaml` | Reusable input modifiers |
| `entities/gameplay_controller.yaml` | `GC_PlayerCharacter`: the starting soldier configuration — rifle, barrel attachment, shield regeneration |

## How to use

1. Read `spec.adoc` for the genre-specific design (especially the gunplay loop and the two-channel
   accuracy aggregation).
2. Copy the entity files in `entities/` into your project and adapt them — change the rifle base
   values in `attribute_set.yaml`, add new weapon `GE_Equip*` effects, and implement the engine
   seams below.
3. They validate against the core `schemas/*.yaml`, so AI agents (e.g. the `ugas-schema-author`
   skill) can load and extend them directly.
4. Run `python scripts/validate_schema_examples.py` and
   `python scripts/check_example_references.py genres/shooter/entities` after changes.

## Engine seams

The data is complete only together with these (full table in `spec.adoc`, "Engine seams"):

- **`MMC_ReciprocalRate`** — the `1 / FireRate` duration of `GE_FireCooldown`; without it `GA_Fire`
  cannot commit.
- **`ExecCalc_HitResolution`** — falloff, headshot multiplier and shield-before-health for
  `GE_BallisticDamage`.
- **`ExecCalc_MagazineReload`** — the reserve-to-magazine transfer for `GE_Reload`.
- **`WaitTargetData` (hitscan trace)** — a presentation task supplying the hit target and hitzone;
  without it `GA_Fire` hits the nearest hostile within 200.
- **Spatial queries and affiliation** — range and `Hostile` for `GA_Fire`.
- **Title logic** — death at `Health` 0, when to request a reload, `GE_SpawnProtection` on spawn,
  weapon switching, movement and the cues.

## Published spec

<!-- Link to the built HTML once published, e.g. v<version>/genres/shooter/index.html -->
