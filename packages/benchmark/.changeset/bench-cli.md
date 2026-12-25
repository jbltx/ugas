---
"ugas-benchmark": minor
---

Add `pnpm bench`. `run` drives the fake or the Claude Code driver over tasks, models and repeats, writes one run directory per agent run and a `summary.json`, and supports `--dry-run`. Model runs need `--allow-model-runs` and `UGAS_BENCH_ALLOW_MODEL_RUNS=1`. `preflight` checks the `claude` binary, Python with `yaml` and `jsonschema`, the spec site and a skills dir, without any model call.
