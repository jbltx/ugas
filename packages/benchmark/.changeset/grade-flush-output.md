---
"ugas-benchmark": patch
---

Flush `pnpm grade` output before exit, so a piped `--json` record over 64 KiB is no longer cut.
