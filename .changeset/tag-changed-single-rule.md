---
'ugas': patch
---

[Fixed] `OnTagChanged` has one rule (§7.2, §7.4, §9.7): it fires once for each tag, granted tag or ancestor, whose `AllTagCounts` entry crosses between 0 and 1. §7.2 previously tied the event to the explicit count while §7.4 described per-ancestor events. `AllowMultiple` is now defined as an authoring hint that never changes reference counting.
