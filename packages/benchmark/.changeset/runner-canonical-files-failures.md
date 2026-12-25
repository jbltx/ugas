---
"ugas-benchmark": patch
---

Build the files stage failure list the same way in `pnpm bench` and `pnpm grade`: refused entries stop the stage, and the list is deduplicated and sorted, so the same output files give the same `grade` bytes.
