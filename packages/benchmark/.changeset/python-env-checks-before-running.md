---
"ugas-benchmark": patch
---

Check the agent's Python environment with Node alone before running its interpreter, and take the digest again after it. The runner keeps the digest it measured at the start of the batch in memory and records it in `run.python.env_sha256`. The digest walk refuses FIFOs, sockets and devices without opening them, never blocks on a read, and is bounded in entries and bytes. The README says these checks are detection, not a security boundary.
