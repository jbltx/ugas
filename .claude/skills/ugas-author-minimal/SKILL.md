---
name: ugas-author-minimal
description: Author UGAS gameplay data as YAML files - one entity (an effect, an ability, an attribute set, tags) or a whole game's set of attributes, tags, effects, abilities and controllers.
---

# UGAS authoring

You write YAML files. Five kinds of document:

- **Attribute set**: named numbers (`Health`, `Mana`) with a starting value.
- **Tag registry**: every tag the set uses (`State.Debuff.Poisoned`).
- **Effect** (`GE_*`): changes attributes and grants tags, once, for a time, or until removed.
- **Ability** (`GA_*`): something a character does; pays a cost, starts a cooldown, applies effects.
- **Controller** (`GC_*`): a character: its attribute sets, abilities and startup effects.

Every document starts with `$schema: https://ugas.jbltx.com/<version>/schemas/<type>.json`.
`<type>` is `attribute_set`, `gameplay_tag`, `gameplay_effect`, `gameplay_ability` or
`gameplay_controller`. `<version>` is the `latest` value in `https://ugas.jbltx.com/versions.json`,
written exactly, leading `v` included. All files use the same version.

## Worked example

```yaml
# vitals.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/attribute_set.json
name: Vitals
attributes:
  - { name: Health, defaultBaseValue: 100, min: 0 }
  - { name: Mana, defaultBaseValue: 50, min: 0 }
```

```yaml
# tags.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_tag.json
tags: [State.Debuff.Burning, Cooldown.Fireball]
```

```yaml
# effects.yaml - several documents in one file, separated by ---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_FireballDamage   # no duration: instant
modifiers: [{ attribute: Health, operation: Add, magnitude: -30 }]
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_Burn             # 5 damage every 1 for 4: ticks at t = 1, 2, 3, 4
duration: 4
period: 1
grantedTags: [State.Debuff.Burning]
modifiers: [{ attribute: Health, operation: Add, magnitude: -5 }]
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_FireballCost
modifiers: [{ attribute: Mana, operation: Add, magnitude: -20 }]
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_FireballCooldown
duration: 3
grantedTags: [Cooldown.Fireball]
```

```yaml
# mage.yaml - an ability and a controller
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_ability.json
name: GA_Fireball
cost: GE_FireballCost
cooldown: GE_FireballCooldown
effects:
  - { effect: GE_FireballDamage, target: Target }
  - { effect: GE_Burn, target: Target }
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_controller.json
name: GC_Mage
attributeSets: [Vitals]
abilities: [GA_Fireball]
```

No `duration` means instant. `duration: <n>` lasts n. Until removed: `durationPolicy: Infinite`.
An ability that only applies effects lists them in `effects`: `- GE_X` applies to the owner,
`{ effect: GE_X, target: Target }` to the activation's target. A controller lists `startupEffects`
by name too.

## Rules that bite

- `operation` is `Add`, `Multiply`, `AddPost` or `Override`. `Multiply` is a factor: `1.5` is +50%, `0.5` halves.
- An instant effect changes the base value for good and cannot grant tags. A lasting state needs a `duration` or `Infinite`.
- Damage or healing over time needs `period`. Without it, a lasting effect's modifier is undone when it ends.
- Ticks: `duration / period`, rounded down, the first one after one `period`.
- Set and attribute names hold no dot. A modifier's `attribute` is `Health` or `Vitals.Health`.
- Tags are PascalCase segments joined by dots; each segment starts with a capital letter: `Combo.Hit2`, not `Combo.2`.
- Every name used must exist in the set of files: tags in the registry, effects, abilities, sets, attributes.
- `grantedTags` are given to the target. `effectTags` only label the effect.
- A cost is an instant effect with a negative `Add`. Give the resource `min: 0` so the ability is refused when it cannot pay.
- A cost or cooldown effect never lists `removeEffectsWithTags` or `area`.
- A cooldown is an effect with a `duration` granting `Cooldown.<Name>`. The ability needs nothing else.
- `effects` and `tasks` are never both on one ability.
- A `Target` entry in `effects` never reaches the owner. For "an ally or myself", use a task (see `references/tasks-and-targeting.md`):
  `tasks: [{ type: ApplyEffectToTarget, params: { effectClass: GE_Heal, affiliation: Allied } }]`.
- An attribute read by a magnitude must already hold its value when read. A periodic `Override` has not written anything before its first tick.
- Quote a string that contains `: `, or is `yes`, `no`, `on`, `off`: `description: "Cost: 30 Mana"`.
- Schemas are closed: never invent a field. Never invent a `calculatorClass`.
- Write `inputId` only when the set has an input action of that name.

## Validate before you finish

Put the whole set in one directory, then run:

```
python3 .claude/skills/ugas-author-minimal/scripts/validate_dir.py <directory>
```

It needs `pyyaml` and `jsonschema`, and checks schemas and names. Done means `all_valid: true`.
Fix each `FAIL` line and run it again. If it cannot run, say so; never claim the files are valid.

## Look things up only when needed

- `references/advanced-effects.md`: read only when an effect is reapplied, capped, scaled, removes other effects, reads another attribute, or follows another at expiry.
- `references/tasks-and-targeting.md`: read only when an ability waits, hits an area, targets allies, or is bound to input.
- `references/world.md`: read only when you place characters in a scene, set teams, or define zones.
- One type's full schema: `https://ugas.jbltx.com/<version>/schemas/<type>.json`.
