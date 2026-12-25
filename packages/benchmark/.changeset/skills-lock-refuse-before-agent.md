---
"ugas-benchmark": patch
---

Skills that differ from the lock now stop a run before the agent starts, `bench:skills --write` publishes a new lock without ever replacing one created meanwhile, and `run.skills_lock.unlocked` means only that `--unlocked-skills` was passed.
