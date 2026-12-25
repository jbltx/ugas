---
"ugas-benchmark": patch
---

The runner now sees a signal that arrives during synchronous work: it lets the event loop turn before it starts the agent and before each next run. The exit status is set when the interruption is first recorded, so an uncaught exception in the last pending callback exits 1, not 0. The driver's `--version` probe runs asynchronously in its own tracked process group, so an interrupt stops it at once.
