# Game definition details

Read this only when checking that a game is complete, when writing the "Engine seams" section,
or when the brief departs from the pack.

## Completeness

1. **Attributes**: every resource and statistic the mechanics read or write, clamped where
   needed (`Health` within `[0, MaxHealth]`). Start from the pack's set.
2. **Tags**: one registry with every tag used: states, loadout, ability types, damage types,
   immunities, and lifecycle tags such as `State.Alive` and `State.Dead`. No other registry is
   loaded beside yours. A parent of a registered tag counts as registered; registering a parent
   does not register its children. Declare each tag once. Every tag a controller holds comes
   from an active effect: a lasting state such as `State.Dead` is granted by an `Infinite` effect.
3. **Abilities**: the player's verbs. Each gates on `activationRequiredTags`, blocks on
   `activationBlockedTags`, names its `cost` and `cooldown`, and lists `effects` or `tasks`.
   - `tasks` are the whole behaviour after commit, in order (§10.7). Use only the core task
     types of §10.8 with their exact `params`. There is no branch: a step taken only in some
     state is an instant effect whose `applicationRequiredTags` / `applicationBlockedTags` say
     when; a failed application stops nothing.
   - An ability that must take back an effect it put on its owner ends with
     `RemoveEffectFromOwner`; that task still runs when the ability is cancelled.
   - Sides come from each controller's or scene placement's `team`: same team `Allied`,
     different teams `Hostile`, no team `Neutral`.
   - A presentation task (`PlayMontage`, `SpawnProjectile`, `WaitTargetData`) never changes
     attributes or tags; any task type outside §10.8 is an extension the engine must implement.
     Use one only when the core types cannot express the mechanic, and list it as a seam.
4. **Effects**: costs, cooldowns, buffs, damage and state grants. Repeated applications follow
   `executionPolicy`, capped by `maxInstances` with an `overflowPolicy`. A cleanse lists
   `removeEffectsWithTags` with a shared parent tag (`State.Debuff`). A follow-up when a timed
   effect runs out is `expirationEffects`. Stateful math (reload transfer, hit resolution) is an
   `executions` `calculatorClass`, an engine seam. An item skill is a lasting effect's
   `grantedAbilities`, held while the effect runs.
5. **Controller**: a configuration (§4.6) with a `name` (what a scene placement refers to), at
   least one `attributeSets` entry, `abilities`, `startupEffects` and `ownedTags`. It holds no
   saved state; a save is a `gc_snapshot` document (§14). Provide the player, and enemies or
   NPCs when the brief needs combat targets.

Before validating, check that win and lose conditions map to real states, and that whatever
produces them is data (an effect a task applies) or a named engine seam ("apply `GE_Dead` when
`Health` reaches 0").

## Engine seams

A data file cannot say "when attribute X reaches V, do Y". Such reactions, and everything else
the data names but cannot define, are engine seams (§15.5). The game's `README.md` has an
"Engine seams" section listing, for each, its kind, the identifier the data uses, and what the
runtime must do. If the game uses none, say so.

| Kind | Identifier in the data |
|------|------------------------|
| Attribute thresholds (death at `Health` 0, exhaustion, level-up) | none: describe the trigger and the effect to apply |
| Execution calculations | `executions[].calculatorClass` (`ExecCalc_*`) |
| Magnitude calculators | `magnitude.calculatorClass` (`MMC_*`) |
| Input-modifier calculators | `calculatorClass` on the modifier |
| Presentation and extension tasks | a task's `type` |
| Gameplay events | `params.eventTag` of a `WaitGameplayEvent` |
| Spatial queries and affiliation | `area`, `maxRange`, an ability's `target`, `affiliation`, regions |
| Physics-owned state (grounded, in water) | none: name the effect the engine applies and removes |

## Design heuristics

- **Start the player playable**: alive, loadout equipped, abilities granted.
- **Close the loop**: every resource spent can be regained (ammo and reload, mana and regen);
  every win or lose state has a path that produces it.
- **Keep the pack's signature mechanic** (shooter: accuracy across modifier `channel`s; racing:
  a traction calculation). It is the genre's identity.
- **Extend additively**: new effects, abilities and `State.*` tags granted by effects, never
  edits that contradict the spec or the pack.

## Authoring is not realization

This skill writes engine-agnostic data and names the seams. Mapping it onto an engine
(attributes to fields, abilities to functions, each seam to code) is the consuming project's
job. Do not generate engine code, and do not author or edit genre packs.
