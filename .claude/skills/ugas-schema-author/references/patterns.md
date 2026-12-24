# Patterns

Read this only when you need a starting point for a common mechanic that the worked example in
SKILL.md does not show, or a root for a new tag. Damage over time, cost and cooldown are in the
worked example; cleanse, follow-up at expiry, scaling with level and buffs in
`references/advanced-effects.md`.

## Tag roots

Tags are PascalCase segments joined by dots. Common roots:

| Root | Purpose | Examples |
|------|---------|----------|
| `State` | Current condition | `State.Alive`, `State.Debuff.Stunned` |
| `Ability` | Ability classification | `Ability.Magic.Fireball`, `Ability.Offensive` |
| `Cooldown` | Cooldown tracking | `Cooldown.Fireball` |
| `DamageType` | Damage classification | `DamageType.Physical`, `DamageType.Fire` |
| `GameplayCue` | Feedback | `GameplayCue.Character.Damage` |
| `Event` | Gameplay events | `Event.Montage.CastPoint` |
| `Item` | Equipment and inventory | `Item.Weapon.Sword` |
| `Immunity` | Immunity | `Immunity.Physical` |
| `Status` | Temporary markers | `Status.Vulnerable`, `Status.CoyoteTime` |

If a new root is needed, say why and keep the style. A parent of a registered tag counts as
registered; registering a parent does not register its children. Lifecycle tags such as
`State.Dead` go in the registry like any other.

## Buff or debuff

- A lasting effect (`duration` or `Infinite`) with a `Multiply` or `Add` modifier and a
  `grantedTags` entry for the state.
- Choose the `executionPolicy` for reapplication: `RunInMerge` refreshes one instance,
  `RunInParallel` (the default) keeps independent instances that all count; `maxInstances` caps
  them and `overflowPolicy` says what an application at the cap does.
- A `RunInMerge` reapplication does not reset the periodic schedule, and `executeOnApplication`
  does not fire again (§9.6).
- The number of instances held is never authored: a save records each instance (§14.3).

## Conditional step, levels lost one at a time

No branch is needed: a step is an instant effect whose tag tests say when it applies, and a
failed application stops nothing (§10.7). A hit on small, big (`Form.Big`) or blaster
(`Form.Blaster`) is three effects applied in this order, lowest level first; top-down, each
removal would let the next step pass, and one hit would remove two levels and a life.

```yaml
# lives.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/attribute_set.json
name: Lives
attributes:
  - { name: Lives, defaultBaseValue: 3, min: 0 }
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_tag.json
tags: [Form.Big, Form.Blaster]
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_Hit_LoseLife
applicationBlockedTags: [Form]
modifiers: [{ attribute: Lives, operation: Add, magnitude: -1 }]
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_Hit_LoseBig
applicationRequiredTags: [Form.Big]
applicationBlockedTags: [Form.Blaster]
removeEffectsWithTags: [Form.Big]
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_Hit_LoseBlaster
applicationRequiredTags: [Form.Blaster]
removeEffectsWithTags: [Form.Blaster]
```

## An item that grants an ability

A lasting effect lists `grantedAbilities` (§9.8), entries `{ abilityClass, level, inputId }`.
Each running instance holds one grant per entry, at the entry's `level` (1 when absent). Removing
the effect, or its expiry, removes the grant and cancels an activation still running. Never on
an instant effect.

## Passive aura

- An `Infinite` effect on the owner, or one that declares an `area`.
- It is removed by whatever applied it: a scene zone removes its effects on exit; otherwise
  removal is the game's code.

## Shield or absorb

- A `Shield` attribute in a defensive attribute set.
- Damage that hits the shield first needs an execution calculation (`executions` with an
  `ExecCalc_*` class) the game supplies; write one only when the user names its class, and list
  it as an engine seam.
- Removing the shield effect when `Shield` reaches 0 is an attribute-threshold engine seam.

## Engine seams

A data file cannot react to "attribute X reaches V", and cannot define a calculator, a
presentation task or a gameplay event. Those are engine seams (§15.5): name each one the data
relies on, with the identifier the data uses, so the implementer knows what code to write.

## Units and portability

- A duration counts tick-time units: a turn-based game writes `duration: 3`, `period: 1`.
- Keep YAML portable between 1.1 and 1.2: quote a boolean-like word (`yes`, `no`, `on`, `off`,
  `y`, `n`), a leading-zero number (`"010"`), a time (`"1:30"`) or a date; write exponents with
  a sign (`1e+3`).
