---
"ugas-benchmark": patch
---

`pnpm bench:site` keeps only a bounded summary of each run and writes pages into staging as they are rendered. A failure to remove the old site after the new one is in place is now a warning naming the leftover directory, with exit 0.
