---
"ugas-benchmark": patch
---

`bench:site` refuses the build when a runner-owned entry cannot be inspected or read, naming the path and the error code; only ENOENT and ENOTDIR count as absent. Archive and task file failures are page notes with the code. The skip report keeps the count and only the first entries shown, so a very large number of skipped entries no longer crashes the build.
