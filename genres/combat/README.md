# UGAS Genre Pack: Combat

> Skill-based melee dueling (fighting / brawler / hack-and-slash): frame-data states (hitstun &
> blockstun), a poise → stagger meter that opens punish windows, a guard/block damage channel that
> trades chip and mobility for safety, a super meter spent on specials, and combo cancels expressed
> through ability block/cancel tags — the core of the wider Combat family.

This pack is a copy-and-extend starting point for melee combat games. It is *additive*: it defines
genre-specific Attributes, Tags, Abilities, and Effects on top of the core UGAS spec and never
redefines a core concept. There is no dedicated fighting case study in the core spec, so the pack is
designed from first principles and grounded in the genre's standard frame-data mechanics. It is
deliberately distinct from the Shooter pack: melee instead of projectiles, frame phases instead of
ammo, a guard meter and a stagger meter instead of reloads and falloff.

## What's in this pack

| File | Purpose |
|------|---------|
| `spec.adoc` | Additional Combat specification — extends, never replaces, the core spec |
| `entities/attribute_set.yaml` | `FighterCombatSet`: health, poise/stagger and guard meters, super gauge, frame-data stats |
| `entities/tag_registry.yaml` | Combat tags: frame-data + stagger states, move phases, ability types, hitzones |
| `entities/effect_move_phases.yaml` | `GE_MoveStartup` / `GE_MoveRecovery`: the frame-phase tags each attack holds |
| `entities/effect_melee_damage.yaml` | `GE_MeleeDamage`: hit resolution (damage, poise, guard, super) via a custom Execution |
| `entities/effect_hitstun.yaml` | `GE_Hitstun`: clean-hit recovery state that blocks all actions |
| `entities/effect_blockstun.yaml` | `GE_Blockstun`: blocked-hit recovery state that blocks all actions |
| `entities/effect_blocking.yaml` | `GE_Blocking`: Block-channel damage reduction + slower movement while guarding |
| `entities/effect_stagger.yaml` | `GE_Stagger`: poise-break punish window, applied by the Poise threshold seam |
| `entities/effect_super_cost.yaml` | `GE_SuperCost`: instant `-100 Super` (a full bar), the cost of `GA_Special` |
| `entities/effect_light_attack_cooldown.yaml` | `GE_LightAttackCooldown`: 0.3 s cooldown of `GA_LightAttack` |
| `entities/effect_heavy_attack_cooldown.yaml` | `GE_HeavyAttackCooldown`: 0.6 s cooldown of `GA_HeavyAttack` |
| `entities/effect_special_cooldown.yaml` | `GE_SpecialCooldown`: 8 s cooldown of `GA_Special` |
| `entities/ability_light_attack.yaml` | `GA_LightAttack`: fast combo starter; cancellable into a heavy |
| `entities/ability_heavy_attack.yaml` | `GA_HeavyAttack`: slow heavy blow that cancels light-attack recovery |
| `entities/ability_block.yaml` | `GA_Block`: hold to guard (Block channel), blockstun instead of hitstun on contact |
| `entities/ability_special.yaml` | `GA_Special`: spend a full super bar; super-freeze locks the user out of their own normals (committed to the super) |
| `entities/input_actions.yaml` | Brawl input actions: light, heavy, block, special, move |
| `entities/input_action_set_brawl.yaml` | `Brawl`: the in-match input context with combo-friendly buffering |
| `entities/input_mapping_brawl_gamepad.yaml` | Gamepad bindings: two attacks, special, hold-block, stick movement |
| `entities/input_modifiers.yaml` | Reusable input modifiers (stick dead zone, radial scaling, trigger threshold) |
| `entities/gameplay_controller.yaml` | `GC_PlayerCharacter`: a fighter at the start of a round, with the blocked-heavy worked example in its header |

## How to use

1. Read `spec.adoc` for the genre-specific design (especially the melee exchange — frame-data
   states, the cancel tags, the Block damage channel, and the poise → stagger threshold).
2. Copy the entity files in `entities/` into your project and adapt them — tune the fighter base
   values in `attribute_set.yaml`, add moves as new Abilities + `GE_MeleeDamage` payloads, add
   defensive layers in their own `Channel`, and implement the engine seams below.
3. They validate against the core `schemas/*.yaml`, so AI agents (e.g. the `ugas-schema-author`
   skill) can load and extend them directly.
4. Run `python scripts/validate_schema_examples.py` after changes.

## Engine seams

The data is complete only together with these engine-side pieces (contract in `spec.adoc`,
"Engine seams"):

- **Execution calculation `ExecCalc_MeleeResolution`:** per-move damage / poise / guard / super
  math keyed by the source ability, applies `GE_Hitstun` or `GE_Blockstun`, and interrupts the
  victim's active abilities on a clean hit.
- **Attribute thresholds:** `Poise` 0 → apply `GE_Stagger` and refill; `GuardHealth` 0 → guard
  break (cancel `GA_Block`); `Health` 0 → KO.
- **Spatial queries and affiliation:** the attacks hit the nearest `Hostile` GC within `MaxRange`.
- **Title logic:** whatever grants `State.Cutscene`.

No magnitude calculator, curve, presentation task, extension task, gameplay event, or
physics-owned effect is used.

## Published spec

<!-- Link to the built HTML once published, e.g. v<version>/genres/combat/index.html -->
