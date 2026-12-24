---
"ugas-benchmark": minor
---

Repair tasks: a task whose `task.json` names a parent task and one of its broken variants. The agent starts with that broken pack in its work directory, without the canary line or `break.json`, and a bug report as its brief; the parent's scenarios grade it. Run records carry `run.repair`. First repair task: `repair-wanted-level-skips-heat-2`.
