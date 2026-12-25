---
"ugas-benchmark": patch
---

A signal during the last run of a batch now stops the batch with the signal's exit status instead of 0. A signal seen before the snapshot of the agent's output makes that run an interrupted runner failure; one seen after it keeps the grade and notes that the batch was interrupted.
