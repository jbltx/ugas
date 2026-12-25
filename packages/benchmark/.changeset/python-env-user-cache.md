---
"ugas-benchmark": minor
---

Build the agent's Python environment in a per-user cache directory by default (`~/Library/Caches/ugas-benchmark/python-env` on macOS, `${XDG_CACHE_HOME:-~/.cache}/ugas-benchmark/python-env` on Linux) instead of `.python-env/` in the checkout. `UGAS_BENCH_PYTHON_ENV` still overrides it.
