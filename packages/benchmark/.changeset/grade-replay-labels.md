---
"ugas-benchmark": patch
---

`pnpm grade` prints each replay path as the typed `--replay-dir` plus the file name, with no normalisation, so a symlink followed by `..` no longer prints a path that misses the written file. Each printed replay path is opened after publication and must reach the file written, or the run fails and rolls back.
