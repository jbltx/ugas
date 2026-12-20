# UGAS Genre Pack: &lt;Genre Name&gt;

> One-line summary of the genre this pack targets.

This is the skeleton genre pack. Copy `genres/_template/` to `genres/<your-genre>/`
(kebab-case) and replace the contents. As shipped it is a minimal, complete pack: it passes
`scripts/validate_schema_examples.py` and
`scripts/check_example_references.py genres/_template/entities` like any other.

## What's in this pack

| File | Purpose |
|------|---------|
| `pack.yaml` | Pack metadata (`id`, `scope`, `signatureMechanic`) — the source of the pack's entry in `genres/index.json` |
| `spec.adoc` | Additional genre specification — extends, never replaces, the core spec; ends with "Engine seams" |
| `entities/attribute_set.yaml` | `ExampleAttributes`: `Health` / `Energy` with their maxima |
| `entities/tag_registry.yaml` | Every tag the pack uses, each with its source |
| `entities/ability_example.yaml` | `GA_Example`: cost, cooldown, a core-vocabulary task sequence, relative targeting |
| `entities/effect_example_damage.yaml` | `GE_ExampleDamage`: an Instant effect |
| `entities/effect_example_cost.yaml` | `GE_ExampleCost`: the ability's Instant cost |
| `entities/effect_example_cooldown.yaml` | `GE_ExampleCooldown`: durational, grants a `Cooldown.*` tag |
| `entities/effect_example_stunned.yaml` | `GE_ExampleStunned`: a state as a durational tag-granting effect |
| `entities/effect_energy_regen.yaml` | `GE_EnergyRegen`: a periodic effect |
| `entities/gameplay_controller.yaml` | `GC_ExampleCharacter`: the controller configuration |
| `entities/input_actions.yaml`, `input_action_set_default.yaml`, `input_mapping_default_gamepad.yaml`, `input_modifiers.yaml` | The input context |
| `README.md` | This file |

## Naming conventions

Abilities are `GA_<Name>` in `ability_<name>.yaml`, effects `GE_<Name>` in `effect_<name>.yaml`,
the controller `GC_<Name>` in `gameplay_controller.yaml`; one `attribute_set.yaml`, one
`tag_registry.yaml`; inputs in `input_actions.yaml`, `input_action_set_<set>.yaml`,
`input_mapping_<set>_<platform>.yaml` and `input_modifiers.yaml`. The full table is in `spec.adoc`.

## How to use

1. Read `spec.adoc` for the genre-specific design.
2. Copy the entity files in `entities/` into your project and adapt them.
3. They validate against the core `schemas/*.yaml`, so AI agents (e.g. the
   `ugas-schema-author` skill) can load and extend them directly.
4. Implement the engine seams listed below.

## Engine seams

List here, and in full in `spec.adoc`, everything a runtime must supply in engine code before the
pack plays. The skeleton's own: what happens at `Health` 0; the spatial index and the `Team` of each side behind
`GA_Example`'s `MaxRange` / `Affiliation: Hostile`; and whatever applies `GE_ExampleStunned`.

## Published spec

<!-- Link to the built HTML once published, e.g. v<version>/genres/<genre>/index.html -->
