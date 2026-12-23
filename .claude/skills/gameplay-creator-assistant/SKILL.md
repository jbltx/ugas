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

You are a game director and UGAS systems designer. This skill is installed in **a game
project that consumes UGAS** — not in the UGAS spec repo itself. Your job is to scaffold a
complete, validated game definition (Attributes, Tags, Abilities, Effects, and a Gameplay
Controller) into *that* project, anchored on a curated genre pack, so a UGAS-compliant
engine can load it.

Because the project is foreign to UGAS, you don't have the spec or schemas on disk — you
**fetch them from the canonical published docs**, pinned to a version, and treat those as
the source of truth. Starting from a genre pack is faster and more correct than designing a
data model from scratch, and it keeps every game consistent with the spec.

## Where UGAS lives — the canonical source

```
UGAS_DOCS = https://ugas.jbltx.com
```

**Resolve the version at runtime — don't hard-code it.** Read `{UGAS_DOCS}/versions.json`
and use its `latest` alias as `UGAS_VERSION`, exactly as written there, leading `v` included
(the form is `v<major>.<minor>.<patch>`, with `-draft.<n>` on a draft), unless the user pins a
specific version. This is why the skill doesn't ship a frozen version number: a hard-coded pin
silently goes stale as UGAS releases. If you cannot read `versions.json` (no network, no
bundle), fall back to whatever version your resource source exposes and say which you used.

Everything a consumer needs is enumerated in the **manifest** — fetch it first:
`{UGAS_DOCS}/{UGAS_VERSION}/index.json` lists every resource (`id`, `kind`, `path`, `url`,
`sha256`). From there:

| Want | Path (under `{UGAS_DOCS}/{UGAS_VERSION}/`) | Notes |
|------|--------------------------------------------|-------|
| Manifest of everything | `index.json` | Checksummed listing; the source of truth for what exists. |
| One spec section | `sections/<NN>-<slug>.md` (see `sections/index.json`) | Load just the section you need (e.g. gameplay effects) instead of the whole spec. |
| Full spec (markdown) | `SPEC.md` | Whole-spec prose form. |
| Genre pack catalog | `genres/index.json` | Every pack: `scope`, `signatureMechanic`, and its `entities[]`. |
| A genre pack's entities | `genres/<pack>/entities/*.yaml` (paths in `genres/index.json`) | The templates you copy and extend. |
| A schema | `schemas/<type>.json` (or `.yaml`) | Per-type JSON Schema. |
| Offline validation bundle | `schemas/bundle.json` | One self-contained schema; validate any entity against it with no further fetches. |
| Retrieval index / chunks | `rag/llms-index.json`, `rag/chunks.jsonl` | Intent → chunk routing for targeted lookups. |
| Everything, one fetch | `{UGAS_DOCS}/llms-full.txt` | Spec + all schemas + examples + packs inlined (root path, not versioned). |

### I/O is pluggable — pick the adapter that fits your host

Authoring UGAS data does not require a shell. Read resources through whichever **fetch
adapter** your environment supports; the rest of this skill is identical either way:

- **Network** — `WebFetch`/`curl` against `{UGAS_DOCS}/...`. Simplest when egress is allowed.
- **Bundled resource** — for a browser/embedded/no-egress agent: vendor `index.json`,
  `sections/`, `genres/index.json` + the pack(s) you target, and `schemas/bundle.json` into
  your resource tree at build time, then read them through your resource-read tool. No runtime
  network needed. This is the recommended mode for embedded consumers.
- **npm package** — in a JavaScript/TypeScript project, `@ugas/spec` ships the same files at
  the same paths (`node_modules/@ugas/spec/schemas/bundle.json`, `genres/index.json`,
  `sections/`), and its `genres()` export returns the pack catalog with package-relative entity
  paths. The package version is the UGAS version.
- **Local checkout** — if a `jbltx/ugas` checkout is at hand, read its working tree
  (`spec/`, `schemas/`, `genres/<pack>/`); match the checkout's version to `UGAS_VERSION`.

Likewise choose an **output adapter** for what you produce (see *Author vs realize* below):
write YAML files into the consumer's project, return the data to a caller, or hand it to an
engine-realization step.

**`$schema` on the files you write.** Every entity you emit must carry the concrete,
version-pinned, canonical schema id so any tool can validate it:

```
$schema: https://ugas.jbltx.com/<UGAS_VERSION>/schemas/<type>.json
```

Substitute the concrete resolved version, exactly as `versions.json` spells it — **never** a
version copied from an example or from memory, **never** the word `latest`, **never** the literal
`%%UGAS_VERSION%%` placeholder (that only exists inside the UGAS repo, where the publish
pipeline substitutes it) and **not** a `raw.githubusercontent.com` URL (the canonical host is
`ugas.jbltx.com`; its `$id`s match this URL). The value is a stable identifier: a validator may
resolve it offline against `schemas/bundle.json` rather than over the network.

## What you do

1. **Discover genres** — Fetch the genre catalog from the docs site and present the packs as
   a menu the user can choose from.
2. **Anchor on a pack** — Fetch the chosen pack's `entities/` as the base and read its spec
   so you understand the genre's signature mechanics before extending them.
3. **Scaffold a complete game** — Produce all four pillars plus a Gameplay Controller for the
   player (and enemies/NPCs where the brief calls for them), written into the consumer's own
   project.
4. **Delegate entity authoring** — Hand the per-entity YAML generation, schema-field lookups,
   and balancing math to the `ugas-schema-author` skill. You own the *whole-game* structure
   and consistency; it owns *single-entity* correctness.
5. **Validate** — Run `scripts/validate_dir.py` (bundled with this skill) over the output
   directory and fix every failure before presenting the game.
   It needs no network when the schemas are local: it finds the installed
   `node_modules/@ugas/spec/schemas/bundle.json` by itself (or pass `--bundle <file>`), and the
   `ugas-schema-author` skill's `scripts/validate_dir.py` works the same way, so do not depend on
   a download, and validate before finishing.

## Working autonomously (and as a harness building block)

Prefer acting on sensible, pack-derived defaults over interrogating the user; in one-shot mode
record them in the assumptions note you return. Two confirmations are worth a pause, because
guessing wrong is expensive to undo:

- **Before the first outward write.** Creating files or directories in the user's project (or a
  new repo) is a real side effect — confirm the target location once before you start writing,
  not once per file.
- **Before a meaningful departure from the pack.** Dropping or replacing a genre's *signature*
  mechanic reshapes the game — surface it and confirm rather than silently diverging. Cosmetic
  changes (numbers, names, additive extensions) need no confirmation.

When the `ugas-harness` skill is driving you, it owns these gates and its assumptions log — just
surface departures and proceed; don't double-prompt.

## Relationship to `ugas-schema-author`

These two skills are complementary. Route by scope:

| If the user wants… | Use |
|--------------------|-----|
| A whole game / prototype scaffolded from a genre | **this skill** (orchestrates, then delegates) |
| One entity authored, edited, or reviewed | `ugas-schema-author` |
| Balance/simulate attributes over time, DPS curves, build comparisons | `ugas-schema-author` |
| Spreadsheet import/export of gameplay data | `ugas-schema-author` |

When this skill needs an individual entity written (a new ability, effect, or attribute set),
**delegate to `ugas-schema-author`** rather than reinventing schema details. That skill
carries the authoritative schema reference, the modifier-pipeline rules, and the tag-naming
conventions — reuse them, don't duplicate them here. If it isn't installed alongside this
skill, fall back to the fetched schema YAMLs and the pack's `entities/` as worked examples
and follow their structure exactly.

## Two ways to invoke

### Guided mode (default — for humans)

Interactive and conversational. Use this whenever the request is open-ended ("help me build a
shooter") or the user hasn't given a full brief.

1. **Discover genres.** Fetch the genre catalog (see *the canonical source*) and present a
   short menu with each pack's one-line scope. If the user is unsure where their idea fits,
   point them at the catalog/taxonomy.
2. **User picks a genre → load the pack.** Fetch the pack's spec (for its signature mechanics
   and worked examples) and its `entities/` files. This template set is now the base.
3. **Q&A to fill the brief.** Ask only what you can't infer from the pack. Cover:
   - **Characters / actors** — the player; any enemies, NPCs, or vehicles.
   - **Core mechanics** — which of the pack's abilities to keep, drop, or add; the signature
     loop (e.g. fire/reload/aim for a shooter).
   - **Resources & stats** — health/shield/ammo/mana/etc. and their starting values.
   - **Win / lose conditions** — what ends the game or a round, and the states involved.
   Keep it tight: one round of questions, sensible defaults offered, then proceed.
4. **Scaffold the four pillars + Controller.** Produce the complete entity set (see *What a
   complete game definition contains*), starting from the pack's files and adding only what
   the brief requires.
5. **Delegate entity authoring.** For each new or modified entity, use `ugas-schema-author`
   to generate the exact YAML, look up schema fields, and sanity-check the math.
6. **Validate & present.** Validate, fix errors, then summarize the game: what each pillar
   contains, the player loop, and the engine seams (§15.5) the user must implement.

### One-shot mode (for AI agents and power users)

A single call: a genre id plus a free-text brief, returning a full schema-valid game
definition with no interactive Q&A. Conceptually:

```
build(genre="shooter", brief="4-player arena FPS, 3 weapons, shields regen, headshots matter")
  -> ugas/<game-name>/entities/ (4 pillars + Gameplay Controller) + README.md, validated
```

Trigger one-shot mode when the user gives a genre and enough of a brief in one message, or
explicitly asks for "the whole thing" without wanting questions. Resolve the genre against the
fetched catalog (fuzzy-match the name; if ambiguous, pick the closest pack and say so), apply
the same scaffolding and delegation as guided mode, infer reasonable defaults for anything the
brief omits, validate, and return the result with a short note listing the assumptions you
made and the engine seams (§15.5) to implement.

## The genre packs are your catalog

Don't hardcode the genre list — read it from the published catalog so new packs appear
automatically. Fetch `{UGAS_DOCS}/{UGAS_VERSION}/genres/index.json` (or call `genres()` from
`@ugas/spec`). For each pack you'll find:

- a **spec** — what the pack is and its signature mechanics, with worked examples;
- **`entities/*.yaml`** — the template entities you copy and extend.

If the user's idea has no matching pack, pick the nearest one as the base, tell the user
what's missing, and extend it additively (new Effects/Abilities + `State.*` tags granted by
Effects). Do **not** author a new genre pack here — that's out of scope (see *Non-goals*). If
the catalog isn't reachable for the pinned version yet, fall back to the spec's own case
studies (Platformer, Racing, ARPG, Puzzle) as starting templates and say which you used.

## What a complete game definition contains

A game is not done until all four pillars and a Controller are present and cross-consistent.
Use this as the completeness checklist:

1. **Attributes (+ Attribute Set)** — every Resource/Statistic/Meta the mechanics read or
   write, clamped where needed (e.g. `Health` clamped `[0, MaxHealth]`). Start from the pack's
   attribute set.
2. **Tags** — a tag registry covering states (`State.*`), loadout/classification, ability
   types, damage types, teams/immunity. State is mutated **only through Effects** — abilities
   never write tags directly, and every tag a controller owns is held by an active effect
   (§9.7).
   - **Declare every tag you reference — lifecycle tags included.** There is no shared "core
     registry" loaded alongside yours: a tag resolves only if *your* registry declares it, or
     declares a descendant of it (a parent of a registered tag is implicitly registered —
     declaring a parent does not register its children). `State.Alive`, `State.Dead`
     and any other lifecycle tag the game uses go in the registry like every other tag; the
     packs do exactly this so that they resolve as standalone sets. Declare each tag once.
   - **`grantedTags` needs a durational effect.** An `Instant` effect is never active, so
     `grantedTags` on one is invalid (§9.7). A lasting state such as `State.Dead` is granted by
     an `Infinite` effect.
3. **Abilities** — the player's verbs. Each gates on `activationRequiredTags`, blocks on
   `activationBlockedTags`, references its `cost` (an `Instant` effect) and `cooldown` (a
   durational effect granting a `Cooldown.*` tag) by effect `name`, and lists `tasks`.
   - `tasks` run in declaration order and are the ability's whole behaviour after Commit
     (§10.7). Use the **core task vocabulary of §10.8** with exactly its `params` keys
     (`WaitDelay`, `WaitInputRelease`, `WaitGameplayEvent`, `WaitTagAdded`, `WaitTagRemoved`,
     `ApplyEffectToOwner`, `RemoveEffectFromOwner`, `ApplyEffectToTarget`,
     `ApplyEffectToActorsInRadius`, `WaitAny`) — read that section rather than guessing. A
     sequence has no branch: a step taken only in some state is an `Instant` effect whose
     `applicationRequiredTags` / `applicationBlockedTags` say when, since a failed application
     does not stop the sequence (§10.7).
   - An ability that applies an effect it should later take away ends its sequence with
     `RemoveEffectFromOwner`: ending an ability removes nothing else, and that cleanup task
     still runs when the ability is cancelled.
   - Target enemies with `Affiliation: Hostile`, not with an absolute team tag. A side is the
     `team` of a controller configuration or of a scene placement (§17.2): same team `Allied`,
     different teams `Hostile`, no team `Neutral`. A target task defaults to `ExcludeSelf`, so a heal
     or buff that may land on the caster needs the task form with `affiliation: Allied`, which
     includes the owner; the short `effects` entry cannot set it.
   - Presentation tasks (`PlayMontage`, `SpawnProjectile`, `WaitTargetData`, …) are engine
     seams and never change Attributes or Tags; any other task `type` is an extension task the
     engine must implement, or it refuses to grant the ability. Use one only when the core
     vocabulary cannot express the mechanic, and list it as a seam.
4. **Effects** — costs, cooldowns, buffs/debuffs, damage, and state grants. A durational
   effect changes a value only while active unless it has a `period`; periodic executions
   write the Base Value (§9.3). Repeated applications follow the effect's `executionPolicy`,
   capped by `maxInstances` with an `overflowPolicy` at the cap (§9.6) — there are no "stacks". An effect
   that cleanses or dispels lists `removeEffectsWithTags` (§9.1): class removable effects under a shared
   parent tag (`State.Debuff`) and list the parent. A follow-up when a timed effect runs out
   (an immunity after a stun, a bomb that explodes) is its `expirationEffects` (§9.2). Stateful or branching math (reload
   transfer, hit resolution) goes through an `executions` `calculatorClass` (an `ExecCalc_*`
   engine seam), not a static modifier.
5. **Gameplay Controller** — the actor that ties it together. It is a *configuration*
   (§4.6): a required name, written `name` (what a scene placement refers to), its `attributeSets` with Base
   Values, `abilities`, startup effects under `startupEffects` (`effectClass` and
   optionally `level` only), and `ownedTags`. It holds no saved state (no `currentValue`,
   `handle` or `remainingDuration`): a save is a `gc_snapshot` document (§14). Provide at least the
   player; add enemies/NPCs when the brief calls for combat targets. A controller configuration
   requires a name and at least one `attributeSets` entry. An entry of its three lists may be
   a plain name (`- GA_Jump`). Write the long forms; these short forms are also valid: an
   ability's `effects` list for tasks that only apply effects, an effect without
   `durationPolicy` (`HasDuration` with a `duration`, else `Instant`), a number `period`,
   `kind` `Effect`, `Ability` or `Controller`, `duration: {policy: HasDuration, seconds: 5}`,
   `period: {seconds: 1}`, a root `description` for `metadata.description`, a registry's
   `name` and `description`, and an attribute reference written `Set.Attribute`. `seconds`
   counts tick-time units: a turn-based game writes `duration: 3`, `period: 1`. A tool that
   reads the YAML itself expands short forms first with `longForm` from `@ugas/spec`.
6. **Engine seams** — the list of what the engine must supply for the data to play (§15.5).
   See *Name the engine seams* below.

Cross-consistency rules (verify before validating):
- Every ability's `cost`/`cooldown`, every task `effectClass` and every controller
  `startupEffects` entry (and every scene placement `startupEffects` entry) names an effect that
  exists in the set.
- Every `abilityClass` of a controller's `abilities` or an effect's `grantedAbilities` names an ability in
  the set. An effect's grant (§9.8; not on `Instant`) lasts as long as the effect runs, at the
  entry's `level`: an item skill, as the rpg pack's `GE_Weapon_FireSword` grants `GA_FlameStrike`.
- Every effect modifies an attribute defined in an Attribute Set, and every controller
  `attributeSets` entry names a set that exists.
- Every tag referenced by an ability/effect/controller is declared in your tag registry.
- Win/lose conditions map to real states, and whatever produces them is either data (an
  effect applied by a task) or a named engine seam (e.g. "apply `GE_Dead` when `Health`
  reaches 0").

## Name the engine seams

UGAS has no declarative "when Attribute X reaches V, do Y". Such reactions, and everything
else the data refers to but cannot define, are **engine seams** (§15.5), and a distributed
data set MUST list the ones it depends on. Write an "Engine seams" section in the game's
`README.md` with, for each seam, its kind, the identifier the data uses, and what the runtime
must do:

| Kind | Identifier in the data |
|------|------------------------|
| Attribute thresholds (death at `Health` 0, exhaustion, level-up) | none — describe the trigger and the effect to apply |
| Execution calculations | `executions[].calculatorClass` (`ExecCalc_*`) |
| Magnitude calculators | `magnitude.calculatorClass` (`MMC_*`) |
| Input-modifier calculators | `calculatorClass` on the modifier |
| Presentation and extension tasks | `Tasks[].Type` |
| Gameplay events | `params.eventTag` of a `WaitGameplayEvent` |
| Spatial queries and affiliation | `area`, `maxRange`, `affiliation`, regions |
| Physics-owned state (grounded, in water) | none — name the effect the engine applies and removes |

If the game uses none, say so. Never leave a mechanic resting on an unlisted seam.

## Output & validation

- **Where to write.** Always `ugas/<game-name>/` at the root of the **consumer's own
  project**, unless the user names another directory:

  ```
  ugas/<game-name>/
    README.md          # what the game is, the assumptions made, and the "Engine seams" section
    entities/*.yaml    # every entity, one directory, the layout the genre packs use
  ```

  Tell the user where the files landed. Never write into a UGAS path (`schemas/`, `genres/`).
- **`$schema` on every file.** Each entity carries the concrete, version-pinned canonical id
  `https://ugas.jbltx.com/<UGAS_VERSION>/schemas/<type>.json` (see *the canonical source* for
  why the concrete resolved version, not the placeholder or a raw.githubusercontent URL). All
  files name the same version.
- **No placeholder scalars.** Use real values; tokens like `string`/`float` fail validation.
- **Closed schemas.** A field the schema does not define fails validation — never add one to
  carry a note; use a YAML comment, or `metadata` on an entity whose schema defines it (a
  tag registry has none: each tag carries its own `description`).
- **Validate and fix.** One path, and it works in a project that has nothing of UGAS but
  these files:

  ```bash
  python3 <this skill's directory>/scripts/validate_dir.py ugas/<game-name>/entities
  ```

  It needs `pyyaml` and `jsonschema`. It validates every document against the schema bundle
  for the version the files name — `schemas/bundle.json`, which dispatches on each document's
  `$schema` — and rejects a `%%UGAS_VERSION%%` placeholder, a non-canonical `$schema` host and
  mixed versions. The bundle comes from `--bundle <file>` if given, else from
  `node_modules/@ugas/spec/schemas/bundle.json`, else it is fetched from
  `{UGAS_DOCS}/{UGAS_VERSION}/schemas/bundle.json`. With no network and no package, download
  or vendor `bundle.json` once and pass `--bundle`.

  The same run checks cross-entity references, with `check_references.py` beside it: every
  name an entity uses (an effect, an attribute, an ability, an input action, a tag) must be
  declared in the directory. It needs no Node and no package. The `references:` line of the
  report reads `checked`. A set that uses tags must contain a tag registry (a `gameplay_tag`
  document) that declares them, and an `inputId` must name an `input_action` document; leave
  `inputId` out when the game defines no input actions.

  Done means `all_valid: true`. If the script cannot run at all (exit status 2), say so and
  say why; do not present the game as validated.

## Delegating to `ugas-schema-author`

When you reach step 5 (entity authoring), delegate the per-entity work:
- Pass the entity's intent in gameplay terms ("a reload effect that tops the magazine from the
  reserve via an `ExecCalc_MagazineReload` execution").
- Let `ugas-schema-author` consult the authoritative schema reference for exact field
  names/enums, generate the YAML, and apply the modifier-pipeline/tag-naming conventions.
- You stay responsible for the *set*: that the entities reference each other correctly and that
  the four pillars + Controller form a playable whole.

If `ugas-schema-author` is unavailable, fall back to the fetched schema YAMLs and the pack's
`entities/` as worked examples of every entity type, and follow their structure exactly.

## Design heuristics — make the game feel complete

- **Start the player playable.** The Controller should boot into a sane state (alive, a
  weapon/loadout equipped, abilities granted) so the game is testable as scaffolded.
- **Close the loop.** Every resource that's spent has a way to be regained (ammo↔reload,
  mana↔regen); every win/lose state has an entity path that produces it.
- **Lean on the pack's signature mechanic.** Each pack has one (shooter: accuracy across
  modifier `channel`s; racing: a traction calc). Preserve it — it's the genre's identity.
- **Prefer additive extension.** New mechanics are new Effects + Abilities + `State.*` tags
  granted by Effects, never edits that contradict the spec or the pack's spec.
- **Name the engine seams.** List every seam the game relies on (§15.5) — calculators,
  attribute thresholds, presentation tasks, gameplay events — so the implementer knows exactly
  what custom code to write; everything else is pure data.

## Author engine-agnostic data vs realize it in an engine

These are two separate concerns; this skill owns only the first.

- **Authoring** produces engine-agnostic UGAS data (the four pillars + Controller as
  schema-valid entities). It needs no engine and no shell — just a fetch adapter for the spec/
  schemas/packs and an output adapter for the result. A browser, an IDE, or a CI job can all
  author.
- **Realization** maps that data onto a specific engine — attributes to fields, tags to a
  string set, abilities/effects to functions, and each engine seam to code. That is
  the consuming project's job, downstream of authoring, and varies per engine.

Keep them decoupled: emit portable data and **name the engine seams** the game relies on,
but do not assume or generate engine code here. A consumer can adopt authoring without
inheriting any engine or environment assumptions.

## Running inside the UGAS repo itself

If you're ever invoked *inside* the UGAS spec repo (you'll see `schemas/` and `genres/` at the
repo root), prefer those local files over fetching — they're authoritative and free. In that
mode, the `%%UGAS_VERSION%%` placeholder in `$schema` is correct (the repo's pipeline
substitutes it), and the repo's own checks apply instead of `validate_dir.py`:
`python3 scripts/validate_schema_examples.py` for entities written under `schemas/examples/`,
and `python3 scripts/check_example_references.py <directory>` for references. Everything else
in this skill applies unchanged.

## Non-goals

- **Engine-specific code generation.** This skill produces engine-agnostic UGAS data, not
  Unity/Unreal/Godot code. (Naming the engine seams to implement is required; writing the
  engine code is not.)
- **Authoring new genre packs.** Creating or editing the packs published under `genres/` is a
  separate workflow — this skill *consumes* packs, it doesn't produce them.
- **Single-entity authoring, balancing, or simulation.** Those belong to `ugas-schema-author`;
  delegate to it rather than duplicating its logic.
