---
"ugas-benchmark": minor
---

`pnpm bench run --driver claude-code` requires `--max-cost-usd <amount>`, passes it to Claude Code as `--max-budget-usd` and records it as `run.max_cost_usd`; a run stopped at the cap is recorded with `exit: budget`. A model run also refuses without an authentication variable, and preflight checks that `claude` supports the cap.
