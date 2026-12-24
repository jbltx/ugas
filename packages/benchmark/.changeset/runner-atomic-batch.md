---
"ugas-benchmark": patch
---

`pnpm bench run` now reserves `<out>/<run-id>/` with an exclusive create before any agent starts, so two runners can no longer write into one batch. The default run id has a random suffix and a collision draws a new one; a `--run-id` that exists is a usage error (exit 2). Work directories are created exclusively, and `record.json` and `summary.json` are written to a temporary file and renamed into place.
