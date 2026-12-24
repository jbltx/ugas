---
"ugas-benchmark": patch
---

Check the agent's Python environment just before and just after every run, record the result in `run.python.matches_after_run`, flag a run that changed it and start no later run. `pnpm bench:python-env` proves the interpreter is its own virtual environment before any pip call, records a digest of the file list and leaves the environment read-only. The lock is parsed and hashed with LF line endings and no byte order mark.
