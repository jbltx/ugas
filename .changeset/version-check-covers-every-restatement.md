---
'ugas': patch
---

[Fixed] `scripts/check_version_consistency.py` now fails on every place the source restates the version, and `scripts/sync_version.py` rewrites all of them. Newly covered: `SPEC.adoc`'s `:revnumber:` / `:ugas-version:`, the README citation, a missing (not only a stale) version attribute in a genre document, a concrete site version anywhere under `schemas/`, `genres/` or `conformance/` (including in a `$ref`), and `package-lock.json`, which had stayed at `1.0.0-draft.1` since the first draft. `sync_version.py` is idempotent and moves `:revdate:` only when the revision changes.
