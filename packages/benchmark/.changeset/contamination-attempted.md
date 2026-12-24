---
"ugas-benchmark": minor
---

Records gain `run.contamination_state`: `clean`, `attempted`, `contaminated` or `unknown`. A run is `attempted` when a parsed command or a tool argument asked for a protected root or an ancestor of one, the run's sandbox is proven, a passing deny probe covers every protected root the request reached, no hidden root moved during the run, and the run is otherwise clean. It then has `contaminated: false`, basis `sandbox`, and `contamination` keeps the paths asked for. When the only such paths were guessed from a command that could not be parsed, the run is `clean` on the same conditions, keeps the paths in `contamination`, and counts them as `path/guessed-root` in `unverified_accesses`. Every other run keeps today's verdict. Older records read through `contaminationState`, derived from `contaminated`. The summary counts the four states, and the site shows attempted runs on the run page and as a count per configuration.
