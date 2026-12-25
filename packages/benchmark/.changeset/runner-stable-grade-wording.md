---
"ugas-benchmark": patch
---

No operating-system message or absolute path reaches `grade` any more: an unreadable file or directory is worded `cannot be read`, with the full error kept in `run.error`, and a runtime exception is worded in fixed terms. Before a record is written, a grade that still holds a path of the run or the machine is replaced by a runner failure.
