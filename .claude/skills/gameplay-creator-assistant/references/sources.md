# Sources

Read this only when the published site is not reachable, when you need a resource other than
the genre catalog, a pack or a schema, or when you run inside the UGAS repository.

## Published resources

Under `https://ugas.jbltx.com/<version>/`. The manifest `index.json` lists every resource (`id`,
`kind`, `path`, `url`, `sha256`) and is the source of truth for what exists.

| Want | Path | Notes |
|------|------|-------|
| Manifest | `index.json` | Checksummed listing. |
| One spec section | `sections/<NN>-<slug>.md` (see `sections/index.json`) | Load the one section you need. |
| Full spec | `SPEC.md` | Whole spec as prose. |
| Genre catalog | `genres/index.json` | Every pack: `scope`, `signatureMechanic`, `entities[]`. |
| A pack's entities | `genres/<pack>/entities/*.yaml` | The templates you copy and extend. |
| A schema | `schemas/<type>.json` | One type. |
| Validation bundle | `schemas/bundle.json` | Every schema in one file; validates offline. |
| Retrieval index | `rag/llms-index.json`, `rag/chunks.jsonl` | Intent to chunk routing. |
| Everything | `https://ugas.jbltx.com/llms-full.txt` | Spec, schemas, examples and packs in one file (not versioned). |

If `versions.json` cannot be read, use the version your source exposes and say which.

## Other ways to read them

Authoring needs no shell. Read through whatever your host supports; the rest of the skill is
the same:

- **Network**: fetch from `https://ugas.jbltx.com/...`.
- **Bundled files**: for a host with no network, vendor `index.json`, `sections/`,
  `genres/index.json`, the packs you target and `schemas/bundle.json`, and read them as files.
- **npm package**: `@ugas/spec` ships the same files at the same paths
  (`node_modules/@ugas/spec/schemas/bundle.json`, `genres/index.json`, `sections/`); its
  `genres()` export returns the catalog with package-relative entity paths. The package version
  is the UGAS version.
- **Local checkout**: read `spec/`, `schemas/` and `genres/<pack>/` of a checkout whose version
  matches.

The validator finds `node_modules/@ugas/spec/schemas/bundle.json` by itself, or takes
`--bundle <file>`, else fetches the bundle of the version the files name. With no network and
no package, download or vendor `bundle.json` once and pass `--bundle`.

If the catalog is not reachable for the version, start from the spec's case studies
(Platformer, Racing, ARPG, Puzzle) and say which you used.

## Inside the UGAS repository

If `schemas/` and `genres/` are at the root, read those files instead of fetching. There the
`%%UGAS_VERSION%%` placeholder is the right `$schema` version, and the repository's checks
replace `validate_dir.py`: `python3 scripts/validate_schema_examples.py` for documents under
`schemas/examples/`, and `python3 scripts/check_example_references.py <directory>` for names.
