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
- **tolerated**: spellings that are not part of the format (a root `id`, `op`, `add`, a
  `duration` group, and so on). A schema refuses them. The tools of `packages/spec` and the
  validators accept them because authors guess them: they rewrite each one into the format
  and print a note for it.

## Case format

One JSON file per case, `<id>.json`, validated against [`format.schema.json`](format.schema.json):

| Field | Meaning |
|---|---|
| `id` | Series letter, two digits, a short slug: `T09-modifier-op` |
| `title` | What the case shows |
| `type` | The document type, the name of its schema in `schemas/` |
| `tier` | `format` or `tolerated` |
| `forms` | The forms `input` uses, from the list below; empty for a document already long |
| `input` | The document as written |
| `expected` | Its long form; absent when `refused` is true |
| `refused` | Optional; `true` when `input` writes a tolerated spelling beside the format's key |

A case with `refused: true` holds a document that a tool must not rewrite, because the format's key is also written. Its `input` is refused as written and still refused after its tolerated spellings are rewritten; it has no `expected`, and its long form is not checked.

`tier` is `tolerated` exactly when one of the case's forms is a tolerated one. A runtime that
reads some forms in place, without rewriting the document, can skip the cases that use them.
A runtime may also skip a case by its `type`, when it does not build documents of that type,
or by form.

## Forms

Format forms:

- `number-magnitude`: a number for a modifier magnitude.
- `number-duration`: a number for `duration`.
- `number-period`: a number for `period`.
- `number-radius`: a number for an area `radius`.
- `inferred-duration-policy`: `durationPolicy` left out and inferred.
- `plain-name-entry`: a plain name for a list entry (attribute set, ability, startup effect, tag).
- `effects-list`: an ability's `effects` list, written as tasks in the long form.
- `root-description`: a root `description`, which is `metadata.description`.
- `qualified-attribute`: an attribute written `Set.Attribute`.
- `short-kind`: a short `kind` value (`Effect`, `Ability`, `Controller`).

Tolerated forms:

- `id`: a root `id` for the name.
- `start-value-spelling`: `default`, `base` or `initial` for an attribute's `defaultBaseValue`.
- `op`: `op` for a modifier's `operation`.
- `lower-case-operation`: an operation value in lower case (`add`, `multiply`, ...).
- `attributes-mapping`: `attributes` written as a mapping keyed by name.
- `set-entry-set`: `set` for an `attributeSets` entry's `name`.
- `set-entry-initial`: `initial` for an `attributeSets` entry's `attributes`.
- `tag-entry-name`: `name` for a tag entry's `tag`.
- `duration-group`: a `duration` group `{policy, seconds}`.
- `period-seconds`: `period` written `{seconds}`.

Series: **F** one form the format teaches, **T** one tolerated spelling, **C** several forms
in one document, **L** a document already long (`expected` equals `input`).

A normalizer passes a case when the long form of `input` equals `expected` (same keys, same
values, list order kept; key order does not matter) and the long form of `expected` is
`expected` again. `expected` is valid against the schema of `type`. A tier `format` `input` is
valid as written. A tier `tolerated` `input` is refused as written, and valid once its
tolerated spellings are rewritten into the format's (`formatSpelling` in `packages/spec`,
`format_spelling` in `scripts/check_example_references.py`).

Only the document is compared: a case's document may name things that no other document
defines, so a loader that also checks references will report them, and that is not a failure
of the case. An `input` may carry neither `kind` nor `$schema`: a normalizer is given the
case's `type` and must not guess the type from the keys.

`manifest.json` lists every case id once. The folder holds exactly those files plus this
README, `format.schema.json` and `manifest.json`.
