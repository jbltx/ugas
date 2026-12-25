---
"ugas-benchmark": patch
---

A run now fails before the agent starts when its result directory already exists, instead of overwriting the record and merging the new solution into old files. `pnpm bench run` also refuses a run id whose directory exists under `--out`, so `summary.json` is never overwritten.
