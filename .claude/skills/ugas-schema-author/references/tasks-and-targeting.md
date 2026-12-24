# Tasks and targeting

Read this only when an ability waits, hits an area, targets allies, is gated by tags, or is
bound to input. The examples use the `Vitals` set from SKILL.md. Their tags:

```yaml
# tags_tasks.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_tag.json
tags:
  - Ability.Type.Attack
  - State.Channeling
  - State.Dead
```

## Tasks

`tasks` replaces `effects` when an ability does more than apply effects. Tasks run in order,
each `{ type, params }`. A failed application does not stop the list.

| type | params |
|---|---|
| `ApplyEffectToOwner` | `effectClass` |
| `RemoveEffectFromOwner` | `effectClass` (also runs if the ability is cancelled) |
| `ApplyEffectToTarget` | `effectClass`, `affiliation`, `maxRange`, `requireTags`, `excludeTags` (the activation's target, else the nearest match in range) |
| `ApplyEffectToActorsInRadius` | `effectClass`, `radius`, `affiliation`, `requireTags`, `excludeTags`, `maxTargets` |
| `WaitDelay` | `duration` |
| `WaitTagAdded` / `WaitTagRemoved` | `tag` (done at once if already true) |
| `WaitGameplayEvent` | `eventTag` (an event sent before the wait starts does not count) |
| `WaitInputRelease` | `inputId` |
| `WaitAny` | `tasks`: done when the first child is done |

No other `params` key is allowed. A behaviour no task can express is the game's code: say so
to the user instead of inventing a task type.

## Who is hit

Affiliation is relative to the ability's owner. Values: `Hostile`, `Allied` (includes the
owner), `Neutral`, `Any`, `SelfOnly`, `ExcludeSelf` (the default, never the owner). Who is
hostile follows from each controller's `team` (see `world.md`). Use `Hostile`, never a tag such
as `Team.Enemy`.

- `target` at the ability root says who the ability is aimed at. An activation that names a
  target of the wrong side is refused. It is also the affiliation of every apply task that
  writes none; a task's own `affiliation` wins.
- `maxRange` at the ability root refuses an activation on a target farther away: nothing is
  paid. It is also the range of every apply task that writes none. A task's own `maxRange`
  only filters whom that task hits, after the cost and cooldown are paid.

```yaml
# ability_heal.yaml - heals an ally or the caster within 15
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_ability.json
name: GA_Heal
target: Allied
maxRange: 15
effects:
  - { effect: GE_Heal, target: Target }
```

```yaml
# effect_heal.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_Heal
modifiers:
  - attribute: Health
    operation: Add
    magnitude: 25
```

## Areas, channels, gates

```yaml
# ability_nova.yaml - channel 1, then hit every enemy within 8
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_ability.json
name: GA_Nova
abilityTags:
  - Ability.Type.Attack
activationBlockedTags:
  - State.Dead
activationOwnedTags:
  - State.Channeling
tasks:
  - type: WaitDelay
    params:
      duration: 1
  - type: ApplyEffectToActorsInRadius
    params:
      effectClass: GE_FireballDamage
      radius: 8
      affiliation: Hostile
```

- `activationRequiredTags` / `activationBlockedTags`: the owner must have all / none to start.
- `activationOwnedTags`: held by the owner while the ability runs.
- Ending an ability removes only its `activationOwnedTags`; effects it applied keep their duration
  unless a task removes them.
- `abilityTags`: label the ability; `cancelAbilitiesWithTags` and `blockAbilitiesWithTags`
  on another ability name them.
- An effect may itself declare `area: { shape: Sphere, radius: 5, affiliation: Hostile }`:
  every application then hits all matching characters around the one it is applied to. Not
  on a cost or cooldown effect.

## Input

A controller grant binds an ability to an input action by name:
`abilities: [{ abilityClass: GA_Nova, inputId: Nova }]`. The action must exist, in an action
set, with a mapping to keys.

```yaml
# input_nova.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/input_action.json
name: Nova
valueType: Digital
triggerBehavior: OnPressed
```

```yaml
# input_set.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/input_action_set.json
name: OnFoot
actions:
  - Nova
```

```yaml
# input_mapping_pc.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/input_mapping.json
actionSet: OnFoot
platform: PC
bindings:
  - action: Nova
    inputs:
      - device: Keyboard
        input: Key.Q
```

```yaml
# controller_cleric.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_controller.json
name: GC_Cleric
team: Player
attributeSets:
  - Vitals
abilities:
  - GA_Heal
  - { abilityClass: GA_Nova, inputId: Nova }
```
