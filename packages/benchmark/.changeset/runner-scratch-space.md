---
"ugas-benchmark": patch
---

Runs get working scratch space: `TMPPREFIX` points into the private temp directory so zsh heredocs work, the Read, Edit and Write tools may use that directory, and the agent's `PATH` drops host home entries other than the `claude` and node directories. Runs before and after this change are not strictly comparable.
