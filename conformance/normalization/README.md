# Normalization conformance

Pairs of documents: a document as an author may write it, and the long form it stands for.
A tool that reads documents rewrites them into the long form first, so two spellings of the
same thing read the same. A normalizer in any language can test itself against these cases.

```sh
python scripts/run_normalization_conformance.py   # the Python long-form helpers
```

The TypeScript `longForm` in `packages/spec` runs the same cases in `packages/spec/test/normalization.test.mjs`.
The runner needs Python with `PyYAML` and `jsonschema` installed.

## Tiers

- **format**: forms the format teaches, the long form and its short forms (a number for a
  magnitude, a plain name for a list entry, an inferred `durationPolicy`, and so on).
- **tolerated**: spellings the format accepts only because authors guess them (a root `id`,
  `op`, `add`, a `duration` group, and so on). Validators print a note for each one.

## Case format

One JSON file per case, `<id>.json`, validated against [`format.schema.json`](format.schema.json):

| Field | Meaning |
|---|---|
| `id` | Series letter, two digits, a short slug: `T09-modifier-op` |
| `title` | What the case shows |
| `type` | The document type, the name of its schema in `schemas/` |
| `tier` | `format` or `tolerated` |
| `input` | The document as written |
| `expected` | Its long form |

Series: **F** one form the format teaches, **T** one tolerated spelling, **C** several forms
in one document, **L** a document already long (`expected` equals `input`).

A normalizer passes a case when the long form of `input` equals `expected` (same keys, same
values, list order kept; key order does not matter) and the long form of `expected` is
`expected` again. `input` and `expected` are both valid against the schema of `type`.

`manifest.json` lists every case id once. The folder holds exactly those files plus this
README, `format.schema.json` and `manifest.json`.
