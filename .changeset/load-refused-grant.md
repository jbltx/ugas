---
'ugas': patch
---

[Fixed] A load whose snapshot holds a `GrantedAbilities` entry the restoring runtime refuses to grant (§4.3, §8.3) is now refused with `content-mismatch` (§14.4.1).
