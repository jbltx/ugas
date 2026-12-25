---
"ugas-benchmark": patch
---

`pnpm grade` resolves `--out` and `--replay-dir` once, the way the filesystem does, and uses that path for every check and write: `..` after a symlink now goes up from the symlink's target, a dangling symlink anywhere on either path is refused before grading, and a `.` or `..` after a directory that does not exist yet is refused.
