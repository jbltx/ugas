---
"ugas-benchmark": minor
---

`pnpm bench run` takes `--no-skills` for ablation runs with no skill installed. The record marks it with `run.skills_lock` set to `"none"`, and the results site shows it as its own configuration labelled "no skills".
