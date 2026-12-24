---
"ugas-benchmark": minor
---

`pnpm bench run --driver claude-code` refuses a `--skills-dir` that does not match `skills/skills.lock.json`, after the spend guard and the Python check; `--unlocked-skills` allows it for experiments. Records gain `run.skills_lock` (the lock's source, its sha256 and whether the installed skills matched), the summary counts `skills_off_lock`, and preflight reports whether the skills match the lock.
