---
'ugas': patch
---

[Fixed] `scripts/validate_schema_examples.py` no longer skips a spec snippet that declares `$schema` but is invalid. Such a snippet used to be counted as "partial" when it lacked a required field, held a placeholder or named an unknown schema; it now fails. Only snippets without `$schema` are skipped. `[source, yaml]` (with a space) and a block title between the attribute line and the delimiter are recognised. The §16.2 vehicle attribute set moves its attribute descriptions under `Metadata`.
