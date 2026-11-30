---
'ugas': patch
---

[Fixed] `scripts/compare_schema_definitions.py` compares the JSON and YAML schema twins type-strictly and finds the pairs from `schemas/` itself. Python equality treats `False == 0`, so `additionalProperties: 0` in a YAML twin passed for `false` in the JSON one; and a schema added without its twin was never compared, because the pairs were a hard-coded list. A failure now names the path and both values.
