---
"ugas-benchmark": patch
---

The snapshot and the grader read a directory one entry at a time and stop as soon as the entry limit is passed, so a directory with a huge number of entries no longer exhausts memory. Over the limit, the files stage fails with one fixed line that names no entry, so the grade does not depend on the order the filesystem lists entries in.
