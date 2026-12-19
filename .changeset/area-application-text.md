---
'ugas': patch
---

[Changed] The origin of an area application (§17.3) is the supplied `WorldOrigin`, otherwise the anchor of the GC the application is made to. It no longer falls back on the instigator's anchor: when neither gives a position, the area application is not made.

[Fixed] An area application is one query and one ordinary application per target (§17.3). It is made or not made, and one that is not made leaves nothing. Each target's application names the area application's instigator, and a target that fails stops no other. A `Cone` points along the instigator's facing, which is `[0, 0, 1]` rotated by its `Orientation` (§17.1). An `Area` on a `Cost` or `Cooldown` effect, or on an effect a region applies, is an authoring error. A startup effect with an `Area` finds the instances created before it, and a task that applies an effect with an `Area` makes one area application per GC it selects.

[Added] `ApplyGameplayEffectInArea` (§4.5) makes an area application and returns whether it was made and its targets, each with the handle its application returned.

[Changed] `ApplyGameplayEffectToSelf` and `ApplyGameplayEffectToTarget` return the invalid handle for an effect that declares an `Area`, made or not (§4.5, §9.1).

[Changed] A scene placement's `Rotation` is its anchor's `Orientation` (§17.1, §18.2).

[Changed] A runtime normalises an anchor orientation that is not of unit length, and a zero one is the identity (§17.1).

[Changed] An area application made to a GC in its cleanup is made until step 5 of the cleanup takes its anchor, or with a supplied `WorldOrigin` until the cleanup is complete; its instigator is named until step 2 of its cleanup (§17.3 rule 4).

**Breaking for authored data:** an ability whose `Cost` or `Cooldown` effect declares an `Area`, and a scene region whose `AppliedEffects` names an effect with an `Area`, are now authoring errors.
