---
"ugas-benchmark": patch
---

Read every file inside the Python environment through one non-blocking, no-follow reader, so a FIFO in place of pyvenv.cfg or the digest fails the check instead of hanging it. Resolve the agent binary once on the host PATH without the environment's bin, refuse one inside the environment or the runs directory, and start it only by its absolute path; preflight verifies the environment first.
