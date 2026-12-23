# Consuming UGAS programmatically

This guide is for building UGAS into another project — an engine, IDE, web app, or an AI
assistant that scaffolds games. UGAS publishes **static, checksummed artifacts** you vendor at
build time; no runtime dependency on our uptime, and everything works offline (browser, CI,
air-gapped).

Everything below lives under `https://ugas.jbltx.com/<version>/` (the canonical host). Pin a
`<version>` such as `v1.0.0-draft.4`; discover versions from
[`versions.json`](https://ugas.jbltx.com/versions.json) (`latest` alias + per-version status
and changelog).

In JavaScript or TypeScript, the [`@ugas/spec` npm package](../packages/spec/README.md) ships the
same files at the same paths, plus types, schema ids and the reference checker; pin it like any
dependency instead of fetching. Its `files()` and `genres()` exports return the manifest and the
genre-pack catalog with package-relative paths, so you can read a pack's entities without
rewriting the site's `v<version>/` prefix.

## The artifacts

| Artifact | What it is |
|----------|------------|
| `index.json` | **Start here.** Manifest of every resource at this version: `id`, `kind`, `path`, `url`, `mediaType`, `bytes`, `sha256`. |
| `sections/index.json` + `sections/<NN>-<slug>.md` | The spec pre-chunked into individually-fetchable sections with stable ids (`gameplay-effects`, `attributes`, …). Load one section instead of the whole spec. |
| `SPEC.md` | The whole spec in one Markdown file (if you'd rather not chunk). |
| `genres/index.json` | Every genre pack (10 at this version): `scope`, `signatureMechanic`, `specPath`, and its `entities[]` (`id`, `type`, `path`). |
| `genres/<pack>/entities/*.yaml` | Copy-and-extend template entities for a genre. |
| `schemas/<type>.json` / `.yaml` | Per-type JSON Schemas (Draft-07), 13 types: 11 entity types, `attribute_set`, `gameplay_tag`, `gameplay_effect`, `curve`, `gameplay_ability`, `gameplay_controller`, `input_action`, `input_modifier`, `input_mapping`, `input_action_set`, `scene`, and 2 save documents a runtime writes, `gc_snapshot` and `world_save` (§14). They are closed (`additionalProperties: false`): an unknown field is an error. Entity keys are lowerCamelCase (`durationPolicy`, `grantedTags`). |
| `schemas/bundle.json` | All schemas in one self-contained document; validate any entity **offline** against it. |
| `schemas/manifest/*.schema.json` | Meta-schemas for the manifests above, so you can validate what you vendor. |
| `conformance/valid/` + `conformance/invalid/` | Labelled corpus to test your loader/validator against. The world saves there (`world_save_*.json`) serve the schema only: their scene `SchemaFixture` and the data they name are not in the repo, so they are not loadable. |
| `conformance/behavior/` | Versioned prediction, RNG, and async-validation scenarios; discover fixtures with manifest kind `behavioral-conformance`. |
| `conformance/core/` | Engine-neutral scenarios for the attribute pipeline, clamping, periodic timing, execution policies, tag counts and each genre pack's signature mechanic; discover fixtures with manifest kind `core-conformance` |
| `conformance/engine/` | Scenarios in the core format that need a full runtime: several controllers, magnitudes read from another controller, ability activation, scenes with regions and movement. The reference implementation does not run them; discover fixtures with manifest kind `engine-conformance`. |
| `conformance/normalization/` | Documents as authors write them, each paired with its long form, to test a normalizer; discover cases with manifest kind `normalization-conformance`. |
| `rag/chunks.jsonl` + `rag/llms-index.json` | Finer retrieval chunks + an author-intent → chunk-id map for RAG/intent routing. |
| `llms.txt` / `llms-full.txt` | Human/agent index and a single-fetch everything file (at the docs root, not versioned). |

## Playbook

1. **Pin a version** and fetch its `index.json`. That manifest tells you every resource and
   its checksum — you never have to scrape.
2. **Vendor a snapshot** of what you need — the spec sections, the JSON schemas (or just
   `bundle.json`), and the genre pack(s) for your target genres — into your own resource tree.
   Prefer vendoring over runtime fetch if you run in a browser, in CI, or offline.
3. **Expose the resources behind an on-demand read tool**, addressed by section/pack id, so
   your agent lazy-loads one section at a time instead of the whole spec.
4. **Write a thin "router"**: a topic → resource-id index (start from `rag/llms-index.json`),
   the four-pillar completeness checklist, and — if you realize into an engine — your
   engine-specific realization mapping. Keep it short; the spec content lives in the loaded
   resources, not the prompt.
5. **Delegate single-entity authoring/validation** to a focused role that owns the schemas,
   and **validate every emitted entity** against the schema named by its `$schema` (resolve it
   offline against `bundle.json`) before use.
6. **Keep authoring separate from realization.** Author engine-agnostic UGAS data first; map it
   to your engine (objects, scripts, calculation seams) as a distinct step, and list the engine
   seams the data depends on (spec §15.5: `ExecCalc_*` calculators, attribute thresholds such as
   death at `Health` 0, presentation tasks, gameplay events) so they're implementable.
7. **Refresh via manifest diff.** On a new UGAS version, diff `index.json` (compare `sha256`s)
   to see exactly what changed and re-vendor only those pieces.

## When a `Multiply` magnitude became a factor

A `Multiply` modifier's magnitude is a factor (`1.5` is +50%), where earlier drafts read the
change (`0.5` was +50%). Old data still validates, so convert it once, in this order:

1. Upgrade `@ugas/spec` to the release that made the change. Commit nothing else in the same
   commit.
2. Run `npx -p @ugas/spec ugas-migrate multiply --from <your current $schema version> --check <data folders>`
   and read the list.
3. Run it again without `--check`. Add `--unversioned` only for folders whose documents carry
   no versioned `$schema`, named one by one. The tool rewrites the `$schema` version of every
   document at `--from` in each file it converts, with or without a `Multiply`. A file with a
   `needs a person` line (a curve, `SetByCaller`, `CustomCalculation`, a value behind a YAML
   anchor or written as a string, a save whose `setByCallerMagnitudes` key feeds a `Multiply`)
   is left entirely as it is, and every run lists it again and exits 1: convert the whole file
   by hand (its `by hand` lines give the new values) and change its `$schema` version by hand.
   Read the `code` lines too: code files, and string values in data such as a description.
4. Run `ugas-migrate multiply --from <same version> [--unversioned] --verify <the tree before> <data folders>`
   against the commit before (`git archive <commit> | tar -x -C <dir>`): `<dir>` holds the same
   relative paths as the data folders. It checks every `Multiply` (`+ 1`, or `+ 0` where the
   guard leaves it), prints other differences as `other` lines without failing, and exits 1 when
   a `Multiply` is wrong or no file was compared. Paste its last line in the pull request.
5. Change the runtime (aggregator, Instant write, calculation result, cost check) in the same
   pull request, and run the corpora of the new package. Results of converted data are equal
   up to floating-point rounding for every converted `Multiply`: the old `1 + (-0.7)` is
   `0.30000000000000004`, the new `0.3` is exact.

## Validating an entity offline

Every authored entity carries a `$schema` id like
`https://ugas.jbltx.com/<version>/schemas/<type>.json`. That value is a stable *identifier*;
you do not need to fetch it. Load `schemas/bundle.json` once and validate against it — the
bundle dispatches on the entity's `$schema` and resolves all internal `$ref`s with no network:

```python
import json, yaml
from jsonschema import Draft7Validator

bundle = json.load(open("bundle.json"))
validator = Draft7Validator(bundle)          # internal #/$defs refs resolve in-document
entity = yaml.safe_load(open("my_effect.yaml"))
errors = list(validator.iter_errors(entity))  # [] == valid
```

Run the shipped `conformance/` corpus through the same code to confirm your validator agrees:
every `valid/` entity should pass and every `invalid/` entity should fail.

Schema validity is per document. That the documents refer to each other correctly — an
ability's `cost` names an effect that exists, every tag is in the registry — is a separate
check: `checkReferences` in `@ugas/spec`, or `scripts/check_example_references.py <directory>`
from a source checkout.

## Behavioral conformance

Entity schema validity does not demonstrate runtime correctness. The separate
`conformance/behavior/` corpus contains initial state, ordered operations, and expected
observations for the prediction, RNG, and asynchronous-validation contracts. Its README
specifies the adapter mapping and its `format.schema.json` validates fixture structure.
Do not pass these scenarios to the gameplay entity schema bundle.

From a source checkout, run `python scripts/run_behavior_conformance.py` (requires
`jsonschema`). To test the packaged files, add
`--corpus packages/spec/build/conformance/behavior`. A downstream engine can export
`{fixture_id: [observation_after_each_step, ...]}` and pass `--results results.json` to
check the same expectations without executing the Python reference models. The runner
reports every failing scenario and how many passed. These models
cover protocol transitions; engine-specific task capture, transport, and physics integration
still require tests in the adapter.

## Authoring skills

Three skills ship in this repo under `.claude/skills/`:

| Skill | Scope |
|-------|-------|
| `gameplay-creator-assistant` | Scaffolds a whole game from a genre pack into `ugas/<game-name>/` in your project. |
| `ugas-schema-author` | Authors, reviews, balances and simulates single entities. |
| `ugas-harness` | Drives author → validate → run → observe → iterate against a live engine. |

The first two author UGAS data from natural-language intent. Their I/O is pluggable — a **fetch
adapter** (network / bundled resource / npm package / local checkout) and an **output adapter**
(write files / return data / hand to an engine step) — so a browser or no-egress agent can reuse
the authoring logic by pointing the fetch adapter at vendored artifacts. They resolve the target
version at runtime from `versions.json` rather than hard-coding it, and stamp the canonical
`ugas.jbltx.com` `$schema` on everything they emit.

`gameplay-creator-assistant` and `ugas-schema-author` each bundle `scripts/validate_dir.py`,
which validates a directory of authored entities against `schemas/bundle.json` (from `--bundle`,
an installed `@ugas/spec`, or the published site) and checks cross-entity references with the
`check_references.py` beside it. It needs Python with `pyyaml` and `jsonschema`, and no Node:

```sh
python3 .claude/skills/gameplay-creator-assistant/scripts/validate_dir.py ugas/<game-name>/entities
```

A spelling that authors often guess but the format does not have (a root `id` for `name`, `op`
for `operation`, ...) is refused by the schemas. `validate_dir.py` rewrites it into the format's
spelling before validation and prints a `NOTE` naming the format's key, so the set stays valid;
`--strict` makes each note on a tolerated spelling a failure; other notes never fail.

The reference check reports what `checkReferences` from `@ugas/spec` reports. Both skills carry
generated copies of the same two scripts; `scripts/sync_skill_scripts.py` writes them.

The two authoring skills also ship in the `@ugas/spec` npm package, under
`skills/gameplay-creator-assistant/` and `skills/ugas-schema-author/` (`SKILL.md`, `references/`,
`scripts/`; their `evals/` and `tests/` stay in the repo). Pinning the package pins the skills
with the spec. Copy or link one into your agent's skills folder:

```sh
ln -s ../../node_modules/@ugas/spec/skills/ugas-schema-author .claude/skills/ugas-schema-author
```

Used from the package, `validate_dir.py` falls back to the package's own `schemas/bundle.json`.
`ugas-harness` does not ship in the package: it needs the engine tooling below.

> `ugas-harness` needs two things that are **not** part of UGAS and do not ship in this repo for
> its run and observe stages: the `ugas-unity` Unity runtime and the `unity-tools` editor-bridge
> server. Without them it still authors and validates, and emits its scenarios as ready-to-run code.
