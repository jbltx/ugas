---
'ugas': patch
---

[Changed] The origin of an area application (§17.3) is the supplied `WorldOrigin`, otherwise the anchor of the GC the application is made to. It no longer falls back on the instigator's anchor: when neither gives a position, the area application is not made.

[Fixed] An area application is one query and one ordinary application per target (§17.3). It is made or not made, and one that is not made leaves nothing. Each target's application names the area application's instigator, and a target that fails stops no other. `ApplyGameplayEffectInArea` (§4.5) returns its targets with their handles. A `Cone` points along the instigator's facing, which is `[0, 0, 1]` rotated by its `Orientation` (§17.1). An `Area` on a `Cost` or `Cooldown` effect, or on an effect a region applies, is an authoring error. A startup effect with an `Area` finds the instances created before it, and a task that applies an effect with an `Area` makes one area application per GC it selects.
