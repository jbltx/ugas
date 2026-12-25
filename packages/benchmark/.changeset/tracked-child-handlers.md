---
"ugas-benchmark": patch
---

Install the interrupt handlers before the first tracked child starts, so a signal during preflight or the sandbox discovery and probes stops the child's process group and exits with the signal's status. Preflight starts its own children tracked.
