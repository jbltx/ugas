---
'ugas': patch
---

[Fixed] The `gameplay-creator-assistant` skill tells authors to declare every tag they reference, lifecycle tags included (the old "never redeclare" rule produced registries whose references did not resolve); writes to one location, `ugas/<game-name>/entities/`; and validates with a bundled `scripts/validate_dir.py`, which its evals named but which did not exist. The script validates a directory against `schemas/bundle.json`, rejects the version placeholder and mixed versions, and runs `checkReferences` from `@ugas/spec` when available. Guidance now follows the §10.8 task vocabulary, the §15.5 engine seams and the controller `Name`.
