# @ugas/spec

The [Universal Gameplay Ability System](https://github.com/jbltx/ugas) specification as an
npm package: JSON schemas, the pre-chunked spec, genre packs, the conformance corpus,
TypeScript types for every entity, and the cross-entity reference checker.

The package version is the spec release: `@ugas/spec@<version>` is UGAS `v<version>`.
Drafts are published under the `next` dist-tag.

```sh
npm install @ugas/spec@next
```

## What it exports

```ts
import {
  VERSION,        // '<version>'
  ENTITY_TYPES,   // ['attribute_set', 'gameplay_ability', 'gameplay_controller', ...]
  SCHEMA_IDS,     // { gameplay_effect: 'https://ugas.jbltx.com/v<version>/schemas/gameplay_effect.json', ... }
  schemas,        // per-type JSON Schemas
  bundle,         // schemas/bundle.json: every schema in one offline-resolvable document
  manifest,       // index.json: every packaged file with its kind and sha256
  files,          // files({ kind: 'spec-section' }) -> [{ path: 'sections/05-attributes.md', ... }]
  fileUrl,        // fileUrl('schemas/bundle.json') -> file: URL, for Node
  genres,         // genres() -> [{ id: 'rpg', specPath: 'genres/rpg/spec.adoc', entities: [{ id, type, path }] }]
  checkReferences,
  longForm,       // longForm(doc, 'gameplay_controller'): every short form expanded
  formatSpelling, // formatSpelling(doc) -> { document, notes }: tolerated spellings in the format's
  CORE_TASK_TYPES,          // the §10.8 vocabulary
  PRESENTATION_TASK_TYPES,  // PlayMontage, SpawnProjectile, ...
  taskClass,                // taskClass('ApplyEffectToSelf') -> 'extension'
} from '@ugas/spec';
import type { GameplayEffect, Attribute, EntityByType, UgasEntity } from '@ugas/spec';
```

`@ugas/spec/references` exports the reference checker alone and `@ugas/spec/types` the entity
types alone. Both subpaths also resolve under TypeScript's legacy `node10` module
resolution, which ignores `exports`.

Validate an entity against the bundle with any Draft-07 validator, for example Ajv:

```ts
import Ajv from 'ajv';
import { bundle } from '@ugas/spec';

const validate = new Ajv({ strict: false }).compile(bundle); // dispatches on the entity's kind, then its $schema
validate(entity);
```

`checkReferences` finds the references schema validation cannot: an effect modifying an
attribute that is not defined, an ability whose `cost` names no effect, a tag missing from
the registry. It takes the whole set at once and returns `{ path, message }[]`, empty when
the set resolves. It is a port of the repo's `scripts/check_example_references.py`, and a
parity test keeps the two in agreement. It assumes schema-valid input, so validate first;
`referenceNotes` lists each typed entity that has none of its type's root properties.

```ts
import { checkReferences } from '@ugas/spec';

const issues = checkReferences([
  { path: 'health.yaml', entity: health },
  { path: 'damage.yaml', entity: damage },
]);
```

`longForm(document, type?)` returns a copy with every short form expanded (`abilities: [GA_X]` is
`[{abilityClass: GA_X}]`, a number magnitude is `{type: ScalableFloat, value: n}`, an ability's `effects` is its `tasks`, an effect without `durationPolicy` gets the inferred one, `kind: Effect` is `kind: GameplayEffect`, a root `description` is `metadata.description`, `Vitals.Health` is `Health`): call it first in a tool that reads the YAML itself. Its output is always in the format. It also reads the tolerated spellings. Without `type`, the document's `kind`, else its `$schema`, gives it.

A tolerated spelling is one the schemas refuse and authors often guess: a root `id` for `name`, an attribute's `default`, `base` or `initial` for `defaultBaseValue`, `attributes` as a mapping keyed by name, a controller entry's `set` and `initial`, a tag entry's `name`, a modifier's `op` and a lower-case operation (`add`), `duration: {policy, seconds}`, `period: {seconds}`. `formatSpelling(document, type?, path?)` rewrites only those into the format's spelling, leaves the format's short forms as written, and returns `{ document, notes }`, the notes being `formNotes` of the document as written. Where a rewrite would hide an error (`id` beside `name`, `op` beside `operation`, `op: ADD`), it leaves the document as written there, so validation still refuses it. A document with no type is returned unchanged, with no notes. A loader that rewrites before checking references gets issues that name the rewritten document (a wrong key under a controller entry's `initial` is reported under `attributes`), so a loader that wants the authored paths runs its checks before the rewrite.

`@ugas/spec/format` holds the data migrations behind the `ugas-migrate` command.
`multiplyFactorSince` is the first release in which a `Multiply` magnitude is a factor
(`null` before that release), so a runtime need not write the version down. `ugas-migrate
multiply --help` says how old data is converted: a file with anything a person must convert is
left whole, and `--verify` checks every `Multiply` against the tree before.

## Files

Paths match the published site, `https://ugas.jbltx.com/v<version>/<path>`, and are listed
with their sha256 in `index.json`. Import them through the subpath exports, e.g.
`@ugas/spec/schemas/bundle.json`, `@ugas/spec/sections/05-attributes.md`, `@ugas/spec/genres/index.json`.

`index.json` and `genres/index.json` are the site's own files, so the paths inside them carry
the site's `v<version>/` directory, which does not exist in the package. `files()` and
`genres()` return the same listings with package-relative paths:

```ts
import { readFileSync } from 'node:fs';
import { fileUrl, genres } from '@ugas/spec';

const rpg = genres().find((pack) => pack.id === 'rpg');
for (const entity of rpg.entities) readFileSync(fileUrl(entity.path), 'utf8'); // genres/rpg/entities/*.yaml
```

| Path | What it is |
|------|------------|
| `index.json` | Manifest of every file: `id`, `kind`, `path`, `sha256` |
| `SPEC.md`, `sections/` | The spec in one file, and pre-chunked by section (`sections/index.json`) |
| `schemas/` | `<type>.json` / `.yaml`, `bundle.json`, `examples/`, `manifest/` meta-schemas |
| `genres/` | `index.json`, and per pack `spec.adoc` and `entities/*` (`.yaml`, `.yml` or `.json`) |
| `conformance/` | `valid/` and `invalid/` entity fixtures; `behavior/` runtime contract scenarios and format schema |
| `rag/` | Retrieval chunks and an intent index |
| `skills/` | The authoring agent skills `gameplay-creator-assistant` and `ugas-schema-author` (`SKILLS` lists them) |

The skills are folders an agent loads as is. Copy or link one into your agent's skills folder,
for example `ln -s ../../node_modules/@ugas/spec/skills/ugas-schema-author .claude/skills/`.
Pinning `@ugas/spec` pins the skills with the spec and schemas. Their scripts need Python with
`pyyaml` and `jsonschema`, and find the schema bundle of the package they ship in. The skills are
not listed in `index.json`, which describes the files the docs site serves.

See [Consuming UGAS programmatically](https://github.com/jbltx/ugas/blob/main/docs/CONSUMING.md)
for how the artifacts fit together.

Use `files({ kind: 'behavioral-conformance' })` to discover the behavioral scenarios, and
`files({ kind: 'core-conformance' })` for the core behavioural corpus (`conformance/core/`).
Their format schema and adapter instructions are available at
`conformance/behavior/format.schema.json` and `conformance/behavior/README.md` through the
existing `@ugas/spec/conformance/*` export. They are separate from the `conformance` kind
used for entity schema acceptance tests.

`files({ kind: 'engine-conformance' })` lists the scenarios of `conformance/engine/`: the same
format, for what needs a full runtime (several controllers, ability activation).

## Building from the repository

`npm ci && npm run build` in `packages/spec` writes the package to `build/`. The build needs
Python 3 with PyYAML, asciidoctor and pandoc.

## License

MIT
