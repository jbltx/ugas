---
'ugas': patch
---

[Changed] The `ugas-schema-author` skill's `references/schemas.md` is generated from `schemas/` by `scripts/build_skill_schema_reference.py` and covers all 11 schemas, verbatim, with one example each; it previously hand-restated six and had drifted. `--check` fails when the committed file differs from the sources.
