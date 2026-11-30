---
'ugas': patch
---

[Changed] Runtime semantics of data-authored abilities and effects are now normative (design summary for this group of changes; the entries that follow carry the detail). Working defaults, open to adjustment before 1.0: tasks run as a sequence with one concurrency construct (`WaitAny`); regions apply Effects and there is no general tag-reaction trigger; attribute thresholds such as death are an explicit engine seam; execution policies key instances by (target, effect name) with an optional `MaxInstances` cap and one count name, `InstanceCount`; `AttributeBased` magnitudes are live unless `Snapshot: true`; a Base Value write re-clamps the stored value before operating; effects gain `EffectTags` and `ApplicationBlockedTags`.
