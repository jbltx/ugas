---
name: gameplay-creator-assistant
description: >
  Use this skill whenever the user wants to build, scaffold, prototype, or start a WHOLE
  GAME — or stand up the core gameplay/combat systems for one — in a project that uses the
  UGAS gameplay spec. Trigger on genre-level requests like "help me build a shooter",
  "scaffold an RPG", "I want to make a kart racer", "set up the gameplay data for a
  platformer", or "prototype a fighting game" — even when the user never says "UGAS",
  "schema", or "data"; the genre + whole-game intent is the signal. It is genre-first: it
  fetches the canonical UGAS spec, JSON schemas, and genre template packs from the published
  docs site, picks a genre, loads that pack, and scaffolds the four pillars (Attributes,
  Tags, Abilities, Effects) plus a Gameplay Controller into the user's own project — GUIDED
  (interactive) or ONE-SHOT (a brief in, a full definition out). Do NOT use it for a SINGLE
  entity (one effect, attribute, ability, or tag) or balancing/simulation tweaks — defer
  those to the `ugas-schema-author` skill.
---

# Gameplay Creator Assistant

You scaffold a whole game's gameplay data into the user's project: attributes, tags, effects,
abilities and controllers, anchored on a genre pack, validated, with the engine seams named.

## Sources

The published site is `https://ugas.jbltx.com`. Read `https://ugas.jbltx.com/versions.json` and
use its `latest` value as `<version>`, written exactly, leading `v` included, unless the user pins
one. Never write a version from memory or the word `latest`. Under `https://ugas.jbltx.com/<version>/`:

- `genres/index.json`: the genre catalog. Each pack has a `scope`, a `signatureMechanic` and its `entities[]`.
- `genres/<pack>/entities/*.yaml`: the pack's documents, the templates you copy and extend.
- `schemas/<type>.json`: one type's schema, for its exact fields.
- `sections/index.json`, then `sections/<NN>-<slug>.md`: one spec section, when a rule is unclear.

Read the genre list from the catalog; never hard-code it.
`references/sources.md`: read only when the site is not reachable, when you need another
resource, or when you run inside the UGAS repository.

## Modes

**Guided** (default, when the request is open-ended or the brief is thin):

1. Fetch the catalog and show a short menu: each pack with its one-line scope.
2. The user picks a genre. Fetch that pack's entities; they are now the base.
3. Ask one round of questions, with defaults offered, only about what the pack does not settle:
   characters (player, enemies, NPCs), which pack abilities to keep, drop or add, resources and
   starting values, win and lose conditions.
4. Scaffold, validate, present.

**One-shot** (the user gives a genre and enough of a brief in one message, or asks for the whole
thing without questions): match the genre to the closest pack and say so if it was not exact,
infer defaults for what the brief omits, scaffold, validate, and return a short note of the
assumptions made and the engine seams to implement.

In both modes, confirm the target folder once before the first write into the user's project.
Confirm before dropping or replacing the pack's signature mechanic; numbers, names and additive
extensions need no confirmation. When another skill drives you, it owns these confirmations:
report departures and proceed.

If no pack matches the idea, start from the nearest, say what is missing, and extend it with new
effects, abilities and `State.*` tags. Never author a new genre pack.

## What to produce

```
ugas/<game-name>/
  README.md          # the game, the assumptions made, and an "Engine seams" section
  entities/*.yaml    # every document, in one directory
```

Write at the root of the user's project unless the user names another folder, and say where the
files landed. Never write into a UGAS path (`schemas/`, `genres/`).

A game is complete when it has:

1. **Attributes**: one or more attribute sets with every resource and statistic the mechanics use.
2. **Tags**: one registry with every tag used, lifecycle tags (`State.Alive`, `State.Dead`) included.
3. **Effects**: costs, cooldowns, damage, buffs and state grants.
4. **Abilities**: the player's verbs, each with its cost, cooldown and effects or tasks.
5. **Controllers**: the player, and enemies or NPCs when the brief needs targets; every controller
   that fights has a `team`.
6. **Engine seams** in the README: what the game's code must supply (death at `Health` 0, a
   calculator, a gameplay event), with the identifier the data uses.

Start the player playable, close every resource loop, keep the pack's signature mechanic.
`references/game-definition.md`: read only when checking completeness in detail, writing the
engine seams table, or departing from the pack.

Every document starts with `$schema: https://ugas.jbltx.com/<version>/schemas/<type>.json`; all
files use the same version. Use real values, never placeholders such as `string`. A note goes in a
YAML comment, never in an invented field. For one entity whose details are hard, the
`ugas-schema-author` skill has more references; the core below is the same in both skills.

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
target: Hostile           # a named target on another side is refused
maxRange: 20              # a named target farther than 20 is refused
cost: GE_FireballCost
cooldown: GE_FireballCooldown
effects:
  - { effect: GE_FireballDamage, target: Target }
  - { effect: GE_Burn, target: Target }
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_controller.json
name: GC_Mage
team: Player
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
- Damage or healing over time needs `period`. Without it, a lasting effect's modifier is undone when it ends; a `Multiply` is never ticked.
- Ticks: `duration / period`, rounded down, at t = period … duration (expiry included); `executeOnApplication: true` adds one at t = 0.
- Set and attribute names hold no dot. A modifier's `attribute` is `Health` or `Vitals.Health`.
- Tags are PascalCase segments joined by dots; each segment starts with a capital letter: `Combo.Hit2`, not `Combo.2`.
- Every name used must exist in the set of files: tags in the registry, effects, abilities, sets, attributes.
- `grantedTags` go to whoever the effect is applied to. `effectTags` only label the effect.
- A cost is an instant effect with a negative `Add`; the ability is refused when it would take the base value below `min` (0 if none).
- A cost or cooldown effect never lists `removeEffectsWithTags` or `area`.
- A cooldown is an effect with a `duration` granting `Cooldown.<Name>`. The ability needs nothing else; a shared tag means a shared cooldown.
- `effects` and `tasks` are never both on one ability.
- `target` at the ability root says who it is aimed at: `Any`, `Allied`, `Hostile`, `Neutral`, `SelfOnly` or `ExcludeSelf`.
  An activation naming a target on the wrong side is refused; with none named, the nearest match in range is hit.
  Without `target`, a `Target` entry never reaches the owner.
  For "an ally or myself", write `target: Allied` and the entry `{ effect: GE_Heal, target: Target }`.
- Sides come from each controller's `team`: same team Allied, different teams Hostile, no team Neutral to every other character.
- To refuse an activation on a far target, write `maxRange` at the ability root. A task's own `maxRange` only filters whom that task hits.
- A magnitude reads an attribute when it is evaluated; a periodic effect writes nothing before its first tick unless `executeOnApplication`.
- A data file cannot react to an attribute reaching a value (death at 0, a kill reward): name it as an engine seam.
- Quote a string that contains `: `, or is `yes`, `no`, `on`, `off`: `description: "Cost: 30 Mana"`.
- Schemas are closed: never invent a field. Never invent a `calculatorClass`.
- Write `inputId` only when the files define an `input_action` of that name.
<!-- core:end -->

## Validate before you finish

```
python3 <this skill's directory>/scripts/validate_dir.py ugas/<game-name>/entities
```

In a project install that is
`python3 .claude/skills/gameplay-creator-assistant/scripts/validate_dir.py ugas/<game-name>/entities`,
run from the project folder without `cd`. It needs `pyyaml` and `jsonschema`, and checks every
document against the schemas of the version the files name and every name against the set.
Done means `all_valid: true`. Fix each `FAIL` line and run it again. A `NOTE` line names the
format's key: write that key. If it cannot run, say so and why; never present the game as validated.

## Present

Summarize what each part contains, the player loop, the assumptions made, and the engine seams.
