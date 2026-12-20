# UGAS Genre Pack: Action / Action-Adventure

> Mario-style platforming: tight movement attributes, a variable-height jump, power-ups,
> and a tag-driven movement state machine — the core of the wider action-adventure family.

This pack is the copy-and-extend companion to the **Platformer case study** in the core spec
(Section 16.1). It ships the matching Attributes, Tags, Abilities, and Effects as
schema-conformant entities, plus a worked hero example.

## What's in this pack

| File | Purpose |
|------|---------|
| `spec.adoc` | Additional Action specification — extends, never replaces, the core spec |
| `entities/attribute_set.yaml` | `PlatformerMovementSet`: jump/movement feel, form, and vitals |
| `entities/tag_registry.yaml` | Action tags: movement states, power-ups, ability types, hazards |
| `entities/effect_grounded.yaml` | `GE_Grounded`: physics-owned grounded state |
| `entities/effect_coyote_time.yaml` | `GE_CoyoteTime`: physics-owned grace window after leaving a ledge |
| `entities/effect_jump_cut.yaml` | `GE_JumpCut`: raises gravity for a variable-height jump |
| `entities/effect_super_mushroom.yaml` | `GE_SuperMushroom`: Super form, doubles size; `GE_SuperMushroom_Heal`: instant `+1` health |
| `entities/effect_invincibility_star.yaml` | `GE_InvincibilityStar`: timed immunity + speed boost |
| `entities/effect_contact_damage.yaml` | `GE_ContactDamage`: `-1` health on contact, refused by `Immunity.Contact` |
| `entities/ability_jump.yaml` | `GA_Jump`: signature variable-height jump (`WaitAny` over release / landing) |
| `entities/ability_ground_pound.yaml` | `GA_GroundPound`: radius slam out of a jump, hits `Hostile` targets |
| `entities/gameplay_controller.yaml` | Worked example: `GC_PlayerCharacter`, a hero that starts in the Super form |
| `entities/input_*.yaml` | `OnFoot` action set, its actions, PC and gamepad mappings, stick dead-zone |

## How to use

1. Read `spec.adoc` for the genre-specific design (especially the movement state machine).
2. Copy the entity files in `entities/` into your project and adapt them.
3. They validate against the core `schemas/*.yaml`, so AI agents (e.g. the
   `ugas-schema-author` skill) can load and extend them directly.
4. Run `python scripts/validate_schema_examples.py` after changes.

## Engine seams

The data is complete only together with these engine-side pieces (full table in `spec.adoc`,
"Engine seams"):

- **Physics-owned effects:** apply/remove `GE_Grounded` (kept through the coyote window) and
  `GE_CoyoteTime`; read the movement attributes and keep `VerticalVelocity` in sync.
- **Jump impulse and ground-pound plunge:** applied by physics when `GA_Jump` / `GA_GroundPound`
  activate.
- **Attribute thresholds:** losing the Super form on a hit, losing a life at `Health` 0, game over
  at `Lives` 0.
- **Pickups and hazards:** title logic applies `GE_SuperMushroom` + `GE_SuperMushroom_Heal`,
  `GE_InvincibilityStar` and `GE_ContactDamage`.
- **Spatial queries and affiliation:** `GA_GroundPound` hits `Hostile` GCs within `200` units.

No execution calculation, magnitude calculator, curve, custom input modifier, presentation task,
extension task, or gameplay event is used.

## Published spec

<!-- Link to the built HTML once published, e.g. v<version>/genres/action/index.html -->
