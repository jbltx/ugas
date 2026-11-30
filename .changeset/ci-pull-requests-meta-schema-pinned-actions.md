---
'ugas': patch
---

[Changed] CI hardening. `validate-schema-examples.yml` also runs on `pull_request`, so a pull request from a fork is validated (it only ran on `push`), and it gains a step that checks every entity schema in `schemas/` against the JSON Schema draft-07 meta-schema: a schema that is itself malformed validates nothing, and no step looked. Every action in every workflow is pinned to a full commit SHA with its release in a comment, and all workflows use one `actions/setup-python` major (v6; the two docs workflows were on v5).
