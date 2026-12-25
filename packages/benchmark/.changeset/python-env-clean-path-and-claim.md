---
"ugas-benchmark": patch
---

Build every `PATH` the runner hands to a process in one function, which drops empty and relative entries and any entry inside the Python environment, the runs directory or a work directory; the agent's `PATH` adds the environment's `bin` first, only after the check passed. `pnpm bench:python-env` creates the environment root with one non-recursive `mkdir` and only verifies a directory that appeared meanwhile, writes a random token into its marker, confirms the root is still its own before each later write, and `--rebuild` renames the directory aside before deleting it.
