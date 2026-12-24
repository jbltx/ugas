---
"ugas-benchmark": patch
---

The runner sees a signal sent during an I/O continuation before it starts the agent, and a signal sent during the last synchronous steps of the CLI, such as publishing `summary.json`, still sets the exit status. `summary.json` says whether the batch was interrupted.
