---
'ugas': patch
---

[Fixed] `scripts/check_artifacts.py` looks for an unsubstituted `%%UGAS_VERSION%%` in every file of the built version tree, plus `llms.txt`, `llms-full.txt` and `versions.json` beside it. It used to read only `index.json` and `llms.txt`, so a tree published with every schema `$id` and entity `$schema` still carrying the placeholder passed. Its bundle check now validates the instances that ship in the tree: `schemas/bundle.json` must accept every example, genre entity and valid conformance fixture, reject every invalid fixture, and have each `$defs` entry reached by at least one of them. Validating `{}`, as before, never entered a `$defs` branch.
