---
"ugas-benchmark": patch
---

`pnpm grade` lets the filesystem resolve every existing part of `--out` and `--replay-dir`, so a symlink whose target holds another symlink followed by `..` lands where the filesystem says. After publishing, it checks that the path as typed reaches the written file or directory, and rolls back and exits 2 if not. Rollback now lists any output it could not prove removed.
