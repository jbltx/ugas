# UGAS Genre Packs

The core [UGAS specification](../SPEC.adoc) is deliberately genre-agnostic. A **genre
pack** makes it practical to bootstrap a real game — by humans or AI agents — by bundling
two **additive** artifacts per genre:

1. an **additional spec** that extends (never replaces) the core spec with genre-specific
   Attributes, Tags, Abilities, and Effects; and
2. a **template**: ready-to-use, schema-conformant entity files.

See the [genre taxonomy](taxonomy.adoc) for the full map of genres/subgenres and how the
prioritized packs are positioned within the broader space.

## Layout contract

Each pack is one self-contained directory under `genres/`, named in kebab-case:

```
genres/
  README.md            <- this file (convention + index)
  index.adoc           <- rendered pack index (genres/index.html)
  taxonomy.adoc        <- non-normative genre taxonomy (genres/taxonomy.html)
  _template/           <- copyable skeleton pack
  <genre>/
    pack.yaml          <- pack metadata: id, scope, signatureMechanic
    spec.adoc          <- additional genre spec (extends the core spec), ends with "Engine seams"
    entities/
      *.yaml           <- template entities, each $schema-tagged with real values
    README.md          <- what the pack is + how to use it
```

`pack.yaml` is the one file under a pack that is not a schema instance. It carries three keys:

```yaml
id: <genre>                 # the directory name
scope: '...'                # one sentence: the genre and a few example titles
signatureMechanic: '...'    # one sentence: the mechanic the pack is built around
```

`scripts/build_genre_manifest.py` reads it to build `genres/index.json`, the machine-readable pack
menu (`id`, `title` from the `spec.adoc` heading, `scope`, `signatureMechanic`, and one entry per
entity document). A directory whose name starts with `_` is left out of the manifest.

### Naming conventions

| Entity | `name` | File |
|--------|--------|------|
| Attribute Set | `<Genre><Purpose>Set` / `<Genre>Attributes` | `entities/attribute_set.yaml` |
| Tag registry | — | `entities/tag_registry.yaml` |
| Gameplay Ability | `GA_<Name>` | `entities/ability_<name>.yaml` |
| Gameplay Effect | `GE_<Name>` | `entities/effect_<name>.yaml` |
| Gameplay Controller | `GC_<Name>` | `entities/gameplay_controller.yaml` |
| Input Actions | the action name | `entities/input_actions.yaml` (one YAML document per action) |
| Input Action Set | the set name | `entities/input_action_set_<set>.yaml` |
| Input Mapping | — | `entities/input_mapping_<set>_<platform>.yaml` |
| Input Modifiers | the modifier name | `entities/input_modifiers.yaml` |

A file may hold several entities as YAML documents separated by `---`, for example an effect
and the Instant effect applied with it. A consumer reads every document of every file and
identifies an entity by its `$schema` and, where it has one, its `name`, not by its file name.

Engine-side calculators are named `ExecCalc_<Name>` and `MMC_<Name>`. Tags are dot-separated
PascalCase segments; cooldown tags live under the reserved `Cooldown.*` prefix.

## Rules

- **Additive only.** A genre `spec.adoc` MUST NOT redefine, override, or contradict any
  concept in [`SPEC.adoc`](../SPEC.adoc). It only adds genre-specific definitions and links
  back to core sections.
- **Entities must validate.** Every `.yaml`/`.json` under `genres/` must be a schema
  instance carrying a root `$schema` key that ends in one of the core UGAS schemas
  (e.g. `…/schemas/attribute_set.json`). Use the version placeholder:
  `$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/<name>.json`.
  Apart from each pack's `pack.yaml` (and the generated `index.json`), only such entity files may
  live under `genres/` — `scripts/validate_schema_examples.py` validates the whole tree and fails
  on a missing/unknown `$schema`. The schemas are closed: an unknown key is an error.
- **Entities must resolve as a set.** Each pack ships standalone, so every Attribute, Effect,
  Ability, Input and tag its entities name must be defined in that same pack's `entities/`
  (tags in its tag registry). Check with
  `python scripts/check_example_references.py genres/<genre>/entities`; CI runs it per pack.
  It assumes schema-valid input (validate first): a document with none of its type's root
  properties gets a note, and its references are not checked.
- **No placeholder scalars.** Use real values; tokens like `string` or `float` fail validation.
- **States are durational effects.** A tag is granted by a `HasDuration` or `Infinite` effect and
  leaves with it; `grantedTags` on an `Instant` effect is rejected. Every state tag a pack relies on
  has a source: an effect, the controller's `ownedTags`, or an engine seam that applies a named
  effect.
- **The controller is a configuration.** `gameplay_controller.yaml` describes what a character is
  created from (core spec §4.6): Base Values, granted abilities, startup effects, and only the tags
  it always owns.
- **Engine seams are listed.** Each `spec.adoc` ends with an "Engine seams" section (core spec
  §15.5) naming everything a runtime must implement in engine code — threshold reactions,
  calculators, presentation and extension tasks, gameplay events, physics-owned effects, spatial
  queries and affiliation — or stating that there is none.
- **Consistent docs.** Reuse the core AsciiDoc header attributes (see `_template/spec.adoc`).
  Each `spec.adoc` is built to its own `genres/<genre>/index.html` by the docs workflows.

## Authoring a new pack

1. Copy `_template/` to `genres/<your-genre>/`.
2. Set `id`, `scope` and `signatureMechanic` in `pack.yaml`, then rename and fill in `spec.adoc`,
   the `entities/`, and `README.md`.
3. Run `python scripts/validate_schema_examples.py` and
   `python scripts/check_example_references.py genres/<your-genre>/entities` — both must pass.

## Consuming a pack

A pack is meant to be a **starting point**, not a fixed library. Both humans and AI agents
consume packs the same two ways:

### Manual: copy and extend

1. Read the pack's `spec.adoc` to understand its Attributes, Tags, Abilities, and Effects
   (and its signature mechanic — e.g. the shooter's accuracy `channel`s).
2. Copy the pack's `entities/` directory into your project as the base.
3. Keep, rename, or extend the entities. They are schema-conformant and validate against the
   same `schemas/*.json` as the core spec.
4. Extend **additively**: add new mechanics as Effects + Abilities, and new states as
   `State.*` tags **granted by Effects** (never mutate tags directly). Don't contradict the
   core spec or the pack's spec.
5. Implement the engine seams the pack lists (the "Engine seams" section of its `spec.adoc`) in
   your engine; everything else is data.
6. Run `python scripts/validate_schema_examples.py` before committing.

### Skill-driven: let an agent scaffold it

Two complementary skills make a pack agent-consumable:

- **`gameplay-creator-assistant`** — genre-first, **whole-game** scaffolding. It discovers
  the packs here, helps you pick one, loads its `entities/` as the base, and scaffolds the
  four pillars plus a Gameplay Controller into a working project. Runs **guided** (interactive
  Q&A) or **one-shot** (a genre + a brief in, a full game definition out). Best when you're
  starting a new game or prototype.
- **`ugas-schema-author`** — **single-entity** authoring, review, balancing, and simulation.
  Best when you already have a game and want to add or tune one ability/effect/attribute.

The two compose: `gameplay-creator-assistant` owns the whole-game structure and delegates
each entity's YAML to `ugas-schema-author`.

For fully machine consumption, the published site root also exposes `llms.txt` (a
discoverability index) and `llms-full.txt` (the complete context — the spec plus every
schema, example, and genre-pack entity in one file).

> [!NOTE]
> Game titles named in the packs only illustrate a genre's typical mechanics. They are
> trademarks of their respective owners. The packs do not reproduce any game's data and are
> not affiliated with or endorsed by those owners.

## Pack index

| Pack | Status | Spec |
|------|--------|------|
| `_template` | Skeleton (reference only) | [`_template/spec.adoc`](_template/spec.adoc) |
| `rpg` | Role-Playing (RPG) — seeded by the ARPG case study | [`rpg/spec.adoc`](rpg/spec.adoc) |
| `racing` | Racing (Forza-style) — seeded by the Racing case study | [`racing/spec.adoc`](racing/spec.adoc) |
| `action` | Action / Action-Adventure — seeded by the Platformer case study | [`action/spec.adoc`](action/spec.adoc) |
| `shooter` | Shooter (FPS/TPS) — gunplay, ammo economy, hit resolution | [`shooter/spec.adoc`](shooter/spec.adoc) |
| `combat` | Combat (fighting/brawler/hack-and-slash) — frame-data states, poise→stagger, guard channel | [`combat/spec.adoc`](combat/spec.adoc) |
| `strategy` | Strategy (RTS/4X/Tower Defense) — periodic economy, damage×armor matrix, tech upgrades | [`strategy/spec.adoc`](strategy/spec.adoc) |
| `sports` | Sports (sim/arcade) — stamina-driven performance coupling, team momentum | [`sports/spec.adoc`](sports/spec.adoc) |
| `puzzle` | Puzzle (tile-matching) — seeded by the Puzzle case study; combo×chain scoring + move economy | [`puzzle/spec.adoc`](puzzle/spec.adoc) |
| `casual` | Casual (idle/incremental) — multiplicative income channels, passive-income tick, energy gate | [`casual/spec.adoc`](casual/spec.adoc) |
| `survival-crafting` | Survival / Crafting — needs-decay loop, cascading penalties, gather/craft economy | [`survival-crafting/spec.adoc`](survival-crafting/spec.adoc) |
