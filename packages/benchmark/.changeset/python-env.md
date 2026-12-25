---
"ugas-benchmark": minor
---

Run agents with a dedicated Python virtual environment built from a hashed lock of `pyyaml`, `jsonschema` and their dependencies (`pnpm bench:python-env`). Preflight checks that environment, a model run is refused when it is missing or differs from the lock, and each record holds the Python version, the locked package versions and the lock's sha256 in `run.python`.
