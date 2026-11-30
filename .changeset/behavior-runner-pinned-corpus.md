---
'ugas': patch
---

[Changed] `scripts/run_behavior_conformance.py` rejects inputs it used to accept silently. The corpus is pinned by `conformance/behavior/scenarios.txt`: a listed scenario that is missing fails the run, and so does any file in the directory that is not listed, such as a scenario saved with another extension. JSON objects with a duplicate key are rejected in fixtures, the schema and adapter results. A step that puts `error` inside `expect` fails instead of overriding the step's own `error`. Every `expect` must be non-empty and name only observation fields of the fixture's model, in reference and adapter mode alike, and the final step of a fixture must assert something. A fixture's `id` must equal its file name. **Breaking for packaged or private corpora:** add a `scenarios.txt` listing every scenario file.
