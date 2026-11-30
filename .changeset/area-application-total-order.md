---
'ugas': patch
---

[Fixed] §17.3 area application matches the effect schema and is fully ordered. The pseudo-code read a nested `area.Filter` that the schema does not define; it now builds the filter from the flat `RequireTags` / `ExcludeTags` / `Affiliation` fields. The origin is chosen by a stated precedence (`WorldOrigin`, then the target's anchor, then the instigator's), self-inclusion is stated per `Affiliation` (§17.2), and `MaxTargets` truncates a set ordered by distance then GC identifier, so every runtime keeps the same targets.
