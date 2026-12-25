---
"ugas-benchmark": patch
---

A Claude Code run now needs `--protect` with the spec checkout, so the leak check never passes a run it could not check. A transcript without a result message records `contaminated: null`. The brief is passed as the `-p` prompt argument, the documented form.
