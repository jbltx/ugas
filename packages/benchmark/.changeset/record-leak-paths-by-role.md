---
"ugas-benchmark": patch
---

Records list each leak path in `run.contamination` by its role (`<checkout>/...`, `<protect:N>/...`, `<runs-root>/...`, `<results>/...`, `~/...`), never by its absolute local path, so they can be published. The verdict still uses the real paths, and older records read as before.
