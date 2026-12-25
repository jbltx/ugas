---
"ugas-benchmark": patch
---

`pnpm grade` publishes its outputs with a hard link that never replaces an existing entry, and removes what it published if any output fails. The check before writing now also refuses symlinks, outputs inside another output, and names that differ only by case or Unicode normalisation.
