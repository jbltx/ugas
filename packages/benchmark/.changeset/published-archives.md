---
"ugas-benchmark": minor
---

`pnpm bench publish <batch-dir>... --out <dir>` writes each batch as one deterministic `<batch>.tar.gz` (records and timelines compact, `ugas/` as is, no transcript). `pnpm bench:site` reads such archives safely as batches, and the site now writes compact JSON and leaves the run-page-only `states`, `events` and `observations` out of replay JSON. Published archives live on the `benchmark/results` release, which the website deploy downloads.
