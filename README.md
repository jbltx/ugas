# Universal Gameplay Ability System (UGAS)

> An open, executable specification for gameplay mechanics that humans and AI agents can author, test, and run across game engines.

## Overview

UGAS writes gameplay as data: attributes, tags, effects, abilities and controllers, in YAML or JSON.
JSON Schemas validate that data.
Conformance corpora say what a runtime must do with it, as executable scenarios with expected observations.
So the same files can be checked without an engine, then run in one.

## What exists today

- [SPEC.adoc](SPEC.adoc): the specification.
- [schemas/](schemas/): JSON Schemas for every entity file.
- [conformance/](conformance/): [core](conformance/core/README.md) (one controller over time), [engine](conformance/engine/README.md) (several controllers, abilities, scenes), [behavior](conformance/behavior/README.md) (prediction, deterministic RNG, async activation), and [valid](conformance/valid/) and [invalid](conformance/invalid/) schema fixtures.
- [genres/](genres/README.md): genre packs with extra specs and ready-to-use templates.
- [.claude/skills/](.claude/skills/): authoring skills for agents, `ugas-schema-author`, `gameplay-creator-assistant` and `ugas-harness`.
- [`@ugas/spec`](https://www.npmjs.com/package/@ugas/spec): the spec, schemas, corpora, genre packs and skills as an npm package, with TypeScript types and a cross-entity reference checker.
- [ugas-js](https://github.com/jbltx/ugas-js): a headless TypeScript runtime ([`@ugas/runtime`](https://www.npmjs.com/package/@ugas/runtime)) with a three.js viewer, sample games and deterministic playtests.
- [ugas-unity](https://github.com/jbltx/ugas-unity): a Unity implementation driven by data authored as ScriptableObjects.
- [ugas-benchmark](https://github.com/jbltx/ugas-benchmark): a benchmark of coding agents that build gameplay with UGAS, graded on behaviour.

Both runtimes run the conformance corpora of this repo.

## Repository layout

- `SPEC.adoc` and `spec/`: the specification text, one folder per part.
- `schemas/`: the JSON and YAML schemas, with examples.
- `conformance/`: the conformance corpora.
- `genres/`: the genre packs.
- `evals/`: authoring tasks with reference solutions.
- `.claude/skills/`: the authoring skills.
- `packages/spec`: the `@ugas/spec` npm package, built from the folders above.
- `packages/js`: the TypeScript runtime `@ugas/runtime` and the viewer.
- `packages/unity`: the Unity runtime, a UPM package.
- `packages/benchmark`: the benchmark harness.
- `scripts/`: checks, builds and version tooling.
- `docs/`: notes for consumers of the published files.
- `docs-site/`: the landing page of the docs site.

## Key Features

- **Four pillars**: attributes (numeric state), tags (semantic state), abilities (behaviour) and effects (mutations).
- **Base and current values**: permanent changes go to the base value, temporary modifiers to the current value.
- **Execution policies**: `RunInParallel` (default), `RunInSequence` and `RunInMerge` decide how several instances of the same effect interact.
- **Networking**: client-side prediction and server reconciliation are part of the spec.

## Documentation

| Document           | Description                              |
|--------------------|------------------------------------------|
| [SPEC.adoc](SPEC.adoc) | Full technical specification             |
| [genres/](genres/README.md) | Genre packs: per-genre additional specs + ready-to-use templates |
| [docs/CONSUMING.md](docs/CONSUMING.md) | Consuming UGAS programmatically: manifests, pre-chunked spec, offline schema bundle, and the vendoring playbook |

### Spec diagrams

Write diagrams in `[source,mermaid]` AsciiDoc blocks, including `accTitle` and
`accDescr` for accessibility. The shared [docinfo.html](docinfo.html) renders them
with pinned Mermaid 11.12.1 in the HTML spec, including PR previews and releases.
Build locally with `asciidoctor SPEC.adoc -o /tmp/ugas-spec.html` and open the result
in a browser. Rendering requires JavaScript and access to jsDelivr; if Mermaid
cannot load, the diagram source remains visible.

The DocBook/Pandoc export preserves these blocks as fenced `mermaid` source in
`SPEC.md`, `llms-full.txt`, and the generated section files used by the npm package.

## Using the npm package

Each spec release is published to npm as [`@ugas/spec`](https://www.npmjs.com/package/@ugas/spec)
at the same version (`@ugas/spec@<version>` is UGAS `v<version>`). Drafts go out under the
`next` dist-tag.

```sh
npm install @ugas/spec@next
```

```ts
import { VERSION, SCHEMA_IDS, schemas, bundle, files, checkReferences } from '@ugas/spec';
import type { GameplayEffect, EntityByType } from '@ugas/spec';

VERSION;                          // '<version>'
SCHEMA_IDS.gameplay_effect;       // 'https://ugas.jbltx.com/v<version>/schemas/gameplay_effect.json'
files({ kind: 'spec-section' });  // [{ path: 'sections/05-attributes.md', sha256, ... }, ...]
checkReferences([{ path: 'damage.yaml', entity }]); // [{ path, message }] for each dangling reference
```

- The files are the ones the site publishes, at the same relative paths: `schemas/`
  (with `bundle.json`), `sections/`, `genres/`, `conformance/`, `rag/` and the `index.json`
  manifest. Import them by subpath, e.g. `@ugas/spec/schemas/bundle.json`.
- The TypeScript types are generated from the JSON schemas, one per entity type.
- `checkReferences` is a port of [`scripts/check_example_references.py`](scripts/check_example_references.py);
  a parity test runs both on the examples, the genre packs and the Python fixtures. Both assume
  schema-valid input, so validate first; a typed document with none of its type's root
  properties (an old PascalCase document) gets a note, not an error.

The package lives in [`packages/spec/`](packages/spec/README.md); [RELEASING.md](RELEASING.md)
covers how it is published.

## Schema Definitions

| Schema Path                                   | Description                              |
|-----------------------------------------------|------------------------------------------|
| [schemas/gameplay_controller.yaml](schemas/gameplay_controller.yaml) | Gameplay Controller Interface Schema Definition |
| [schemas/attribute_set.yaml](schemas/attribute_set.yaml) | Attribute Set Schema Definition (an Attribute is a member of a set) |
| [schemas/gameplay_effect.yaml](schemas/gameplay_effect.yaml) | Gameplay Effect Schema Definition |
| [schemas/curve.yaml](schemas/curve.yaml) | Curve Schema Definition (a table a magnitude reads at the effect's level) |
| [schemas/gameplay_ability.yaml](schemas/gameplay_ability.yaml) | Gameplay Ability Schema Definition |
| [schemas/gameplay_tag.yaml](schemas/gameplay_tag.yaml) | Gameplay Tag Schema Definition |
| [schemas/input_action.yaml](schemas/input_action.yaml) | Input Action Schema Definition |
| [schemas/input_action_set.yaml](schemas/input_action_set.yaml) | Input Action Set Schema Definition |
| [schemas/input_mapping.yaml](schemas/input_mapping.yaml) | Input Mapping Schema Definition |
| [schemas/input_modifier.yaml](schemas/input_modifier.yaml) | Input Modifier Schema Definition |
| [schemas/scene.yaml](schemas/scene.yaml) | Scene Composition Schema Definition |
| [schemas/gc_snapshot.yaml](schemas/gc_snapshot.yaml) | GC Snapshot Schema Definition (a save of one controller, written by a runtime) |
| [schemas/world_save.yaml](schemas/world_save.yaml) | World Save Schema Definition (a save of a whole world, written by a runtime) |

| Example Path                                   | Description                              |
|-----------------------------------------------|------------------------------------------|
| [schemas/examples/vital_stats_attribute_set.yaml](schemas/examples/vital_stats_attribute_set.yaml) | Example Attribute Set: Health bounded by MaxHealth |
| [schemas/examples/spellcasting_attribute_set.yaml](schemas/examples/spellcasting_attribute_set.yaml) | Example Attribute Set with static bounds, registered by one controller only |
| [schemas/examples/damage_effect.yaml](schemas/examples/damage_effect.yaml) | Example Gameplay Effect Definition |
| [schemas/examples/damage_by_level_curve.yaml](schemas/examples/damage_by_level_curve.yaml) | Example Curve: the damage of that effect by level |
| [schemas/examples/mana_cost_effect.yaml](schemas/examples/mana_cost_effect.yaml) | Example ability Cost Effect |
| [schemas/examples/fireball_cooldown_effect.yaml](schemas/examples/fireball_cooldown_effect.yaml) | Example ability Cooldown Effect |
| [schemas/examples/fireball_ability.yaml](schemas/examples/fireball_ability.yaml) | Example Gameplay Ability Definition |
| [schemas/examples/tag_registry.yaml](schemas/examples/tag_registry.yaml) | Example Gameplay Tag Registry Definition |
| [schemas/examples/onfoot_actions.yaml](schemas/examples/onfoot_actions.yaml) | Example Input Actions for the OnFoot set |
| [schemas/examples/mouse_sensitivity_modifier.yaml](schemas/examples/mouse_sensitivity_modifier.yaml) | Example Input Modifier |

## Core Concepts

### Gameplay Controller (GC)

The central hub managing an Actor's gameplay state. The GC is the authoritative container for Attributes, Tags, Abilities, and Effects.

### Attributes

Numeric values representing quantitative state (Health, Mana, Strength). Implements the dual-value pattern:

$$V_{current} = \max\left( V_{min},\ \min\left( V_{max},\ \left( V_{base} + \sum a_i \right) \times \prod_{c \in C} \left(1 + \sum_{k \in c} (f_k - 1)\right) + \sum b_l \right) \right)$$


### Gameplay Tags

Hierarchical semantic labels for state representation:

```
State.Debuff.Stunned.Magic
Ability.Type.Melee.Slash
DamageType.Physical.Blunt
```

### Gameplay Effects

The ONLY authorized mechanism for modifying attributes or tags. Three duration policies:

- **Instant**: Permanent Base Value changes
- **HasDuration**: Temporary changes with expiration
- **Infinite**: Temporary changes until explicitly removed

### Gameplay Abilities

Asynchronous, stateful action units with lifecycle: Grant -> TryActivate -> Activating (Validating) -> optional PendingConfirmation -> Commit -> Active (Executing) -> End/Cancel -> Ending

## Quick Start

1. Define your Attribute Sets in YAML
2. Define your Gameplay Effects in JSON
3. Implement the GC interface for your engine
4. Grant Abilities to Actors
5. Apply Effects through Abilities or directly via GC

See [SPEC.adoc](SPEC.adoc) Section 15 for implementation examples.

## Case Studies

The specification includes detailed case studies for:

- **Platformer** (Mario-style): Movement attributes, variable-height jump, power-up effects
- **Racing** (Forza-style): Vehicle attributes, biome-based physics, tire temperature modeling
- **ARPG** (Diablo-style): Damage buckets, combat tag queries, procedural itemization
- **Puzzle** (2048-style): Grid cell attributes, move abilities with tasks, undo via effect history

## Citation

```bibtex
@techreport{bonfill_ugas_2026,
  author = {Mickael Bonfill},
  title = {Universal Gameplay Ability System Specification},
  version = {1.0.0-draft.37},
  year = {2026},
  month = {February},
  url = {https://github.com/jbltx/ugas}
}
```

## Trademarks

UGAS is an independent project. It is not affiliated with, sponsored by, or endorsed by any
company or product named in this repository. Unreal Engine, Unity, Godot, Genie, and the game
titles cited as genre examples are trademarks or registered trademarks of their respective
owners. They are named only to describe engine targets and to point at well-known gameplay
patterns.

## License

MIT

## Author

Mickael Bonfill ([@jbltx](https://github.com/jbltx))
