---
"ugas-benchmark": patch
---

`pnpm grade` checks `--out` and `--replay-dir` before grading, so the same command line is refused whatever the grade, and says on stderr when a static failure leaves no replay to write. A failed publication now also removes the parent directories and temporary files it created before the failure, and reports anything rollback could not remove.
