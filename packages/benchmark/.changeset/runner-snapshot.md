---
"ugas-benchmark": patch
---

After a run, the runner reads the work directory once into a snapshot anchored on the directory it created, and grades, hashes and archives only the snapshot. A work directory swapped for another path, hard links, and huge or sparse files no longer reach the results.
