---
"ugas-benchmark": patch
---

End a batch at the first run that must not start, after an interruption or a Python environment or skills lock mismatch. No later run is visited, one line names the first run not started, and `summary.json` gets a `batch` field with the planned and started counts and why it stopped.
