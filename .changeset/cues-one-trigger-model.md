---
'ugas': patch
---

[Fixed] Gameplay Cues have one trigger model (§12.2) instead of three descriptions that disagreed (§3.3 "tag changes", §9.7 "granted-tag transitions", §12.4 "a count of effects"). A cue is triggered only by the `GameplayCues` list of an effect: `Execute` when an Instant effect is applied and at each periodic execution, `Add` and `Remove` when the number of running instances carrying the cue on a target goes `0 → 1` and `1 → 0`; a merge sends nothing, queued instances are not counted, and a failed application sends nothing. Cue tags are not owned tags and never fire `OnTagChanged`. A client that learns of an already-active cue (late join, relevance, restore) receives `Add` with `Resumed` set and no replayed `Execute`. `CueContext` is defined. **Breaking for authored effects:** a `GameplayCues` entry must be under the reserved `GameplayCue.` prefix (the schema now enforces what every shipped pack already does).
