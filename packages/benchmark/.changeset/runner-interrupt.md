---
"ugas-benchmark": patch
---

On SIGINT, SIGTERM, SIGHUP or an uncaught exception the runner stops the agent's whole process group (SIGTERM, 5 second grace, SIGKILL), records the current run as an interrupted runner failure, starts no further run and exits with 128 plus the signal number (1 for an exception).
