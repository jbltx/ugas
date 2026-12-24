---
"ugas-benchmark": patch
---

The Claude Code driver now runs the agent in its own process group. On timeout it signals the whole group, SIGTERM then SIGKILL, and returns within the timeout plus twice the grace period even if a descendant keeps a pipe open. When the agent exits, descendants it left behind are killed. `claude --version` has a 30 second timeout.
