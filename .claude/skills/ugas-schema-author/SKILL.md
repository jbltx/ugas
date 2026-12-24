---
name: ugas-schema-author
description: >
  Author, analyze, and simulate UGAS gameplay entities (Attributes, Attribute Sets,
  Gameplay Effects, Gameplay Abilities, Gameplay Tags, Gameplay Controllers).
  Use this skill whenever the user wants to create, edit, review, or balance gameplay
  data for the Universal Gameplay Attribute System — even if they describe it in
  natural language like "I need a poison DOT effect" or "design a stamina system".
  Also triggers when the user wants to simulate how attributes evolve over time under
  effects, project DPS curves, compare builds, or export/import gameplay data
  from spreadsheets. If the user mentions UGAS entities, game balancing, attribute
  math, modifier pipelines, or gameplay data files (YAML/JSON), use this skill.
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
written exactly, leading `v` included, or the version the user pins. All files use the same version.
Inside the UGAS repository itself, write the `%%UGAS_VERSION%%` placeholder instead.

A mechanic is usually several documents: a fireball is an ability, its cost, its cooldown, its
damage and its tags. Write them all. Choose sensible defaults and say what you assumed. Confirm
the target folder once before the first write into the user's project; when another skill drives
you, it owns that confirmation.

<!-- core:start -->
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
target: Hostile           # an activation aimed at anyone else is refused
maxRange: 20              # an activation aimed farther than 20 is refused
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
- `target` at the ability root says who it is aimed at: `Any`, `Allied`, `Hostile`, `Neutral`, `SelfOnly` or `ExcludeSelf`.
  An activation aimed at the wrong side is refused. Without `target`, a `Target` entry never reaches the owner.
  For "an ally or myself", write `target: Allied` and the entry `{ effect: GE_Heal, target: Target }`.
- To refuse an activation on a far target, write `maxRange` at the ability root. A task's own `maxRange` only filters whom that task hits.
- An attribute read by a magnitude must already hold its value when read. A periodic `Override` has not written anything before its first tick.
- Quote a string that contains `: `, or is `yes`, `no`, `on`, `off`: `description: "Cost: 30 Mana"`.
- Schemas are closed: never invent a field. Never invent a `calculatorClass`.
- Write `inputId` only when the set has an input action of that name.
<!-- core:end -->

## Validate before you finish

Put the whole set in one directory, then run:

```
python3 <this skill's directory>/scripts/validate_dir.py <directory>
```

In a project install that is `python3 .claude/skills/ugas-schema-author/scripts/validate_dir.py <directory>`,
run from the project folder without `cd`. It needs `pyyaml` and `jsonschema`, and checks schemas and
names. Done means `all_valid: true`. Fix each `FAIL` line and run it again. A `NOTE` line names the
format's key: write that key. If it cannot run, say so; never claim the files are valid.
Inside the UGAS repository, run `python3 scripts/validate_schema_examples.py` and
`python3 scripts/check_example_references.py` instead.

## Look things up only when needed

- `references/advanced-effects.md`: read only when an effect is reapplied, capped, scaled, removes other effects, reads another attribute, or follows another at expiry.
- `references/tasks-and-targeting.md`: read only when an ability waits, hits an area, targets allies, or is bound to input.
- `references/world.md`: read only when you place characters in a scene, set teams, or define zones.
- `references/patterns.md`: read only when you need a starting point for a common mechanic (shield, aura, conditional step, level loss) or a tag root.
- `references/analysis-and-audit.md`: read only when asked to review existing gameplay data or to audit the spec and schemas.
- `references/simulation.md`: read only when asked to project attributes over time, compare builds or find a time-to-kill.
- `references/spreadsheets.md`: read only when importing from or exporting to a spreadsheet or CSV.
- One type's exact fields: read that type's `## <Type>` section of `references/schemas.md` (its contents list
  names them), or the schema at its `$schema` URL. Never read the whole file.
