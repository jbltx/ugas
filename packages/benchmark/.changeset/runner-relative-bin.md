---
"ugas-benchmark": patch
---

`--claude-bin` with a relative path now resolves from the directory the runner was started in, so the agent starts from the same executable that `--version` checked.
