---
"ugas-benchmark": minor
---

`pnpm bench:site` builds a static results site from run records: leaderboard, task by model matrix, provenance, run and task pages and `data.json`. It refuses records that cannot be published unless `--preview` is given, which marks every page. `--viewer` adds replay links to the ugas-js viewer.
