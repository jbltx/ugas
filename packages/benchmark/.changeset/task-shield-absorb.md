---
"ugas-benchmark": minor
---

Add the shield-absorb task: a ward whose shield points take a bolt's damage before Health, through the engine calculation `ExecCalc_ShieldAbsorb`. A task can now list `calculations` in `task.json`; the behaviour stage registers them for its scenarios and each result records their names.
