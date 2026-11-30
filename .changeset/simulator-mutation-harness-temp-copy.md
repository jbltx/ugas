---
'ugas': patch
---

[Fixed] `ugas-schema-author` mutation harness (`tests/mutate.py`) no longer edits `scripts/simulate.py` in place. It wrote each mutant over the real file and restored it afterwards, so a run that was interrupted — Ctrl-C, a CI timeout, a kill — could leave a mutated simulator in the working tree, and nothing afterwards would say so. Each mutant now lives in its own temporary directory with a copy of the suite; the real file is only ever read. Because mutants no longer share a file they run concurrently (`--jobs`, default: CPU count), and duplicate mutation ids are rejected.
