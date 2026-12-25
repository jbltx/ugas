---
"ugas-benchmark": patch
---

A written record always validates against the result schema. Driver metadata that does not fit, such as fractional or negative token and turn counts, non-finite cost or wall time, or extra token fields, is dropped to null with a note in `run.error`, and the grade is kept. A record that still does not fit is replaced by a minimal runner-failure record, so the run exits 1.
