---
"ugas-benchmark": patch
---

`pnpm grade` checks every output path before writing any. It exits 2 with nothing written when `--out` and a replay file are the same file, or when any output already exists, `--out` included. Files are written atomically.
