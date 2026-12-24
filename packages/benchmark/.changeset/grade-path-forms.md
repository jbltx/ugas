---
"ugas-benchmark": patch
---

`pnpm grade` refuses an empty `--out` or one ending with `/`, `/.` or `/..` before grading, instead of writing a file there. Output files are published through a short temporary name, so an `--out` name near the filesystem's length limit now works. `writeReplays` resolves its directory once before naming the scenario files, so `..` after a symlink goes up from the symlink's target, and only canonical paths reach the code that checks or writes outputs.
