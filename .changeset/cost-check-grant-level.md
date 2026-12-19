---
'ugas': patch
---

[Added] An `affordable` check gives the level of the grant whose cost it checks, and core scenario `M15` pins a cost read from a curve at that level (§8.3, §9.9).
[Fixed] The reference reads an `affordable` check's cost effect at that level, where it refused a cost effect that reads a curve.
