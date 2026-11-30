# UGAS Genre Pack: Sports

> Team and athlete sports: physical and on-ball skill attributes, a stamina reserve that drains
> with effort, and a team momentum meter. Its signature is a *stamina-driven performance coupling* —
> speed and finishing degrade continuously as an athlete tires (an always-on AttributeBased
> magnitude), while a momentum surge multiplies offensive skill — covering the traditional-sim and
> arcade ends of the sports family. The ball, match events and the fatigue threshold are engine
> seams; see [Engine seams](#engine-seams).

This pack is a copy-and-extend starting point for sports games. It is *additive*: it defines
genre-specific Attributes, Tags, Abilities, and Effects on top of the core UGAS spec and never
redefines a core concept. There is no dedicated case study for sports in the core spec, so the pack
is designed from first principles and grounded in the genre's standard mechanics.

## What's in this pack

| File | Purpose |
|------|---------|
| `spec.adoc` | Additional Sports specification — extends, never replaces, the core spec |
| `entities/attribute_set.yaml` | `AthletePerformanceSet`: physical stats, skill ratings, stamina, momentum, telemetry |
| `entities/tag_registry.yaml` | Sports tags: athlete/team states, roles, ability types, cooldowns |
| `entities/effect_fatigue.yaml` | `GE_Fatigue`: always-on AttributeBased `Speed`/`ShotAccuracy` coupling to `Stamina` (the signature) |
| `entities/effect_fatigued.yaml` | `GE_Fatigued`: the `Athlete.State.Fatigued` gate, applied by the fatigue threshold seam |
| `entities/effect_sprint_drain.yaml` | `GE_SprintDrain`: infinite periodic `Stamina` drain (`-4` per `0.5`) held by `GA_Sprint` |
| `entities/effect_stamina_recover.yaml` | `GE_StaminaRecover`: always-on periodic `Stamina` regen (`+3` per `1.0`) |
| `entities/effect_ball_possession.yaml` | `GE_BallPossession`: grants `Athlete.State.HasBall`; applied and removed by the engine |
| `entities/effect_pass_target.yaml` | `GE_PassTarget`: the pass payload; marks the receiver for `2.0` |
| `entities/effect_tackled.yaml` | `GE_Tackled`: the tackle payload; a stagger whose duration derives from `Tackling` |
| `entities/effect_skill_move.yaml` | `GE_SkillMove`: the skill-move payload; untackleable for `0.6` |
| `entities/effect_shot_attempt.yaml` | `GE_ShotAttempt`: the shot payload; resolution via the `ExecCalc_ShotResolution` seam |
| `entities/effect_momentum_gain.yaml` | `GE_MomentumGain`: instant `+10 Momentum`, applied by the title on positive play |
| `entities/effect_momentum_surge_cost.yaml` | `GE_MomentumSurgeCost`: instant `-100 Momentum` |
| `entities/effect_momentum_boost.yaml` | `GE_MomentumBoost`: `+20%` offensive skill in the `Momentum` channel for `15` |
| `entities/effect_injury.yaml` | `GE_Injury`: timed physical debuff with a lowered `MaxStamina` ceiling |
| `entities/effect_pass_cost.yaml` | `GE_PassCost`: instant `-2 Stamina` |
| `entities/effect_pass_cooldown.yaml` | `GE_PassCooldown`: 0.5 |
| `entities/effect_shoot_cost.yaml` | `GE_ShootCost`: instant `-8 Stamina` |
| `entities/effect_shoot_cooldown.yaml` | `GE_ShootCooldown`: 1.5 |
| `entities/effect_skill_move_cost.yaml` | `GE_SkillMoveCost`: instant `-5 Stamina` |
| `entities/effect_skill_move_cooldown.yaml` | `GE_SkillMoveCooldown`: 2.0 |
| `entities/effect_tackle_cost.yaml` | `GE_TackleCost`: instant `-6 Stamina` |
| `entities/effect_tackle_cooldown.yaml` | `GE_TackleCooldown`: 1.5 |
| `entities/ability_sprint.yaml` | `GA_Sprint`: hold to sprint, draining stamina; ends on release or when fatigued |
| `entities/ability_pass.yaml` | `GA_Pass`: applies `GE_PassTarget` to an allied receiver within 40 |
| `entities/ability_shoot.yaml` | `GA_Shoot`: applies `GE_ShotAttempt` to the opposing goalkeeper within 35 |
| `entities/ability_tackle.yaml` | `GA_Tackle`: applies `GE_Tackled` to the opposing ball-carrier within 2.5 |
| `entities/ability_skill_move.yaml` | `GA_SkillMove`: applies `GE_SkillMove`; blocked while fatigued |
| `entities/ability_momentum_surge.yaml` | `GA_MomentumSurge`: spends a full `Momentum` meter into `GE_MomentumBoost` |
| `entities/input_actions.yaml` | Outfield input actions (Move, Look, Sprint, Pass, Shoot, Tackle, SkillMove) |
| `entities/input_action_set_outfield.yaml` | `Outfield`: the open-play action set |
| `entities/input_mapping_outfield_gamepad.yaml` | Console gamepad bindings for the outfield set |
| `entities/input_modifiers.yaml` | Reusable input modifiers (dead zone, radial scaling, trigger threshold) |
| `entities/gameplay_controller.yaml` | `GC_PlayerCharacter`: the starting striker configuration with the two always-on startup effects |

## How to use

1. Read `spec.adoc` for the genre-specific design (especially the stamina-driven performance coupling
   and the team-momentum channel).
2. Copy the entity files in `entities/` into your project and adapt them — tune the athlete base
   values in `attribute_set.yaml`, adjust the `Coefficient` on the `GE_Fatigue` modifiers to set how
   steeply performance drops with fatigue, and implement the engine seams below.
3. They validate against the core `schemas/*.yaml`, so AI agents (e.g. the `ugas-schema-author`
   skill) can load and extend them directly.
4. Run `python scripts/validate_schema_examples.py` and
   `python scripts/check_example_references.py genres/sports/entities` after changes.

## Engine seams

The data is complete only together with these (full table in `spec.adoc`, "Engine seams"):

- **Ball possession (physics-owned)** — apply/remove `GE_BallPossession`; ball flight, pass
  completion and loose balls.
- **Fatigue threshold** — apply `GE_Fatigued` when `Stamina` < 20, remove it at `Stamina` >= 40.
- **`ExecCalc_ShotResolution`** — the shot calculation behind `GE_ShotAttempt`.
- **Spatial queries and affiliation** — range and `Allied` / `Hostile` for pass, shot and tackle.
- **Match events** — apply `GE_MomentumGain` on positive play, request `GA_MomentumSurge` when the
  meter is full, apply `GE_Injury` on a heavy challenge.
- **Presentation and movement** — the `PlayMontageAndWait` skill-move montage, the cues, and
  locomotion from `Speed` / `Acceleration`.

## Published spec

<!-- Link to the built HTML once published, e.g. v<version>/genres/sports/index.html -->
