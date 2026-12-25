---
"ugas-benchmark": minor
---

`pnpm bench run` and `pnpm bench preflight` take `--closed-book`: no skills, and the run's allow list holds only the model API, so the spec site is not reachable. The record marks it with `run.closed_book: true`, and the results site shows it as its own configuration labelled "closed book".
