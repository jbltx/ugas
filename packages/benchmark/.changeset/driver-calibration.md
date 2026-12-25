---
"ugas-benchmark": minor
---

The Claude Code driver is calibrated on the first real transcripts. The `thinking_tokens` system message, the `tool_reference` result block and the `ToolSearch` tool are recognised by exact name. In a run whose sandbox is proven (every probe passed, network `proxied`), an access the transcript check cannot verify no longer makes the verdict unknown; evidence keeps its effect, and `run.contamination_basis` and `run.unverified_accesses` say what the verdict rests on. Such a run lets the agent use `Bash` without a pattern. `run.tokens` is the sum of `modelUsage` when it is well formed, with `run.tokens_source` and, for more than one model, `run.tokens_by_model`. The new fields are optional, so older records stay valid.
